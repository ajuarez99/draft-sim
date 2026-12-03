package com.ballknowers.draftsim.kalshi;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Status changes between consecutive EXISTING reports (claude/kalshi-official-injury-report.md). A missing slot is
 * skipped, not a change: the pair compared is the two reports either side of the gap. Pure: no HTTP, no clock.
 */
public final class InjuryReportDiff {

    static final ZoneId ET = ZoneId.of("America/New_York");

    private InjuryReportDiff() {}

    /**
     * {@code from} is null when the player was not on the previous report; {@code to} is null when he is gone from a
     * report that still lists his team. {@code fromReason} is the reason in the previous report (null when {@code from}
     * is), {@code reason} the one in this report. {@code firstFiling}: he appears because his team's first report of the
     * night came in (it was absent or NOT YET SUBMITTED before), which is a routine filing, not news about him.
     */
    public record Change(String player, String team, String matchup, String from, String to, String reason, String fromReason,
                         boolean firstFiling, Instant reportAt) {}

    /** A player's last-seen row for the night. {@code since}: the report where his current status first appeared. */
    public record Listed(String player, String team, String matchup, String status, String reason, Instant since) {}

    private record Key(String team, String name) {}

    /**
     * @param reports existing reports, oldest first
     * @param night   only rows whose game date is this date count
     */
    public static List<Change> changes(List<NbaInjuryReport> reports, LocalDate night) {
        List<Change> out = new ArrayList<>();
        for (int i = 1; i < reports.size(); i++) {
            NbaInjuryReport prev = reports.get(i - 1), cur = reports.get(i);
            Map<Key, NbaInjuryReport.Row> before = index(prev, night);
            Map<Key, NbaInjuryReport.Row> after = index(cur, night);
            Set<String> teamsBefore = before.keySet().stream().map(Key::team).collect(Collectors.toSet());
            Instant at = instant(cur.reportAt());
            for (var e : after.entrySet()) {
                NbaInjuryReport.Row b = before.get(e.getKey()), a = e.getValue();
                if (b == null) {
                    out.add(new Change(a.player(), a.team(), a.matchup(), null, a.status(), a.reason(), null,
                            !teamsBefore.contains(a.team()), at));
                } else if (!b.status().equals(a.status())) {
                    out.add(new Change(a.player(), a.team(), a.matchup(), b.status(), a.status(), a.reason(), b.reason(), false, at));
                }
            }
            Set<String> teamsListed = after.keySet().stream().map(Key::team).collect(Collectors.toSet());
            for (var e : before.entrySet()) {
                if (after.containsKey(e.getKey()) || !teamsListed.contains(e.getKey().team())) continue;
                NbaInjuryReport.Row b = e.getValue();
                out.add(new Change(b.player(), b.team(), b.matchup(), b.status(), null, b.reason(), b.reason(), false, at));
            }
        }
        out.sort(Comparator.comparing(Change::reportAt).thenComparing(Change::team).thenComparing(Change::player));
        return out;
    }

    /**
     * Each player's LAST-SEEN row for the night across every report read. The final report is no use alone: the NBA
     * stops listing a date's games at the day rollover, so after about 00:15 ET it has no rows for the night.
     */
    public static List<Listed> latest(List<NbaInjuryReport> reports, LocalDate night) {
        Map<Key, Listed> seen = new LinkedHashMap<>();
        for (NbaInjuryReport r : reports) {
            Instant at = instant(r.reportAt());
            for (var e : index(r, night).entrySet()) {
                NbaInjuryReport.Row row = e.getValue();
                Listed old = seen.get(e.getKey());
                Instant since = old != null && old.status().equals(row.status()) ? old.since() : at;
                seen.put(e.getKey(), new Listed(row.player(), row.team(), row.matchup(), row.status(), row.reason(), since));
            }
        }
        return seen.values().stream().sorted(Comparator.comparing(Listed::team).thenComparing(Listed::player)).toList();
    }

    /** Teams not yet submitted for the night, from the last report that still covers the night (rows or a NOT YET SUBMITTED line). */
    public static List<String> notSubmitted(List<NbaInjuryReport> reports, LocalDate night) {
        for (int i = reports.size() - 1; i >= 0; i--) {
            NbaInjuryReport r = reports.get(i);
            List<String> teams = r.notSubmitted().stream().filter(n -> night.equals(n.gameDate())).map(NbaInjuryReport.NotSubmitted::team)
                    .distinct().sorted().toList();
            if (!teams.isEmpty() || r.rows().stream().anyMatch(x -> night.equals(x.gameDate()))) return teams;
        }
        return List.of();
    }

    static Instant instant(LocalDateTime et) {
        return et.atZone(ET).toInstant();
    }

    private static Map<Key, NbaInjuryReport.Row> index(NbaInjuryReport r, LocalDate night) {
        Map<Key, NbaInjuryReport.Row> m = new HashMap<>();
        for (NbaInjuryReport.Row row : r.rows()) {
            if (night.equals(row.gameDate())) m.put(new Key(row.team(), NbaInjuryReport.nameKey(row.player())), row);
        }
        return m;
    }
}
