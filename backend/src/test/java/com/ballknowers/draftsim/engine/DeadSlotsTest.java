package com.ballknowers.draftsim.engine;

import com.ballknowers.draftsim.engine.DeadSlots.Lineup;
import com.ballknowers.draftsim.engine.DeadSlots.Reason;
import com.ballknowers.draftsim.engine.DeadSlots.Result;
import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

class DeadSlotsTest {

    private final Map<String, Set<Integer>> played = new HashMap<>();
    private final Map<String, Map<Integer, String>> absences = new HashMap<>();
    private final Set<String> walked = new java.util.HashSet<>();
    private final Set<Integer> loaded = new java.util.HashSet<>(Set.of(1, 2, 3));

    private Result judge(Lineup... l) {
        return DeadSlots.judge(List.of(l), played, absences, walked, loaded);
    }

    private static Lineup lineup(int week, int roster, String json) {
        return DeadSlots.parse(week, roster, json);
    }

    @Test
    void parseKeepsZeroBlankNullAndOrder() {
        Lineup l = lineup(1, 7, "[\"a\",\"0\",\"\",null,\"b\"]");
        assertEquals(java.util.Arrays.asList("a", "0", "", null, "b"), l.slots());
        assertNull(lineup(1, 7, null).slots());
        assertNull(lineup(1, 7, "  ").slots());
    }

    @Test
    void emptySeatIsCountedWithNullPlayerAndKeepsSlotIndex() {
        Result r = judge(lineup(1, 1, "[\"a\",\"0\",\"b\"]"));
        played.put("a", Set.of(1)); played.put("b", Set.of(1));
        r = judge(lineup(1, 1, "[\"a\",\"0\",\"b\"]"));
        assertEquals(1, r.counted().size());
        assertEquals(1, r.counted().get(0).slotIndex());
        assertNull(r.counted().get(0).playerId());
        assertEquals(Reason.EMPTY, r.counted().get(0).reason());
    }

    @Test
    void playedAndScoredZeroIsNotCounted() {
        played.put("a", Set.of(1)); // a game row exists; points are never consulted
        Result r = judge(lineup(1, 1, "[\"a\"]"));
        assertTrue(r.counted().isEmpty());
        assertEquals(1, r.byRoster().get(1).played());
    }

    @Test
    void gameRowBeatsAbsenceInSameWeek() {
        played.put("a", Set.of(1));
        absences.put("a", Map.of(1, "ENTRY_WITHOUT_PLAY"));
        Result r = judge(lineup(1, 1, "[\"a\"]"));
        assertTrue(r.counted().isEmpty());
        assertEquals(1, r.byRoster().get(1).played());
    }

    @Test
    void absenceBasesCountOrStayUnjudged() {
        absences.put("a", Map.of(1, "ENTRY_WITHOUT_PLAY"));
        absences.put("b", Map.of(1, "TEAM_PLAYED_NO_ENTRY"));
        absences.put("c", Map.of(1, "UNCLASSIFIED"));
        Result r = judge(lineup(1, 1, "[\"a\",\"b\",\"c\"]"));
        assertEquals(2, r.counted().size());
        assertTrue(r.counted().stream().allMatch(s -> s.reason() == Reason.DID_NOT_PLAY));
        assertEquals(1, r.unjudged().size());
        assertEquals("UNCLASSIFIED", r.unjudged().get(0).why());
        assertEquals("c", r.unjudged().get(0).playerId());
    }

    @Test
    void absenceInADifferentWeekDoesNotApply() {
        absences.put("a", Map.of(2, "ENTRY_WITHOUT_PLAY"));
        Result r = judge(lineup(1, 1, "[\"a\"]"));
        assertTrue(r.counted().isEmpty());
        assertEquals("NOT_WALKED", r.unjudged().get(0).why());
    }

    @Test
    void walkedPlayerWithNoRowInLoadedWeekIsNoGame() {
        walked.add("a");
        Result r = judge(lineup(1, 1, "[\"a\"]"));
        assertEquals(Reason.NO_GAME, r.counted().get(0).reason());
    }

    @Test
    void walkedButWeekNotLoadedIsUnjudged() {
        walked.add("a");
        Result r = judge(lineup(9, 1, "[\"a\"]"));
        assertTrue(r.counted().isEmpty());
        assertEquals("WEEK_NOT_LOADED", r.unjudged().get(0).why());
    }

    /**
     * CR-01: the service passes only FINAL weeks as loaded. A starter with no game row in a week that is stored
     * but not final (so not in {@code loadedWeeks}) is unjudged, never "had no game"; the same starter in a
     * final loaded week with no row is NO_GAME. The only difference between the two is the week's finality.
     */
    @Test
    void aStarterWithNoRowInAStoredButNotFinalWeekIsUnjudgedNotNoGame() {
        walked.add("a");
        Result finalWeek = judge(lineup(1, 1, "[\"a\"]"));
        assertEquals(Reason.NO_GAME, finalWeek.counted().get(0).reason());
        Result nonFinalWeek = judge(lineup(14, 1, "[\"a\"]"));   // week 14 is not in loadedWeeks
        assertTrue(nonFinalWeek.counted().isEmpty(), "an unplayed game must not read as a dead slot");
        assertEquals("WEEK_NOT_LOADED", nonFinalWeek.unjudged().get(0).why());
    }

    @Test
    void notWalkedIsUnjudgedEvenInLoadedWeek() {
        Result r = judge(lineup(1, 1, "[\"a\"]"));
        assertTrue(r.counted().isEmpty());
        assertEquals("NOT_WALKED", r.unjudged().get(0).why());
    }

    @Test
    void nullStartersJsonIsAllUnjudged() {
        Result r = judge(lineup(1, 1, null));
        assertTrue(r.counted().isEmpty());
        assertEquals(1, r.unjudged().size());
        assertEquals("no lineup stored", r.unjudged().get(0).why());
        assertEquals(0, r.byRoster().get(1).slots());
    }

    @Test
    void invariantAndTotalsAndAllReasonKeys() {
        played.put("p", Set.of(1, 2));
        absences.put("d", Map.of(2, "ENTRY_WITHOUT_PLAY"));
        walked.add("g");
        Result r = judge(
                lineup(1, 1, "[\"p\",\"0\",\"g\",\"x\"]"),   // played, EMPTY, NO_GAME, unjudged
                lineup(2, 1, "[\"p\",\"d\",\"0\",\"0\"]"));  // played, DNP, EMPTY, EMPTY
        DeadSlots.Totals t = r.byRoster().get(1);
        assertEquals(8, t.slots());
        assertEquals(t.slots(), t.counted() + t.played() + t.unjudged(), "every roster here has a stored lineup");
        assertEquals(5, t.counted());
        assertEquals(2, t.weeksWithDeadSlot());
        assertEquals(3, t.byReason().get("EMPTY"));
        assertEquals(1, t.byReason().get("DID_NOT_PLAY"));
        assertEquals(1, t.byReason().get("NO_GAME"));
    }

    @Test
    void byReasonHasAllKeysWhenZeroAndIsMutable() {
        played.put("a", Set.of(1));
        DeadSlots.Totals t = judge(lineup(1, 1, "[\"a\"]")).byRoster().get(1);
        assertEquals(java.util.List.of("EMPTY", "DID_NOT_PLAY", "NO_GAME"), List.copyOf(t.byReason().keySet()));
        assertEquals(0, t.weeksWithDeadSlot());
        t.byReason().put("X", 1); // LinkedHashMap, not Map.of
    }

    @Test
    void minToNameIsTwo() {
        assertEquals(2, DeadSlots.MIN_TO_NAME);
    }
}
