package com.ballknowers.draftsim.kalshi;

import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.Semaphore;

/** Logging news and building the stale-quote report for it (claude/kalshi-stale-watch.md). */
@Service
public class KalshiService {

    /** Concurrent Kalshi calls while building one report. ARBITRARY: hand-set to stay well under public rate limits. */
    static final int REPORT_CONCURRENCY = 4;
    /** Cap on markets per report, so a team-wide all-series report can't fire hundreds of calls. ARBITRARY. */
    static final int MAX_REPORT_MARKETS = 80;
    /**
     * How far before the news to look for the pre-news quote. Kalshi returns a candle only for a minute in which
     * something changed, so a quiet market's last candle can be hours old (code review CR-02). ARBITRARY: 6 hours.
     */
    static final long PRE_QUOTE_LOOKBACK_SECONDS = 6 * 3600;
    /** How recent the last poll must be to count as covering a window that is still open. ARBITRARY: hand-set. */
    static final long OPEN_WINDOW_POLL_SLACK_SECONDS = 60;
    private static final int MAX_CACHED_REPORTS = 200;

    private final KalshiClient client;
    private final KalshiRepository repo;
    private final Map<String, Report> reportCache = new ConcurrentHashMap<>();

    public KalshiService(KalshiClient client, KalshiRepository repo) {
        this.client = client;
        this.repo = repo;
    }

    // ---- games & current props --------------------------------------------------------------

    public record Game(String eventSuffix, String away, String home) {}

    /** Games with open points props today-ish, from the points series' event tickers (…-26NOV30DENDET). */
    public List<Game> openGames() {
        Map<String, Game> games = new TreeMap<>();
        for (KalshiClient.Market m : client.openMarkets("KXNBAPTS")) {
            String[] parts = m.eventTicker().split("-");
            if (parts.length < 2 || parts[1].length() < 6) continue;
            String suffix = parts[1];
            String teams = suffix.substring(suffix.length() - 6);
            games.putIfAbsent(suffix, new Game(suffix, teams.substring(0, 3), teams.substring(3)));
        }
        return List.copyOf(games.values());
    }

    public record Prop(String ticker, String series, String label, BigDecimal yesBid, BigDecimal yesAsk,
                       BigDecimal yesBidSize, BigDecimal yesAskSize, BigDecimal lastPrice, BigDecimal volume) {
        static Prop of(KalshiClient.Market m) {
            return new Prop(m.ticker(), m.series(), m.label(), m.yesBid(), m.yesAsk(), m.yesBidSize(), m.yesAskSize(),
                    m.lastPrice(), m.volume());
        }
    }

    /** The open markets whose PLAYER is on {@code team}, across all watched series; optional label substring. */
    public List<KalshiClient.Market> teamMarkets(String team, String player) {
        List<KalshiClient.Market> out = new ArrayList<>();
        for (String s : KalshiClient.NBA_PROP_SERIES) {
            for (KalshiClient.Market m : client.openMarkets(s)) {
                if (team.equals(m.playerTeam()) && labelMatches(m.label(), player)) out.add(m);
            }
        }
        out.sort(Comparator.comparing(KalshiClient.Market::label).thenComparing(KalshiClient.Market::series));
        return out;
    }

    static boolean labelMatches(String label, String player) {
        return player == null || player.isBlank()
                || label.toLowerCase(Locale.ROOT).contains(player.trim().toLowerCase(Locale.ROOT));
    }

    // ---- news -------------------------------------------------------------------------------

    public record Logged(KalshiRepository.News news, List<Prop> props, int marketsStored) {}

    /**
     * Records the news and the team's open markets as they stand right now (all series, all players). {@code at} wins
     * when given; otherwise the time is Kalshi's now minus {@code minutesAgo}. Never the JVM or browser clock: both
     * were 99 minutes slow on the machine this was built on (CR-03).
     */
    public Logged logNews(String team, String player, String note, Instant at, int minutesAgo, String source) {
        Instant ts = at != null ? at : client.now().minusSeconds(minutesAgo * 60L);
        List<KalshiClient.Market> teamAll = teamMarkets(team, null);
        KalshiRepository.News news = repo.insertNews(ts, team, blankToNull(player), note == null ? "" : note.trim(), source);
        repo.insertNewsMarkets(news.id(), teamAll);
        List<Prop> shown = teamAll.stream().filter(m -> labelMatches(m.label(), player)).map(Prop::of).toList();
        return new Logged(news, shown, teamAll.size());
    }

    public List<KalshiRepository.News> news() {
        return repo.listNews(500);
    }

    public boolean deleteNews(long id) {
        reportCache.keySet().removeIf(k -> k.startsWith(id + "|"));
        return repo.deleteNews(id);
    }

    // ---- report -----------------------------------------------------------------------------

