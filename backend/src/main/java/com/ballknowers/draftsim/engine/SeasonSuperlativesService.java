package com.ballknowers.draftsim.engine;

import com.ballknowers.draftsim.domain.Platform;
import com.ballknowers.draftsim.domain.Player;
import com.ballknowers.draftsim.domain.Position;
import com.ballknowers.draftsim.domain.Sport;
import com.ballknowers.draftsim.ingest.SportSchedule;
import com.ballknowers.draftsim.sport.SportRules;
import com.ballknowers.draftsim.sport.SportRulesRegistry;
import com.ballknowers.draftsim.store.*;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.*;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import com.ballknowers.draftsim.domain.LeagueSettings;

/**
 * Season superlatives, so far (specs/008-season-superlatives). One payload for
 * the whole page: every superlative is computed against the same season
 * window, so nothing on the page can disagree with anything else about which
 * weeks it covers (contracts/superlatives-api.md).
 *
 * <p><b>US1 and US2 are built.</b> US1 is the season's extremes and close
 * games; US2 is LUCKIEST/UNLUCKIEST (from the regular-season-bounded {@link
 * ExpectedWinsService}) and MOST_BENCH_POINTS (from {@link RealizedLineupService}).
 * The remaining three kinds -- WAIVER_WIRE_WARRIOR, JOEL_EMBIID, UNETHICAL --
 * return {@code available: false, reason: "not built yet"} until their own
 * phases wire them in. All twelve kinds are always present, in contract order
 * (FR-002): an absent section is never how this payload says "not built yet".
 */
@Service
public class SeasonSuperlativesService {

    // The early-season threshold lives in SeasonWindow (spec 013 T069): one declaration, shared with the grades.

    private final LeagueRepository leagues;
    private final LeagueSeasonResolver seasons;
    private final RosterWeekPointsRepository weekPoints;
    private final LeagueMatchupRepository matchups;
    private final RosterSeasonRepository rosterSeasons;
    private final LeagueMemberRepository members;
    private final LeagueRecordService records;
    private final SportRulesRegistry rulesRegistry;
    private final ExpectedWinsService expectedWins;
    private final RealizedLineupService realizedLineups;
    private final PlayerRepository players;
    private final LeagueTransactionRepository transactions;
    private final PlayerAbsenceRepository absences;
    private final PlayerGameRepository games;
    private final GameScoringService gameScoring;
    private final StatusCaptureRepository statusCaptures;
    private final LeagueConductRepository conduct;
    private final SportTrendingRepository sportTrending;
    private final WeekScoreResolver scoreResolver;
    private final ScoredWeeks scoredWeeksOf;
    private final SportWeekStatsRepository sportWeekStats;
    private final TradeVerdictService tradeVerdicts;
    private final PlatformPlayerLinkRepository playerLinks;
    private final SportScheduleRepository schedules;

    public SeasonSuperlativesService(LeagueRepository leagues, LeagueSeasonResolver seasons,
                                     RosterWeekPointsRepository weekPoints, LeagueMatchupRepository matchups,
                                     RosterSeasonRepository rosterSeasons, LeagueMemberRepository members,
                                     LeagueRecordService records, SportRulesRegistry rulesRegistry,
                                     ExpectedWinsService expectedWins, RealizedLineupService realizedLineups,
                                     PlayerRepository players, LeagueTransactionRepository transactions,
                                     PlayerAbsenceRepository absences, PlayerGameRepository games,
                                     GameScoringService gameScoring, StatusCaptureRepository statusCaptures,
                                     LeagueConductRepository conduct, SportTrendingRepository sportTrending,
                                     WeekScoreResolver scoreResolver, ScoredWeeks scoredWeeksOf,
                                     SportWeekStatsRepository sportWeekStats, TradeVerdictService tradeVerdicts,
                                     PlatformPlayerLinkRepository playerLinks, SportScheduleRepository schedules) {
        this.leagues = leagues;
        this.seasons = seasons;
        this.weekPoints = weekPoints;
        this.matchups = matchups;
        this.rosterSeasons = rosterSeasons;
        this.members = members;
        this.records = records;
        this.rulesRegistry = rulesRegistry;
        this.expectedWins = expectedWins;
        this.realizedLineups = realizedLineups;
        this.players = players;
        this.transactions = transactions;
        this.absences = absences;
        this.games = games;
        this.gameScoring = gameScoring;
        this.statusCaptures = statusCaptures;
        this.conduct = conduct;
        this.sportTrending = sportTrending;
        this.scoreResolver = scoreResolver;
        this.scoredWeeksOf = scoredWeeksOf;
        this.sportWeekStats = sportWeekStats;
        this.tradeVerdicts = tradeVerdicts;
        this.playerLinks = playerLinks;
        this.schedules = schedules;
    }

    // --------------------------------------------------------------- shapes

    public enum Kind {
        HIGHEST_WEEK, LOWEST_WEEK, BIGGEST_BLOWOUT, CLOSEST_GAME, CLOSE_WINS, CLOSE_LOSSES,
        LUCKIEST, UNLUCKIEST, MOST_BENCH_POINTS, WAIVER_WIRE_WARRIOR, JABARI_SMITH_JR, JOEL_EMBIID, UNETHICAL,
        /** Spec 051: appended LAST so every existing card keeps its place (order is display order). */
        TRENDING_TONY,
        /** Spec 080: appended after TRENDING_TONY so existing cards keep their place. */
        HEATER, ICE_COLD, MR_CONSISTENT, BOOM_OR_BUST, EMPTY_SEAT, FLEECED
    }

    /** The six kinds FR-006 marks as "mostly noise" while the season window is early. */
    private static final Set<Kind> EARLY_ELIGIBLE = EnumSet.of(
            Kind.LUCKIEST, Kind.UNLUCKIEST, Kind.MOST_BENCH_POINTS,
            Kind.WAIVER_WIRE_WARRIOR, Kind.JOEL_EMBIID, Kind.UNETHICAL, Kind.EMPTY_SEAT, Kind.FLEECED);

    /** {@code username} is the Sleeper display name, the secondary line under the team name; filled in once, in {@link #withUsernames}. */
    public record Holder(int rosterId, Long managerId, String teamName, String username, String avatarId) {}

    public record Coverage(int weeksCovered, int weeksExcluded, List<String> reasons) {}

    /** One row of a superlative's supporting detail. Discriminated on the wire by a "type" field the controller adds. */
    public sealed interface DetailRow
            permits WeekScoreDetail, GameDetail, LuckDetail, BenchTotalDetail, PickupDetail, AbsenceDetail,
            ConductDetail, AddDetail, TrendingPickupDetail, StreakDetail, SpreadDetail, DeadSlotTotalDetail,
            TradeBalanceDetail {}

    public record WeekScoreDetail(int week, int rosterId, double points) implements DetailRow {}

    public record GameDetail(int week, int rosterId, int opponentRosterId, String opponentTeamName,
                             double points, double opponentPoints, double margin) implements DetailRow {}

    /**
     * Copied unmodified from the bounded {@link ExpectedWinsService} row
     * (FR-004) -- never recomputed here. {@code reading} is new for T032 and
     * must be mirrored into {@code web/src/api.ts}'s SuperlativeDetail union
     * (contracts/superlatives-api.md's LUCK row).
     */
    public record LuckDetail(int rosterId, double actualWins, double expectedWins, double winsAboveExpected,
                             List<ExpectedWinsService.SwingWeek> swingWeeks, int fromWeek, int throughWeek,
                             String reading)
            implements DetailRow {}

    public record BiggestBenchWeek(int week, double pointsLeft) {}

    public record BenchTotalDetail(int rosterId, double pointsLeft, int weeksCounted, int fromWeek, int throughWeek,
                                   BiggestBenchWeek biggestWeek) implements DetailRow {}

    public record PickupDetail(String playerId, String playerName, String position, int rosterId, int addedWeek,
                               String addType, List<Integer> startedWeeks, double points) implements DetailRow {}

    /**
     * @param rosterId    the holder this row belongs to (coordinator clarification 2026-09-23)
     * @param weeksMissed spec 040: distinct weeks charged (rostered, absent, zero games played)
     * @param gamesMissed spec 040: absence rows inside those weeks -- context only, not charged
     */
    public record AbsenceDetail(String playerId, String playerName, String position, int rosterId,
                                int weeksMissed, int gamesMissed, double pointsPerGame,
                                double estimatedPointsLost, boolean estimated) implements DetailRow {}

    public record ConductDetail(String playerId, String playerName, int rosterId, String source,
                                List<Integer> weeks, String reason) implements DetailRow {}

    /**
     * One counted add for JABARI_SMITH_JR (US7, research R16 decision 6). Unlike every other
     * detail row, the team here isn't a holder (the award is player-headed) -- {@code
     * teamName}/{@code avatarId} are carried on the row itself, the same reasoning GameDetail's
     * {@code opponentTeamName} already uses for a team that's an opponent, not a holder.
     */
    public record AddDetail(String playerId, int week, int rosterId, String teamName, String avatarId,
                            String addType, Integer faabBid) implements DetailRow {}

    /** Spec 080 HEATER / ICE_COLD: one run of consecutive wins or losses (a tie ends a run). runType is WIN or LOSS. */
    public record StreakDetail(int rosterId, String runType, int length, int fromWeek, int throughWeek,
                               boolean active, boolean throughWeekFinal) implements DetailRow {}

    /** Spec 080 MR_CONSISTENT / BOOM_OR_BUST: cvPct is week-normalised, rawCvPct is the unadjusted figure. */
    public record SpreadDetail(int rosterId, int weeks, double mean, double sd, double cvPct,
                               double rawCvPct) implements DetailRow {}

    /** Spec 080 EMPTY_SEAT: byReason keys are EMPTY, DID_NOT_PLAY, NO_GAME. */
    public record DeadSlotTotalDetail(int rosterId, int slots, int weeksWithDeadSlot, Map<String, Integer> byReason,
                                      int unjudged) implements DetailRow {}

    /** Spec 080 FLEECED: a trade that could not be counted, and why. */
    public record NotCountedTrade(String txId, int week, String why) {}

    /** Spec 080 FLEECED: net trade balance for one roster. */
    public record TradeBalanceDetail(int rosterId, double balance, int tradesCounted,
                                     List<NotCountedTrade> notCounted) implements DetailRow {}

    /**
     * One trending pickup behind the TRENDING_TONY award (spec 051). {@code position} is nullable (an
     * unknown player); {@code addType} is {@code "WAIVER"} or {@code "FREE_AGENT"}; {@code trendingRank}
     * is 1..{@link TrendingPickups#TOP_N} in the judging snapshot, whose time is {@code snapshotAt}.
     * Like {@link PickupDetail} it carries no team name: the row sits under its holder.
     */
    public record TrendingPickupDetail(String playerId, String playerName, String position, int rosterId, int week,
                                       String addType, int trendingRank, int addCount,
                                       OffsetDateTime snapshotAt) implements DetailRow {}

    /**
     * How much of a season TRENDING_TONY could judge (spec 051 FR-007, research R7). Deliberately not
     * {@link Coverage}: its fields are weeks, and pickups dressed as weeks would read wrong.
     * {@code judgingSinceAt} is the earliest pickup that could be judged this season (its own time, not
     * its judging snapshot's), an instant the browser formats as a local date; {@code judged + notJudged == totalPickups}.
     */
    public record TrendingCoverage(OffsetDateTime judgingSinceAt, int judged, int notJudged, int totalPickups) {}

    /**
     * One row of a team award's full standings (spec 010). Invariants: {@code rank == null} iff
     * {@code !hasValue}, and {@code missingReason != null} iff {@code !hasValue}. A row without a
     * value is a roster the award couldn't measure -- listed last with the reason, never as a 0.
     * {@code note} is the per-row context line and may be null.
     */
    public record Standing(Integer rank, Holder team, Double value, String note, boolean hasValue,
                           String missingReason) {
        public Standing {
            if ((rank == null) == hasValue) throw new IllegalArgumentException("rank must be null iff !hasValue");
            if ((missingReason == null) != hasValue) {
                throw new IllegalArgumentException("missingReason must be non-null iff !hasValue");
            }
        }
    }

    /** One row of JABARI_SMITH_JR's player standings (spec 010). {@code position} and {@code team} are nullable. */
    public record PlayerStanding(int rank, String playerId, String playerName, String position, String team,
                                 int adds, int distinctTeams) {}

    /**
     * @param playerHolders JABARI_SMITH_JR only (research R16 decision 6): every tied-top player,
     *                       {@code []} for every other kind. {@code holders} stays {@code []} for
     *                       this kind -- the award is headed by players, not teams.
     * @param standings       spec 010: one row per roster in the league-season (orphans included), ranked
     *                        for this award; {@code []} for an unavailable/empty kind and for JABARI_SMITH_JR
     * @param playerStandings spec 010: JABARI_SMITH_JR only, {@code []} for every other kind
     * @param trendingCoverage spec 051: TRENDING_TONY only, and only when available; null for every other kind
     */
    public record Superlative(Kind kind, boolean available, String reason, boolean early, Double value, String unit,
                              List<Holder> holders, String emptyReason, List<DetailRow> detail, Coverage coverage,
                              List<PlayerHolder> playerHolders, List<Standing> standings,
                              List<PlayerStanding> playerStandings, List<PlayerContribution> playerContributions,
                              TrendingCoverage trendingCoverage) {
        /**
         * The 14-argument shape (no trendingCoverage); defaults it to null. Rebuilders must NOT use this
         * either -- withUsernames/withStandings use the canonical constructor so the field survives
         * (spec 051 plan-review F12).
         */
        public Superlative(Kind kind, boolean available, String reason, boolean early, Double value, String unit,
                           List<Holder> holders, String emptyReason, List<DetailRow> detail, Coverage coverage,
                           List<PlayerHolder> playerHolders, List<Standing> standings,
                           List<PlayerStanding> playerStandings, List<PlayerContribution> playerContributions) {
            this(kind, available, reason, early, value, unit, holders, emptyReason, detail, coverage, playerHolders,
                    standings, playerStandings, playerContributions, null);
        }
        /** Old 13-argument shape (no playerContributions); defaults it to empty. Rebuilders must NOT use this -- see withUsernames/withStandings (spec 040 plan-review F2). */
        public Superlative(Kind kind, boolean available, String reason, boolean early, Double value, String unit,
                           List<Holder> holders, String emptyReason, List<DetailRow> detail, Coverage coverage,
                           List<PlayerHolder> playerHolders, List<Standing> standings,
                           List<PlayerStanding> playerStandings) {
            this(kind, available, reason, early, value, unit, holders, emptyReason, detail, coverage, playerHolders,
                    standings, playerStandings, List.of());
        }
        /** Old 10-argument shape, kept so the 17 existing call sites don't all need touching (T076). */
        public Superlative(Kind kind, boolean available, String reason, boolean early, Double value, String unit,
                           List<Holder> holders, String emptyReason, List<DetailRow> detail, Coverage coverage) {
            this(kind, available, reason, early, value, unit, holders, emptyReason, detail, coverage, List.of(),
                    List.of(), List.of());
        }

        /** The 11-argument shape (playerHolders, no standings), for JABARI_SMITH_JR's empty/available-without-standings returns. */
        public Superlative(Kind kind, boolean available, String reason, boolean early, Double value, String unit,
                           List<Holder> holders, String emptyReason, List<DetailRow> detail, Coverage coverage,
                           List<PlayerHolder> playerHolders) {
            this(kind, available, reason, early, value, unit, holders, emptyReason, detail, coverage, playerHolders,
                    List.of(), List.of());
        }
    }

    /**
     * Spec 040: one player's share of a team's award figure (JOEL_EMBIID, WAIVER_WIRE_WARRIOR, UNETHICAL).
     * {@code position} and {@code note} are nullable.
     */
    public record PlayerContribution(int rank, String playerId, String playerName, String position, Holder team,
                                     double value, String note) {}

    /** One tied-top player for JABARI_SMITH_JR. {@code team} is nullable: a free agent has none. */
    public record PlayerHolder(String playerId, String playerName, String position, String team,
                               int adds, int distinctTeams) {}

    /**
     * @param leagueSleeperId the Sleeper id of the league-season the resolver
     *                        actually resolved to (coordinator follow-up
     *                        2026-09-23, item 9) -- NOT necessarily the id the
     *                        caller passed in, since {@code requestedSeason}
     *                        non-null means the resolver walked back to an
     *                        earlier played season. The frontend's conduct
     *                        list is per-league-row (not resolver-scoped, per
     *                        the contract), so it needs this exact id to show
     *                        the SAME season's commissioner list the award
     *                        itself was computed against.
     */
    public record Result(boolean available, String reason, int season, Integer requestedSeason, Sport sport,
                         Integer throughWeek, int weeksScored, Integer regularSeasonEnd, boolean early,
                         int earlyThresholdWeeks, Double closeGameMargin, List<Integer> suspensionWeeksObserved,
                         boolean commissionerListAvailable, List<Superlative> superlatives, String leagueSleeperId,
                         List<WeekSource> scoreSources) {}

    /** Where one scored week's team scores came from (spec 057). FEED is listed too, so the client never infers. */
    public record WeekSource(int week, WeekScoreResolver.Source source) {}

    /** The regular-season weeks this league-season has scored, and where the regular season ends (null if unknown). */
    private record ScoredWindow(Integer regularSeasonEnd, Set<Integer> scoredWeeks) {}

