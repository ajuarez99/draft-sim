package com.ballknowers.draftsim.kalshi;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Exact-output tests for the automatic news detector and the ESPN parsing it relies on. */
class BurstDetectorTest {

    private static final Instant T0 = Instant.parse("2026-11-30T21:00:00Z");

    private static BigDecimal d(String s) {
        return s == null ? null : new BigDecimal(s);
    }

    /** One of Paul Reed's markets: same player segment in every series, as on Kalshi. */
    private static KalshiClient.Market reed(String series, String strike, String bid, String ask) {
        String t = series + "-26NOV30DENDET-DETPREED7-" + strike;
        return new KalshiClient.Market(t, series + "-26NOV30DENDET", series, "Paul Reed: " + strike + "+",
                d(bid), d(ask), BigDecimal.ONE, BigDecimal.ONE, null, BigDecimal.ZERO);
    }

    private static List<KalshiClient.Market> reedMarkets(String shift) {
        BigDecimal s = new BigDecimal(shift);
        List<KalshiClient.Market> out = new ArrayList<>();
        String[][] base = {{"KXNBAPTS", "10", "0.50", "0.52"}, {"KXNBAPTS", "15", "0.20", "0.22"},
                {"KXNBAREB", "6", "0.60", "0.63"}, {"KXNBAREB", "8", "0.30", "0.33"}, {"KXNBAPRA", "20", "0.40", "0.44"}};
        for (String[] b : base) {
            out.add(reed(b[0], b[1], new BigDecimal(b[2]).add(s).toPlainString(), new BigDecimal(b[3]).add(s).toPlainString()));
        }
        return out;
    }

    @Test
    void severalOfOnePlayersMarketsRepricingIsOneDetectionTimedAtTheFirstMove() {
        BurstDetector det = new BurstDetector();
        assertTrue(det.observe(T0, reedMarkets("0"), m -> true).isEmpty());
        assertTrue(det.observe(T0.plusSeconds(10), reedMarkets("0"), m -> true).isEmpty());
        // 20 s: everything drops 10 cents (Reed ruled out).
        var bursts = det.observe(T0.plusSeconds(20), reedMarkets("-0.10"), m -> true);
        assertEquals(1, bursts.size());
        BurstDetector.Burst b = bursts.get(0);
        assertEquals("DET", b.team());
        assertEquals("Paul Reed", b.player());
        assertEquals(5, b.moved());
        assertEquals(5, b.markets());
        assertEquals(T0.plusSeconds(20), b.firstMoveAt());
        // Cooldown: the same repricing seen again is not a second detection.
        assertTrue(det.observe(T0.plusSeconds(30), reedMarkets("-0.20"), m -> true).isEmpty());
    }

    @Test
    void oneOrTwoMarketsMovingIsNoise() {
        BurstDetector det = new BurstDetector();
        det.observe(T0, reedMarkets("0"), m -> true);
        List<KalshiClient.Market> later = new ArrayList<>(reedMarkets("0"));
        later.set(0, reed("KXNBAPTS", "10", "0.40", "0.42"));
        later.set(1, reed("KXNBAPTS", "15", "0.10", "0.12"));
        assertTrue(det.observe(T0.plusSeconds(10), later, m -> true).isEmpty());
    }

    @Test
    void pulledQuotesCountAsMovesButAQuoteAppearingDoesNot() {
        BurstDetector det = new BurstDetector();
        det.observe(T0, reedMarkets("0"), m -> true);
        List<KalshiClient.Market> pulled = new ArrayList<>();
        for (KalshiClient.Market m : reedMarkets("0")) pulled.add(reed(m.series(), m.ticker().replaceAll(".*-", ""), null, null));
        assertEquals(1, det.observe(T0.plusSeconds(10), pulled, m -> true).size());

        BurstDetector fresh = new BurstDetector();
        fresh.observe(T0, pulled, m -> true);
        assertTrue(fresh.observe(T0.plusSeconds(10), reedMarkets("0"), m -> true).isEmpty());
    }

    @Test
    void aSlowDriftOutsideTheWindowIsNotABurst() {
        BurstDetector det = new BurstDetector();
        // 1 cent every 50 s: 5 cents over 250 s, but never 3 cents within the 120 s window.
        for (int i = 0; i <= 5; i++) {
            var out = det.observe(T0.plusSeconds(50L * i), reedMarkets("-0.0" + i), m -> true);
            assertTrue(out.isEmpty(), "tick " + i);
        }
    }

    @Test
    void marketsOutsideThePreGameFilterAreNeverWatched() {
        BurstDetector det = new BurstDetector();
        det.observe(T0, reedMarkets("0"), m -> false);
        assertTrue(det.observe(T0.plusSeconds(10), reedMarkets("-0.10"), m -> false).isEmpty());
        assertEquals(0, det.tracked());
    }

    @Test
    void playerKeyIsTheSameAcrossSeries() {
        assertEquals(BurstDetector.playerKey("KXNBAPTS-26NOV30DENDET-DETPREED7-10"),
                BurstDetector.playerKey("KXNBAREB-26NOV30DENDET-DETPREED7-6"));
        assertEquals("Coby White", BurstDetector.playerName("Coby White: 30+"));
    }

    // ---- ESPN ----

    @Test
    void scoreboardKeysGamesByTheKalshiEventSuffixInEasternTime() throws Exception {
        // Trimmed from ESPN's scoreboard on 2026-11-30: a 7 PM ET tip is 00:00Z the next UTC day.
        String json = """
                {"events":[{"date":"2026-12-01T00:00Z","status":{"type":{"state":"pre"}},
                  "competitions":[{"competitors":[
                    {"homeAway":"home","team":{"abbreviation":"CHA"}},
                    {"homeAway":"away","team":{"abbreviation":"WSH"}}]}]}]}""";
        var games = EspnNbaClient.parseScoreboard(new ObjectMapper().readTree(json));
        EspnNbaClient.Game g = games.get("26NOV30WASCHA");
        assertEquals("WAS", g.away());
        assertTrue(g.preGame());
        assertEquals(Instant.parse("2026-12-01T00:00:00Z"), g.tip());
    }

    @Test
    void injuryNamesMatchAcrossAccents() throws Exception {
        String json = """
                {"injuries":[{"injuries":[{"status":"Out","shortComment":"Doncic (calf) is out.","date":"2026-11-30T22:13Z",
                  "athlete":{"displayName":"Luka Dončić"}}]}]}""";
        var inj = EspnNbaClient.parseInjuries(new ObjectMapper().readTree(json));
        assertEquals("Out", inj.get(EspnNbaClient.normName("Luka Doncic")).status());
    }
}