    public record MarketRow(String ticker, String series, String label, String resolution,
                            BigDecimal preBid, BigDecimal preAsk, BigDecimal postBid, BigDecimal postAsk,
                            Long delayLowSeconds, Long delayHighSeconds, boolean movedInNewsMinute, boolean pulled,
                            BigDecimal tradedContracts, int trades, BigDecimal staleContracts, int staleTrades,
                            BigDecimal staleCost, BigDecimal edgeEstimate, BigDecimal feeEstimate, String problem) {}

    public record Summary(int marketsChecked, int marketsWithQuote, int marketsMoved, Long medianDelayHighSeconds,
                          BigDecimal staleContracts, BigDecimal edgeEstimate, BigDecimal feeEstimate) {}

    /** {@code marketsFromNow}: nothing was saved when the news was logged, so these are the markets open now (CR-11). */
    public record Report(KalshiRepository.News news, BigDecimal threshold, int windowMinutes, boolean allSeries,
                         boolean windowClosed, int marketsStored, boolean marketsFromNow, int marketsSkippedByCap,
                         Summary summary, List<MarketRow> rows) {}

    public Optional<Report> report(long newsId, BigDecimal threshold, int windowMinutes, boolean allSeries) {
        Optional<KalshiRepository.News> found = repo.findNews(newsId);
        if (found.isEmpty()) return Optional.empty();
        KalshiRepository.News news = found.get();
        String key = newsId + "|" + threshold.stripTrailingZeros().toPlainString() + "|" + windowMinutes + "|" + allSeries;
        Report cached = reportCache.get(key);
        if (cached != null) return Optional.of(cached);

        Instant newsAt = news.ts();
        Instant windowEnd = newsAt.plusSeconds(windowMinutes * 60L);
        boolean closed = client.now().isAfter(windowEnd);

        List<KalshiRepository.NewsMarket> stored = repo.newsMarkets(newsId);
        boolean fromNow = stored.isEmpty();
        if (fromNow) {
            // Logged when nothing was open for the team (or before this table existed): try what's open now.
            stored = teamMarkets(news.team(), null).stream()
                    .map(m -> new KalshiRepository.NewsMarket(m.ticker(), m.series(), m.label())).toList();
        }
        // Without a player filter the default is points only: a team has ~100 prop markets across seven series.
        boolean playerGiven = news.player() != null && !news.player().isBlank();
        List<KalshiRepository.NewsMarket> scoped = stored.stream()
                .filter(m -> labelMatches(m.label(), news.player()))
                .filter(m -> allSeries || playerGiven || "KXNBAPTS".equals(m.series()))
                // Points first, then the other series in their usual order, so the cap drops the least-traded (CR-08).
                .sorted(Comparator.comparingInt((KalshiRepository.NewsMarket m) -> seriesRank(m.series()))
                        .thenComparing(KalshiRepository.NewsMarket::label))
                .toList();
        int skipped = Math.max(0, scoped.size() - MAX_REPORT_MARKETS);
        List<KalshiRepository.NewsMarket> markets = scoped.subList(0, Math.min(scoped.size(), MAX_REPORT_MARKETS));

        List<MarketRow> rows = new ArrayList<>();
        Semaphore gate = new Semaphore(REPORT_CONCURRENCY);
        try (var exec = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Future<MarketRow>> futures = new ArrayList<>();
            for (KalshiRepository.NewsMarket m : markets) {
                futures.add(exec.submit(() -> {
                    gate.acquire();
                    try {
                        return analyse(m, newsAt, threshold, windowMinutes);
                    } finally {
                        gate.release();
                    }
                }));
            }
            for (Future<MarketRow> f : futures) {
                try {
                    rows.add(f.get());
                } catch (ExecutionException e) {
                    // A database or programming error is not "Kalshi is down" (CR-12).
                    if (e.getCause() instanceof RuntimeException re) throw re;
                    throw new IllegalStateException(e.getCause());
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new KalshiClient.KalshiException("interrupted");
                }
            }
        }
        rows.sort(Comparator.comparing((MarketRow r) -> r.delayHighSeconds() == null ? Long.MAX_VALUE : r.delayHighSeconds())
                .thenComparing(MarketRow::label));
        Report report = new Report(news, threshold, windowMinutes, allSeries, closed, stored.size(), fromNow, skipped,
                summarize(rows), rows);
        // Only a finished window with every row answered is final: an open window would freeze a half-built answer,
        // and a row that failed (a 429, a timeout) would stay failed until restart (CR-05).
        if (closed && rows.stream().allMatch(r -> r.problem() == null)) {
            if (reportCache.size() >= MAX_CACHED_REPORTS) reportCache.clear();
            reportCache.put(key, report);
        }
        return Optional.of(report);
    }

