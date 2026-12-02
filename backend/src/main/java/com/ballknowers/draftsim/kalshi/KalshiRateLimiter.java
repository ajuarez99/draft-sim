package com.ballknowers.draftsim.kalshi;

import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.LongSupplier;

/**
 * One shared pacing gate for every Kalshi HTTP send (the detector, the poller and report builds), so they stop each
 * backing off against Kalshi's rate limit independently.
 *
 * <p>Minimum spacing between sends (a slot clock), plus a global pause: a 429 pushes {@code pausedUntil} out for
 * every caller, not just the thread that received it.
 *
 * <p>Priority: a call marked {@code priority} (the detector and poller reads, which are what game-night alerting
 * depends on) takes the next slot; a non-priority call (report candles and trades, which can be ~160 calls) waits
 * for as long as any priority call is queued. Chosen over a reserved share because it is simple, never wastes
 * capacity when no priority call is waiting, and a priority call only ever waits behind the sends already in flight.
 * Priority calls are rare (a few per detector tick), so reports are delayed by a moment, never starved.
 */
final class KalshiRateLimiter {

    /** How long a yielding (non-priority) caller sleeps before re-checking for queued priority callers. */
    private static final long YIELD_POLL_NANOS = 10_000_000L;

    private final long intervalNanos;
    private final LongSupplier nanoClock;
    private final AtomicInteger priorityWaiting = new AtomicInteger();
    private long nextFree;      // guarded by this
    private long pausedUntil = Long.MIN_VALUE;   // guarded by this; MIN_VALUE = never paused (nanoTime has no fixed zero)

    KalshiRateLimiter(int maxPerSecond) {
        this(maxPerSecond, System::nanoTime);
    }

    KalshiRateLimiter(int maxPerSecond, LongSupplier nanoClock) {
        if (maxPerSecond < 1) throw new IllegalArgumentException("maxPerSecond must be >= 1");
        this.intervalNanos = 1_000_000_000L / maxPerSecond;
        this.nanoClock = nanoClock;
        this.nextFree = nanoClock.getAsLong();
    }

    /** Blocks until this caller may send one request. */
    void acquire(boolean priority) throws InterruptedException {
        if (priority) priorityWaiting.incrementAndGet();
        try {
            while (true) {
                long waitNanos;
                synchronized (this) {
                    long now = nanoClock.getAsLong();
                    if (!priority && priorityWaiting.get() > 0) {
                        waitNanos = YIELD_POLL_NANOS;
                    } else {
                        long slot = Math.max(nextFree, pausedUntil);
                        if (slot <= now) {
                            nextFree = now + intervalNanos;
                            return;
                        }
                        waitNanos = slot - now;
                    }
                }
                Thread.sleep(waitNanos / 1_000_000L, (int) (waitNanos % 1_000_000L));
            }
        } finally {
            if (priority) priorityWaiting.decrementAndGet();
        }
    }

    /** A 429 was seen: no caller may send for {@code nanos} from now. Only ever extends an existing pause. */
    synchronized void pause(long nanos) {
        pausedUntil = Math.max(pausedUntil, nanoClock.getAsLong() + nanos);
    }
}
