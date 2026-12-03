package com.ballknowers.draftsim.kalshi;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** The endpoint's assembly with fake HTTP: the fixture serves 6:30 PM on 12-02, 403 for 6:45, a 500 for 7:00. */
class NbaOfficialReportTest {

    static final LocalDate NIGHT = LocalDate.of(2026, 12, 2);
    static final Instant NOW = LocalDateTime.of(2026, 12, 2, 19, 10).atZone(ZoneId.of("America/New_York")).toInstant();

    static byte[] pdf() throws IOException {
        return Files.readAllBytes(Path.of("src/test/resources/kalshi/Injury-Report_2026-12-02_06_30PM.pdf"));
    }

    @Test
    void countsReadAndMissing() throws IOException {
        byte[] pdf = pdf();
        var client = new NbaInjuryReportClient(uri -> uri.toString().endsWith("_06_30PM.pdf")
                ? new NbaInjuryReportClient.Response(200, pdf) : new NbaInjuryReportClient.Response(403, new byte[0]));
        var r = new NbaOfficialReport(client, () -> NOW).forNight(NIGHT);
        // Slots 06:00 AM .. 07:00 PM inclusive (now is 7:10): 53 slots, one report.
        assertEquals(1, r.reportsRead());
        assertEquals(52, r.missing());
        assertEquals(r.firstReportAt(), r.lastReportAt());
        assertTrue(r.changes().isEmpty());
        assertEquals(0, r.failed());
        assertEquals(java.util.List.of(), r.notSubmitted(), "UTA and POR are 12-03 teams, not this night");
        assertTrue(r.latest().stream().anyMatch(l -> l.player().equals("Scottie Barnes") && l.status().equals("Questionable")));
        assertTrue(r.latest().stream().noneMatch(l -> l.player().equals("Giannis Antetokounmpo")), "12-03 rows are another night");
    }

    @Test
    void everySlotFailingIs502Material() {
        var client = new NbaInjuryReportClient(uri -> new NbaInjuryReportClient.Response(500, new byte[0]));
        assertThrows(NbaOfficialReport.Unavailable.class, () -> new NbaOfficialReport(client, () -> NOW).forNight(NIGHT));
    }

    @Test
    void aFailedSlotAmongGoodOnesIsJustMissing() throws IOException {
        byte[] pdf = pdf();
        var client = new NbaInjuryReportClient(uri -> uri.toString().endsWith("_06_30PM.pdf")
                ? new NbaInjuryReportClient.Response(200, pdf) : new NbaInjuryReportClient.Response(500, new byte[0]));
        var r = new NbaOfficialReport(client, () -> NOW).forNight(NIGHT);
        assertEquals(1, r.reportsRead());
        assertEquals(0, r.missing());
        assertEquals(52, r.failed());
    }

    /** Review B1: past the rollover the reports carry no rows for the night; the night's players must survive. */
    @Test
    void aFinishedNightKeepsItsPlayersAndItsNightsNotSubmittedTeams() throws IOException {
        byte[] six30 = pdf();
        byte[] after = Files.readAllBytes(Path.of("src/test/resources/kalshi/Injury-Report_2026-12-03_10_00AM.pdf"));
        var client = new NbaInjuryReportClient(uri -> {
            String u = uri.toString();
            if (u.contains("2026-12-02_06_30PM")) return new NbaInjuryReportClient.Response(200, six30);
            if (u.contains("2026-12-03_")) return new NbaInjuryReportClient.Response(200, after);
            return new NbaInjuryReportClient.Response(403, new byte[0]);
        });
        Instant later = LocalDateTime.of(2026, 12, 3, 12, 0).atZone(ZoneId.of("America/New_York")).toInstant();
        var r = new NbaOfficialReport(client, () -> later).forNight(NIGHT);
        assertTrue(r.reportsRead() > 1);
        assertTrue(r.latest().stream().anyMatch(l -> l.player().equals("Scottie Barnes") && l.status().equals("Questionable")),
                "Barnes was listed on the 6:30 PM report; the last reports no longer carry the night");
        assertEquals(java.util.List.of(), r.notSubmitted(), "the later reports' not-submitted teams are another night's");
    }

    @Test
    void slotUrlIsTwelveHourPadded() {
        assertEquals(NbaInjuryReportClient.BASE + "Injury-Report_2026-12-02_06_30PM.pdf",
                NbaInjuryReportClient.uri(LocalDateTime.of(2026, 12, 2, 18, 30)).toString());
        assertEquals(NbaInjuryReportClient.BASE + "Injury-Report_2026-12-03_01_00AM.pdf",
                NbaInjuryReportClient.uri(LocalDateTime.of(2026, 12, 3, 1, 0)).toString());
    }
}
