package com.ballknowers.draftsim.engine;

/**
 * The one place a head-to-head result is decided from two scores: {@code Double.compare}, so a
 * tie is an exact tie and a NaN or -0.0 cannot make two callers disagree. Used by the real
 * record ({@code ExpectedWinsService}) and by win/loss streaks ({@code Streaks}) so they always
 * agree (spec 080, review F10).
 */
final class MatchupResult {

    enum Outcome {
        WIN, LOSS, TIE;

        /** The same game seen from the other side. */
        Outcome opposite() {
            return this == WIN ? LOSS : this == LOSS ? WIN : TIE;
        }
    }

    private MatchupResult() {}

    /** The result for the side that scored {@code myPoints} against {@code theirPoints}. */
    static Outcome of(double myPoints, double theirPoints) {
        int cmp = Double.compare(myPoints, theirPoints);
        return cmp > 0 ? Outcome.WIN : cmp < 0 ? Outcome.LOSS : Outcome.TIE;
    }
}
