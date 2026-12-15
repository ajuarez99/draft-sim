package com.ballknowers.draftsim.ingest;

import com.ballknowers.draftsim.domain.Sport;
import com.ballknowers.draftsim.store.LeagueMatchupRepository;
import com.ballknowers.draftsim.store.LeagueMemberRepository;
import com.ballknowers.draftsim.store.LeagueRepository;
import com.ballknowers.draftsim.store.LeagueWeekFetchRepository;
import com.ballknowers.draftsim.store.ManagerRepository;
import com.ballknowers.draftsim.store.RosterSeasonRepository;
import com.ballknowers.draftsim.store.RosterWeekPointsRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * claude/league-suite.md Phase A. Finding 2/5 of claude/plan-review-league-suite.md
 * are both regression-shaped bugs (loop past last_scored_leg; refetch everything
 * every time) -- pinned here rather than only caught by eye against a live league.
 */
@ExtendWith(MockitoExtension.class)
class LeagueHistoryIngestServiceTest {

    @Mock private SleeperClient sleeper;
    @Mock private LeagueRepository leagues;
    @Mock private ManagerRepository managers;
    @Mock private LeagueMemberRepository leagueMembers;
    @Mock private RosterSeasonRepository rosterSeasons;
    @Mock private RosterWeekPointsRepository weekPoints;
    @Mock private LeagueMatchupRepository fixtures;
    @Mock private TransactionIngestService transactions;
    @Mock private LeagueWeekFetchRepository weekFetches;
    @Mock private BracketIngestService bracketIngest;
    @Mock private com.ballknowers.draftsim.store.RosterFptsSnapshotRepository fptsSnapshots;

    private LeagueHistoryIngestService service;

    @BeforeEach
    void setUp() {
        service = new LeagueHistoryIngestService(sleeper, leagues, managers, leagueMembers, rosterSeasons,
                weekPoints, fixtures, transactions, weekFetches, bracketIngest, fptsSnapshots);
        lenient().when(leagues.upsert(any(), anyInt(), any(), any(), any(), anyInt(), any(), any(), any(), any()))
                .thenReturn(55L);
    }

    private static Map<String, Object> leagueObject(String leagueId, int season, Map<String, Object> settings,
                                                     Map<String, Object> metadata) {
        return leagueObject(leagueId, season, settings, metadata, null);
    }

    /**
     * specs/006-deeper-history-both-sports T023: {@code status} is now the
     * gate on the champion write, so a test that cares about
     * {@code finalPlacement} has to state it explicitly rather than rely on
     * the 4-arg overload's default of {@code null} (not yet known -- which
     * {@link LeagueRepository.LeagueRow#isComplete} treats as NOT complete,
     * same as every other unfinished state).
     */
    private static Map<String, Object> leagueObject(String leagueId, int season, Map<String, Object> settings,
                                                     Map<String, Object> metadata, String status) {
        Map<String, Object> l = new HashMap<>();
        l.put("league_id", leagueId);
        l.put("season", season);
        l.put("previous_league_id", null);
        l.put("settings", settings);
        l.put("metadata", metadata);
        l.put("status", status);
        return l;
    }

    private static Map<String, Object> rosterObject(int rosterId, String ownerId, int wins, int losses,
                                                     int fpts, int fptsDecimal) {
        Map<String, Object> settings = new HashMap<>();
        settings.put("wins", wins);
        settings.put("losses", losses);
        settings.put("fpts", fpts);
        settings.put("fpts_decimal", fptsDecimal);
        Map<String, Object> r = new HashMap<>();
        r.put("roster_id", rosterId);
        r.put("owner_id", ownerId);
        r.put("settings", settings);
        return r;
    }

