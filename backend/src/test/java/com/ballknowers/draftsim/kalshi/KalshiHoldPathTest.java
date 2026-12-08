package com.ballknowers.draftsim.kalshi;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** The hold path: which lines, the span, per-line ends, carry-forward and when the answer may be cached. */
class KalshiHoldPathTest {

    static final Instant NEWS = Instant.parse("2026-12-01T20:00:00Z");
    static final long N = NEWS.getEpochSecond();

    private final KalshiClient client = mock(KalshiClient.class);
    private final KalshiRepository repo = mock(KalshiRepository.class);

    private KalshiService service(Instant now, KalshiClient.Settlement... settlements) {
        when(repo.findNews(5L)).thenReturn(Optional.of(new KalshiRepository.News(5L, NEWS, "SAC", "Trey Lyles", "", "manual")));
        when(repo.newsMarkets(5L)).thenReturn(List.of(
                new KalshiRepository.NewsMarket("EARLY", "KXNBAPTS", "Trey Lyles: 10+"),
                new KalshiRepository.NewsMarket("LATE", "KXNBAPTS", "Trey Lyles: 20+"),
                new KalshiRepository.NewsMarket("OTHER", "KXNBAPTS", "Someone Else: 10+"),
                new KalshiRepository.NewsMarket("REB", "KXNBAREB", "Trey Lyles: 5+")));
        when(client.now()).thenReturn(now);
        when(client.settlements(anyList())).thenReturn(List.of(settlements));
        return new KalshiService(client, repo);
    }

    private static KalshiClient.Settlement settled(String t, String status, String result, String value, long settledTs) {
        return new KalshiClient.Settlement(t, status, result, new BigDecimal(value), Instant.ofEpochSecond(settledTs),
                Instant.ofEpochSecond(settledTs - 2));
    }

    private static KalshiClient.Candle candle(long end, String bid, String ask) {
        return new KalshiClient.Candle(end, bid == null ? null : o(bid, true), ask == null ? null : o(ask, false), BigDecimal.ONE);
    }

    private static KalshiClient.Ohlc o(String v, boolean bid) {
        BigDecimal b = new BigDecimal(v);
        return new KalshiClient.Ohlc(b, b, b, b);
    }

    @Test
    void usesTheReportsScopingAndSpansFromTheNewsToTheLastSettlement() {
        KalshiService s = service(Instant.parse("2026-12-02T20:00:00Z"),
                settled("EARLY", "finalized", "yes", "1.00", N + 3000),
                settled("LATE", "finalized", "no", "0.00", N + 9000));
        when(client.candlesBatch(anyList(), anyLong(), anyLong())).thenReturn(Map.of());

        KalshiService.HoldPath p = s.holdPath(5L, false).orElseThrow();

        // The player is named (Trey Lyles), so his rebounds line is in too; the other player's line is not.
        assertEquals(List.of("EARLY", "LATE", "REB"), p.lines().stream().map(KalshiService.HoldLine::ticker).toList());
        ArgumentCaptor<Long> from = ArgumentCaptor.forClass(Long.class);
        ArgumentCaptor<Long> to = ArgumentCaptor.forClass(Long.class);
        verify(client).candlesBatch(anyList(), from.capture(), to.capture());
        assertEquals(N, from.getValue());
        // REB has no settlement answer: it runs to now (a day later), which is the latest end.
        assertEquals(Instant.parse("2026-12-02T20:00:00Z").getEpochSecond(), to.getValue());
    }

    @Test
    void eachLinesPointsStopAtItsOwnSettlement() {
        KalshiService s = service(Instant.parse("2026-12-02T20:00:00Z"),
                settled("EARLY", "finalized", "yes", "1.00", N + 180),
                settled("LATE", "finalized", "no", "0.00", N + 600),
                settled("REB", "finalized", "no", "0.00", N + 600));
        when(client.candlesBatch(anyList(), anyLong(), anyLong())).thenReturn(Map.of(
                "EARLY", List.of(candle(N + 60, "0.40", "0.44"), candle(N + 120, "0.50", "0.54"), candle(N + 240, "0.90", "0.94")),
                "LATE", List.of(candle(N + 60, "0.20", "0.24"), candle(N + 240, "0.10", "0.14"))));

        KalshiService.HoldPath p = s.holdPath(5L, false).orElseThrow();

        List<List<Object>> early = p.lines().get(0).points();
        assertEquals(2, early.size(), "the 4-minute candle is after EARLY settled at 3 minutes");
        assertEquals(N + 120, early.get(1).get(0));
        assertEquals(2, p.lines().get(1).points().size());
        assertEquals(Instant.ofEpochSecond(N + 180), p.lines().get(0).settledAt());
        assertEquals("yes", p.lines().get(0).result());
    }

