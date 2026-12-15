package com.ballknowers.draftsim.engine;

import com.ballknowers.draftsim.engine.WaiverPickupAttribution.PlayerContribution;
import com.ballknowers.draftsim.engine.WaiverPickupAttribution.RosterTotal;
import com.ballknowers.draftsim.engine.WaiverPickupAttribution.StarterWeek;
import com.ballknowers.draftsim.store.LeagueTransactionRepository.Row;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/**
 * WAIVER_WIRE_WARRIOR rule tests (specs/008-season-superlatives T037), pure
 * and in-memory -- no Postgres. Each test is one case from research R8 and
 * the task list: only a starter whose most recent arrival on his roster was
 * a completed WAIVER or FREE_AGENT add counts.
 */
class WaiverPickupAttributionTest {

    private static final long LEAGUE = 1L;
    private static final int SEASON = 2026;

    private static Row tx(int week, String txId, String type, String status, Integer rosterId,
                          String addsJson, Instant createdAt) {
        return new Row(LEAGUE, SEASON, week, txId, type, status, rosterId, null, addsJson, "{}", null, createdAt, null, null);
    }

    private static StarterWeek starters(int week, int rosterId, Map<String, Double> playersPoints,
                                        String... starterIds) {
        return new StarterWeek(week, rosterId, Set.of(starterIds), playersPoints);
    }

    // ---------------------------------------------------------------- cases

    @Test
    void draftedPlayerStartedIsNotCounted() {
        // No add transaction at all for player "100" on roster 1 -- he was drafted.
        List<Row> txs = List.of();
        List<StarterWeek> weeks = List.of(starters(1, 1, Map.of("100", 20.0), "100"));

        Map<Integer, RosterTotal> result = WaiverPickupAttribution.attribute(txs, weeks, null);

        assertTrue(result.isEmpty(), "no counted pickup, so no roster total at all");
    }

    @Test
    void waiverAddThenStartedIsCounted() {
        List<Row> txs = List.of(
                tx(1, "t1", "WAIVER", "complete", 1, "{\"100\":1}", Instant.parse("2026-09-01T00:00:00Z")));
        List<StarterWeek> weeks = List.of(starters(2, 1, Map.of("100", 15.0), "100"));

        Map<Integer, RosterTotal> result = WaiverPickupAttribution.attribute(txs, weeks, null);

        RosterTotal total = result.get(1);
        assertNotNull(total);
        assertEquals(15.0, total.totalPoints(), 1e-9);
        assertEquals(1, total.contributions().size());
        PlayerContribution pc = total.contributions().get(0);
        assertEquals("100", pc.playerId());
        assertEquals(1, pc.addedWeek());
        assertEquals("WAIVER", pc.addType());
        assertEquals(List.of(2), pc.startedWeeks());
    }

    @Test
    void freeAgentAddThenStartedIsCounted() {
        List<Row> txs = List.of(
                tx(1, "t1", "FREE_AGENT", "complete", 1, "{\"100\":1}", Instant.parse("2026-09-01T00:00:00Z")));
        List<StarterWeek> weeks = List.of(starters(1, 1, Map.of("100", 12.5), "100"));

        Map<Integer, RosterTotal> result = WaiverPickupAttribution.attribute(txs, weeks, null);

        assertEquals(12.5, result.get(1).totalPoints(), 1e-9);
        assertEquals("FREE_AGENT", result.get(1).contributions().get(0).addType());
    }

    @Test
    void waiverAddLaterTradedAndStartedElsewhereIsNotCountedForEitherTeam() {
        List<Row> txs = List.of(
                tx(1, "t1", "WAIVER", "complete", 1, "{\"100\":1}", Instant.parse("2026-09-01T00:00:00Z")),
                tx(3, "t2", "TRADE", "complete", null, "{\"100\":2}", Instant.parse("2026-09-15T00:00:00Z")));
        // Player started by roster 2 (the new team) in week 4, after the trade.
        List<StarterWeek> weeks = List.of(starters(4, 2, Map.of("100", 18.0), "100"));

        Map<Integer, RosterTotal> result = WaiverPickupAttribution.attribute(txs, weeks, null);

        assertTrue(result.isEmpty(), "the most recent arrival on roster 2 is a TRADE, which never counts");
    }

