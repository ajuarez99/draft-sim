package com.ballknowers.draftsim.kalshi;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.Supplier;

/** Reads a night's reports and assembles what {@code /official-report} serves. */
@Service
public class NbaOfficialReport {

    /** A night's reports run from 06:00 ET to the next day's 03:00 ET (matches the page's 6 AM night boundary). */
    static final LocalTime FIRST_SLOT = LocalTime.of(6, 0);
    static final LocalTime LAST_SLOT_NEXT_DAY = LocalTime.of(3, 0);

    /**
     * {@code missing}: slots the CDN has no report for (403/404). {@code failed}: slots that errored (timeout, 5xx, an
     * unreadable PDF). {@code latest}: each player's last-seen row for the night across all reports read.
     * {@code notSubmitted}: the night's teams still not filed in the last report that covers the night.
     */
    public record Response(LocalDate date, List<InjuryReportDiff.Change> changes, List<InjuryReportDiff.Listed> latest,
                           int reportsRead, Instant firstReportAt, Instant lastReportAt, int missing, int failed,
                           List<String> notSubmitted) {}

    /** Every slot failed or was missing. */
    public static class Unavailable extends RuntimeException {
        public Unavailable(String message) {
            super(message);
        }
    }

    private final NbaInjuryReportClient client;
    private final Supplier<Instant> clock;

    @Autowired
    public NbaOfficialReport(NbaInjuryReportClient client, KalshiClient kalshi) {
        this(client, kalshi::now);
    }

    NbaOfficialReport(NbaInjuryReportClient client, Supplier<Instant> clock) {
        this.client = client;
        this.clock = clock;
    }

    public Response forNight(LocalDate night) {
        Instant now = clock.get();
        LocalDateTime nowEt = now.atZone(InjuryReportDiff.ET).toLocalDateTime();
        LocalDateTime end = night.plusDays(1).atTime(LAST_SLOT_NEXT_DAY);
        if (nowEt.isBefore(end)) end = nowEt;
        // Slots are Eastern wall-clock times, so the autumn fall-back hour (01:00-01:45 twice) is read once.
        List<LocalDateTime> slots = new ArrayList<>();
        for (LocalDateTime s = night.atTime(FIRST_SLOT); !s.isAfter(end); s = s.plusMinutes(15)) slots.add(s);

        List<Optional<NbaInjuryReport>> got = new ArrayList<>();
        int failed = 0;
        try (ExecutorService ex = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Future<Optional<NbaInjuryReport>>> futures = new ArrayList<>();
            // The client caps concurrent downloads (all requests share the cap) and joins duplicate slot requests.
            for (LocalDateTime s : slots) futures.add(ex.submit(() -> client.fetch(s, now)));
            for (Future<Optional<NbaInjuryReport>> f : futures) {
                try {
                    got.add(f.get());
                } catch (ExecutionException e) {
                    failed++;
                    got.add(Optional.empty());
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new Unavailable("interrupted");
                }
            }
        }
        List<NbaInjuryReport> reports = got.stream().flatMap(Optional::stream).toList();
        int missing = slots.size() - reports.size() - failed;
        if (!slots.isEmpty() && reports.isEmpty()) {
            throw new Unavailable(failed > 0 ? "The NBA's report site could not be read (" + failed + " of " + slots.size() + " slots failed)."
                    : "The NBA has no injury reports for that night.");
        }
        if (reports.isEmpty()) return new Response(night, List.of(), List.of(), 0, null, null, 0, 0, List.of());
        NbaInjuryReport first = reports.get(0), last = reports.get(reports.size() - 1);
        return new Response(night, InjuryReportDiff.changes(reports, night), InjuryReportDiff.latest(reports, night), reports.size(),
                InjuryReportDiff.instant(first.reportAt()), InjuryReportDiff.instant(last.reportAt()), missing, failed,
                InjuryReportDiff.notSubmitted(reports, night));
    }
}
