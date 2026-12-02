package com.ballknowers.draftsim.kalshi;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Report jobs: single-flight, progress body shape, error delivered once. Mocked client and repository, no network. */
class KalshiReportJobTest {

    private static final BigDecimal T = new BigDecimal("0.03");
    private static final KalshiRepository.News NEWS =
            new KalshiRepository.News(7L, Instant.parse("2026-12-01T20:00:00Z"), "DEN", null, "", "manual");

    private final KalshiClient client = mock(KalshiClient.class);
    private final KalshiRepository repo = mock(KalshiRepository.class);

    /** The service's job-bookkeeping clock, which a test moves to step past a grace period. */
    private final AtomicReference<Instant> wall = new AtomicReference<>(Instant.parse("2026-12-02T20:00:00Z"));

    private KalshiService service() {
        when(repo.findNews(7L)).thenReturn(Optional.of(NEWS));
        when(client.now()).thenReturn(Instant.parse("2026-12-02T20:00:00Z")); // window long closed
        return new KalshiService(client, repo, wall::get);
    }

    private static void awaitFinished(KalshiService s, KalshiService.Job job) throws InterruptedException {
        for (int i = 0; i < 200 && !job.finished(); i++) Thread.sleep(10);
        assertTrue(job.finished(), "job did not finish");
    }

    @Test
    void aSecondRequestJoinsTheRunningJobAndTheFinishedReportIsReturned() throws Exception {
        KalshiService s = service();
        CountDownLatch release = new CountDownLatch(1);
        when(repo.newsMarkets(7L)).thenAnswer(inv -> {
            release.await(5, TimeUnit.SECONDS);
            return List.of();
        });
        KalshiService.ReportStatus first = s.reportOrJob(7L, T, 30, false).orElseThrow();
        KalshiService.ReportStatus second = s.reportOrJob(7L, T, 30, false).orElseThrow();
        assertNull(first.report());
        assertSame(first.job(), second.job(), "same key must join the running job");
        assertEquals("running", first.progressBody().get("status"));
        assertNotNull(first.progressBody().get("startedAt"));
        release.countDown();
        awaitFinished(s, first.job());
        verify(repo, times(1)).newsMarkets(7L); // one job, not two
        KalshiService.ReportStatus done = s.reportOrJob(7L, T, 30, false).orElseThrow();
        assertNotNull(done.report());
        assertNull(done.job());
        s.shutdown();
    }

    @Test
    void aFailedJobIsRethrownToEveryPollerForAShortGraceThenARetryStartsFresh() throws Exception {
        KalshiService s = service();
        when(repo.newsMarkets(7L)).thenThrow(new KalshiClient.KalshiException("Kalshi kept rate-limiting /markets"));
        KalshiService.ReportStatus first = s.reportOrJob(7L, T, 30, false).orElseThrow();
        awaitFinished(s, first.job());
        // Two pollers already asking both see the failure; neither starts a rebuild.
        for (int i = 0; i < 2; i++) {
            KalshiClient.KalshiException e = assertThrows(KalshiClient.KalshiException.class,
                    () -> s.reportOrJob(7L, T, 30, false));
            assertEquals("Kalshi kept rate-limiting /markets", e.getMessage());
        }
        verify(repo, times(1)).newsMarkets(7L);
        // After the grace the failure has expired: the next request starts a new job rather than rethrowing.
        wall.set(wall.get().plus(KalshiService.FAILED_JOB_GRACE).plusSeconds(1));
        KalshiService.ReportStatus retry = s.reportOrJob(7L, T, 30, false).orElseThrow();
        assertNull(retry.report());
        assertTrue(retry.job() != first.job());
        s.shutdown();
    }

    @Test
    void unknownNewsIsEmptyAndStartsNoJob() {
        KalshiService s = service();
        when(repo.findNews(99L)).thenReturn(Optional.empty());
        assertTrue(s.reportOrJob(99L, T, 30, false).isEmpty());
        verify(client, times(0)).candles(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any(),
                anyLong(), anyLong());
        s.shutdown();
    }

    @Test
    void anUncacheableFinishedReportIsServedToEveryPollerThenDroppedAfterTheGrace() throws Exception {
        KalshiRepository.News open = new KalshiRepository.News(8L, Instant.parse("2026-12-02T19:50:00Z"), "DEN", null, "", "manual");
        when(repo.findNews(8L)).thenReturn(Optional.of(open));
        when(client.now()).thenReturn(Instant.parse("2026-12-02T20:00:00Z")); // 10 min in: a 30-min window is still open
        when(repo.newsMarkets(8L)).thenReturn(List.of());
        KalshiService s = new KalshiService(client, repo, wall::get);
        KalshiService.ReportStatus first = s.reportOrJob(8L, T, 30, false).orElseThrow();
        awaitFinished(s, first.job());
        // Two tabs polling the same key both get the one report; nothing is rebuilt for the second.
        KalshiService.ReportStatus a = s.reportOrJob(8L, T, 30, false).orElseThrow();
        KalshiService.ReportStatus b = s.reportOrJob(8L, T, 30, false).orElseThrow();
        assertNotNull(a.report());
        assertTrue(!a.report().windowClosed());
        assertSame(a.report(), b.report());
        assertNotNull(a.report().builtAt());
        verify(repo, times(1)).newsMarkets(8L);
        // Past the grace the old report is gone: a new request starts a fresh job (and so re-reads Kalshi).
        wall.set(wall.get().plus(KalshiService.FINISHED_JOB_GRACE).plusSeconds(1));
        KalshiService.ReportStatus again = s.reportOrJob(8L, T, 30, false).orElseThrow();
        assertNull(again.report());
        assertTrue(again.job() != first.job());
        awaitFinished(s, again.job());
        verify(repo, times(2)).newsMarkets(8L);
        s.shutdown();
    }

    @Test
    void anAutoEventsReportCoversItsSubjectsPropsInEverySeriesNotTheWholeTeam() {
        // Logged with no player (older auto events); the note names him.
        KalshiRepository.News auto = new KalshiRepository.News(9L, Instant.parse("2026-12-01T20:00:00Z"), "SAC", null,
                "Auto: Trey Lyles props down: 2 of 3 repriced (2 down, 0 up, 0 pulled)", "auto");
        when(repo.findNews(9L)).thenReturn(Optional.of(auto));
        when(client.now()).thenReturn(Instant.parse("2026-12-02T20:00:00Z"));
        when(repo.newsMarkets(9L)).thenReturn(List.of(
                new KalshiRepository.NewsMarket("KXNBAPTS-26DEC01SACLAL-SACTLYLES3-10", "KXNBAPTS", "Trey Lyles: 10+"),
                new KalshiRepository.NewsMarket("KXNBAREB-26DEC01SACLAL-SACTLYLES3-6", "KXNBAREB", "Trey Lyles: 6+"),
                new KalshiRepository.NewsMarket("KXNBAPTS-26DEC01SACLAL-SACDSABONIS-20", "KXNBAPTS", "Domantas Sabonis: 20+")));
        when(client.candles(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any(), anyLong(), anyLong()))
                .thenReturn(List.of());
        KalshiService s = new KalshiService(client, repo);
        KalshiService.Report r = s.report(9L, T, 30, false, null).orElseThrow();
        assertEquals("Trey Lyles", r.news().subject());
        assertEquals(List.of("KXNBAPTS-26DEC01SACLAL-SACTLYLES3-10", "KXNBAREB-26DEC01SACLAL-SACTLYLES3-6"),
                r.rows().stream().map(KalshiService.MarketRow::ticker).sorted().toList());
        s.shutdown();
    }
}
