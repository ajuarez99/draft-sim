package com.ballknowers.draftsim.engine;

import com.ballknowers.draftsim.domain.Player;
import com.ballknowers.draftsim.domain.Sport;
import com.ballknowers.draftsim.ingest.SportSchedule;
import com.ballknowers.draftsim.store.*;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.*;

/**
 * Loads what {@link TradeLab} needs for one league and one proposed trade (specs/081-trade-lab).
 * Read-only; nothing is stored. The rules live in {@link TradeLab}; this is plumbing, plus the
 * availability and validation gates the controller reports.
 */
@Service
public class TradeLabService {

    public static final String CAVEAT_FEED =
            "Player credits are Sleeper's public weekly feed; your team's official score can differ.";
    public static final String CAVEAT_NO_SCHEDULE = "Preseason adds were not filtered out (no schedule stored).";

    /** A request the caller got wrong: the controller answers 400 with this message. */
    public static final class InvalidTrade extends RuntimeException {
        public InvalidTrade(String message) {
            super(message);
        }
    }

    public record PlayerRef(String playerId, String name, String position, String team) {}

    public record Team(int rosterId, String teamName, String avatarId, List<PlayerRef> players) {}

    /** {@code myRosterId}, {@code reason} and {@code rostersAsOf} are nullable; {@code teams} is empty when unavailable. */
    public record Rosters(boolean available, String reason, int season, Sport sport, Integer myRosterId,
                          OffsetDateTime rostersAsOf, List<Team> teams) {}

    public record NamedPlayer(String playerId, String name) {}

    /** {@code pickupNames} names every player outside the trade that the page may mention: pickups and the entered locks of the week note. */
    public record Evaluation(int season, Sport sport, boolean lockInLeague, List<NamedPlayer> give,
                             List<NamedPlayer> get, Map<String, String> pickupNames,
                             Map<Integer, String> teamNames, TradeLab.Result result, List<String> caveats) {}

    /** Either unavailable (with a reason) or the loaded context for validation and evaluation. */
    private record Context(String unavailableReason, Integer myRosterId, List<Integer> weeks,
                           Map<Integer, Set<String>> rosterPlayers, Map<Integer, RosterOwners.RosterOwner> owners,
                           List<RosterSeasonRepository.StandingRow> standings) {}

    private final LeagueRepository leagues;
    private final LeagueMembership membership;
    private final RosterSeasonRepository rosterSeasons;
    private final LeagueMemberRepository members;
    private final RosterWeekPointsRepository weekPoints;
    private final ScoredWeeks scoredWeeks;
    private final LeagueTransactionRepository transactions;
    private final SportScheduleRepository schedules;
    private final PlayerRepository players;
    private final PlayerGameRepository playerGames;
    private final LockInService lockIns;
    private final WeekScoreResolver scoreResolver;
    private final EnteredLockRepository enteredLocks;
    private final SeasonBoxCache boxCache;
    private final GameScoringService gameScoring;

    public TradeLabService(LeagueRepository leagues, LeagueMembership membership, RosterSeasonRepository rosterSeasons,
                           LeagueMemberRepository members, RosterWeekPointsRepository weekPoints, ScoredWeeks scoredWeeks,
                           LeagueTransactionRepository transactions, SportScheduleRepository schedules,
                           PlayerRepository players, PlayerGameRepository playerGames, LockInService lockIns,
                           WeekScoreResolver scoreResolver, EnteredLockRepository enteredLocks,
                           SeasonBoxCache boxCache, GameScoringService gameScoring) {
        this.leagues = leagues;
        this.membership = membership;
        this.rosterSeasons = rosterSeasons;
        this.members = members;
        this.weekPoints = weekPoints;
        this.scoredWeeks = scoredWeeks;
        this.transactions = transactions;
        this.schedules = schedules;
        this.players = players;
        this.playerGames = playerGames;
        this.lockIns = lockIns;
        this.scoreResolver = scoreResolver;
        this.enteredLocks = enteredLocks;
        this.boxCache = boxCache;
        this.gameScoring = gameScoring;
    }

    // ------------------------------------------------------------------ entered locks (lock-entry addendum)

