package com.ballknowers.draftsim.kalshi;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class KalshiNewsDetectorPauseTest {

    /** CR-09: paused time is not failed time, so Resume starts the failure run over. */
    @Test
    void pausingClearsTheFailureRun() throws Exception {
        KalshiClient kalshi = mock(KalshiClient.class);
        EspnNbaClient espn = mock(EspnNbaClient.class);
        when(kalshi.now()).thenReturn(Instant.parse("2026-12-07T20:00:00Z"));
        when(espn.games(any())).thenThrow(new IOException("ESPN answered 403"));
        KalshiNewsDetector d = new KalshiNewsDetector(kalshi, espn, mock(KalshiService.class), false);

        d.start();
        long deadline = System.currentTimeMillis() + 5000;
        while (d.status().failedChecks() == 0 && System.currentTimeMillis() < deadline) Thread.sleep(20);
        KalshiNewsDetector.Status failing = d.stop();

        assertThat(failing.running()).isFalse();
        assertThat(failing.failingSince()).isNull();
        assertThat(failing.failedChecks()).isZero();
    }
}