    /**
     * claude/official-week-scores.md: the season totals are keyed by {@code last_scored_leg}, never by
     * {@code leg} (the live week). Keying by {@code leg} would shift every official week by one.
     */
    @Test
    void fptsSnapshotsAreKeyedByLastScoredLegNotTheLiveLeg() {
        Map<String, Object> settings = Map.of("last_scored_leg", 2, "leg", 3, "playoff_week_start", 20);
        when(sleeper.leagueChain("L1")).thenReturn(List.of(leagueObject("L1", 2026, settings, Map.of(), "in_season")));
        when(sleeper.leagueUsers("L1")).thenReturn(List.of(Map.of("user_id", "u1", "display_name", "Alice")));
        when(managers.upsert("u1", "Alice", null)).thenReturn(101L);
        when(sleeper.rosters("L1")).thenReturn(List.of(rosterObject(1, "u1", 2, 2, 529, 50)));

        service.ingestChain(Sport.NBA, "L1", Set.of());

        ArgumentCaptor<List<com.ballknowers.draftsim.store.RosterFptsSnapshotRepository.Snapshot>> captor =
                ArgumentCaptor.forClass(List.class);
        verify(fptsSnapshots).upsertAll(eq(55L), eq(2), captor.capture());
        assertEquals(1, captor.getValue().size());
        assertEquals(new java.math.BigDecimal("529.50"), captor.getValue().get(0).fpts());
    }

    @Test
    void aPlayoffLegIsNotSnapshotted() {
        Map<String, Object> settings = Map.of("last_scored_leg", 20, "playoff_week_start", 20);
        when(sleeper.leagueChain("L1")).thenReturn(List.of(leagueObject("L1", 2026, settings, Map.of(), "in_season")));
        when(sleeper.rosters("L1")).thenReturn(List.of(rosterObject(1, "u1", 2, 2, 529, 50)));

        service.ingestChain(Sport.NBA, "L1", Set.of());

        verify(fptsSnapshots, never()).upsertAll(anyLong(), anyInt(), any());
    }

    @Test
    void standingsCombineWholeAndDecimalPointsAndFlagTheChampion() {
        Map<String, Object> metadata = Map.of("latest_league_winner_roster_id", "2");
        // status: "complete" -- T023 gates the champion write on it. Without
        // this, latest_league_winner_roster_id is not trustworthy (see
        // ChampionOnlyWhenCompleteTest and this file's own re-ingest case
        // below), so this test states the one status under which the
        // metadata key IS the right answer.
        Map<String, Object> league = leagueObject("L1", 2025, Map.of("last_scored_leg", 0), metadata, "complete");
        when(sleeper.leagueChain("L1")).thenReturn(List.of(league));
        when(sleeper.leagueUsers("L1")).thenReturn(List.of(Map.of("user_id", "u1", "display_name", "Alice"),
                Map.of("user_id", "u2", "display_name", "Bob")));
        when(managers.upsert("u1", "Alice", null)).thenReturn(101L);
        when(managers.upsert("u2", "Bob", null)).thenReturn(102L);
        when(sleeper.rosters("L1")).thenReturn(List.of(
                rosterObject(1, "u1", 8, 6, 1500, 42),
                rosterObject(2, "u2", 10, 4, 1600, 5)));

        service.ingestChain(Sport.NFL, "L1", Set.of());

        ArgumentCaptor<List<RosterSeasonRepository.Upsert>> captor = ArgumentCaptor.forClass(List.class);
        verify(rosterSeasons).upsertAll(captor.capture());
        List<RosterSeasonRepository.Upsert> rows = captor.getValue();
        assertEquals(2, rows.size());

        RosterSeasonRepository.Upsert roster1 = rows.stream().filter(r -> r.rosterId() == 1).findFirst().orElseThrow();
        assertEquals(101L, roster1.managerId());
        assertEquals(1500.42, roster1.pointsFor(), 1e-9);
        assertNull(roster1.finalPlacement(), "roster 1 is not the champion");

        RosterSeasonRepository.Upsert roster2 = rows.stream().filter(r -> r.rosterId() == 2).findFirst().orElseThrow();
        assertEquals(1600.05, roster2.pointsFor(), 1e-9);
        assertEquals(1, roster2.finalPlacement(), "metadata.latest_league_winner_roster_id says roster 2 won it");
    }

