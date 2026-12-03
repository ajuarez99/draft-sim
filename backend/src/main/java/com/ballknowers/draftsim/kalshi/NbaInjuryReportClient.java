package com.ballknowers.draftsim.kalshi;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Semaphore;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/**
 * Downloads and parses the NBA's official injury report PDFs (claude/kalshi-official-injury-report.md). One PDF per
 * 15-minute Eastern slot at ak-static.cms.nba.com. The CDN is not Kalshi, so none of this goes through the Kalshi
 * rate limiter.
 */
@Component
public class NbaInjuryReportClient {

    static final String BASE = "https://ak-static.cms.nba.com/referee/injury/";
    private static final DateTimeFormatter SLOT = DateTimeFormatter.ofPattern("yyyy-MM-dd_hh_mma", Locale.ENGLISH);
    /** Request timeout. ARBITRARY: hand-set; a report is ~100 KB. */
    static final Duration TIMEOUT = Duration.ofSeconds(15);
    /** A 403 for a slot older than this is cached as missing; a newer one may still publish. ARBITRARY. */
    static final Duration MISSING_AFTER = Duration.ofMinutes(45);
    /** Parsed reports kept. ARBITRARY: a night is about 80 slots, so this holds a few nights. */
    static final int CACHE_SLOTS = 400;

    /** The HTTP seam: tests pass fixture bytes. */
    public interface Fetch {
        Response get(URI uri) throws IOException;
    }

    public record Response(int status, byte[] body) {}

    /** Concurrent downloads, across every request. ARBITRARY: polite to the CDN; a cold night is about 85 PDFs. */
    static final int MAX_CONCURRENT = 4;

    /** A settled answer for a slot: a report, a settled absence (both null), or a settled failure. */
    private record Entry(NbaInjuryReport report, String error) {}

    private final Fetch fetch;
    private final Semaphore gate = new Semaphore(MAX_CONCURRENT);
    private final Map<LocalDateTime, CompletableFuture<Entry>> inflight = new ConcurrentHashMap<>();
    private final Map<LocalDateTime, Entry> cache = new LinkedHashMap<>(64, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<LocalDateTime, Entry> e) {
            return size() > CACHE_SLOTS;
        }
    };

    @Autowired
    public NbaInjuryReportClient() {
        this(new HttpFetch());
    }

    NbaInjuryReportClient(Fetch fetch) {
        this.fetch = fetch;
    }

    static URI uri(LocalDateTime slotEt) {
        return URI.create(BASE + "Injury-Report_" + SLOT.format(slotEt) + ".pdf");
    }

    /**
     * One slot's report, empty when the CDN has none (403 or 404). Any other failure throws. A settled answer (a
     * report, a missing slot older than {@link #MISSING_AFTER}, an unreadable PDF older than that) is kept. Requests
     * for a slot already being downloaded wait for that one download. {@code now} decides what is settled.
     */
    public Optional<NbaInjuryReport> fetch(LocalDateTime slotEt, Instant now) throws IOException {
        Entry e;
        synchronized (cache) {
            e = cache.get(slotEt);
        }
        if (e == null) {
            CompletableFuture<Entry> mine = new CompletableFuture<>();
            CompletableFuture<Entry> other = inflight.putIfAbsent(slotEt, mine);
            if (other == null) {
                try {
                    e = load(slotEt, now);
                    mine.complete(e);
                } catch (IOException | RuntimeException ex) {
                    mine.completeExceptionally(ex);
                    throw ex;
                } finally {
                    inflight.remove(slotEt, mine);
                }
            } else {
                try {
                    e = other.get();
                } catch (ExecutionException ex) {
                    if (ex.getCause() instanceof IOException io) throw io;
                    throw new IOException(String.valueOf(ex.getCause()), ex.getCause());
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new IOException("interrupted", ex);
                }
            }
        }
        if (e.error() != null) throw new IOException(e.error());
        return Optional.ofNullable(e.report());
    }

    private Entry load(LocalDateTime slotEt, Instant now) throws IOException {
        boolean settled = InjuryReportDiff.instant(slotEt).plus(MISSING_AFTER).isBefore(now);
        Response res;
        try {
            gate.acquire();
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IOException("interrupted", ex);
        }
        try {
            res = fetch.get(uri(slotEt));
        } finally {
            gate.release();
        }
        Entry out;
        if (res.status() == 200) {
            try {
                out = new Entry(NbaInjuryReport.parse(res.body()), null);
            } catch (IOException | RuntimeException ex) {
                // A corrupt or truncated PDF (or an HTML 200). Kept like a settled 403, so the 30 s poll does not re-download it.
                String msg = "NBA report for " + slotEt + " could not be parsed: " + ex.getMessage();
                if (!settled) throw new IOException(msg, ex);
                out = new Entry(null, msg);
            }
        } else if (res.status() == 403 || res.status() == 404) {
            if (!settled) return new Entry(null, null);
            out = new Entry(null, null);
        } else {
            throw new IOException("NBA report CDN answered " + res.status());
        }
        synchronized (cache) {
            cache.put(slotEt, out);
        }
        return out;
    }

    private static final class HttpFetch implements Fetch {
        private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

        @Override
        public Response get(URI uri) throws IOException {
            HttpRequest req = HttpRequest.newBuilder(uri).timeout(TIMEOUT).header("User-Agent", "Mozilla/5.0 (compatible; client)")
                    .GET().build();
            try {
                HttpResponse<byte[]> res = http.send(req, HttpResponse.BodyHandlers.ofByteArray());
                return new Response(res.statusCode(), res.body());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IOException("interrupted", e);
            }
        }
    }
}