    private MarketRow analyse(KalshiRepository.NewsMarket m, Instant newsAt, BigDecimal threshold, int windowMinutes) {
        long newsTs = newsAt.getEpochSecond();
        Instant windowEnd = newsAt.plusSeconds(windowMinutes * 60L);
        Instant now = client.now();
        Instant spanEnd = windowEnd.isBefore(now) ? windowEnd : now;
        try {
            StaleAnalysis.Move move = null;
            // Seconds-resolution quotes only when one poller run covered the whole span: started (and so wrote its
            // baseline) before the news, and was still polling at the end. A gap would turn a restart's baseline into
            // a fake "exact" move, or a missing stretch into a false "no move" (CR-04).
            // While the window is still open "now" is always a few seconds past the last poll, so a poll in the last
            // minute counts as still covering it.
            Instant coveredTo = windowEnd.isBefore(now) ? windowEnd : now.minusSeconds(OPEN_WINDOW_POLL_SLACK_SECONDS);
            if (repo.pollerCovered(newsAt, coveredTo)) {
                Optional<KalshiRepository.Quote> pre = repo.quoteAtOrBefore(m.ticker(), newsAt);
                if (pre.isPresent()) {
                    move = StaleAnalysis.fromQuotes(pre.get(), repo.quotesAfter(m.ticker(), newsAt, windowEnd), newsAt,
                            threshold);
                }
            }
            if (move == null) {
                move = StaleAnalysis.fromCandles(client.candles(m.series(), m.ticker(),
                        newsTs - PRE_QUOTE_LOOKBACK_SECONDS, windowEnd.getEpochSecond()), newsTs, threshold);
            }
            if (move == null) {
                return row(m, null, null, "no quote in the " + PRE_QUOTE_LOOKBACK_SECONDS / 3600 + " hours before the news");
            }
            long tradesTo = move.moved() ? move.moveTs() : spanEnd.getEpochSecond();
            StaleAnalysis.Fills fills = StaleAnalysis.fills(client.trades(m.ticker(), newsTs, tradesTo),
                    move.preBid(), move.preAsk(), move.postBid(), move.postAsk());
            return row(m, move, fills, null);
        } catch (KalshiClient.KalshiException e) {
            return row(m, null, null, e.getMessage());
        }
    }

    static int seriesRank(String series) {
        int i = KalshiClient.NBA_PROP_SERIES.indexOf(series);
        return i < 0 ? Integer.MAX_VALUE : i;
    }

    private static MarketRow row(KalshiRepository.NewsMarket m, StaleAnalysis.Move mv, StaleAnalysis.Fills f, String problem) {
        return new MarketRow(m.ticker(), m.series(), m.label(),
                mv == null ? null : mv.resolution().name().toLowerCase(Locale.ROOT),
                mv == null ? null : mv.preBid(), mv == null ? null : mv.preAsk(),
                mv == null ? null : mv.postBid(), mv == null ? null : mv.postAsk(),
                mv == null ? null : mv.delayLow(), mv == null ? null : mv.delayHigh(),
                mv != null && mv.movedInNewsMinute(), mv != null && mv.pulled(),
                f == null ? null : f.totalContracts(), f == null ? 0 : f.totalTrades(),
                // A market that never moved had no stale quote, so none of its trades are stale fills (CR-06).
                stale(mv, f) ? f.staleContracts() : null, stale(mv, f) ? f.staleTrades() : 0,
                stale(mv, f) ? f.staleCost() : null, stale(mv, f) ? f.edgeEstimate() : null,
                stale(mv, f) ? f.feeEstimate() : null, problem);
    }

    private static boolean stale(StaleAnalysis.Move mv, StaleAnalysis.Fills f) {
        return mv != null && f != null && mv.moved();
    }

    static Summary summarize(List<MarketRow> rows) {
        int withQuote = 0, moved = 0;
        List<Long> delays = new ArrayList<>();
        BigDecimal stale = BigDecimal.ZERO, edge = BigDecimal.ZERO, fee = BigDecimal.ZERO;
        for (MarketRow r : rows) {
            if (r.preBid() != null || r.preAsk() != null) withQuote++;
            if (r.delayHighSeconds() != null) {
                moved++;
                delays.add(r.delayHighSeconds());
            }
            if (r.staleContracts() != null) stale = stale.add(r.staleContracts());
            if (r.edgeEstimate() != null) edge = edge.add(r.edgeEstimate());
            if (r.feeEstimate() != null) fee = fee.add(r.feeEstimate());
        }
        delays.sort(null);
        Long median = delays.isEmpty() ? null : delays.get((delays.size() - 1) / 2);
        return new Summary(rows.size(), withQuote, moved, median, stale, edge, fee);
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    /** Ordered map helper for JSON bodies: never Map.of (house rule: nullable values). */
    static Map<String, Object> body(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]);
        return m;
    }
}