    @Test
    void aSideMissingFromACandleCarriesTheLastKnownValueAndNeverInventsOne() {
        List<List<Object>> pts = KalshiService.holdPoints(List.of(
                candle(N + 60, null, "0.44"),
                candle(N + 120, "0.40", null),
                candle(N + 180, null, null)), N, N + 600);

        assertNull(pts.get(0).get(1), "no bid has ever been seen");
        assertEquals(new BigDecimal("0.44"), pts.get(0).get(2));
        assertEquals(new BigDecimal("0.40"), pts.get(1).get(1));
        assertEquals(new BigDecimal("0.44"), pts.get(1).get(2), "ask carried forward");
        assertEquals(new BigDecimal("0.40"), pts.get(2).get(1));
        assertEquals(new BigDecimal("0.44"), pts.get(2).get(2));
    }

    @Test
    void candlesBeforeTheNewsAreOnlyUsedToCarryForward() {
        List<List<Object>> pts = KalshiService.holdPoints(List.of(
                candle(N - 60, "0.30", "0.34"), candle(N + 60, null, "0.50")), N, N + 600);
        assertEquals(1, pts.size());
        assertEquals(new BigDecimal("0.30"), pts.get(0).get(1));
    }

    @Test
    void aFinalizedPathIsCachedAndAnOpenOneIsNot() {
        KalshiService done = service(Instant.parse("2026-12-02T20:00:00Z"),
                settled("EARLY", "finalized", "yes", "1.00", N + 180),
                settled("LATE", "finalized", "no", "0.00", N + 600),
                settled("REB", "finalized", "no", "0.00", N + 600));
        when(client.candlesBatch(anyList(), anyLong(), anyLong())).thenReturn(Map.of());
        done.holdPath(5L, false).orElseThrow();
        done.holdPath(5L, false).orElseThrow();
        verify(client, times(1)).candlesBatch(anyList(), anyLong(), anyLong());
        verify(client, times(1)).settlements(anyList());
    }

    @Test
    void aPathWithAnOpenLineIsNeverCachedAndRunsToCloseTimeOrNow() {
        Instant now = Instant.parse("2026-12-01T22:00:00Z");
        KalshiService open = service(now,
                settled("EARLY", "finalized", "yes", "1.00", N + 180),
                new KalshiClient.Settlement("LATE", "active", "", null, null, Instant.parse("2026-12-01T21:00:00Z")),
                new KalshiClient.Settlement("REB", "active", "", null, null, null));
        when(client.candlesBatch(anyList(), anyLong(), anyLong())).thenReturn(Map.of());

        KalshiService.HoldPath p = open.holdPath(5L, false).orElseThrow();
        assertNull(p.lines().get(1).result());
        assertNull(p.lines().get(1).value());
        open.holdPath(5L, false).orElseThrow();

        verify(client, times(2)).candlesBatch(anyList(), anyLong(), anyLong());
        assertEquals(Instant.parse("2026-12-01T21:00:00Z").getEpochSecond(),
                KalshiService.holdEnd(new KalshiClient.Settlement("LATE", "active", "", null, null, Instant.parse("2026-12-01T21:00:00Z")), now, N));
        assertEquals(now.getEpochSecond(), KalshiService.holdEnd(null, now, N));
    }