    /**
     * One definition of "a scored regular-season week", shared by {@link #forLeague} and {@link #conductView}
     * (spec 040: the commissioner's list must charge exactly the weeks the award counts).
     */
    private ScoredWindow scoredWindow(LeagueRepository.LeagueRow league) {
        Optional<LeagueRepository.PlayoffFormat> format = leagues.playoffFormat(league.id());
        Set<Integer> stored = weekPoints.storedWeeks(league.id());
        if (format.isPresent() && format.get().playoffWeekStart() >= 2) {
            int pws = format.get().playoffWeekStart();
            return new ScoredWindow(pws - 1, stored.stream().filter(w -> w < pws)
                    .collect(Collectors.toCollection(TreeSet::new)));
        }
        return new ScoredWindow(null, stored);
    }

    // ------------------------------------------------------------- forLeague

    public Optional<Result> forLeague(String sleeperLeagueId) {
        Optional<LeagueSeasonResolver.Resolved> found = seasons.resolve(sleeperLeagueId, LeagueSeasonResolver.Rule.PLAYED_WEEKS);
        if (found.isEmpty()) return Optional.empty();
        LeagueRepository.LeagueRow league = found.get().league();
        Integer requestedSeason = found.get().requestedSeason();
        SportRules rules = rulesRegistry.get(league.sport());
        double closeMargin = rules.closeGameMargin();

        ScoredWindow window = scoredWindow(league);
        Integer regularSeasonEnd = window.regularSeasonEnd();
        Set<Integer> scoredWeeks = window.scoredWeeks();

        boolean commissionerListAvailable = members.anyCommissioner(league.id());

        if (scoredWeeks.isEmpty()) {
            // No scored week means no window for "within the window" to mean
            // anything -- a capture that exists (e.g. today's Sleeper state week,
            // ahead of any score this league has stored) must not be reported as
            // observed yet (fix below applies the same rule once throughWeek exists).
            return Optional.of(new Result(false, "no week of this season has been scored yet",
                    league.season(), requestedSeason, league.sport(), null, 0, regularSeasonEnd, false,
                    SeasonWindow.EARLY_THRESHOLD_WEEKS, closeMargin, List.of(), commissionerListAvailable, List.of(),
                    league.sleeperId(), List.of()));
        }

        int throughWeek = Collections.max(scoredWeeks);
        List<Integer> suspensionWeeksObserved = suspensionWeeksObserved(league, throughWeek);
        int weeksScored = scoredWeeks.size();
        boolean early = weeksScored < SeasonWindow.EARLY_THRESHOLD_WEEKS;
        WeekBound bound = WeekBound.through(throughWeek);
        final Set<Integer> scoredWeeksFinal = scoredWeeks;

        Map<Integer, String> nameByRoster = new HashMap<>();
        Map<Integer, String> avatarByRoster = new HashMap<>();
        Map<Integer, Long> managerByRoster = new HashMap<>();
        teamMaps(league.id(), nameByRoster, avatarByRoster, managerByRoster);
        // The roster universe for every standings list (plan amendment 7 / FR-012): every roster_season
        // row, an orphan with no manager or name included. NOT nameByRoster.keySet(), which teamMaps
        // leaves without a roster that has no name.
        final Set<Integer> rosterIds = Set.copyOf(managerByRoster.keySet());

        // Coordinator follow-up 2026-09-23, item 6: loaded once here rather
        // than once per helper method (bench/waiver/absence/unethical each
        // used to call players.findAll and weekPoints.breakdownsFor
        // independently, and waiver/absence/unethical each re-parsed the same
        // players_points JSON). Behaviour-preserving: each helper below reads
        // exactly the rows it always did, just handed down instead of re-fetched.
        List<RosterWeekPointsRepository.WeekBreakdown> leagueBreakdowns =
                weekPoints.breakdownsFor(league.id(), league.season())
                        .stream().filter(w -> scoredWeeksFinal.contains(w.week())).toList();
        Map<String, Player> playersBySleeperId = playersBySleeperId(players.findAll(league.sport()));
        List<ParsedWeek> parsedWeeks = parseWeeks(leagueBreakdowns);
        // Spec 057: a team's week TOTAL is the resolved score (commissioner > official > feed). The per-player
        // breakdowns above stay raw (FR-012); only the HIGHEST/LOWEST_WEEK standings take this copy.
        WeekScoreResolver.Resolution resolvedScores = scoreResolver.resolve(List.of(league.id()));
        List<RosterWeekPointsRepository.WeekBreakdown> resolvedBreakdowns = leagueBreakdowns.stream()
                .map(w -> new RosterWeekPointsRepository.WeekBreakdown(w.week(), w.rosterId(),
                        resolvedScores.points(league.id(), w.week(), w.rosterId(),
                                BigDecimal.valueOf(w.startersPoints())).doubleValue(),
                        w.playersPointsJson(), w.startersJson()))
                .toList();

        // Spec 080 (CR-01/CR-02): "stored" is not "final". The awards that read a week's shape, or the absence
        // of a row, use only weeks that are final for the league. The stored-but-not-final weeks are named.
        ScoredWeeks.Snapshot weekSnapshot = scoredWeeksOf.of(league.id());
        Set<Integer> finalWindowWeeks = scoredWeeksFinal.stream().filter(weekSnapshot::isFinal)
                .collect(Collectors.toCollection(TreeSet::new));

        List<LeagueMatchupRepository.PairedGame> games =
                matchups.pairedWithScores(List.of(league.id()), bound).stream()
                        .filter(g -> scoredWeeksFinal.contains(g.week()))
                        .toList();
        Set<Integer> pairedWeeks = games.stream().map(LeagueMatchupRepository.PairedGame::week)
                .collect(Collectors.toCollection(TreeSet::new));
        List<Integer> excludedWeeks = scoredWeeksFinal.stream().filter(w -> !pairedWeeks.contains(w)).sorted().toList();
        Coverage pairingCoverage = excludedWeeks.isEmpty() ? null : new Coverage(
                scoredWeeksFinal.size() - excludedWeeks.size(), excludedWeeks.size(),
                excludedWeeks.stream().map(w -> "week " + w + ": no pairings stored").toList());

        Map<Kind, Superlative> built = new EnumMap<>(Kind.class);

        // Standings come from the SAME loaded rows the winners' populations equal (plan amendment 1):
        // leagueBreakdowns for the week scores, games for the margins.
        built.put(Kind.HIGHEST_WEEK, weekScoreSuperlative(Kind.HIGHEST_WEEK,
                records.highestWeeks(List.of(league.id()), 20, bound),
                weekScoreStandings(resolvedBreakdowns, rosterIds, true, nameByRoster, avatarByRoster, managerByRoster),
                nameByRoster, avatarByRoster, managerByRoster));
        built.put(Kind.LOWEST_WEEK, weekScoreSuperlative(Kind.LOWEST_WEEK,
                records.lowestWeeks(List.of(league.id()), 20, bound),
                weekScoreStandings(resolvedBreakdowns, rosterIds, false, nameByRoster, avatarByRoster, managerByRoster),
                nameByRoster, avatarByRoster, managerByRoster));
        built.put(Kind.BIGGEST_BLOWOUT, marginSuperlative(Kind.BIGGEST_BLOWOUT,
                records.biggestBlowouts(List.of(league.id()), 20, bound), pairingCoverage,
                marginStandings(games, rosterIds, false, nameByRoster, avatarByRoster, managerByRoster),
                nameByRoster, avatarByRoster, managerByRoster));
        built.put(Kind.CLOSEST_GAME, marginSuperlative(Kind.CLOSEST_GAME,
                records.closestMatchups(List.of(league.id()), 20, bound), pairingCoverage,
                marginStandings(games, rosterIds, true, nameByRoster, avatarByRoster, managerByRoster),
                nameByRoster, avatarByRoster, managerByRoster));

        Map<Integer, List<GameDetail>> closeWins = closeGames(games, closeMargin, true);
        Map<Integer, List<GameDetail>> closeLosses = closeGames(games, closeMargin, false);
        // A roster in a paired game but absent from closeWins/closeLosses is a real 0; one in no paired
        // game at all wasn't measured (R12).
        Set<Integer> rostersWithGames = new HashSet<>();
        for (LeagueMatchupRepository.PairedGame g : games) {
            rostersWithGames.add(g.aRosterId());
            rostersWithGames.add(g.bRosterId());
        }
        built.put(Kind.CLOSE_WINS, closeGameSuperlative(Kind.CLOSE_WINS, closeWins, "WINS", pairingCoverage,
                rostersWithGames, rosterIds, nameByRoster, avatarByRoster, managerByRoster));
        built.put(Kind.CLOSE_LOSSES, closeGameSuperlative(Kind.CLOSE_LOSSES, closeLosses, "GAMES", pairingCoverage,
                rostersWithGames, rosterIds, nameByRoster, avatarByRoster, managerByRoster));

        addLuckSuperlatives(built, sleeperLeagueId, bound, throughWeek, early, rosterIds,
                nameByRoster, avatarByRoster, managerByRoster);
        built.put(Kind.MOST_BENCH_POINTS, benchSuperlative(league, leagueBreakdowns, playersBySleeperId, throughWeek,
                early, rosterIds, nameByRoster, avatarByRoster, managerByRoster));

        // Fetched once (T076 coordinator instruction): both WAIVER_WIRE_WARRIOR and
        // JABARI_SMITH_JR read this league-season's transactions, and the second
        // award adds no second query.
        List<LeagueTransactionRepository.Row> txRows = transactions.forSeason(league.id(), league.season());
        built.put(Kind.WAIVER_WIRE_WARRIOR, waiverSuperlative(league, sleeperLeagueId, txRows, parsedWeeks,
                playersBySleeperId, early, rosterIds, nameByRoster, avatarByRoster, managerByRoster));
        built.put(Kind.JABARI_SMITH_JR, mostAddedSuperlative(sleeperLeagueId, txRows, throughWeek,
                playersBySleeperId, nameByRoster, avatarByRoster));

        // Spec 051: reuses the same txRows, so the award adds no second transactions query.
        built.put(Kind.TRENDING_TONY, trendingTonySuperlative(sportTrending, league, txRows, throughWeek,
                playersBySleeperId, rosterIds, nameByRoster, avatarByRoster, managerByRoster));

        // Spec 080 T015: one load of the game and absence rows, for every player on a roster (JOEL_EMBIID's
        // allPlayerIds) plus every starter slot (EMPTY_SEAT). Embiid cuts it back to its own ids.
        List<DeadSlots.Lineup> lineups = new ArrayList<>();
        Set<String> starterIds = new HashSet<>();
        for (RosterWeekPointsRepository.WeekBreakdown w : leagueBreakdowns) {
            if (!rosterIds.contains(w.rosterId())) continue;
            DeadSlots.Lineup l = DeadSlots.parse(w.week(), w.rosterId(), w.startersJson());
            lineups.add(l);
            if (l.hasStoredLineup()) {
                for (String slot : l.slots()) if (slot != null && !slot.isBlank() && !slot.equals("0")) starterIds.add(slot);
            }
        }
        Set<String> allPlayerIds = new HashSet<>();
        for (ParsedWeek w : parsedWeeks) allPlayerIds.addAll(w.playersPoints().keySet());
        Set<String> loadIds = new HashSet<>(allPlayerIds);
        loadIds.addAll(starterIds);
        List<PlayerGameRepository.Row> loadedGameRows = this.games.forPlayers(league.sport(), league.season(), loadIds);
        List<PlayerAbsenceRepository.Row> loadedAbsenceRows = absences.forPlayers(league.sport(), league.season(), loadIds);

        built.put(Kind.JOEL_EMBIID, absenceSuperlative(league, scoredWeeksFinal, parsedWeeks,
                playersBySleeperId, early, rosterIds, nameByRoster, avatarByRoster, managerByRoster,
                loadedGameRows, loadedAbsenceRows));
        built.put(Kind.UNETHICAL, unethicalSuperlative(league, parsedWeeks, playersBySleeperId, early, rosterIds,
                nameByRoster, avatarByRoster, managerByRoster));

        // ---- Spec 080: six more awards, built by NewSeasonAwards from the rows already loaded above.
        NewSeasonAwards.Teams teams = new NewSeasonAwards.Teams(rosterIds, nameByRoster, avatarByRoster, managerByRoster);
        List<Integer> scoredWeekList = scoredWeeksFinal.stream().sorted().toList();
        // A run that reaches a regular-season week that isn't final yet is still provisional (CR-05).
        boolean throughWeekFinal = weekSnapshot.isFinal(throughWeek);
        boolean seasonOpen = seasonOpen(regularSeasonEnd, throughWeek, league.complete(), throughWeekFinal);
        // Win/loss comes from the override-resolved scores, the same ones the official record is checked
        // against (CR-03), not the feed's.
        List<LeagueMatchupRepository.PairedGame> resolvedGames = games.stream()
                .map(g -> resolvedGame(g, league.id(), resolvedScores)).toList();
        built.put(Kind.HEATER, NewSeasonAwards.streak(Kind.HEATER, Streaks.Type.WIN, resolvedGames, scoredWeekList,
                seasonOpen, throughWeekFinal, throughWeek, pairingCoverage, teams));
        built.put(Kind.ICE_COLD, NewSeasonAwards.streak(Kind.ICE_COLD, Streaks.Type.LOSS, resolvedGames, scoredWeekList,
                seasonOpen, throughWeekFinal, throughWeek, pairingCoverage, teams));
        built.put(Kind.MR_CONSISTENT, NewSeasonAwards.spread(Kind.MR_CONSISTENT, true, resolvedBreakdowns,
                finalWindowWeeks, teams));
        built.put(Kind.BOOM_OR_BUST, NewSeasonAwards.spread(Kind.BOOM_OR_BUST, false, resolvedBreakdowns,
                finalWindowWeeks, teams));
        built.put(Kind.EMPTY_SEAT, emptySeatSuperlative(league, scoredWeeksFinal, finalWindowWeeks, allPlayerIds,
                lineups, loadedGameRows, loadedAbsenceRows, playersBySleeperId, early, teams));
        built.put(Kind.FLEECED, fleecedSuperlative(league, txRows, leagueBreakdowns, parsedWeeks,
                playersBySleeperId, managerByRoster, regularSeasonEnd, early, finalWindowWeeks.size(),
                resolvedScores, teams));

        Map<Integer, String> usernameByRoster = new HashMap<>();
        for (RosterSeasonRepository.StandingRow s : rosterSeasons.forLeague(league.id())) {
            usernameByRoster.put(s.rosterId(), s.managerName());
        }
        List<Superlative> superlatives = new ArrayList<>();
        for (Kind kind : Kind.values()) {
            superlatives.add(withUsernames(built.getOrDefault(kind, notBuiltYet(kind)), usernameByRoster));
        }

        return Optional.of(new Result(true, null, league.season(), requestedSeason, league.sport(),
                throughWeek, weeksScored, regularSeasonEnd, early, SeasonWindow.EARLY_THRESHOLD_WEEKS, closeMargin,
                suspensionWeeksObserved, commissionerListAvailable, superlatives, league.sleeperId(),
                scoredWeeksFinal.stream().sorted()
                        .map(w -> new WeekSource(w, resolvedScores.source(league.id(), w))).toList()));
    }

    /**
     * FR-019: the weeks that had a {@code status_capture} row, bounded to
     * THIS payload's own scored window (1..{@code throughWeek}) -- NOT
     * {@code regularSeasonEnd}, the playoff cutoff, which can sit far ahead
     * of how many weeks are actually scored.
     *
     * <p><b>Live bug, found in verification (2026-09-23):</b> NFL 2026 was
     * scored through week 2, but ingest had already captured suspension tags
     * for week 3 (a player ingest captures whatever week Sleeper's
     * {@code /state/nfl} reports "now", independent of how many weeks this
     * league has scored) -- {@code regularSeasonEnd} (a much later playoff
     * cutoff) let that unscored week 3 leak into {@code
     * suspensionWeeksObserved}, and the page read "tracking began week 3"
     * while no scored week was tracked. Week 0 (Sleeper's offseason marker,
     * {@code PowerRankingService.sportState}'s own javadoc) is never a real
     * fantasy week and is dropped either way.
     */
    private List<Integer> suspensionWeeksObserved(LeagueRepository.LeagueRow league, int throughWeek) {
        return boundedCapturedWeeks(statusCaptures.capturedWeeks(league.sport(), league.season()), throughWeek);
    }

    /** The filter itself, pure and package-private so a test can drive it without Postgres. */
    static List<Integer> boundedCapturedWeeks(Set<Integer> capturedWeeks, int throughWeek) {
        return capturedWeeks.stream()
                .filter(w -> w >= 1 && w <= throughWeek)
                .sorted()
                .toList();
    }

    // ---------------------------------------------------------------- US1

