package com.ballknowers.draftsim.kalshi;

import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class InjuryReportDiffTest {

    static final LocalDate NIGHT = LocalDate.of(2026, 12, 2);

    static NbaInjuryReport report(int h, int m, NbaInjuryReport.Row... rows) {
        return new NbaInjuryReport(LocalDateTime.of(2026, 12, 2, h, m), List.of(rows), List.of());
    }

    static NbaInjuryReport reportNys(int h, int m, List<NbaInjuryReport.NotSubmitted> nys, NbaInjuryReport.Row... rows) {
        return new NbaInjuryReport(LocalDateTime.of(2026, 12, 2, h, m), List.of(rows), nys);
    }

    static NbaInjuryReport.Row row(String player, String team, String status) {
        return new NbaInjuryReport.Row(NIGHT, null, "TOR@SAS", team, player, status, "r-" + status);
    }

    @Test
    void questionableToOutIsOneChange() {
        var a = report(18, 45, row("Scottie Barnes", "TOR", "Questionable"));
        var b = report(19, 0, row("Scottie Barnes", "TOR", "Out"));
        var c = InjuryReportDiff.changes(List.of(a, b), NIGHT);
        assertEquals(1, c.size());
        assertEquals("Questionable", c.get(0).from());
        assertEquals("Out", c.get(0).to());
        assertEquals("r-Questionable", c.get(0).fromReason(), "the reason he had BEFORE, not the new one");
        assertEquals("r-Out", c.get(0).reason());
        assertFalse(c.get(0).firstFiling());
        assertEquals(InjuryReportDiff.instant(b.reportAt()), c.get(0).reportAt());
    }

    @Test
    void firstAppearanceOnAFiledTeamHasNullFromAndIsNews() {
        var a = report(18, 45, row("Other Guy", "TOR", "Out"));
        var b = report(19, 0, row("Other Guy", "TOR", "Out"), row("Scottie Barnes", "TOR", "Out"));
        var c = InjuryReportDiff.changes(List.of(a, b), NIGHT);
        assertEquals(1, c.size());
        assertNull(c.get(0).from());
        assertEquals("Out", c.get(0).to());
        assertFalse(c.get(0).firstFiling(), "his team had already filed, so this is a real addition");
    }

    @Test
    void aTeamsFirstFilingIsFlaggedNotNews() {
        var a = reportNys(12, 0, List.of(new NbaInjuryReport.NotSubmitted(NIGHT, "TOR")), row("A", "SAS", "Out"));
        var b = report(13, 15, row("A", "SAS", "Out"), row("Kawhi Leonard", "TOR", "Out"), row("Scottie Barnes", "TOR", "Questionable"));
        var c = InjuryReportDiff.changes(List.of(a, b), NIGHT);
        assertEquals(2, c.size());
        assertTrue(c.stream().allMatch(InjuryReportDiff.Change::firstFiling));
        assertTrue(c.stream().allMatch(x -> x.from() == null));
    }

    @Test
    void droppingOffAReportThatStillListsTheTeamHasNullTo() {
        var a = report(18, 45, row("A", "TOR", "Out"), row("B", "TOR", "Questionable"));
        var b = report(19, 0, row("A", "TOR", "Out"));
        var c = InjuryReportDiff.changes(List.of(a, b), NIGHT);
        assertEquals(1, c.size());
        assertEquals("B", c.get(0).player());
        assertNull(c.get(0).to());
    }

    @Test
    void droppingWithTheWholeTeamGoneIsNotAChange() {
        var a = report(18, 45, row("A", "TOR", "Out"));
        var b = report(19, 0, row("X", "SAS", "Out"));
        var c = InjuryReportDiff.changes(List.of(a, b), NIGHT);
        assertEquals(1, c.size());
        assertEquals("X", c.get(0).player());
    }

    @Test
    void aSlotGapIsNotAChange() {
        var a = report(18, 30, row("Scottie Barnes", "TOR", "Questionable"));
        var b = report(19, 0, row("Scottie Barnes", "TOR", "Questionable"));
        assertTrue(InjuryReportDiff.changes(List.of(a, b), NIGHT).isEmpty());
    }

    @Test
    void otherNightsRowsAreIgnored() {
        var other = new NbaInjuryReport.Row(NIGHT.plusDays(1), null, "A@B", "TOR", "Scottie Barnes", "Out", "");
        var a = report(18, 45);
        var b = new NbaInjuryReport(LocalDateTime.of(2026, 12, 2, 19, 0), List.of(other), List.of());
        assertTrue(InjuryReportDiff.changes(List.of(a, b), NIGHT).isEmpty());
    }

    @Test
    void aNameFormatChangeMidNightIsNotADropAndAnAdd() {
        var a = new NbaInjuryReport(LocalDateTime.of(2026, 12, 2, 18, 0),
                List.of(row("Jr., Ernest Udeh", "CLE", "Out")), List.of());
        var b = report(18, 15, row("Ernest Udeh Jr.", "CLE", "Out"));
        // "Jr., Ernest Udeh" is the old mis-parse; the key drops the suffix and punctuation, so these are the same player.
        assertTrue(InjuryReportDiff.changes(List.of(a, b), NIGHT).isEmpty());
    }

    // ---- latest and notSubmitted (review B1) ----

    @Test
    void latestKeepsAPlayerListedAllNightAfterTheRolloverReportHasNoRowsForTheNight() {
        var evening = report(23, 45, row("James Harden", "LAC", "Questionable"));
        var after = new NbaInjuryReport(LocalDateTime.of(2026, 12, 3, 0, 15),
                List.of(new NbaInjuryReport.Row(NIGHT.plusDays(1), null, "A@B", "ATL", "Someone", "Out", "r")), List.of());
        var latest = InjuryReportDiff.latest(List.of(evening, after), NIGHT);
        assertEquals(1, latest.size());
        assertEquals("James Harden", latest.get(0).player());
        assertEquals("Questionable", latest.get(0).status());
    }

    @Test
    void latestSinceIsWhereTheCurrentStatusBegan() {
        var a = report(10, 0, row("A", "TOR", "Questionable"));
        var b = report(10, 15, row("A", "TOR", "Questionable"));
        var c = report(10, 30, row("A", "TOR", "Out"));
        var d = report(10, 45, row("A", "TOR", "Out"));
        var latest = InjuryReportDiff.latest(List.of(a, b, c, d), NIGHT);
        assertEquals(InjuryReportDiff.instant(c.reportAt()), latest.get(0).since());
        assertEquals("Out", latest.get(0).status());
    }

    @Test
    void notSubmittedComesFromTheLastReportThatCoversTheNight() {
        var nysTonight = List.of(new NbaInjuryReport.NotSubmitted(NIGHT, "UTA"));
        var covering = reportNys(23, 45, nysTonight, row("A", "TOR", "Out"));
        var after = new NbaInjuryReport(LocalDateTime.of(2026, 12, 3, 0, 15), List.of(),
                List.of(new NbaInjuryReport.NotSubmitted(NIGHT.plusDays(1), "ATL")));
        assertEquals(List.of("UTA"), InjuryReportDiff.notSubmitted(List.of(covering, after), NIGHT));
    }
}