    /**
     * Saves the game the caller says they locked for one of their own players in one past week. The roster is
     * the caller's own, never a parameter. Throws {@link InvalidTrade} (a 400) when the caller has no roster,
     * the week is not one the lab covers, the league has no lock-ins, or the date is not one of that player's
     * games that week from his arrival on the caller's roster.
     */
    public void enterLock(LeagueRepository.LeagueRow league, String sleeperUserId, Integer week, String playerId,
                          String gameDate) {
        Context ctx = lockContext(league, sleeperUserId, week, playerId);
        if (gameDate == null || gameDate.isBlank()) throw new InvalidTrade("Pick the game you locked.");
        java.time.LocalDate date;
        try {
            date = java.time.LocalDate.parse(gameDate.trim());
        } catch (java.time.format.DateTimeParseException ex) {
            throw new InvalidTrade("The game date must look like 2026-11-23.");
        }
        int me = ctx.myRosterId();
        List<TradeLab.GameScore> games = gamesFor(league, me, week, playerId, transactions.forSeason(league.id(), league.season()));
        boolean known = false;
        for (TradeLab.GameScore g : games) if (g.date().equals(date)) known = true;
        if (!known) throw new InvalidTrade("That is not one of this player's games that week on your roster.");
        enteredLocks.upsert(league.id(), week, me, playerId, date, sleeperUserId.trim());
    }

    /** Removes the caller's entered lock (idempotent). Same gates as {@link #enterLock}, minus the date. */
    public void clearLock(LeagueRepository.LeagueRow league, String sleeperUserId, Integer week, String playerId) {
        Context ctx = lockContext(league, sleeperUserId, week, playerId);
        enteredLocks.delete(league.id(), week, ctx.myRosterId(), playerId);
    }

    private Context lockContext(LeagueRepository.LeagueRow league, String sleeperUserId, Integer week, String playerId) {
        Context ctx = context(league, sleeperUserId);
        if (ctx.unavailableReason() != null) throw new InvalidTrade(ctx.unavailableReason());
        if (week == null || !ctx.weeks().contains(week)) throw new InvalidTrade("That is not a week the trade lab covers.");
        if (playerId == null || playerId.isBlank()) throw new InvalidTrade("Pick a player.");
        if (!lockIns.isLockInLeague(league)) throw new InvalidTrade("This league has no lock-ins to enter.");
        return ctx;
    }

    /** One player's scored games in one week from his arrival on {@code rosterId}; empty when none or not on that roster. */
    private List<TradeLab.GameScore> gamesFor(LeagueRepository.LeagueRow league, int rosterId, int week, String playerId,
                                              List<LeagueTransactionRepository.Row> txRows) {
        boolean listed = false;
        boolean started = false;
        for (RosterWeekPointsRepository.WeekBreakdown b : weekPoints.breakdownsFor(league.id(), league.season())) {
            if (b.week() != week || b.rosterId() != rosterId) continue;
            TradeLab.Breakdown bd = breakdown(b);
            if (bd.points().containsKey(playerId)) listed = true;
            if (bd.starters() != null && bd.starters().contains(playerId)) started = true;
        }
        if (!listed && !started) throw new InvalidTrade("That player was not on your roster that week.");
        // A bench player has no lock in a lock-in league, so there is nothing to enter for him (CR-03).
        if (!started) throw new InvalidTrade("Only a starter's lock can be entered.");
        Map<String, Map<Integer, List<TradeLab.GameScore>>> raw = scoredGames(league, Set.of(playerId), Set.of(week));
        List<TradeLab.GameScore> all = raw.getOrDefault(playerId, Map.of()).getOrDefault(week, List.of());
        return TradeLab.gamesAfterArrival(WaiverPickupAttribution.completedAdds(txRows), week, rosterId, playerId, all);
    }

