package com.ballknowers.draftsim.engine;

import com.ballknowers.draftsim.domain.Sport;
import com.ballknowers.draftsim.store.*;
import org.springframework.stereotype.Service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.*;

/**
 * Expected wins, schedule luck and strength of schedule
 * (specs/004-ffwrapped-feature-parity, US3).
 *
 * <p>Expected wins is the all-play record: in a given week a team is credited
 * with the fraction of the OTHER teams it outscored. Over a season that is what
 * the team would have won against a uniformly random opponent each week, so the
 * gap between it and the real record is schedule luck rather than skill.
 *
 * <p><b>No new ingest and no sport branch.</b> Every input is a weekly score or
 * a pairing, both already stored, and neither means anything different in
 * basketball. Nothing in this file touches a position or a lineup.
 *
 * <p><b>The conservation invariant is the proof.</b> In any week where every
 * scored roster is paired, the expected wins handed out sum to exactly the
 * number of real wins: each of the N/2 games produces one win, and
 * {@code sum over rosters of outscored/(N-1)} is {@code C(N,2)/(N-1) = N/2}.
 * So {@code sum(expectedWins) == sum(actualWins)} across the league, and a
 * violation is a bug in the model rather than rounding (SC-004). For that to
 * hold, both sides must cover the SAME games -- which is why the scores below
 * are filtered down to the rosters that actually played in each week, instead
 * of every roster the scores table happens to hold.
 *
 * <p><b>Final weeks only.</b> Games are kept only for weeks {@link ScoredWeeks} calls final
 * (the rule {@code WeeklyReportService} uses). A stored but in-progress week is partial: counting
 * it would credit a "win" for a game still being played and skew all-play, median, actual and
 * expected wins and {@code weeksScored} alike. Every number this service returns therefore covers
 * final weeks only (changed in spec 013's fix pass; earlier it covered every stored week).
 */
@Service
public class ExpectedWinsService {

    private static final Logger log = LoggerFactory.getLogger(ExpectedWinsService.class);

    private final LeagueRepository leagues;
    private final LeagueMatchupRepository matchups;
    private final RosterSeasonRepository rosterSeasons;
    private final LeagueMemberRepository members;
    private final LeagueSeasonResolver seasons;
    private final ScoredWeeks scoredWeeks;

    public ExpectedWinsService(LeagueRepository leagues,
                               LeagueMatchupRepository matchups,
                               RosterSeasonRepository rosterSeasons,
                               LeagueMemberRepository members,
                               LeagueSeasonResolver seasons,
                               ScoredWeeks scoredWeeks) {
        this.leagues = leagues;
        this.matchups = matchups;
        this.rosterSeasons = rosterSeasons;
        this.members = members;
        this.seasons = seasons;
        this.scoredWeeks = scoredWeeks;
    }

    /** One played, scored game. The pure core's only input. */
    public record Game(int week, int aRosterId, double aPoints, int bRosterId, double bPoints) {}

    /**
     * Why a team's record diverged from its expectation. Exactly one applies.
     * CONSISTENT_OPPONENT_SCORING means only "no swing weeks; cause not attributed"
     * (the name predates that; renaming the wire string is a separate change).
     */
    public enum LuckSource { SWING_WEEKS, CONSISTENT_OPPONENT_SCORING }

    public record SwingWeek(int week, boolean won, double points, int weeklyRank, String opponent) {}

    /** A whole-number record: wins, losses and ties are each a count of comparisons, never halves. */
    public record WinLossTie(int wins, int losses, int ties) {}

    /**
     * @param allPlay spec 013 T082: against every OTHER roster scored that week, regular season.
     *                Total per team = sum over the weeks it played of (rosters scored that week - 1).
     * @param median  spec 013 T082: against that week's median score, regular season. With an odd
     *                roster count the median roster IS the median, so it ties every week by
     *                construction; this is documented on the page, not hidden.
     */
    public record TeamRow(int rosterId, Long managerId, String teamName, String username, String avatarId,
                          double expectedWins, double actualWins, double winsAboveExpected,
                          double strengthOfSchedule, LuckSource luckSource, List<SwingWeek> swingWeeks,
                          WinLossTie allPlay, WinLossTie median) {}

