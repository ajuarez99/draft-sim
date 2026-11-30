package com.ballknowers.draftsim.kalshi;

import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * Optional seconds-resolution poller. Off unless {@code KALSHI_POLL_ENABLED=true} or switched on from the admin page;
 * the page's switch is in memory, so a deploy or restart turns it back to the env default. Stores only price changes:
 * a ticker gets a row when its bid or ask differs from the last row written for it. Sizes ride along on the row but do
 * not trigger one: measured 2026-11-30 on points markets, size-only changes were 129 of 468 rows (28%).
 *
 * <p>Volume, measured the same evening: ~470 price changes in 50 s on the points series alone, so a whole night across
 * seven series is millions of rows. Hence the auto-stop after {@code maxHours} and the retention prune on every start.
 */
@Component
public class KalshiPoller {

    private static final Logger log = LoggerFactory.getLogger(KalshiPoller.class);

    public static final int MIN_INTERVAL_SECONDS = 5;
    public static final int MAX_INTERVAL_SECONDS = 300;
    /** Auto-stop bounds. ARBITRARY: hand-set so a forgotten poller can't run all week. */
    public static final int DEFAULT_MAX_HOURS = 6;
    public static final int MAX_MAX_HOURS = 24;
    /** Quote rows older than this are deleted on every start. ARBITRARY: the handoff's two-week collection window. */
    public static final int RETENTION_DAYS = 14;

    private final KalshiClient client;
    private final KalshiRepository repo;
    private final boolean enabledAtStart;

    private final ScheduledExecutorService exec = Executors.newSingleThreadScheduledExecutor(
            Thread.ofPlatform().daemon().name("kalshi-poller").factory());

    // Guarded by `this`.
    private ScheduledFuture<?> task;
    private int intervalSeconds;
    private List<String> series;
    private final Map<String, Key> lastWritten = new HashMap<>();
    private Instant startedAt;
    private Instant stopsAt;
    private String stoppedReason;
    private long rowsPruned;
    private long runId;
    private Instant lastPollAt;
    private String lastError;
    private int lastMarketCount;
    private long rowsWrittenSinceStart;

    /** What makes a quote row "changed". */
    record Key(BigDecimal bid, BigDecimal ask) {
        static Key of(KalshiClient.Market m) {
            return new Key(norm(m.yesBid()), norm(m.yesAsk()));
        }

        private static BigDecimal norm(BigDecimal b) {
            return b == null ? null : b.stripTrailingZeros();
        }
    }

    public record Status(boolean running, int intervalSeconds, List<String> series, Instant startedAt, Instant stopsAt,
                         String stoppedReason, Instant lastPollAt, String lastError, int lastMarketCount,
                         long rowsWrittenSinceStart, long rowsPrunedAtStart) {}

    public KalshiPoller(KalshiClient client, KalshiRepository repo,
                        @Value("${draftsim.kalshi.poll.enabled:${KALSHI_POLL_ENABLED:false}}") boolean enabledAtStart,
                        @Value("${draftsim.kalshi.poll.interval-seconds:15}") int intervalSeconds) {
        this.client = client;
        this.repo = repo;
        this.enabledAtStart = enabledAtStart;
        this.intervalSeconds = clampInterval(intervalSeconds);
        this.series = KalshiClient.NBA_PROP_SERIES;
    }

    @EventListener(ApplicationReadyEvent.class)
    void startIfConfigured() {
        if (enabledAtStart) start(intervalSeconds, series, DEFAULT_MAX_HOURS);
    }

    static int clampInterval(int s) {
        return Math.max(MIN_INTERVAL_SECONDS, Math.min(MAX_INTERVAL_SECONDS, s));
    }

