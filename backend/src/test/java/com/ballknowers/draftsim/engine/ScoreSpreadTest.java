package com.ballknowers.draftsim.engine;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class ScoreSpreadTest {

    @Test
    void aDropEveryTeamSharedDoesNotCountAgainstTheTeam() {
        // Week 4 is a league-wide dip: the team scored exactly the league mean every week.
        var s = ScoreSpread.of(1, List.of(100.0, 100.0, 100.0, 50.0), List.of(100.0, 100.0, 100.0, 50.0));
        assertEquals(0.0, s.cvPct(), 1e-9, "relative to the league it never moved");
        assertTrue(s.rawCvPct() > 20, "raw CV sees the dip as volatility");
        assertTrue(s.cvPct() < s.rawCvPct());
    }

    @Test
    void steadyHighScorerIsSteadierThanErraticLowScorerEvenThoughRawSdSaysOtherwise() {
        List<Double> means = List.of(110.0, 110.0, 110.0, 110.0);
        var steady = ScoreSpread.of(1, List.of(200.0, 220.0, 180.0, 200.0), means);
        var erratic = ScoreSpread.of(2, List.of(20.0, 30.0, 10.0, 20.0), means);
        assertTrue(steady.cvPct() < erratic.cvPct(), "steady is the lower CV, so Mr. Consistent");
        assertTrue(steady.sd() > erratic.sd(), "the same fixture under raw SD orders them the other way");
    }

    @Test
    void fewerThanTheFloorIsUnrankedWithTheWeekCount() {
        var s = ScoreSpread.of(1, List.of(100.0, 90.0, 110.0), List.of(100.0, 100.0, 100.0));
        assertFalse(s.ranked());
        assertNull(s.cvPct());
        assertEquals("only 3 final weeks (needs 4)", s.unrankedReason());
        assertEquals(3, s.weeks());
    }

    @Test
    void exactlyTheFloorIsRanked() {
        var s = ScoreSpread.of(1, List.of(1.0, 2.0, 3.0, 4.0), List.of(2.0, 2.0, 2.0, 2.0));
        assertTrue(s.ranked());
        assertEquals(ScoreSpread.MIN_WEEKS, s.weeks());
    }

    @Test
    void anAverageAtOrBelowZeroIsUnranked() {
        var zero = ScoreSpread.of(1, List.of(0.0, 0.0, 0.0, 0.0), List.of(10.0, 10.0, 10.0, 10.0));
        assertEquals("average score is 0 or less, so a % can't be worked out", zero.unrankedReason());
        var neg = ScoreSpread.of(1, List.of(-5.0, 3.0, -4.0, -2.0), List.of(10.0, 10.0, 10.0, 10.0));
        assertEquals("average score is 0 or less, so a % can't be worked out", neg.unrankedReason());
        assertNull(neg.cvPct());
    }

    @Test
    void exactNumbersForAHandComputedFixture() {
        // scores 100,110,90,100: mean 100, deviations 0,10,-10,0 -> variance 50 -> sd sqrt(50).
        var flat = ScoreSpread.of(1, List.of(100.0, 110.0, 90.0, 100.0), List.of(100.0, 100.0, 100.0, 100.0));
        assertEquals(100.0, flat.mean(), 1e-9);
        assertEquals(Math.sqrt(50), flat.sd(), 1e-9);
        assertEquals(Math.sqrt(50), flat.rawCvPct(), 1e-9);
        assertEquals(Math.sqrt(50), flat.cvPct(), 1e-9);

        // league means 50,100,100,100 and scores 50,110,90,100 -> ratios 1,1.1,0.9,1.0 (same shape, /100 scale gone).
        var normalised = ScoreSpread.of(1, List.of(50.0, 110.0, 90.0, 100.0), List.of(50.0, 100.0, 100.0, 100.0));
        // ratio mean 1.0, variance (0+0.01+0.01+0)/4 = 0.005 -> cv = sqrt(0.005)*100
        assertEquals(Math.sqrt(0.005) * 100, normalised.cvPct(), 1e-9);
        // raw: mean 87.5, deviations -37.5,22.5,2.5,12.5 -> squares 1406.25+506.25+6.25+156.25=2075 /4 = 518.75
        assertEquals(87.5, normalised.mean(), 1e-9);
        assertEquals(Math.sqrt(518.75), normalised.sd(), 1e-9);
        assertEquals(Math.sqrt(518.75) / 87.5 * 100, normalised.rawCvPct(), 1e-9);
    }

    @Test
    void misalignedInputsAreRejected() {
        assertThrows(IllegalArgumentException.class,
                () -> ScoreSpread.of(1, List.of(1.0, 2.0), List.of(1.0)));
    }
}
