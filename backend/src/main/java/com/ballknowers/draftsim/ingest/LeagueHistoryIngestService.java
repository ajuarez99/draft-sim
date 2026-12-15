package com.ballknowers.draftsim.ingest;

import com.ballknowers.draftsim.domain.Sport;
import com.ballknowers.draftsim.store.JsonUtil;
import com.ballknowers.draftsim.store.LeagueMatchupRepository;
import com.ballknowers.draftsim.refresh.WeekFinality;
import com.ballknowers.draftsim.store.LeagueMemberRepository;
import com.ballknowers.draftsim.store.LeagueRepository;
import com.ballknowers.draftsim.store.LeagueWeekFetchRepository;
import com.ballknowers.draftsim.store.ManagerRepository;
import com.ballknowers.draftsim.store.RosterFptsSnapshotRepository;
import com.ballknowers.draftsim.store.RosterSeasonRepository;
import com.ballknowers.draftsim.store.RosterWeekPointsRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.*;

/**
 * claude/league-suite.md Phase A: standings + weekly points for a league
 * chain, read-only against Sleeper, no auth. Deliberately does not touch
 * {@code draft}, {@code draft_pick} or {@code manager_profile} -- same wall as
 * the mock tables ({@code MockDraftContaminationIT}'s pattern), pinned here by
 * {@code LeagueHistoryContaminationIT}.
 *
 * Champion is read off {@code league.metadata.latest_league_winner_roster_id}
 * rather than parsed out of {@code winners_bracket} -- full placement (2nd,
 * 3rd, ...) is still not required by Phase A's acceptance criteria, and
 * reconstructing it needs the whole bracket tree.
 *
 * <p><b>That metadata key alone is not safe to write unconditionally.</b>
 * Sleeper carries it on the NEW season's league object too, where it means
 * "most recent winner" -- i.e. LAST season's, not this one's. Verified live:
 * {@code GET https://api.sleeper.app/v1/league/1346366555759341568} returned
 * {@code "status": "in_season"} with
 * {@code "metadata": {"latest_league_winner_roster_id": "1"}}, which stored
 * popsharky (and, in a sibling league, gregmullen) as champion of a 2026
 * season that had played one week
 * (specs/006-deeper-history-both-sports/baseline.md T003). {@link #ingestStandings}
 * therefore gates the write on this ingest pass's own {@code status} being
 * {@code "complete"}, via
 * {@link com.ballknowers.draftsim.store.LeagueRepository.LeagueRow#isComplete(String)}
 * -- the same null-is-not-complete rule {@code LeagueRow.complete()} applies
 * everywhere else, not a second copy of it.
 */
@Service
public class LeagueHistoryIngestService {

    private static final Logger log = LoggerFactory.getLogger(LeagueHistoryIngestService.class);

    private final SleeperClient sleeper;
    private final LeagueRepository leagues;
    private final ManagerRepository managers;
    private final LeagueMemberRepository leagueMembers;
    private final RosterSeasonRepository rosterSeasons;
    private final RosterWeekPointsRepository weekPoints;
    private final LeagueMatchupRepository fixtures;
    private final TransactionIngestService transactions;
    private final LeagueWeekFetchRepository weekFetches;
    private final BracketIngestService bracketIngest;
    private final RosterFptsSnapshotRepository fptsSnapshots;

    public LeagueHistoryIngestService(SleeperClient sleeper, LeagueRepository leagues,
                                      ManagerRepository managers, LeagueMemberRepository leagueMembers,
                                      RosterSeasonRepository rosterSeasons, RosterWeekPointsRepository weekPoints,
                                      LeagueMatchupRepository fixtures,
                                      TransactionIngestService transactions,
                                      LeagueWeekFetchRepository weekFetches,
                                      BracketIngestService bracketIngest,
                                      RosterFptsSnapshotRepository fptsSnapshots) {
        this.sleeper = sleeper;
        this.leagues = leagues;
        this.managers = managers;
        this.leagueMembers = leagueMembers;
        this.rosterSeasons = rosterSeasons;
        this.weekPoints = weekPoints;
        this.fixtures = fixtures;
        this.transactions = transactions;
        this.weekFetches = weekFetches;
        this.bracketIngest = bracketIngest;
        this.fptsSnapshots = fptsSnapshots;
    }

