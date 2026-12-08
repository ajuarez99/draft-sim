package com.ballknowers.draftsim.kalshi;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.math.BigDecimal;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Kalshi's public market-data API (no auth). Field names were checked against the live API on 2026-11-30
 * (claude/kalshi-stale-watch.md): prices are {@code *_dollars} strings, quantities {@code *_fp} strings. The parsers
 * still accept a cents/plain field as a fallback, as the original script did, in case Kalshi changes them back.
 */
@Component
public class KalshiClient {

    /** Seven player-prop series, all confirmed to list open markets on 2026-11-30. */
    public static final List<String> NBA_PROP_SERIES =
            List.of("KXNBAPTS", "KXNBAREB", "KXNBAAST", "KXNBA3PT", "KXNBAPRA", "KXNBASTL", "KXNBABLK");

    /**
     * Requests per second across the whole app (detector, poller, reports). ARBITRARY: hand-set under Kalshi's
     * published basic-tier read limit, which has not been confirmed for this API.
     */
    static final int MAX_REQUESTS_PER_SECOND = 8;
    /** Longest a single 429 may pause every caller, whatever Retry-After says. ARBITRARY. */
    static final long MAX_PAUSE_SECONDS = 30;
    private static final int MAX_PAGES = 50;
    private static final Duration MARKETS_CACHE = Duration.ofSeconds(5);

    private final String base;
    private final HttpClient http;
    private final ObjectMapper mapper;
    private final Map<String, CachedMarkets> marketsCache = new ConcurrentHashMap<>();
    private final KalshiRateLimiter limiter = new KalshiRateLimiter(MAX_REQUESTS_PER_SECOND);
    /** Kalshi's clock minus ours, from each response's Date header (1 s resolution). See {@link #now()}. */
    private volatile long offsetMillis;
    private volatile boolean clockSynced;

    public KalshiClient(@Value("${draftsim.kalshi.base-url:https://external-api.kalshi.com/trade-api/v2}") String base,
                        ObjectMapper mapper) {
        this.base = base;
        this.mapper = mapper;
        this.http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    }

    public record Market(String ticker, String eventTicker, String series, String label,
                         BigDecimal yesBid, BigDecimal yesAsk, BigDecimal yesBidSize, BigDecimal yesAskSize,
                         BigDecimal lastPrice, BigDecimal volume) {
        /** The player's team: the first three letters of the ticker's third segment (KXNBAPTS-26NOV30WASCHA-CHACWHITE3-30). */
        public String playerTeam() {
            return KalshiClient.playerTeam(ticker);
        }
    }

    public record Trade(Instant ts, BigDecimal yesPrice, BigDecimal count, String takerSide) {}

    /**
     * One 1-minute candle. A side is null when Kalshi had no quote on it: it omits the side, or sends Kalshi's
     * placeholders (bid 0.00, ask 1.00), which are mapped to null at parse time (code review CR-01).
     */
    public record Candle(long endTs, Ohlc yesBid, Ohlc yesAsk, BigDecimal volume) {}

    /** {@code pulled}: at least one of the four was Kalshi's no-quote placeholder (mapped to null here). */
    public record Ohlc(BigDecimal open, BigDecimal high, BigDecimal low, BigDecimal close, boolean pulled) {
        public Ohlc(BigDecimal open, BigDecimal high, BigDecimal low, BigDecimal close) {
            this(open, high, low, close, false);
        }
    }

    private record CachedMarkets(Instant at, List<Market> markets) {}

    /**
     * The time by Kalshi's clock. Every news time, poller row and window check uses this, not the JVM clock: the
     * machine this was built on ran 99 minutes slow (code review CR-03), which silently moves every window.
     */
    public Instant now() {
        if (!clockSynced) {
            try {
                get("/exchange/status", Map.of());
            } catch (KalshiException e) {
                // Unreachable: fall back to our own clock rather than refuse to log news.
            }
        }
        return Instant.now().plusMillis(offsetMillis);
    }

    /** Kalshi's clock minus ours, in seconds; null until a response has been seen. */
    public Long clockOffsetSeconds() {
        return clockSynced ? Math.round(offsetMillis / 1000.0) : null;
    }

