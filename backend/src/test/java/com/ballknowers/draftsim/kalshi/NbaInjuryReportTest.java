package com.ballknowers.draftsim.kalshi;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** The committed real report, 2026-12-02 6:30 PM. Expected values were read off {@code pdftotext -table} of this file. */
class NbaInjuryReportTest {

    static byte[] pdf;
    static NbaInjuryReport report;

    @BeforeAll
    static void load() throws IOException {
        pdf = Files.readAllBytes(Path.of("src/test/resources/kalshi/Injury-Report_2026-12-02_06_30PM.pdf"));
        report = NbaInjuryReport.parse(pdf);
    }

    private static NbaInjuryReport.Row row(String player) {
        List<NbaInjuryReport.Row> m = report.rows().stream().filter(r -> r.player().equals(player)).toList();
        assertEquals(1, m.size(), player);
        return m.get(0);
    }

    @Test
    void reportTimeAndCounts() {
        assertEquals(LocalDateTime.of(2026, 12, 2, 18, 30), report.reportAt());
        assertEquals(125, report.rows().size());
        assertEquals(Set.of(new NbaInjuryReport.NotSubmitted(LocalDate.of(2026, 12, 3), "UTA"), new NbaInjuryReport.NotSubmitted(LocalDate.of(2026, 12, 3), "POR")),
                Set.copyOf(report.notSubmitted()));
    }

    @Test
    void gamesAndDates() {
        LocalDate d2 = LocalDate.of(2026, 12, 2), d3 = LocalDate.of(2026, 12, 3);
        Set<String> tonight = report.rows().stream().filter(r -> d2.equals(r.gameDate())).map(NbaInjuryReport.Row::matchup)
                .collect(Collectors.toSet());
        assertEquals(11, tonight.size(), tonight.toString());
        Set<String> tomorrow = report.rows().stream().filter(r -> d3.equals(r.gameDate())).map(NbaInjuryReport.Row::matchup)
                .collect(Collectors.toSet());
        assertTrue(tomorrow.containsAll(Set.of("WAS@MIA", "CLE@CHI")), tomorrow.toString());
        assertTrue(report.rows().stream().noneMatch(r -> r.gameDate() == null || r.team() == null || r.matchup() == null));
    }

    @Test
    void spotRows() {
        NbaInjuryReport.Row braun = row("Christian Braun");
        assertEquals("DEN", braun.team());
        assertEquals("DEN@PHI", braun.matchup());
        assertEquals("Questionable", braun.status());
        assertEquals("Injury/Illness - Illness", braun.reason());

        assertEquals("Out", row("Joel Embiid").status());
        assertEquals("PHI", row("Joel Embiid").team());
        assertEquals("Injury/Illness - Right Foot Plantar Fascia Injury Management", row("Joel Embiid").reason());

        NbaInjuryReport.Row gg = row("GG Jackson");
        assertEquals("MEM", gg.team());
        assertEquals("Out", gg.status());
        assertEquals("Injury/Illness - Left 5th Metatarsal Fracture", gg.reason());

        assertEquals("DET", row("Cade Cunningham").team());
        assertEquals("Out", row("Cade Cunningham").status());
        assertEquals("NOP", row("Trey Murphy III").team());
        assertEquals("Probable", row("Trey Murphy III").status());

        NbaInjuryReport.Row barnes = row("Scottie Barnes");
        assertEquals("TOR", barnes.team());
        assertEquals("TOR@SAS", barnes.matchup());
        assertEquals("Questionable", barnes.status());
        assertEquals("Injury/Illness - Right Knee Soreness", barnes.reason());

        NbaInjuryReport.Row gia = row("Giannis Antetokounmpo");
        assertEquals("MIA", gia.team());
        assertEquals(LocalDate.of(2026, 12, 3), gia.gameDate());
        assertEquals("Available", gia.status());
        assertEquals("Scotty Pippen Jr.", row("Scotty Pippen Jr.").player());
    }

    private static NbaInjuryReport load(String name) throws IOException {
        return NbaInjuryReport.parse(Files.readAllBytes(Path.of("src/test/resources/kalshi/" + name)));
    }

    private static NbaInjuryReport.Row rowIn(NbaInjuryReport r, String player) {
        return r.rows().stream().filter(x -> x.player().equals(player)).findFirst().orElseThrow();
    }

    /** Regression (review B2): a reason that wraps over a page break belongs to the previous page's last row. */
    @Test
    void aReasonWrappedOverAPageBreakGoesToItsOwner() throws IOException {
        NbaInjuryReport seven = load("Injury-Report_2026-12-02_07_00PM.pdf");
        // pdftotext -table: page 6 ends "Simmons, Ben  Out  Injury/Illness - Right Achilles Tendon", page 7 starts with
        // "Repair / Surgery" above "Green, Jalen  Questionable  Injury/Illness - Illness".
        assertEquals("Injury/Illness - Right Achilles Tendon Repair / Surgery", rowIn(seven, "Ben Simmons").reason());
        assertEquals("Injury/Illness - Illness", rowIn(seven, "Jalen Green").reason());
        NbaInjuryReport six = load("Injury-Report_2026-12-02_06_00AM.pdf");
        assertEquals("Injury/Illness - Left Knee Injury Management", rowIn(six, "Jonathan Isaac").reason());
        assertEquals("Injury/Illness - Left Ankle injury recovery", rowIn(six, "Izaiyah Nelson").reason());
        for (NbaInjuryReport r : List.of(seven, six, report)) {
            for (NbaInjuryReport.Row row : r.rows()) {
                assertTrue(row.reason().matches("^(Injury/Illness|G League|Not With Team|Concussion Protocol|Personal Reasons|Return to Competition|League Suspension|Coach|-).*"),
                        row.player() + ": " + row.reason());
            }
        }
    }

    @Test
    void aReportAfterTheRolloverHasNoRowsForTheNight() throws IOException {
        NbaInjuryReport after = load("Injury-Report_2026-12-03_10_00AM.pdf");
        assertTrue(after.rows().stream().noneMatch(r -> LocalDate.of(2026, 12, 2).equals(r.gameDate())));
    }

    @Test
    void displayNameHandlesTheOlderCommaSuffixFormat() {
        assertEquals("Ernest Udeh Jr.", NbaInjuryReport.displayName("Udeh, Jr., Ernest"));
        assertEquals("Ernest Udeh Jr.", NbaInjuryReport.displayName("Udeh Jr., Ernest"));
        assertEquals(NbaInjuryReport.nameKey("Ernest Udeh Jr."), NbaInjuryReport.nameKey("Ernest Udeh"));
    }

    @Test
    void displayNameMovesTheSuffix() {
        assertEquals("DaRon Holmes II", NbaInjuryReport.displayName("Holmes II, DaRon"));
        assertEquals("Scotty Pippen Jr.", NbaInjuryReport.displayName("Pippen Jr., Scotty"));
    }
}
