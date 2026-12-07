package com.ballknowers.draftsim.kalshi;

import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * Logs news by itself: every {@link #TICK_SECONDS} it reads every open NBA prop on Kalshi, keeps only games ESPN says
 * have not tipped off, and hands the snapshot to {@link BurstDetector}. A detection becomes a {@code kalshi_news} row
 * with source {@code auto}, labelled with ESPN's injury note for that player when ESPN has one. Stores nothing else:
 * no quote rows, so it can run all season. ON by default ({@code KALSHI_AUTO_DETECT=false} turns it off; the test JVM
 * turns it off in build.gradle.kts); the page's switch is in memory.
 */
@Component
public class KalshiNewsDetector {

    private static final Logger log = LoggerFactory.getLogger(KalshiNewsDetector.class);

    /** ARBITRARY: hand-set. 7 Kalshi calls + (cached) ESPN per tick. */
    public static final int TICK_SECONDS = 10;

    private final KalshiClient kalshi;
    private final EspnNbaClient espn;
    private final KalshiService service;
    private final boolean enabledAtStart;
    private final BurstDetector detector = new BurstDetector();

    private final ScheduledExecutorService exec = Executors.newSingleThreadScheduledExecutor(
            Thread.ofPlatform().daemon().name("kalshi-news-detector").factory());

    // Guarded by `this`.
    private ScheduledFuture<?> task;
    private Instant lastTickAt;
    private String lastError;
    /** Last tick that got through. lastTickAt is set on failures too, so it can't say whether anything works. */
    private Instant lastOkAt;
    /** First failure of the current run of failed ticks; null while the last tick worked. */
    private Instant failingSince;
    private long failedChecks;
    private List<String> preGameEvents = List.of();
    private List<String> unmatchedKalshiTeams = List.of();
    private int marketsWatched;
    private long detections;
    private Instant lastDetectionAt;

    /**
     * {@code failingSince}/{@code failedChecks}: the current run of failed ticks (null/0 once one works), so the page
     * can tell a blip from a detector that has logged nothing for days (prod, 2026-12-03 to 12-07).
     */
    public record Status(boolean running, int tickSeconds, Instant lastTickAt, Instant lastOkAt, String lastError,
                         Instant failingSince, long failedChecks, List<String> preGameGames,
                         List<String> unmatchedKalshiTeams, int marketsWatched, int tickersTracked, long detections,
                         Instant lastDetectionAt, String windowSeconds, String threshold, int minMarkets, double minShare,
                         long cooldownMinutes) {}

    public KalshiNewsDetector(KalshiClient kalshi, EspnNbaClient espn, KalshiService service,
                              @Value("${draftsim.kalshi.auto-detect.enabled:${KALSHI_AUTO_DETECT:true}}") boolean enabledAtStart) {
        this.kalshi = kalshi;
        this.espn = espn;
        this.service = service;
        this.enabledAtStart = enabledAtStart;
    }

    @EventListener(ApplicationReadyEvent.class)
    void startIfConfigured() {
        if (enabledAtStart) start();
    }

    public synchronized Status start() {
        if (task == null) {
            task = exec.scheduleWithFixedDelay(this::tickSafely, 0, TICK_SECONDS, TimeUnit.SECONDS);
            log.info("Kalshi news detector started");
        }
        return statusLocked();
    }

    public synchronized Status stop() {
        if (task != null) {
            task.cancel(false);
            task = null;
            // Paused time is not failed time: after Resume the alert must count from the first failing check, not from before the pause.
            failingSince = null;
            failedChecks = 0;
            log.info("Kalshi news detector stopped");
        }
        return statusLocked();
    }

    public synchronized Status status() {
        return statusLocked();
    }

    private Status statusLocked() {
        return new Status(task != null, TICK_SECONDS, lastTickAt, lastOkAt, lastError, failingSince, failedChecks, preGameEvents, unmatchedKalshiTeams,
                marketsWatched, detector.tracked(), detections, lastDetectionAt,
                Long.toString(BurstDetector.WINDOW.toSeconds()), BurstDetector.THRESHOLD.toPlainString(),
                BurstDetector.MIN_MARKETS, BurstDetector.MIN_SHARE, BurstDetector.COOLDOWN.toMinutes());
    }

    private void tickSafely() {
        try {
            tick();
        } catch (RuntimeException | IOException e) {
            boolean changed;
            synchronized (this) {
                changed = !java.util.Objects.equals(lastError, e.getMessage());
                lastError = e.getMessage();
                lastTickAt = kalshi.now();
                if (failingSince == null) failingSince = lastTickAt;
                failedChecks++;
            }
            // Only when the error changes: a 10 s tick repeating one refusal filled prod's logs with ~360 lines an hour.
            if (changed) log.warn("Kalshi news detector tick failed: {}", e.getMessage());
        }
    }

    void tick() throws IOException {
        synchronized (this) {
            if (task == null) return;
        }
        Instant now = kalshi.now();
        Map<String, EspnNbaClient.Game> games = espn.games(now);
        List<KalshiClient.Market> all = new ArrayList<>();
        for (String s : KalshiClient.NBA_PROP_SERIES) all.addAll(kalshi.openMarketsFresh(s));
        Instant ts = kalshi.now();

        TreeSet<String> unmatched = new TreeSet<>();
        TreeSet<String> pre = new TreeSet<>();
        int watched = 0;
        for (KalshiClient.Market m : all) {
            EspnNbaClient.Game g = games.get(eventSuffix(m));
            if (g == null) {
                unmatched.add(eventSuffix(m));
            } else if (g.preGame()) {
                pre.add(g.away() + " @ " + g.home());
                watched++;
            }
        }
        // Fail closed: a market whose game ESPN doesn't know is never watched, so a wrong team mapping can't turn into
        // watching a live game.
        List<BurstDetector.Burst> bursts = detector.observe(ts, all, m -> {
            EspnNbaClient.Game g = games.get(eventSuffix(m));
            return g != null && g.preGame();
        });

        for (BurstDetector.Burst b : bursts) {
            String label = espnLabel(b.player(), now);
            String note = note(b, label);
            service.logNews(b.team(), b.player(), note, b.firstMoveAt(), 0, "auto");
            log.info("Kalshi news detector: {}", note);
        }
        synchronized (this) {
            lastTickAt = ts;
            lastOkAt = ts;
            lastError = null;
            failingSince = null;
            failedChecks = 0;
            preGameEvents = List.copyOf(pre);
            unmatchedKalshiTeams = List.copyOf(unmatched);
            marketsWatched = watched;
            if (!bursts.isEmpty()) {
                detections += bursts.size();
                lastDetectionAt = ts;
            }
        }
    }

    /** {@code Auto: Trey Lyles props down: 8 of 18 repriced (5 down, 0 up, 0 widened, 1 flat, 2 pulled). ESPN: Questionable (ankle)}. */
    static String note(BurstDetector.Burst b, String espnLabel) {
        return "Auto: " + b.player() + " props " + b.direction() + ": " + b.moved() + " of " + b.markets()
                + " repriced (" + b.down() + " down, " + b.up() + " up, " + b.widened() + " widened, " + b.flat()
                + " flat, " + b.pulled() + " pulled)"
                + (espnLabel == null ? "" : ". ESPN: " + espnLabel);
    }

    private String espnLabel(String player, Instant now) {
        try {
            EspnNbaClient.Injury i = espn.injuries(now).get(EspnNbaClient.normName(player));
            if (i == null) return null;
            return i.status() + (i.comment().isBlank() ? "" : " (" + i.comment() + ")");
        } catch (IOException | RuntimeException e) {
            return null; // a label is a nice-to-have; never lose the detection over it
        }
    }

    static String eventSuffix(KalshiClient.Market m) {
        String[] p = m.eventTicker().split("-");
        return p.length < 2 ? "" : p[1];
    }

    @PreDestroy
    void shutdown() {
        exec.shutdownNow();
    }
}