    private void noteServerDate(HttpResponse<?> res) {
        res.headers().firstValue("Date").ifPresent(d -> {
            try {
                Instant server = ZonedDateTime.parse(d, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant();
                offsetMillis = server.toEpochMilli() - System.currentTimeMillis();
                clockSynced = true;
            } catch (RuntimeException ignored) {
                // A malformed header leaves the last offset in place.
            }
        });
    }

    static String playerTeam(String ticker) {
        String[] parts = ticker.split("-");
        if (parts.length < 3 || parts[2].length() < 3) return "";
        return parts[2].substring(0, 3).toUpperCase();
    }

    /** All open markets in one series, cached for a few seconds so a burst of page calls doesn't re-fetch. */
    public List<Market> openMarkets(String series) {
        CachedMarkets c = marketsCache.get(series);
        if (c != null && c.at().plus(MARKETS_CACHE).isAfter(Instant.now())) return c.markets();
        return openMarketsFresh(series);
    }

    /** Always fetches (the poller: a cached answer would make it re-store nothing every other tick). Refreshes the cache. */
    public List<Market> openMarketsFresh(String series) {
        List<Market> out = new ArrayList<>();
        String cursor = null;
        for (int page = 0; page < MAX_PAGES; page++) {
            Map<String, String> q = new LinkedHashMap<>();
            q.put("series_ticker", series);
            q.put("status", "open");
            q.put("limit", "1000");
            if (cursor != null) q.put("cursor", cursor);
            JsonNode body = get("/markets", q);
            for (JsonNode m : body.path("markets")) out.add(parseMarket(m, series));
            cursor = text(body, "cursor");
            if (cursor == null || cursor.isEmpty()) break;
        }
        List<Market> result = List.copyOf(out);
        marketsCache.put(series, new CachedMarkets(Instant.now(), result));
        return result;
    }

    /**
     * How a market ended. {@code value}: what one YES contract paid, in dollars (0..1); null until it has settled.
     * {@code result} is Kalshi's "yes", "no", or "scalar" (a player who never played settles "to a fair price" per the
     * market's rules, checked on the live API 2026-12-07), blank before settlement.
     * {@code settledAt} is {@code settlement_ts} and {@code closeTime} is {@code close_time}, both null when Kalshi omits
     * them. A prop that can close early settles the moment the player reaches the line, well before the game ends.
     */
    public record Settlement(String ticker, String status, String result, BigDecimal value, Instant settledAt,
                             Instant closeTime) {
        public boolean finalized() {
            return "finalized".equals(status) && value != null;
        }
    }

    /** Settlement state for these markets, any status, in batches of {@link #SETTLEMENT_BATCH}. */
    public List<Settlement> settlements(List<String> tickers) {
        List<Settlement> out = new ArrayList<>();
        for (int i = 0; i < tickers.size(); i += SETTLEMENT_BATCH) {
            List<String> batch = tickers.subList(i, Math.min(tickers.size(), i + SETTLEMENT_BATCH));
            Map<String, String> q = new LinkedHashMap<>();
            q.put("tickers", String.join(",", batch));
            q.put("limit", "1000");
            // Not the priority lane: that one is for the detector and poller (code review CR-04).
            JsonNode body = get("/markets", q, false);
            for (JsonNode m : body.path("markets")) {
                String status = text(m, "status");
                boolean settled = "settled".equals(status) || "finalized".equals(status);
                out.add(new Settlement(text(m, "ticker"), status == null ? "" : status,
                        text(m, "result") == null ? "" : text(m, "result"),
                        settled ? dollars(m, "settlement_value") : null,
                        instant(m, "settlement_ts"), instant(m, "close_time")));
            }
        }
        return out;
    }

    /** Tickers per settlements call. ARBITRARY: keeps the URL short. */
    static final int SETTLEMENT_BATCH = 50;

    /** Public trades on one market, {@code [minTs, maxTs]} in epoch seconds. */
    public List<Trade> trades(String ticker, long minTs, long maxTs) {
        List<Trade> out = new ArrayList<>();
        String cursor = null;
        for (int page = 0; page < MAX_PAGES; page++) {
            Map<String, String> q = new LinkedHashMap<>();
            q.put("ticker", ticker);
            q.put("min_ts", Long.toString(minTs));
            q.put("max_ts", Long.toString(maxTs));
            q.put("limit", "1000");
            if (cursor != null) q.put("cursor", cursor);
            JsonNode body = get("/markets/trades", q, false);
            for (JsonNode t : body.path("trades")) {
                String created = text(t, "created_time");
                Instant ts = created != null ? Instant.parse(created) : Instant.ofEpochSecond(t.path("ts").asLong());
                String side = text(t, "taker_side");
                out.add(new Trade(ts, dollars(t, "yes_price"), quantity(t, "count"), side == null ? "" : side));
            }
            cursor = text(body, "cursor");
            if (cursor == null || cursor.isEmpty()) break;
        }
        return out;
    }

    /** 1-minute candles, {@code [startTs, endTs]} in epoch seconds. */
    public List<Candle> candles(String series, String ticker, long startTs, long endTs) {
        Map<String, String> q = new LinkedHashMap<>();
        q.put("start_ts", Long.toString(startTs));
        q.put("end_ts", Long.toString(endTs));
        q.put("period_interval", "1");
        JsonNode body = get("/series/" + enc(series) + "/markets/" + enc(ticker) + "/candlesticks", q, false);
        return parseCandles(body.path("candlesticks"));
    }

    /** Candlesticks per batched call, across all markets. Kalshi's own limit, measured 2026-12-07 (400 above it). */
    static final int MAX_BATCH_CANDLES = 10_000;
    /** Markets per batched call. Kalshi's own limit, measured 2026-12-07 (101 gave 400 "max markets: 100"). */
    static final int MAX_BATCH_MARKETS = 100;

    /** Tickers per batched candles call for a span: markets x minutes must stay within Kalshi's 10,000 cap. */
    static int candleBatchSize(long startTs, long endTs) {
        long minutes = Math.max(1, (Math.max(0, endTs - startTs) + 59) / 60) + 1; // +1: the boundary minute
        return (int) Math.max(1, Math.min(MAX_BATCH_MARKETS, MAX_BATCH_CANDLES / minutes));
    }

    /**
     * 1-minute candles for many markets at once ({@code GET /markets/candlesticks}), one call per batch instead of one
     * per market. A ticker the response leaves out maps to an empty list, as a single call returning none would.
     */
    public Map<String, List<Candle>> candlesBatch(List<String> tickers, long startTs, long endTs) {
        Map<String, List<Candle>> out = new LinkedHashMap<>();
        for (String t : tickers) out.put(t, List.of());
        int size = candleBatchSize(startTs, endTs);
        for (int i = 0; i < tickers.size(); i += size) {
            List<String> batch = tickers.subList(i, Math.min(tickers.size(), i + size));
            Map<String, String> q = new LinkedHashMap<>();
            q.put("market_tickers", String.join(",", batch));
            q.put("start_ts", Long.toString(startTs));
            q.put("end_ts", Long.toString(endTs));
            q.put("period_interval", "1");
            out.putAll(parseCandlesBatch(get("/markets/candlesticks", q, false)));
        }
        return out;
    }

    /** Keyed by {@code market_ticker}: the response is not in request order. */
    static Map<String, List<Candle>> parseCandlesBatch(JsonNode body) {
        Map<String, List<Candle>> out = new LinkedHashMap<>();
        for (JsonNode m : body.path("markets")) {
            String ticker = text(m, "market_ticker");
            if (ticker != null) out.put(ticker, parseCandles(m.path("candlesticks")));
        }
        return out;
    }

    static List<Candle> parseCandles(JsonNode candlesticks) {
        List<Candle> out = new ArrayList<>();
        for (JsonNode c : candlesticks) {
            out.add(new Candle(c.path("end_period_ts").asLong(), ohlc(c.path("yes_bid"), true), ohlc(c.path("yes_ask"), false),
                    quantity(c, "volume")));
        }
        return out;
    }

    // ---- parsing ------------------------------------------------------------------------------

    static Market parseMarket(JsonNode m, String series) {
        String ticker = text(m, "ticker");
        String label = firstNonBlank(text(m, "yes_sub_title"), text(m, "subtitle"), text(m, "title"), ticker);
        String event = text(m, "event_ticker");
        return new Market(ticker, event == null ? "" : event, series, label,
                bidOrNull(dollars(m, "yes_bid")), askOrNull(dollars(m, "yes_ask")),
                quantity(m, "yes_bid_size"), quantity(m, "yes_ask_size"),
                dollars(m, "last_price"), quantity(m, "volume"));
    }

    /** Kalshi sends 0.00 for "no bid". */
    static BigDecimal bidOrNull(BigDecimal v) {
        return v == null || v.signum() <= 0 ? null : v;
    }

    /** Kalshi sends 1.00 for "no ask". */
    static BigDecimal askOrNull(BigDecimal v) {
        return v == null || v.compareTo(BigDecimal.ONE) >= 0 ? null : v;
    }

    private static Ohlc ohlc(JsonNode n, boolean bidSide) {
        if (n.isMissingNode() || n.isNull()) return null;
        java.util.function.UnaryOperator<BigDecimal> f = bidSide ? KalshiClient::bidOrNull : KalshiClient::askOrNull;
        BigDecimal ro = dollars(n, "open"), rh = dollars(n, "high"), rl = dollars(n, "low"), rc = dollars(n, "close");
        if (ro == null && rh == null && rl == null && rc == null) return null;
        BigDecimal o = f.apply(ro), h = f.apply(rh), l = f.apply(rl), c = f.apply(rc);
        boolean pulled = (ro != null && o == null) || (rh != null && h == null) || (rl != null && l == null)
                || (rc != null && c == null);
        return new Ohlc(o, h, l, c, pulled);
    }

    /** {@code <name>_dollars} as dollars, else {@code <name>} as cents. Null when neither is present. */
    static BigDecimal dollars(JsonNode obj, String name) {
        String d = text(obj, name + "_dollars");
        if (d != null && !d.isBlank()) return new BigDecimal(d);
        JsonNode cents = obj.get(name);
        if (cents != null && !cents.isNull() && cents.isNumber()) return cents.decimalValue().movePointLeft(2);
        return null;
    }

    /** {@code <name>_fp}, else {@code <name>}. Zero when neither is present. */
    static BigDecimal quantity(JsonNode obj, String name) {
        String fp = text(obj, name + "_fp");
        if (fp != null && !fp.isBlank()) return new BigDecimal(fp);
        JsonNode plain = obj.get(name);
        if (plain != null && plain.isNumber()) return plain.decimalValue();
        if (plain != null && plain.isTextual() && !plain.asText().isBlank()) return new BigDecimal(plain.asText());
        return BigDecimal.ZERO;
    }

    /** An ISO-8601 timestamp field, or null when absent or unparseable. */
    static Instant instant(JsonNode obj, String field) {
        String t = text(obj, field);
        if (t == null || t.isBlank()) return null;
        try {
            return Instant.parse(t);
        } catch (java.time.format.DateTimeParseException e) {
            return null;
        }
    }

    private static String text(JsonNode obj, String field) {
        JsonNode n = obj.get(field);
        return n == null || n.isNull() ? null : n.asText();
    }

    private static String firstNonBlank(String... values) {
        for (String v : values) if (v != null && !v.isBlank()) return v;
        return "";
    }

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8);
    }

    // ---- http ---------------------------------------------------------------------------------

    private JsonNode get(String path, Map<String, String> query) {
        return get(path, query, true);
    }

    /** {@code priority}: see {@link KalshiRateLimiter}. Report candle and trade reads pass false. */
    private JsonNode get(String path, Map<String, String> query, boolean priority) {
        StringBuilder url = new StringBuilder(base).append(path);
        char sep = '?';
        for (var e : query.entrySet()) {
            url.append(sep).append(enc(e.getKey())).append('=').append(enc(e.getValue()));
            sep = '&';
        }
        HttpRequest req = HttpRequest.newBuilder(URI.create(url.toString()))
                .timeout(Duration.ofSeconds(15))
                .header("Accept", "application/json")
                .GET().build();
        for (int attempt = 0; attempt < 4; attempt++) {
            try {
                limiter.acquire(priority); // every send, retries included
                HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
                noteServerDate(res);
                if (res.statusCode() == 429) {
                    // Pause everyone, not just this thread; the next acquire() waits it out.
                    limiter.pause(retryAfterNanos(res, attempt));
                    continue;
                }
                if (res.statusCode() / 100 != 2) {
                    throw new KalshiException("Kalshi answered " + res.statusCode() + " for " + path);
                }
                return mapper.readTree(res.body());
            } catch (IOException e) {
                throw new KalshiException("Kalshi request failed for " + path + ": " + e.getMessage());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new KalshiException("interrupted");
            }
        }
        throw new KalshiException("Kalshi kept rate-limiting " + path);
    }

    /** Retry-After in whole seconds when Kalshi sends one (capped), else the old 1/2/4/8 s ladder. */
    static long retryAfterNanos(HttpResponse<?> res, int attempt) {
        long seconds = 1L << attempt;
        var header = res.headers().firstValue("Retry-After");
        if (header.isPresent()) {
            try {
                seconds = Long.parseLong(header.get().trim());
            } catch (NumberFormatException ignored) {
                // An HTTP-date form is not handled: the ladder applies.
            }
        }
        return Duration.ofSeconds(Math.max(1, Math.min(seconds, MAX_PAUSE_SECONDS))).toNanos();
    }

    public static class KalshiException extends RuntimeException {
        public KalshiException(String message) {
            super(message);
        }
    }
}