    /** Package-private so SeasonSuperlativesCloseGamesTest (T020) can call it directly, without Postgres. */
    static Map<Integer, List<GameDetail>> closeGames(List<LeagueMatchupRepository.PairedGame> games,
                                                      double margin, boolean wantWinners) {
        Map<Integer, List<GameDetail>> out = new LinkedHashMap<>();
        for (LeagueMatchupRepository.PairedGame g : games) {
            int cmp = g.aPoints().compareTo(g.bPoints());
            if (cmp == 0) continue; // a tie is neither a close win nor a close loss for either side
            double margin2 = g.aPoints().subtract(g.bPoints()).abs().doubleValue();
            if (!(margin2 < margin)) continue; // strict "under", per FR-011

            boolean aWon = cmp > 0;
            int winnerRoster = aWon ? g.aRosterId() : g.bRosterId();
            int loserRoster = aWon ? g.bRosterId() : g.aRosterId();
            double winnerPts = (aWon ? g.aPoints() : g.bPoints()).doubleValue();
            double loserPts = (aWon ? g.bPoints() : g.aPoints()).doubleValue();

            int rosterId = wantWinners ? winnerRoster : loserRoster;
            int opponentId = wantWinners ? loserRoster : winnerRoster;
            double myPoints = wantWinners ? winnerPts : loserPts;
            double oppPoints = wantWinners ? loserPts : winnerPts;

            // opponentTeamName is filled in by the caller, which has the name
            // map this pure function deliberately does not depend on.
            out.computeIfAbsent(rosterId, k -> new ArrayList<>())
                    .add(new GameDetail(g.week(), rosterId, opponentId, null, myPoints, oppPoints, margin2));
        }
        return out;
    }

    private Superlative closeGameSuperlative(Kind kind, Map<Integer, List<GameDetail>> byRoster, String unit,
                                             Coverage coverage, Set<Integer> rostersWithGames, Set<Integer> rosterIds,
                                             Map<Integer, String> nameByRoster,
                                             Map<Integer, String> avatarByRoster, Map<Integer, Long> managerByRoster) {
        if (byRoster.isEmpty()) {
            return new Superlative(kind, true, null, false, null, unit, List.of(), "no close games yet",
                    List.of(), coverage);
        }
        int max = byRoster.values().stream().mapToInt(List::size).max().orElse(0);
        List<Integer> topRosters = byRoster.entrySet().stream()
                .filter(e -> e.getValue().size() == max)
                .map(Map.Entry::getKey)
                .sorted()
                .toList();
        List<Holder> holders = topRosters.stream()
                .map(id -> holder(id, nameByRoster, avatarByRoster, managerByRoster))
                .toList();
        List<DetailRow> detail = new ArrayList<>();
        for (int id : topRosters) {
            for (GameDetail gd : byRoster.get(id)) {
                detail.add(withOpponentName(gd, nameByRoster));
            }
        }
        return new Superlative(kind, true, null, false, (double) max, unit, holders, null, detail, coverage, List.of(),
                closeGameStandings(byRoster, rostersWithGames, rosterIds, nameByRoster, avatarByRoster, managerByRoster),
                List.of());
    }

    private Superlative weekScoreSuperlative(Kind kind, List<LeagueRecordService.WeeklyScoreRecord> rows,
                                             List<Standing> standings, Map<Integer, String> nameByRoster, Map<Integer, String> avatarByRoster,
                                             Map<Integer, Long> managerByRoster) {
        if (rows.isEmpty()) {
            return new Superlative(kind, true, null, false, null, "POINTS", List.of(),
                    "no scored weeks yet", List.of(), null);
        }
        BigDecimal top = rows.get(0).points();
        List<LeagueRecordService.WeeklyScoreRecord> tied = rows.stream()
                .filter(r -> r.points().compareTo(top) == 0)
                .toList();
        List<Integer> rosterIds = tied.stream().map(LeagueRecordService.WeeklyScoreRecord::rosterId)
                .distinct().sorted().toList();
        List<Holder> holders = rosterIds.stream()
                .map(id -> holder(id, nameByRoster, avatarByRoster, managerByRoster))
                .toList();
        List<DetailRow> detail = tied.stream()
                .<DetailRow>map(r -> new WeekScoreDetail(r.week(), r.rosterId(), r.points().doubleValue()))
                .toList();
        return new Superlative(kind, true, null, false, top.doubleValue(), "POINTS", holders, null, detail, null,
                List.of(), standings, List.of());
    }

    private Superlative marginSuperlative(Kind kind, List<LeagueRecordService.MarginRecord> rows, Coverage coverage,
                                          List<Standing> standings, Map<Integer, String> nameByRoster, Map<Integer, String> avatarByRoster,
                                          Map<Integer, Long> managerByRoster) {
        if (rows.isEmpty()) {
            return new Superlative(kind, true, null, false, null, "POINTS", List.of(),
                    "no head-to-head pairings stored for this league yet", List.of(), coverage);
        }
        BigDecimal extreme = rows.get(0).margin();
        List<LeagueRecordService.MarginRecord> tied = rows.stream()
                .filter(r -> r.margin().compareTo(extreme) == 0)
                .toList();
        List<Integer> rosterIds = tied.stream().map(r -> r.winner().rosterId()).distinct().sorted().toList();
        List<Holder> holders = rosterIds.stream()
                .map(id -> holder(id, nameByRoster, avatarByRoster, managerByRoster))
                .toList();
        List<DetailRow> detail = tied.stream()
                .<DetailRow>map(r -> new GameDetail(r.week(), r.winner().rosterId(), r.loser().rosterId(),
                        nameByRoster.getOrDefault(r.loser().rosterId(), "Roster " + r.loser().rosterId()),
                        r.winner().points().doubleValue(), r.loser().points().doubleValue(), r.margin().doubleValue()))
                .toList();
        return new Superlative(kind, true, null, false, extreme.doubleValue(), "POINTS", holders, null, detail, coverage,
                List.of(), standings, List.of());
    }

    private static GameDetail withOpponentName(GameDetail gd, Map<Integer, String> nameByRoster) {
        return new GameDetail(gd.week(), gd.rosterId(), gd.opponentRosterId(),
                nameByRoster.getOrDefault(gd.opponentRosterId(), "Roster " + gd.opponentRosterId()),
                gd.points(), gd.opponentPoints(), gd.margin());
    }

    // ---------------------------------------------------------------- US2

    /**
     * LUCKIEST/UNLUCKIEST (T032): read straight off the bounded {@link
     * ExpectedWinsService} row -- the SAME bound as this payload's own window
     * -- and copy {@code actualWins}/{@code expectedWins}/{@code winsAboveExpected}/
     * {@code swingWeeks} unmodified (FR-004). Never recomputed here.
     */
    private void addLuckSuperlatives(Map<Kind, Superlative> built, String sleeperLeagueId, WeekBound bound,
                                     int throughWeek, boolean early, Set<Integer> rosterIds,
                                     Map<Integer, String> nameByRoster, Map<Integer, String> avatarByRoster,
                                     Map<Integer, Long> managerByRoster) {
        Optional<ExpectedWinsService.Result> exp = expectedWins.forLeague(sleeperLeagueId, bound);
        if (exp.isEmpty() || !exp.get().available() || exp.get().teams().isEmpty()) {
            String reason = exp.isPresent() && exp.get().reason() != null
                    ? exp.get().reason() : "no completed games for this league yet";
            built.put(Kind.LUCKIEST, unavailable(Kind.LUCKIEST, reason));
            built.put(Kind.UNLUCKIEST, unavailable(Kind.UNLUCKIEST, reason));
            return;
        }
        List<ExpectedWinsService.TeamRow> teams = exp.get().teams();
        // luckSuperlative keeps its signature (SeasonSuperlativesLuckTest calls it directly); the standings
        // are attached here, from the same TeamRows it picks the winner from.
        built.put(Kind.LUCKIEST, withStandings(luckSuperlative(Kind.LUCKIEST, teams, true, early, throughWeek),
                luckStandings(teams, rosterIds, false, nameByRoster, avatarByRoster, managerByRoster)));
        built.put(Kind.UNLUCKIEST, withStandings(luckSuperlative(Kind.UNLUCKIEST, teams, false, early, throughWeek),
                luckStandings(teams, rosterIds, true, nameByRoster, avatarByRoster, managerByRoster)));
    }

    private static Superlative withStandings(Superlative s, List<Standing> standings) {
        return new Superlative(s.kind(), s.available(), s.reason(), s.early(), s.value(), s.unit(), s.holders(),
                s.emptyReason(), s.detail(), s.coverage(), s.playerHolders(), standings, s.playerStandings(),
                s.playerContributions(), s.trendingCoverage());
    }

    /**
     * T031(a): picks the max ({@code wantMax}) or min winsAboveExpected --
     * LUCKIEST and UNLUCKIEST are never swapped because the caller states
     * which one it wants rather than this method guessing from the kind.
     * Package-private so SeasonSuperlativesLuckTest can call it directly,
     * without Postgres.
     */
    static Superlative luckSuperlative(Kind kind, List<ExpectedWinsService.TeamRow> teams, boolean wantMax,
                                       boolean early, int throughWeek) {
        double extreme = wantMax
                ? teams.stream().mapToDouble(ExpectedWinsService.TeamRow::winsAboveExpected).max().orElseThrow()
                : teams.stream().mapToDouble(ExpectedWinsService.TeamRow::winsAboveExpected).min().orElseThrow();
        List<ExpectedWinsService.TeamRow> tied = teams.stream()
                .filter(t -> Double.compare(t.winsAboveExpected(), extreme) == 0)
                .sorted(Comparator.comparingInt(ExpectedWinsService.TeamRow::rosterId))
                .toList();
        List<Holder> holders = tied.stream()
                .map(t -> new Holder(t.rosterId(), t.managerId(), t.teamName(), t.username(), t.avatarId()))
                .toList();
        List<DetailRow> detail = tied.stream()
                .<DetailRow>map(t -> new LuckDetail(t.rosterId(), t.actualWins(), t.expectedWins(),
                        t.winsAboveExpected(), t.swingWeeks(), 1, throughWeek, luckReading(t.winsAboveExpected())))
                .toList();
        return new Superlative(kind, true, null, early, extreme, "WINS", holders, null, detail, null);
    }

    /** T032: "2.40 more wins than their scores earned" / "1.30 fewer wins than their scores earned". */
    static String luckReading(double winsAboveExpected) {
        String word = winsAboveExpected >= 0 ? "more" : "fewer";
        return String.format(Locale.ROOT, "%.2f %s wins than their scores earned", Math.abs(winsAboveExpected), word);
    }

    /** One roster-week's optimal-vs-started gap, or its explicit absence. Package-private for T031(c)/(d). */
    record BenchWeekEntry(int week, int rosterId, boolean valid, double pointsLeft) {}

    /** One roster's summed bench cost. Package-private for T031(c)/(d). */
    record BenchAgg(double pointsLeft, int weeksCounted, BiggestBenchWeek biggestWeek) {}

    /**
     * The pure aggregation core (T033): sums each roster's (optimal - started)
     * gap over its valid weeks only (FR-007 -- an invalid week is excluded,
     * never added as zero), and tracks the single worst week. Package-private
     * so SeasonSuperlativesLuckTest (T031 c/d) can call it directly, without
     * Postgres or a real {@code RealizedLineupService}.
     */
    static Map<Integer, BenchAgg> aggregateBench(List<BenchWeekEntry> entries) {
        Map<Integer, Double> pointsLeftByRoster = new HashMap<>();
        Map<Integer, Integer> weeksCountedByRoster = new HashMap<>();
        Map<Integer, BiggestBenchWeek> biggestByRoster = new HashMap<>();
        for (BenchWeekEntry e : entries) {
            if (!e.valid()) continue;
            pointsLeftByRoster.merge(e.rosterId(), e.pointsLeft(), Double::sum);
            weeksCountedByRoster.merge(e.rosterId(), 1, Integer::sum);
            BiggestBenchWeek current = biggestByRoster.get(e.rosterId());
            if (current == null || e.pointsLeft() > current.pointsLeft()) {
                biggestByRoster.put(e.rosterId(), new BiggestBenchWeek(e.week(), round2(e.pointsLeft())));
            }
        }
        Map<Integer, BenchAgg> out = new HashMap<>();
        for (Integer rosterId : pointsLeftByRoster.keySet()) {
            out.put(rosterId, new BenchAgg(round2(pointsLeftByRoster.get(rosterId)),
                    weeksCountedByRoster.get(rosterId), biggestByRoster.get(rosterId)));
        }
        return out;
    }

    /**
     * MOST_BENCH_POINTS (T033): the same optimal-lineup call
     * {@code WeeklyReportService} makes per roster-week
     * ({@code RealizedLineupService.bestLineup}), summed over the regular
     * season via {@link #aggregateBench}. A week a roster's breakdown can't
     * seat (FR-007 -- no per-player points, or none this app can resolve) is
     * excluded for that roster and reported in coverage, never added as zero.
     */
    private Superlative benchSuperlative(LeagueRepository.LeagueRow league,
                                         List<RosterWeekPointsRepository.WeekBreakdown> breakdowns,
                                         Map<String, Player> playersBySleeperId, int throughWeek, boolean early,
                                         Set<Integer> rosterIds, Map<Integer, String> nameByRoster,
                                         Map<Integer, String> avatarByRoster, Map<Integer, Long> managerByRoster) {
        LeagueSettings settings = LeagueRepository.toSettings(league, league.rosterPositions().size());
        SportRules rules = rulesRegistry.get(league.sport());

        List<BenchWeekEntry> entries = new ArrayList<>();
        Set<Integer> coveredWeeks = new TreeSet<>();
        Set<Integer> excludedWeeks = new TreeSet<>();
        for (RosterWeekPointsRepository.WeekBreakdown w : breakdowns) {
            RealizedLineupService.WeekLineup best =
                    realizedLineups.bestLineup(w.playersPointsJson(), playersBySleeperId, settings, rules);
            if (!best.valid()) {
                excludedWeeks.add(w.week());
                entries.add(new BenchWeekEntry(w.week(), w.rosterId(), false, 0));
                continue;
            }
            coveredWeeks.add(w.week());
            entries.add(new BenchWeekEntry(w.week(), w.rosterId(), true, best.points() - w.startersPoints()));
        }

        Map<Integer, BenchAgg> byRoster = aggregateBench(entries);
        Coverage coverage = excludedWeeks.isEmpty() ? null : new Coverage(
                coveredWeeks.size(), excludedWeeks.size(),
                excludedWeeks.stream().map(w -> "week " + w + ": no usable lineup breakdown").toList());

        if (byRoster.isEmpty()) {
            return new Superlative(Kind.MOST_BENCH_POINTS, true, null, early, null, "POINTS", List.of(),
                    "no usable lineup breakdowns yet", List.of(), coverage);
        }

        double max = byRoster.values().stream().mapToDouble(BenchAgg::pointsLeft).max().orElseThrow();
        List<Integer> topRosters = byRoster.entrySet().stream()
                .filter(e -> Double.compare(e.getValue().pointsLeft(), max) == 0)
                .map(Map.Entry::getKey)
                .sorted()
                .toList();
        List<Holder> holders = topRosters.stream()
                .map(id -> holder(id, nameByRoster, avatarByRoster, managerByRoster))
                .toList();
        List<DetailRow> detail = topRosters.stream()
                .<DetailRow>map(id -> new BenchTotalDetail(id, byRoster.get(id).pointsLeft(),
                        byRoster.get(id).weeksCounted(), 1, throughWeek, byRoster.get(id).biggestWeek()))
                .toList();
        return new Superlative(Kind.MOST_BENCH_POINTS, true, null, early, round2(max), "POINTS", holders, null,
                detail, coverage, List.of(),
                benchStandings(byRoster, rosterIds, nameByRoster, avatarByRoster, managerByRoster), List.of());
    }

    // ---------------------------------------------------------------- US3

    /**
     * WAIVER_WIRE_WARRIOR (T039), per research R8's rule: starting-lineup
     * points from players whose most recent arrival on that roster was a
     * completed WAIVER or FREE_AGENT add. The rule itself is {@link
     * WaiverPickupAttribution#attribute} -- pure and tested without Postgres
     * (T037/T038); this method's own job is just gathering that pure
     * function's inputs from this league-season's stored rows and shaping
     * its output into the wire's PICKUP detail rows.
     */
    private Superlative waiverSuperlative(LeagueRepository.LeagueRow league, String sleeperLeagueId,
                                          List<LeagueTransactionRepository.Row> txRows, List<ParsedWeek> parsedWeeks,
                                          Map<String, Player> playersBySleeperId, boolean early,
                                          Set<Integer> rosterIds, Map<Integer, String> nameByRoster,
                                          Map<Integer, String> avatarByRoster, Map<Integer, Long> managerByRoster) {
        if (txRows.isEmpty()) {
            return unavailable(Kind.WAIVER_WIRE_WARRIOR,
                    "Transactions for this season haven't loaded yet.");
        }

        // Coverage: a week with no stored starters is excluded outright, never
        // read as "everyone rostered started" (US3 scenario 4, AGENTS.md hard
        // rule against a fallback that looks more confident than the data is).
        List<WaiverPickupAttribution.StarterWeek> starterWeeks = new ArrayList<>();
        Set<Integer> coveredWeeks = new TreeSet<>();
        Set<Integer> excludedWeeks = new TreeSet<>();
        for (ParsedWeek w : parsedWeeks) {
            if (w.starters().isEmpty()) {
                excludedWeeks.add(w.week());
                continue;
            }
            coveredWeeks.add(w.week());
            starterWeeks.add(new WaiverPickupAttribution.StarterWeek(w.week(), w.rosterId(), w.starters(), w.playersPoints()));
        }

        // Amended 2026-12-14: preseason adds don't count, judged against opening day from the stored
        // schedule. With no schedule stored there is no cutoff, and the card says so rather than
        // quietly crediting post-draft adds as waiver finds.
        Instant seasonOpensAt = seasonOpensAt(schedules.forSeason(league.sport().code(), league.season()));
        List<String> reasons = new ArrayList<>(
                excludedWeeks.stream().map(w -> "week " + w + ": no stored starters").toList());
        if (seasonOpensAt == null) {
            reasons.add("no game schedule stored, so adds made before opening day are counted too");
        }
        Coverage coverage = reasons.isEmpty() ? null
                : new Coverage(coveredWeeks.size(), excludedWeeks.size(), reasons);

        Map<Integer, WaiverPickupAttribution.RosterTotal> byRoster =
                WaiverPickupAttribution.attribute(txRows, starterWeeks, seasonOpensAt);

        return waiverWinners(byRoster, coverage, early, rosterIds, playersBySleeperId,
                nameByRoster, avatarByRoster, managerByRoster);
    }