    /**
     * Spec 031: every team's record on every other team's schedule.
     *
     * @param rosterIds         row and column order (the same order as {@code teams})
     * @param cells             {@code cells.get(row).get(col)}: row's record had it played column's opponents
     *                          week by week with its own score; the diagonal is the real record
     * @param difficultyWinRate per column: mean over rows of (W + half the ties) / games, 3 dp.
     *                          Higher means an easier schedule; a rate so columns with byes compare.
     */
    public record ScheduleSwap(List<Integer> rosterIds, List<List<WinLossTie>> cells,
                               List<Double> difficultyWinRate) {}

    /** {@code scheduleSwap} is null when the result is unavailable or fewer than two rosters played. */
    public record Result(boolean available, String reason, int season, Integer requestedSeason,
                         Sport sport, int weeksScored, double leagueAveragePpg, List<TeamRow> teams,
                         ScheduleSwap scheduleSwap) {

        static Result unavailable(String reason, int season, Sport sport) {
            return new Result(false, reason, season, null, sport, 0, 0, List.of(), null);
        }
    }

    // ---------------------------------------------------------------- pure core

    /**
     * Expected wins per roster: per week, the fraction of the other rosters
     * this one outscored, with a tie counting half.
     *
     * <p>Only rosters that appear in {@code games} for a week take part in that
     * week, so the invariant above holds exactly.
     */
    static Map<Integer, Double> expectedWins(List<Game> games) {
        Map<Integer, Map<Integer, Double>> byWeek = scoresByWeek(games);
        Map<Integer, Double> out = new HashMap<>();
        for (Map<Integer, Double> week : byWeek.values()) {
            int n = week.size();
            if (n < 2) continue;
            for (Map.Entry<Integer, Double> me : week.entrySet()) {
                double beat = 0;
                for (Map.Entry<Integer, Double> other : week.entrySet()) {
                    if (other.getKey().equals(me.getKey())) continue;
                    int cmp = Double.compare(me.getValue(), other.getValue());
                    if (cmp > 0) beat += 1;
                    else if (cmp == 0) beat += 0.5;
                }
                out.merge(me.getKey(), beat / (n - 1), Double::sum);
            }
        }
        return out;
    }

    /**
     * The all-play record as whole counts: per week, every other roster scored that week is one
     * comparison. Same walk and same {@code scoresByWeek} filter as {@link #expectedWins}, so a
     * roster on a bye (absent from {@code games} that week) neither plays nor is played.
     */
    static Map<Integer, WinLossTie> allPlay(List<Game> games) {
        Map<Integer, int[]> acc = new HashMap<>();
        for (Map<Integer, Double> week : scoresByWeek(games).values()) {
            for (Map.Entry<Integer, Double> me : week.entrySet()) {
                int[] a = acc.computeIfAbsent(me.getKey(), k -> new int[3]);
                for (Map.Entry<Integer, Double> other : week.entrySet()) {
                    if (other.getKey().equals(me.getKey())) continue;
                    int cmp = Double.compare(me.getValue(), other.getValue());
                    a[cmp > 0 ? 0 : cmp < 0 ? 1 : 2]++;
                }
            }
        }
        return toRecords(acc);
    }

