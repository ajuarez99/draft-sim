package com.ballknowers.draftsim.engine;

import com.ballknowers.draftsim.engine.OwnershipTimeline.*;
import com.ballknowers.draftsim.engine.TradeBalance.Direction;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Spec 080 FLEECED: the SIGN of a trade balance (the team that gave away the bigger scorer is
 * negative), the exact sum of its rows, and every reason a trade is left out.
 */
class TradeBalanceTest {

    private static final Instant AT = Instant.parse("2025-10-01T00:00:00Z");

    private static Map<String, Integer> ids(Object... kv) {
        Map<String, Integer> m = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put((String) kv[i], (Integer) kv[i + 1]);
        return m;
    }

    private static WeekRow row(int week, int roster, String points, String starters) {
        Map<String, Double> pts = new LinkedHashMap<>();
        for (String kv : points.split(",")) {
            String[] p = kv.split("=");
            pts.put(p[0], Double.parseDouble(p[1]));
        }
        Set<String> st = new LinkedHashSet<>();
        if (!starters.isEmpty()) st.addAll(Arrays.asList(starters.split(",")));
        return new WeekRow(week, roster, pts, st);
    }

    /** Roster 1 gets A from roster 2, roster 2 gets B from roster 1, in week 2; weeks 2-4 counted. */
    private static List<Evaluated> swap(String aPts, String bPts, List<PickRef> picks, List<FaabRef> faab) {
        List<WeekRow> w = new ArrayList<>();
        w.add(row(1, 2, "A=" + aPts, "A"));
        w.add(row(1, 1, "B=" + bPts, "B"));
        for (int wk = 2; wk <= 4; wk++) {
            w.add(row(wk, 1, "A=" + aPts, "A"));
            w.add(row(wk, 2, "B=" + bPts, "B"));
        }
        Map<String, Integer> adds = ids("A", 1, "B", 2), drops = ids("A", 2, "B", 1);
        Move m = new Move("t1", "TRADE", 2, AT, adds, drops);
        Trade t = new Trade("t1", 2, AT, adds, drops, picks, faab, true);
        Set<Integer> finals = new TreeSet<>(List.of(1, 2, 3, 4));
        return OwnershipTimeline.evaluate(new Inputs(2025, w, List.of(m), List.of(t), List.of(), true, Map.of(),
                Map.of(), finals, true));
    }

    private static PlayerAsset pa(String key, double started, Status status, int windowFirst, int counted) {
        List<Integer> weeks = new ArrayList<>();
        for (int i = 0; i < counted; i++) weeks.add(windowFirst + i);
        return new PlayerAsset(key, status, counted == 0 ? null : windowFirst, counted == 0 ? null : windowFirst + counted - 1,
                started, 0.0, weeks, List.of(), windowFirst, windowFirst + 2);
    }

    private static Side side(int roster, Asset... assets) {
        return new Side(roster, List.of(assets), 0, 0, 0);
    }

    private static Evaluated ev(String tx, int leg, boolean loaded, State st, int weeksCounted, Side... sides) {
        return ev(tx, leg, loaded, st, weeksCounted, Set.of(), sides);
    }

    private static Evaluated ev(String tx, int leg, boolean loaded, State st, int weeksCounted, Set<Integer> givers,
                                Side... sides) {
        return new Evaluated(tx, leg, AT, loaded, new Verdict(st, null, null, weeksCounted, true), List.of(sides),
                givers);
    }

    private static TradeBalance.Balance bal(TradeBalance.Result r, int roster) {
        return r.byRoster().get(roster);
    }

    private static String why(TradeBalance.Result r, int roster) {
        assertEquals(1, bal(r, roster).notCounted().size());
        assertEquals(0, bal(r, roster).tradesCounted());
        return bal(r, roster).notCounted().getFirst().why();
    }

    // ------------------------------------------------------------------ sign and sum