    /**
     * Midnight US Eastern at the start of the season's first game date, or {@code null} when no game
     * has a date. Sleeper's schedule dates are Eastern local dates (V36's measured note), so an add
     * any time on opening day itself still counts.
     */
    static Instant seasonOpensAt(List<SportSchedule.Game> games) {
        return games.stream().map(SportSchedule.Game::date).filter(Objects::nonNull)
                .min(Comparator.naturalOrder())
                .map(d -> d.atStartOfDay(ZoneId.of("America/New_York")).toInstant())
                .orElse(null);
    }

    /**
     * The "pick winners from the per-roster map" step of {@link #waiverSuperlative}, extracted so the
     * empty-state rule below is testable without Postgres (spec 010 T010).
     */
    static Superlative waiverWinners(Map<Integer, WaiverPickupAttribution.RosterTotal> byRoster, Coverage coverage,
                                     boolean early, Set<Integer> rosterIds, Map<String, Player> playersBySleeperId,
                                     Map<Integer, String> nameByRoster, Map<Integer, String> avatarByRoster,
                                     Map<Integer, Long> managerByRoster) {
        if (byRoster.isEmpty()) {
            return new Superlative(Kind.WAIVER_WIRE_WARRIOR, true, null, early, null, "POINTS", List.of(),
                    "no starting-lineup points credited to a waiver or free-agent pickup yet", List.of(), coverage);
        }

        double max = byRoster.values().stream()
                .mapToDouble(WaiverPickupAttribution.RosterTotal::totalPoints).max().orElseThrow();
        // Plan amendment 9 (R4): the standings count an absent roster as a real 0, so a winner at or
        // below 0 would sit level with, or behind, teams that did nothing. That is no winner at all.
        if (max <= 0) {
            return new Superlative(Kind.WAIVER_WIRE_WARRIOR, true, null, early, null, "POINTS", List.of(),
                    "no started pickup has scored yet", List.of(), coverage);
        }
        List<Integer> topRosters = byRoster.entrySet().stream()
                .filter(e -> Double.compare(e.getValue().totalPoints(), max) == 0)
                .map(Map.Entry::getKey)
                .sorted()
                .toList();
        List<Holder> holders = topRosters.stream()
                .map(id -> holder(id, nameByRoster, avatarByRoster, managerByRoster))
                .toList();

        List<DetailRow> detail = pickupDetail(topRosters, byRoster, playersBySleeperId);

        return new Superlative(Kind.WAIVER_WIRE_WARRIOR, true, null, early, round2(max), "POINTS", holders, null,
                detail, coverage, List.of(),
                waiverStandings(byRoster, rosterIds, nameByRoster, avatarByRoster, managerByRoster), List.of(),
                waiverContributions(byRoster, rosterIds, playersBySleeperId, nameByRoster, avatarByRoster,
                        managerByRoster));
    }

    /**
     * Top-3-per-holder PICKUP rows. Each row carries the rosterId of the
     * holder it was built for -- not derived from the player, since a tie
     * between two holders means the SAME player could in principle appear
     * once per holder's own detail list, each tagged with its own roster
     * (coordinator follow-up after the live check: every other detail type
     * already carries rosterId, PICKUP was the one that didn't). Package-
     * private so SeasonSuperlativesWaiverTest can call it directly, without
     * Postgres.
     */
    static List<DetailRow> pickupDetail(List<Integer> topRosters,
                                        Map<Integer, WaiverPickupAttribution.RosterTotal> byRoster,
                                        Map<String, Player> playersBySleeperId) {
        List<DetailRow> detail = new ArrayList<>();
        for (int id : topRosters) {
            for (WaiverPickupAttribution.PlayerContribution pc : byRoster.get(id).contributions().stream().limit(3).toList()) {
                Player p = playersBySleeperId.get(pc.playerId());
                detail.add(new PickupDetail(pc.playerId(), p == null ? "Unknown player" : p.name(),
                        p == null ? null : p.primary().name(), id, pc.addedWeek(), pc.addType(), pc.startedWeeks(),
                        pc.points()));
            }
        }
        return detail;
    }

    // ---------------------------------------------------------------- US7

    /**
     * JABARI_SMITH_JR (T076), per research R16: the player picked up the most times off waivers
     * or free agency, across the covered weeks. The rule itself is {@link MostAddedPlayers#rank}
     * -- pure and tested without Postgres (T074); this method's own job is gathering that pure
     * function's inputs from the already-fetched transaction rows (research R16 decision 4: one
     * "completed pickup" parse, shared with {@link #waiverSuperlative}) and shaping its output
     * into ADD detail rows.
     *
     * <p>Not early-eligible (research R16 decision 5): a plain count of events, like CLOSE_WINS,
     * not a model or season total that gets noisier the fewer weeks there are.
     */
    static Superlative mostAddedSuperlative(String sleeperLeagueId, List<LeagueTransactionRepository.Row> txRows,
                                             int throughWeek, Map<String, Player> playersBySleeperId,
                                             Map<Integer, String> nameByRoster, Map<Integer, String> avatarByRoster) {
        if (txRows.isEmpty()) {
            return unavailable(Kind.JABARI_SMITH_JR,
                    "Transactions for this season haven't loaded yet.");
        }

        List<WaiverPickupAttribution.CompletedAdd> completedAdds = WaiverPickupAttribution.completedAdds(txRows);

        // research R16 decision 2: a player whose stored positions include DEF is a football
        // team defense, never an eligible "player". An unknown id (not in `player`) stays
        // eligible and is named "Unknown player" below -- no sport comparison here, since
        // Position.fromSleeper already mapped positions per sport at ingest.
        Predicate<String> eligible = playerId -> {
            Player p = playersBySleeperId.get(playerId);
            return p == null || !p.positions().contains(Position.DEF);
        };

        List<MostAddedPlayers.Ranked> ranked = MostAddedPlayers.rank(completedAdds, throughWeek, eligible);

        if (ranked.isEmpty()) {
            return new Superlative(Kind.JABARI_SMITH_JR, true, null, false, null, "ADDS", List.of(),
                    "nobody's been picked up yet", List.of(), null, List.of());
        }
        // Spec clarification 18: a top of 1 add is an every-pickup tie (25 players
        // on NFL 2026 through week 2), not a most-added player. Say so instead.
        if (ranked.get(0).adds() < MostAddedPlayers.MIN_ADDS_TO_NAME) {
            return new Superlative(Kind.JABARI_SMITH_JR, true, null, false, null, "ADDS", List.of(),
                    "nobody's been picked up twice yet", List.of(), null, List.of());
        }

        List<PlayerHolder> playerHolders = new ArrayList<>();
        List<DetailRow> detail = new ArrayList<>();
        for (MostAddedPlayers.Ranked r : ranked) {
            Player p = playersBySleeperId.get(r.playerId());
            playerHolders.add(new PlayerHolder(r.playerId(), p == null ? "Unknown player" : p.name(),
                    p == null ? null : p.primary().name(), p == null ? null : p.team(), r.adds(), r.distinctTeams()));
            for (WaiverPickupAttribution.CompletedAdd a : r.counted()) {
                detail.add(new AddDetail(r.playerId(), a.week(), a.rosterId(),
                        nameByRoster.getOrDefault(a.rosterId(), "Roster " + a.rosterId()),
                        avatarByRoster.get(a.rosterId()), a.type(), a.faabBid()));
            }
        }

        // Spec 010: the full player standings (spec 040 FR-015: no longer capped at 10). MostAddedPlayers.top
        // shares rank()'s definition of which adds count, so its top tier is exactly the playerHolders
        // above. `standings` stays [] -- this award ranks players, not teams.
        List<PlayerStanding> playerStandings = new ArrayList<>();
        int rank = 0;
        int prevAdds = -1;
        List<MostAddedPlayers.Ranked> top = MostAddedPlayers.top(completedAdds, throughWeek, eligible, Integer.MAX_VALUE);
        for (int i = 0; i < top.size(); i++) {
            MostAddedPlayers.Ranked r = top.get(i);
            if (r.adds() != prevAdds) rank = i + 1; // competition ranks, like every other standings list
            prevAdds = r.adds();
            Player p = playersBySleeperId.get(r.playerId());
            playerStandings.add(new PlayerStanding(rank, r.playerId(), p == null ? "Unknown player" : p.name(),
                    p == null ? null : p.primary().name(), p == null ? null : p.team(), r.adds(), r.distinctTeams()));
        }

        return new Superlative(Kind.JABARI_SMITH_JR, true, null, false, (double) ranked.get(0).adds(), "ADDS",
                List.of(), null, detail, null, playerHolders, List.of(), playerStandings);
    }

    // ---------------------------------------------------------------- spec 051

    /** How far either side of a pickup a snapshot may sit; equals the stored lookback ({@code TrendingRefresh.LOOKBACK_HOURS}), not tuned. */
    private static final Duration TRENDING_MATCH_WINDOW = Duration.ofHours(24);

    /**
     * How far either side of the pickups' span the snapshot headers are loaded. The judge applies each
     * snapshot's own stored lookback; this margin only has to cover the largest lookback ever stored
     * (24h today), so it is deliberately wider than {@link #TRENDING_MATCH_WINDOW} (review B3).
     */
    private static final Duration TRENDING_HEADER_MARGIN = Duration.ofHours(48);

    /**
     * TRENDING_TONY (spec 051, research R4-R6; ranked by share since spec 058): the manager with the highest
     * percentage of judged pickups that Sleeper's platform-wide trending list had in its top
     * {@link TrendingPickups#TOP_N} at the time, among teams with at least
     * {@link TrendingPickups#MIN_JUDGED_TO_RANK} judged pickups. The judging
     * rule is {@link TrendingPickups#judge}; this method gathers its inputs -- the same pickups
     * {@link #mostAddedSuperlative} counts, plus only the snapshot rows the judge can use (F4) -- and
     * {@link #trendingTonyFromJudged} shapes the result. Static and package-private, taking the repository,
     * so {@code SeasonSuperlativesTrendingTonyGatherTest} can drive this gathering half with a mock (review B2).
     *
     * <p>Not early-eligible: a count of events, like CLOSE_WINS and JABARI_SMITH_JR.
     */
    static Superlative trendingTonySuperlative(SportTrendingRepository sportTrending,
                                                LeagueRepository.LeagueRow league,
                                                List<LeagueTransactionRepository.Row> txRows, int throughWeek,
                                                Map<String, Player> playersBySleeperId, Set<Integer> rosterIds,
                                                Map<Integer, String> nameByRoster, Map<Integer, String> avatarByRoster,
                                                Map<Integer, Long> managerByRoster) {
        if (league.platform() == Platform.ESPN) {
            return unavailable(Kind.TRENDING_TONY, "Trending data comes from Sleeper; this league is on ESPN.");
        }
        if (txRows.isEmpty()) {
            return unavailable(Kind.TRENDING_TONY, "Transactions for this season haven't loaded yet.");
        }
        List<WaiverPickupAttribution.CompletedAdd> completedAdds = WaiverPickupAttribution.completedAdds(txRows);
        // Same football-defense exclusion as mostAddedSuperlative (research R16 decision 2).
        Predicate<String> eligible = playerId -> {
            Player p = playersBySleeperId.get(playerId);
            return p == null || !p.positions().contains(Position.DEF);
        };
        List<WaiverPickupAttribution.CompletedAdd> counted = completedAdds.stream()
                .filter(a -> PickupRules.isCountedPickup(a) && a.week() <= throughWeek && eligible.test(a.playerId()))
                .toList();
        Instant first = null;
        Instant last = null;
        Set<String> pickedUp = new HashSet<>();
        for (WaiverPickupAttribution.CompletedAdd a : counted) {
            pickedUp.add(a.playerId());
            if (a.createdAt() == null) continue;
            if (first == null || a.createdAt().isBefore(first)) first = a.createdAt();
            if (last == null || a.createdAt().isAfter(last)) last = a.createdAt();
        }

        String sport = league.sport().code();
        List<SportTrendingRepository.TrendingSnapshotHeader> headers = List.of();
        Map<Long, Map<String, SportTrendingRepository.TrendingSnapshotRank>> ranks = new HashMap<>();
        if (first != null) {
            headers = sportTrending.snapshotHeaders(sport,
                    first.minus(TRENDING_HEADER_MARGIN).atOffset(ZoneOffset.UTC),
                    last.plus(TRENDING_HEADER_MARGIN).atOffset(ZoneOffset.UTC));
            for (SportTrendingRepository.TrendingSnapshotRank r : sportTrending.snapshotRanks(
                    headers.stream().map(SportTrendingRepository.TrendingSnapshotHeader::id).toList(),
                    TrendingPickups.TOP_N, pickedUp)) {
                ranks.computeIfAbsent(r.snapshotId(), k -> new HashMap<>()).put(r.playerId(), r);
            }
        }
        List<TrendingPickups.Judged> judged = TrendingPickups.judge(completedAdds, headers, ranks, throughWeek, eligible);
        boolean anyJudged = judged.stream().anyMatch(j -> j.verdict() != TrendingPickups.Verdict.NOT_JUDGED);
        Optional<OffsetDateTime> earliest = anyJudged ? Optional.empty() : sportTrending.earliestSnapshotAt(sport);
        return trendingTonyFromJudged(judged, earliest, last, league.complete(), playersBySleeperId, rosterIds,
                nameByRoster, avatarByRoster, managerByRoster);
    }

