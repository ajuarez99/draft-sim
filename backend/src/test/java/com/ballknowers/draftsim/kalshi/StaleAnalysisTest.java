package com.ballknowers.draftsim.kalshi;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Exact-output tests for the stale-quote math, and the parsers against a real (trimmed) Kalshi payload. */
class StaleAnalysisTest {

    private static final BigDecimal T3 = new BigDecimal("0.03");
    private static final long NEWS = 1_000_020; // 20 s into the minute that ends at 1_000_060

    private static BigDecimal d(String s) {
        return new BigDecimal(s);
    }

    private static KalshiClient.Ohlc flat(String v) {
        return new KalshiClient.Ohlc(d(v), d(v), d(v), d(v));
    }

    private static KalshiClient.Candle candle(long end, String bid, String ask) {
        return new KalshiClient.Candle(end, bid == null ? null : flat(bid), ask == null ? null : flat(ask), BigDecimal.ZERO);
    }

    @Test
    void preQuoteIsTheLastCloseBeforeNewsAndTheMoveIsTheFirstCandleReachingTheThreshold() {
        List<KalshiClient.Candle> candles = List.of(
                candle(999_940, "0.20", "0.25"),
                candle(1_000_000, "0.22", "0.26"),   // last candle ending before the news: pre = 0.22/0.26
                candle(1_000_060, "0.23", "0.27"),   // straddles the news, moves only 1¢
                candle(1_000_120, "0.24", "0.28"),   // 2¢: under the threshold
                candle(1_000_180, "0.30", "0.33"),   // 8¢ on the bid: the move
                candle(1_000_240, "0.40", "0.42"));
        StaleAnalysis.Move m = StaleAnalysis.fromCandles(candles, NEWS, T3);
        assertEquals(d("0.22"), m.preBid());
        assertEquals(d("0.26"), m.preAsk());
        assertEquals(1_000_180L, m.moveTs());
        assertEquals(100L, m.delayLow());   // 1_000_120 - 1_000_020
        assertEquals(160L, m.delayHigh());  // 1_000_180 - 1_000_020
        assertEquals(d("0.30"), m.postBid());
        assertFalse(m.movedInNewsMinute());
        assertEquals(StaleAnalysis.Resolution.MINUTE, m.resolution());
    }

    @Test
    void aMoveInsideTheStraddlingMinuteIsFlaggedAndItsLowerBoundIsZero() {
        List<KalshiClient.Candle> candles = List.of(
                candle(1_000_000, "0.22", "0.26"),
                candle(1_000_060, "0.22", "0.35"));
        StaleAnalysis.Move m = StaleAnalysis.fromCandles(candles, NEWS, T3);
        assertTrue(m.movedInNewsMinute());
        assertEquals(0L, m.delayLow());
        assertEquals(40L, m.delayHigh());
    }

    @Test
    void anIntraMinuteSpikeCountsEvenWhenTheCloseIsBack() {
        KalshiClient.Candle spike = new KalshiClient.Candle(1_000_120, flat("0.22"),
                new KalshiClient.Ohlc(d("0.26"), d("0.30"), d("0.26"), d("0.26")), BigDecimal.ZERO);
        StaleAnalysis.Move m = StaleAnalysis.fromCandles(List.of(candle(1_000_000, "0.22", "0.26"), spike), NEWS, T3);
        assertEquals(1_000_120L, m.moveTs());
    }

    @Test
    void noMoveMeansNoDelayAndNoPreQuoteMeansNoAnswer() {
        StaleAnalysis.Move m = StaleAnalysis.fromCandles(
                List.of(candle(1_000_000, "0.22", "0.26"), candle(1_000_120, "0.23", "0.27")), NEWS, T3);
        assertNull(m.moveTs());
        assertNull(m.delayHigh());
        assertNull(StaleAnalysis.fromCandles(List.of(candle(1_000_120, "0.23", "0.27")), NEWS, T3));
        // A candle with no quote on either side before the news (Kalshi omits the side) is not a pre-news quote.
        assertNull(StaleAnalysis.fromCandles(List.of(candle(1_000_000, null, null), candle(1_000_120, "0.5", "0.6")), NEWS, T3));
    }

