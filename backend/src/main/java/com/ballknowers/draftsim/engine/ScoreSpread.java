package com.ballknowers.draftsim.engine;

import java.util.List;

/**
 * How widely one team's weekly scores swing (spec 080 US2). Pure and static.
 *
 * <p>The ranked measure is the coefficient of variation of <em>week-normalised</em> scores: each
 * week the team's score is divided by that week's league mean, so a week in which every team
 * dropped does not count against the team. The raw CV (plain scores) is computed alongside and
 * shown, not ranked.
 */
final class ScoreSpread {

    /** Fewest scored weeks for a spread to be ranked. Hand-set and arbitrary (spec 080 research R3). */
    static final int MIN_WEEKS = 4;

    /**
     * @param mean         raw mean of the team's scores
     * @param sd           raw population SD of the team's scores
     * @param rawCvPct     sd / mean * 100 on raw scores (0 when the mean is not above zero)
     * @param cvPct        the ranked figure: CV of week-normalised scores, in percent; null when unranked
     * @param unrankedReason null when ranked; otherwise "only N final weeks (needs 4)" or the zero-average reason
     */
    record Spread(int rosterId, int weeks, double mean, double sd, double rawCvPct,
                  Double cvPct, String unrankedReason) {
        boolean ranked() { return cvPct != null; }
    }

    static final String UNUSABLE_AVERAGE = "average score is 0 or less, so a % can't be worked out";

    private ScoreSpread() {}

    /**
     * @param scores      the team's score for each scored week it played
     * @param leagueMeans the mean of all rosters' scores in the same week, aligned with {@code scores}
     */
    static Spread of(int rosterId, List<Double> scores, List<Double> leagueMeans) {
        if (scores.size() != leagueMeans.size()) {
            throw new IllegalArgumentException("scores and leagueMeans must be aligned by week");
        }
        int n = scores.size();
        double mean = n == 0 ? 0 : mean(scores);
        double sd = n == 0 ? 0 : sd(scores, mean);
        double rawCv = mean > 0 ? sd / mean * 100 : 0;
        if (n < MIN_WEEKS) {
            return new Spread(rosterId, n, mean, sd, rawCv, null,
                    "only " + n + " final " + (n == 1 ? "week" : "weeks") + " (needs " + MIN_WEEKS + ")");
        }
        if (mean <= 0 || leagueMeans.stream().anyMatch(m -> m <= 0)) {
            return new Spread(rosterId, n, mean, sd, rawCv, null, UNUSABLE_AVERAGE);
        }
        List<Double> ratios = new java.util.ArrayList<>(n);
        for (int i = 0; i < n; i++) ratios.add(scores.get(i) / leagueMeans.get(i));
        double rMean = mean(ratios);
        double cv = sd(ratios, rMean) / rMean * 100;
        return new Spread(rosterId, n, mean, sd, rawCv, cv, null);
    }

    private static double mean(List<Double> xs) {
        double s = 0;
        for (double x : xs) s += x;
        return s / xs.size();
    }

    private static double sd(List<Double> xs, double mean) {
        double s = 0;
        for (double x : xs) s += (x - mean) * (x - mean);
        return Math.sqrt(s / xs.size());
    }
}
