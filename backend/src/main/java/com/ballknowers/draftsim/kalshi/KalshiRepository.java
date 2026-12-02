package com.ballknowers.draftsim.kalshi;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** SQL for the Kalshi stale-prop watcher (claude/kalshi-stale-watch.md). */
@Repository
public class KalshiRepository {

    private final JdbcTemplate jdbc;

    public KalshiRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** {@code source}: manual (logged on the page) or auto (KalshiNewsDetector). */
    public record News(long id, Instant ts, String team, String player, String note, String source, String subject) {
        private static final Pattern OLD_AUTO = Pattern.compile("^Auto: \\d+ of \\d+ (.+?) props repriced");
        private static final Pattern NEW_AUTO = Pattern.compile("^Auto: (.+?) props (?:down|up|widened|mixed): \\d+ of \\d+ repriced");

        public News(long id, Instant ts, String team, String player, String note, String source) {
            this(id, ts, team, player, note, source, subjectOf(player, source, note));
        }

        /**
         * Who the news is about: the player when one was given; else, for an automatic event, the name in its note
         * (older auto events were logged with no player); else null. Read-time only, nothing is stored.
         */
        static String subjectOf(String player, String source, String note) {
            if (player != null && !player.isBlank()) return player.trim();
            if (!"auto".equals(source) || note == null) return null;
            for (Pattern p : new Pattern[] {NEW_AUTO, OLD_AUTO}) {
                Matcher m = p.matcher(note);
                if (m.find()) return m.group(1).trim();
            }
            return null;
        }
    }

    /** One stored quote change. Prices in dollars; any can be null. */
    public record Quote(Instant ts, BigDecimal yesBid, BigDecimal yesAsk) {}

    /** timestamptz binds as OffsetDateTime, never java.sql.Timestamp (claude/lessons.md). */
    private static OffsetDateTime odt(Instant i) {
        return OffsetDateTime.ofInstant(i, ZoneOffset.UTC);
    }

    public News insertNews(Instant ts, String team, String player, String note, String source) {
        Long id = jdbc.queryForObject(
                "insert into kalshi_news (ts, team, player, note, source) values (?, ?, ?, ?, ?) returning id",
                Long.class, odt(ts), team, player, note, source);
        return new News(id, ts, team, player, note, source);
    }

    public List<News> listNews(int limit) {
        return jdbc.query("select id, ts, team, player, note, source from kalshi_news order by ts desc limit ?",
                (rs, i) -> new News(rs.getLong(1), rs.getObject(2, OffsetDateTime.class).toInstant(), rs.getString(3),
                        rs.getString(4), rs.getString(5), rs.getString(6)), limit);
    }

    public Optional<News> findNews(long id) {
        return jdbc.query("select id, ts, team, player, note, source from kalshi_news where id = ?",
                (rs, i) -> new News(rs.getLong(1), rs.getObject(2, OffsetDateTime.class).toInstant(), rs.getString(3),
                        rs.getString(4), rs.getString(5), rs.getString(6)), id).stream().findFirst();
    }

    public record NewsMarket(String ticker, String series, String label) {}

    public void insertNewsMarkets(long newsId, List<KalshiClient.Market> markets) {
        jdbc.batchUpdate("""
                insert into kalshi_news_market (news_id, ticker, series, label) values (?, ?, ?, ?)
                on conflict do nothing
                """, markets, 500, (ps, m) -> {
            ps.setLong(1, newsId);
            ps.setString(2, m.ticker());
            ps.setString(3, m.series());
            ps.setString(4, m.label());
        });
    }

    public List<NewsMarket> newsMarkets(long newsId) {
        return jdbc.query("select ticker, series, label from kalshi_news_market where news_id = ? order by series, label",
                (rs, i) -> new NewsMarket(rs.getString(1), rs.getString(2), rs.getString(3)), newsId);
    }

    public boolean deleteNews(long id) {
        return jdbc.update("delete from kalshi_news where id = ?", id) > 0;
    }

