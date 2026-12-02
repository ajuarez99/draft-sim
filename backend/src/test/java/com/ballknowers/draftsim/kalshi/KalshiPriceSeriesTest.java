package com.ballknowers.draftsim.kalshi;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** The price chart's series: same source and same stale-fill rule as the report. Mocked client and repository. */
class KalshiPriceSeriesTest {

    private static final BigDecimal T = new BigDecimal("0.03");
    private static final String TICKER = "KXNBAPTS-26DEC01SACLAL-SACTLYLES3-10";
    private static final Instant NEWS_AT = Instant.parse("2026-12-01T20:00:00Z");
    private static final long N = NEWS_AT.getEpochSecond();

    private static BigDecimal d(String s) {
        return new BigDecimal(s);
    }

    private static KalshiClient.Ohlc o(String v) {
        return new KalshiClient.Ohlc(d(v), d(v), d(v), d(v));
    }

    private final KalshiClient client = mock(KalshiClient.class);
    private final KalshiRepository repo = mock(KalshiRepository.class);

    private KalshiService service() {
        when(repo.findNews(5L)).thenReturn(Optional.of(new KalshiRepository.News(5L, NEWS_AT, "SAC", "Trey Lyles", "", "manual")));
        when(repo.newsMarkets(5L)).thenReturn(List.of(new KalshiRepository.NewsMarket(TICKER, "KXNBAPTS", "Trey Lyles: 10+")));
        when(client.now()).thenReturn(Instant.parse("2026-12-02T20:00:00Z"));
        return new KalshiService(client, repo);
    }

    @Test
    void minuteCandlesBecomePointsWithACarriedLeadAndTheStaleFillsMarked() {
        KalshiService s = service();
        when(client.candles(eq("KXNBAPTS"), eq(TICKER), anyLong(), anyLong())).thenReturn(List.of(
                new KalshiClient.Candle(N - 3600, o("0.40"), o("0.44"), BigDecimal.ONE),
                new KalshiClient.Candle(N - 120, o("0.40"), o("0.44"), BigDecimal.ONE),
                new KalshiClient.Candle(N + 60, o("0.30"), o("0.34"), BigDecimal.ONE)));
        when(client.trades(eq(TICKER), anyLong(), anyLong())).thenReturn(List.of(
                new KalshiClient.Trade(Instant.ofEpochSecond(N + 50), d("0.30"), d("3"), "yes"),
                new KalshiClient.Trade(Instant.ofEpochSecond(N + 30), d("0.44"), d("5"), "yes")));

        KalshiService.PriceSeries ps = s.priceSeries(5L, TICKER, T, 30).orElseThrow();

        assertEquals("minute", ps.resolution());
        assertEquals(d("0.40"), ps.preBid());
        assertEquals(d("0.44"), ps.preAsk());
        assertEquals(-600, ps.fromT());
        assertEquals(1800, ps.toT());
        assertTrue(ps.windowClosed());
        assertEquals(List.of(-600L, -120L, 60L), ps.points().stream().map(KalshiService.PricePoint::t).toList());
        assertEquals(d("0.40"), ps.points().get(0).bid()); // carried from the candle an hour earlier
        assertEquals(d("0.30"), ps.points().get(2).bid());
        assertEquals(0L, ps.delayLowSeconds());
        assertEquals(60L, ps.delayHighSeconds());
        // sorted by time; only the fill at the OLD ask is marked
        assertEquals(List.of(30L, 50L), ps.trades().stream().map(KalshiService.TradePoint::t).toList());
        assertTrue(ps.trades().get(0).atOldPrice());
        assertFalse(ps.trades().get(1).atOldPrice());
        assertFalse(ps.tradesTruncated());
    }

    @Test
    void aTradeWithNoPriceIsLeftOutRatherThanPlottedAtZero() {
        KalshiService s = service();
        when(client.candles(eq("KXNBAPTS"), eq(TICKER), anyLong(), anyLong())).thenReturn(List.of(
                new KalshiClient.Candle(N - 120, o("0.40"), o("0.44"), BigDecimal.ONE),
                new KalshiClient.Candle(N + 60, o("0.30"), o("0.34"), BigDecimal.ONE)));
        when(client.trades(eq(TICKER), anyLong(), anyLong())).thenReturn(List.of(
                new KalshiClient.Trade(Instant.ofEpochSecond(N + 20), null, d("2"), "yes"),
                new KalshiClient.Trade(Instant.ofEpochSecond(N + 30), d("0.44"), d("5"), "yes")));
        KalshiService.PriceSeries ps = s.priceSeries(5L, TICKER, T, 30).orElseThrow();
        assertEquals(List.of(30L), ps.trades().stream().map(KalshiService.TradePoint::t).toList());
    }

    @Test
    void aTickerThatIsNotOneOfTheEventsMarketsIsEmpty() {
        KalshiService s = service();
        assertTrue(s.priceSeries(5L, "KXNBAPTS-NOT-A-MARKET", T, 30).isEmpty());
        when(repo.findNews(99L)).thenReturn(Optional.empty());
        assertTrue(s.priceSeries(99L, TICKER, T, 30).isEmpty());
    }

    @Test
    void noQuoteBeforeTheNewsGivesAnEmptySeriesNotAnInventedOne() {
        KalshiService s = service();
        when(client.candles(any(), any(), anyLong(), anyLong())).thenReturn(List.of());
        KalshiService.PriceSeries ps = s.priceSeries(5L, TICKER, T, 30).orElseThrow();
        assertTrue(ps.points().isEmpty());
        assertEquals(null, ps.preBid());
        assertEquals(null, ps.resolution());
    }
}