    /**
     * specs/006-deeper-history-both-sports T022, research R2 -- the crux of
     * the whole fix. Gating the champion WRITE (T023) is not enough on its
     * own if the gate could ALSO cause the roster to be dropped from the
     * upsert batch entirely: a skip gate in front of a column never repairs
     * it, which is precisely how {@code adp_at_time} and, separately, the
     * {@code league_matchup} fixture gate each shipped as real bugs in this
     * repo (see this file's own javadoc, and the pairings/starters tests
     * above, for the second one). Reuses L1's exact shape --
     * {@code latest_league_winner_roster_id: "2"} -- so this is
     * unmistakably the SAME league {@code standingsCombineWholeAndDecimalPointsAndFlagTheChampion}
     * proved WOULD be crowned under {@code status: "complete"}; here the
     * status is {@code "in_season"} instead, simulating a re-ingest of a
     * league whose {@code roster_season.final_placement = 1} is already
     * wrongly stored from before T023 existed (baseline.md T003: exactly
     * this shape, for popsharky and gregmullen).
     */
    @Test
    void reIngestClearsAPreviouslyStoredChampionRatherThanSkippingTheRow() {
        Map<String, Object> metadata = Map.of("latest_league_winner_roster_id", "2");
        Map<String, Object> league = leagueObject("L1b", 2026, Map.of("last_scored_leg", 0), metadata, "in_season");
        when(sleeper.leagueChain("L1b")).thenReturn(List.of(league));
        when(sleeper.leagueUsers("L1b")).thenReturn(List.of(Map.of("user_id", "u1", "display_name", "Alice"),
                Map.of("user_id", "u2", "display_name", "Bob")));
        when(managers.upsert("u1", "Alice", null)).thenReturn(101L);
        when(managers.upsert("u2", "Bob", null)).thenReturn(102L);
        when(sleeper.rosters("L1b")).thenReturn(List.of(
                rosterObject(1, "u1", 8, 6, 1500, 42),
                rosterObject(2, "u2", 1, 0, 190, 0)));

        service.ingestChain(Sport.NFL, "L1b", Set.of());

        ArgumentCaptor<List<RosterSeasonRepository.Upsert>> captor = ArgumentCaptor.forClass(List.class);
        verify(rosterSeasons).upsertAll(captor.capture());
        List<RosterSeasonRepository.Upsert> rows = captor.getValue();

        // Not skipped: roster 2 -- the one metadata still names as the
        // "winner" -- is still present in the batch handed to upsertAll.
        // A skip gate would have simply omitted this row from the list,
        // leaving whatever the DB already had untouched forever.
        assertEquals(2, rows.size(), "every roster is still written, not omitted from the batch");

        RosterSeasonRepository.Upsert roster2 = rows.stream().filter(r -> r.rosterId() == 2).findFirst().orElseThrow();
        assertNull(roster2.finalPlacement(),
                "status: in_season -- a previously-stored champion must be CLEARED (written as null), "
                        + "not left alone by skipping the row");
    }

    @Test
    void weeklyIngestNeverFetchesPastLastScoredLeg() {
        Map<String, Object> league = leagueObject("L2", 2025, Map.of("last_scored_leg", 3), Map.of());
        when(sleeper.leagueChain("L2")).thenReturn(List.of(league));
        when(sleeper.leagueUsers("L2")).thenReturn(List.of());
        when(sleeper.rosters("L2")).thenReturn(List.of());
        when(weekPoints.storedWeeks(55L)).thenReturn(Set.of());
        when(sleeper.matchups(eq("L2"), anyInt())).thenReturn(List.of());

        service.ingestChain(Sport.NFL, "L2", Set.of());

        verify(sleeper, times(1)).matchups("L2", 1);
        verify(sleeper, times(1)).matchups("L2", 2);
        verify(sleeper, times(1)).matchups("L2", 3);
        verify(sleeper, never()).matchups(eq("L2"), intThat(w -> w > 3));
    }