    /**
     * Played games per player per week, scored under the league's scoring, in date order. The game set is
     * {@link LockInService}'s: the All-Star game is no one's choice and a game with no minutes is no game.
     */
    private Map<String, Map<Integer, List<TradeLab.GameScore>>> scoredGames(LeagueRepository.LeagueRow league,
                                                                            Set<String> wanted, Set<Integer> weeks) {
        Map<String, Double> scoring = leagues.scoringOf(league.id());
        SeasonBoxCache.Season box = boxCache.get(Sport.NBA, league.season());
        Set<String> codes = NbaGameLines.seasonTeamCodes(box.teamGames());
        Map<String, Map<Integer, List<PlayerGameRepository.SeasonGame>>> grouped = new HashMap<>();
        for (PlayerGameRepository.SeasonGame g : box.games()) {
            if (g.sleeperPlayerId() == null || !wanted.contains(g.sleeperPlayerId())) continue;
            if (!weeks.contains(g.week())) continue;
            if (!NbaGameLines.isTeamGame(g, codes)) continue;
            if (AdvancedStats.num(g.stats(), "sp") <= 0) continue;
            grouped.computeIfAbsent(g.sleeperPlayerId(), k -> new HashMap<>())
                    .computeIfAbsent(g.week(), k -> new ArrayList<>()).add(g);
        }
        Comparator<PlayerGameRepository.SeasonGame> chrono = Comparator
                .comparing(PlayerGameRepository.SeasonGame::gameDate).thenComparing(PlayerGameRepository.SeasonGame::gameId);
        Map<String, Map<Integer, List<TradeLab.GameScore>>> out = new HashMap<>();
        grouped.forEach((pid, byWeek) -> byWeek.forEach((w, gs) -> {
            gs.sort(chrono);
            List<TradeLab.GameScore> scored = new ArrayList<>();
            for (PlayerGameRepository.SeasonGame g : gs) {
                scored.add(new TradeLab.GameScore(g.gameDate(), gameScoring.score(scoring, g.stats())));
            }
            out.computeIfAbsent(pid, k -> new HashMap<>()).put(w, scored);
        }));
        return out;
    }

    // ------------------------------------------------------------------ availability

    /** Either the reason this league has no trade lab for this caller, or the evaluated trade (CR-07: one context). */
    public record Answer(String unavailableReason, Evaluation evaluation) {}

    /**
     * Builds the context once, then either reports why there is no lab or evaluates the trade against that
     * same context, so a state flip between two reads cannot turn the answer into a 500.
     * Throws {@link InvalidTrade} for a bad request.
     */
    public Answer answer(LeagueRepository.LeagueRow league, String sleeperUserId, String partner,
                         List<String> give, List<String> get) {
        Context ctx = context(league, sleeperUserId);
        if (ctx.unavailableReason() != null) return new Answer(ctx.unavailableReason(), null);
        return new Answer(null, evaluate(ctx, league, parseRoster(partner), give, get));
    }

    private static Integer parseRoster(String s) {
        if (s == null || s.isBlank()) return null;
        try {
            return Integer.parseInt(s.trim());
        } catch (NumberFormatException ex) {
            throw new InvalidTrade("partner must be a roster id.");
        }
    }

    private Context context(LeagueRepository.LeagueRow league, String sleeperUserId) {
        if (!league.isSleeper()) return unavailable("Trade lab is Sleeper-only for now.");
        if (league.complete()) {
            return unavailable("This season is over. Trade lab looks at the season in progress.");
        }
        if (leagues.successorOf(league.sleeperId()).isPresent()) {
            return unavailable("This is not the current season of this league. Trade lab looks at the current season only.");
        }
        ScoredWeeks.Snapshot snap = scoredWeeks.of(league.id());
        Set<Integer> scorable = LockInService.scorable(snap.finalWeeks(), league.complete(), leagues.currentLeg(league.id()));
        Optional<LeagueRepository.PlayoffFormat> playoff = leagues.playoffFormat(league.id());
        List<Integer> weeks = new ArrayList<>(scorable);
        if (playoff.isPresent() && playoff.get().playoffWeekStart() >= 2) {
            int pws = playoff.get().playoffWeekStart();
            weeks.removeIf(w -> w >= pws);
        }
        Collections.sort(weeks);
        if (weeks.isEmpty()) return unavailable("Nothing to compare until a week is final.");

        RosterSeasonRepository.RosterPlayers rp = rosterSeasons.rosterPlayers(league.id());
        if (rp.holderByPlayer().isEmpty() || !rp.rostersWithoutPlayers().isEmpty()) {
            return unavailable("Rosters aren't loaded yet.");
        }
        List<RosterSeasonRepository.StandingRow> standings = rosterSeasons.forLeague(league.id());
        Optional<Long> manager = membership.callerManagerIn(league.id(), sleeperUserId);
        Integer mine = null;
        if (manager.isPresent()) {
            for (RosterSeasonRepository.StandingRow s : standings) {
                if (s.managerId() != null && s.managerId().equals(manager.get())) {
                    mine = s.rosterId();
                    break;
                }
            }
        }
        if (mine == null) {
            return new Context("You don't have a roster in this league.", null, weeks, Map.of(), Map.of(), standings);
        }
        Map<Integer, Set<String>> byRoster = new TreeMap<>();
        for (RosterSeasonRepository.StandingRow s : standings) byRoster.put(s.rosterId(), new LinkedHashSet<>());
        rp.holderByPlayer().forEach((p, r) -> byRoster.computeIfAbsent(r, k -> new LinkedHashSet<>()).add(p));
        Map<Integer, RosterOwners.RosterOwner> owners = RosterOwners.ownerNames(standings, members.forLeague(league.id()), null);
        return new Context(null, mine, weeks, byRoster, owners, standings);
    }