    public void insertQuotes(Instant ts, List<KalshiClient.Market> changed) {
        if (changed.isEmpty()) return;
        OffsetDateTime t = odt(ts);
        jdbc.batchUpdate("""
                insert into kalshi_quote (ts, ticker, event_ticker, series, label, yes_bid, yes_ask,
                                          yes_bid_size, yes_ask_size, last_price, volume)
                values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, changed, 500, (ps, m) -> {
            ps.setObject(1, t);
            ps.setString(2, m.ticker());
            ps.setString(3, m.eventTicker());
            ps.setString(4, m.series());
            ps.setString(5, m.label());
            ps.setBigDecimal(6, m.yesBid());
            ps.setBigDecimal(7, m.yesAsk());
            ps.setBigDecimal(8, m.yesBidSize());
            ps.setBigDecimal(9, m.yesAskSize());
            ps.setBigDecimal(10, m.lastPrice());
            ps.setBigDecimal(11, m.volume());
        });
    }

    /** Stored quote changes for one ticker in {@code (after, to]}, oldest first. Full precision, not seconds (CR-09). */
    public List<Quote> quotesAfter(String ticker, Instant after, Instant to) {
        return jdbc.query("""
                select ts, yes_bid, yes_ask from kalshi_quote
                where ticker = ? and ts > ? and ts <= ? order by ts
                """, (rs, i) -> new Quote(rs.getObject(1, OffsetDateTime.class).toInstant(), rs.getBigDecimal(2), rs.getBigDecimal(3)),
                ticker, odt(after), odt(to));
    }

    /** The last stored quote at or before {@code at}, if any. */
    public Optional<Quote> quoteAtOrBefore(String ticker, Instant at) {
        return jdbc.query("""
                select ts, yes_bid, yes_ask from kalshi_quote
                where ticker = ? and ts <= ? order by ts desc limit 1
                """, (rs, i) -> new Quote(rs.getObject(1, OffsetDateTime.class).toInstant(), rs.getBigDecimal(2), rs.getBigDecimal(3)),
                ticker, odt(at)).stream().findFirst();
    }

    public long startPollRun(Instant at) {
        return jdbc.queryForObject("insert into kalshi_poll_run (started_at) values (?) returning id", Long.class, odt(at));
    }

    public void notePoll(long runId, Instant at) {
        jdbc.update("update kalshi_poll_run set last_poll_at = ? where id = ?", odt(at), runId);
    }

    /** True when a single poller run started at or before {@code from} and was still polling at {@code to}. */
    public boolean pollerCovered(Instant from, Instant to) {
        Boolean b = jdbc.queryForObject(
                "select exists (select 1 from kalshi_poll_run where started_at <= ? and last_poll_at >= ?)",
                Boolean.class, odt(from), odt(to));
        return Boolean.TRUE.equals(b);
    }

    public long pruneQuotesBefore(Instant cutoff) {
        jdbc.update("delete from kalshi_poll_run where coalesce(last_poll_at, started_at) < ?", odt(cutoff));
        return jdbc.update("delete from kalshi_quote where ts < ?", odt(cutoff));
    }

    public record QuoteStats(long rows, Instant first, Instant last) {}

    /**
     * Row count is the planner's estimate, not count(*): this is read every 15 s while the page is open and the table
     * can hold millions of rows (CR-07). min/max come off the ts index.
     */
    public QuoteStats quoteStats() {
        return jdbc.queryForObject("""
                select greatest(coalesce((select reltuples::bigint from pg_class where relname = 'kalshi_quote'), 0), 0),
                       (select min(ts) from kalshi_quote), (select max(ts) from kalshi_quote)
                """, (rs, i) -> {
            OffsetDateTime f = rs.getObject(2, OffsetDateTime.class), l = rs.getObject(3, OffsetDateTime.class);
            return new QuoteStats(rs.getLong(1), f == null ? null : f.toInstant(), l == null ? null : l.toInstant());
        });
    }
}