    @Test
    void reRunningSkipsFinalSettledWeeksAndRefetchesTheOneThatIsNotFinal() {
        Map<String, Object> league = leagueObject("L3", 2025, Map.of("last_scored_leg", 4), Map.of());
        when(sleeper.leagueChain("L3")).thenReturn(List.of(league));
        when(sleeper.leagueUsers("L3")).thenReturn(List.of());
        when(sleeper.rosters("L3")).thenReturn(List.of());
        // Weeks 1-3 fully cached -- BOTH scores and pairings. Before
        // specs/002-league-history-record-book this test stubbed only the
        // scores, which made it pass while pairings were silently never
        // backfilled; a week is settled only when both tables hold it.
        when(weekPoints.storedWeeks(55L)).thenReturn(Set.of(1, 2, 3));
        when(fixtures.scheduledWeeks(55L, 2025)).thenReturn(Set.of(1, 2, 3));
        // And starters, for the same reason the pairings stub was added:
        // specs/004-ffwrapped-feature-parity V18 put a third thing in a
        // roster-week, so "settled" means all three are present.
        when(weekPoints.weeksWithStarters(55L)).thenReturn(Set.of(1, 2, 3));
        // Weeks 1-3 were fetched after the league moved on (final). Week 4 has no
        // fetch record: it is fetched, exactly like the last scored leg used to be.
        when(weekFetches.finalWeeks(55L, LeagueWeekFetchRepository.POINTS)).thenReturn(Set.of(1, 2, 3));
        when(sleeper.matchups(eq("L3"), anyInt())).thenReturn(List.of());

        service.ingestChain(Sport.NFL, "L3", Set.of());

        verify(sleeper, never()).matchups("L3", 1);
        verify(sleeper, never()).matchups("L3", 2);
        verify(sleeper, never()).matchups("L3", 3);
        verify(sleeper, times(1)).matchups("L3", 4);
    }

    /**
     * specs/009-auto-data-refresh T051 / FR-016: settled is not enough. A week
     * whose rows, pairings and starters are all present but which was stored
     * while it was still the last scored leg is partial (NBA scores during the
     * week), and no fetch record says otherwise.
     */
    @Test
    void reRunningRefetchesSettledWeeksThatWereNeverRecordedFinal() {
        Map<String, Object> league = leagueObject("L3e", 2025, Map.of("last_scored_leg", 4), Map.of());
        when(sleeper.leagueChain("L3e")).thenReturn(List.of(league));
        when(sleeper.leagueUsers("L3e")).thenReturn(List.of());
        when(sleeper.rosters("L3e")).thenReturn(List.of());
        when(weekPoints.storedWeeks(55L)).thenReturn(Set.of(1, 2, 3, 4));
        when(fixtures.scheduledWeeks(55L, 2025)).thenReturn(Set.of(1, 2, 3, 4));
        when(weekPoints.weeksWithStarters(55L)).thenReturn(Set.of(1, 2, 3, 4));
        when(weekFetches.finalWeeks(55L, LeagueWeekFetchRepository.POINTS)).thenReturn(Set.of(1, 2));
        when(sleeper.matchups(eq("L3e"), anyInt())).thenReturn(List.of());

        service.ingestChain(Sport.NFL, "L3e", Set.of());

        verify(sleeper, never()).matchups("L3e", 1);
        verify(sleeper, never()).matchups("L3e", 2);
        verify(sleeper, times(1)).matchups("L3e", 3);
        verify(sleeper, times(1)).matchups("L3e", 4);
    }

    /**
     * 2026-10-02, WeekFinality amendment: NFL's last_scored_leg is the last COMPLETED
     * week (measured: leg 4, last_scored_leg 3 with week 4 already scoring). Week 3 is
     * recorded final -- it counts -- but is still refetched while it is the last scored
     * week, so a stat correction during week 4 lands.
     */
    @Test
    void anNflWeekCountsOnceTheLeagueMovesOnButIsRefetchedUntilItIsNoLongerTheLastScored() {
        Map<String, Object> league = leagueObject("L3n", 2026, Map.of("last_scored_leg", 3, "leg", 4), Map.of());
        when(sleeper.leagueChain("L3n")).thenReturn(List.of(league));
        when(sleeper.leagueUsers("L3n")).thenReturn(List.of());
        when(sleeper.rosters("L3n")).thenReturn(List.of());
        when(weekPoints.storedWeeks(55L)).thenReturn(Set.of(1, 2, 3));
        when(fixtures.scheduledWeeks(55L, 2026)).thenReturn(Set.of(1, 2, 3));
        when(weekPoints.weeksWithStarters(55L)).thenReturn(Set.of(1, 2, 3));
        when(weekFetches.finalWeeks(55L, LeagueWeekFetchRepository.POINTS)).thenReturn(Set.of(1, 2, 3));
        when(sleeper.matchups(eq("L3n"), anyInt())).thenReturn(List.of());

        service.ingestChain(Sport.NFL, "L3n", Set.of());

        verify(sleeper, never()).matchups("L3n", 2);
        verify(sleeper, times(1)).matchups("L3n", 3);
        verify(weekFetches).record(eq(55L), eq(LeagueWeekFetchRepository.POINTS), eq(3), any(), eq(true));
        verify(sleeper, never()).matchups("L3n", 4);
    }