    private static Context unavailable(String reason) {
        return new Context(reason, null, List.of(), Map.of(), Map.of(), List.of());
    }

    // ------------------------------------------------------------------ the picker

    public Rosters rosters(LeagueRepository.LeagueRow league, String sleeperUserId) {
        Context ctx = context(league, sleeperUserId);
        if (ctx.unavailableReason() != null) {
            return new Rosters(false, ctx.unavailableReason(), league.season(), league.sport(), ctx.myRosterId(), null, List.of());
        }
        Set<String> ids = new HashSet<>();
        ctx.rosterPlayers().values().forEach(ids::addAll);
        Map<String, Player> byId = players.byIds(league.sport(), ids);
        List<Team> teams = new ArrayList<>();
        for (Map.Entry<Integer, Set<String>> e : ctx.rosterPlayers().entrySet()) {
            RosterOwners.RosterOwner owner = ctx.owners().get(e.getKey());
            List<PlayerRef> refs = new ArrayList<>();
            for (String id : e.getValue()) refs.add(ref(id, byId.get(id)));
            refs.sort(Comparator.comparing(PlayerRef::name, String.CASE_INSENSITIVE_ORDER).thenComparing(PlayerRef::playerId));
            teams.add(new Team(e.getKey(), owner == null ? "Roster " + e.getKey() : owner.name(),
                    owner == null ? null : owner.avatarId(), refs));
        }
        OffsetDateTime asOf = rosterSeasons.rosteredPlayers(league.id()).map(RosterSeasonRepository.Rostered::fetchedAt).orElse(null);
        return new Rosters(true, null, league.season(), league.sport(), ctx.myRosterId(), asOf, teams);
    }

    private static PlayerRef ref(String id, Player p) {
        if (p == null) return new PlayerRef(id, "Player " + id, null, null);
        return new PlayerRef(id, p.name(), p.primary().name(), p.team());
    }

    // ------------------------------------------------------------------ the trade