    @Test
    void quotesGiveAnExactDelay() {
        var pre = new KalshiRepository.Quote(Instant.ofEpochSecond(NEWS - 30), d("0.22"), d("0.26"));
        var after = List.of(
                new KalshiRepository.Quote(Instant.ofEpochSecond(NEWS + 15), d("0.23"), d("0.26")),
                new KalshiRepository.Quote(Instant.ofEpochSecond(NEWS + 45), d("0.22"), d("0.31")));
        StaleAnalysis.Move m = StaleAnalysis.fromQuotes(pre, after, Instant.ofEpochSecond(NEWS), T3);
        assertEquals(45L, m.delayLow());
        assertEquals(45L, m.delayHigh());
        assertEquals(StaleAnalysis.Resolution.SECONDS, m.resolution());
    }

    @Test
    void staleFillsAreOnlyTakersHittingTheOldQuoteAndEdgeFavoursTheSideTheNewsMovedTo() {
        // Pre 0.22/0.26, news is good for YES, post 0.40/0.44 (mid 0.42).
        List<KalshiClient.Trade> trades = List.of(
                new KalshiClient.Trade(Instant.EPOCH, d("0.26"), d("10"), "yes"),  // lifted the stale ask: stale
                new KalshiClient.Trade(Instant.EPOCH, d("0.27"), d("5"), "yes"),   // within 1¢: stale
                new KalshiClient.Trade(Instant.EPOCH, d("0.35"), d("100"), "yes"), // a new price: not stale
                new KalshiClient.Trade(Instant.EPOCH, d("0.22"), d("4"), "no"));   // sold yes at the stale bid: stale, wrong side
        StaleAnalysis.Fills f = StaleAnalysis.fills(trades, d("0.22"), d("0.26"), d("0.40"), d("0.44"));
        assertEquals(0, f.totalContracts().compareTo(d("119")));
        assertEquals(4, f.totalTrades());
        assertEquals(0, f.staleContracts().compareTo(d("19")));
        assertEquals(3, f.staleTrades());
        // 10×(0.42−0.26) + 5×(0.42−0.27) + 4×(0.22−0.42) = 1.60 + 0.75 − 0.80 = 1.55
        assertEquals(d("1.55"), f.edgeEstimate());
        // cost: 10×0.26 + 5×0.27 + 4×(1−0.22) = 2.60 + 1.35 + 3.12 = 7.07
        assertEquals(d("7.07"), f.staleCost());
        // fee: 0.07 × (10×0.26×0.74 + 5×0.27×0.73 + 4×0.22×0.78) = 0.07 × (1.924 + 0.9855 + 0.6864) = 0.2517...
        assertEquals(d("0.25"), f.feeEstimate());
    }

    @Test
    void noPostQuoteMeansNoEdgeRatherThanZero() {
        StaleAnalysis.Fills f = StaleAnalysis.fills(
                List.of(new KalshiClient.Trade(Instant.EPOCH, d("0.26"), d("10"), "yes")), d("0.22"), d("0.26"), null, d("0.30"));
        assertNull(f.edgeEstimate());
        assertEquals(0, f.staleContracts().compareTo(d("10")));
    }

    @Test
    void pollerWritesEveryMarketFirstThenOnlyChanges() {
        var a = market("A", "0.22", "0.26");
        var b = market("B", "0.50", "0.55");
        Map<String, KalshiPoller.Key> last = new HashMap<>();
        assertEquals(2, KalshiPoller.changedSince(List.of(a, b), last).size());
        last.put("A", KalshiPoller.Key.of(a));
        last.put("B", KalshiPoller.Key.of(b));
        // Same quote written with different trailing zeros is not a change.
        assertEquals(0, KalshiPoller.changedSince(List.of(market("A", "0.2200", "0.26"), b), last).size());
        // A size-only change is not a change either (it would add ~28% more rows, measured).
        var resized = new KalshiClient.Market("A", "E", "KXNBAPTS", "A", d("0.22"), d("0.26"), d("500"), d("9"), null, BigDecimal.ZERO);
        assertEquals(0, KalshiPoller.changedSince(List.of(resized, b), last).size());
        assertEquals(List.of("B"), KalshiPoller.changedSince(List.of(a, market("B", "0.51", "0.55")), last)
                .stream().map(KalshiClient.Market::ticker).toList());
    }

