package com.ballknowers.draftsim.engine;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class StreaksTest {

    private static final MatchupResult.Outcome W = MatchupResult.Outcome.WIN;
    private static final MatchupResult.Outcome L = MatchupResult.Outcome.LOSS;
    private static final MatchupResult.Outcome T = MatchupResult.Outcome.TIE;

    /** One roster's results, week 1.. in order; null means no paired game that week. */
    private static List<Streaks.Game> results(int roster, MatchupResult.Outcome... rs) {
        List<Streaks.Game> out = new ArrayList<>();
        for (int i = 0; i < rs.length; i++) {
            if (rs[i] != null) out.add(new Streaks.Game(i + 1, roster, rs[i]));
        }
        return out;
    }

    private static List<Integer> weeks(int n) {
        List<Integer> w = new ArrayList<>();
        for (int i = 1; i <= n; i++) w.add(i);
        return w;
    }

    @Test
    void aTieEndsTheRun() {
        var g = results(1, W, W, T, W, W, L);
        Streaks.Run r = Streaks.longest(g, weeks(6), Streaks.Type.WIN, false).get(1);
        assertEquals(2, r.length(), "W W T W W is two, not five");
    }

    @Test
    void aRosterOnlyUnpairedWeekEndsItsRunButNotAnotherRostersRun() {
        var g = new ArrayList<Streaks.Game>();
        g.addAll(results(1, W, W, null, W, W));   // no game in week 3
        g.addAll(results(2, W, W, W, W, W));      // plays every week
        var longest = Streaks.longest(g, weeks(5), Streaks.Type.WIN, false);
        assertEquals(2, longest.get(1).length());
        assertEquals(5, longest.get(2).length());
    }

    @Test
    void anEarlyRunInAnOpenSeasonIsNotActive() {
        var g = results(1, W, W, W, L, L);
        Streaks.Run r = Streaks.longest(g, weeks(5), Streaks.Type.WIN, true).get(1);
        assertEquals(3, r.length());
        assertEquals(1, r.fromWeek());
        assertEquals(3, r.throughWeek());
        assertFalse(r.active());
    }

    @Test
    void aRunEndingAtTheLastScoredWeekIsActiveOnlyWhileTheSeasonIsOpen() {
        var g = results(1, L, W, W, W);
        assertTrue(Streaks.longest(g, weeks(4), Streaks.Type.WIN, true).get(1).active());
        assertFalse(Streaks.longest(g, weeks(4), Streaks.Type.WIN, false).get(1).active());
    }

    @Test
    void equalLengthRunsWithinARosterKeepTheLatest() {
        var g = results(1, W, W, L, W, W);
        Streaks.Run r = Streaks.longest(g, weeks(5), Streaks.Type.WIN, false).get(1);
        assertEquals(2, r.length());
        assertEquals(4, r.fromWeek());
        assertEquals(5, r.throughWeek());
    }

    @Test
    void longerEarlierRunBeatsShorterLaterRun() {
        var g = results(1, W, W, W, L, W);
        Streaks.Run r = Streaks.longest(g, weeks(5), Streaks.Type.WIN, true).get(1);
        assertEquals(3, r.length());
        assertEquals(1, r.fromWeek());
        assertFalse(r.active());
    }

    @Test
    void holdersAreEveryRosterTiedAtTheMax() {
        var g = new ArrayList<Streaks.Game>();
        g.addAll(results(1, W, W, L));
        g.addAll(results(2, L, W, W));
        g.addAll(results(3, W, L, L));
        var longest = Streaks.longest(g, weeks(3), Streaks.Type.WIN, false);
        var holders = Streaks.holders(longest);
        assertEquals(List.of(1, 2), holders.stream().map(Streaks.Run::rosterId).toList());
    }

    @Test
    void lossRunsUseLossesAndRostersWithNoRunAreAbsent() {
        var g = new ArrayList<Streaks.Game>();
        g.addAll(results(1, L, L, L, W));
        g.addAll(results(2, W, W, W, W));
        Map<Integer, Streaks.Run> longest = Streaks.longest(g, weeks(4), Streaks.Type.LOSS, false);
        assertEquals(3, longest.get(1).length());
        assertFalse(longest.containsKey(2));
        assertTrue(Streaks.holders(Map.of()).isEmpty());
    }

    @Test
    void resultsComeFromTheSharedMatchupRule() {
        var g = List.of(Streaks.Game.of(1, 1, 100.0, 99.9), Streaks.Game.of(2, 1, 50.0, 50.0));
        assertEquals(W, g.get(0).result());
        assertEquals(T, g.get(1).result());
    }
}