    /**
     * The shaping half of {@link #trendingTonySuperlative}, pure so {@code SeasonSuperlativesTrendingTonyTest}
     * drives it without Postgres.
     *
     * @param earliestSnapshot when trending history began for the sport; only consulted when nothing was
     *                         judged, to pick between the two unavailable reasons (F2)
     * @param lastPickupAt     the latest counted pickup's time, null when no counted pickup has one
     * @param seasonComplete   the league-season is finished; only then can "history began after every pickup"
     *                         be called "wasn't being recorded", since a live season's later pickups may yet be judged
     */
    static Superlative trendingTonyFromJudged(List<TrendingPickups.Judged> judged,
                                              Optional<OffsetDateTime> earliestSnapshot, Instant lastPickupAt,
                                              boolean seasonComplete,
                                              Map<String, Player> playersBySleeperId, Set<Integer> rosterIds,
                                              Map<Integer, String> nameByRoster, Map<Integer, String> avatarByRoster,
                                              Map<Integer, Long> managerByRoster) {
        int total = judged.size();
        int notJudged = (int) judged.stream().filter(j -> j.verdict() == TrendingPickups.Verdict.NOT_JUDGED).count();
        int judgedCount = total - notJudged;
        if (judgedCount == 0) {
            // R6 / F2: a card with nothing judged would have no judgingSince, so it is unavailable, never "nobody".
            // Review B1: "wasn't being recorded" is only true when there is no history at all, or the season is
            // over and history began after its last pickup. A live season (or a gap in history) is "not yet".
            boolean noHistoryYet = earliestSnapshot.isEmpty()
                    || (seasonComplete && lastPickupAt != null
                        && earliestSnapshot.get().toInstant().isAfter(lastPickupAt.plus(TRENDING_MATCH_WINDOW)));
            return unavailable(Kind.TRENDING_TONY, noHistoryYet
                    ? "Trending history wasn't being recorded yet for this season."
                    : "Nothing could be judged yet: trending history began on "
                            + earliestSnapshot.get().withOffsetSameInstant(ZoneOffset.UTC).toLocalDate()
                            + " (UTC), and no pickup since has a list within a day of it.");
        }
        // Review B5: the earliest pickup that could be judged (not the snapshot's time, which can postdate it).
        OffsetDateTime since = judged.stream().filter(j -> j.verdict() != TrendingPickups.Verdict.NOT_JUDGED)
                .map(j -> j.add().createdAt()).filter(Objects::nonNull)
                .min(Comparator.naturalOrder()).orElseThrow().atOffset(ZoneOffset.UTC);
        TrendingCoverage coverage = new TrendingCoverage(since, judgedCount, notJudged, total);

        Map<Integer, TrendingPickups.Tally> tally = TrendingPickups.tally(judged);
        List<TrendingPickups.Judged> trending = judged.stream()
                .filter(j -> j.verdict() == TrendingPickups.Verdict.TRENDING).toList();

        // Spec 058: ranked by SHARE -- the percentage of a team's judged pickups that were trending -- not by
        // count. A team below MIN_JUDGED_TO_RANK judged pickups is listed unranked with the reason: its share
        // is real but too small a sample to sit beside the others (1 of 1 would be 100%).
        Map<Integer, Double> shareByRoster = new HashMap<>();
        List<SuperlativeStandings.Entry> entries = new ArrayList<>();
        for (int id : rosterIds) {
            TrendingPickups.Tally t = tally.get(id);
            int judgedN = t == null ? 0 : t.judged();
            int trendingN = t == null ? 0 : t.trending();
            Holder h = holder(id, nameByRoster, avatarByRoster, managerByRoster);
            String note = judgedN == 0 ? null
                    : trendingN + " of " + judgedN + (judgedN == 1 ? " judged pickup" : " judged pickups") + " trending";
            if (judgedN >= TrendingPickups.MIN_JUDGED_TO_RANK) {
                double share = round1(100.0 * trendingN / judgedN);
                shareByRoster.put(id, share);
                entries.add(new SuperlativeStandings.Entry(h, share, note, null));
            } else {
                entries.add(new SuperlativeStandings.Entry(h, null, note, judgedN == 0 ? "no judged pickups"
                        : "only " + judgedN + " judged, needs " + TrendingPickups.MIN_JUDGED_TO_RANK));
            }
        }
        List<Standing> standings = SuperlativeStandings.rank(entries, false);

        // Players view: every trending pickup, all rosters; value is the trending rank, so lowest first.
        List<TrendingPickups.Judged> ordered = new ArrayList<>(trending);
        ordered.sort(Comparator.<TrendingPickups.Judged>comparingInt(j -> j.trendingRank())
                .thenComparingInt(j -> j.add().week())
                .thenComparingInt(j -> j.add().rosterId())
                .thenComparing(j -> j.add().playerId()));
        List<PlayerContribution> contributions = new ArrayList<>();
        int rank = 0;
        int prevRank = -1;
        for (int i = 0; i < ordered.size(); i++) {
            TrendingPickups.Judged j = ordered.get(i);
            if (j.trendingRank() != prevRank) rank = i + 1; // competition ranks, like every other list
            prevRank = j.trendingRank();
            Player p = playersBySleeperId.get(j.add().playerId());
            contributions.add(new PlayerContribution(rank, j.add().playerId(), p == null ? "Unknown player" : p.name(),
                    p == null ? null : p.primary().name(),
                    holder(j.add().rosterId(), nameByRoster, avatarByRoster, managerByRoster),
                    j.trendingRank(), "week " + j.add().week() + " · " + addTypeLabel(j.add().type())));
        }

        if (shareByRoster.isEmpty()) {
            return new Superlative(Kind.TRENDING_TONY, true, null, false, null, "PERCENT", List.of(),
                    "no team has " + TrendingPickups.MIN_JUDGED_TO_RANK + " judged pickups yet", List.of(), null,
                    List.of(), standings, List.of(), contributions, coverage);
        }
        double max = shareByRoster.values().stream().mapToDouble(Double::doubleValue).max().orElseThrow();
        if (max <= 0) {
            return new Superlative(Kind.TRENDING_TONY, true, null, false, null, "PERCENT", List.of(),
                    "no ranked team has picked up a trending player yet", List.of(), null, List.of(), standings,
                    List.of(), contributions, coverage);
        }
        // Holders are the same rounded shares the standings rank, so the card and the list can't disagree on a tie.
        List<Integer> topRosters = shareByRoster.entrySet().stream()
                .filter(e -> Double.compare(e.getValue(), max) == 0)
                .map(Map.Entry::getKey).sorted().toList();
        List<Holder> holders = topRosters.stream()
                .map(id -> holder(id, nameByRoster, avatarByRoster, managerByRoster)).toList();
        List<DetailRow> detail = new ArrayList<>();
        for (int id : topRosters) {
            // Review B6: the 3 best per holder (lowest rank, then week), like the Waiver Wire Warrior cap;
            // playerContributions keeps every pickup.
            trending.stream().filter(j -> j.add().rosterId() == id)
                    .sorted(Comparator.<TrendingPickups.Judged>comparingInt(j -> j.trendingRank())
                            .thenComparingInt(j -> j.add().week())
                            .thenComparing(j -> j.add().playerId()))
                    .limit(TRENDING_DETAIL_PER_HOLDER)
                    .forEach(j -> {
                        Player p = playersBySleeperId.get(j.add().playerId());
                        detail.add(new TrendingPickupDetail(j.add().playerId(),
                                p == null ? "Unknown player" : p.name(), p == null ? null : p.primary().name(),
                                id, j.add().week(), j.add().type(), j.trendingRank(), j.addCount(), j.snapshotAt()));
                    });
        }
        return new Superlative(Kind.TRENDING_TONY, true, null, false, max, "PERCENT", holders, null, detail,
                null, List.of(), standings, List.of(), contributions, coverage);
    }

    private static double round1(double d) {
        return Math.round(d * 10.0) / 10.0;
    }

    /** Holder detail rows shown per holder (hand-set, matches the Waiver Wire Warrior cap). */
    private static final int TRENDING_DETAIL_PER_HOLDER = 3;

    private static String addTypeLabel(String type) {
        return "WAIVER".equals(type) ? "waiver" : "free agent";
    }

    // ---------------------------------------------------------------- US4

    /**
     * JOEL_EMBIID (T048), per research R10 (amended 2026-09-23): every missed
     * game of a regular contributor, costed at his mean points per game
     * played. The rule itself is {@link AbsenceCost#compute} -- pure and
     * tested without Postgres (T046/T047); this method's own job is gathering
     * that pure function's inputs from this league-season's stored rows.
     *
     * <p><b>Never reads {@code Player.injuryStatus}</b> (FR-013): membership,
     * regularity and cost all come from stored {@code players_points},
     * {@code starters} and {@code player_absence}/{@code player_game} rows.
     */
    private Superlative absenceSuperlative(LeagueRepository.LeagueRow league, Set<Integer> scoredWeeksFinal,
                                           List<ParsedWeek> parsedWeeks, Map<String, Player> playersBySleeperId,
                                           boolean early, Set<Integer> rosterIds, Map<Integer, String> nameByRoster,
                                           Map<Integer, String> avatarByRoster, Map<Integer, Long> managerByRoster,
                                           List<PlayerGameRepository.Row> loadedGameRows,
                                           List<PlayerAbsenceRepository.Row> loadedAbsenceRows) {
        return absenceFromRows(leagues.scoringOf(league.id()), gameScoring, scoredWeeksFinal, parsedWeeks,
                playersBySleeperId, early, rosterIds, nameByRoster, avatarByRoster, managerByRoster,
                loadedGameRows, loadedAbsenceRows);
    }

    /**
     * The body of {@link #absenceSuperlative}, with every load handed in (spec 080 T015): the game and absence
     * rows are loaded once for {@code allPlayerIds ∪ starterIds} so EMPTY_SEAT can share them. They are cut back
     * to JOEL_EMBIID's own {@code allPlayerIds} (the {@code players_points} keys) first, so its never-walked
     * count, its unavailable gate and its costs are exactly what its own load produced (plan-review F14).
     * Package-private so a test can pin that without Postgres.
     */
    static Superlative absenceFromRows(Map<String, Double> scoring, GameScoringService gameScoring,
                                       Set<Integer> scoredWeeksFinal, List<ParsedWeek> parsedWeeks,
                                       Map<String, Player> playersBySleeperId, boolean early,
                                       Set<Integer> rosterIds, Map<Integer, String> nameByRoster,
                                       Map<Integer, String> avatarByRoster, Map<Integer, Long> managerByRoster,
                                       List<PlayerGameRepository.Row> loadedGameRows,
                                       List<PlayerAbsenceRepository.Row> loadedAbsenceRows) {

        // Membership per (roster, player): rosteredWeeks are the weeks he is a
        // key in that roster's players_points; startedWeeks are the subset of
        // those he actually started (research R11/T019: players_points keys are
        // this feature's membership rule, IR slots included).
        Map<Integer, Map<String, Set<Integer>>> rosteredByRosterPlayer = new HashMap<>();
        Map<Integer, Map<String, Set<Integer>>> startedByRosterPlayer = new HashMap<>();
        Set<String> allPlayerIds = new HashSet<>();
        for (ParsedWeek w : parsedWeeks) {
            for (String pid : w.playersPoints().keySet()) {
                allPlayerIds.add(pid);
                rosteredByRosterPlayer.computeIfAbsent(w.rosterId(), k -> new HashMap<>())
                        .computeIfAbsent(pid, k -> new TreeSet<>()).add(w.week());
                if (w.starters().contains(pid)) {
                    startedByRosterPlayer.computeIfAbsent(w.rosterId(), k -> new HashMap<>())
                            .computeIfAbsent(pid, k -> new TreeSet<>()).add(w.week());
                }
            }
        }

        List<AbsenceCost.RosterMembership> memberships = new ArrayList<>();
        for (var rosterEntry : rosteredByRosterPlayer.entrySet()) {
            int rosterId = rosterEntry.getKey();
            Map<String, Set<Integer>> startedForRoster = startedByRosterPlayer.getOrDefault(rosterId, Map.of());
            for (var playerEntry : rosterEntry.getValue().entrySet()) {
                memberships.add(new AbsenceCost.RosterMembership(rosterId, playerEntry.getKey(),
                        playerEntry.getValue(), startedForRoster.getOrDefault(playerEntry.getKey(), Set.of())));
            }
        }

        // Coordinator follow-up 2026-09-23, item 3: availability and coverage
        // are PER LEAGUE, not sport-season-wide. The per-game backfill
        // (POST /api/ingest/player-games/{id}) walks one league's rostered
        // players at a time, so a second same-sport-season league (this DB
        // genuinely has two NFL 2025 leagues) getting ingested does not make
        // this league's players "walked" -- games.playersWithGames(sport,
        // season) used to gate on the SPORT-SEASON union, silently hiding a
        // partial award for whichever league wasn't the one last backfilled.
        // "Walked" now means: this league's own rostered player has at least
        // one player_game OR player_absence row for the season (whichever
        // basis) -- a player nobody ever asked Sleeper about has neither.
        List<PlayerGameRepository.Row> gameRows = loadedGameRows.stream()
                .filter(r -> allPlayerIds.contains(r.sleeperPlayerId())).toList();
        List<PlayerAbsenceRepository.Row> allAbsenceRows = loadedAbsenceRows.stream()
                .filter(r -> allPlayerIds.contains(r.playerId())).toList();
        Set<String> neverWalked = neverWalked(allPlayerIds,
                gameRows.stream().map(PlayerGameRepository.Row::sleeperPlayerId).collect(Collectors.toSet()),
                allAbsenceRows.stream().map(PlayerAbsenceRepository.Row::playerId).collect(Collectors.toSet()));

        if (!allPlayerIds.isEmpty() && neverWalked.size() == allPlayerIds.size()) {
            return unavailable(Kind.JOEL_EMBIID,
                    "Game-by-game records for this season haven't loaded yet.");
        }

        // Coordinator follow-up 2026-09-23, item 4: bounded to THIS payload's
        // regular-season window -- player_game rows are shared across leagues
        // and seasons' worth of playoff/consolation weeks would otherwise
        // silently drag the mean up or down. Item 1: playedWeeksByPlayer (the
        // same filtered rows) replaces the season-wide playedAtLeastOneGame
        // set, so AbsenceCost.isRegularContributor's denominator is only the
        // weeks he actually had a chance to play, not every rostered week.
        BoundedPlayerGames bounded = boundedPlayerGames(gameRows, scoredWeeksFinal, scoring, gameScoring);
        Map<String, Double> pointsPerGame = bounded.pointsPerGame();
        Map<String, Set<Integer>> playedWeeksByPlayer = bounded.playedWeeksByPlayer();

        // UNCLASSIFIED rows (V23, coordinator follow-up 2026-09-23) never cost
        // a roster anything, but they still get reported -- persisted rather
        // than only counted at ingest time, so this coverage note is backed by
        // a real number instead of a standing, unbacked caveat.
        List<AbsenceCost.Absence> absenceRows = allAbsenceRows.stream()
                .filter(r -> scoredWeeksFinal.contains(r.week()) && !"UNCLASSIFIED".equals(r.basis()))
                .map(r -> new AbsenceCost.Absence(r.playerId(), r.week()))
                .toList();

        Map<Integer, AbsenceCost.RosterCost> byRoster =
                AbsenceCost.compute(memberships, playedWeeksByPlayer, pointsPerGame, absenceRows);

        // Per-player unclassified weeks (regular season only), to attribute to
        // whichever roster(s) actually held that player and rely on him as a
        // regular contributor.
        Map<String, Set<Integer>> unclassifiedWeeksByPlayer = new HashMap<>();
        for (PlayerAbsenceRepository.Row r : allAbsenceRows) {
            if (!"UNCLASSIFIED".equals(r.basis()) || !scoredWeeksFinal.contains(r.week())) continue;
            unclassifiedWeeksByPlayer.computeIfAbsent(r.playerId(), k -> new TreeSet<>()).add(r.week());
        }
        Map<Integer, Set<Integer>> unclassifiedWeeksByRoster = new HashMap<>();
        for (AbsenceCost.RosterMembership m : memberships) {
            if (!AbsenceCost.isRegularContributor(m, playedWeeksByPlayer)) continue;
            Set<Integer> weeks = unclassifiedWeeksByPlayer.get(m.playerId());
            if (weeks == null) continue;
            for (Integer wk : weeks) {
                if (m.rosteredWeeks().contains(wk)) {
                    unclassifiedWeeksByRoster.computeIfAbsent(m.rosterId(), k -> new TreeSet<>()).add(wk);
                }
            }
        }

        // Item 3's "some, not all" case: a coverage reason naming how many of
        // this league's rostered players were never walked at all, distinct
        // from (and reported alongside) the per-holder unclassified-week notes.
        List<String> leagueLevelReasons = neverWalked.isEmpty() ? List.of() : List.of(
                neverWalked.size() + " rostered player" + (neverWalked.size() == 1 ? "" : "s")
                        + " have no game-by-game records yet.");

        return absenceWinners(byRoster, unclassifiedWeeksByRoster, leagueLevelReasons, scoredWeeksFinal.size(), early,
                rosterIds, playersBySleeperId, nameByRoster, avatarByRoster, managerByRoster);
    }

    /**
     * The "pick winners from the per-roster map" step of {@link #absenceSuperlative}, extracted so the
     * empty-state rule below is testable without Postgres (spec 010 T010).
     */
    static Superlative absenceWinners(Map<Integer, AbsenceCost.RosterCost> byRoster,
                                      Map<Integer, Set<Integer>> unclassifiedWeeksByRoster,
                                      List<String> leagueLevelReasons, int weeksScored, boolean early,
                                      Set<Integer> rosterIds, Map<String, Player> playersBySleeperId,
                                      Map<Integer, String> nameByRoster, Map<Integer, String> avatarByRoster,
                                      Map<Integer, Long> managerByRoster) {
        // B6: an empty card must not read as a flat zero when some rosters' weeks are unknown, not zero.
        long unclassifiedRosters = unclassifiedWeeksByRoster.values().stream().filter(w -> !w.isEmpty()).count();
        List<String> emptyReasons = new ArrayList<>(leagueLevelReasons);
        if (unclassifiedRosters > 0) {
            emptyReasons.add(unclassifiedRosters + (unclassifiedRosters == 1 ? " roster had" : " rosters had")
                    + " weeks that couldn't be classified as a bye or a missed game");
        }
        Coverage emptyCoverage = emptyReasons.isEmpty() ? null : new Coverage(weeksScored, 0, emptyReasons);
        if (byRoster.isEmpty()) {
            return new Superlative(Kind.JOEL_EMBIID, true, null, early, null, "POINTS", List.of(),
                    "nobody's been bitten yet", List.of(), emptyCoverage);
        }

        double max = byRoster.values().stream().mapToDouble(AbsenceCost.RosterCost::totalPointsLost).max().orElseThrow();
        // Plan amendment 9 (R4): same rule as the waiver award -- absent rosters are a real 0 in the
        // standings, so a best value of 0 or less crowns nobody.
        if (max <= 0) {
            return new Superlative(Kind.JOEL_EMBIID, true, null, early, null, "POINTS", List.of(),
                    "no absence has cost anyone points yet", List.of(), emptyCoverage);
        }
        List<Integer> topRosters = byRoster.entrySet().stream()
                .filter(e -> Double.compare(e.getValue().totalPointsLost(), max) == 0)
                .map(Map.Entry::getKey)
                .sorted()
                .toList();
        List<Holder> holders = topRosters.stream()
                .map(id -> holder(id, nameByRoster, avatarByRoster, managerByRoster))
                .toList();

        Coverage coverage = mergeCoverage(leagueLevelReasons,
                unclassifiedCoverage(topRosters, unclassifiedWeeksByRoster, weeksScored), weeksScored);

        List<DetailRow> detail = new ArrayList<>();
        for (int id : topRosters) {
            for (AbsenceCost.PlayerCost pc : byRoster.get(id).players().stream().limit(3).toList()) {
                Player p = playersBySleeperId.get(pc.playerId());
                detail.add(new AbsenceDetail(pc.playerId(), p == null ? "Unknown player" : p.name(),
                        p == null ? null : p.primary().name(), id, pc.weeksMissed(), pc.gamesMissed(),
                        pc.pointsPerGame(), pc.estimatedPointsLost(), true));
            }
        }

        return new Superlative(Kind.JOEL_EMBIID, true, null, early, round2(max), "POINTS", holders, null,
                detail, coverage, List.of(),
                absenceStandings(byRoster, unclassifiedWeeksByRoster, rosterIds, nameByRoster, avatarByRoster,
                        managerByRoster), List.of(),
                absenceContributions(byRoster, rosterIds, playersBySleeperId, nameByRoster, avatarByRoster,
                        managerByRoster));
    }

