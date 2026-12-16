package com.ballknowers.draftsim.engine;

import com.ballknowers.draftsim.engine.TradeLab.*;
import com.ballknowers.draftsim.engine.WaiverPickupAttribution.CompletedAdd;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.LocalDate;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Trade lab rules (specs/081-trade-lab), pure and exact. Roster 1 is "me", roster 2 the partner, roster 3 a
 * bystander. Week 1 and 2 are the weeks unless a test says otherwise.
 */
class TradeLabTest {

    private static final int ME = 1, THEM = 2, THIRD = 3;
    private static final Map<Integer, String> NAMES = Map.of(ME, "Me", THEM, "Them", THIRD, "Third");

    /** One roster's week: points per player; the first {@code starters} count as started. */
    private static Breakdown b(int week, int roster, Map<String, Double> pts, String... starters) {
        double total = 0;
        for (String s : starters) total += pts.getOrDefault(s, 0.0);
        return new Breakdown(week, roster, total, pts, new HashSet<>(Arrays.asList(starters)));
    }

    private static Map<String, Double> m(Object... kv) {
        Map<String, Double> out = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) out.put((String) kv[i], ((Number) kv[i + 1]).doubleValue());
        return out;
    }

    private static Inputs inputs(List<Integer> weeks, List<Breakdown> bds, List<String> give, List<String> get) {
        return new Inputs(weeks, bds, Set.of(ME, THEM, THIRD), NAMES, ME, THEM, give, get,
                List.of(), null, false, Set.of(), null, Map.of(), false, Map.of(), Set.of(), Map.of(), Map.of(), Map.of(), Map.of());
    }

    /** Roster 3 with filler so every roster has a usable breakdown. */
    private static Breakdown third(int week) {
        return b(week, THIRD, m("z", 5.0), "z");
    }

    private static Inputs with(Inputs i, List<CompletedAdd> adds, Instant opens) {
        return new Inputs(i.weeks(), i.breakdowns(), i.allRosterIds(), i.teamNames(), i.myRosterId(), i.partnerRosterId(),
                i.give(), i.get(), adds, opens, i.lockInLeague(), i.lockWeeks(), i.lockReason(), i.locks(),
                i.gameFlags(), i.gamesPlayed(), i.weeksWithGames(), i.byeWeeks(), i.officialScores(), i.enteredLocks(), i.weekGames());
    }

    // ------------------------------------------------------------ US1

    @Test
    void cellsAreTheHoldersCreditAndTotalsAreTheSumOfNets() {
        List<Breakdown> bds = List.of(
                b(1, ME, m("shai", 50.0, "x", 10.0), "shai", "x"), b(1, THEM, m("embiid", 30.0, "mitch", 20.5), "embiid", "mitch"), third(1),
                b(2, ME, m("shai", 40.0, "x", 9.0), "shai", "x"), b(2, THEM, m("embiid", 25.0, "mitch", 10.0), "embiid", "mitch"), third(2));
        Result r = TradeLab.evaluate(inputs(List.of(1, 2), bds, List.of("shai"), List.of("embiid", "mitch")));

        WeekRow w1 = r.weeks().get(0);
        assertEquals(50.0, w1.give().get(0).points());
        assertEquals(30.0, w1.get().get(0).points());
        assertEquals(20.5, w1.get().get(1).points());
        assertEquals(50.0, w1.giveTotal());
        assertEquals(50.5, w1.getTotal());
        assertEquals(0.5, w1.net());
        WeekRow w2 = r.weeks().get(1);
        assertEquals(40.0, w2.giveTotal());
        assertEquals(35.0, w2.getTotal());
        assertEquals(-5.0, w2.net());
        assertEquals(0.5, w1.running());
        assertEquals(-4.5, w2.running());
        assertEquals(-4.5, r.total());
        assertEquals(r.total(), w1.net() + w2.net(), 1e-9);
        assertEquals(2, r.weeksCounted());
        assertEquals(2, r.throughWeek());
        assertEquals(1, r.spotsLost(), "1-for-2 loses one spot");
        assertTrue(r.weeks().get(0).give().get(0).flags().isEmpty());
    }

    @Test
    void preferenceOrdering_getSideScoringMoreGainsAndTheMirrorMustMakeUp() {
        List<Breakdown> bds = List.of(
                b(1, ME, m("low", 10.0), "low"), b(1, THEM, m("high", 40.0), "high"), third(1));
        Result gain = TradeLab.evaluate(inputs(List.of(1), bds, List.of("low"), List.of("high")));
        assertEquals(30.0, gain.total());
        assertEquals(Direction.GAINED, gain.direction());

        // Mirror: I give the high scorer (he sits on my roster) and get the low one.
        List<Breakdown> mirror = List.of(
                b(1, ME, m("high", 40.0), "high"), b(1, THEM, m("low", 10.0), "low"), third(1));
        Result lose = TradeLab.evaluate(inputs(List.of(1), mirror, List.of("high"), List.of("low")));
        assertEquals(-30.0, lose.total());
        assertEquals(Direction.TO_MAKE_UP, lose.direction());
    }

    @Test
    void evenTradeReadsEvenExactlyEvenWithBinaryResidue() {
        // 0.1 + 0.2 vs 0.3: not equal in raw double arithmetic.
        List<Breakdown> bds = List.of(
                b(1, ME, m("a", 0.1, "b", 0.2), "a", "b"), b(1, THEM, m("c", 0.3, "d", 0.0), "c", "d"), third(1));
        Result r = TradeLab.evaluate(inputs(List.of(1), bds, List.of("a", "b"), List.of("c", "d")));
        assertEquals(0.0, r.total());
        assertEquals(Direction.EVEN, r.direction());
        assertEquals(0.0, r.weeks().get(0).net());
    }

    @Test
    void benchedAndOtherTeamAndFreeAgentCells() {
        List<Breakdown> bds = List.of(
                b(1, ME, m("mine", 12.0), "mine"),
                b(1, THEM, m("bench", 20.0, "s", 8.0), "s"),               // bench not started
                b(1, THIRD, m("elsewhere", 33.0), "elsewhere"));
        Result r = TradeLab.evaluate(inputs(List.of(1), bds, List.of("mine"), List.of("bench", "elsewhere", "nobody")));
        List<Cell> get = r.weeks().get(0).get();
        assertEquals(List.of(Flag.BENCHED), get.get(0).flags());
        assertEquals(20.0, get.get(0).points(), "bench credit is counted, and labelled");
        assertEquals(List.of(Flag.OTHER_TEAM), get.get(1).flags());
        assertEquals(33.0, get.get(1).points());
        assertEquals(THIRD, get.get(1).heldByRosterId());
        assertEquals(List.of(Flag.FREE_AGENT), get.get(2).flags());
        assertEquals(0.0, get.get(2).points());
        assertNull(get.get(2).heldByRosterId());
        assertEquals(20.0, r.getPointsWhileNotStarted());
    }

    @Test
    void alreadyYoursAndAlreadyTheirsCountZeroAndKeepTheRawCredit() {
        List<Breakdown> bds = List.of(
                b(1, ME, m("got", 25.0, "g", 3.0), "got", "g"),           // the "get" player already sits on my roster
                b(1, THEM, m("gave", 14.0, "w", 2.0), "gave", "w"),       // the "give" player already sits on theirs
                third(1));
        Result r = TradeLab.evaluate(inputs(List.of(1), bds, List.of("gave", "g"), List.of("got", "w")));
        WeekRow w = r.weeks().get(0);
        Cell gave = w.give().get(0);
        assertEquals(List.of(Flag.ALREADY_THEIRS), gave.flags());
        assertEquals(0.0, gave.points());
        assertEquals(14.0, gave.heldPoints());
        Cell got = w.get().get(0);
        assertEquals(List.of(Flag.ALREADY_YOURS), got.flags());
        assertEquals(0.0, got.points());
        assertEquals(25.0, got.heldPoints());
    }

    @Test
    void twoListingsOfOnePlayerStarterWinsAndOtherwiseMineThenPartnerThenLowest() {
        // NBA 2025 week-1 shape: listed on two rosters, started by THEM.
        List<Breakdown> started = List.of(
                b(1, ME, m("dup", 9.0, "x", 1.0), "x"), b(1, THEM, m("dup", 30.0), "dup"), third(1));
        Result s = TradeLab.evaluate(inputs(List.of(1), started, List.of("x"), List.of("dup")));
        assertEquals(30.0, s.weeks().get(0).get().get(0).points(), "the starter's roster holds him");

        // Nobody started him: mine first.
        List<Breakdown> noStarter = List.of(
                b(1, ME, m("dup", 9.0, "x", 1.0), "x"), b(1, THEM, m("dup", 30.0, "y", 2.0), "y"), third(1));
        Result n = TradeLab.evaluate(inputs(List.of(1), noStarter, List.of("x"), List.of("dup")));
        Cell c = n.weeks().get(0).get().get(0);
        assertEquals(List.of(Flag.BENCHED, Flag.ALREADY_YOURS), c.flags());
        assertEquals(9.0, c.heldPoints());

        // Neither of us: partner is not involved, lowest roster id among the others.
        List<Breakdown> others = List.of(
                b(1, ME, m("x", 1.0), "x"), b(1, THEM, m("y", 2.0), "y"),
                b(1, THIRD, m("dup", 7.0, "z", 5.0), "z"), b(1, 4, m("dup", 8.0, "q", 1.0), "q"));
        Inputs in = new Inputs(List.of(1), others, Set.of(ME, THEM, THIRD, 4), NAMES, ME, THEM, List.of("x"), List.of("dup"),
                List.of(), null, false, Set.of(), null, Map.of(), false, Map.of(), Set.of(), Map.of(), Map.of(), Map.of(), Map.of());
        Cell lowest = TradeLab.evaluate(in).weeks().get(0).get().get(0);
        assertEquals(7.0, lowest.points());
        assertEquals(THIRD, lowest.heldByRosterId());
    }

    @Test
    void weekIsMissingWhenAnyRosterLacksABreakdownAndIsLeftOutOfTotals() {
        List<Breakdown> bds = List.of(
                b(1, ME, m("a", 10.0), "a"), b(1, THEM, m("b", 20.0), "b"), third(1),
                b(2, ME, m("a", 99.0), "a"), b(2, THEM, m("b", 99.0), "b"),                 // third missing in week 2
                b(3, ME, m("a", 1.0), "a"), b(3, THEM, new LinkedHashMap<>(), "b"), third(3),   // partner {} in week 3
                b(4, ME, m("a", 5.0), "a"), new Breakdown(4, THEM, 0, m("b", 5.0), null), third(4)); // null starters
        Result r = TradeLab.evaluate(inputs(List.of(1, 2, 3, 4), bds, List.of("a"), List.of("b")));
        assertEquals(1, r.weeksCounted());
        assertEquals(List.of(2, 3, 4), r.weeksSkipped());
        WeekRow w2 = r.weeks().get(1);
        assertEquals(Status.MISSING, w2.status());
        assertTrue(w2.missingReason().contains("Third"), w2.missingReason());
        assertTrue(r.weeks().get(2).missingReason().contains("Them"));
        assertNull(w2.giveTotal());
        assertNull(w2.running());
        assertEquals(10.0, r.total());
        assertEquals(1, r.throughWeek(), "through names the last COUNTED week, not the last one looked at (CR-09)");
        assertEquals(20.0, r.getTotalCounted());
    }

    @Test
    void noCountedWeekIsNothingToCompareNotAnEvenTrade() {
        List<Breakdown> bds = List.of(
                b(1, ME, m("a", 10.0), "a"), b(1, THEM, m("b", 20.0), "b"),          // third missing
                b(2, ME, m("a", 10.0), "a"), b(2, THEM, m("b", 20.0), "b"));
        Result r = TradeLab.evaluate(inputs(List.of(1, 2), bds, List.of("a"), List.of("b")));
        assertEquals(0, r.weeksCounted());
        assertEquals(List.of(1, 2), r.weeksSkipped());
        assertNull(r.total(), "no week counted: no total, which is not 0.0 (CR-04)");
        assertNull(r.direction(), "and no EVEN");
        assertEquals(0, r.throughWeek());
    }

    @Test
    void emptyStartersIsAMissingWeekNotAnAllBenchedOne() {
        List<Breakdown> bds = List.of(
                b(1, ME, m("a", 10.0), "a"), new Breakdown(1, THEM, 0, m("b", 20.0), new HashSet<>()), third(1));
        Result r = TradeLab.evaluate(inputs(List.of(1), bds, List.of("a"), List.of("b")));
        assertEquals(List.of(1), r.weeksSkipped());
        assertNull(r.total());
    }

    @Test
    void getTotalCountedIsTheNumberTheNotStartedShareIsAPartOf() {
        List<Breakdown> bds = List.of(
                b(1, ME, m("a", 10.0, "x", 1.0), "a", "x"), b(1, THEM, m("star", 30.0, "bench", 12.0), "star"), third(1));
        Result r = TradeLab.evaluate(inputs(List.of(1), bds, List.of("a"), List.of("star", "bench")));
        assertEquals(42.0, r.getTotalCounted());
        assertEquals(12.0, r.getPointsWhileNotStarted());
        assertTrue(r.getPointsWhileNotStarted() <= r.getTotalCounted());
    }

    @Test
    void aWeekAGetPlayerWasAlreadyMineDoesNotChargeANewRosterSpot() {
        // 1-for-2 where one of the two is already on my roster (a started pickup "s" exists): no new spot that week.
        List<Breakdown> bds = List.of(
                b(3, ME, m("p", 10.0, "s", 3.0, "already", 8.0), "p", "s", "already"),
                b(3, THEM, m("a", 5.0), "a"), third(3));
        List<CompletedAdd> adds = List.of(add(3, ME, "s", "WAIVER", "2026-11-02T00:00:00Z"));
        Result r = TradeLab.evaluate(with(inputs(List.of(3), bds, List.of("p"), List.of("a", "already")), adds, OPENS));
        WeekRow w = r.weeks().get(0);
        assertTrue(w.get().get(1).flags().contains(Flag.ALREADY_YOURS));
        assertTrue(w.pickups().isEmpty(), "no new spot, no pickup charged");
        assertEquals(0, w.missingPickups());
        assertEquals(10.0, w.giveTotal());
    }

    // ------------------------------------------------------------ CR-06 bye weeks

    private static com.ballknowers.draftsim.ingest.SportSchedule.Game game(int week, String home, String away) {
        return new com.ballknowers.draftsim.ingest.SportSchedule.Game("g" + week + home, week, null, "complete", home, away);
    }

    @Test
    void byeUsesTheTeamHeWasOnThatWeekNotHisCurrentTeam() {
        // A KC player through week 5, a DEN player from week 7. DEN is off in weeks 4 and 6; KC plays both.
        Map<String, Set<Integer>> playing = Map.of(
                "KC", Set.of(1, 2, 3, 4, 5, 6, 7), "DEN", Set.of(1, 2, 3, 5, 7));
        NavigableMap<Integer, String> played = new TreeMap<>(Map.of(5, "KC", 7, "DEN"));
        Set<Integer> sched = Set.of(1, 2, 3, 4, 5, 6, 7);
        // Week 6 is ambiguous (he moved in between): no flag. Today's team (DEN) would have said BYE.
        assertEquals(Set.of(), TradeLab.byeWeeksOf(played, null, playing, sched, List.of(6)));
        // Week 4 comes before his first row, which says KC; KC played week 4: no flag. DEN (today's team) was off.
        assertEquals(Set.of(), TradeLab.byeWeeksOf(played, null, playing, sched, List.of(4)));
    }

    @Test
    void byeIsFlaggedWhenHisEstablishedTeamHadNoGameAndNeverWhenHeHasNoRowsAtAll() {
        Map<String, Set<Integer>> playing = Map.of("KC", Set.of(1, 2, 3, 5, 6), "DEN", Set.of(1, 2, 3, 4, 5, 6));
        Set<Integer> sched = Set.of(1, 2, 3, 4, 5, 6);
        NavigableMap<Integer, String> played = new TreeMap<>(Map.of(3, "KC", 5, "KC"));
        assertEquals(Set.of(4), TradeLab.byeWeeksOf(played, null, playing, sched, List.of(1, 2, 3, 4, 5, 6)));
        // A week he played is never a bye; no rows at all means no team, so no flag.
        assertEquals(Set.of(), TradeLab.byeWeeksOf(new TreeMap<>(), null, playing, sched, List.of(4)));
        // A D/ST id is its team in every week.
        assertEquals(Set.of(4), TradeLab.byeWeeksOf(new TreeMap<>(), "KC", playing, sched, List.of(3, 4)));
        // A week outside the stored schedule is not judged.
        assertEquals(Set.of(), TradeLab.byeWeeksOf(played, null, playing, Set.of(1, 2, 3), List.of(4)));
    }

    @Test
    void teamFacingReadsTheOtherSideOfTheGameHeFaced() {
        var wk = List.of(game(6, "KC", "LV"), game(6, "DEN", "MIA"));
        assertEquals("LV", TradeLab.teamFacing(wk, "KC"));
        assertEquals("DEN", TradeLab.teamFacing(wk, "MIA"));
        assertNull(TradeLab.teamFacing(wk, "NE"));
        assertNull(TradeLab.teamFacing(wk, null));
    }

    // ------------------------------------------------------------ US2

    private static final Instant OPENS = Instant.parse("2026-10-21T04:00:00Z");

    private static CompletedAdd add(int week, int roster, String player, String type, String created) {
        return new CompletedAdd(week, Instant.parse(created), type, player, roster, null);
    }

    @Test
    void oneForTwoAddsMyLowestCreditedStartedPickupToTheGiveSide() {
        List<Breakdown> bds = List.of(
                b(3, ME, m("shai", 50.0, "streamA", 18.5, "streamB", 7.0, "core", 30.0), "shai", "streamA", "streamB", "core"),
                b(3, THEM, m("embiid", 20.0, "mitch", 21.0), "embiid", "mitch"), third(3));
        List<CompletedAdd> adds = List.of(
                add(3, ME, "streamA", "WAIVER", "2026-11-02T00:00:00Z"),
                add(3, ME, "streamB", "FREE_AGENT", "2026-11-02T01:00:00Z"));
        Inputs i = with(inputs(List.of(3), bds, List.of("shai"), List.of("embiid", "mitch")), adds, OPENS);
        Result r = TradeLab.evaluate(i);
        assertEquals(1, r.spotsLost());
        WeekRow w = r.weeks().get(0);
        assertEquals(1, w.pickups().size());
        assertEquals("streamB", w.pickups().get(0).playerId(), "lowest-credited pickup is the one he'd cut");
        assertEquals(7.0, w.pickups().get(0).points());
        assertEquals(57.0, w.giveTotal());
        assertEquals(41.0, w.getTotal());
        assertEquals(-16.0, w.net());
        assertEquals(0, w.missingPickups());
        assertEquals(2, w.pickupsMade());
        assertEquals(2, w.pickupsVisible());
        assertTrue(r.caveats().contains(TradeLab.CAVEAT_PICKUPS_UNDERSTATE));
    }

    @Test
    void pickupTiesBreakByPlayerIdAndProposalPlayersAreNeverPickups() {
        List<Breakdown> bds = List.of(
                b(3, ME, m("p", 10.0, "s2", 5.0, "s1", 5.0, "g", 4.0), "p", "s2", "s1", "g"),
                b(3, THEM, m("a", 1.0, "b", 1.0, "c", 1.0), "a", "b", "c"), third(3));
        List<CompletedAdd> adds = List.of(
                add(3, ME, "s2", "WAIVER", "2026-11-02T00:00:00Z"), add(3, ME, "s1", "WAIVER", "2026-11-02T00:00:00Z"),
                add(3, ME, "g", "WAIVER", "2026-11-02T00:00:00Z"));
        // "g" is also being given away, so it is the proposal's, not a pickup.
        Result r = TradeLab.evaluate(with(inputs(List.of(3), bds, List.of("g"), List.of("a", "b", "c")), adds, OPENS));
        assertEquals(2, r.spotsLost());
        List<Pickup> pk = r.weeks().get(0).pickups();
        assertEquals(List.of("s1", "s2"), pk.stream().map(Pickup::playerId).toList());
        assertEquals(14.0, r.weeks().get(0).giveTotal(), "g 4 + s1 5 + s2 5");
    }

    @Test
    void noPickupMeansZeroCostAndMissingPickupsCounted() {
        List<Breakdown> bds = List.of(
                b(3, ME, m("p", 10.0, "drafted", 6.0), "p", "drafted"),
                b(3, THEM, m("a", 1.0, "b", 2.0), "a", "b"), third(3));
        Result r = TradeLab.evaluate(with(inputs(List.of(3), bds, List.of("p"), List.of("a", "b")),
                List.of(add(3, ME, "drafted", "TRADE", "2026-11-02T00:00:00Z")), OPENS));
        WeekRow w = r.weeks().get(0);
        assertTrue(w.pickups().isEmpty());
        assertEquals(1, w.missingPickups());
        assertEquals(10.0, w.giveTotal());
    }

    @Test
    void preseasonAndExpiredAddsAreNotPickups() {
        List<Breakdown> bds = List.of(
                b(9, ME, m("p", 10.0, "pre", 3.0, "old", 4.0), "p", "pre", "old"),
                b(9, THEM, m("a", 1.0, "b", 2.0), "a", "b"), third(9));
        List<CompletedAdd> adds = List.of(
                add(1, ME, "pre", "FREE_AGENT", "2026-10-20T00:00:00Z"),     // before opening day
                add(2, ME, "old", "WAIVER", "2026-11-01T00:00:00Z"));          // week 9 - 2 = 7 >= 6
        Result r = TradeLab.evaluate(with(inputs(List.of(9), bds, List.of("p"), List.of("a", "b")), adds, OPENS));
        assertTrue(r.weeks().get(0).pickups().isEmpty());
        assertEquals(1, r.weeks().get(0).missingPickups());
        assertEquals(0, r.weeks().get(0).pickupsMade(), "preseason add is not a pickup made; week-2 add is another week");
    }

    @Test
    void twoForOneCostsNoPickupAndSaysTheFreedSpotIsNotValued() {
        List<Breakdown> bds = List.of(
                b(3, ME, m("a", 10.0, "b", 12.0, "s", 3.0), "a", "b", "s"), b(3, THEM, m("star", 40.0), "star"), third(3));
        Result r = TradeLab.evaluate(with(inputs(List.of(3), bds, List.of("a", "b"), List.of("star")),
                List.of(add(3, ME, "s", "WAIVER", "2026-11-02T00:00:00Z")), OPENS));
        assertEquals(0, r.spotsLost());
        assertTrue(r.weeks().get(0).pickups().isEmpty());
        assertEquals(22.0, r.weeks().get(0).giveTotal());
        assertTrue(r.caveats().contains(TradeLab.CAVEAT_SPOT_FREED));
        assertFalse(r.caveats().contains(TradeLab.CAVEAT_PICKUPS_UNDERSTATE));
        assertTrue(r.caveats().contains(TradeLab.CAVEAT_NO_RELINEUP));
    }

    @Test
    void pickupsMadeCountsAddsOfThatWeekAndVisibleOnesAreInTheStoredBreakdown() {
        List<Breakdown> bds = List.of(
                b(4, ME, m("p", 10.0, "seen", 2.0), "p", "seen"),         // "gone" was added then dropped before the week closed
                b(4, THEM, m("a", 1.0), "a"), third(4));
        List<CompletedAdd> adds = List.of(
                add(4, ME, "seen", "WAIVER", "2026-11-09T00:00:00Z"),
                add(4, ME, "gone", "FREE_AGENT", "2026-11-09T01:00:00Z"),
                add(4, THEM, "other", "WAIVER", "2026-11-09T01:00:00Z"));
        WeekRow w = TradeLab.evaluate(with(inputs(List.of(4), bds, List.of("p"), List.of("a")), adds, OPENS)).weeks().get(0);
        assertEquals(2, w.pickupsMade());
        assertEquals(1, w.pickupsVisible());
    }

    // ------------------------------------------------------------ US3

    private static Inputs basketball(Inputs i, Map<String, Map<Integer, Integer>> played, Set<Integer> ingested) {
        return new Inputs(i.weeks(), i.breakdowns(), i.allRosterIds(), i.teamNames(), i.myRosterId(), i.partnerRosterId(),
                i.give(), i.get(), i.adds(), i.seasonOpensAt(), i.lockInLeague(), i.lockWeeks(), i.lockReason(), i.locks(),
                true, played, ingested, i.byeWeeks(), i.officialScores(), i.enteredLocks(), i.weekGames());
    }

    @Test
    void zeroCreditIsLabelledDidntPlayOrSatACreditedGameOrLeftAloneWhenGamesAreNotIngested() {
        List<Breakdown> bds = List.of(
                b(1, ME, m("p", 10.0), "p"),
                b(1, THEM, m("noGame", 0.0, "sat", 0.0, "unknown", 0.0, "s", 4.0), "s"), third(1),
                b(2, ME, m("p", 10.0), "p"),
                b(2, THEM, m("noGame", 0.0, "sat", 0.0, "unknown", 0.0, "s", 4.0), "s"), third(2));
        Map<String, Map<Integer, Integer>> played = Map.of("sat", Map.of(1, 2));
        Inputs base = inputs(List.of(1, 2), bds, List.of("p"), List.of("noGame", "sat", "unknown"));
        Result r = TradeLab.evaluate(basketball(base, played, Set.of(1)));
        List<Cell> w1 = r.weeks().get(0).get();
        assertTrue(w1.get(0).flags().contains(Flag.DIDNT_PLAY));
        assertTrue(w1.get(1).flags().contains(Flag.SAT_CREDITED_GAME));
        assertEquals(2, w1.get(1).gamesPlayed());
        assertFalse(w1.get(1).flags().contains(Flag.DIDNT_PLAY));
        // week 2's games are not ingested: no label either way
        for (Cell c : r.weeks().get(1).get()) {
            assertFalse(c.flags().contains(Flag.DIDNT_PLAY));
            assertFalse(c.flags().contains(Flag.SAT_CREDITED_GAME));
        }
    }

    @Test
    void footballByeIsFlaggedOnlyOnAZeroInAByeWeekAndNeverForTeamCodes() {
        List<Breakdown> bds = List.of(
                b(5, ME, m("p", 10.0), "p"),
                b(5, THEM, m("wr", 0.0, "DEN", 0.0, "s", 3.0), "s"), third(5));
        Inputs base = inputs(List.of(5), bds, List.of("p"), List.of("wr", "DEN"));
        Inputs in = new Inputs(base.weeks(), base.breakdowns(), base.allRosterIds(), base.teamNames(), ME, THEM,
                base.give(), base.get(), List.of(), null, false, Set.of(), null, Map.of(),
                false, Map.of(), Set.of(), Map.of("wr", Set.of(5)), Map.of(), Map.of(), Map.of());
        List<Cell> get = TradeLab.evaluate(in).weeks().get(0).get();
        assertTrue(get.get(0).flags().contains(Flag.BYE));
        assertFalse(get.get(1).flags().contains(Flag.BYE));
        assertFalse(get.get(1).flags().contains(Flag.DIDNT_PLAY), "D/ST is never flagged from games");
    }

    @Test
    void provableLockIsMarkedOnTheHoldersCellAndLockDataSaysWhenItIsAbsent() {
        List<Breakdown> bds = List.of(
                b(1, ME, m("p", 10.0), "p"), b(1, THEM, m("star", 40.0), "star"), third(1),
                b(2, ME, m("p", 10.0), "p"), b(2, THEM, m("star", 38.0), "star"), third(2));
        LockInfo info = new LockInfo(LocalDate.of(2026, 12, 2), 38.5);
        Inputs i = inputs(List.of(1, 2), bds, List.of("p"), List.of("star"));
        Inputs in = new Inputs(i.weeks(), i.breakdowns(), i.allRosterIds(), i.teamNames(), ME, THEM, i.give(), i.get(),
                List.of(), null, true, Set.of(1), "Lock-in was not measured for week 2.",
                Map.of(new LockKey(1, THEM, "star"), info, new LockKey(2, THEM, "star"), info),
                false, Map.of(), Set.of(), Map.of(), Map.of(), Map.of(), Map.of());
        Result r = TradeLab.evaluate(in);
        assertEquals(info, r.weeks().get(0).get().get(0).lock());
        assertNull(r.weeks().get(0).give().get(0).lock(), "no lock on my player");
        assertEquals(LockData.AVAILABLE, r.weeks().get(0).lockData());
        assertEquals(LockData.NONE, r.weeks().get(1).lockData());
        assertNull(r.weeks().get(1).get().get(0).lock(), "a week outside the computation never shows a lock");
        assertEquals("Lock-in was not measured for week 2.", r.weeks().get(1).lockDataReason());
        assertTrue(r.caveats().contains(TradeLab.CAVEAT_LOCKS));
    }

    @Test
    void chargedPickupCarriesItsProvableLockOnlyWhenTheLeagueHasLockIns() {
        List<Breakdown> bds = List.of(
                b(3, ME, m("shai", 50.0, "streamA", 18.5, "streamB", 7.0, "core", 30.0), "shai", "streamA", "streamB", "core"),
                b(3, THEM, m("embiid", 20.0, "mitch", 21.0), "embiid", "mitch"), third(3));
        List<CompletedAdd> adds = List.of(
                add(3, ME, "streamA", "WAIVER", "2026-11-02T00:00:00Z"),
                add(3, ME, "streamB", "FREE_AGENT", "2026-11-02T01:00:00Z"));
        Inputs i = with(inputs(List.of(3), bds, List.of("shai"), List.of("embiid", "mitch")), adds, OPENS);
        // streamB (charged, lowest) is locked; streamA has no entry and would not be charged anyway.
        LockInfo lockB = new LockInfo(LocalDate.of(2026, 12, 10), 23.0);
        Map<LockKey, LockInfo> locks = Map.of(new LockKey(3, ME, "streamB"), lockB);
        Inputs on = new Inputs(i.weeks(), i.breakdowns(), i.allRosterIds(), i.teamNames(), ME, THEM, i.give(), i.get(),
                adds, OPENS, true, Set.of(3), null, locks, false, Map.of(), Set.of(), Map.of(), Map.of(), Map.of(), Map.of());
        Pickup charged = TradeLab.evaluate(on).weeks().get(0).pickups().get(0);
        assertEquals("streamB", charged.playerId());
        assertEquals(7.0, charged.points(), "selection is still by points");
        assertEquals(lockB, charged.lock());
        assertEquals(LocalDate.of(2026, 12, 10), charged.lock().gameDate());
        assertEquals(23.0, charged.lock().lastGamePoints());

        // Same entry, but a charged pickup with no LockKey entry carries null.
        Inputs unlockedB = new Inputs(i.weeks(), i.breakdowns(), i.allRosterIds(), i.teamNames(), ME, THEM, i.give(), i.get(),
                adds, OPENS, true, Set.of(3), null, Map.of(new LockKey(3, ME, "streamA"), lockB),
                false, Map.of(), Set.of(), Map.of(), Map.of(), Map.of(), Map.of());
        assertNull(TradeLab.evaluate(unlockedB).weeks().get(0).pickups().get(0).lock());

        // A league without lock-ins never shows one, whatever is in the map.
        Inputs off = new Inputs(i.weeks(), i.breakdowns(), i.allRosterIds(), i.teamNames(), ME, THEM, i.give(), i.get(),
                adds, OPENS, false, Set.of(3), null, locks, false, Map.of(), Set.of(), Map.of(), Map.of(), Map.of(), Map.of());
        Pickup offPickup = TradeLab.evaluate(off).weeks().get(0).pickups().get(0);
        assertEquals("streamB", offPickup.playerId());
        assertNull(offPickup.lock());
    }

    // ------------------------------------------------------------ F2

    @Test
    void scoreMismatchWhenOfficialDiffersFromFeedByAtLeastAPenny() {
        List<Breakdown> bds = List.of(
                b(1, ME, m("p", 10.0), "p"), b(1, THEM, m("star", 40.0), "star"), third(1),
                b(2, ME, m("p", 10.0), "p"), b(2, THEM, m("star", 40.0), "star"), third(2));
        Inputs i = inputs(List.of(1, 2), bds, List.of("p"), List.of("star"));
        Map<Integer, Map<Integer, OfficialScore>> official = Map.of(
                1, Map.of(ME, new OfficialScore(10.0, ScoreSource.OFFICIAL), THEM, new OfficialScore(40.5, ScoreSource.COMMISSIONER)),
                2, Map.of(ME, new OfficialScore(10.0, ScoreSource.OFFICIAL)));
        Inputs in = new Inputs(i.weeks(), i.breakdowns(), i.allRosterIds(), i.teamNames(), ME, THEM, i.give(), i.get(),
                List.of(), null, false, Set.of(), null, Map.of(), false, Map.of(), Set.of(), Map.of(), official, Map.of(), Map.of());
        Result r = TradeLab.evaluate(in);
        WeekRow w1 = r.weeks().get(0);
        assertTrue(w1.scoreMismatch());
        assertEquals(ScoreSource.COMMISSIONER, w1.partner().scoreSource());
        assertEquals(40.0, w1.partner().feedTotal());
        assertEquals(40.5, w1.partner().officialTotal());
        assertFalse(r.weeks().get(1).scoreMismatch(), "official equals feed");
        assertEquals(ScoreSource.FEED, r.weeks().get(1).partner().scoreSource());
        assertNull(r.weeks().get(1).partner().officialTotal());
    }

    // ------------------------------------------------------------ lock entry (081 addendum)

    private static GameScore g(String date, double pts) {
        return new GameScore(LocalDate.parse(date), pts);
    }

    /** A lock-in league where I may enter locks and the games per player-week are given. */
    private static Inputs lockEntry(Inputs i, List<CompletedAdd> adds, Map<LockKey, LocalDate> entered,
                                    Map<String, Map<Integer, List<GameScore>>> games) {
        return new Inputs(i.weeks(), i.breakdowns(), i.allRosterIds(), i.teamNames(), ME, THEM, i.give(), i.get(),
                adds, OPENS, true, Set.of(6), null, Map.of(), false, Map.of(), Set.of(), Map.of(), i.officialScores(),
                entered, games);
    }

    private static final Map<String, Map<Integer, List<GameScore>>> SHAI_GAMES = Map.of(
            "shai", Map.of(6, List.of(g("2026-11-23", 33.0), g("2026-11-26", 26.5), g("2026-11-28", 22.5))));

    @Test
    void enteredLockReplacesTheFeedCreditAndKeepsWhatTheFeedSaid() {
        List<Breakdown> bds = List.of(
                b(6, ME, m("shai", 33.0, "x", 10.0), "shai", "x"), b(6, THEM, m("embiid", 28.5), "embiid"), third(6));
        Inputs i = lockEntry(inputs(List.of(6), bds, List.of("shai"), List.of("embiid")), List.of(),
                Map.of(new LockKey(6, ME, "shai"), LocalDate.parse("2026-11-26")), SHAI_GAMES);
        Cell c = TradeLab.evaluate(i).weeks().get(0).give().get(0);
        assertEquals(26.5, c.points());
        assertTrue(c.entered());
        assertEquals(33.0, c.feedPoints());
        assertEquals(new LockInfo(LocalDate.parse("2026-11-26"), 22.5), c.lock(), "locked on a middle game, last game 22.5");
        assertEquals(3, c.games().size());
        assertEquals(TradeLab.evaluate(i).weeks().get(0).giveTotal(), 26.5);
    }

    @Test
    void enteringTheLastGameMeansNotLockedButStillEntered() {
        List<Breakdown> bds = List.of(
                b(6, ME, m("shai", 33.0), "shai"), b(6, THEM, m("embiid", 28.5), "embiid"), third(6));
        Inputs i = lockEntry(inputs(List.of(6), bds, List.of("shai"), List.of("embiid")), List.of(),
                Map.of(new LockKey(6, ME, "shai"), LocalDate.parse("2026-11-28")), SHAI_GAMES);
        Cell c = TradeLab.evaluate(i).weeks().get(0).give().get(0);
        assertEquals(22.5, c.points());
        assertTrue(c.entered());
        assertNull(c.lock(), "the last game is the default, not a lock");
        assertEquals(33.0, c.feedPoints());
    }

    @Test
    void anEnteredGameThatIsNoLongerOneOfHisGamesIsIgnored() {
        List<Breakdown> bds = List.of(
                b(6, ME, m("shai", 33.0), "shai"), b(6, THEM, m("embiid", 28.5), "embiid"), third(6));
        Inputs i = lockEntry(inputs(List.of(6), bds, List.of("shai"), List.of("embiid")), List.of(),
                Map.of(new LockKey(6, ME, "shai"), LocalDate.parse("2026-11-30")), SHAI_GAMES);
        Cell c = TradeLab.evaluate(i).weeks().get(0).give().get(0);
        assertEquals(33.0, c.points());
        assertFalse(c.entered());
        assertNull(c.feedPoints());
    }

    @Test
    void partnerCellsAreNeverCorrectedAndCarryNoGames() {
        List<Breakdown> bds = List.of(
                b(6, ME, m("shai", 33.0), "shai"), b(6, THEM, m("embiid", 28.5), "embiid"), third(6));
        Map<String, Map<Integer, List<GameScore>>> games = new HashMap<>(SHAI_GAMES);
        games.put("embiid", Map.of(6, List.of(g("2026-11-23", 28.5), g("2026-11-28", 10.0))));
        // An entry keyed to the partner's roster must not be read either.
        Map<LockKey, LocalDate> entered = Map.of(
                new LockKey(6, THEM, "embiid"), LocalDate.parse("2026-11-28"),
                new LockKey(6, ME, "embiid"), LocalDate.parse("2026-11-28"));
        Cell c = TradeLab.evaluate(lockEntry(inputs(List.of(6), bds, List.of("shai"), List.of("embiid")), List.of(),
                entered, games)).weeks().get(0).get().get(0);
        assertEquals(28.5, c.points());
        assertFalse(c.entered());
        assertNull(c.feedPoints());
        assertNull(c.games());
    }

    @Test
    void gamesBeforeHeJoinedMyRosterAreNotChoices() {
        List<Breakdown> bds = List.of(
                b(6, ME, m("shai", 22.5), "shai"), b(6, THEM, m("embiid", 28.5), "embiid"), third(6));
        // Added on 11/26 at 16:00 ET = 21:00Z: the 11/23 game was before him, the 11/26 game stays.
        List<CompletedAdd> adds = List.of(add(6, ME, "shai", "WAIVER", "2026-11-26T21:00:00Z"));
        Cell c = TradeLab.evaluate(lockEntry(inputs(List.of(6), bds, List.of("shai"), List.of("embiid")), adds,
                Map.of(), SHAI_GAMES)).weeks().get(0).give().get(0);
        assertEquals(List.of(g("2026-11-26", 26.5), g("2026-11-28", 22.5)), c.games());
        // 11:00 ET on 11/27 is after the 11/26 game's date: it goes too.
        List<CompletedAdd> later = List.of(add(6, ME, "shai", "WAIVER", "2026-11-27T16:00:00Z"));
        Cell c2 = TradeLab.evaluate(lockEntry(inputs(List.of(6), bds, List.of("shai"), List.of("embiid")), later,
                Map.of(), SHAI_GAMES)).weeks().get(0).give().get(0);
        assertEquals(List.of(g("2026-11-28", 22.5)), c2.games());
    }

    @Test
    void preferenceOrdering_anEnteredLockThatRaisesTheCheapestPickupMakesTheNextOneTheCharged() {
        // streamB (7.0 in the feed) is the cheapest started pickup and would be charged; the owner says he
        // locked streamB's first game (24.0), which lifts him above streamA (18.5), so streamA is charged.
        List<Breakdown> bds = List.of(
                b(6, ME, m("shai", 50.0, "streamA", 18.5, "streamB", 7.0), "shai", "streamA", "streamB"),
                b(6, THEM, m("embiid", 20.0, "mitch", 21.0), "embiid", "mitch"), third(6));
        List<CompletedAdd> adds = List.of(
                add(6, ME, "streamA", "WAIVER", "2026-11-02T00:00:00Z"),
                add(6, ME, "streamB", "FREE_AGENT", "2026-11-02T01:00:00Z"));
        Map<String, Map<Integer, List<GameScore>>> games = Map.of(
                "streamB", Map.of(6, List.of(g("2026-11-24", 24.0), g("2026-11-28", 7.0))),
                "streamA", Map.of(6, List.of(g("2026-11-25", 18.5))));
        Inputs base = inputs(List.of(6), bds, List.of("shai"), List.of("embiid", "mitch"));

        Pickup before = TradeLab.evaluate(lockEntry(base, adds, Map.of(), games)).weeks().get(0).pickups().get(0);
        assertEquals("streamB", before.playerId());
        assertEquals(7.0, before.points());

        Pickup after = TradeLab.evaluate(lockEntry(base, adds,
                Map.of(new LockKey(6, ME, "streamB"), LocalDate.parse("2026-11-24")), games)).weeks().get(0).pickups().get(0);
        assertEquals("streamA", after.playerId(), "corrected 24.0 is above 18.5, so the cheaper pickup is now streamA");
        assertEquals(18.5, after.points());
        assertFalse(after.entered());
        assertEquals(List.of(g("2026-11-25", 18.5)), after.games());
    }

    @Test
    void anEnteredChargedPickupShowsWhatSleeperHad() {
        List<Breakdown> bds = List.of(
                b(6, ME, m("shai", 50.0, "streamA", 7.0), "shai", "streamA"),
                b(6, THEM, m("embiid", 20.0, "mitch", 21.0), "embiid", "mitch"), third(6));
        List<CompletedAdd> adds = List.of(add(6, ME, "streamA", "WAIVER", "2026-11-02T00:00:00Z"));
        Map<String, Map<Integer, List<GameScore>>> games = Map.of(
                "streamA", Map.of(6, List.of(g("2026-11-24", 12.0), g("2026-11-28", 7.0))));
        Pickup p = TradeLab.evaluate(lockEntry(inputs(List.of(6), bds, List.of("shai"), List.of("embiid", "mitch")), adds,
                Map.of(new LockKey(6, ME, "streamA"), LocalDate.parse("2026-11-24")), games)).weeks().get(0).pickups().get(0);
        assertEquals(12.0, p.points());
        assertTrue(p.entered());
        assertEquals(7.0, p.feedPoints());
        assertEquals(new LockInfo(LocalDate.parse("2026-11-24"), 7.0), p.lock());
    }

    @Test
    void correctedTotalIsFeedMinusFeedCreditsPlusEnteredCredits() {
        // Week 6 of the spec's acceptance: Shai 33.0 -> 22.5 and Kornet 4.0 -> 25.0, one bench player untouched.
        List<Breakdown> bds = List.of(
                b(6, ME, m("shai", 33.0, "kornet", 4.0, "core", 100.5, "bench", 9.0), "shai", "kornet", "core"),
                b(6, THEM, m("embiid", 28.5), "embiid"), third(6));
        Map<String, Map<Integer, List<GameScore>>> games = new HashMap<>(SHAI_GAMES);
        games.put("kornet", Map.of(6, List.of(g("2026-11-23", 25.0), g("2026-11-25", 10.0), g("2026-11-28", 4.0))));
        Map<LockKey, LocalDate> entered = Map.of(
                new LockKey(6, ME, "shai"), LocalDate.parse("2026-11-28"),
                new LockKey(6, ME, "kornet"), LocalDate.parse("2026-11-23"));
        WeekRow w = TradeLab.evaluate(lockEntry(inputs(List.of(6), bds, List.of("shai"), List.of("embiid")), List.of(),
                entered, games)).weeks().get(0);
        assertEquals(137.5, w.mine().feedTotal());
        assertEquals(137.5 - 33.0 - 4.0 + 22.5 + 25.0, w.mine().correctedTotal(), 1e-9);
        assertEquals(148.0, w.mine().correctedTotal());
        assertNull(w.partner().correctedTotal(), "the partner is never corrected");
    }

    @Test
    void correctedTotalIsNullWhenNothingIsEntered() {
        List<Breakdown> bds = List.of(
                b(6, ME, m("shai", 33.0), "shai"), b(6, THEM, m("embiid", 28.5), "embiid"), third(6));
        WeekRow w = TradeLab.evaluate(lockEntry(inputs(List.of(6), bds, List.of("shai"), List.of("embiid")), List.of(),
                Map.of(), SHAI_GAMES)).weeks().get(0);
        assertNull(w.mine().correctedTotal());
        assertNull(w.partner().correctedTotal());
    }

    @Test
    void aLeagueWithoutLockInsNeverOffersGamesOrCorrects() {
        List<Breakdown> bds = List.of(
                b(6, ME, m("shai", 33.0), "shai"), b(6, THEM, m("embiid", 28.5), "embiid"), third(6));
        Inputs i = inputs(List.of(6), bds, List.of("shai"), List.of("embiid"));
        Inputs off = new Inputs(i.weeks(), i.breakdowns(), i.allRosterIds(), i.teamNames(), ME, THEM, i.give(), i.get(),
                List.of(), OPENS, false, Set.of(), null, Map.of(), false, Map.of(), Set.of(), Map.of(), Map.of(),
                Map.of(new LockKey(6, ME, "shai"), LocalDate.parse("2026-11-26")), SHAI_GAMES);
        Cell c = TradeLab.evaluate(off).weeks().get(0).give().get(0);
        assertEquals(33.0, c.points());
        assertFalse(c.entered());
        assertNull(c.games());
    }

    @Test
    void anAddJustAfterMidnightUtcStillCountsAsThePreviousEasternDay() {
        List<Breakdown> bds = List.of(
                b(6, ME, m("shai", 22.5), "shai"), b(6, THEM, m("embiid", 28.5), "embiid"), third(6));
        // 2026-11-24T03:00Z is 22:00 ET on 11/23: the add's day is 11/23, so the 11/23 game stays a choice.
        // Read as a UTC date (11/24) it would wrongly cut the 11/23 game.
        List<CompletedAdd> adds = List.of(add(6, ME, "shai", "WAIVER", "2026-11-24T03:00:00Z"));
        Cell c = TradeLab.evaluate(lockEntry(inputs(List.of(6), bds, List.of("shai"), List.of("embiid")), adds,
                Map.of(), SHAI_GAMES)).weeks().get(0).give().get(0);
        assertEquals(List.of(g("2026-11-23", 33.0), g("2026-11-26", 26.5), g("2026-11-28", 22.5)), c.games());
    }

    @Test
    void aBenchedGivePlayerHasNoLockToEnter_feedCreditStaysAndNoGamesAreOffered() {
        // shai sat on my bench (not in starters); an entry for him must not move the cell or the total.
        List<Breakdown> bds = List.of(
                b(6, ME, m("shai", 33.0, "x", 10.0), "x"), b(6, THEM, m("embiid", 28.5), "embiid"), third(6));
        WeekRow w = TradeLab.evaluate(lockEntry(inputs(List.of(6), bds, List.of("shai"), List.of("embiid")), List.of(),
                Map.of(new LockKey(6, ME, "shai"), LocalDate.parse("2026-11-26")), SHAI_GAMES)).weeks().get(0);
        Cell c = w.give().get(0);
        assertTrue(c.flags().contains(Flag.BENCHED));
        assertEquals(33.0, c.points(), "the feed credit, not the entered game's 26.5");
        assertFalse(c.entered());
        assertNull(c.games(), "no Fix lock for a bench player");
        assertEquals(33.0, w.giveTotal());
        assertNull(w.mine().correctedTotal());
        assertTrue(w.enteredElsewhere().isEmpty());
        assertTrue(w.enteredIgnored().isEmpty());
    }

    @Test
    void anEnteredStarterOnNoRowOfThisTradeIsNamedSoTheCorrectedTotalAddsUp() {
        // kornet is neither given nor a charged pickup here, but his entry (4.0 -> 25.0) is in correctedTotal.
        List<Breakdown> bds = List.of(
                b(6, ME, m("shai", 33.0, "kornet", 4.0), "shai", "kornet"), b(6, THEM, m("embiid", 28.5), "embiid"), third(6));
        Map<String, Map<Integer, List<GameScore>>> games = new HashMap<>(SHAI_GAMES);
        games.put("kornet", Map.of(6, List.of(g("2026-11-23", 25.0), g("2026-11-28", 4.0))));
        WeekRow w = TradeLab.evaluate(lockEntry(inputs(List.of(6), bds, List.of("shai"), List.of("embiid")), List.of(),
                Map.of(new LockKey(6, ME, "kornet"), LocalDate.parse("2026-11-23"),
                        new LockKey(6, ME, "shai"), LocalDate.parse("2026-11-28")), games)).weeks().get(0);
        assertEquals(37.0 - 4.0 + 25.0 - 33.0 + 22.5, w.mine().correctedTotal(), 1e-9);
        assertEquals(1, w.enteredElsewhere().size(), "shai has a row, kornet does not");
        EnteredNote n = w.enteredElsewhere().get(0);
        assertEquals("kornet", n.playerId());
        assertEquals(25.0, n.points());
        assertEquals(4.0, n.feedPoints());
        assertTrue(w.enteredIgnored().isEmpty());
    }

    @Test
    void anEntryWhoseGameNoLongerMatchesIsListedAsIgnoredAndTheFeedCreditIsUsed() {
        List<Breakdown> bds = List.of(
                b(6, ME, m("shai", 33.0), "shai"), b(6, THEM, m("embiid", 28.5), "embiid"), third(6));
        WeekRow w = TradeLab.evaluate(lockEntry(inputs(List.of(6), bds, List.of("shai"), List.of("embiid")), List.of(),
                Map.of(new LockKey(6, ME, "shai"), LocalDate.parse("2026-11-30")), SHAI_GAMES)).weeks().get(0);
        assertEquals(33.0, w.give().get(0).points());
        assertNull(w.mine().correctedTotal());
        assertEquals(List.of(new IgnoredEntry("shai", LocalDate.parse("2026-11-30"))), w.enteredIgnored());
        assertTrue(w.enteredElsewhere().isEmpty());
    }
}