    /** ...and the other half of "final AND settled": final but unsettled is still fetched. */
    @Test
    void reRunningRefetchesFinalWeeksThatAreNotSettled() {
        Map<String, Object> league = leagueObject("L3f", 2025, Map.of("last_scored_leg", 2), Map.of());
        when(sleeper.leagueChain("L3f")).thenReturn(List.of(league));
        when(sleeper.leagueUsers("L3f")).thenReturn(List.of());
        when(sleeper.rosters("L3f")).thenReturn(List.of());
        when(weekPoints.storedWeeks(55L)).thenReturn(Set.of(1, 2));
        when(fixtures.scheduledWeeks(55L, 2025)).thenReturn(Set.of());
        when(weekFetches.finalWeeks(55L, LeagueWeekFetchRepository.POINTS)).thenReturn(Set.of(1, 2));
        when(sleeper.matchups(eq("L3f"), anyInt())).thenReturn(List.of());

        service.ingestChain(Sport.NFL, "L3f", Set.of());

        verify(sleeper, times(1)).matchups("L3f", 1);
        verify(sleeper, times(1)).matchups("L3f", 2);
    }

    /** specs/009 T021: a skipped (loaded_complete) season makes no per-season Sleeper call. */
    @Test
    void aSkippedSeasonIsNotWalked() {
        Map<String, Object> league = leagueObject("L3g", 2024, Map.of("last_scored_leg", 4), Map.of());
        when(sleeper.leagueChain("L3g")).thenReturn(List.of(league));

        LeagueHistoryIngestService.Result r = service.ingestChain(Sport.NFL, "L3g", Set.of("L3g"));

        assertEquals(1, r.seasons());
        verify(sleeper, never()).leagueUsers(any());
        verify(sleeper, never()).rosters(any());
        verify(sleeper, never()).matchups(any(), anyInt());
        verify(transactions, never()).ingest(any());
    }

    /**
     * specs/002-league-history-record-book FR-007, research D2.
     *
     * <p>The bug this pins: league_matchup was added after roster_week_points,
     * so every season ingested before it has complete scores and no pairings.
     * With the gate keyed on scores alone, those weeks were skipped forever and
     * re-running the ingest could never repair them -- the skip was keyed on
     * the table that was already full. Measured live on (Foot) Ball Knowers
     * 2025: 204 scores across 17 weeks, pairings for one.
     *
     * <p>Nothing throws in that state. The page just quietly computes its
     * "biggest blowout" from one week.
     */
    @Test
    void reRunningBackfillsPairingsForWeeksWhoseScoresAreAlreadyCached() {
        Map<String, Object> league = leagueObject("L3b", 2025, Map.of("last_scored_leg", 4), Map.of());
        when(sleeper.leagueChain("L3b")).thenReturn(List.of(league));
        when(sleeper.leagueUsers("L3b")).thenReturn(List.of());
        when(sleeper.rosters("L3b")).thenReturn(List.of());
        // Scores for every week, pairings for none -- the state this database
        // was actually in.
        when(weekPoints.storedWeeks(55L)).thenReturn(Set.of(1, 2, 3, 4));
        when(fixtures.scheduledWeeks(55L, 2025)).thenReturn(Set.of());
        when(sleeper.matchups(eq("L3b"), anyInt())).thenReturn(List.of());

        service.ingestChain(Sport.NFL, "L3b", Set.of());

        verify(sleeper, times(1)).matchups("L3b", 1);
        verify(sleeper, times(1)).matchups("L3b", 2);
        verify(sleeper, times(1)).matchups("L3b", 3);
        verify(sleeper, times(1)).matchups("L3b", 4);
    }