    @Test
    void aLineKalshiNeverAnsweredIsCappedSoTheCandleRequestStaysUnderKalshisLimit() {
        // A week later: REB has no answer, so it would run to now (10,080 minutes) and one market alone would be over 10,000.
        Instant week = NEWS.plusSeconds(7 * 24 * 3600L);
        assertEquals(N + KalshiService.MAX_HOLD_SECONDS, KalshiService.holdEnd(null, week, N));
        KalshiService s = service(week, settled("EARLY", "finalized", "yes", "1.00", N + 180));
        when(client.candlesBatch(anyList(), anyLong(), anyLong())).thenReturn(Map.of());
        s.holdPath(5L, false).orElseThrow();
        ArgumentCaptor<Long> to = ArgumentCaptor.forClass(Long.class);
        verify(client).candlesBatch(anyList(), anyLong(), to.capture());
        long minutes = (to.getValue() - N) / 60 + 1;
        assertTrue(minutes <= KalshiClient.MAX_BATCH_CANDLES, "one market's span fits Kalshi's candle cap: " + minutes);
        assertTrue(KalshiClient.candleBatchSize(N, to.getValue()) >= 1);
    }

    @Test
    void anEventWithNoStoredMarketsHasNoPathAndDoesNotReadWhatIsOpenNow() {
        when(repo.findNews(5L)).thenReturn(Optional.of(new KalshiRepository.News(5L, NEWS, "SAC", "Trey Lyles", "", "manual")));
        when(repo.newsMarkets(5L)).thenReturn(List.of());
        when(client.now()).thenReturn(Instant.parse("2026-12-02T20:00:00Z"));
        KalshiService.HoldPath p = new KalshiService(client, repo).holdPath(5L, false).orElseThrow();
        assertTrue(p.lines().isEmpty());
        verify(client, times(0)).candlesBatch(anyList(), anyLong(), anyLong());
        verify(client, times(0)).settlements(anyList());
    }

    @Test
    void aPulledQuoteIsNullUntilARealOneReturnsAndIsNotCarriedFromBeforeThePull() {
        KalshiClient.Ohlc pulledAsk = new KalshiClient.Ohlc(null, null, null, null, true);
        List<List<Object>> pts = KalshiService.holdPoints(List.of(
                candle(N + 60, "0.18", "0.52"),
                new KalshiClient.Candle(N + 120, o("0.18", true), pulledAsk, BigDecimal.ONE),
                candle(N + 180, "0.20", null),
                candle(N + 240, "0.20", "0.55")), N, N + 600);

        assertEquals(new BigDecimal("0.52"), pts.get(0).get(2));
        assertNull(pts.get(1).get(2), "the ask was pulled: not the 52 cents from before");
        assertNull(pts.get(2).get(2), "a candle that omits the ask says nothing, so it is still pulled");
        assertEquals(new BigDecimal("0.55"), pts.get(3).get(2));
        assertEquals(new BigDecimal("0.20"), pts.get(2).get(1));
    }

    @Test
    void aLineIsMarkedFinalizedOnlyWhenKalshiHasFinalizedIt() {
        KalshiService s = service(Instant.parse("2026-12-01T22:00:00Z"),
                settled("EARLY", "finalized", "yes", "1.00", N + 180),
                new KalshiClient.Settlement("LATE", "active", "", null, null, null));
        when(client.candlesBatch(anyList(), anyLong(), anyLong())).thenReturn(Map.of());
        KalshiService.HoldPath p = s.holdPath(5L, false).orElseThrow();
        assertTrue(p.lines().get(0).finalized());
        assertTrue(!p.lines().get(1).finalized());
        assertTrue(!p.lines().get(2).finalized(), "no answer at all");
    }

    @Test
    void anUnknownNewsIsEmptyAndSettlementParsingKeepsTheTimes() throws Exception {
        when(repo.findNews(9L)).thenReturn(Optional.empty());
        assertTrue(new KalshiService(client, repo).holdPath(9L, false).isEmpty());

        var node = new ObjectMapper().readTree("{\"ticker\":\"X\",\"status\":\"finalized\",\"result\":\"yes\","
                + "\"settlement_value_dollars\":\"1.0000\",\"settlement_ts\":\"2026-12-08T03:50:09Z\","
                + "\"close_time\":\"2026-12-08T03:48:07Z\"}");
        assertEquals(Instant.parse("2026-12-08T03:50:09Z"), KalshiClient.instant(node, "settlement_ts"));
        assertNull(KalshiClient.instant(node, "nope"));
        assertNull(KalshiClient.instant(new ObjectMapper().readTree("{\"settlement_ts\":\"garbage\"}"), "settlement_ts"));
    }
}