    private static KalshiClient.Market market(String t, String bid, String ask) {
        return new KalshiClient.Market(t, "E", "KXNBAPTS", t, d(bid), d(ask), d("1"), d("1"), null, BigDecimal.ZERO);
    }

    @Test
    void parsesARealMarketPayloadAndReadsThePlayersTeamFromTheTicker() throws Exception {
        // Trimmed from GET /markets?series_ticker=KXNBAPTS on 2026-11-30.
        String json = """
                {"event_ticker":"KXNBAPTS-26NOV30WASCHA","last_price_dollars":"0.0000","ticker":"KXNBAPTS-26NOV30WASCHA-CHACWHITE3-30",
                 "title":"Coby White: 30+ points","volume_fp":"12.50","yes_ask_dollars":"0.2300","yes_ask_size_fp":"20.00",
                 "yes_bid_dollars":"0.0000","yes_bid_size_fp":"0.00","yes_sub_title":"Coby White: 30+"}""";
        KalshiClient.Market m = KalshiClient.parseMarket(new ObjectMapper().readTree(json), "KXNBAPTS");
        assertEquals("Coby White: 30+", m.label());
        assertEquals(d("0.2300"), m.yesAsk());
        assertEquals(d("20.00"), m.yesAskSize());
        assertEquals(d("12.50"), m.volume());
        assertEquals("CHA", m.playerTeam());
        // Cents fallback, as the script had it.
        var cents = KalshiClient.parseMarket(new ObjectMapper().readTree("{\"ticker\":\"X-Y-DETZ-1\",\"yes_bid\":24}"), "S");
        assertEquals(0, cents.yesBid().compareTo(d("0.24")));
        assertEquals("DET", cents.playerTeam());
    }

    // ---- code review CR-01: Kalshi's 0.00 bid / 1.00 ask placeholders mean "no quote", never a price ----

    @Test
    void placeholdersParseAsNoQuote() throws Exception {
        var om = new ObjectMapper();
        var m = KalshiClient.parseMarket(om.readTree(
                "{\"ticker\":\"X-Y-DETZ-1\",\"yes_bid_dollars\":\"0.0000\",\"yes_ask_dollars\":\"1.0000\"}"), "S");
        assertNull(m.yesBid());
        assertNull(m.yesAsk());
        assertEquals(d("0.01"), KalshiClient.bidOrNull(d("0.01")));
        assertEquals(d("0.99"), KalshiClient.askOrNull(d("0.99")));
    }

    private static KalshiClient.Ohlc pulledSide() {
        return new KalshiClient.Ohlc(null, null, null, null, true);
    }

    @Test
    void aPulledAskIsItsOwnKindOfMoveAndLeavesNoMid() {
        // Pre 0.69/0.70. Next candle: bid unchanged, ask pulled (Kalshi sent 1.00). That is the stale quote going away.
        List<KalshiClient.Candle> candles = List.of(
                candle(1_000_000, "0.69", "0.70"),
                new KalshiClient.Candle(1_000_120, flat("0.69"), pulledSide(), BigDecimal.ZERO));
        StaleAnalysis.Move m = StaleAnalysis.fromCandles(candles, NEWS, T3);
        assertEquals(1_000_120L, m.moveTs());
        assertTrue(m.pulled());
        assertNull(m.postAsk());
        // A yes fill at the old ask before the pull: edge must be unknown, not the +14.50 a 1.00 "ask" would invent.
        StaleAnalysis.Fills f = StaleAnalysis.fills(
                List.of(new KalshiClient.Trade(Instant.EPOCH, d("0.70"), d("50"), "yes")),
                m.preBid(), m.preAsk(), m.postBid(), m.postAsk());
        assertNull(f.edgeEstimate());
        assertEquals(0, f.staleContracts().compareTo(d("50")));
    }