    /**
     * @param refetched what a forced one-week refetch changed ({@code refetchWeek} given), else null
     */
    public record Result(int seasons, int rostersUpserted, int weeksIngested, int fixturesIngested,
                         int transactionsIngested, Refetched refetched) {
        public Result(int seasons, int rostersUpserted, int weeksIngested, int fixturesIngested,
                      int transactionsIngested) {
            this(seasons, rostersUpserted, weeksIngested, fixturesIngested, transactionsIngested, null);
        }
    }

    /** The forced week and, per roster, starters_points as stored just before and just after the refetch. */
    public record Refetched(int week, List<RosterDelta> rosters) {}

    /** {@code before} is null when the roster had no stored row for the week. */
    public record RosterDelta(int rosterId, Double before, double after) {}

    /** Every caller except the one-off admin refetch: no forced week. */
    public Result ingestChain(Sport sport, String currentLeagueId, Set<String> skip) {
        return ingestChain(sport, currentLeagueId, skip, null);
    }

    /**
     * @param skip Sleeper league ids of chain seasons already {@code loaded_complete}
     *             (specs/009-auto-data-refresh research R2, FR-011): their league
     *             row is still upserted from the chain payload this walk already
     *             fetched, but no per-season call is made -- no managers, standings,
     *             points, fixtures or transactions. A rule, not a value, so it has
     *             no default: every caller states it. Manual and full re-ingests
     *             pass {@code Set.of()}
     * @param refetchWeek one-off admin repair (2026-12-15): this ONE week of the head season (the league whose
     *             Sleeper id equals {@code currentLeagueId}) ignores the skip gate and is refetched. Null = none.
     *             Older chain seasons are never forced -- Sleeper's /matchups for a finished NBA season is
     *             degraded (specs/034 research R10). Must be within 1..last_scored_leg of the head season,
     *             else {@link IllegalArgumentException} (HTTP 400) before anything is written
     */
    public Result ingestChain(Sport sport, String currentLeagueId, Set<String> skip, Integer refetchWeek) {
        Objects.requireNonNull(skip, "skip must be stated explicitly; pass Set.of() to skip nothing");
        int seasons = 0, rosterCount = 0, weekCount = 0, fixtureCount = 0, txCount = 0;
        Refetched refetched = null;

        List<Map<String, Object>> chain = sleeper.leagueChain(currentLeagueId);
        if (refetchWeek != null) requireRefetchableWeek(chain, currentLeagueId, refetchWeek);

        for (Map<String, Object> league : chain) {
            seasons++;
            long leagueId = LeagueMapper.upsert(leagues, sport, league);
            String sleeperLeagueId = String.valueOf(league.get("league_id"));
            int season = Integer.parseInt(String.valueOf(league.get("season")));
            if (skip.contains(sleeperLeagueId)) {
                // Spec 034 F6: a skipped (finished) season gets ONE winners_bracket call if it has no stored
                // bracket -- no /matchups, no standings, so it cannot touch scores. Once any row exists
                // this is a no-op, so it is one call per season, once. A failure propagates like any other
                // ingest error rather than letting the season sit as loaded_complete without a bracket.
                bracketIngest.ingestIfMissing(leagueId, sleeperLeagueId);
                continue;
            }

            Map<String, Long> managerByUserId = upsertManagers(leagueId, sleeperLeagueId);
            rosterCount += ingestStandings(leagueId, sleeperLeagueId, league, managerByUserId);
            Integer forceWeek = sleeperLeagueId.equals(currentLeagueId) ? refetchWeek : null;
            WeeklyOutcome weekly = ingestWeeklyPoints(leagueId, season, sleeperLeagueId, league, forceWeek);
            weekCount += weekly.rosterWeeks();
            if (weekly.refetched() != null) refetched = weekly.refetched();
            fixtureCount += ingestRemainingFixtures(leagueId, season, sleeperLeagueId, league);

            // Spec 034 F2: the bracket is read AFTER the weekly points, so a playoff game scored in this
            // pass is classified against a bracket at least as fresh as the score. A completed bracket is
            // left alone (F5); an in-progress one is refreshed each pass.
            bracketIngest.ingestSeason(leagueId, sleeperLeagueId, false);

            // Transactions are week-level league data on the same chain walk and
            // the same cadence as the weekly points above, so they are ingested
            // here rather than behind their own endpoint. Until this call existed
            // TransactionIngestService had exactly one caller -- a manual POST
            // nobody ran -- and five of six leagues held zero transactions while a
            // 488-test suite stayed green, because no test walked the chain.
            //
            // After ingestStandings, not before: the transaction ingest reads
            // roster_season to map a roster id to its manager, and a move whose
            // manager cannot be resolved is not worth storing.
            txCount += transactions.ingest(sleeperLeagueId);

            // PlayerGameIngestService is deliberately NOT called here, and the
            // inconsistency with the line above is the point rather than an
            // oversight. Transactions are week-level data on this walk's own
            // cadence, so they cost nothing extra to collect while we are here.
            // Per-game stat lines are player-level: one upstream call per
            // player, measured at 331 for the reference league's 2025 season.
            // Adding them would make every routine league ingest hundreds of
            // calls slower for data only the basketball weekly report reads.
            // They have their own endpoint, POST /api/ingest/player-games/{id}
            // (specs/005-daily-weekly-top-players T028).
        }
        log.info("league history: {} seasons, {} roster-seasons, {} roster-weeks, {} future fixtures, {} transactions ingested",
                seasons, rosterCount, weekCount, fixtureCount, txCount);
        return new Result(seasons, rosterCount, weekCount, fixtureCount, txCount, refetched);
    }