    @Test
    void theTeamThatGaveAwayTheBiggerScorerIsNegative() {
        // Roster 1 gets A (20 x 3 = 60), roster 2 gets B (5 x 3 = 15): roster 2 gave away the bigger scorer.
        TradeBalance.Result r = TradeBalance.compute(swap("20.0", "5.0", List.of(), List.of()), 17);
        assertEquals(45.0, bal(r, 1).value(), 1e-9);
        assertEquals(-45.0, bal(r, 2).value(), 1e-9, "the loser of the swap is behind on the trade");
        assertEquals(1, bal(r, 1).tradesCounted());
        assertEquals(1, bal(r, 2).tradesCounted());
        // roster 2 sent A (-60) and received B (+15)
        assertTrue(r.contributions().stream().anyMatch(c -> c.rosterId() == 2 && c.playerId().equals("A")
                && c.direction() == Direction.SENT && c.counterpartyRosterId() == 1 && c.value() == -60.0));
        assertTrue(r.contributions().stream().anyMatch(c -> c.rosterId() == 2 && c.playerId().equals("B")
                && c.direction() == Direction.RECEIVED && c.value() == 15.0));
    }

    @Test
    void contributionsSumToTheValueExactlyAndRoundOnce() {
        // 3 weeks of 7.115 = 21.345 raw: rounded once, HALF_UP, to 21.35 (not round-then-sum drift).
        TradeBalance.Result r = TradeBalance.compute(swap("7.115", "3.333", List.of(), List.of()), 17);
        for (int roster : List.of(1, 2)) {
            BigDecimal sum = BigDecimal.ZERO;
            for (TradeBalance.Contribution c : r.contributions()) {
                if (c.rosterId() == roster) sum = sum.add(BigDecimal.valueOf(c.value()));
            }
            assertEquals(sum.doubleValue(), bal(r, roster).value(), 0.0, "exact, not within a tolerance");
        }
        assertEquals(0.0, bal(r, 1).value() + bal(r, 2).value(), 0.011, "a two-sided trade is zero-sum");
    }

    @Test
    void theBalanceIsTheVerdictMarginWhenTheTradeIsDecided() {
        for (String[] pts : new String[][] {{"20.0", "5.0"}, {"10.04", "10.0"}, {"4.5", "12.25"}}) {
            Evaluated e = swap(pts[0], pts[1], List.of(), List.of()).getFirst();
            TradeBalance.Result r = TradeBalance.compute(List.of(e), 17);
            assertTrue(e.verdict().state() == State.WINNER || e.verdict().state() == State.EVEN);
            for (Side s : e.sides()) {
                Side other = e.sides().stream().filter(x -> x != s).findFirst().orElseThrow();
                double own = s.assets().stream().mapToDouble(a -> ((PlayerAsset) a).startedPoints()).sum();
                double theirs = other.assets().stream().mapToDouble(a -> ((PlayerAsset) a).startedPoints()).sum();
                double expected = OwnershipTimeline.round1(own - theirs);
                // Compare the rounded identity against the 2 dp balance at 1 dp.
                assertEquals(expected, OwnershipTimeline.round1(bal(r, s.rosterId()).value()), 0.11,
                        "balance equals own minus other");
            }
            Integer winner = e.verdict().winnerRosterId();
            if (winner != null) assertTrue(bal(r, winner).value() > 0, "the verdict winner is ahead");
        }
    }

    @Test
    void aZeroPointAssetProducesNoRow() {
        TradeBalance.Result r = TradeBalance.compute(swap("0.0", "5.0", List.of(), List.of()), 17);
        assertTrue(r.contributions().stream().noneMatch(c -> c.playerId().equals("A")));
        assertEquals(-15.0, bal(r, 1).value(), 1e-9);
        assertEquals(15.0, bal(r, 2).value(), 1e-9);
    }

    // ------------------------------------------------------------------ not comparable but counted (F3)