    /**
     * Per holder, only when it actually happened (a count of 0 is not a
     * coverage gap): "N weeks couldn't be classified as a bye or a missed
     * game" for whichever holder(s) have an unclassified week among their own
     * regular contributors' rostered weeks (V23, coordinator follow-up
     * 2026-09-23) -- a caveat backed by a real, persisted count rather than a
     * standing, unbacked note. {@code null} when nobody has one. Package-
     * private so a test can drive it directly, without Postgres.
     */
    static Coverage unclassifiedCoverage(List<Integer> topRosters, Map<Integer, Set<Integer>> unclassifiedWeeksByRoster,
                                         int weeksScored) {
        List<String> reasons = topRosters.stream()
                .map(id -> Map.entry(id, unclassifiedWeeksByRoster.getOrDefault(id, Set.of()).size()))
                .filter(e -> e.getValue() > 0)
                .map(e -> "roster " + e.getKey() + ": " + e.getValue()
                        + (e.getValue() == 1 ? " week" : " weeks")
                        + " couldn't be classified as a bye or a missed game")
                .toList();
        return reasons.isEmpty() ? null : new Coverage(weeksScored, 0, reasons);
    }

    /**
     * Combines the league-level "N players never walked" reason (item 3) with
     * the per-holder unclassified-week reasons (already-built {@link Coverage}
     * or {@code null}) into one {@link Coverage}, since a {@code Superlative}
     * carries exactly one. {@code null} only when both sources are empty.
     * Package-private so a test can drive it directly, without Postgres.
     */
    static Coverage mergeCoverage(List<String> leagueLevelReasons, Coverage unclassified, int weeksScored) {
        if (leagueLevelReasons.isEmpty() && unclassified == null) return null;
        List<String> all = new ArrayList<>(leagueLevelReasons);
        if (unclassified != null) all.addAll(unclassified.reasons());
        return new Coverage(weeksScored, 0, all);
    }

    /**
     * Item 3 (coordinator follow-up 2026-09-23): which of THIS league's
     * rostered players have never been walked by the per-game backfill at
     * all -- no {@code player_game} row and no {@code player_absence} row for
     * the season, either basis. Deliberately not gated on {@code
     * games.playersWithGames(sport, season)} (sport-season-wide, shared with
     * every other league of the same sport and season): a second same-sport
     * -season league that HAS been backfilled would make that set non-empty
     * and silently hide the fact that THIS league was never walked. Package-
     * private and pure so a test can drive it directly, without Postgres.
     */
    static Set<String> neverWalked(Set<String> rosteredPlayerIds, Set<String> gamePlayerIds,
                                   Set<String> absencePlayerIds) {
        Set<String> out = new TreeSet<>();
        for (String pid : rosteredPlayerIds) {
            if (!gamePlayerIds.contains(pid) && !absencePlayerIds.contains(pid)) out.add(pid);
        }
        return out;
    }

    /**
     * Items 1 and 4 (coordinator follow-up 2026-09-23), computed together
     * since both come from the same regular-season-bounded pass over {@code
     * player_game} rows: each player's mean points per game played (bounded
     * to {@code scoredWeeks} -- unbounded, playoff and off-window weeks would
     * silently drag the mean up or down) and the distinct weeks he actually
     * played, which feeds {@link AbsenceCost#isRegularContributor}'s fixed
     * denominator (only weeks he had a chance to play, not every rostered
     * week). Package-private and pure so a test can drive it directly,
     * without Postgres.
     */
    record BoundedPlayerGames(Map<String, Double> pointsPerGame, Map<String, Set<Integer>> playedWeeksByPlayer) {}

    static BoundedPlayerGames boundedPlayerGames(List<PlayerGameRepository.Row> gameRows, Set<Integer> scoredWeeks,
                                                 Map<String, Double> scoring, GameScoringService gameScoring) {
        Map<String, List<Double>> scoresByPlayer = new HashMap<>();
        Map<String, Set<Integer>> playedWeeksByPlayer = new HashMap<>();
        for (PlayerGameRepository.Row row : gameRows) {
            if (!scoredWeeks.contains(row.week())) continue;
            double pts = gameScoring.score(scoring, JsonUtil.readMap(row.statsJson()));
            scoresByPlayer.computeIfAbsent(row.sleeperPlayerId(), k -> new ArrayList<>()).add(pts);
            playedWeeksByPlayer.computeIfAbsent(row.sleeperPlayerId(), k -> new TreeSet<>()).add(row.week());
        }
        Map<String, Double> pointsPerGame = new HashMap<>();
        scoresByPlayer.forEach((pid, scores) -> pointsPerGame.put(pid,
                round2(scores.stream().mapToDouble(Double::doubleValue).average().orElse(0.0))));
        return new BoundedPlayerGames(pointsPerGame, playedWeeksByPlayer);
    }

    // ---------------------------------------------------------------- US6

    /**
     * One qualifying stretch of weeks for one (roster, player, source)
     * (T057/T058). A player can generate up to two rows for the same roster
     * -- one SUSPENDED, one COMMISSIONER -- when both apply, since each
     * source's own qualifying weeks can differ and every detail row must
     * carry exactly one {@code source} (T057 e).
     */
    record ConductQualifyingWeeks(int rosterId, String playerId, String source, List<Integer> weeks, String reason) {}

    /**
     * UNETHICAL (T058): a player-week qualifies for roster {@code T} when he
     * is a key in {@code T}'s {@code players_points} that week (research
     * R11/T019's membership rule, same as JOEL_EMBIID) and either he was
     * captured suspended that week, or a commissioner conduct entry for this
     * league applies from that week on. Package-private and pure -- no
     * Postgres, no DB rows -- so {@code UnethicalAwardTest} (T057) can drive
     * it directly.
     *
     * <p>Spec 040: a conduct entry applies from {@code appliesFromWeek} through {@code appliesThroughWeek}
     * inclusive; a null through-week is the rest of the window (every pre-V38 row).
     */
    static Map<Integer, List<ConductQualifyingWeeks>> computeUnethical(
            Map<Integer, Map<String, Set<Integer>>> rosteredByRosterPlayer,
            Map<Integer, Set<String>> suspendedByWeek,
            List<LeagueConductRepository.Entry> conductEntries) {
        Map<Integer, List<ConductQualifyingWeeks>> out = new LinkedHashMap<>();
        for (Map.Entry<Integer, Map<String, Set<Integer>>> rosterEntry : rosteredByRosterPlayer.entrySet()) {
            int rosterId = rosterEntry.getKey();
            for (Map.Entry<String, Set<Integer>> playerEntry : rosterEntry.getValue().entrySet()) {
                String playerId = playerEntry.getKey();
                Set<Integer> rosteredWeeks = playerEntry.getValue();

                List<Integer> suspendedWeeks = rosteredWeeks.stream()
                        .filter(w -> suspendedByWeek.getOrDefault(w, Set.of()).contains(playerId))
                        .sorted()
                        .toList();
                if (!suspendedWeeks.isEmpty()) {
                    out.computeIfAbsent(rosterId, k -> new ArrayList<>())
                            .add(new ConductQualifyingWeeks(rosterId, playerId, "SUSPENDED", suspendedWeeks, null));
                }

                for (LeagueConductRepository.Entry ce : conductEntries) {
                    if (!ce.playerId().equals(playerId)) continue;
                    List<Integer> weeks = rosteredWeeks.stream()
                            .filter(w -> w >= ce.appliesFromWeek()
                                    && (ce.appliesThroughWeek() == null || w <= ce.appliesThroughWeek()))
                            .sorted()
                            .toList();
                    if (!weeks.isEmpty()) {
                        out.computeIfAbsent(rosterId, k -> new ArrayList<>())
                                .add(new ConductQualifyingWeeks(rosterId, playerId, "COMMISSIONER", weeks, ce.reason()));
                    }
                }
            }
        }
        return out;
    }

    /**
     * Spec 040 (research R7): each roster's award total, counting DISTINCT (player, week) pairs. A player can
     * have a SUSPENDED and a COMMISSIONER row over the same weeks; summing {@code weeks().size()} per row
     * counted that player-week twice. Rows still list their own sources -- only the total dedupes.
     * Package-private and pure so the test and {@code unethicalSuperlative} share one implementation.
     */
    static Map<Integer, Integer> unethicalTotals(Map<Integer, List<ConductQualifyingWeeks>> byRoster) {
        Map<Integer, Integer> totals = new HashMap<>();
        byRoster.forEach((rosterId, rows) -> {
            Set<String> playerWeeks = new HashSet<>();
            for (ConductQualifyingWeeks r : rows) {
                for (int w : r.weeks()) playerWeeks.add(r.playerId() + "@" + w);
            }
            totals.put(rosterId, playerWeeks.size());
        });
        return totals;
    }

    // ------------------------------------------- the commissioner's list (spec 040, US2)

    /** One roster an entry charges, with the weeks. */
    public record RosterCharge(Holder team, List<Integer> weeks) {}

    /**
     * What one conduct entry costs today. {@code playerWeeks} is distinct (roster, week) pairs charged by this
     * entry alone; {@code alsoFlaggedBySleeperWeeks} are charged weeks Sleeper's own suspension capture also
     * covers -- the award counts each player-week once, so those add nothing on top (plan-review F9).
     */
    public record EntryCharges(List<RosterCharge> charges, int playerWeeks, List<Integer> alsoFlaggedBySleeperWeeks) {}

    /** A player who can be put on the list. {@code fantasyTeam} is null when no roster is known to hold him. */
    public record ConductCandidate(String playerId, Holder fantasyTeam) {}

    public record ConductView(Map<Long, EntryCharges> chargesByEntryId, List<ConductCandidate> candidates) {}

    /**
     * For the conduct-list page: per-entry charges and the picker's candidates for ONE league row (the row the
     * URL names, which can be a season with no scored week yet). One load of the week breakdowns and one
     * in-memory pass per entry -- no per-entry queries.
     *
     * <p>Candidates are every id in {@code roster_season.players} (null-safe: null means never fetched, and
     * that roster contributes nothing) plus every id in any stored week's {@code players_points}. A candidate's
     * team comes from {@code roster_season.players}; for a roster whose list was never fetched it falls back to
     * who held him in the latest stored week (plan-review F4b).
     */
    public ConductView conductView(LeagueRepository.LeagueRow league, List<LeagueConductRepository.Entry> entries) {
        ScoredWindow window = scoredWindow(league);
        List<RosterWeekPointsRepository.WeekBreakdown> all = weekPoints.breakdownsFor(league.id(), league.season());

        Map<Integer, String> nameByRoster = new HashMap<>();
        Map<Integer, String> avatarByRoster = new HashMap<>();
        Map<Integer, Long> managerByRoster = new HashMap<>();
        teamMaps(league.id(), nameByRoster, avatarByRoster, managerByRoster);
        Map<Integer, String> usernameByRoster = new HashMap<>();
        for (RosterSeasonRepository.StandingRow s : rosterSeasons.forLeague(league.id())) {
            usernameByRoster.put(s.rosterId(), s.managerName());
        }

        // Charges: the regular-season scored window only, same membership rule as the award.
        List<ParsedWeek> scored = parseWeeks(all.stream().filter(w -> window.scoredWeeks().contains(w.week())).toList());
        Map<Integer, Map<String, Set<Integer>>> rostered = new HashMap<>();
        for (ParsedWeek w : scored) {
            for (String pid : w.playersPoints().keySet()) {
                rostered.computeIfAbsent(w.rosterId(), k -> new HashMap<>())
                        .computeIfAbsent(pid, k -> new TreeSet<>()).add(w.week());
            }
        }
        Map<Integer, Set<String>> suspendedByWeek = statusCaptures.suspendedIn(league.sport(), league.season());
        Map<Integer, List<ConductQualifyingWeeks>> sleeperRows = computeUnethical(rostered, suspendedByWeek, List.of());

        Map<Long, EntryCharges> charges = new LinkedHashMap<>();
        for (LeagueConductRepository.Entry e : entries) {
            Map<Integer, List<ConductQualifyingWeeks>> mine = computeUnethical(rostered, Map.of(), List.of(e));
            List<RosterCharge> perRoster = new ArrayList<>();
            Set<Integer> flagged = new TreeSet<>();
            int playerWeeks = 0;
            for (int rosterId : new TreeSet<>(mine.keySet())) {
                List<Integer> weeks = mine.get(rosterId).stream()
                        .filter(r -> r.playerId().equals(e.playerId()))
                        .flatMap(r -> r.weeks().stream()).distinct().sorted().toList();
                if (weeks.isEmpty()) continue;
                playerWeeks += weeks.size();
                perRoster.add(new RosterCharge(
                        withUsername(holder(rosterId, nameByRoster, avatarByRoster, managerByRoster), usernameByRoster),
                        weeks));
                for (ConductQualifyingWeeks sr : sleeperRows.getOrDefault(rosterId, List.of())) {
                    if (!sr.playerId().equals(e.playerId())) continue;
                    for (int w : sr.weeks()) if (weeks.contains(w)) flagged.add(w);
                }
            }
            charges.put(e.id(), new EntryCharges(perRoster, playerWeeks, List.copyOf(flagged)));
        }

        // Candidates.
        RosterSeasonRepository.RosterPlayers current = rosterSeasons.rosterPlayers(league.id());
        Map<String, Integer> holderByPlayer = new HashMap<>(current.holderByPlayer());
        Set<String> candidateIds = new TreeSet<>(holderByPlayer.keySet());
        List<ParsedWeek> everyWeek = parseWeeks(all);
        int latest = everyWeek.stream().mapToInt(ParsedWeek::week).max().orElse(-1);
        for (ParsedWeek w : everyWeek) {
            candidateIds.addAll(w.playersPoints().keySet());
            if (w.week() == latest && current.rostersWithoutPlayers().contains(w.rosterId())) {
                for (String pid : w.playersPoints().keySet()) holderByPlayer.putIfAbsent(pid, w.rosterId());
            }
        }
        List<ConductCandidate> candidates = new ArrayList<>();
        for (String pid : candidateIds) {
            Integer rosterId = holderByPlayer.get(pid);
            candidates.add(new ConductCandidate(pid, rosterId == null ? null
                    : withUsername(holder(rosterId, nameByRoster, avatarByRoster, managerByRoster), usernameByRoster)));
        }
        return new ConductView(charges, candidates);
    }

    /**
     * (T058, amended 2026-09-23 after live verification): names WHICH source
     * came up empty rather than always blaming "no suspension captured" --
     * live, a capture already existed (just not one that caught a rostered
     * player), and the old fixed string was simply wrong in that case. The
     * commissioner clause is appended only when that list is actually empty,
     * never when it merely failed to produce a qualifying week (an entry
     * whose {@code appliesFromWeek} hasn't been reached yet is a real,
     * non-empty list that just doesn't qualify anyone today). Package-private
     * and pure so a test can drive all four combinations without Postgres.
     */
    static String unethicalEmptyReason(boolean anyCapture, boolean conductListEmpty) {
        String base = anyCapture
                ? "no rostered player has been suspended in a tracked week"
                : "suspension tracking hasn't covered a scored week yet";
        return conductListEmpty ? base + ", and the commissioner's list is empty" : base;
    }

    /**
     * Gathers this league-season's stored rows for {@link #computeUnethical}
     * and shapes its output into CONDUCT detail rows. Always {@code
     * available: true} (contract): with nothing captured and an empty
     * conduct list it is {@code holders: []} with an {@code emptyReason}
     * naming both sources.
     *
     * <p>Unit is {@code GAMES} (T058): the value counted is total qualifying
     * player-weeks per roster, not points or wins. {@code GAMES} is the
     * closest existing wire unit already used for a plain count
     * ({@code CLOSE_LOSSES}); a new literal isn't added here because
     * {@code web/src/api.ts}'s {@code Superlative.unit} type is a fixed
     * {@code 'POINTS' | 'WINS' | 'GAMES'} union the frontend already ships
     * with, and widening it is outside this backend task.
     */
    private Superlative unethicalSuperlative(LeagueRepository.LeagueRow league, List<ParsedWeek> parsedWeeks,
                                             Map<String, Player> playersBySleeperId, boolean early,
                                             Set<Integer> rosterIds, Map<Integer, String> nameByRoster, Map<Integer, String> avatarByRoster,
                                             Map<Integer, Long> managerByRoster) {
        Sport sport = league.sport();

        Map<Integer, Map<String, Set<Integer>>> rosteredByRosterPlayer = new HashMap<>();
        for (ParsedWeek w : parsedWeeks) {
            for (String pid : w.playersPoints().keySet()) {
                rosteredByRosterPlayer.computeIfAbsent(w.rosterId(), k -> new HashMap<>())
                        .computeIfAbsent(pid, k -> new TreeSet<>()).add(w.week());
            }
        }

        Map<Integer, Set<String>> suspendedByWeek = statusCaptures.suspendedIn(sport, league.season());
        List<LeagueConductRepository.Entry> conductEntries = conduct.forLeague(league.id());

        Map<Integer, List<ConductQualifyingWeeks>> byRoster =
                computeUnethical(rosteredByRosterPlayer, suspendedByWeek, conductEntries);

        if (byRoster.isEmpty()) {
            // "Any week" captured, not just a week inside this payload's own
            // window: a capture past throughWeek still means tracking HAS
            // started, just that nothing rostered was ever tagged within a
            // week this league has actually scored (T058 amendment,
            // 2026-09-23 live verification).
            boolean anyCapture = !statusCaptures.capturedWeeks(sport, league.season()).isEmpty();
            String emptyReason = unethicalEmptyReason(anyCapture, conductEntries.isEmpty());
            return new Superlative(Kind.UNETHICAL, true, null, early, null, "GAMES", List.of(),
                    emptyReason, List.of(), null);
        }

        Map<Integer, Integer> totalByRoster = unethicalTotals(byRoster);

        int max = totalByRoster.values().stream().mapToInt(Integer::intValue).max().orElseThrow();
        List<Integer> topRosters = totalByRoster.entrySet().stream()
                .filter(e -> e.getValue() == max)
                .map(Map.Entry::getKey)
                .sorted()
                .toList();
        List<Holder> holders = topRosters.stream()
                .map(id -> holder(id, nameByRoster, avatarByRoster, managerByRoster))
                .toList();

        List<DetailRow> detail = new ArrayList<>();
        for (int id : topRosters) {
            for (ConductQualifyingWeeks row : byRoster.get(id)) {
                Player p = playersBySleeperId.get(row.playerId());
                detail.add(new ConductDetail(row.playerId(), p == null ? "Unknown player" : p.name(), id,
                        row.source(), row.weeks(), row.reason()));
            }
        }

        return new Superlative(Kind.UNETHICAL, true, null, early, (double) max, "GAMES", holders, null, detail, null,
                List.of(), conductStandings(totalByRoster, rosterIds, nameByRoster, avatarByRoster, managerByRoster),
                List.of(),
                unethicalContributions(byRoster, rosterIds, playersBySleeperId, nameByRoster, avatarByRoster,
                        managerByRoster));
    }