    @Test
    void dropAndReAddBySameTeamCountsOncePerStartedWeekNeverTwice() {
        List<Row> txs = List.of(
                tx(1, "t1", "WAIVER", "complete", 1, "{\"100\":1}", Instant.parse("2026-09-01T00:00:00Z")),
                tx(2, "t2", "FREE_AGENT", "complete", null, "{}", Instant.parse("2026-09-08T00:00:00Z")), // the drop, no adds
                tx(3, "t3", "WAIVER", "complete", 1, "{\"100\":1}", Instant.parse("2026-09-15T00:00:00Z")));
        // Started once during the first stint (week 1) and once during the second (week 3).
        List<StarterWeek> weeks = List.of(
                starters(1, 1, Map.of("100", 10.0), "100"),
                starters(3, 1, Map.of("100", 20.0), "100"));

        Map<Integer, RosterTotal> result = WaiverPickupAttribution.attribute(txs, weeks, null);

        RosterTotal total = result.get(1);
        assertEquals(30.0, total.totalPoints(), 1e-9, "both stints' started weeks count, summed once each");
        assertEquals(1, total.contributions().size(), "one merged contribution row for this player/roster");
        assertEquals(List.of(1, 3), total.contributions().get(0).startedWeeks());
        assertEquals(1, total.contributions().get(0).addedWeek(), "the earliest counted stint's add week");
    }

    @Test
    void commissionerMoveIsNotCounted() {
        List<Row> txs = List.of(
                tx(1, "t1", "COMMISSIONER", "complete", 1, "{\"100\":1}", Instant.parse("2026-09-01T00:00:00Z")));
        List<StarterWeek> weeks = List.of(starters(1, 1, Map.of("100", 9.0), "100"));

        Map<Integer, RosterTotal> result = WaiverPickupAttribution.attribute(txs, weeks, null);

        assertTrue(result.isEmpty());
    }

    @Test
    void failedWaiverBidIsNotCounted() {
        List<Row> txs = List.of(
                tx(1, "t1", "WAIVER", "failed", 1, "{\"100\":1}", Instant.parse("2026-09-01T00:00:00Z")));
        List<StarterWeek> weeks = List.of(starters(1, 1, Map.of("100", 9.0), "100"));

        Map<Integer, RosterTotal> result = WaiverPickupAttribution.attribute(txs, weeks, null);

        assertTrue(result.isEmpty(), "status != complete never counts (research R8)");
    }

    @Test
    void addRecordedInWeekWAndStartedInWeekWIsCounted() {
        List<Row> txs = List.of(
                tx(3, "t1", "WAIVER", "complete", 1, "{\"100\":1}", Instant.parse("2026-09-20T00:00:00Z")));
        List<StarterWeek> weeks = List.of(starters(3, 1, Map.of("100", 22.0), "100"));

        Map<Integer, RosterTotal> result = WaiverPickupAttribution.attribute(txs, weeks, null);

        assertEquals(22.0, result.get(1).totalPoints(), 1e-9, "week <= w includes week == w");
    }

    // ------------------------------------------------------------- ordering

    @Test
    void theRosterWithMorePickupPointsHasTheHigherTotal() {
        List<Row> txs = List.of(
                tx(1, "t1", "WAIVER", "complete", 1, "{\"100\":1}", Instant.parse("2026-09-01T00:00:00Z")),
                tx(1, "t2", "WAIVER", "complete", 2, "{\"200\":2}", Instant.parse("2026-09-01T00:00:00Z")));
        List<StarterWeek> weeks = List.of(
                starters(2, 1, Map.of("100", 10.0), "100"),
                starters(2, 2, Map.of("200", 40.0), "200"));

        Map<Integer, RosterTotal> result = WaiverPickupAttribution.attribute(txs, weeks, null);

        assertTrue(result.get(2).totalPoints() > result.get(1).totalPoints());
    }

