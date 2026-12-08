package com.ballknowers.draftsim.kalshi;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Batched candles: Kalshi's size limits, response keyed by ticker, and the report using one call for all markets. */
class KalshiCandlesBatchTest {

    @Test
    void batchSizeIsBoundedByTheTenThousandCandleCapAndTheHundredMarketCap() {
        // 6h lookback + 30 min window = 390 min (+1 boundary) -> 10000 / 391 = 25 markets
        assertEquals(25, KalshiClient.candleBatchSize(0, 390 * 60));
        // a short span would allow more than 100 markets: capped at 100
        assertEquals(100, KalshiClient.candleBatchSize(0, 60));
        // 60 markets x 390 min was refused by Kalshi, so the size must stay under 60
        assertTrue(KalshiClient.candleBatchSize(0, 390 * 60) < 60);
        // a span longer than the cap still makes progress
        assertEquals(1, KalshiClient.candleBatchSize(0, 20_000 * 60));
    }

    @Test
    void responseIsKeyedByMarketTickerNotRequestOrder() throws Exception {
        var body = new ObjectMapper().readTree("""
                {"markets":[
                  {"market_ticker":"B","candlesticks":[{"end_period_ts":120,"volume":"2"},{"end_period_ts":180,"volume":"1"}]},
                  {"market_ticker":"A","candlesticks":[{"end_period_ts":60,"volume":"5"}]}]}""");
        Map<String, List<KalshiClient.Candle>> got = KalshiClient.parseCandlesBatch(body);
        assertEquals(2, got.get("B").size());
        assertEquals(60L, got.get("A").get(0).endTs());
        assertNull(got.get("C"));
    }

    @Test
    void reportReadsCandlesOnceForAllMarketsAndTradesOnlyForMarketsThatMoved() {
        Instant newsAt = Instant.parse("2026-12-01T20:00:00Z");
        long n = newsAt.getEpochSecond();
        KalshiClient client = mock(KalshiClient.class);
        KalshiRepository repo = mock(KalshiRepository.class);
        when(repo.findNews(5L)).thenReturn(Optional.of(new KalshiRepository.News(5L, newsAt, "SAC", "Trey Lyles", "", "manual")));
        when(repo.newsMarkets(5L)).thenReturn(List.of(
                new KalshiRepository.NewsMarket("MOVED", "KXNBAPTS", "Trey Lyles: 10+"),
                new KalshiRepository.NewsMarket("STILL", "KXNBAPTS", "Trey Lyles: 15+")));
        when(client.now()).thenReturn(Instant.parse("2026-12-02T20:00:00Z"));
        KalshiClient.Ohlc bid = new KalshiClient.Ohlc(bd("0.40"), bd("0.40"), bd("0.40"), bd("0.40"));
        KalshiClient.Ohlc ask = new KalshiClient.Ohlc(bd("0.44"), bd("0.44"), bd("0.44"), bd("0.44"));
        KalshiClient.Ohlc bid2 = new KalshiClient.Ohlc(bd("0.30"), bd("0.30"), bd("0.30"), bd("0.30"));
        KalshiClient.Ohlc ask2 = new KalshiClient.Ohlc(bd("0.34"), bd("0.34"), bd("0.34"), bd("0.34"));
        when(client.candlesBatch(anyList(), anyLong(), anyLong())).thenReturn(Map.of(
                "MOVED", List.of(new KalshiClient.Candle(n - 120, bid, ask, BigDecimal.ONE),
                        new KalshiClient.Candle(n + 60, bid2, ask2, BigDecimal.ONE)),
                "STILL", List.of(new KalshiClient.Candle(n - 120, bid, ask, BigDecimal.ONE),
                        new KalshiClient.Candle(n + 60, bid, ask, BigDecimal.ONE))));
        when(client.trades(any(), anyLong(), anyLong())).thenReturn(List.of());

        KalshiService.Report r = new KalshiService(client, repo).report(5L, bd("0.03"), 30, false, null).orElseThrow();

        verify(client, times(1)).candlesBatch(anyList(), anyLong(), anyLong());
        verify(client, never()).candles(any(), any(), anyLong(), anyLong());
        verify(client, times(1)).trades(any(), anyLong(), anyLong());
        verify(client).trades(org.mockito.ArgumentMatchers.eq("MOVED"), anyLong(), anyLong());
        KalshiService.MarketRow still = r.rows().stream().filter(x -> x.ticker().equals("STILL")).findFirst().orElseThrow();
        assertNull(still.tradedContracts());
        assertEquals(0, still.trades());
        assertNull(still.problem());
    }

    @Test
    void aFailedBatchGivesEveryMarketTheProblemInsteadOfCrashing() {
        Instant newsAt = Instant.parse("2026-12-01T20:00:00Z");
        KalshiClient client = mock(KalshiClient.class);
        KalshiRepository repo = mock(KalshiRepository.class);
        when(repo.findNews(5L)).thenReturn(Optional.of(new KalshiRepository.News(5L, newsAt, "SAC", "Trey Lyles", "", "manual")));
        when(repo.newsMarkets(5L)).thenReturn(List.of(
                new KalshiRepository.NewsMarket("A", "KXNBAPTS", "Trey Lyles: 10+"),
                new KalshiRepository.NewsMarket("B", "KXNBAPTS", "Trey Lyles: 15+")));
        when(client.now()).thenReturn(Instant.parse("2026-12-02T20:00:00Z"));
        when(client.candlesBatch(anyList(), anyLong(), anyLong())).thenThrow(new KalshiClient.KalshiException("rate limited"));

        KalshiService.Report r = new KalshiService(client, repo).report(5L, bd("0.03"), 30, false, null).orElseThrow();

        assertEquals(2, r.rows().size());
        assertTrue(r.rows().stream().allMatch(x -> "rate limited".equals(x.problem())));
    }

    private static BigDecimal bd(String s) {
        return new BigDecimal(s);
    }
}
