package com.ballknowers.draftsim.kalshi;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static com.ballknowers.draftsim.kalshi.KalshiService.body;

/**
 * The Kalshi stale-prop watcher's API (claude/kalshi-stale-watch.md). Admin gating is WebConfig's
 * {@code /api/admin/**} interceptor, not a check here. Read-only against Kalshi: nothing here places an order.
 */
@RestController
@RequestMapping("/api/admin/kalshi")
public class AdminKalshiController {

    static final BigDecimal MIN_THRESHOLD = new BigDecimal("0.01");
    static final BigDecimal MAX_THRESHOLD = new BigDecimal("0.50");
    static final int MAX_WINDOW_MINUTES = 180;
    /** Oldest night /official-report accepts. ARBITRARY: the start of the 2025-26 season; older reports were not checked. */
    static final LocalDate OFFICIAL_REPORT_EARLIEST = LocalDate.of(2025, 10, 1);

    private final KalshiService service;
    private final KalshiPoller poller;
    private final KalshiRepository repo;
    private final KalshiClient client;
    private final KalshiNewsDetector detector;
    private final KalshiContext context;
    private final NbaOfficialReport officialReport;

    public AdminKalshiController(KalshiService service, KalshiPoller poller, KalshiRepository repo, KalshiClient client,
                                 KalshiNewsDetector detector, KalshiContext context, NbaOfficialReport officialReport) {
        this.officialReport = officialReport;
        this.detector = detector;
        this.context = context;
        this.service = service;
        this.poller = poller;
        this.repo = repo;
        this.client = client;
    }

    @GetMapping("/status")
    public Map<String, Object> status() {
        KalshiRepository.QuoteStats q = repo.quoteStats();
        return body("poller", poller.status(), "detector", detector.status(),
                "quotesStored", q.rows(), "firstQuoteAt", q.first(), "lastQuoteAt", q.last(),
                "series", KalshiClient.NBA_PROP_SERIES, "kalshiClockOffsetSeconds", client.clockOffsetSeconds(),
                "defaultThreshold", new BigDecimal("0.03"), "defaultWindowMinutes", 30,
                "retentionDays", KalshiPoller.RETENTION_DAYS, "staleTolerance", StaleAnalysis.STALE_TOLERANCE, "takerFeeRate", StaleAnalysis.TAKER_FEE_RATE);
    }

    public record PollerRequest(Boolean running, Integer intervalSeconds, List<String> series, Integer maxHours) {}

    @PostMapping("/poller")
    public ResponseEntity<?> poller(@RequestBody PollerRequest req) {
        if (req == null || req.running() == null) return bad("bad_request", "running is required");
        if (!req.running()) return ResponseEntity.ok(poller.stop());
        List<String> series = req.series() == null ? List.of() : req.series();
        for (String s : series) {
            if (!KalshiClient.NBA_PROP_SERIES.contains(s)) return bad("bad_series", "unknown series " + s);
        }
        int interval = req.intervalSeconds() == null ? 15 : req.intervalSeconds();
        int maxHours = req.maxHours() == null ? KalshiPoller.DEFAULT_MAX_HOURS : req.maxHours();
        return ResponseEntity.ok(poller.start(interval, series, maxHours));
    }

    public record DetectorRequest(Boolean running) {}

    /** Pauses or resumes the automatic news detector. In memory: a restart goes back to KALSHI_AUTO_DETECT. */
    @PostMapping("/detector")
    public ResponseEntity<?> detector(@RequestBody DetectorRequest req) {
        if (req == null || req.running() == null) return bad("bad_request", "running is required");
        return ResponseEntity.ok(req.running() ? detector.start() : detector.stop());
    }

    @GetMapping("/games")
    public List<KalshiService.Game> games() {
        return service.openGames();
    }

    @GetMapping("/props")
    public ResponseEntity<?> props(@RequestParam String team, @RequestParam(required = false) String player) {
        String t = normTeam(team);
        if (t == null) return bad("bad_team", "team must be a 2-4 letter code");
        return ResponseEntity.ok(service.teamMarkets(t, player).stream().map(KalshiService.Prop::of).toList());
    }

    @GetMapping("/news")
    public List<KalshiRepository.News> news() {
        return service.news();
    }