    // ------------------------------------------------------ completedAdds (T072, US7)

    private static Row txFaab(int week, String txId, String type, String status, Integer rosterId,
                              String addsJson, Instant createdAt, Integer faabBid) {
        return new Row(LEAGUE, SEASON, week, txId, type, status, rosterId, null, addsJson, "{}", faabBid, createdAt, null, null);
    }

    @Test
    void completedAdds_failedRowYieldsNothing() {
        List<Row> rows = List.of(
                txFaab(1, "t1", "WAIVER", "failed", 1, "{\"100\":1}", Instant.parse("2026-09-01T00:00:00Z"), 5));

        List<WaiverPickupAttribution.CompletedAdd> out = WaiverPickupAttribution.completedAdds(rows);

        assertTrue(out.isEmpty());
    }

    @Test
    void completedAdds_dropOnlyRowYieldsNothing() {
        List<Row> rows = List.of(
                txFaab(1, "t1", "FREE_AGENT", "complete", 1, "{}", Instant.parse("2026-09-01T00:00:00Z"), null));

        List<WaiverPickupAttribution.CompletedAdd> out = WaiverPickupAttribution.completedAdds(rows);

        assertTrue(out.isEmpty());
    }

    @Test
    void completedAdds_tradeAndCommissionerRowsEachYieldAnAdd() {
        List<Row> rows = List.of(
                txFaab(2, "t1", "TRADE", "complete", null, "{\"100\":2}", Instant.parse("2026-09-08T00:00:00Z"), null),
                txFaab(3, "t2", "COMMISSIONER", "complete", null, "{\"100\":3}", Instant.parse("2026-09-15T00:00:00Z"), null));

        List<WaiverPickupAttribution.CompletedAdd> out = WaiverPickupAttribution.completedAdds(rows);

        assertEquals(2, out.size());
        assertEquals("TRADE", out.get(0).type());
        assertEquals("COMMISSIONER", out.get(1).type());
    }

    @Test
    void completedAdds_rosterComesFromTheAddsMapValueNotRowRosterId() {
        List<Row> rows = List.of(
                txFaab(4, "t1", "WAIVER", "complete", null, "{\"p1\":4}", Instant.parse("2026-09-22T00:00:00Z"), null));

        List<WaiverPickupAttribution.CompletedAdd> out = WaiverPickupAttribution.completedAdds(rows);

        assertEquals(1, out.size());
        assertEquals(4, out.get(0).rosterId());
        assertEquals("p1", out.get(0).playerId());
    }

    @Test
    void completedAdds_faabBidPassesThroughAndNullStaysNullNeverZero() {
        List<Row> rows = List.of(
                txFaab(1, "t1", "WAIVER", "complete", 1, "{\"100\":1}", Instant.parse("2026-09-01T00:00:00Z"), 12),
                txFaab(2, "t2", "FREE_AGENT", "complete", 1, "{\"200\":1}", Instant.parse("2026-09-08T00:00:00Z"), null));

        List<WaiverPickupAttribution.CompletedAdd> out = WaiverPickupAttribution.completedAdds(rows);

        assertEquals(2, out.size());
        assertEquals(12, out.get(0).faabBid());
        assertNull(out.get(1).faabBid());
    }

    // ------------------------------------------- amended 2026-12-14: preseason cutoff + pickup window

    /** NBA 2026's opening day (2026-10-20), midnight US Eastern. */
    private static final Instant OPENS = Instant.parse("2026-10-20T04:00:00Z");