    public synchronized Status start(int interval, List<String> wanted, int maxHours) {
        stopLocked();
        // Kalshi's clock, not ours (CR-03): these stamps are compared with Kalshi's trade times.
        Instant now = client.now();
        stopsAt = now.plus(java.time.Duration.ofHours(Math.max(1, Math.min(MAX_MAX_HOURS, maxHours))));
        stoppedReason = null;
        intervalSeconds = clampInterval(interval);
        series = wanted == null || wanted.isEmpty() ? KalshiClient.NBA_PROP_SERIES : List.copyOf(wanted);
        lastWritten.clear(); // the first poll after a start writes every market: the baseline
        startedAt = now;
        rowsWrittenSinceStart = 0;
        rowsPruned = 0;
        lastError = null;
        runId = repo.startPollRun(now);
        // The retention delete runs on the poller thread, not the request holding this lock (CR-13).
        Instant cutoff = now.minus(java.time.Duration.ofDays(RETENTION_DAYS));
        exec.execute(() -> {
            try {
                long n = repo.pruneQuotesBefore(cutoff);
                synchronized (this) {
                    rowsPruned = n;
                }
            } catch (RuntimeException e) {
                log.warn("Kalshi quote prune failed: {}", e.getMessage());
            }
        });
        task = exec.scheduleWithFixedDelay(this::pollSafely, 0, intervalSeconds, TimeUnit.SECONDS);
        log.info("Kalshi poller started: {} every {}s", series, intervalSeconds);
        return statusLocked();
    }

    public synchronized Status stop() {
        if (task != null) stoppedReason = "stopped from the page";
        stopLocked();
        return statusLocked();
    }

    private void stopLocked() {
        if (task != null) {
            task.cancel(false);
            task = null;
            log.info("Kalshi poller stopped");
        }
    }

    public synchronized Status status() {
        return statusLocked();
    }

    private Status statusLocked() {
        return new Status(task != null, intervalSeconds, series, startedAt, task != null ? stopsAt : null, stoppedReason,
                lastPollAt, lastError, lastMarketCount, rowsWrittenSinceStart, rowsPruned);
    }

    private void pollSafely() {
        try {
            pollOnce();
        } catch (RuntimeException e) {
            synchronized (this) {
                lastError = e.getMessage();
            }
            log.warn("Kalshi poll failed: {}", e.getMessage());
        }
    }

    /** One pass: fetch every watched series, write the markets whose quote changed. Package-private for tests. */
    void pollOnce() {
        List<String> watch;
        long run;
        synchronized (this) {
            if (task == null) return; // stopped between scheduling and running
            if (stopsAt != null && client.now().isAfter(stopsAt)) {
                stoppedReason = "auto-stopped after its time limit";
                stopLocked();
                return;
            }
            watch = series;
            run = runId;
        }
        List<KalshiClient.Market> all = new ArrayList<>();
        List<String> failures = new ArrayList<>();
        for (String s : watch) {
            try {
                all.addAll(client.openMarketsFresh(s));
            } catch (RuntimeException e) {
                failures.add(s + ": " + e.getMessage());
            }
        }
        // Stamped after the fetch, by Kalshi's clock: the quote is as of when Kalshi answered.
        Instant ts = client.now();
        List<KalshiClient.Market> changed;
        synchronized (this) {
            if (task == null || run != runId) return; // stopped or restarted while fetching: don't write into the new run
            changed = changedSince(all, lastWritten);
        }
        repo.insertQuotes(ts, changed);
        // Only a clean pass extends coverage: a failed series has no quotes for this tick.
        if (failures.isEmpty()) repo.notePoll(run, ts);
        synchronized (this) {
            for (KalshiClient.Market m : changed) lastWritten.put(m.ticker(), Key.of(m));
            // Settled markets leave the open list; forget them so the map doesn't grow all season. Only on a clean
            // pass: a failed series would otherwise look like all its markets closed.
            if (failures.isEmpty()) {
                var open = new java.util.HashSet<String>();
                for (KalshiClient.Market m : all) open.add(m.ticker());
                lastWritten.keySet().retainAll(open);
            }
            lastPollAt = ts;
            lastMarketCount = all.size();
            rowsWrittenSinceStart += changed.size();
            lastError = failures.isEmpty() ? null : String.join("; ", failures);
        }
    }

    /** The markets whose quote key differs from the last written one (every market the first time). */
    static List<KalshiClient.Market> changedSince(List<KalshiClient.Market> markets, Map<String, Key> last) {
        List<KalshiClient.Market> out = new ArrayList<>();
        for (KalshiClient.Market m : markets) {
            if (!Objects.equals(last.get(m.ticker()), Key.of(m))) out.add(m);
        }
        return out;
    }

    @PreDestroy
    void shutdown() {
        exec.shutdownNow();
    }
}
