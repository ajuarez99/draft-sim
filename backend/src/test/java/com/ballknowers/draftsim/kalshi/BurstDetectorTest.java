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

    // ---- direction (AGENTS.md bug class 1: a sign inversion would still pass every count test) ----

    @Test
    void fallingPricesAreClassifiedDownAndTheNoteSaysSo() {
        BurstDetector det = new BurstDetector();
        det.observe(T0, reedMarkets("0"), m -> true);
        BurstDetector.Burst b = det.observe(T0.plusSeconds(10), reedMarkets("-0.10"), m -> true).get(0);
        assertEquals(5, b.down());
        assertEquals(0, b.up());
        assertEquals(0, b.pulled());
        assertEquals("down", b.direction());
        assertEquals("Auto: Paul Reed props down: 5 of 5 repriced (5 down, 0 up, 0 widened, 0 flat, 0 pulled). ESPN: Out (calf)",
                KalshiNewsDetector.note(b, "Out (calf)"));
    }

    @Test
    void risingPricesAreClassifiedUp() {
        BurstDetector det = new BurstDetector();
        det.observe(T0, reedMarkets("0"), m -> true);
        BurstDetector.Burst b = det.observe(T0.plusSeconds(10), reedMarkets("0.10"), m -> true).get(0);
        assertEquals(0, b.down());
        assertEquals(5, b.up());
        assertEquals("up", b.direction());
        assertTrue(KalshiNewsDetector.note(b, null).startsWith("Auto: Paul Reed props up: 5 of 5 repriced (0 down, 5 up, 0 widened, 0 flat, 0 pulled)"));
    }

    @Test
    void aPulledQuoteIsPulledNotDownAndCountsTowardDown() {
        BurstDetector det = new BurstDetector();
        det.observe(T0, reedMarkets("0"), m -> true);
        List<KalshiClient.Market> pulled = new ArrayList<>();
        for (KalshiClient.Market m : reedMarkets("0")) pulled.add(reed(m.series(), m.ticker().replaceAll(".*-", ""), null, null));
        BurstDetector.Burst b = det.observe(T0.plusSeconds(10), pulled, m -> true).get(0);
        assertEquals(5, b.pulled());
        assertEquals(0, b.down());
        assertEquals("down", b.direction());
    }

    @Test
    void classifyHandlesOneSidedQuotesAndSideThatWentNull() {
        BigDecimal b50 = d("0.50"), a52 = d("0.52");
        assertEquals(BurstDetector.Direction.DOWN, BurstDetector.classify(b50, a52, d("0.40"), d("0.42")));
        assertEquals(BurstDetector.Direction.UP, BurstDetector.classify(b50, a52, d("0.60"), d("0.62")));
        // one side pulled wins even though the surviving side rose
        assertEquals(BurstDetector.Direction.PULLED, BurstDetector.classify(b50, a52, d("0.60"), null));
        // a one-sided baseline compares that side
        assertEquals(BurstDetector.Direction.DOWN, BurstDetector.classify(null, a52, null, d("0.45")));
        assertEquals(BurstDetector.Direction.FLAT, BurstDetector.classify(b50, a52, b50, a52));
    }

    @Test
    void oneSideMovingAwayIsWidenedAndOneSideMovingTowardIsADirection() {
        // Shapes from Trey Lyles' real quotes on 2026-12-02 (lessons #70).
        assertEquals(BurstDetector.Direction.WIDENED, BurstDetector.classify(d("0.08"), d("0.10"), d("0.08"), d("0.14")));
        assertEquals(BurstDetector.Direction.WIDENED, BurstDetector.classify(d("0.16"), d("0.20"), d("0.14"), d("0.20")));
        assertEquals(BurstDetector.Direction.WIDENED, BurstDetector.classify(d("0.73"), d("0.75"), d("0.65"), d("0.76")));
        assertEquals(BurstDetector.Direction.DOWN, BurstDetector.classify(d("0.74"), d("0.76"), d("0.74"), d("0.72")));
        assertEquals(BurstDetector.Direction.DOWN, BurstDetector.classify(d("0.38"), d("0.39"), d("0.31"), d("0.38"))); // both fell
        assertEquals(BurstDetector.Direction.WIDENED, BurstDetector.classify(d("0.38"), d("0.39"), d("0.31"), d("0.39")));
        assertEquals(BurstDetector.Direction.UP, BurstDetector.classify(d("0.79"), d("0.93"), d("0.83"), d("0.93")));
        assertEquals(BurstDetector.Direction.FLAT, BurstDetector.classify(d("0.40"), d("0.60"), d("0.45"), d("0.55")));
    }

    @Test
    void directionWordUsesPulledAsDownAndMixedOnATie() {
        assertEquals("down", BurstDetector.direction(6, 0, 0, 2));
        assertEquals("up", BurstDetector.direction(1, 4, 0, 1));
        assertEquals("mixed", BurstDetector.direction(2, 3, 0, 1));
        assertEquals("mixed", BurstDetector.direction(0, 0, 0, 0));
    }

    @Test
    void widenedBeatsDownAndUpOnlyWhenItIsTheLargestAndTiesAreMixed() {
        // The real pattern: most markets' bid fell and ask rose. That is neither a fall nor a rise.
        assertEquals("widened", BurstDetector.direction(2, 2, 3, 0));
        assertEquals("down", BurstDetector.direction(2, 1, 1, 2));
        assertEquals("up", BurstDetector.direction(1, 3, 2, 0));
        assertEquals("mixed", BurstDetector.direction(2, 0, 2, 0));
        assertEquals("mixed", BurstDetector.direction(0, 2, 2, 0));
    }

    @Test
    void aBidFallingWhileTheAskRisesIsWidenedNotDownOrUp() {
        // 0.50/0.52 -> 0.44/0.58: the midpoint is unchanged, the spread grew.
        assertEquals(BurstDetector.Direction.WIDENED, BurstDetector.classify(d("0.50"), d("0.52"), d("0.44"), d("0.58")));
        // Lopsided widening is still widened, whichever side moved further (mid would have read down here).
        assertEquals(BurstDetector.Direction.WIDENED, BurstDetector.classify(d("0.50"), d("0.52"), d("0.30"), d("0.53")));
        // A whole book moving down is down, not widened: the ask fell too.
        assertEquals(BurstDetector.Direction.DOWN, BurstDetector.classify(d("0.50"), d("0.52"), d("0.40"), d("0.45")));
        // Narrowing, bid up and ask down, has no direction of its own: the sides cancel out.
        assertEquals(BurstDetector.Direction.FLAT, BurstDetector.classify(d("0.40"), d("0.60"), d("0.45"), d("0.55")));
    }

    @Test
    void aSideAppearingIsNotAMoveButASideRisingNextToItIsRead() {
        // Nothing fell: a bid appeared under an unchanged ask (it used to read DOWN).
        assertEquals(BurstDetector.Direction.FLAT, BurstDetector.classify(null, d("0.10"), d("0.04"), d("0.10")));
        // Nothing rose: an ask appeared over an unchanged bid (it used to read UP).
        assertEquals(BurstDetector.Direction.FLAT, BurstDetector.classify(d("0.30"), null, d("0.30"), d("0.40")));
        // The only quoted side (the ask) rose 4 cents while a low bid appeared: the ask moved away, so WIDENED (lessons #70;
        // before that rule it read UP, and before S1 a mixed midpoint read it DOWN).
        assertEquals(BurstDetector.Direction.WIDENED, BurstDetector.classify(null, d("0.30"), d("0.10"), d("0.34")));
        // No side in common at all (both sides new) has nothing to compare.
        assertEquals(BurstDetector.Direction.FLAT, BurstDetector.classify(null, null, d("0.10"), d("0.34")));
    }

    @Test
    void theNoteCountsAddUpToMovedAndTheSubjectStillParses() {
        BurstDetector.Burst b = new BurstDetector.Burst("k", "SAC", "Trey Lyles", Instant.EPOCH, 8, 18, 2, 2, 3, 1, 0);
        assertEquals("widened", b.direction());
        String note = KalshiNewsDetector.note(b, null);
        assertEquals("Auto: Trey Lyles props widened: 8 of 18 repriced (2 down, 2 up, 3 widened, 1 flat, 0 pulled)", note);
        assertEquals("Trey Lyles", KalshiRepository.News.subjectOf(null, "auto", note));
    }

    // ---- C1 subject ----

    @Test
    void subjectParsesBothAutoNoteFormatsAndPrefersTheGivenPlayer() {
        assertEquals("Trey Lyles", KalshiRepository.News.subjectOf(null, "auto",
                "Auto: 8 of 18 Trey Lyles props repriced. ESPN: Questionable (ankle)"));
        assertEquals("Trey Lyles", KalshiRepository.News.subjectOf(null, "auto",
                "Auto: Trey Lyles props down: 8 of 18 repriced (6 down, 0 up, 2 pulled). ESPN: Questionable (ankle)"));
        assertEquals("Nikola Jokic", KalshiRepository.News.subjectOf("  Nikola Jokic ", "manual", "anything"));
        assertEquals(null, KalshiRepository.News.subjectOf(null, "manual", "Auto: 8 of 18 Trey Lyles props repriced"));
        assertEquals(null, KalshiRepository.News.subjectOf("", "auto", "no recognisable note"));
        // the 6-arg constructor fills it in
        assertEquals("Trey Lyles", new KalshiRepository.News(1, Instant.EPOCH, "SAC", null,
                "Auto: Trey Lyles props mixed: 3 of 5 repriced (1 down, 1 up, 1 pulled)", "auto").subject());
    }

    // ---- ESPN news + scoreboard ----

    @Test
    void headlinesParseFromEspnsNewsFeedShapeAndSkipItemsWithoutAHeadline() throws Exception {
        // Trimmed from https://site.api.espn.com/apis/site/v2/sports/basketball/nba/news?limit=50 on 2026-12-02.
        String json = """
                {"header":"NBA News","articles":[
                 {"id":1,"headline":"As Nikola Jokic's extension looms, Nuggets search for answers","description":"The 2023 NBA champs are off to a slow start.",
                  "published":"2026-12-02T13:29:03Z","links":{"web":{"href":"https://www.espn.com/nba/story/_/id/50647330/x"}}},
                 {"id":2,"headline":"Utah faces Portland","published":"2026-12-02T07:43:32Z"},
                 {"id":3,"description":"no headline"}]}""";
        var list = EspnNbaClient.parseHeadlines(new ObjectMapper().readTree(json));
        assertEquals(2, list.size());
        assertEquals("https://www.espn.com/nba/story/_/id/50647330/x", list.get(0).link());
        assertEquals(Instant.parse("2026-12-02T13:29:03Z"), list.get(0).published());
        assertEquals(null, list.get(1).description());
        assertEquals(null, list.get(1).link());
    }

    @Test
    void injuriesCarryTheKalshiTeamCode() throws Exception {
        String json = """
                {"injuries":[{"displayName":"Utah Jazz","injuries":[{"status":"Out","shortComment":"x","date":"2026-11-30T22:13Z",
                  "athlete":{"displayName":"Walker Kessler","team":{"abbreviation":"UTAH"}}}]}]}""";
        var inj = EspnNbaClient.parseInjuries(new ObjectMapper().readTree(json));
        assertEquals("UTA", inj.get("walker kessler").team());
    }

    @Test
    void aStaleFillIsAYesTakerAtTheOldAskOrANoTakerAtTheOldBid() {
        BigDecimal bid = d("0.40"), ask = d("0.44");
        var yesAtAsk = new KalshiClient.Trade(T0, d("0.44"), BigDecimal.TEN, "yes");
        var noAtBid = new KalshiClient.Trade(T0, d("0.40"), BigDecimal.TEN, "no");
        var yesFar = new KalshiClient.Trade(T0, d("0.55"), BigDecimal.TEN, "yes");
        var yesAtBid = new KalshiClient.Trade(T0, d("0.40"), BigDecimal.TEN, "yes");
        assertTrue(StaleAnalysis.isStaleFill(yesAtAsk, bid, ask));
        assertTrue(StaleAnalysis.isStaleFill(noAtBid, bid, ask));
        assertEquals(false, StaleAnalysis.isStaleFill(yesFar, bid, ask));
        assertEquals(false, StaleAnalysis.isStaleFill(yesAtBid, bid, ask));
        assertEquals(false, StaleAnalysis.isStaleFill(yesAtAsk, bid, null));
    }
}