    @Test
    void aBidAppearingWhereThereWasNoneIsNotAMove() {
        // Pre: ask only (no bid). A bid of 0.03 appearing later must not count as the bid moving 3 cents.
        List<KalshiClient.Candle> candles = List.of(
                new KalshiClient.Candle(1_000_000, pulledSide(), flat("0.20"), BigDecimal.ZERO),
                candle(1_000_120, "0.03", "0.20"));
        StaleAnalysis.Move m = StaleAnalysis.fromCandles(candles, NEWS, T3);
        assertNull(m.preBid());
        assertNull(m.moveTs());
    }

    @Test
    void noBidBeforeTheNewsMeansNoStaleNoFills() {
        // A no-taker at a yes price of 0.01 when there was no bid is not a stale fill (was 500 fake contracts).
        StaleAnalysis.Fills f = StaleAnalysis.fills(
                List.of(new KalshiClient.Trade(Instant.EPOCH, d("0.01"), d("500"), "no")), null, d("0.20"), null, d("0.30"));
        assertEquals(0, f.staleContracts().compareTo(BigDecimal.ZERO));
    }

    // ---- CR-02: a quiet market's pre-news quote can be hours old ----

    @Test
    void aPreNewsQuoteFromHoursEarlierStillCounts() {
        List<KalshiClient.Candle> candles = List.of(
                candle(NEWS - 3_672, "0.13", "0.15"),
                candle(NEWS + 1_608 + 40, "0.16", "0.18"));
        StaleAnalysis.Move m = StaleAnalysis.fromCandles(candles, NEWS, T3);
        assertEquals(d("0.13"), m.preBid());
        assertEquals(1_648L, m.delayHigh());
    }

    // ---- CR-08: the cap keeps points first ----

    @Test
    void pointsRankFirstSoTheCapDropsTheOthers() {
        assertTrue(KalshiService.seriesRank("KXNBAPTS") < KalshiService.seriesRank("KXNBAAST"));
        assertTrue(KalshiService.seriesRank("KXNBABLK") < KalshiService.seriesRank("KXUNKNOWN"));
    }

    // ---- CR-06: only moved markets add stale fills to the totals ----

    @Test
    void summaryCountsStaleFillsOnlyFromRowsThatCarryThem() {
        var moved = new KalshiService.MarketRow("A", "KXNBAPTS", "A", "minute", d("0.2"), d("0.3"), d("0.4"), d("0.5"),
                60L, 120L, false, false, d("10"), 1, d("10"), 1, d("3"), d("1.50"), d("0.15"), null, List.of(), null, null, null);
        var still = new KalshiService.MarketRow("B", "KXNBAPTS", "B", "minute", d("0.2"), d("0.3"), d("0.2"), d("0.3"),
                null, null, false, false, d("99"), 4, null, 0, null, null, null, null, List.of(), null, null, null);
        KalshiService.Summary s = KalshiService.summarize(List.of(moved, still));
        assertEquals(1, s.marketsMoved());
        assertEquals(0, s.staleContracts().compareTo(d("10")));
        assertEquals(0, s.edgeEstimate().compareTo(d("1.50")));
    }

    @Test
    void labelMatchIsCaseInsensitiveSubstring() {
        assertTrue(KalshiService.labelMatches("John Collins: 15+", "collins"));
        assertTrue(KalshiService.labelMatches("John Collins: 15+", null));
        assertFalse(KalshiService.labelMatches("Jalen Duren: 10+", "collins"));
    }

    // ---- what-if bets: the quote a late reader faced ----

