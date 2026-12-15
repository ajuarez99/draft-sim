package com.ballknowers.draftsim.engine;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * Longest win or loss run per roster over a league's ordered scored weeks (spec 080).
 * Pure and static: no Spring, no sport names.
 *
 * <p>A run is consecutive scored weeks. It ends on a tie, and on any scored week in which that
 * roster has no paired game (review F19: judged per roster, not league-wide, so one team's bye
 * does not break everyone else's run). Within a roster, equal-length runs resolve to the latest.
 */
final class Streaks {

    enum Type { WIN, LOSS }

    /** One roster's result in one paired week. */
    record Game(int week, int rosterId, MatchupResult.Outcome result) {
        static Game of(int week, int rosterId, double myPoints, double theirPoints) {
            return new Game(week, rosterId, MatchupResult.of(myPoints, theirPoints));
        }
    }

    /** {@code length} counts paired weeks; {@code active} means still going at the last scored week of an open season. */
    record Run(int rosterId, Type type, int length, int fromWeek, int throughWeek, boolean active) {}

    private Streaks() {}

    /**
     * @param games       every roster's paired results (two per matchup)
     * @param scoredWeeks the league's scored weeks in ascending order; a roster missing from one ends its runs
     * @param type        which kind of run to find
     * @param seasonOpen  caller-computed (F9): the regular season is not over
     * @return longest run per roster that has one; rosters with no run of this type are absent
     */
    static Map<Integer, Run> longest(List<Game> games, List<Integer> scoredWeeks, Type type, boolean seasonOpen) {
        Map<Integer, Run> out = new HashMap<>();
        if (scoredWeeks.isEmpty()) return out;
        int lastWeek = scoredWeeks.get(scoredWeeks.size() - 1);
        MatchupResult.Outcome wanted = type == Type.WIN ? MatchupResult.Outcome.WIN : MatchupResult.Outcome.LOSS;

        Map<Integer, Map<Integer, MatchupResult.Outcome>> byRoster = new HashMap<>();
        for (Game g : games) {
            byRoster.computeIfAbsent(g.rosterId(), k -> new TreeMap<>()).put(g.week(), g.result());
        }
        for (Map.Entry<Integer, Map<Integer, MatchupResult.Outcome>> e : byRoster.entrySet()) {
            int rosterId = e.getKey();
            Map<Integer, MatchupResult.Outcome> weeks = e.getValue();
            List<int[]> runs = new ArrayList<>(); // {length, from, through}
            int len = 0, from = 0, prev = 0;
            for (int w : scoredWeeks) {
                if (weeks.get(w) == wanted) {
                    if (len == 0) from = w;
                    len++;
                    prev = w;
                } else {
                    if (len > 0) runs.add(new int[]{len, from, prev});
                    len = 0;
                }
            }
            if (len > 0) runs.add(new int[]{len, from, prev});
            runs.stream()
                    .max(Comparator.<int[]>comparingInt(r -> r[0]).thenComparingInt(r -> r[2]))
                    .ifPresent(r -> out.put(rosterId, new Run(rosterId, type, r[0], r[1], r[2],
                            r[2] == lastWeek && seasonOpen)));
        }
        return out;
    }

    /** Every roster tied at the longest length. Empty when no roster has a run. */
    static List<Run> holders(Map<Integer, Run> longest) {
        int max = longest.values().stream().mapToInt(Run::length).max().orElse(0);
        if (max == 0) return List.of();
        return longest.values().stream()
                .filter(r -> r.length() == max)
                .sorted(Comparator.comparingInt(Run::rosterId))
                .toList();
    }
}
