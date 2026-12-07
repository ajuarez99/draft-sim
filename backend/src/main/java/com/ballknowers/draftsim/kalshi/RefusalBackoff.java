package com.ballknowers.draftsim.kalshi;

import java.time.Duration;
import java.time.Instant;

/**
 * Stops asking a host that keeps refusing us. Added 2026-12-07 after prod's news detector asked ESPN every 10 s for
 * days while ESPN answered 403 every time: hammering a host that has blocked you keeps you blocked.
 *
 * After the n-th refusal in a row, no request goes out for {@code FIRST × 2^(n−1)}, capped at {@code MAX}. One success
 * resets it. Thread-safe.
 */
final class RefusalBackoff {

    /** ARBITRARY: hand-set. Long enough to stop the 10 s hammering, short enough that a one-off refusal costs little. */
    static final Duration FIRST = Duration.ofSeconds(30);
    /** ARBITRARY: hand-set. A blocked detector still retries four times an hour. */
    static final Duration MAX = Duration.ofMinutes(15);

    private int refusals;
    private int lastStatus;
    private Instant until;

    /**
     * True for answers that mean "stop asking": forbidden or rate limited. A 5xx does not: it says the endpoint is
     * having a bad minute, not that the host is turning us away, and one flaky page-only endpoint (/news) must not
     * block the detector's scoreboard read.
     */
    static boolean isRefusal(int status) {
        return status == 403 || status == 429;
    }

    /** Null when a request may go out now; otherwise why not, for the error message. */
    synchronized String blocked(Instant now) {
        if (until == null || !now.isBefore(until)) return null;
        return "answered " + lastStatus + " " + refusals + (refusals == 1 ? " time" : " times in a row")
                + "; not asking again until " + until;
    }

    /**
     * A refusal that arrives while the backoff is already armed (a request that was in flight when it was armed) does
     * not count again: it would double the wait for one event.
     */
    synchronized void refused(int status, Instant now) {
        if (until != null && now.isBefore(until)) return;
        refusals++;
        lastStatus = status;
        Duration wait = FIRST.multipliedBy(1L << Math.min(refusals - 1, 20));
        until = now.plus(wait.compareTo(MAX) > 0 ? MAX : wait);
    }

    synchronized void succeeded() {
        refusals = 0;
        until = null;
    }

    synchronized Instant until() {
        return until;
    }
}