    // ---------------------------------------------------------------- spec 080 wiring

    /**
     * EMPTY_SEAT (spec 080): gathers the rows, {@link DeadSlots#judge} decides. Unavailable exactly when
     * JOEL_EMBIID's own "never walked == all" gate holds (F14), or when no scored week stored a lineup (F12).
     */
    private Superlative emptySeatSuperlative(LeagueRepository.LeagueRow league, Set<Integer> storedWeeks,
                                             Set<Integer> leagueFinalWeeks,
                                             Set<String> allPlayerIds, List<DeadSlots.Lineup> storedLineups,
                                             List<PlayerGameRepository.Row> gameRows,
                                             List<PlayerAbsenceRepository.Row> absenceRows,
                                             Map<String, Player> playersBySleeperId, boolean early,
                                             NewSeasonAwards.Teams teams) {
        // CR-01: a week counts only when it is final for the league AND its per-game rows are final.
        // Otherwise a starter whose game hasn't been played or ingested yet reads as "had no game".
        List<SportWeekStatsRepository.Row> statRows = sportWeekStats.forSeason(league.sport(), league.season());
        Set<Integer> statsFinalWeeks = new HashSet<>();
        for (SportWeekStatsRepository.Row r : statRows) if (r.fin()) statsFinalWeeks.add(r.week());
        EmptySeatWeeks judgedWeeks = emptySeatWeeks(storedWeeks, leagueFinalWeeks, statsFinalWeeks);
        Set<Integer> scoredWeeks = judgedWeeks.judged();
        List<DeadSlots.Lineup> lineups = storedLineups.stream().filter(l -> scoredWeeks.contains(l.week())).toList();

        Set<String> walked = new HashSet<>();
        Set<String> gamePlayers = new HashSet<>();
        Map<String, Set<Integer>> playedWeeks = new HashMap<>();
        for (PlayerGameRepository.Row r : gameRows) {
            walked.add(r.sleeperPlayerId());
            gamePlayers.add(r.sleeperPlayerId());
            if (scoredWeeks.contains(r.week())) {
                playedWeeks.computeIfAbsent(r.sleeperPlayerId(), k -> new HashSet<>()).add(r.week());
            }
        }
        Map<String, Map<Integer, String>> basis = new HashMap<>();
        Set<String> absencePlayers = new HashSet<>();
        for (PlayerAbsenceRepository.Row r : absenceRows) {
            walked.add(r.playerId());
            absencePlayers.add(r.playerId());
            if (!scoredWeeks.contains(r.week())) continue;
            // A week with two absence rows keeps a conclusive basis over UNCLASSIFIED.
            basis.computeIfAbsent(r.playerId(), k -> new HashMap<>())
                    .merge(r.week(), r.basis(), (a, b) -> "UNCLASSIFIED".equals(a) ? b : a);
        }
        Set<String> ownNeverWalked = neverWalked(allPlayerIds, gamePlayers, absencePlayers);
        if (!allPlayerIds.isEmpty() && ownNeverWalked.size() == allPlayerIds.size()) {
            return unavailable(Kind.EMPTY_SEAT, "Game-by-game records for this season haven't loaded yet.");
        }
        if (lineups.stream().noneMatch(DeadSlots.Lineup::hasStoredLineup)) {
            return unavailable(Kind.EMPTY_SEAT, "Lineups aren't stored for this league.");
        }
        DeadSlots.Result res = DeadSlots.judge(lineups, playedWeeks, basis, walked, statsFinalWeeks);
        return NewSeasonAwards.emptySeat(res, lineups, scoredWeeks.size(), judgedWeeks.excluded(), early,
                playersBySleeperId, teams);
    }

    /**
     * F9 plus CR-05: a run reaching the last scored week is "still going" while the regular season has weeks
     * left, or while that last week is itself not final (its result is provisional and could end the run).
     */
    static boolean seasonOpen(Integer regularSeasonEnd, int throughWeek, boolean leagueComplete,
                              boolean throughWeekFinal) {
        boolean seasonHasWeeksLeft = regularSeasonEnd != null ? throughWeek < regularSeasonEnd : !leagueComplete;
        return seasonHasWeeksLeft || !throughWeekFinal;
    }

    /** The weeks EMPTY_SEAT judges, and the stored weeks it leaves out as not final yet. */
    record EmptySeatWeeks(Set<Integer> judged, List<Integer> excluded) {}

    /**
     * Pure (CR-01): of the stored regular-season weeks, judge only those final for the league and whose
     * per-game rows are final; the rest are excluded, ascending.
     */
    static EmptySeatWeeks emptySeatWeeks(Set<Integer> storedWeeks, Set<Integer> leagueFinalWeeks,
                                         Set<Integer> statsFinalWeeks) {
        Set<Integer> judged = new TreeSet<>();
        List<Integer> excluded = new ArrayList<>();
        for (int w : new TreeSet<>(storedWeeks)) {
            if (leagueFinalWeeks.contains(w) && statsFinalWeeks.contains(w)) judged.add(w);
            else excluded.add(w);
        }
        return new EmptySeatWeeks(judged, excluded);
    }

    /** A paired game with each side's points replaced by the override-resolved score (CR-03). */
    static LeagueMatchupRepository.PairedGame resolvedGame(LeagueMatchupRepository.PairedGame g, long leagueId,
                                                           WeekScoreResolver.Resolution resolved) {
        return new LeagueMatchupRepository.PairedGame(g.season(), g.week(),
                g.aRosterId(), g.aManagerId(), g.aManager(), g.aAvatarId(),
                resolved.points(leagueId, g.week(), g.aRosterId(), g.aPoints()),
                g.bRosterId(), g.bManagerId(), g.bManager(), g.bAvatarId(),
                resolved.points(leagueId, g.week(), g.bRosterId(), g.bPoints()));
    }

    /** FLEECED (spec 080): {@link TradeVerdictService#evaluate} loads, {@link TradeBalance#compute} decides. */
    private Superlative fleecedSuperlative(LeagueRepository.LeagueRow league,
                                           List<LeagueTransactionRepository.Row> txRows,
                                           List<RosterWeekPointsRepository.WeekBreakdown> leagueBreakdowns,
                                           List<ParsedWeek> parsedWeeks, Map<String, Player> playersBySleeperId,
                                           Map<Integer, Long> managerByRoster, Integer regularSeasonEnd,
                                           boolean early, int weeksScored, WeekScoreResolver.Resolution resolved,
                                           NewSeasonAwards.Teams teams) {
        if (txRows.isEmpty()) {
            return unavailable(Kind.FLEECED, "Transactions for this league haven't loaded yet.");
        }
        if (parsedWeeks.stream().noneMatch(w -> !w.playersPoints().isEmpty())) {
            return unavailable(Kind.FLEECED, "Per-player scores for this league haven't loaded yet.");
        }
        TradeVerdictService.Evaluation ev =
                tradeVerdicts.evaluate(league, txRows, leagueBreakdowns, playersBySleeperId, managerByRoster);
        TradeBalance.Result res = TradeBalance.compute(ev.trades(), regularSeasonEnd);
        Map<String, String> externalNames = ExternalPlayerNames.names(
                ExternalPlayerNames.espnLinks(txRows, playerLinks, league.sport().code()));
        Set<Integer> correctedWeeks = new TreeSet<>();
        for (int w : res.countedWeeks()) {
            if (resolved.source(league.id(), w) != WeekScoreResolver.Source.FEED) correctedWeeks.add(w);
        }
        return NewSeasonAwards.fleeced(ev, res, playersBySleeperId, externalNames, early, weeksScored,
                correctedWeeks, teams);
    }

    // ------------------------------------------------- full standings (spec 010)

    /*
     * One function per kind family, each package-private and static so a test can drive it without
     * Postgres. Every one returns each id in rosterIds exactly once (plan amendment 7 / FR-012: the
     * universe is every roster_season row, orphans included -- never nameByRoster.keySet()). A source
     * row whose roster isn't in rosterIds is skipped (plan amendment 13, R11): the universe is the
     * contract, and the IT fails loudly if the winner's roster ever falls outside it.
     */

    /** HIGHEST_WEEK / LOWEST_WEEK: each roster's best (or worst) single week, from the same rows the winner uses. */
    static List<Standing> weekScoreStandings(List<RosterWeekPointsRepository.WeekBreakdown> rows,
                                             Set<Integer> rosterIds, boolean highest,
                                             Map<Integer, String> nameByRoster, Map<Integer, String> avatarByRoster,
                                             Map<Integer, Long> managerByRoster) {
        Map<Integer, Double> bestValue = new HashMap<>();
        Map<Integer, Integer> bestWeek = new HashMap<>();
        for (RosterWeekPointsRepository.WeekBreakdown w : rows) {
            if (!rosterIds.contains(w.rosterId())) continue; // R11: not in the roster universe
            double v = round2(w.startersPoints());
            Double cur = bestValue.get(w.rosterId());
            int c = cur == null ? 0 : Double.compare(v, cur);
            boolean better = cur == null || (highest ? c > 0 : c < 0);
            // A roster tying its own extreme keeps the earliest week, so the note is deterministic.
            boolean earlierTie = cur != null && c == 0 && w.week() < bestWeek.get(w.rosterId());
            if (better || earlierTie) {
                bestValue.put(w.rosterId(), v);
                bestWeek.put(w.rosterId(), w.week());
            }
        }
        List<SuperlativeStandings.Entry> entries = new ArrayList<>();
        for (int id : rosterIds) {
            Holder team = holder(id, nameByRoster, avatarByRoster, managerByRoster);
            Double v = bestValue.get(id);
            entries.add(v == null
                    ? new SuperlativeStandings.Entry(team, null, null, "no scored weeks")
                    : new SuperlativeStandings.Entry(team, v, "week " + bestWeek.get(id), null));
        }
        return SuperlativeStandings.rank(entries, !highest);
    }

    /** One roster's best game for BIGGEST_BLOWOUT / CLOSEST_GAME. */
    private record MarginPick(double margin, int week, int opponentId, String verb) {}

    /**
     * BIGGEST_BLOWOUT ({@code closest == false}): each roster's largest winning margin, high to low.
     * CLOSEST_GAME ({@code closest == true}): each roster's smallest margin in any game, win or lose,
     * low to high -- so the loser of the closest game shares rank 1 with its winner, even though only
     * the winner is in {@code holders} (plan amendment 2). The winner is decided exactly as
     * {@code LeagueRecordService.margin} does ({@code aPoints >= bPoints}), and the margin is a
     * {@code BigDecimal} subtraction (R9), so a tie the card sees is a tie here.
     */
    static List<Standing> marginStandings(List<LeagueMatchupRepository.PairedGame> games, Set<Integer> rosterIds,
                                          boolean closest, Map<Integer, String> nameByRoster,
                                          Map<Integer, String> avatarByRoster, Map<Integer, Long> managerByRoster) {
        Map<Integer, MarginPick> best = new HashMap<>();
        for (LeagueMatchupRepository.PairedGame g : games) {
            int cmp = g.aPoints().compareTo(g.bPoints());
            // B5: a tie is nobody's blowout win. Degenerate case accepted: a season where every game is
            // tied -- the card would still name a 0-margin holder while standings say "no wins yet".
            if (!closest && cmp == 0) continue;
            boolean aWon = cmp >= 0;
            double margin = (aWon ? g.aPoints().subtract(g.bPoints()) : g.bPoints().subtract(g.aPoints())).doubleValue();
            if (closest) {
                String aVerb = cmp == 0 ? "tied with" : aWon ? "won vs" : "lost to";
                String bVerb = cmp == 0 ? "tied with" : aWon ? "lost to" : "won vs";
                considerMargin(best, rosterIds, g.aRosterId(), margin, g.week(), g.bRosterId(), aVerb, true);
                considerMargin(best, rosterIds, g.bRosterId(), margin, g.week(), g.aRosterId(), bVerb, true);
            } else {
                considerMargin(best, rosterIds, aWon ? g.aRosterId() : g.bRosterId(), margin, g.week(),
                        aWon ? g.bRosterId() : g.aRosterId(), "vs", false);
            }
        }
        List<SuperlativeStandings.Entry> entries = new ArrayList<>();
        for (int id : rosterIds) {
            Holder team = holder(id, nameByRoster, avatarByRoster, managerByRoster);
            MarginPick p = best.get(id);
            if (p == null) {
                entries.add(new SuperlativeStandings.Entry(team, null, null, closest ? "no games yet" : "no wins yet"));
                continue;
            }
            String opp = nameByRoster.getOrDefault(p.opponentId(), "Roster " + p.opponentId());
            entries.add(new SuperlativeStandings.Entry(team, p.margin(), p.verb() + " " + opp + " · week " + p.week(), null));
        }
        return SuperlativeStandings.rank(entries, closest);
    }

    private static void considerMargin(Map<Integer, MarginPick> best, Set<Integer> rosterIds, int rosterId,
                                       double margin, int week, int opponentId, String verb, boolean smallerIsBetter) {
        if (!rosterIds.contains(rosterId)) return; // R11: not in the roster universe
        MarginPick cur = best.get(rosterId);
        boolean take;
        if (cur == null) {
            take = true;
        } else {
            int c = Double.compare(margin, cur.margin());
            if (c != 0) take = smallerIsBetter ? c < 0 : c > 0;
            else take = week < cur.week() || (week == cur.week() && opponentId < cur.opponentId());
        }
        if (take) best.put(rosterId, new MarginPick(margin, week, opponentId, verb));
    }

    /**
     * CLOSE_WINS / CLOSE_LOSSES: the count of close games. A roster in a paired game but absent from
     * {@code byRoster} is a real 0; a roster in no paired game at all wasn't measured (R12).
     */
    static List<Standing> closeGameStandings(Map<Integer, List<GameDetail>> byRoster, Set<Integer> rostersWithGames,
                                             Set<Integer> rosterIds, Map<Integer, String> nameByRoster,
                                             Map<Integer, String> avatarByRoster, Map<Integer, Long> managerByRoster) {
        List<SuperlativeStandings.Entry> entries = new ArrayList<>();
        for (int id : rosterIds) {
            Holder team = holder(id, nameByRoster, avatarByRoster, managerByRoster);
            if (!rostersWithGames.contains(id)) {
                entries.add(new SuperlativeStandings.Entry(team, null, null, "no games yet"));
                continue;
            }
            List<GameDetail> games = byRoster.getOrDefault(id, List.of());
            List<Integer> weeks = games.stream().map(GameDetail::week).sorted().toList();
            String note = weeks.isEmpty() ? null
                    : (weeks.size() == 1 ? "week " : "weeks ")
                    + weeks.stream().map(String::valueOf).collect(Collectors.joining(", "));
            entries.add(new SuperlativeStandings.Entry(team, (double) games.size(), note, null));
        }
        return SuperlativeStandings.rank(entries, false);
    }

    /**
     * LUCKIEST ({@code ascending == false}) / UNLUCKIEST ({@code ascending == true}), from the same
     * {@link ExpectedWinsService.TeamRow}s the winner is picked from. The value is {@code
     * winsAboveExpected} unrounded, exactly as {@link #luckSuperlative}'s {@code extreme} is.
     */
    static List<Standing> luckStandings(List<ExpectedWinsService.TeamRow> teams, Set<Integer> rosterIds,
                                        boolean ascending, Map<Integer, String> nameByRoster,
                                        Map<Integer, String> avatarByRoster, Map<Integer, Long> managerByRoster) {
        Map<Integer, ExpectedWinsService.TeamRow> byRoster = new HashMap<>();
        for (ExpectedWinsService.TeamRow t : teams) {
            if (rosterIds.contains(t.rosterId())) byRoster.put(t.rosterId(), t); // R11
        }
        List<SuperlativeStandings.Entry> entries = new ArrayList<>();
        for (int id : rosterIds) {
            Holder team = holder(id, nameByRoster, avatarByRoster, managerByRoster);
            ExpectedWinsService.TeamRow t = byRoster.get(id);
            entries.add(t == null
                    ? new SuperlativeStandings.Entry(team, null, null, "no expected-wins row")
                    : new SuperlativeStandings.Entry(team, t.winsAboveExpected(),
                            winsText(t.actualWins()) + " actual vs "
                                    + String.format(Locale.ROOT, "%.2f", t.expectedWins()) + " expected", null));
        }
        return SuperlativeStandings.rank(entries, ascending);
    }

