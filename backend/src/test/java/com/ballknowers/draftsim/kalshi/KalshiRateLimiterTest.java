package com.ballknowers.draftsim.kalshi;

import org.junit.jupiter.api.Test;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Real clock, small intervals, no network. */
class KalshiRateLimiterTest {

    private static final long MS = 1_000_000L;

    @Test
    void sendsAreSpacedByTheInterval() throws Exception {
        KalshiRateLimiter limiter = new KalshiRateLimiter(20); // 50 ms apart
        long start = System.nanoTime();
        for (int i = 0; i < 5; i++) limiter.acquire(false);
        long elapsed = System.nanoTime() - start;
        // The first send is immediate, the next four each wait one slot: >= 200 ms. Allow a little scheduler slack.
        assertTrue(elapsed >= 190 * MS, "5 sends at 20/s took " + elapsed / MS + " ms");
    }

    @Test
    void aPausedLimiterHoldsEveryCaller() throws Exception {
        KalshiRateLimiter limiter = new KalshiRateLimiter(1000);
        limiter.pause(300 * MS);
        long start = System.nanoTime();
        limiter.acquire(false);
        limiter.acquire(true);
        long elapsed = System.nanoTime() - start;
        assertTrue(elapsed >= 280 * MS, "paused limiter let a caller through after " + elapsed / MS + " ms");
    }

    @Test
    void aShorterPauseNeverShortensALongerOne() throws Exception {
        KalshiRateLimiter limiter = new KalshiRateLimiter(1000);
        limiter.pause(300 * MS);
        limiter.pause(10 * MS);
        long start = System.nanoTime();
        limiter.acquire(true);
        assertTrue(System.nanoTime() - start >= 280 * MS);
    }

    @Test
    void aPauseHoldsEvenWhenTheNanoClockIsNegative() throws Exception {
        // System.nanoTime() has an arbitrary origin: a pause must work when it reads below zero ("never paused" cannot be 0).
        AtomicLong clock = new AtomicLong(-5_000 * MS);
        KalshiRateLimiter limiter = new KalshiRateLimiter(1000, clock::get);
        limiter.pause(300 * MS);
        Thread t = Thread.ofVirtual().start(() -> {
            try {
                limiter.acquire(false);
            } catch (InterruptedException ignored) {
            }
        });
        Thread.sleep(150);
        assertTrue(t.isAlive(), "a paused limiter let a caller through while the clock was negative");
        clock.addAndGet(400 * MS);
        t.join(2000);
        assertTrue(!t.isAlive(), "caller was never released after the pause ended");
    }

    @Test
    void aQueuedPriorityCallGoesBeforeLowPriorityOnes() throws Exception {
        KalshiRateLimiter limiter = new KalshiRateLimiter(10); // 100 ms apart
        limiter.acquire(false); // takes the slot now; the next is 100 ms away
        AtomicLong lowAt = new AtomicLong();
        AtomicLong highAt = new AtomicLong();
        CountDownLatch done = new CountDownLatch(2);
        Thread low = Thread.ofVirtual().start(() -> {
            try {
                limiter.acquire(false);
                lowAt.set(System.nanoTime());
            } catch (InterruptedException ignored) {
            }
            done.countDown();
        });
        Thread.sleep(20); // low is waiting first
        Thread high = Thread.ofVirtual().start(() -> {
            try {
                limiter.acquire(true);
                highAt.set(System.nanoTime());
            } catch (InterruptedException ignored) {
            }
            done.countDown();
        });
        done.await();
        low.join();
        high.join();
        assertTrue(highAt.get() < lowAt.get(), "priority call should have been served first");
        // And the low one still got through, one slot later.
        assertTrue(lowAt.get() - highAt.get() >= 80 * MS, "low went " + (lowAt.get() - highAt.get()) / MS + " ms after high");
    }

    @Test
    void rejectsANonPositiveRate() {
        try {
            new KalshiRateLimiter(0);
        } catch (IllegalArgumentException e) {
            assertEquals("maxPerSecond must be >= 1", e.getMessage());
            return;
        }
        throw new AssertionError("expected IllegalArgumentException");
    }
}