    /**
     * specs/004-ffwrapped-feature-parity FR-010, research R6.
     *
     * <p>The same bug as the pairings case above, one column later. V18 added
     * roster_week_points.starters; with the gate keyed on scores and pairings
     * alone, every week already stored would be skipped forever and the new
     * column would stay null no matter how many times ingest was re-run --
     * because the skip is keyed on the tables that are already full.
     *
     * <p>Nothing throws in that state either. The weekly report just quietly
     * omits an award for every week of the season.
     */
    @Test
    void reRunningBackfillsStartersForWeeksWhoseScoresAndPairingsAreAlreadyCached() {
        Map<String, Object> league = leagueObject("L3d", 2025, Map.of("last_scored_leg", 4), Map.of());
        when(sleeper.leagueChain("L3d")).thenReturn(List.of(league));
        when(sleeper.leagueUsers("L3d")).thenReturn(List.of());
        when(sleeper.rosters("L3d")).thenReturn(List.of());
        // Scores and pairings for every week, starters for none -- the state
        // the database is in the moment V18 is applied.
        when(weekPoints.storedWeeks(55L)).thenReturn(Set.of(1, 2, 3, 4));
        when(fixtures.scheduledWeeks(55L, 2025)).thenReturn(Set.of(1, 2, 3, 4));
        when(weekPoints.weeksWithStarters(55L)).thenReturn(Set.of());
        when(sleeper.matchups(eq("L3d"), anyInt())).thenReturn(List.of());

        service.ingestChain(Sport.NFL, "L3d", Set.of());

        verify(sleeper, times(1)).matchups("L3d", 1);
        verify(sleeper, times(1)).matchups("L3d", 2);
        verify(sleeper, times(1)).matchups("L3d", 3);
        verify(sleeper, times(1)).matchups("L3d", 4);
    }

    /**
     * The mirror case: pairings present, scores missing. Fetching must still
     * happen -- the gate is an OR, and keying it on pairings alone would just
     * move the same bug to the other table.
     */
    @Test
    void reRunningFetchesWeeksWhosePairingsAreCachedButScoresAreNot() {
        Map<String, Object> league = leagueObject("L3c", 2025, Map.of("last_scored_leg", 2), Map.of());
        when(sleeper.leagueChain("L3c")).thenReturn(List.of(league));
        when(sleeper.leagueUsers("L3c")).thenReturn(List.of());
        when(sleeper.rosters("L3c")).thenReturn(List.of());
        when(weekPoints.storedWeeks(55L)).thenReturn(Set.of());
        when(fixtures.scheduledWeeks(55L, 2025)).thenReturn(Set.of(1, 2));
        when(sleeper.matchups(eq("L3c"), anyInt())).thenReturn(List.of());

        service.ingestChain(Sport.NFL, "L3c", Set.of());

        verify(sleeper, times(1)).matchups("L3c", 1);
        verify(sleeper, times(1)).matchups("L3c", 2);
    }

    @Test
    void weeklyPointsAreStoredPerRosterFromThePointsField() {
        Map<String, Object> league = leagueObject("L4", 2025, Map.of("last_scored_leg", 1), Map.of());
        when(sleeper.leagueChain("L4")).thenReturn(List.of(league));
        when(sleeper.leagueUsers("L4")).thenReturn(List.of());
        when(sleeper.rosters("L4")).thenReturn(List.of());
        when(weekPoints.storedWeeks(55L)).thenReturn(Set.of());
        when(sleeper.matchups("L4", 1)).thenReturn(List.of(
                matchup(1, 101.5), matchup(2, 88.25)));

        service.ingestChain(Sport.NFL, "L4", Set.of());

        ArgumentCaptor<RosterWeekPointsRepository.Row> captor = ArgumentCaptor.forClass(RosterWeekPointsRepository.Row.class);
        verify(weekPoints, times(2)).upsert(captor.capture());
        List<RosterWeekPointsRepository.Row> rows = captor.getAllValues();
        assertEquals(101.5, rows.stream().filter(r -> r.rosterId() == 1).findFirst().orElseThrow().startersPoints());
        assertEquals(88.25, rows.stream().filter(r -> r.rosterId() == 2).findFirst().orElseThrow().startersPoints());
    }

    private static Map<String, Object> matchup(int rosterId, double points) {
        Map<String, Object> m = new HashMap<>();
        m.put("roster_id", rosterId);
        // "points" is the roster's scored total for the week; starters_points is a
        // per-slot array, not a scalar -- see the ingest comment for how this was found.
        m.put("points", points);
        m.put("starters_points", List.of());
        m.put("players_points", Map.of());
        return m;
    }