    /**
     * Each week, a win for scoring above that week's median score, a loss below, a tie at it.
     * The median is of the rosters scored that week (the mean of the middle two when even).
     */
    static Map<Integer, WinLossTie> median(List<Game> games) {
        Map<Integer, int[]> acc = new HashMap<>();
        for (Map<Integer, Double> week : scoresByWeek(games).values()) {
            double[] sorted = week.values().stream().mapToDouble(Double::doubleValue).sorted().toArray();
            int n = sorted.length;
            double med = n % 2 == 1 ? sorted[n / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2.0;
            for (Map.Entry<Integer, Double> me : week.entrySet()) {
                int[] a = acc.computeIfAbsent(me.getKey(), k -> new int[3]);
                int cmp = Double.compare(me.getValue(), med);
                a[cmp > 0 ? 0 : cmp < 0 ? 1 : 2]++;
            }
        }
        return toRecords(acc);
    }

    private static int slot(MatchupResult.Outcome r) {
        return r == MatchupResult.Outcome.WIN ? 0 : r == MatchupResult.Outcome.LOSS ? 1 : 2;
    }

    private static Map<Integer, WinLossTie> toRecords(Map<Integer, int[]> acc) {
        Map<Integer, WinLossTie> out = new HashMap<>();
        acc.forEach((r, a) -> out.put(r, new WinLossTie(a[0], a[1], a[2])));
        return out;
    }

    /** Real wins over the same games; a tie is half a win on each side. */
    static Map<Integer, Double> actualWins(List<Game> games) {
        Map<Integer, Double> out = new HashMap<>();
        for (Game g : games) {
            MatchupResult.Outcome r = MatchupResult.of(g.aPoints(), g.bPoints());
            double a = r == MatchupResult.Outcome.WIN ? 1 : r == MatchupResult.Outcome.TIE ? 0.5 : 0;
            out.merge(g.aRosterId(), a, Double::sum);
            out.merge(g.bRosterId(), 1 - a, Double::sum);
        }
        return out;
    }

    /**
     * Real head-to-head record as whole counts (spec 054): {@link #actualWins} returns a half-win
     * double and cannot give W-L-T. Same {@code Double.compare} rule, so the two always agree.
     */
    static Map<Integer, WinLossTie> headToHead(List<Game> games) {
        Map<Integer, int[]> acc = new HashMap<>();
        for (Game g : games) {
            MatchupResult.Outcome r = MatchupResult.of(g.aPoints(), g.bPoints());
            acc.computeIfAbsent(g.aRosterId(), k -> new int[3])[slot(r)]++;
            acc.computeIfAbsent(g.bRosterId(), k -> new int[3])[slot(r.opposite())]++;
        }
        return toRecords(acc);
    }

    /**
     * Mean of the opponents' points per game, minus the league-wide points per
     * game. Positive means a harder schedule -- the sign is stated on the page
     * rather than left to the reader (US3.3).
     */
    static Map<Integer, Double> strengthOfSchedule(List<Game> games) {
        Map<Integer, List<Double>> pointsByRoster = new HashMap<>();
        Map<Integer, List<Integer>> opponentsByRoster = new HashMap<>();
        for (Game g : games) {
            pointsByRoster.computeIfAbsent(g.aRosterId(), k -> new ArrayList<>()).add(g.aPoints());
            pointsByRoster.computeIfAbsent(g.bRosterId(), k -> new ArrayList<>()).add(g.bPoints());
            opponentsByRoster.computeIfAbsent(g.aRosterId(), k -> new ArrayList<>()).add(g.bRosterId());
            opponentsByRoster.computeIfAbsent(g.bRosterId(), k -> new ArrayList<>()).add(g.aRosterId());
        }
        Map<Integer, Double> ppg = new HashMap<>();
        pointsByRoster.forEach((r, pts) -> ppg.put(r, pts.stream().mapToDouble(Double::doubleValue).average().orElse(0)));
        double leaguePpg = ppg.values().stream().mapToDouble(Double::doubleValue).average().orElse(0);

        Map<Integer, Double> out = new HashMap<>();
        opponentsByRoster.forEach((r, opps) -> {
            double mean = opps.stream().mapToDouble(o -> ppg.getOrDefault(o, 0.0)).average().orElse(0);
            out.put(r, mean - leaguePpg);
        });
        return out;
    }

    static double leaguePpg(List<Game> games) {
        if (games.isEmpty()) return 0;
        double total = 0;
        for (Game g : games) total += g.aPoints() + g.bPoints();
        return total / (games.size() * 2.0);
    }

    /**
     * Weeks where the result ran against the scoring: a win from the bottom
     * half of the week's scores, or a loss from the top half. These are the
     * weeks that actually moved the record away from the expectation, which is
     * why naming them is more use than repeating the season total.
     */
    static List<SwingWeek> swingWeeks(int rosterId, List<Game> games, Map<Integer, String> nameByRoster) {
        Map<Integer, Map<Integer, Double>> byWeek = scoresByWeek(games);
        List<SwingWeek> out = new ArrayList<>();
        for (Game g : games) {
            // An explicit branch, not a ternary chain: mixing an `int` arm with
            // a `null` arm makes the conditional operator unbox the boxed side,
            // so the null it is testing for throws a NullPointerException
            // before the test happens. Caught by the tests below.
            final int opponent;
            if (g.aRosterId() == rosterId) opponent = g.bRosterId();
            else if (g.bRosterId() == rosterId) opponent = g.aRosterId();
            else continue;
            double mine = g.aRosterId() == rosterId ? g.aPoints() : g.bPoints();
            double theirs = g.aRosterId() == rosterId ? g.bPoints() : g.aPoints();
            if (mine == theirs) continue;
            boolean won = mine > theirs;

            Map<Integer, Double> week = byWeek.getOrDefault(g.week(), Map.of());
            int n = week.size();
            if (n < 2) continue;
            int rank = 1;
            for (double other : week.values()) if (other > mine) rank++;

            boolean bottomHalf = rank > n / 2.0;
            if ((won && bottomHalf) || (!won && !bottomHalf)) {
                out.add(new SwingWeek(g.week(), won, round2(mine), rank,
                        nameByRoster.getOrDefault(opponent, "Roster " + opponent)));
            }
        }
        out.sort(Comparator.comparingInt(SwingWeek::week));
        return out;
    }

    /**
     * The schedule-swap matrix. Cell (T, S): T's record if it had played S's opponents week by week,
     * using T's own score each week. <b>Self-pairing rule:</b> in a week where S's opponent is T
     * itself, T plays S (otherwise T would face itself). That keeps the diagonal exactly the real
     * record and makes the other N-1 schedules average to expected wins (no byes).
     * A week S had no game is not played in that cell; a week T has no score is skipped for T (not a
     * loss). Same ties rule as {@link #actualWins}. Rows and columns are {@code rosterOrder} limited
     * to rosters that appear in {@code games}. A roster twice in one week throws.
     *
     * @return null when fewer than two rosters take part
     */
    static ScheduleSwap scheduleSwap(List<Game> games, List<Integer> rosterOrder) {
        Map<Integer, Map<Integer, Integer>> oppByWeek = new TreeMap<>();
        Map<Integer, Map<Integer, Double>> scores = new TreeMap<>();
        Set<Integer> played = new HashSet<>();
        for (Game g : games) {
            Map<Integer, Integer> opp = oppByWeek.computeIfAbsent(g.week(), k -> new HashMap<>());
            Map<Integer, Double> sc = scores.computeIfAbsent(g.week(), k -> new HashMap<>());
            if (g.aRosterId() == g.bRosterId() || opp.containsKey(g.aRosterId()) || opp.containsKey(g.bRosterId())) {
                throw new IllegalStateException("roster appears in more than one game in week " + g.week());
            }
            opp.put(g.aRosterId(), g.bRosterId());
            opp.put(g.bRosterId(), g.aRosterId());
            sc.put(g.aRosterId(), g.aPoints());
            sc.put(g.bRosterId(), g.bPoints());
            played.add(g.aRosterId());
            played.add(g.bRosterId());
        }
        List<Integer> ids = new ArrayList<>();
        for (Integer r : rosterOrder) if (played.contains(r) && !ids.contains(r)) ids.add(r);
        int n = ids.size();
        if (n < 2) return null;

        List<List<WinLossTie>> cells = new ArrayList<>();
        double[] rateSum = new double[n];
        int[] rateRows = new int[n];
        for (int i = 0; i < n; i++) {
            int t = ids.get(i);
            List<WinLossTie> row = new ArrayList<>();
            for (int j = 0; j < n; j++) {
                int s = ids.get(j);
                int[] a = new int[3];
                for (Map.Entry<Integer, Map<Integer, Integer>> w : oppByWeek.entrySet()) {
                    Integer x = w.getValue().get(s);
                    if (x == null) continue;              // S had no game: week not played
                    if (x == t) x = s;                    // self-pairing rule
                    Map<Integer, Double> sc = scores.get(w.getKey());
                    Double mine = sc.get(t);
                    if (mine == null) continue;           // T had no score: skipped, not a loss
                    int cmp = Double.compare(mine, sc.get(x));
                    a[cmp > 0 ? 0 : cmp < 0 ? 1 : 2]++;
                }
                row.add(new WinLossTie(a[0], a[1], a[2]));
                int played_ = a[0] + a[1] + a[2];
                if (played_ > 0) {
                    rateSum[j] += (a[0] + a[2] / 2.0) / played_;
                    rateRows[j]++;
                }
            }
            cells.add(row);
        }
        List<Double> difficulty = new ArrayList<>();
        for (int j = 0; j < n; j++) {
            difficulty.add(rateRows[j] == 0 ? 0.0 : Math.round(rateSum[j] / rateRows[j] * 1000.0) / 1000.0);
        }
        return new ScheduleSwap(List.copyOf(ids), cells, difficulty);
    }

    private static Map<Integer, Map<Integer, Double>> scoresByWeek(List<Game> games) {
        Map<Integer, Map<Integer, Double>> byWeek = new TreeMap<>();
        for (Game g : games) {
            Map<Integer, Double> w = byWeek.computeIfAbsent(g.week(), k -> new HashMap<>());
            w.put(g.aRosterId(), g.aPoints());
            w.put(g.bRosterId(), g.bPoints());
        }
        return byWeek;
    }

    // ------------------------------------------------------------- repo walk

    /**
     * The only entry point (specs/008-season-superlatives T027/T028): a caller
     * always states which weeks it wants, explicitly, via {@link WeekBound} --
     * there is deliberately no unbounded overload (memory "optional params
     * that encode rules").
     */
    public Optional<Result> forLeague(String sleeperLeagueId, WeekBound bound) {
        Optional<LeagueSeasonResolver.Resolved> found = seasons.resolve(sleeperLeagueId, LeagueSeasonResolver.Rule.PLAYED_WEEKS);
        if (found.isEmpty()) return Optional.empty();
        return Optional.of(compute(found.get(), bound, false));
    }

    /**
     * Convenience for the common case of "this season's own regular season"
     * (T029's Expected wins page, T030's career sum), so neither caller
     * duplicates {@link LeagueSeasonResolver} resolution just to compute the
     * bound itself (contracts/superlatives-api.md T028/T029 discussion).
     */
    public Optional<Result> forLeagueRegularSeason(String sleeperLeagueId) {
        Optional<LeagueSeasonResolver.Resolved> found = seasons.resolve(sleeperLeagueId, LeagueSeasonResolver.Rule.PLAYED_WEEKS);
        if (found.isEmpty()) return Optional.empty();
        WeekBound bound = regularSeasonBound(found.get().league());
        return Optional.of(compute(found.get(), bound, true));
    }

    /**
     * The regular-season ceiling for one league row: the week before
     * {@code playoff_week_start} when the league has one configured (>= 2),
     * else no ceiling at all. Public so every caller of a season window
     * (this class, {@code SeasonSuperlativesService}, {@code ManagerCareerService})
     * applies the identical rule rather than each re-deriving it.
     */
    public WeekBound regularSeasonBound(LeagueRepository.LeagueRow league) {
        return regularSeasonBoundOf(leagues.playoffFormat(league.id()));
    }

    /** {@link #regularSeasonBound(LeagueRepository.LeagueRow)} for a format already read. */
    static WeekBound regularSeasonBoundOf(Optional<LeagueRepository.PlayoffFormat> format) {
        if (format.isPresent() && format.get().playoffWeekStart() >= 2) {
            return WeekBound.through(format.get().playoffWeekStart() - 1);
        }
        return WeekBound.ALL_WEEKS;
    }

    /**
     * The played, scored, FINAL games of one league-season inside {@code bound}. The one place this
     * rule lives: {@link #compute} and {@code MedianWhatIfService} (spec 054) both read games here,
     * so the history page's median can never count a different set of weeks than the Luck page's.
     */
    List<Game> finalGames(LeagueRepository.LeagueRow league, WeekBound bound) {
        List<Game> games = new ArrayList<>();
        ScoredWeeks.Snapshot scored = scoredWeeks.of(league.id());
        for (LeagueMatchupRepository.PairedGame p : matchups.pairedWithScores(List.of(league.id()), bound)) {
            if (p.season() != league.season()) continue;
            if (p.aPoints() == null || p.bPoints() == null) continue;
            if (!scored.isFinal(p.week())) continue; // stored-but-in-progress weeks are partial
            games.add(new Game(p.week(), p.aRosterId(), p.aPoints().doubleValue(),
                    p.bRosterId(), p.bPoints().doubleValue()));
        }
        return games;
    }

    /** {@code withSwap}: only the regular-season path (the Luck page) builds the schedule-swap matrix. */
    private Result compute(LeagueSeasonResolver.Resolved found, WeekBound bound, boolean withSwap) {
        LeagueRepository.LeagueRow league = found.league();

        List<Game> games = finalGames(league, bound);
        if (games.isEmpty()) {
            return Result.unavailable("no completed games for this league yet", league.season(), league.sport());
        }

        Map<Long, String> teamNameByManager = new HashMap<>();
        for (LeagueMemberRepository.MemberRow m : members.forLeague(league.id())) {
            if (m.teamName() != null && !m.teamName().isBlank()) {
                teamNameByManager.put(m.managerId(), m.teamName());
            }
        }
        Map<Integer, Long> managerByRoster = new HashMap<>();
        Map<Integer, String> avatarByRoster = new HashMap<>();
        Map<Integer, String> nameByRoster = new HashMap<>();
        Map<Integer, String> usernameByRoster = new HashMap<>();
        for (RosterSeasonRepository.StandingRow s : rosterSeasons.forLeague(league.id())) {
            managerByRoster.put(s.rosterId(), s.managerId());
            usernameByRoster.put(s.rosterId(), s.managerName());
            avatarByRoster.put(s.rosterId(), s.avatarId());
            String name = s.managerId() == null ? null : teamNameByManager.get(s.managerId());
            if (name == null) name = s.managerName();
            if (name != null && !name.isBlank()) nameByRoster.put(s.rosterId(), name);
        }

        Map<Integer, Double> expected = expectedWins(games);
        Map<Integer, Double> actual = actualWins(games);
        Map<Integer, Double> sos = strengthOfSchedule(games);
        Map<Integer, WinLossTie> allPlay = allPlay(games);
        Map<Integer, WinLossTie> median = median(games);

        List<TeamRow> teams = new ArrayList<>();
        for (Integer rosterId : expected.keySet()) {
            double exp = expected.getOrDefault(rosterId, 0.0);
            double act = actual.getOrDefault(rosterId, 0.0);
            List<SwingWeek> swings = swingWeeks(rosterId, games, nameByRoster);
            teams.add(new TeamRow(
                    rosterId,
                    managerByRoster.get(rosterId),
                    nameByRoster.getOrDefault(rosterId, "Roster " + rosterId),
                    usernameByRoster.get(rosterId),
                    avatarByRoster.get(rosterId),
                    round2(exp), act, round2(act - exp),
                    round2(sos.getOrDefault(rosterId, 0.0)),
                    swings.isEmpty() ? LuckSource.CONSISTENT_OPPONENT_SCORING : LuckSource.SWING_WEEKS,
                    swings,
                    allPlay.getOrDefault(rosterId, new WinLossTie(0, 0, 0)),
                    median.getOrDefault(rosterId, new WinLossTie(0, 0, 0))));
        }
        teams.sort(Comparator.comparingDouble(TeamRow::winsAboveExpected).reversed()
                .thenComparingInt(TeamRow::rosterId));

        int weeks = (int) games.stream().mapToInt(Game::week).distinct().count();
        ScheduleSwap swap = null;
        if (withSwap) {
            try {
                swap = scheduleSwap(games, teams.stream().map(TeamRow::rosterId).toList());
            } catch (IllegalStateException e) {
                // Only the matrix needs one game per roster per week; never let it take other callers down.
                log.warn("schedule swap skipped for league {} (sleeper {}): {}", league.id(), league.sleeperId(), e.getMessage());
            }
        }
        return new Result(true, null, league.season(), found.requestedSeason(),
                league.sport(), weeks, round2(leaguePpg(games)), teams,
                swap);
    }

    private static double round2(double d) {
        return Math.round(d * 100.0) / 100.0;
    }
}
