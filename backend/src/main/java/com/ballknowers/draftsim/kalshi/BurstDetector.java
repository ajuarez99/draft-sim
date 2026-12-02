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
    public record Burst(String playerKey, String team, String player, Instant firstMoveAt, int moved, int markets,
                        int down, int up, int widened, int flat, int pulled) {
        /** Which way the player's props went: down, up, widened or mixed. A pulled quote counts as down (see {@link #direction}). */
        public String direction() {
            return BurstDetector.direction(down, up, widened, pulled);
        }
    }

    /** How one moved market's quote changed against its baseline. */
    enum Direction { DOWN, UP, WIDENED, PULLED, FLAT }

    /**
     * Compares the latest quote to the baseline, like with like. A side that had a price and now has none is
     * {@code PULLED} (wins over any price change). Only sides quoted in BOTH snapshots are compared; none in common is
     * FLAT. Then, with {@code db} = bid change and {@code da} = ask change (0 for a side not compared):
     * <ul>
     *   <li>{@code WIDENED}: a side moved AWAY from the other (bid down and/or ask up) and neither moved toward it.
     *   Market makers backed off; the price of the outcome did not shift. Measured on 2026-12-02 live data, this was
     *   14 of Trey Lyles' 18 "moved" markets (e.g. 8¢/10¢ to 8¢/14¢), which the earlier two-sides-only rule called UP
     *   or DOWN (lessons #70).</li>
     *   <li>{@code DOWN}: the ask fell and the bid did not rise, or both fell. The quote shifted lower: the usual sign a
     *   player is out or limited.</li>
     *   <li>{@code UP}: the bid rose and the ask did not fall, or both rose.</li>
     *   <li>{@code FLAT}: nothing changed, or the spread narrowed from both sides (bid up, ask down).</li>
     * </ul>
     * "Both fell" (db &lt; 0, da &lt; 0) and "ask fell, bid flat" are DOWN because the ask moving toward buyers is a real
     * cheaper price; "bid fell, ask flat" is WIDENED because only the side away from the trade moved.
     */
    static Direction classify(BigDecimal baseBid, BigDecimal baseAsk, BigDecimal bid, BigDecimal ask) {
        if ((baseBid != null && bid == null) || (baseAsk != null && ask == null)) return Direction.PULLED;
        boolean bidShared = baseBid != null && bid != null;
        boolean askShared = baseAsk != null && ask != null;
        if (!bidShared && !askShared) return Direction.FLAT;
        int db = bidShared ? bid.compareTo(baseBid) : 0;
        int da = askShared ? ask.compareTo(baseAsk) : 0;
        if (db == 0 && da == 0) return Direction.FLAT;
        if (db < 0 && da < 0) return Direction.DOWN;
        if (db > 0 && da > 0) return Direction.UP;
        if (da < 0 && db == 0) return Direction.DOWN;
        if (db > 0 && da == 0) return Direction.UP;
        if (db > 0 && da < 0) return Direction.FLAT; // narrowed from both sides
        return Direction.WIDENED; // db <= 0 && da >= 0, at least one non-zero: moved away only
    }

    /**
     * The largest of down+pulled, up and widened; a tie for the lead (or nothing moved) is "mixed". Pulled counts with
     * down: both are worse for the player.
     */
    static String direction(int down, int up, int widened, int pulled) {
        int d = down + pulled;
        int max = Math.max(d, Math.max(up, widened));
        if (max == 0) return "mixed";
        int leaders = (d == max ? 1 : 0) + (up == max ? 1 : 0) + (widened == max ? 1 : 0);
        if (leaders > 1) return "mixed";
        return d == max ? "down" : up == max ? "up" : "widened";
    }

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
            int moved = 0, down = 0, up = 0, widened = 0, flat = 0, pulled = 0;
            Instant first = null;
            for (KalshiClient.Market m : e.getValue()) {
                Deque<Obs> h = history.get(m.ticker());
                Instant at = firstMove(h);
                if (at == null) continue;
                moved++;
                Obs base = h.peekFirst(), latest = h.peekLast();
                switch (classify(base.bid(), base.ask(), latest.bid(), latest.ask())) {
                    case DOWN -> down++;
                    case UP -> up++;
                    case WIDENED -> widened++;
                    case PULLED -> pulled++;
                    case FLAT -> flat++;
                }
                if (first == null || at.isBefore(first)) first = at;
            }
            int total = e.getValue().size();
            if (moved >= MIN_MARKETS && moved >= Math.ceil(MIN_SHARE * total)) {
                KalshiClient.Market any = e.getValue().get(0);
                out.add(new Burst(key, any.playerTeam(), playerName(any.label()), first, moved, total, down, up, widened, flat, pulled));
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