    /** Actual wins can be a half (a tie counts half): "7" for a whole number, "5.5" otherwise. */
    private static String winsText(double wins) {
        return wins == Math.rint(wins) ? String.valueOf((long) wins) : String.format(Locale.ROOT, "%.1f", wins);
    }

    /** MOST_BENCH_POINTS: a roster with no valid lineup week wasn't measured, not a 0. */
    static List<Standing> benchStandings(Map<Integer, BenchAgg> byRoster, Set<Integer> rosterIds,
                                         Map<Integer, String> nameByRoster, Map<Integer, String> avatarByRoster,
                                         Map<Integer, Long> managerByRoster) {
        List<SuperlativeStandings.Entry> entries = new ArrayList<>();
        for (int id : rosterIds) {
            Holder team = holder(id, nameByRoster, avatarByRoster, managerByRoster);
            BenchAgg b = byRoster.get(id);
            entries.add(b == null
                    ? new SuperlativeStandings.Entry(team, null, null, "no usable lineup breakdown")
                    : new SuperlativeStandings.Entry(team, round2(b.pointsLeft()),
                            b.weeksCounted() + (b.weeksCounted() == 1 ? " week counted" : " weeks counted"), null));
        }
        return SuperlativeStandings.rank(entries, false);
    }

    /** WAIVER_WIRE_WARRIOR: a roster absent from the map credited nothing, which is a real 0. */
    static List<Standing> waiverStandings(Map<Integer, WaiverPickupAttribution.RosterTotal> byRoster,
                                          Set<Integer> rosterIds, Map<Integer, String> nameByRoster,
                                          Map<Integer, String> avatarByRoster, Map<Integer, Long> managerByRoster) {
        List<SuperlativeStandings.Entry> entries = new ArrayList<>();
        for (int id : rosterIds) {
            WaiverPickupAttribution.RosterTotal t = byRoster.get(id);
            entries.add(new SuperlativeStandings.Entry(holder(id, nameByRoster, avatarByRoster, managerByRoster),
                    round2(t == null ? 0.0 : t.totalPoints()), null, null));
        }
        return SuperlativeStandings.rank(entries, false);
    }

    /**
     * JOEL_EMBIID: absent is 0, but absent does not always mean nothing was missed -- every roster with
     * weeks whose absences couldn't be classified says so on its own row, winners included (plan
     * amendment 4 / FR-010). The card today says it only for the winners.
     */
    static List<Standing> absenceStandings(Map<Integer, AbsenceCost.RosterCost> byRoster,
                                           Map<Integer, Set<Integer>> unclassifiedWeeksByRoster,
                                           Set<Integer> rosterIds, Map<Integer, String> nameByRoster,
                                           Map<Integer, String> avatarByRoster, Map<Integer, Long> managerByRoster) {
        List<SuperlativeStandings.Entry> entries = new ArrayList<>();
        for (int id : rosterIds) {
            AbsenceCost.RosterCost c = byRoster.get(id);
            int unclassified = unclassifiedWeeksByRoster.getOrDefault(id, Set.of()).size();
            String note = unclassified == 0 ? null
                    : unclassified + (unclassified == 1 ? " week" : " weeks")
                    + " couldn't be classified as a bye or a missed game";
            entries.add(new SuperlativeStandings.Entry(holder(id, nameByRoster, avatarByRoster, managerByRoster),
                    round2(c == null ? 0.0 : c.totalPointsLost()), note, null));
        }
        return SuperlativeStandings.rank(entries, false);
    }

    /** UNETHICAL: qualifying player-weeks per roster; a roster absent from the map has none, a real 0. */
    static List<Standing> conductStandings(Map<Integer, Integer> totalByRoster, Set<Integer> rosterIds,
                                           Map<Integer, String> nameByRoster, Map<Integer, String> avatarByRoster,
                                           Map<Integer, Long> managerByRoster) {
        List<SuperlativeStandings.Entry> entries = new ArrayList<>();
        for (int id : rosterIds) {
            entries.add(new SuperlativeStandings.Entry(holder(id, nameByRoster, avatarByRoster, managerByRoster),
                    (double) totalByRoster.getOrDefault(id, 0), null, null));
        }
        return SuperlativeStandings.rank(entries, false);
    }

    // ------------------------------------------- per-player contributions (spec 040, US3)

    /** One un-ranked row of a team's award figure; {@link #rankContributions} orders and ranks them. */
    record RawContribution(Holder team, String playerId, String playerName, String position, double value,
                           String note) {}

    /**
     * Orders raw rows by value descending, then player name, then player id, then roster id, drops rows whose rounded value
     * is exactly zero (negative rows stay, ranked last, so the rows sum to the team figure), and assigns competition ranks (1, 1, 3). Values are rounded the way the team figure is.
     */
    static List<PlayerContribution> rankContributions(List<RawContribution> raw) {
        List<RawContribution> rows = new ArrayList<>();
        for (RawContribution r : raw) {
            if (round2(r.value()) != 0) rows.add(r); // negatives stay: the team total includes them (SC-004)
        }
        rows.sort(Comparator.<RawContribution>comparingDouble(r -> round2(r.value())).reversed()
                .thenComparing(RawContribution::playerName, String.CASE_INSENSITIVE_ORDER)
                .thenComparing(RawContribution::playerId, Comparator.nullsLast(Comparator.<String>naturalOrder()))
                .thenComparingInt(r -> r.team().rosterId()));
        List<PlayerContribution> out = new ArrayList<>();
        int rank = 0;
        Double prev = null;
        for (int i = 0; i < rows.size(); i++) {
            RawContribution r = rows.get(i);
            double v = round2(r.value());
            if (prev == null || Double.compare(prev, v) != 0) rank = i + 1;
            prev = v;
            out.add(new PlayerContribution(rank, r.playerId(), r.playerName(), r.position(), r.team(), v, r.note()));
        }
        return out;
    }

    static String playerName(Map<String, Player> playersBySleeperId, String playerId) {
        Player p = playersBySleeperId.get(playerId);
        return p == null ? "Unknown player" : p.name();
    }

    static String playerPosition(Map<String, Player> playersBySleeperId, String playerId) {
        Player p = playersBySleeperId.get(playerId);
        return p == null ? null : p.primary().name();
    }

    /** JOEL_EMBIID: every player of every roster in the standings' universe, value = estimated points lost. */
    static List<PlayerContribution> absenceContributions(Map<Integer, AbsenceCost.RosterCost> byRoster,
                                                         Set<Integer> rosterIds, Map<String, Player> playersBySleeperId,
                                                         Map<Integer, String> nameByRoster,
                                                         Map<Integer, String> avatarByRoster,
                                                         Map<Integer, Long> managerByRoster) {
        List<RawContribution> raw = new ArrayList<>();
        for (int id : rosterIds) {
            AbsenceCost.RosterCost c = byRoster.get(id);
            if (c == null) continue;
            Holder team = holder(id, nameByRoster, avatarByRoster, managerByRoster);
            for (AbsenceCost.PlayerCost pc : c.players()) {
                String note = pc.weeksMissed() + (pc.weeksMissed() == 1 ? " week missed" : " weeks missed")
                        + " · " + String.format(Locale.ROOT, "%.1f", pc.pointsPerGame()) + " pts/game";
                raw.add(new RawContribution(team, pc.playerId(), playerName(playersBySleeperId, pc.playerId()),
                        playerPosition(playersBySleeperId, pc.playerId()), pc.estimatedPointsLost(), note));
            }
        }
        return rankContributions(raw);
    }

    /** WAIVER_WIRE_WARRIOR: every credited pickup of every roster in the universe, value = points while started. */
    static List<PlayerContribution> waiverContributions(Map<Integer, WaiverPickupAttribution.RosterTotal> byRoster,
                                                        Set<Integer> rosterIds, Map<String, Player> playersBySleeperId,
                                                        Map<Integer, String> nameByRoster,
                                                        Map<Integer, String> avatarByRoster,
                                                        Map<Integer, Long> managerByRoster) {
        List<RawContribution> raw = new ArrayList<>();
        for (int id : rosterIds) {
            WaiverPickupAttribution.RosterTotal t = byRoster.get(id);
            if (t == null) continue;
            Holder team = holder(id, nameByRoster, avatarByRoster, managerByRoster);
            for (WaiverPickupAttribution.PlayerContribution pc : t.contributions()) {
                // addType is "WAIVER" or "FREE_AGENT" -- WaiverPickupAttribution drops everything else.
                String note = "added wk " + pc.addedWeek() + " · "
                        + ("WAIVER".equals(pc.addType()) ? "waiver" : "free agent");
                raw.add(new RawContribution(team, pc.playerId(), playerName(playersBySleeperId, pc.playerId()),
                        playerPosition(playersBySleeperId, pc.playerId()), pc.points(), note));
            }
        }
        return rankContributions(raw);
    }

    /**
     * UNETHICAL: one row per (roster, player), value = DISTINCT flagged weeks (the union across a player's
     * SUSPENDED and COMMISSIONER rows), so the per-team sum equals {@link #unethicalTotals}.
     */
    static List<PlayerContribution> unethicalContributions(Map<Integer, List<ConductQualifyingWeeks>> byRoster,
                                                           Set<Integer> rosterIds,
                                                           Map<String, Player> playersBySleeperId,
                                                           Map<Integer, String> nameByRoster,
                                                           Map<Integer, String> avatarByRoster,
                                                           Map<Integer, Long> managerByRoster) {
        List<RawContribution> raw = new ArrayList<>();
        for (int id : rosterIds) {
            List<ConductQualifyingWeeks> rows = byRoster.get(id);
            if (rows == null) continue;
            Holder team = holder(id, nameByRoster, avatarByRoster, managerByRoster);
            Map<String, TreeSet<Integer>> weeksByPlayer = new LinkedHashMap<>();
            Map<String, TreeSet<String>> sourcesByPlayer = new LinkedHashMap<>();
            for (ConductQualifyingWeeks r : rows) {
                weeksByPlayer.computeIfAbsent(r.playerId(), k -> new TreeSet<>()).addAll(r.weeks());
                sourcesByPlayer.computeIfAbsent(r.playerId(), k -> new TreeSet<>()).add(r.source());
            }
            weeksByPlayer.forEach((pid, weeks) -> {
                List<String> sources = new ArrayList<>();
                for (String src : sourcesByPlayer.get(pid)) {
                    sources.add("COMMISSIONER".equals(src) ? "Commissioner" : "Suspended");
                }
                String note = String.join(" + ", sources) + " · " + weekSpan(weeks);
                raw.add(new RawContribution(team, pid, playerName(playersBySleeperId, pid),
                        playerPosition(playersBySleeperId, pid), weeks.size(), note));
            });
        }
        return rankContributions(raw);
    }

    /** "wk 5" / "wks 5-7" / "wks 5-7, 9" (en dash): consecutive weeks collapse into a range. */
    static String weekSpan(SortedSet<Integer> weeks) {
        List<String> parts = new ArrayList<>();
        Integer start = null;
        Integer prev = null;
        for (int w : weeks) {
            if (start == null) {
                start = w;
            } else if (w != prev + 1) {
                parts.add(start.equals(prev) ? String.valueOf(start) : start + "–" + prev);
                start = w;
            }
            prev = w;
        }
        if (start != null) parts.add(start.equals(prev) ? String.valueOf(start) : start + "–" + prev);
        return (weeks.size() == 1 ? "wk " : "wks ") + String.join(", ", parts);
    }

    // -------------------------------------------------------------- shared

    /**
     * One roster-week's {@code players_points} parsed to numeric values and
     * its started-player set, computed once per payload (coordinator
     * follow-up 2026-09-23, item 6). Bench's own {@link
     * RealizedLineupService#bestLineup} call needs the raw JSON string, so it
     * still reads {@link RosterWeekPointsRepository.WeekBreakdown} directly --
     * this record serves the three helpers (waiver, absence, unethical) that
     * only ever needed the parsed map, and used to each parse it separately.
     */
    record ParsedWeek(int week, int rosterId, Map<String, Double> playersPoints, Set<String> starters) {}

    /**
     * Behaviour-preserving versus each superlative's own former copy of this
     * loop: a blank or missing {@code players_points} JSON becomes an EMPTY
     * map here (not a skipped week), the same as {@code waiverSuperlative}'s
     * former inline parse did -- a caller that needs to skip such a week
     * (absence/unethical did, via {@code continue}) gets the same effect for
     * free, since iterating an empty map's keys contributes nothing.
     */
    static List<ParsedWeek> parseWeeks(List<RosterWeekPointsRepository.WeekBreakdown> breakdowns) {
        List<ParsedWeek> out = new ArrayList<>();
        for (RosterWeekPointsRepository.WeekBreakdown w : breakdowns) {
            Map<String, Double> points = new HashMap<>();
            if (w.playersPointsJson() != null && !w.playersPointsJson().isBlank()) {
                JsonUtil.readMap(w.playersPointsJson()).forEach((pid, v) -> {
                    if (v instanceof Number n) points.put(pid, n.doubleValue());
                });
            }
            Set<String> starters = WeeklyReportService.startersOf(w.startersJson());
            out.add(new ParsedWeek(w.week(), w.rosterId(), points, starters));
        }
        return out;
    }

    private static Map<String, Player> playersBySleeperId(List<Player> all) {
        Map<String, Player> out = new HashMap<>();
        for (Player p : all) {
            if (p.sleeperId() != null) out.put(p.sleeperId(), p);
        }
        return out;
    }

    private static Superlative notBuiltYet(Kind kind) {
        return new Superlative(kind, false, "not built yet", false, null, null, List.of(), null, List.of(), null);
    }

    private static Superlative unavailable(Kind kind, String reason) {
        return new Superlative(kind, false, reason, false, null, null, List.of(), null, List.of(), null);
    }

    private static double round2(double d) {
        return Math.round(d * 100.0) / 100.0;
    }

    static Holder holder(int rosterId, Map<Integer, String> nameByRoster, Map<Integer, String> avatarByRoster,
                                 Map<Integer, Long> managerByRoster) {
        return new Holder(rosterId, managerByRoster.get(rosterId),
                nameByRoster.getOrDefault(rosterId, "Roster " + rosterId), null, avatarByRoster.get(rosterId));
    }

    /** Fills each holder's username after the kinds are built, so the kind builders keep their signatures. */
    static Superlative withUsernames(Superlative s, Map<Integer, String> usernameByRoster) {
        List<Holder> holders = s.holders().stream()
                .map(h -> withUsername(h, usernameByRoster))
                .toList();
        // Spec 010 (plan amendment 3): the standings rows' teams need their username too, or every row
        // after rank 1 would have none.
        List<Standing> standings = s.standings().stream()
                .map(r -> new Standing(r.rank(), withUsername(r.team(), usernameByRoster), r.value(), r.note(),
                        r.hasValue(), r.missingReason()))
                .toList();
        // Spec 040 (plan-review F2): the Players view's team chips need the username too.
        List<PlayerContribution> contributions = s.playerContributions().stream()
                .map(c -> new PlayerContribution(c.rank(), c.playerId(), c.playerName(), c.position(),
                        withUsername(c.team(), usernameByRoster), c.value(), c.note()))
                .toList();
        return new Superlative(s.kind(), s.available(), s.reason(), s.early(), s.value(), s.unit(), holders,
                s.emptyReason(), s.detail(), s.coverage(), s.playerHolders(), standings, s.playerStandings(),
                contributions, s.trendingCoverage());
    }

    private static Holder withUsername(Holder h, Map<Integer, String> usernameByRoster) {
        return h.username() != null ? h
                : new Holder(h.rosterId(), h.managerId(), h.teamName(), usernameByRoster.get(h.rosterId()), h.avatarId());
    }

    /** Same fallback chain as {@link ExpectedWinsService#forLeague}: member team name, else manager name, else "Roster N". */
    private void teamMaps(long leagueId, Map<Integer, String> nameByRoster, Map<Integer, String> avatarByRoster,
                          Map<Integer, Long> managerByRoster) {
        Map<Long, String> teamNameByManager = new HashMap<>();
        for (LeagueMemberRepository.MemberRow m : members.forLeague(leagueId)) {
            if (m.teamName() != null && !m.teamName().isBlank()) {
                teamNameByManager.put(m.managerId(), m.teamName());
            }
        }
        for (RosterSeasonRepository.StandingRow s : rosterSeasons.forLeague(leagueId)) {
            managerByRoster.put(s.rosterId(), s.managerId());
            avatarByRoster.put(s.rosterId(), s.avatarId());
            String name = s.managerId() == null ? null : teamNameByManager.get(s.managerId());
            if (name == null) name = s.managerName();
            if (name != null && !name.isBlank()) nameByRoster.put(s.rosterId(), name);
        }
    }
}