    private record WeeklyOutcome(int rosterWeeks, Refetched refetched) {}

    private void requireRefetchableWeek(List<Map<String, Object>> chain, String headId, int week) {
        Map<String, Object> head = chain.stream()
                .filter(l -> headId.equals(String.valueOf(l.get("league_id")))).findFirst()
                .orElseThrow(() -> new IllegalArgumentException(
                        "refetchWeek: league " + headId + " is not in the Sleeper chain"));
        int last = LeagueMapper.asInt(asMap(head.get("settings")).get("last_scored_leg"), 0);
        if (week < 1 || week > last) {
            throw new IllegalArgumentException("refetchWeek " + week + " is outside 1.." + last
                    + " (the current season's last scored week); nothing was fetched");
        }
    }

    /**
     * claude/power-rankings-ballots.md: the same {@code leagueUsers()} walk
     * this method already ran before the ballots feature existed now also
     * upserts {@code league_member} -- see LeagueIngestService's own copy of
     * this method for why it is not a third read of the payload.
     */
    private Map<String, Long> upsertManagers(long leagueId, String sleeperLeagueId) {
        Map<String, Long> out = new HashMap<>();
        for (Map<String, Object> u : sleeper.leagueUsers(sleeperLeagueId)) {
            String userId = String.valueOf(u.get("user_id"));
            String display = u.get("display_name") == null ? null : String.valueOf(u.get("display_name"));
            String avatar = u.get("avatar") == null ? null : String.valueOf(u.get("avatar"));
            long managerId = managers.upsert(userId, display, avatar);
            out.put(userId, managerId);

            boolean isCommissioner = Boolean.TRUE.equals(u.get("is_owner"));
            leagueMembers.upsert(leagueId, managerId, isCommissioner, LeagueMapper.teamName(u, display));
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    private int ingestStandings(long leagueId, String sleeperLeagueId, Map<String, Object> league,
                                Map<String, Long> managerByUserId) {
        Map<String, Object> metadata = asMap(league.get("metadata"));
        Object championRosterIdRaw = metadata.get("latest_league_winner_roster_id");
        Integer championRosterId = championRosterIdRaw == null ? null : LeagueMapper.asInt(championRosterIdRaw, -1);
        if (championRosterId != null && championRosterId < 0) championRosterId = null;

        // Sleeper's `status` is a top-level field on THIS league object -- the
        // same one LeagueMapper.upsert just forwarded into the row it wrote a
        // few lines up in ingestChain -- read directly off this pass's own map
        // rather than reading it back out of the DB, since that would just be
        // a slower way to ask the same question this pass already has the
        // answer to. specs/006-deeper-history-both-sports T023: the champion
        // write is gated on this being "complete", because
        // latest_league_winner_roster_id on an in-season league names the
        // PREVIOUS season's winner (class javadoc). isComplete is the Phase 2
        // rule verbatim -- null (not yet known) is NOT complete -- so this
        // gate can never disagree with LeagueRow.complete()'s own answer.
        Object statusRaw = league.get("status");
        boolean seasonComplete = LeagueRepository.LeagueRow.isComplete(statusRaw == null ? null : String.valueOf(statusRaw));

        List<RosterSeasonRepository.Upsert> rows = new ArrayList<>();
        // Spec 019: the roster contents the same /rosters response already carries, stamped with this pass.
        java.time.OffsetDateTime fetchedAt = java.time.OffsetDateTime.now(java.time.ZoneOffset.UTC);
        for (Map<String, Object> roster : sleeper.rosters(sleeperLeagueId)) {
            int rosterId = LeagueMapper.asInt(roster.get("roster_id"), -1);
            if (rosterId < 0) continue;
            Object ownerId = roster.get("owner_id");
            Long managerId = ownerId == null ? null : managerByUserId.get(String.valueOf(ownerId));

            Map<String, Object> settings = asMap(roster.get("settings"));
            rows.add(new RosterSeasonRepository.Upsert(
                    leagueId, managerId, rosterId,
                    (Integer) asIntOrNull(settings.get("wins")),
                    (Integer) asIntOrNull(settings.get("losses")),
                    (Integer) asIntOrNull(settings.get("ties")),
                    points(settings, "fpts", "fpts_decimal"),
                    points(settings, "fpts_against", "fpts_against_decimal"),
                    points(settings, "ppts", "ppts_decimal"),
                    // Written even when false, over any previously-stored 1 --
                    // this is a CLEAR, not a skip. T022/research R2: the same
                    // shape as the adp_at_time and league_matchup lessons, a
                    // skip gate in front of a column never repairs it, and
                    // roster_season already holds two wrong champions from
                    // before this gate existed.
                    seasonComplete && championRosterId != null && championRosterId == rosterId ? 1 : null,
                    rosterPlayers(roster), fetchedAt));
        }
        rosterSeasons.upsertAll(rows);
        snapshotFpts(leagueId, league, rows);
        return rows.size();
    }

    /**
     * claude/official-week-scores.md: the same /rosters read, kept per scored leg so consecutive legs can be
     * differenced into official week scores. Only for regular-season legs: whether {@code fpts} counts
     * playoff weeks was never measured, so those legs are not captured rather than guessed at.
     */
    private void snapshotFpts(long leagueId, Map<String, Object> league, List<RosterSeasonRepository.Upsert> rows) {
        Map<String, Object> settings = asMap(league.get("settings"));
        int lastScoredLeg = LeagueMapper.asInt(settings.get("last_scored_leg"), 0);
        int playoffWeekStart = LeagueMapper.asInt(settings.get("playoff_week_start"), 0);
        if (!fptsSnapshotLeg(lastScoredLeg, playoffWeekStart)) return;
        List<RosterFptsSnapshotRepository.Snapshot> snaps = new ArrayList<>();
        for (RosterSeasonRepository.Upsert r : rows) {
            if (r.pointsFor() == null) continue;
            snaps.add(new RosterFptsSnapshotRepository.Snapshot(r.rosterId(), cents(r.pointsFor()),
                    r.pointsAgainst() == null ? null : cents(r.pointsAgainst())));
        }
        fptsSnapshots.upsertAll(leagueId, lastScoredLeg, snaps);
    }

    /** A leg is captured when it is scored and before the playoffs; an unknown playoff start captures nothing. */
    static boolean fptsSnapshotLeg(int lastScoredLeg, int playoffWeekStart) {
        return lastScoredLeg >= 1 && playoffWeekStart > 0 && lastScoredLeg < playoffWeekStart;
    }

    private static java.math.BigDecimal cents(double points) {
        return java.math.BigDecimal.valueOf(points).setScale(2, java.math.RoundingMode.HALF_UP);
    }

    /**
     * The de-duplicated, sorted union of a roster's {@code players}, {@code reserve} and {@code taxi}
     * (spec 019 data-model V28). Any may be null or absent, so the result is an empty list, never null:
     * the roster WAS fetched. Pre-draft Sleeper sends {@code players: []}.
     */
    static List<String> rosterPlayers(Map<String, Object> roster) {
        java.util.TreeSet<String> ids = new java.util.TreeSet<>();
        for (String key : new String[]{"players", "reserve", "taxi"}) {
            if (roster.get(key) instanceof java.util.Collection<?> c) {
                for (Object o : c) if (o != null) ids.add(String.valueOf(o));
            }
        }
        return new ArrayList<>(ids);
    }

    /**
     * Bounded by {@code settings.last_scored_leg} -- never looped until an
     * empty response, which claude/plan-review-league-suite.md's finding 2
     * measured returning real (but never-played) data past that point on Ball
     * Knowers 2025 week 18. A week that was fetched while it was still the
     * last scored leg is re-fetched until it is final (see the finality note
     * in the body); every final, settled week is skipped (finding 5).
     *
     * <p><b>The skip gate tests BOTH tables, not just one</b>
     * (specs/002-league-history-record-book, research D2). This loop writes two
     * rows per roster-week -- the score and the pairing -- and league_matchup
     * was added on 2026-09-14, long after roster_week_points existed. While the
     * gate was keyed on stored scores alone, every season ingested before that
     * date was skipped wholesale on every subsequent run, so the pairing was
     * never written and re-running could never repair it: the skip was keyed on
     * the table that was already full. Measured on (Foot) Ball Knowers 2025 --
     * 204 scores over 17 weeks, and pairings for exactly one week.
     *
     * <p>So a week is fetched when its scores are missing OR its pairings are.
     * Dropping the gate entirely would have fixed it too, and would have
     * re-fetched every week of every season on every ingest, which is the cost
     * finding 5 added the gate to avoid.
     */
    private WeeklyOutcome ingestWeeklyPoints(long leagueId, int season, String sleeperLeagueId,
                                             Map<String, Object> league, Integer forceWeek) {
        Map<String, Object> settings = asMap(league.get("settings"));
        int lastScoredLeg = LeagueMapper.asInt(settings.get("last_scored_leg"), 0);
        int leg = LeagueMapper.asInt(settings.get("leg"), 0);
        if (lastScoredLeg < 1) return new WeeklyOutcome(0, null);

        // A week is skipped only if it is FINAL (fetched after the league moved on,
        // see WeekFinality -- specs/009 FR-016, research R14) AND settled
        // (the conditions below). "Has rows" alone froze a week stored mid-week as
        // partial forever: production NBA 2025 weeks 8-9 were off by up to 31
        // points, and every week with no fetch record is fetched once to heal.
        Set<Integer> finalWeeks = weekFetches.finalWeeks(leagueId, LeagueWeekFetchRepository.POINTS);
        Set<Integer> stored = weekPoints.storedWeeks(leagueId);
        // The gate asks about the STARTERS column too, not just about rows
        // existing. specs/004-ffwrapped-feature-parity R6: V18 added
        // roster_week_points.starters, and without this a re-ingest skips every
        // settled week and the column stays null forever. That is not a
        // hypothetical -- it is precisely what happened to league_matchup on
        // 2026-09-14, described in the javadoc above.
        Set<Integer> withStarters = weekPoints.weeksWithStarters(leagueId);
        // scheduledWeeks deliberately does NOT count a week whose matchup_ids
        // all came back null, so an unscheduled week cannot poison this cache
        // into never being fetched again.
        Set<Integer> paired = fixtures.scheduledWeeks(leagueId, season);
        int count = 0;
        Refetched refetched = null;
        for (int week = 1; week <= lastScoredLeg; week++) {
            boolean forced = forceWeek != null && forceWeek == week;
            boolean settled = stored.contains(week) && paired.contains(week) && withStarters.contains(week);
            if (!forced && settled
                    && WeekFinality.mayStopRefetching(finalWeeks.contains(week), week, lastScoredLeg)) continue;
            List<Map<String, Object>> matchups = sleeper.matchups(sleeperLeagueId, week);
            if (matchups == null) continue;
            // The forced week reports what was stored just before this upsert, read before any row changes.
            Map<Integer, java.math.BigDecimal> before = forced ? weekPoints.feedForWeek(leagueId, week) : null;
            List<RosterDelta> deltas = forced ? new java.util.ArrayList<>() : null;
            for (Map<String, Object> m : matchups) {
                int rosterId = LeagueMapper.asInt(m.get("roster_id"), -1);
                if (rosterId < 0) continue;
                // "points" is the roster's actual scored total for the week -- verified
                // live against Ball Knowers 2025 week 1 to equal sum(starters_points).
                // starters_points itself is a per-slot ARRAY ([26.02, 13.9, ...]), not a
                // roster total; reading it as a scalar silently produced 0.0 for every
                // roster every week until this was caught by actually running it.
                double startersPoints = asDouble(m.get("points"), 0.0);
                String playersPointsJson = JsonUtil.write(m.getOrDefault("players_points", Map.of()));
                // WHO was started, which nothing has ever stored. Sleeper sends
                // it in roster_positions order, so index 0 is the first starting
                // slot -- kept as sent (US5). Null when absent rather than an
                // empty array: "Sleeper did not tell us" and "nobody was
                // started" are different, and only the second is a real lineup.
                Object startersRaw = m.get("starters");
                String startersJson = startersRaw instanceof List<?> l && !l.isEmpty()
                        ? JsonUtil.write(l) : null;
                weekPoints.upsert(new RosterWeekPointsRepository.Row(
                        leagueId, season, week, rosterId, startersPoints, playersPointsJson, startersJson));
                // The pairing rides along free here -- this payload has it and
                // roster_week_points has nowhere to put it (claude/playoff-odds.md).
                fixtures.upsert(new LeagueMatchupRepository.Row(
                        leagueId, season, week, rosterId, asIntOrNull(m.get("matchup_id"))));
                count++;
                if (forced) {
                    java.math.BigDecimal b = before.get(rosterId);
                    deltas.add(new RosterDelta(rosterId, b == null ? null : b.doubleValue(), startersPoints));
                }
            }
            if (forced) {
                refetched = new Refetched(week, deltas);
                long changed = deltas.stream()
                        .filter(d -> d.before() == null || Math.abs(d.before() - d.after()) > 0.005).count();
                log.info("forced refetch: league {} week {}: {} of {} rosters changed",
                        sleeperLeagueId, week, changed, deltas.size());
            }
            weekFetches.record(leagueId, LeagueWeekFetchRepository.POINTS, week, java.time.Instant.now(),
                    WeekFinality.isFinal(week, lastScoredLeg, leg));
        }
        return new WeeklyOutcome(count, refetched);
    }

    /**
     * The rest of the regular season's pairings -- the weeks nobody has played
     * yet, which {@link #ingestWeeklyPoints} can never reach because it stops
     * at {@code last_scored_leg} (claude/playoff-odds.md: without this, the app
     * knows what every team scored and not who they play next).
     *
     * Bounded by {@code playoff_week_start}, a real league setting, rather than
     * by looping until Sleeper answers empty -- the same discipline finding 2
     * forced on the results walk, for the same reason: past the regular season
     * Sleeper keeps answering with real-looking rows.
     *
     * Verified 2026-09-14 on (Foot) Ball Knowers: an unplayed week comes back
     * with every roster present, {@code matchup_id} set and {@code points: 0.0}.
     * A week Sleeper has not scheduled yet answers with null matchup_ids, which
     * {@link LeagueMatchupRepository#scheduledWeeks} deliberately does not count
     * as cached, so the real pairings still arrive on a later run.
     */
    private int ingestRemainingFixtures(long leagueId, int season, String sleeperLeagueId,
                                        Map<String, Object> league) {
        Map<String, Object> settings = asMap(league.get("settings"));
        int lastScoredLeg = LeagueMapper.asInt(settings.get("last_scored_leg"), 0);
        int playoffWeekStart = LeagueMapper.asInt(settings.get("playoff_week_start"), 0);
        if (playoffWeekStart < 2) return 0;

        Set<Integer> scheduled = fixtures.scheduledWeeks(leagueId, season);
        int count = 0;
        for (int week = Math.max(1, lastScoredLeg + 1); week < playoffWeekStart; week++) {
            if (scheduled.contains(week)) continue;
            List<Map<String, Object>> rows = sleeper.matchups(sleeperLeagueId, week);
            if (rows == null) continue;
            for (Map<String, Object> m : rows) {
                int rosterId = LeagueMapper.asInt(m.get("roster_id"), -1);
                if (rosterId < 0) continue;
                fixtures.upsert(new LeagueMatchupRepository.Row(
                        leagueId, season, week, rosterId, asIntOrNull(m.get("matchup_id"))));
                count++;
            }
        }
        return count;
    }

    /** fpts/fpts_against/ppts are split whole+decimal by Sleeper: 1500 + 42 -> 1500.42. */
    private static Double points(Map<String, Object> settings, String wholeKey, String decimalKey) {
        Object whole = settings.get(wholeKey);
        if (whole == null) return null;
        double w = asDouble(whole, 0.0);
        double d = asDouble(settings.get(decimalKey), 0.0);
        return w + d / 100.0;
    }

    private static Integer asIntOrNull(Object o) {
        return o == null ? null : LeagueMapper.asInt(o, 0);
    }

    private static double asDouble(Object o, double fallback) {
        if (o == null) return fallback;
        if (o instanceof Number n) return n.doubleValue();
        try {
            return Double.parseDouble(o.toString());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object o) {
        return o instanceof Map<?, ?> m ? (Map<String, Object>) m : Map.of();
    }
}