    @Test
    void aFaabForPlayerTradeChargesTheSellerAndCreditsTheBuyer() {
        // Roster 1 pays 30 FAAB to roster 2 for A. Roster 2 gets only FAAB (no player-like asset).
        Map<String, Integer> adds = ids("A", 1), drops = ids("A", 2);
        Trade t = new Trade("t4", 2, AT, adds, drops, List.of(), List.of(new FaabRef(1, 2, 30)), true);
        List<WeekRow> w = List.of(row(1, 2, "A=1.0", "A"), row(2, 1, "A=9.0", "A"), row(3, 1, "A=9.0", "A"));
        Evaluated e = OwnershipTimeline.evaluate(new Inputs(2025, w,
                List.of(new Move("t4", "TRADE", 2, AT, adds, drops)), List.of(t), List.of(), true, Map.of(),
                Map.of(), new TreeSet<>(List.of(1, 2, 3)), true)).getFirst();
        assertEquals(State.NOT_COMPARABLE, e.verdict().state());
        TradeBalance.Result r = TradeBalance.compute(List.of(e), 17);
        assertEquals(18.0, bal(r, 1).value(), 1e-9, "the buyer is credited A's started points");
        assertEquals(-18.0, bal(r, 2).value(), 1e-9, "the seller is charged: FAAB counts as 0");
        assertEquals(1, bal(r, 2).tradesCounted());
    }

    @Test
    void aFaabForPlayerTradeWherePlayerLeftBeforePlayingIsCountedAtZero() {
        PlayerAsset left = pa("A", 0.0, Status.LEFT_BEFORE_PLAYING, 3, 0);
        Evaluated e = ev("t", 3, true, State.NOT_COMPARABLE, 0, side(1, left), side(2, new FaabAsset(10, 1)));
        TradeBalance.Result r = TradeBalance.compute(List.of(e), 17);
        assertEquals(1, bal(r, 1).tradesCounted());
        assertEquals(1, bal(r, 2).tradesCounted());
        assertEquals(0.0, bal(r, 1).value(), 1e-9);
        assertEquals(0.0, bal(r, 2).value(), 1e-9);
        assertTrue(bal(r, 1).notCounted().isEmpty());
        // A player who has not yet had a final week stays uncounted.
        Evaluated pending = ev("u", 3, true, State.NOT_COMPARABLE, 0,
                side(1, pa("B", 0.0, Status.NO_WEEK_YET, 3, 0)), side(2, new FaabAsset(10, 1)));
        assertEquals("no final week since the trade", why(TradeBalance.compute(List.of(pending), 17), 1));
    }

    @Test
    void aTradeWithNoPlayerOnEitherSideIsNotCounted() {
        Evaluated e = ev("t", 3, true, State.NOT_COMPARABLE, 0,
                side(1, new FaabAsset(10, 2)),
                side(2, new PickAsset(2027, 1, 1, Status.NOT_DRAFTED_YET, null, null)));
        assertEquals("no players changed teams", why(TradeBalance.compute(List.of(e), 17), 1));
    }

    @Test
    void aResolvedPickCountsAsAPlayer() {
        PlayerAsset drafted = pa("P", 40.0, Status.COUNTED, 3, 2);
        Evaluated e = ev("t", 3, true, State.NOT_COMPARABLE, 2,
                side(1, new PickAsset(2025, 1, 2, Status.COUNTED, 5, drafted)),
                side(2, new FaabAsset(10, 1)));
        TradeBalance.Result r = TradeBalance.compute(List.of(e), 17);
        assertEquals(40.0, bal(r, 1).value(), 1e-9);
        assertEquals(-40.0, bal(r, 2).value(), 1e-9);
    }

    // ------------------------------------------------------------------ every not-counted reason

    @Test
    void everyNotCountedReasonIsNamedInPlainWords() {
        PlayerAsset none = pa("A", 0.0, Status.NO_WEEK_YET, 3, 0);
        PlayerAsset scored = pa("B", 10.0, Status.COUNTED, 3, 2);
        Side s1 = side(1, none), s2 = side(2, scored);

        assertEquals("trade details haven't loaded",
                why(TradeBalance.compute(List.of(ev("t", 3, false, State.WINNER, 2, s1, s2)), 17), 1));
        assertEquals("three-team trades aren't counted",
                why(TradeBalance.compute(List.of(ev("t", 3, true, State.WINNER, 2, s1, s2, side(3, scored))), 17), 3));
        assertEquals("no final week since the trade",
                why(TradeBalance.compute(List.of(ev("t", 3, true, State.NO_WEEK_YET, 0, s1, s2)), 17), 1));
        assertEquals("trade was undone",
                why(TradeBalance.compute(List.of(ev("t", 3, true, State.UNDONE, 0, s1, s2)), 17), 1));
        assertEquals("rosters were traded back",
                why(TradeBalance.compute(List.of(ev("t", 3, true, State.RESTORED, 0, s1, s2)), 17), 1));
        assertEquals("no scored week since the trade",
                why(TradeBalance.compute(List.of(ev("t", 3, true, State.NONE_COUNTED, 0, s1, s2)), 17), 1));
    }

