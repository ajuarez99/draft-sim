package com.ballknowers.draftsim.engine;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

class MatchupResultTest {

    @Test
    void higherScoreWinsLowerLosesEqualTies() {
        assertEquals(MatchupResult.Outcome.WIN, MatchupResult.of(101.5, 101.4));
        assertEquals(MatchupResult.Outcome.LOSS, MatchupResult.of(90, 91));
        assertEquals(MatchupResult.Outcome.TIE, MatchupResult.of(88.8, 88.8));
    }

    @Test
    void oppositeSwapsSidesAndKeepsTie() {
        assertEquals(MatchupResult.Outcome.LOSS, MatchupResult.Outcome.WIN.opposite());
        assertEquals(MatchupResult.Outcome.WIN, MatchupResult.Outcome.LOSS.opposite());
        assertEquals(MatchupResult.Outcome.TIE, MatchupResult.Outcome.TIE.opposite());
    }

    /** The refactor must not change the real record: win, loss and tie, both sides. */
    @Test
    void headToHeadAndActualWinsAgreeWithTheHelper() {
        List<ExpectedWinsService.Game> games = List.of(
                new ExpectedWinsService.Game(1, 1, 100, 2, 90),
                new ExpectedWinsService.Game(2, 1, 80, 2, 80),
                new ExpectedWinsService.Game(3, 1, 70, 2, 95));
        Map<Integer, ExpectedWinsService.WinLossTie> r = ExpectedWinsService.headToHead(games);
        assertEquals(new ExpectedWinsService.WinLossTie(1, 1, 1), r.get(1));
        assertEquals(new ExpectedWinsService.WinLossTie(1, 1, 1), r.get(2));
        Map<Integer, Double> w = ExpectedWinsService.actualWins(games);
        assertEquals(1.5, w.get(1));
        assertEquals(1.5, w.get(2));
    }

    @Test
    void headToHeadCountsAreAsymmetricWhenOneSideWinsTwice() {
        List<ExpectedWinsService.Game> games = List.of(
                new ExpectedWinsService.Game(1, 1, 100, 2, 90),
                new ExpectedWinsService.Game(2, 1, 100, 2, 90));
        Map<Integer, ExpectedWinsService.WinLossTie> r = ExpectedWinsService.headToHead(games);
        assertEquals(new ExpectedWinsService.WinLossTie(2, 0, 0), r.get(1));
        assertEquals(new ExpectedWinsService.WinLossTie(0, 2, 0), r.get(2));
    }
}
