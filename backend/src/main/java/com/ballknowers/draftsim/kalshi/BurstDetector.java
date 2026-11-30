package com.ballknowers.draftsim.kalshi;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Spots news in the prices themselves: when several of ONE player's prop markets reprice (or have their quote
 * pulled) within a short window before tip-off, something happened to that player. No I/O and no clock of its own:
 * the caller passes each snapshot with its time, so tests can pin it exactly.
 *
 * <p>Every threshold here is ARBITRARY (hand-set on 2026-11-30, not fitted): it is a starting point to look at, not a
 * measured boundary. Regular pre-game requotes will sometimes trip it, which is why each detection is shown with how
 * many of the player's markets moved, and why a cooldown stops one event being logged many times.
 */
public final class BurstDetector {

    public static final Duration WINDOW = Duration.ofSeconds(120);
    public static final BigDecimal THRESHOLD = new BigDecimal("0.03");
    public static final int MIN_MARKETS = 3;
    public static final double MIN_SHARE = 0.4;
    public static final Duration COOLDOWN = Duration.ofMinutes(30);

    private record Obs(Instant ts, BigDecimal bid, BigDecimal ask) {}

    /** A detected repricing. {@code firstMoveAt}: the first snapshot in which any of the moved markets had moved. */
    public record Burst(String playerKey, String team, String player, Instant firstMoveAt, int moved, int markets) {}

    private final Map<String, Deque<Obs>> history = new HashMap<>();
    private final Map<String, Instant> cooldownUntil = new HashMap<>();

    /** Tickers currently tracked (for the status panel). */
    public int tracked() {
        return history.size();
    }

    /**
     * Adds one snapshot. {@code watch} decides per market whether it is in a game that hasn't started; markets outside
     * it are dropped from history, so a game going live never leaves stale baselines behind.
     */
    public List<Burst> observe(Instant ts, List<KalshiClient.Market> markets, java.util.function.Predicate<KalshiClient.Market> watch) {
        Set<String> seen = new HashSet<>();
        Map<String, List<KalshiClient.Market>> byPlayer = new HashMap<>();
        for (KalshiClient.Market m : markets) {
            if (!watch.test(m)) continue;
            String key = playerKey(m.ticker());
            if (key == null) continue;
            seen.add(m.ticker());
            Deque<Obs> h = history.computeIfAbsent(m.ticker(), t -> new ArrayDeque<>());
            h.addLast(new Obs(ts, m.yesBid(), m.yesAsk()));
            // The baseline is the oldest snapshot still inside the window, so a slow drift spread over longer than the
            // window never adds up to a "burst" (caught by aSlowDriftOutsideTheWindowIsNotABurst).
            Instant windowStart = ts.minus(WINDOW);
            while (h.size() > 1 && h.peekFirst().ts().isBefore(windowStart)) h.removeFirst();
            byPlayer.computeIfAbsent(key, k -> new ArrayList<>()).add(m);
        }
        history.keySet().retainAll(seen);

        List<Burst> out = new ArrayList<>();
        for (var e : byPlayer.entrySet()) {
            String key = e.getKey();
            Instant until = cooldownUntil.get(key);
            if (until != null && ts.isBefore(until)) continue;
            int moved = 0;
            Instant first = null;
            for (KalshiClient.Market m : e.getValue()) {
                Instant at = firstMove(history.get(m.ticker()));
                if (at == null) continue;
                moved++;
                if (first == null || at.isBefore(first)) first = at;
            }
            int total = e.getValue().size();
            if (moved >= MIN_MARKETS && moved >= Math.ceil(MIN_SHARE * total)) {
                KalshiClient.Market any = e.getValue().get(0);
                out.add(new Burst(key, any.playerTeam(), playerName(any.label()), first, moved, total));
                cooldownUntil.put(key, ts.plus(COOLDOWN));
                // Start this player's baselines over, so the same move can't count again after the cooldown.
                for (KalshiClient.Market m : e.getValue()) history.remove(m.ticker());
            }
        }
        cooldownUntil.values().removeIf(t -> t.isBefore(ts.minus(COOLDOWN)));
        return out;
    }

    /** When this market first moved away from its baseline (the oldest kept snapshot), or null if it hasn't. */
    static Instant firstMove(Deque<Obs> h) {
        if (h == null || h.size() < 2) return null;
        Obs base = h.peekFirst();
        boolean firstSkipped = false;
        for (Obs o : h) {
            if (!firstSkipped) {
                firstSkipped = true;
                continue;
            }
            if (moved(base.bid(), o.bid()) || moved(base.ask(), o.ask())) return o.ts();
        }
        return null;
    }

    /** A side that had a price and now differs by the threshold, or has been pulled. A side appearing is not a move. */
    private static boolean moved(BigDecimal base, BigDecimal now) {
        if (base == null) return false;
        if (now == null) return true;
        return now.subtract(base).abs().compareTo(THRESHOLD) >= 0;
    }

    /** {@code KXNBAPTS-26NOV30WASCHA-CHACWHITE3-30} -> {@code 26NOV30WASCHA-CHACWHITE3}: same in every stat series. */
    static String playerKey(String ticker) {
        String[] p = ticker.split("-");
        return p.length < 3 ? null : p[1] + "-" + p[2];
    }

    /** "Coby White: 30+" -> "Coby White". */
    static String playerName(String label) {
        int i = label.indexOf(':');
        return (i > 0 ? label.substring(0, i) : label).trim();
    }
}