    @Test
    void preseasonAddIsNotCountedButAnOpeningDayAddIs() {
        // Both filed under week 1, as Sleeper does: the week number cannot tell them apart.
        // "100" is the Jalen Smith case (added minutes after the draft); "200" was added on opening day.
        List<Row> txs = List.of(
                tx(1, "t1", "FREE_AGENT", "complete", 1, "{\"100\":1}", Instant.parse("2026-10-10T22:50:34Z")),
                tx(1, "t2", "FREE_AGENT", "complete", 1, "{\"200\":1}", Instant.parse("2026-10-20T15:55:19Z")));
        List<StarterWeek> weeks = List.of(
                starters(1, 1, Map.of("100", 30.0, "200", 10.0), "100", "200"),
                starters(2, 1, Map.of("100", 30.0, "200", 10.0), "100", "200"));

        RosterTotal total = WaiverPickupAttribution.attribute(txs, weeks, OPENS).get(1);

        assertEquals(20.0, total.totalPoints(), 1e-9, "only the opening-day add counts, both weeks");
        assertEquals(List.of("200"), total.contributions().stream().map(PlayerContribution::playerId).toList());
    }

    @Test
    void addOneSecondBeforeOpeningDayIsPreseason() {
        List<Row> txs = List.of(
                tx(1, "t1", "WAIVER", "complete", 1, "{\"100\":1}", OPENS.minusSeconds(1)),
                tx(1, "t2", "WAIVER", "complete", 2, "{\"100\":2}", OPENS));
        // Same player on two rosters only to compare the two timestamps side by side.
        List<StarterWeek> weeks = List.of(
                starters(1, 1, Map.of("100", 8.0), "100"),
                starters(1, 2, Map.of("100", 8.0), "100"));

        Map<Integer, RosterTotal> result = WaiverPickupAttribution.attribute(txs, weeks, OPENS);

        assertNull(result.get(1), "one second before opening day is still preseason");
        assertEquals(8.0, result.get(2).totalPoints(), 1e-9, "an add at the cutoff instant counts");
    }

    @Test
    void noScheduleMeansNoCutoffSoAPreseasonAddStillCounts() {
        List<Row> txs = List.of(
                tx(1, "t1", "FREE_AGENT", "complete", 1, "{\"100\":1}", Instant.parse("2026-10-10T22:50:34Z")));
        List<StarterWeek> weeks = List.of(starters(1, 1, Map.of("100", 30.0), "100"));

        assertEquals(30.0, WaiverPickupAttribution.attribute(txs, weeks, null).get(1).totalPoints(), 1e-9);
    }

    @Test
    void pickupCountsForSixWeeksIncludingTheAddWeekThenExpires() {
        // The Diabate case: picked up in week 1 (after opening day) and started every week since.
        List<Row> txs = List.of(
                tx(1, "t1", "FREE_AGENT", "complete", 1, "{\"100\":1}", Instant.parse("2026-10-26T04:03:28Z")));
        List<StarterWeek> weeks = new java.util.ArrayList<>();
        for (int w = 1; w <= 9; w++) weeks.add(starters(w, 1, Map.of("100", 10.0), "100"));

        PlayerContribution pc = WaiverPickupAttribution.attribute(txs, weeks, OPENS).get(1).contributions().get(0);

        assertEquals(WaiverPickupAttribution.PICKUP_WINDOW_WEEKS, 6);
        assertEquals(List.of(1, 2, 3, 4, 5, 6), pc.startedWeeks(), "weeks 7-9 are past the window");
        assertEquals(60.0, pc.points(), 1e-9);
    }

    @Test
    void windowRunsFromTheAddWeekNotTheSeasonStart() {
        List<Row> txs = List.of(
                tx(5, "t1", "WAIVER", "complete", 1, "{\"100\":1}", Instant.parse("2026-11-20T00:00:00Z")));
        List<StarterWeek> weeks = List.of(
                starters(10, 1, Map.of("100", 7.0), "100"),
                starters(11, 1, Map.of("100", 7.0), "100"));

        PlayerContribution pc = WaiverPickupAttribution.attribute(txs, weeks, OPENS).get(1).contributions().get(0);

        assertEquals(List.of(10), pc.startedWeeks(), "added week 5 counts weeks 5-10");
    }