    /**
     * specs/004-ffwrapped-feature-parity T125/T126.
     *
     * <p>TransactionIngestService was written, tested and then called by nothing
     * but a manual endpoint, so five of six real leagues held zero transactions
     * while the suite stayed green -- no test walked the chain as far as asking
     * whether transactions came with it. This is that test: once per season in
     * the chain, by the league id of that season rather than the one requested.
     */
    @Test
    void theChainWalkIngestsTransactionsForEverySeason() {
        Map<String, Object> older = leagueObject("L9-2024", 2024, Map.of("last_scored_leg", 1), Map.of());
        Map<String, Object> current = leagueObject("L9", 2025, Map.of("last_scored_leg", 1), Map.of());
        when(sleeper.leagueChain("L9")).thenReturn(List.of(current, older));
        when(sleeper.leagueUsers(anyString())).thenReturn(List.of());
        when(sleeper.rosters(anyString())).thenReturn(List.of());
        when(weekPoints.storedWeeks(55L)).thenReturn(Set.of());
        when(sleeper.matchups(anyString(), anyInt())).thenReturn(List.of());
        when(transactions.ingest("L9")).thenReturn(4);
        when(transactions.ingest("L9-2024")).thenReturn(7);

        LeagueHistoryIngestService.Result result = service.ingestChain(Sport.NFL, "L9", Set.of());

        verify(transactions, times(1)).ingest("L9");
        verify(transactions, times(1)).ingest("L9-2024");
        // Counted and reported, not merely called: the endpoint's own response is
        // how anyone running an ingest finds out whether transactions arrived.
        assertEquals(11, result.transactionsIngested());
    }

    /**
     * specs/034 T005 / plan.md F6: a skipped (finished) season gets its winners bracket healed through
     * {@code ingestIfMissing} -- and still makes no {@code matchups}, standings or roster call, so it
     * cannot move a score.
     */
    @Test
    void aSkippedSeasonOnlyGetsABracketCheck() {
        Map<String, Object> league = leagueObject("L34a", 2025, Map.of("last_scored_leg", 17), Map.of());
        when(sleeper.leagueChain("L34a")).thenReturn(List.of(league));

        service.ingestChain(Sport.NFL, "L34a", Set.of("L34a"));

        verify(bracketIngest).ingestIfMissing(55L, "L34a");
        verify(bracketIngest, never()).ingestSeason(anyLong(), any(), anyBoolean());
        verify(sleeper, never()).matchups(any(), anyInt());
        verify(sleeper, never()).rosters(any());
        verify(rosterSeasons, never()).upsertAll(any());
    }

    /** F2: a walked season's bracket is ingested after the weekly points, without force. */
    @Test
    void aWalkedSeasonIngestsItsBracketAfterThePoints() {
        Map<String, Object> league = leagueObject("L34b", 2025, Map.of("last_scored_leg", 1), Map.of());
        when(sleeper.leagueChain("L34b")).thenReturn(List.of(league));
        when(sleeper.leagueUsers("L34b")).thenReturn(List.of());
        when(sleeper.rosters("L34b")).thenReturn(List.of());
        when(weekPoints.storedWeeks(55L)).thenReturn(Set.of());
        when(sleeper.matchups(eq("L34b"), anyInt())).thenReturn(List.of());

        service.ingestChain(Sport.NFL, "L34b", Set.of());

        var order = inOrder(sleeper, bracketIngest);
        order.verify(sleeper).matchups("L34b", 1);
        order.verify(bracketIngest).ingestSeason(55L, "L34b", false);
    }

    /** F6: a bracket failure fails the chain, so the refresh never marks the season loaded_complete. */
    @Test
    void aBracketFailurePropagates() {
        Map<String, Object> league = leagueObject("L34c", 2025, Map.of("last_scored_leg", 0), Map.of());
        when(sleeper.leagueChain("L34c")).thenReturn(List.of(league));
        when(sleeper.leagueUsers("L34c")).thenReturn(List.of());
        when(sleeper.rosters("L34c")).thenReturn(List.of());
        doThrow(new IllegalStateException("sleeper down")).when(bracketIngest).ingestSeason(55L, "L34c", false);

        assertThrows(IllegalStateException.class, () -> service.ingestChain(Sport.NFL, "L34c", Set.of()));
    }

    // ---- one-off forced refetch of ONE week of the head season (2026-12-15) ----