    private Evaluation evaluate(Context ctx, LeagueRepository.LeagueRow league, Integer partner,
                                List<String> give, List<String> get) {
        int me = ctx.myRosterId();

        if (partner == null) throw new InvalidTrade("Pick the manager you would trade with.");
        if (partner == me) throw new InvalidTrade("Pick another manager's roster; this one is yours.");
        if (!ctx.rosterPlayers().containsKey(partner)) throw new InvalidTrade("That roster is not in this league.");
        if (give.isEmpty()) throw new InvalidTrade("Pick at least one player to give.");
        if (get.isEmpty()) throw new InvalidTrade("Pick at least one player to get.");
        if (new HashSet<>(give).size() != give.size()) throw new InvalidTrade("A player to give is listed twice.");
        if (new HashSet<>(get).size() != get.size()) throw new InvalidTrade("A player to get is listed twice.");
        for (String p : give) {
            if (!ctx.rosterPlayers().get(me).contains(p)) throw new InvalidTrade("A player to give is not on your roster.");
        }
        for (String p : get) {
            if (!ctx.rosterPlayers().get(partner).contains(p)) {
                throw new InvalidTrade("A player to get is not on that manager's roster.");
            }
        }

        Sport sport = league.sport();
        long id = league.id();
        List<TradeLab.Breakdown> breakdowns = new ArrayList<>();
        for (RosterWeekPointsRepository.WeekBreakdown b : weekPoints.breakdownsFor(id, league.season())) {
            breakdowns.add(breakdown(b));
        }

        Map<Integer, String> teamNames = new HashMap<>();
        for (RosterSeasonRepository.StandingRow s : ctx.standings()) {
            RosterOwners.RosterOwner o = ctx.owners().get(s.rosterId());
            teamNames.put(s.rosterId(), o == null ? "Roster " + s.rosterId() : o.name());
        }

        List<LeagueTransactionRepository.Row> txRows = transactions.forSeason(id, league.season());
        List<WaiverPickupAttribution.CompletedAdd> adds = WaiverPickupAttribution.completedAdds(txRows);
        List<SportSchedule.Game> schedule = schedules.forSeason(sport.code(), league.season());
        java.time.Instant opens = SeasonSuperlativesService.seasonOpensAt(schedule);

        Set<String> proposal = new LinkedHashSet<>(give);
        proposal.addAll(get);
        Map<String, Player> proposalPlayers = players.byIds(sport, proposal);

        // Official / commissioner scores, for the mismatch note (F2).
        WeekScoreResolver.Resolution resolution = scoreResolver.resolve(List.of(id));
        Map<Integer, Map<Integer, TradeLab.OfficialScore>> official = new HashMap<>();
        for (TradeLab.Breakdown b : breakdowns) {
            WeekScoreResolver.Source src = resolution.source(id, b.week());
            if (src == WeekScoreResolver.Source.FEED) continue;
            // A null feed asks "does the resolver have a value for this roster?": null back means it falls
            // through to the feed, and then there is no official number to show (CR-10).
            BigDecimal resolved = resolution.points(id, b.week(), b.rosterId(), null);
            if (resolved == null) continue;
            official.computeIfAbsent(b.week(), k -> new HashMap<>()).put(b.rosterId(),
                    new TradeLab.OfficialScore(resolved.doubleValue(), TradeLab.ScoreSource.valueOf(src.name())));
        }

        // Locks (lock-in leagues only), flags from games (basketball) or the schedule (football).
        boolean lockInLeague = lockIns.isLockInLeague(league);
        Set<Integer> lockWeeks = Set.of();
        String lockReason = null;
        Map<TradeLab.LockKey, TradeLab.LockInfo> locks = new HashMap<>();
        if (lockInLeague) {
            LockInService.Computed c = lockIns.computedOf(league);
            if (LockInService.STATUS_MEASURED.equals(c.report().status())) {
                lockWeeks = c.weeks();
                lockReason = "Lock data does not cover this week.";
                for (LockInService.Lock l : c.allLocks()) {
                    locks.put(new TradeLab.LockKey(l.week(), l.rosterId(), l.playerId()),
                            new TradeLab.LockInfo(l.gameDate(), l.lastGame()));
                }
            } else {
                lockReason = c.report().reason() != null ? c.report().reason() : "Lock data is not available for this league.";
            }
        }

        boolean basketball = sport == Sport.NBA;
        Map<String, Map<Integer, Integer>> gamesPlayed = new HashMap<>();
        Set<Integer> weeksWithGames = new HashSet<>();
        Map<String, Set<Integer>> byeWeeks = new HashMap<>();
        List<PlayerGameRepository.Row> gameRows = playerGames.forPlayers(sport, league.season(), proposal);
        if (basketball) {
            for (PlayerGameRepository.Row r : gameRows) {
                gamesPlayed.computeIfAbsent(r.sleeperPlayerId(), k -> new HashMap<>()).merge(r.week(), 1, Integer::sum);
            }
            for (PlayerGameRepository.DateRow d : playerGames.datesForSeason(sport, league.season())) {
                if (d.gamesCount() > 0) weeksWithGames.add(d.week());
            }
        } else {
            Map<String, Set<Integer>> teamWeeks = new HashMap<>();
            Map<Integer, List<SportSchedule.Game>> gamesByWeek = new HashMap<>();
            Set<Integer> scheduleWeeks = new TreeSet<>();
            for (SportSchedule.Game g : schedule) {
                scheduleWeeks.add(g.week());
                gamesByWeek.computeIfAbsent(g.week(), k -> new ArrayList<>()).add(g);
                if (g.home() != null) teamWeeks.computeIfAbsent(g.home(), k -> new HashSet<>()).add(g.week());
                if (g.away() != null) teamWeeks.computeIfAbsent(g.away(), k -> new HashSet<>()).add(g.week());
            }
            // The team he was on in a week he played, read from the schedule game he appeared in (CR-06).
            Map<String, NavigableMap<Integer, String>> teamWhenPlayed = new HashMap<>();
            for (PlayerGameRepository.Row r : gameRows) {
                String team = TradeLab.teamFacing(gamesByWeek.getOrDefault(r.week(), List.of()), r.opponent());
                if (team != null) teamWhenPlayed.computeIfAbsent(r.sleeperPlayerId(), k -> new TreeMap<>()).put(r.week(), team);
            }
            for (String pid : proposal) {
                // A D/ST id is its team code in every week; anyone else is placed week by week.
                String fixed = teamWeeks.containsKey(pid) ? pid : null;
                Set<Integer> byes = TradeLab.byeWeeksOf(teamWhenPlayed.getOrDefault(pid, new TreeMap<>()), fixed,
                        teamWeeks, scheduleWeeks, ctx.weeks());
                if (!byes.isEmpty()) byeWeeks.put(pid, byes);
            }
        }

        // Entered locks and the games to choose from: MY roster only, and only where the league has lock-ins.
        Map<TradeLab.LockKey, java.time.LocalDate> entered = new HashMap<>();
        Map<String, Map<Integer, List<TradeLab.GameScore>>> weekGames = Map.of();
        if (lockInLeague) {
            for (EnteredLockRepository.Row r : enteredLocks.forRoster(id, me)) {
                entered.put(new TradeLab.LockKey(r.week(), me, r.playerId()), r.gameDate());
            }
            Set<String> mine = new HashSet<>(give);
            for (TradeLab.Breakdown b : breakdowns) {
                if (b.rosterId() == me && b.starters() != null) mine.addAll(b.starters());
            }
            weekGames = scoredGames(league, mine, new HashSet<>(ctx.weeks()));
        }

        TradeLab.Inputs inputs = new TradeLab.Inputs(ctx.weeks(), breakdowns, new TreeSet<>(ctx.rosterPlayers().keySet()),
                teamNames, me, partner, List.copyOf(give), List.copyOf(get), adds, opens, lockInLeague, lockWeeks,
                lockReason, locks, basketball, gamesPlayed, weeksWithGames, byeWeeks, official, entered, weekGames);
        TradeLab.Result result = TradeLab.evaluate(inputs);

        Set<String> pickupIds = new LinkedHashSet<>();
        for (TradeLab.WeekRow w : result.weeks()) {
            for (TradeLab.Pickup p : w.pickups()) pickupIds.add(p.playerId());
            // Entries the week note names (CR-04) need a name too.
            for (TradeLab.EnteredNote n : w.enteredElsewhere()) pickupIds.add(n.playerId());
            for (TradeLab.IgnoredEntry n : w.enteredIgnored()) pickupIds.add(n.playerId());
        }
        Map<String, Player> pickupPlayers = pickupIds.isEmpty() ? Map.of() : players.byIds(sport, pickupIds);
        Map<String, String> pickupNames = new LinkedHashMap<>();
        for (String pid : pickupIds) pickupNames.put(pid, nameOf(pid, pickupPlayers.get(pid)));

        List<String> caveats = new ArrayList<>(result.caveats());
        caveats.add(CAVEAT_FEED);
        if (opens == null && result.spotsLost() > 0) caveats.add(CAVEAT_NO_SCHEDULE);

        return new Evaluation(league.season(), sport, lockInLeague, named(give, proposalPlayers), named(get, proposalPlayers),
                pickupNames, teamNames, result, caveats);
    }

    private static List<NamedPlayer> named(List<String> ids, Map<String, Player> byId) {
        List<NamedPlayer> out = new ArrayList<>();
        for (String id : ids) out.add(new NamedPlayer(id, nameOf(id, byId.get(id))));
        return out;
    }

    private static String nameOf(String id, Player p) {
        return p == null ? "Player " + id : p.name();
    }

    private static TradeLab.Breakdown breakdown(RosterWeekPointsRepository.WeekBreakdown b) {
        Map<String, Double> points = new LinkedHashMap<>();
        if (b.playersPointsJson() != null && !b.playersPointsJson().isBlank()) {
            JsonUtil.readMap(b.playersPointsJson()).forEach((k, v) -> {
                if (v instanceof Number n) points.put(k, n.doubleValue());
            });
        }
        Set<String> starters = b.startersJson() == null ? null : WeeklyReportService.startersOf(b.startersJson());
        return new TradeLab.Breakdown(b.week(), b.rosterId(), b.startersPoints(), points, starters);
    }
}