    @Test
    void dropAndReAddStartsANewWindow() {
        List<Row> txs = List.of(
                tx(1, "t1", "FREE_AGENT", "complete", 1, "{\"100\":1}", Instant.parse("2026-10-26T00:00:00Z")),
                tx(8, "t2", "FREE_AGENT", "complete", 1, "{\"100\":1}", Instant.parse("2026-12-08T00:00:00Z")));
        List<StarterWeek> weeks = List.of(
                starters(7, 1, Map.of("100", 5.0), "100"),   // first pickup expired
                starters(8, 1, Map.of("100", 5.0), "100"));  // second pickup, its own week 1

        PlayerContribution pc = WaiverPickupAttribution.attribute(txs, weeks, OPENS).get(1).contributions().get(0);

        assertEquals(List.of(8), pc.startedWeeks());
    }

    @Test
    void fearsCase_pickupTeamKeepsItsWeeksAndTheTradeTeamGetsNothing() {
        // Added week 2 by roster 1, traded to roster 2 in week 8 (measured on NBA 2026).
        List<Row> txs = List.of(
                tx(2, "t1", "FREE_AGENT", "complete", 1, "{\"100\":1}", Instant.parse("2026-10-29T13:42:05Z")),
                tx(8, "t2", "TRADE", "complete", null, "{\"100\":2}", Instant.parse("2026-12-10T23:44:32Z")));
        List<StarterWeek> weeks = List.of(
                starters(3, 1, Map.of("100", 20.0), "100"),
                starters(7, 1, Map.of("100", 20.0), "100"),
                starters(8, 1, Map.of("100", 20.0), "100"),  // pickup window over; also gone by now
                starters(9, 2, Map.of("100", 20.0), "100"));

        Map<Integer, RosterTotal> result = WaiverPickupAttribution.attribute(txs, weeks, OPENS);

        assertEquals(List.of(3, 7), result.get(1).contributions().get(0).startedWeeks());
        assertNull(result.get(2), "a trade arrival never counts");
    }

    @Test
    void arrivalAsPickup_findsMostRecentCountedArrivalAndRefusesExpiredTradedAndPreseason() {
        Instant opens = Instant.parse("2026-10-21T00:00:00Z");
        var adds = WaiverPickupAttribution.completedAdds(List.of(
                tx(3, "a", "WAIVER", "complete", 1, "{\"100\":1}", Instant.parse("2026-11-01T00:00:00Z")),
                tx(1, "b", "FREE_AGENT", "complete", 1, "{\"200\":1}", Instant.parse("2026-10-20T00:00:00Z")),
                tx(4, "c", "TRADE", "complete", null, "{\"300\":1}", Instant.parse("2026-11-05T00:00:00Z"))));

        assertTrue(WaiverPickupAttribution.arrivalAsPickup(adds, 8, 1, "100", opens).isPresent(), "week 8 is 5 weeks after add");
        assertTrue(WaiverPickupAttribution.arrivalAsPickup(adds, 9, 1, "100", opens).isEmpty(), "six weeks expired");
        assertTrue(WaiverPickupAttribution.arrivalAsPickup(adds, 2, 1, "100", opens).isEmpty(), "not yet added");
        assertTrue(WaiverPickupAttribution.arrivalAsPickup(adds, 2, 1, "200", opens).isEmpty(), "preseason add");
        assertTrue(WaiverPickupAttribution.arrivalAsPickup(adds, 2, 1, "200", null).isPresent(), "no cutoff known");
        assertTrue(WaiverPickupAttribution.arrivalAsPickup(adds, 5, 1, "300", opens).isEmpty(), "trade arrival");
        assertTrue(WaiverPickupAttribution.arrivalAsPickup(adds, 5, 2, "100", opens).isEmpty(), "other roster");
    }
}