    @Test
    void aTradeAfterTheRegularSeasonIsNotCountedByLegOrByWindow() {
        PlayerAsset scored = pa("B", 10.0, Status.COUNTED, 3, 2);
        Side s1 = side(1, scored), s2 = side(2, pa("A", 4.0, Status.COUNTED, 3, 2));
        assertEquals("after the regular season ended",
                why(TradeBalance.compute(List.of(ev("t", 18, true, State.WINNER, 2, s1, s2)), 17), 1));
        // Proposed in time, but his window opens after the regular season and nothing counted.
        PlayerAsset late1 = pa("A", 0.0, Status.NO_WEEK_YET, 18, 0), late2 = pa("B", 0.0, Status.NO_WEEK_YET, 18, 0);
        assertEquals("after the regular season ended",
                why(TradeBalance.compute(List.of(ev("t", 17, true, State.NO_WEEK_YET, 0, side(1, late1), side(2, late2))), 17), 1));
        // With an unknown end nothing is excluded for timing.
        assertNull(TradeBalance.notCountedReason(ev("t", 18, true, State.WINNER, 2, s1, s2), null));
    }

    /** CR-07: a player-for-nothing trade has one receiving side; the giver is listed too, not read as "no trades". */
    @Test
    void aOneSidedTradeIsListedForTheGiverAsWellAsTheReceiver() {
        // Roster 2 sends a player to roster 1 and receives nothing: only roster 1 has a side.
        Evaluated e = ev("t", 3, true, State.NOT_COMPARABLE, 2, Set.of(2),
                side(1, new PickAsset(2027, 1, 1, Status.NOT_DRAFTED_YET, null, null)));
        TradeBalance.Result r = TradeBalance.compute(List.of(e), 17);
        assertEquals("no players changed teams", why(r, 1));
        assertEquals("no players changed teams", why(r, 2), "the giver is named, not left out");

        Evaluated oneSided = ev("u", 3, true, State.NOT_COMPARABLE, 2, Set.of(2),
                side(1, pa("A", 9.0, Status.COUNTED, 3, 2)));
        TradeBalance.Result r2 = TradeBalance.compute(List.of(oneSided), 17);
        assertEquals("only one side received anything", why(r2, 1));
        assertEquals("only one side received anything", why(r2, 2));
    }

    @Test
    void theCountedWeeksCoverEveryWeekBehindACountedTradeOnly() {
        TradeBalance.Result r = TradeBalance.compute(swap("20.0", "5.0", List.of(), List.of()), 17);
        assertEquals(Set.of(2, 3, 4), r.countedWeeks());
        Evaluated bad = ev("bad", 3, false, State.WINNER, 2, side(1, pa("A", 9.0, Status.COUNTED, 9, 2)),
                side(2, pa("B", 1.0, Status.COUNTED, 9, 2)));
        assertTrue(TradeBalance.compute(List.of(bad), 17).countedWeeks().isEmpty(), "a not-counted trade adds no weeks");
    }

    @Test
    void aNotCountedTradeIsListedForBothRostersAndTheCountedOnesStillScore() {
        Evaluated bad = ev("bad", 3, false, State.WINNER, 2, side(1, pa("A", 9.0, Status.COUNTED, 3, 2)),
                side(2, pa("B", 1.0, Status.COUNTED, 3, 2)));
        List<Evaluated> all = new ArrayList<>(swap("20.0", "5.0", List.of(), List.of()));
        all.add(bad);
        TradeBalance.Result r = TradeBalance.compute(all, 17);
        assertEquals(45.0, bal(r, 1).value(), 1e-9);
        assertEquals(1, bal(r, 1).tradesCounted());
        assertEquals(List.of(new TradeBalance.NotCounted("bad", 3, "trade details haven't loaded")), bal(r, 1).notCounted());
        assertEquals(1, bal(r, 2).notCounted().size());
    }
}