    private void settledChain(String head, String older) {
        Map<String, Object> h = leagueObject(head, 2026, Map.of("last_scored_leg", 4), Map.of());
        Map<String, Object> o = leagueObject(older, 2025, Map.of("last_scored_leg", 4), Map.of());
        when(sleeper.leagueChain(head)).thenReturn(List.of(h, o));
        lenient().when(sleeper.leagueUsers(anyString())).thenReturn(List.of());
        lenient().when(sleeper.rosters(anyString())).thenReturn(List.of());
        lenient().when(weekPoints.storedWeeks(55L)).thenReturn(Set.of(1, 2, 3, 4));
        lenient().when(fixtures.scheduledWeeks(55L, 2026)).thenReturn(Set.of(1, 2, 3, 4));
        lenient().when(fixtures.scheduledWeeks(55L, 2025)).thenReturn(Set.of(1, 2, 3, 4));
        lenient().when(weekPoints.weeksWithStarters(55L)).thenReturn(Set.of(1, 2, 3, 4));
        lenient().when(weekFetches.finalWeeks(55L, LeagueWeekFetchRepository.POINTS)).thenReturn(Set.of(1, 2, 3, 4));
        lenient().when(sleeper.matchups(anyString(), anyInt())).thenReturn(List.of());
    }

    @Test
    void noRefetchWeekSkipsSettledFinalWeeksAsBefore() {
        settledChain("H1", "O1");
        // week 4 == last_scored_leg is never allowed to stop refetching, so only it is fetched
        LeagueHistoryIngestService.Result r = service.ingestChain(Sport.NBA, "H1", Set.of(), null);

        verify(sleeper, never()).matchups("H1", 3);
        // older season: weeks 1-3 untouched (week 4 is its last scored leg, always refetched as before)
        for (int w = 1; w <= 3; w++) verify(sleeper, never()).matchups("O1", w);
        assertNull(r.refetched());
    }

    @Test
    void refetchWeekForcesOnlyThatWeekOfTheHeadSeasonAndReportsBeforeAndAfter() {
        settledChain("H2", "O2");
        when(weekPoints.feedForWeek(55L, 3)).thenReturn(new java.util.TreeMap<>(Map.of(
                1, new java.math.BigDecimal("230.50"), 2, new java.math.BigDecimal("100.00"))));
        Map<String, Object> m1 = new HashMap<>();
        m1.put("roster_id", 1); m1.put("points", 245.5); m1.put("matchup_id", 1);
        Map<String, Object> m2 = new HashMap<>();
        m2.put("roster_id", 2); m2.put("points", 100.0); m2.put("matchup_id", 1);
        Map<String, Object> m3 = new HashMap<>();
        m3.put("roster_id", 3); m3.put("points", 50.0); m3.put("matchup_id", 2);
        when(sleeper.matchups("H2", 3)).thenReturn(List.of(m1, m2, m3));

        LeagueHistoryIngestService.Result r = service.ingestChain(Sport.NBA, "H2", Set.of(), 3);

        verify(sleeper, times(1)).matchups("H2", 3);
        verify(sleeper, never()).matchups("H2", 1);
        verify(sleeper, never()).matchups("H2", 2);
        // older season: weeks 1-3 untouched (week 4 is its last scored leg, always refetched as before)
        for (int w = 1; w <= 3; w++) verify(sleeper, never()).matchups("O2", w);
        assertEquals(3, r.refetched().week());
        assertEquals(List.of(
                new LeagueHistoryIngestService.RosterDelta(1, 230.5, 245.5),
                new LeagueHistoryIngestService.RosterDelta(2, 100.0, 100.0),
                new LeagueHistoryIngestService.RosterDelta(3, null, 50.0)), r.refetched().rosters());
    }

    @Test
    void refetchWeekOutsideOneToLastScoredLegIsRejectedBeforeAnyFetch() {
        settledChain("H3", "O3");

        assertThrows(IllegalArgumentException.class, () -> service.ingestChain(Sport.NBA, "H3", Set.of(), 0));
        assertThrows(IllegalArgumentException.class, () -> service.ingestChain(Sport.NBA, "H3", Set.of(), 5));

        verify(sleeper, never()).matchups(anyString(), anyInt());
        verifyNoInteractions(leagues, weekPoints);
    }
}