    /**
     * {@code at} is optional ISO-8601 ({@code 2026-11-30T21:04:00Z}). Without it the time is Kalshi's now minus
     * {@code minutesAgo} (0-180): the page sends minutes, never a time from the browser's clock (CR-03).
     */
    public record NewsRequest(String team, String player, String note, String at, Integer minutesAgo) {}

    @PostMapping("/news")
    public ResponseEntity<?> logNews(@RequestBody NewsRequest req) {
        if (req == null) return bad("bad_request", "body required");
        String t = normTeam(req.team());
        if (t == null) return bad("bad_team", "team must be a 2-4 letter code");
        Instant at = null;
        if (req.at() != null && !req.at().isBlank()) {
            try {
                at = Instant.parse(req.at().trim());
            } catch (DateTimeParseException e) {
                return bad("bad_time", "at must be an ISO-8601 instant");
            }
            if (at.isAfter(client.now().plusSeconds(60))) return bad("bad_time", "at is in the future");
        }
        int minutesAgo = req.minutesAgo() == null ? 0 : req.minutesAgo();
        if (minutesAgo < 0 || minutesAgo > 180) return bad("bad_time", "minutesAgo must be 0-180");
        String note = req.note() == null ? "" : req.note();
        if (note.length() > 500) return bad("bad_note", "note is limited to 500 characters");
        String player = req.player();
        if (player != null && player.length() > 80) return bad("bad_player", "player is limited to 80 characters");
        return ResponseEntity.status(HttpStatus.CREATED).body(service.logNews(t, player, note, at, minutesAgo, "manual"));
    }

    @DeleteMapping("/news/{id}")
    public ResponseEntity<?> deleteNews(@PathVariable long id) {
        return service.deleteNews(id) ? ResponseEntity.noContent().build()
                : ResponseEntity.status(HttpStatus.NOT_FOUND).body(body("code", "not_found", "message", "no such news"));
    }

    @GetMapping("/news/{id}/report")
    public ResponseEntity<?> report(@PathVariable long id,
                                    @RequestParam(defaultValue = "0.03") BigDecimal threshold,
                                    @RequestParam(defaultValue = "30") int windowMinutes,
                                    @RequestParam(defaultValue = "false") boolean allSeries) {
        if (threshold.compareTo(MIN_THRESHOLD) < 0 || threshold.compareTo(MAX_THRESHOLD) > 0) {
            return bad("bad_threshold", "threshold must be between 0.01 and 0.50 dollars");
        }
        if (windowMinutes < 1 || windowMinutes > MAX_WINDOW_MINUTES) {
            return bad("bad_window", "windowMinutes must be 1-" + MAX_WINDOW_MINUTES);
        }
        // 200 + Report when finished; 202 + progress while a background job builds it (the client polls this URL).
        return service.reportOrJob(id, threshold, windowMinutes, allSeries)
                .<ResponseEntity<?>>map(s -> s.report() != null ? ResponseEntity.ok(s.report())
                        : ResponseEntity.status(HttpStatus.ACCEPTED).body(s.progressBody()))
                .orElseGet(() -> ResponseEntity.status(HttpStatus.NOT_FOUND).body(body("code", "not_found", "message", "no such news")));
    }

    /** Most tickers one settlements call accepts. 200 tickers already made a ~7.6 KB URL (Tomcat refuses past 8 KB), so 100. */
    static final int MAX_SETTLEMENT_TICKERS = 100;

    /** How each market settled (or that it hasn't yet), for the what-if bets held to the end. Comma-separated tickers. */
    @GetMapping("/settlements")
    public ResponseEntity<?> settlements(@RequestParam String tickers) {
        List<String> list = java.util.Arrays.stream(tickers.split(","))
                .map(String::trim).filter(t -> !t.isEmpty()).distinct().toList();
        if (list.isEmpty()) return bad("bad_tickers", "tickers is required");
        if (list.size() > MAX_SETTLEMENT_TICKERS) return bad("bad_tickers", "at most " + MAX_SETTLEMENT_TICKERS + " tickers");
        if (list.stream().anyMatch(t -> t.length() > 100 || !t.matches("[A-Za-z0-9._-]+"))) {
            return bad("bad_tickers", "tickers must be Kalshi market tickers");
        }
        return ResponseEntity.ok(service.settlements(list));
    }