    @Test
    void entryFromCandlesTakesTheWorstPriceInTheMinuteThatHoldsTheReactionTime() {
        // News at 1_000_020; +30 s = 1_000_050, inside the minute ending 1_000_060.
        List<KalshiClient.Candle> candles = List.of(
                candle(1_000_000, "0.40", "0.44"),
                new KalshiClient.Candle(1_000_060, new KalshiClient.Ohlc(d("0.40"), d("0.40"), d("0.20"), d("0.21")),
                        new KalshiClient.Ohlc(d("0.44"), d("0.44"), d("0.24"), d("0.25")), BigDecimal.ZERO));
        StaleAnalysis.EntryQuote q = StaleAnalysis.entryFromCandles(candles, NEWS, 30);
        // The ask dropped 44 -> 25 somewhere in that minute: buying YES is charged the old 44, buying NO (selling at the
        // bid) the new 20. The candle can't say which side of the 30 s mark the move fell, so both get the worse price.
        assertEquals(0, q.ask().compareTo(d("0.44")));
        assertEquals(0, q.bid().compareTo(d("0.20")));
        assertFalse(q.exact());
    }

    @Test
    void entryFromCandlesCarriesTheLastCloseWhenTheMinuteHasNoCandle() {
        List<KalshiClient.Candle> candles = List.of(
                candle(1_000_000, "0.40", "0.44"),
                candle(1_000_060, "0.30", "0.34"),
                candle(1_000_300, "0.10", "0.14"));
        // +120 s = 1_000_140, in the minute ending 1_000_180: no candle, so the 1_000_060 closes carry.
        StaleAnalysis.EntryQuote q = StaleAnalysis.entryFromCandles(candles, NEWS, 120);
        assertEquals(0, q.bid().compareTo(d("0.30")));
        assertEquals(0, q.ask().compareTo(d("0.34")));
    }

    @Test
    void entryFromCandlesShowsNoOfferWhenTheSideWasPulledInThatMinute() {
        List<KalshiClient.Candle> candles = List.of(
                candle(1_000_000, "0.40", "0.44"),
                new KalshiClient.Candle(1_000_060, flat("0.40"),
                        new KalshiClient.Ohlc(d("0.44"), d("0.44"), null, null, true), BigDecimal.ZERO));
        StaleAnalysis.EntryQuote q = StaleAnalysis.entryFromCandles(candles, NEWS, 30);
        assertNull(q.ask());
        assertEquals(0, q.bid().compareTo(d("0.40")));
    }

    @Test
    void entryFromQuotesIsTheLastStoredQuoteAtTheReactionTime() {
        Instant news = Instant.ofEpochSecond(NEWS);
        var pre = new KalshiRepository.Quote(news.minusSeconds(5), d("0.40"), d("0.44"));
        var after = List.of(
                new KalshiRepository.Quote(news.plusSeconds(20), d("0.39"), d("0.43")),
                new KalshiRepository.Quote(news.plusSeconds(45), d("0.20"), d("0.24")));
        StaleAnalysis.EntryQuote at30 = StaleAnalysis.entryFromQuotes(pre, after, news, 30);
        assertEquals(0, at30.ask().compareTo(d("0.43")));
        assertTrue(at30.exact());
        StaleAnalysis.EntryQuote at60 = StaleAnalysis.entryFromQuotes(pre, after, news, 60);
        assertEquals(0, at60.bid().compareTo(d("0.20")));
    }

    @Test
    void candleAtIsEachSidesLastCloseAtOrBeforeTheMoment() {
        List<KalshiClient.Candle> candles = List.of(
                candle(1_000_000, "0.40", "0.44"),
                candle(1_000_060, null, "0.34"),
                candle(1_000_120, "0.10", "0.14"));
        StaleAnalysis.Snapshot s = StaleAnalysis.candleAt(candles, 1_000_060);
        assertEquals(0, s.bid().compareTo(d("0.40")));
        assertEquals(0, s.ask().compareTo(d("0.34")));
    }
}
