package com.ballknowers.draftsim.kalshi;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import jakarta.annotation.PreDestroy;

import java.time.Duration;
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
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.Future;
import java.util.concurrent.Semaphore;
import java.util.function.Supplier;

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
    private static final int MAX_JOBS = 200;
    /**
     * How long a finished report that can't be cached (window open, or a row had a problem) is served to EVERY poller
     * after it finishes, so two tabs polling one key get the same report instead of the second starting a rebuild. After
     * it the job is dropped and the next request builds fresh. ARBITRARY: hand-set to a few poll intervals and then some.
     */
    static final Duration FINISHED_JOB_GRACE = Duration.ofSeconds(60);
    /**
     * A failed job is shown to every poller that is already asking, then dropped. Much shorter than the success grace
     * so a "Try again" click, which comes after someone read the error, starts a new job instead of replaying it.
     * ARBITRARY: a few 2 s poll intervals.
     */
    static final Duration FAILED_JOB_GRACE = Duration.ofSeconds(5);

    private final KalshiClient client;
    private final KalshiRepository repo;
    private final Map<String, Report> reportCache = new ConcurrentHashMap<>();
    private final Map<String, PriceSeries> seriesCache = new ConcurrentHashMap<>();
    private final Map<String, Job> jobs = new ConcurrentHashMap<>();
    private final ExecutorService jobExecutor = Executors.newVirtualThreadPerTaskExecutor();
    /** The machine clock, only for job bookkeeping (grace timers); a test can move it. Report times use Kalshi's clock. */
    private final Supplier<Instant> wall;

    @Autowired
    public KalshiService(KalshiClient client, KalshiRepository repo) {
        this(client, repo, Instant::now);
    }

    KalshiService(KalshiClient client, KalshiRepository repo, Supplier<Instant> wall) {
        this.client = client;
        this.repo = repo;
        this.wall = wall;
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

    public synchronized boolean deleteNews(long id) {
        reportCache.keySet().removeIf(k -> k.startsWith(id + "|"));
        seriesCache.keySet().removeIf(k -> k.startsWith(id + "|"));
        jobs.values().removeIf(j -> {
            if (!j.key.startsWith(id + "|")) return false;
            if (j.future != null) j.future.cancel(true);
            return true;
        });
        return repo.deleteNews(id);
    }

    // ---- report -----------------------------------------------------------------------------

    public record MarketRow(String ticker, String series, String label, String resolution,
                            BigDecimal preBid, BigDecimal preAsk, BigDecimal postBid, BigDecimal postAsk,
                            Long delayLowSeconds, Long delayHighSeconds, boolean movedInNewsMinute, boolean pulled,
                            BigDecimal tradedContracts, int trades, BigDecimal staleContracts, int staleTrades,
                            BigDecimal staleCost, BigDecimal edgeEstimate, BigDecimal feeEstimate, String problem,
                            List<StaleAnalysis.EntryQuote> entries, Long exitAfterSeconds, BigDecimal exitBid,
                            BigDecimal exitAsk) {
        /**
         * {@code entries}: the quote a reader would have faced at each of {@link StaleAnalysis#REACTION_SECONDS} after the
         * news, only for moments already past. {@code exit*}: the quote at the window's end, where a bet could have been
         * sold; null until the window has closed.
         */
        public MarketRow {
            entries = entries == null ? List.of() : List.copyOf(entries);
        }
    }

    public record Summary(int marketsChecked, int marketsWithQuote, int marketsMoved, Long medianDelayHighSeconds,
                          BigDecimal staleContracts, BigDecimal edgeEstimate, BigDecimal feeEstimate) {}

    /**
     * {@code marketsFromNow}: nothing was saved when the news was logged, so these are the markets open now (CR-11).
     * {@code builtAt}: Kalshi's clock when the report was built, so a report for a still-open window says how old it is.
     */
    public record Report(KalshiRepository.News news, BigDecimal threshold, int windowMinutes, boolean allSeries,
                         boolean windowClosed, int marketsStored, boolean marketsFromNow, int marketsSkippedByCap,
                         Summary summary, List<MarketRow> rows, Instant builtAt) {}

    /** A report job: built off the request thread so one HTTP request never waits out a 40-70 s report. */
    static final class Job {
        final String key;
        final Instant startedAt = Instant.now();
        final AtomicInteger marketsDone = new AtomicInteger();
        volatile int marketsTotal;
        volatile Report report;
        volatile RuntimeException error;
        volatile Instant finishedAt;
        volatile Future<?> future;

        Job(String key) {
            this.key = key;
        }

        boolean finished() {
            return finishedAt != null;
        }
    }

    /** Exactly one of {@code report} (done) or {@code job} (still running) is set. */
    public record ReportStatus(Report report, Job job) {
        public Map<String, Object> progressBody() {
            return body("status", "running", "marketsDone", job.marketsDone.get(), "marketsTotal", job.marketsTotal,
                    "startedAt", job.startedAt);
        }
    }

    /**
     * The report if it is already known, else the running job for this key (started here if none): a second request
     * for the same key joins the running job and never starts another. A finished job is handed to every poller (its
     * error rethrown, or its report returned) for a short grace after it finishes, then dropped, so a request after
     * that starts fresh.
     */
    public synchronized Optional<ReportStatus> reportOrJob(long newsId, BigDecimal threshold, int windowMinutes,
                                                          boolean allSeries) {
        if (repo.findNews(newsId).isEmpty()) return Optional.empty();
        String key = reportKey(newsId, threshold, windowMinutes, allSeries);
        Report cached = reportCache.get(key);
        if (cached != null) return Optional.of(new ReportStatus(cached, null));
        evictJobs();
        Job job = jobs.get(key);
        if (job != null && job.finished()) {
            // Not removed here: every poller gets it until evictJobs drops it once the grace is over, so a second tab
            // does not rebuild what the first just received. Past the grace a new request builds from fresh data.
            if (job.error != null) throw job.error;
            return Optional.of(new ReportStatus(job.report, null));
        }
        if (job == null) {
            job = new Job(key);
            jobs.put(key, job);
            Job started = job;
            job.future = jobExecutor.submit(() -> runJob(started, newsId, threshold, windowMinutes, allSeries));
        }
        return Optional.of(new ReportStatus(null, job));
    }

    private void runJob(Job job, long newsId, BigDecimal threshold, int windowMinutes, boolean allSeries) {
        try {
            Optional<Report> r = report(newsId, threshold, windowMinutes, allSeries, job);
            job.report = r.orElse(null);
            if (r.isEmpty()) job.error = new IllegalStateException("news was deleted while its report was running");
        } catch (RuntimeException e) {
            job.error = e;
        } catch (Throwable t) {
            job.error = new IllegalStateException(t);
        } finally {
            job.finishedAt = wall.get();
            // A cacheable report is in reportCache already; only the ones that can't be cached need the job to be found.
            if (job.error == null && job.report != null && reportCache.containsKey(job.key)) jobs.remove(job.key, job);
        }
    }

    /** Drops finished jobs past their grace (a failed one has a shorter grace), and every finished one when the map is at its cap. */
    private void evictJobs() {
        Instant now = wall.get();
        jobs.values().removeIf(j -> j.finished()
                && j.finishedAt.plus(j.error == null ? FINISHED_JOB_GRACE : FAILED_JOB_GRACE).isBefore(now));
        if (jobs.size() >= MAX_JOBS) {
            jobs.values().removeIf(Job::finished);
        }
    }

    static String reportKey(long newsId, BigDecimal threshold, int windowMinutes, boolean allSeries) {
        return newsId + "|" + threshold.stripTrailingZeros().toPlainString() + "|" + windowMinutes + "|" + allSeries;
    }

    @PreDestroy
    void shutdown() {
        jobExecutor.shutdownNow();
    }

    /** Builds one report on the calling thread. {@code job} (nullable) receives progress. */
    Optional<Report> report(long newsId, BigDecimal threshold, int windowMinutes, boolean allSeries, Job job) {
        Optional<KalshiRepository.News> found = repo.findNews(newsId);
        if (found.isEmpty()) return Optional.empty();
        KalshiRepository.News news = found.get();
        String key = reportKey(newsId, threshold, windowMinutes, allSeries);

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
        // The subject, not the raw player: an auto event is logged for its team but is about one player (its note says so).
        String effectivePlayer = news.subject();
        boolean playerGiven = effectivePlayer != null && !effectivePlayer.isBlank();
        List<KalshiRepository.NewsMarket> scoped = stored.stream()
                .filter(m -> labelMatches(m.label(), effectivePlayer))
                .filter(m -> allSeries || playerGiven || "KXNBAPTS".equals(m.series()))
                // Points first, then the other series in their usual order, so the cap drops the least-traded (CR-08).
                .sorted(Comparator.comparingInt((KalshiRepository.NewsMarket m) -> seriesRank(m.series()))
                        .thenComparing(KalshiRepository.NewsMarket::label))
                .toList();
        int skipped = Math.max(0, scoped.size() - MAX_REPORT_MARKETS);
        List<KalshiRepository.NewsMarket> markets = scoped.subList(0, Math.min(scoped.size(), MAX_REPORT_MARKETS));

        if (job != null) job.marketsTotal = markets.size();
        Prefetch prefetch = prefetchCandles(markets, newsAt, windowMinutes);
        List<MarketRow> rows = new ArrayList<>();
        Semaphore gate = new Semaphore(REPORT_CONCURRENCY);
        try (var exec = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Future<MarketRow>> futures = new ArrayList<>();
            for (KalshiRepository.NewsMarket m : markets) {
                futures.add(exec.submit(() -> {
                    gate.acquire();
                    try {
                        MarketRow row = analyse(m, newsAt, threshold, windowMinutes, prefetch);
                        if (job != null) job.marketsDone.incrementAndGet();
                        return row;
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
                summarize(rows), rows, client.now());
        // Only a finished window with every row answered is final: an open window would freeze a half-built answer,
        // and a row that failed (a 429, a timeout) would stay failed until restart (CR-05).
        if (closed && rows.stream().allMatch(r -> r.problem() == null)) {
            if (reportCache.size() >= MAX_CACHED_REPORTS) reportCache.clear();
            reportCache.put(key, report);
        }
        return Optional.of(report);
    }

    /** The move plus the raw quotes it was read from, so the price chart draws what the report counted. */
    private record MoveSource(StaleAnalysis.Move move, KalshiRepository.Quote pre, List<KalshiRepository.Quote> quotes,
                              List<KalshiClient.Candle> candles) {}

    /**
     * Seconds-resolution quotes only when one poller run covered the whole span: started (and so wrote its baseline)
     * before the news, and was still polling at the end. A gap would turn a restart's baseline into a fake "exact"
     * move, or a missing stretch into a false "no move" (CR-04). While the window is still open "now" is always a few
     * seconds past the last poll, so a poll in the last minute counts as still covering it. Otherwise 1-minute candles.
     * {@code move} is null when there is no quote to compare against.
     */
    private MoveSource moveSource(String series, String ticker, Instant newsAt, BigDecimal threshold, int windowMinutes,
                                  Prefetch prefetch) {
        long newsTs = newsAt.getEpochSecond();
        Instant windowEnd = newsAt.plusSeconds(windowMinutes * 60L);
        Instant now = client.now();
        Instant coveredTo = windowEnd.isBefore(now) ? windowEnd : now.minusSeconds(OPEN_WINDOW_POLL_SLACK_SECONDS);
        if (repo.pollerCovered(newsAt, coveredTo)) {
            Optional<KalshiRepository.Quote> pre = repo.quoteAtOrBefore(ticker, newsAt);
            if (pre.isPresent()) {
                List<KalshiRepository.Quote> after = repo.quotesAfter(ticker, newsAt, windowEnd);
                return new MoveSource(StaleAnalysis.fromQuotes(pre.get(), after, newsAt, threshold), pre.get(), after, null);
            }
        }
        List<KalshiClient.Candle> candles;
        if (prefetch != null && prefetch.error() != null) throw prefetch.error();
        if (prefetch != null && prefetch.candles().containsKey(ticker)) candles = prefetch.candles().get(ticker);
        else candles = client.candles(series, ticker, newsTs - PRE_QUOTE_LOOKBACK_SECONDS, windowEnd.getEpochSecond());
        return new MoveSource(StaleAnalysis.fromCandles(candles, newsTs, threshold), null, null, candles);
    }

    /** Candles read in one batch for the whole report; {@code error} is the batch's failure, given to every market. */
    private record Prefetch(Map<String, List<KalshiClient.Candle>> candles, KalshiClient.KalshiException error) {}

    /**
     * One batched candles call (per Kalshi's size limits) for every market in the report, over the span
     * {@link #moveSource} would otherwise read per market. Null when the poller covered the span: its quotes are
     * used instead and no candles are needed (a market with no poller quote then falls back to a single call).
     */
    private Prefetch prefetchCandles(List<KalshiRepository.NewsMarket> markets, Instant newsAt, int windowMinutes) {
        if (markets.isEmpty()) return null;
        Instant windowEnd = newsAt.plusSeconds(windowMinutes * 60L);
        Instant now = client.now();
        Instant coveredTo = windowEnd.isBefore(now) ? windowEnd : now.minusSeconds(OPEN_WINDOW_POLL_SLACK_SECONDS);
        if (repo.pollerCovered(newsAt, coveredTo)) return null;
        try {
            return new Prefetch(client.candlesBatch(markets.stream().map(KalshiRepository.NewsMarket::ticker).toList(),
                    newsAt.getEpochSecond() - PRE_QUOTE_LOOKBACK_SECONDS, windowEnd.getEpochSecond()), null);
        } catch (KalshiClient.KalshiException e) {
            return new Prefetch(Map.of(), e);
        }
    }

    private MarketRow analyse(KalshiRepository.NewsMarket m, Instant newsAt, BigDecimal threshold, int windowMinutes,
                              Prefetch prefetch) {
        long newsTs = newsAt.getEpochSecond();
        Instant windowEnd = newsAt.plusSeconds(windowMinutes * 60L);
        Instant now = client.now();
        Instant spanEnd = windowEnd.isBefore(now) ? windowEnd : now;
        try {
            MoveSource src = moveSource(m.series(), m.ticker(), newsAt, threshold, windowMinutes, prefetch);
            StaleAnalysis.Move move = src.move();
            if (move == null) {
                return row(m, null, null, "no quote in the " + PRE_QUOTE_LOOKBACK_SECONDS / 3600 + " hours before the news");
            }
            // Trades are only read for a line that moved: nothing is worked out from the rest (and it halves the calls).
            StaleAnalysis.Fills fills = !move.moved() ? null
                    : StaleAnalysis.fills(client.trades(m.ticker(), newsTs, move.moveTs()),
                            move.preBid(), move.preAsk(), move.postBid(), move.postAsk());
            return withBets(row(m, move, fills, null), src, newsAt, windowEnd, spanEnd);
        } catch (KalshiClient.KalshiException e) {
            return row(m, null, null, e.getMessage());
        }
    }

    /**
     * Adds what the what-if bets need: the quote at each reaction time already past, and (once the window has closed)
     * the quote at its end. Read from the same source as the move, so the bet and the report agree.
     */
    static MarketRow withBets(MarketRow r, MoveSource src, Instant newsAt, Instant windowEnd, Instant spanEnd) {
        long newsTs = newsAt.getEpochSecond();
        List<StaleAnalysis.EntryQuote> entries = new ArrayList<>();
        for (long d : StaleAnalysis.REACTION_SECONDS) {
            // Only a moment inside the window and already past: the candles and quotes were read up to there.
            if (newsTs + d > windowEnd.getEpochSecond() || newsTs + d > spanEnd.getEpochSecond()) continue;
            entries.add(src.quotes() != null
                    ? StaleAnalysis.entryFromQuotes(src.pre(), src.quotes(), newsAt, d)
                    : StaleAnalysis.entryFromCandles(src.candles(), newsTs, d));
        }
        boolean closed = !spanEnd.isBefore(windowEnd);
        StaleAnalysis.Snapshot exit = !closed ? null
                : src.quotes() != null ? StaleAnalysis.quoteAt(src.pre(), src.quotes(), windowEnd)
                : StaleAnalysis.candleAt(src.candles(), windowEnd.getEpochSecond());
        return new MarketRow(r.ticker(), r.series(), r.label(), r.resolution(), r.preBid(), r.preAsk(), r.postBid(),
                r.postAsk(), r.delayLowSeconds(), r.delayHighSeconds(), r.movedInNewsMinute(), r.pulled(),
                r.tradedContracts(), r.trades(), r.staleContracts(), r.staleTrades(), r.staleCost(), r.edgeEstimate(),
                r.feeEstimate(), r.problem(), entries, exit == null ? null : windowEnd.getEpochSecond() - newsTs,
                exit == null ? null : exit.bid(), exit == null ? null : exit.ask());
    }

    // ---- settlements (how a held bet ended) --------------------------------------------------

    /** A finalized market never changes, so its settlement is cached for good (bounded). */
    private final Map<String, KalshiClient.Settlement> settledCache = new ConcurrentHashMap<>();
    private static final int MAX_SETTLED_CACHE = 20_000;

    /** How each market settled, or its current status when it hasn't. Finalized answers come from a cache. */
    public List<KalshiClient.Settlement> settlements(List<String> tickers) {
        List<String> missing = tickers.stream().distinct().filter(t -> !settledCache.containsKey(t)).toList();
        Map<String, KalshiClient.Settlement> fresh = new LinkedHashMap<>();
        if (!missing.isEmpty()) {
            for (KalshiClient.Settlement s : client.settlements(missing)) {
                fresh.put(s.ticker(), s);
                if (s.finalized()) {
                    if (settledCache.size() >= MAX_SETTLED_CACHE) settledCache.clear();
                    settledCache.put(s.ticker(), s);
                }
            }
        }
        List<KalshiClient.Settlement> out = new ArrayList<>();
        for (String t : tickers.stream().distinct().toList()) {
            KalshiClient.Settlement s = settledCache.getOrDefault(t, fresh.get(t));
            if (s != null) out.add(s);
        }
        return out;
    }

    // ---- price series (the chart under one moved market) ------------------------------------

    /** Seconds of quotes shown before the news. ARBITRARY: hand-set. */
    static final long CHART_LEAD_SECONDS = 600;
    /** Most trades sent for one chart. ARBITRARY: hand-set. */
    static final int MAX_CHART_TRADES = 300;

    /** {@code t}: seconds from the news. Minute resolution: the candle END, covering (t-60, t]; low/high null at seconds resolution. */
    public record PricePoint(long t, BigDecimal bid, BigDecimal ask, BigDecimal bidLow, BigDecimal bidHigh,
                             BigDecimal askLow, BigDecimal askHigh) {}

    public record TradePoint(long t, BigDecimal yesPrice, BigDecimal count, String takerSide, boolean atOldPrice) {}

    public record PriceSeries(String ticker, String series, String label, String resolution, Instant newsAt,
                              long fromT, long toT, boolean windowClosed, BigDecimal preBid, BigDecimal preAsk,
                              Long delayLowSeconds, Long delayHighSeconds, boolean movedInNewsMinute, boolean pulled,
                              List<PricePoint> points, List<TradePoint> trades, boolean tradesTruncated) {}

    /**
     * Bid/ask over time for one of the event's markets, read the same way the report reads it (poller quotes when one
     * run covered the window, else 1-minute candles), so the line and the report's numbers agree. Empty when the news
     * is unknown or the ticker is not one of its markets. A closed window with an answer is cached.
     */
    public Optional<PriceSeries> priceSeries(long newsId, String ticker, BigDecimal threshold, int windowMinutes) {
        Optional<KalshiRepository.News> found = repo.findNews(newsId);
        if (found.isEmpty()) return Optional.empty();
        KalshiRepository.News news = found.get();
        String key = newsId + "|" + ticker + "|" + threshold.stripTrailingZeros().toPlainString() + "|" + windowMinutes;
        PriceSeries cached = seriesCache.get(key);
        if (cached != null) return Optional.of(cached);

        List<KalshiRepository.NewsMarket> stored = repo.newsMarkets(newsId);
        if (stored.isEmpty()) {
            stored = teamMarkets(news.team(), null).stream()
                    .map(m -> new KalshiRepository.NewsMarket(m.ticker(), m.series(), m.label())).toList();
        }
        KalshiRepository.NewsMarket market = stored.stream().filter(m -> m.ticker().equals(ticker)).findFirst().orElse(null);
        if (market == null) return Optional.empty();

        Instant newsAt = news.ts();
        long newsTs = newsAt.getEpochSecond();
        Instant windowEnd = newsAt.plusSeconds(windowMinutes * 60L);
        Instant now = client.now();
        boolean closed = now.isAfter(windowEnd);
        Instant spanEnd = closed ? windowEnd : now;
        long toT = spanEnd.getEpochSecond() - newsTs;
        long fromT = -CHART_LEAD_SECONDS;

        MoveSource src = moveSource(market.series(), ticker, newsAt, threshold, windowMinutes, null);
        StaleAnalysis.Move move = src.move();
        PriceSeries out;
        if (move == null) {
            out = new PriceSeries(ticker, market.series(), market.label(), null, newsAt, fromT, toT, closed, null, null,
                    null, null, false, false, List.of(), List.of(), false);
        } else {
            List<PricePoint> points = src.quotes() != null
                    ? quotePoints(ticker, newsAt, src.quotes(), fromT, toT)
                    : candlePoints(src.candles(), newsTs, fromT, toT);
            long tradesTo = move.moved() ? move.moveTs() : spanEnd.getEpochSecond();
            List<KalshiClient.Trade> all = new ArrayList<>(client.trades(ticker, newsTs, tradesTo));
            // A trade with no price can't be placed on the chart (it would plot at 0 cents); drop it.
            all.removeIf(t -> t.yesPrice() == null);
            all.sort(Comparator.comparing(KalshiClient.Trade::ts));
            boolean truncated = all.size() > MAX_CHART_TRADES;
            List<TradePoint> trades = all.stream().limit(MAX_CHART_TRADES)
                    .map(t -> new TradePoint(t.ts().getEpochSecond() - newsTs, t.yesPrice(), t.count(), t.takerSide(),
                            StaleAnalysis.isStaleFill(t, move.preBid(), move.preAsk())))
                    .toList();
            out = new PriceSeries(ticker, market.series(), market.label(), move.resolution().name().toLowerCase(Locale.ROOT),
                    newsAt, fromT, toT, closed, move.preBid(), move.preAsk(), move.delayLow(), move.delayHigh(),
                    move.movedInNewsMinute(), move.pulled(), points, trades, truncated);
        }
        if (closed && move != null) {
            if (seriesCache.size() >= MAX_CACHED_REPORTS) seriesCache.clear();
            seriesCache.put(key, out);
        }
        return Optional.of(out);
    }

    /**
     * The poller's stored quote changes in {@code [fromT, toT]}, preceded by the quote in effect at {@code fromT} (the
     * last stored one at or before it) so a step-after line starts at the right level. Carried, not invented.
     */
    private List<PricePoint> quotePoints(String ticker, Instant newsAt, List<KalshiRepository.Quote> after, long fromT, long toT) {
        long newsTs = newsAt.getEpochSecond();
        Instant from = Instant.ofEpochSecond(newsTs + fromT);
        List<KalshiRepository.Quote> all = new ArrayList<>();
        repo.quoteAtOrBefore(ticker, from).ifPresent(all::add);
        all.addAll(repo.quotesAfter(ticker, from, newsAt));
        all.addAll(after);
        List<PricePoint> out = new ArrayList<>();
        for (int i = 0; i < all.size(); i++) {
            KalshiRepository.Quote q = all.get(i);
            long t = i == 0 && q.ts().getEpochSecond() - newsTs < fromT ? fromT : q.ts().getEpochSecond() - newsTs;
            if (t > toT) break;
            out.add(new PricePoint(t, q.yesBid(), q.yesAsk(), null, null, null, null));
        }
        return out;
    }

    /**
     * 1-minute candles with end in {@code [fromT, toT]}. A candle that omits a side carries the last known close for it
     * (Kalshi sends only minutes where something changed); a side present but at the no-quote placeholder is null (pulled).
     * A leading point at {@code fromT} carries the last pre-window close, when there is one and no candle ends there.
     */
    private static List<PricePoint> candlePoints(List<KalshiClient.Candle> candles, long newsTs, long fromT, long toT) {
        List<PricePoint> out = new ArrayList<>();
        BigDecimal bid = null, ask = null;
        for (KalshiClient.Candle c : candles) {
            long t = c.endTs() - newsTs;
            if (c.yesBid() != null) bid = c.yesBid().close();
            if (c.yesAsk() != null) ask = c.yesAsk().close();
            if (t < fromT) continue;
            if (t > toT) break;
            KalshiClient.Ohlc b = c.yesBid(), a = c.yesAsk();
            out.add(new PricePoint(t, bid, ask, b == null ? null : b.low(), b == null ? null : b.high(),
                    a == null ? null : a.low(), a == null ? null : a.high()));
        }
        PricePoint lead = leadPoint(candles, newsTs, fromT);
        if (lead != null && (out.isEmpty() || out.get(0).t() > fromT)) out.add(0, lead);
        return out;
    }

    private static PricePoint leadPoint(List<KalshiClient.Candle> candles, long newsTs, long fromT) {
        BigDecimal bid = null, ask = null;
        for (KalshiClient.Candle c : candles) {
            if (c.endTs() - newsTs >= fromT) break;
            if (c.yesBid() != null) bid = c.yesBid().close();
            if (c.yesAsk() != null) ask = c.yesAsk().close();
        }
        return bid == null && ask == null ? null : new PricePoint(fromT, bid, ask, null, null, null, null);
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
                stale(mv, f) ? f.feeEstimate() : null, problem, List.of(), null, null, null);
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