    /** What each of the event's lines was worth each minute until it settled: the held bet's graph. */
    @GetMapping("/news/{id}/hold-path")
    public ResponseEntity<?> holdPath(@PathVariable long id, @RequestParam(defaultValue = "false") boolean allSeries) {
        return service.holdPath(id, allSeries)
                .<ResponseEntity<?>>map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.status(HttpStatus.NOT_FOUND).body(body("code", "not_found", "message", "no such news")));
    }

    /** One market's bid/ask around the news, for the chart under a moved row. */
    @GetMapping("/news/{id}/prices")
    public ResponseEntity<?> prices(@PathVariable long id, @RequestParam String ticker,
                                    @RequestParam(defaultValue = "0.03") BigDecimal threshold,
                                    @RequestParam(defaultValue = "30") int windowMinutes) {
        if (threshold.compareTo(MIN_THRESHOLD) < 0 || threshold.compareTo(MAX_THRESHOLD) > 0) {
            return bad("bad_threshold", "threshold must be between 0.01 and 0.50 dollars");
        }
        if (windowMinutes < 1 || windowMinutes > MAX_WINDOW_MINUTES) {
            return bad("bad_window", "windowMinutes must be 1-" + MAX_WINDOW_MINUTES);
        }
        String t = ticker == null ? "" : ticker.trim();
        if (t.isEmpty() || t.length() > 100) return bad("bad_ticker", "ticker is required");
        return service.priceSeries(id, t, threshold, windowMinutes)
                .<ResponseEntity<?>>map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.status(HttpStatus.NOT_FOUND)
                        .body(body("code", "not_found", "message", "no such news, or that ticker is not one of its markets")));
    }

    /** ESPN's games, injuries and headlines for one night (Eastern date; default tonight by Kalshi's clock). */
    @GetMapping("/context")
    public ResponseEntity<?> context(@RequestParam(required = false) String date) {
        LocalDate d;
        if (date == null || date.isBlank()) {
            d = context.tonight();
        } else {
            try {
                d = LocalDate.parse(date.trim());
            } catch (DateTimeParseException e) {
                return bad("bad_date", "date must be YYYY-MM-DD");
            }
        }
        return ResponseEntity.ok(context.context(d));
    }

    /** The NBA's official injury reports for one night: status changes and the last listing. Separate from /context: a cold night reads ~80 PDFs. */
    @GetMapping("/official-report")
    public ResponseEntity<?> officialReport(@RequestParam(required = false) String date) {
        LocalDate d;
        if (date == null || date.isBlank()) {
            d = context.tonight();
        } else {
            try {
                d = LocalDate.parse(date.trim());
            } catch (DateTimeParseException e) {
                return bad("bad_date", "date must be YYYY-MM-DD");
            }
        }
        // Not before the first season the NBA's report archive is known to cover, and not past tomorrow: each date is ~85 downloads.
        if (d.isBefore(OFFICIAL_REPORT_EARLIEST) || d.isAfter(context.tonight().plusDays(1))) {
            return bad("bad_date", "date must be from " + OFFICIAL_REPORT_EARLIEST + " to tomorrow");
        }
        try {
            return ResponseEntity.ok(officialReport.forNight(d));
        } catch (NbaOfficialReport.Unavailable e) {
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY).body(body("code", "nba_report_unavailable", "message", e.getMessage()));
        }
    }

    @ExceptionHandler(KalshiClient.KalshiException.class)
    public ResponseEntity<?> kalshiDown(KalshiClient.KalshiException e) {
        return ResponseEntity.status(HttpStatus.BAD_GATEWAY).body(body("code", "kalshi_unavailable", "message", e.getMessage()));
    }

    static String normTeam(String team) {
        if (team == null) return null;
        String t = team.trim().toUpperCase(Locale.ROOT);
        return t.matches("[A-Z]{2,4}") ? t : null;
    }

    private static ResponseEntity<?> bad(String code, String message) {
        return ResponseEntity.badRequest().body(body("code", code, "message", message));
    }
}
