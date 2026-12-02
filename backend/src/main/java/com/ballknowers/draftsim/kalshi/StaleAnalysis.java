package com.ballknowers.draftsim.kalshi;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.List;

/**
 * Pure math for one market around one news time: the pre-news quote, the first move, and the fills at the stale
 * quote in between. No I/O, so the tests can pin it exactly. All prices are dollars (0..1). A null bid or ask means
 * "no quote on that side": Kalshi's 0.00 / 1.00 placeholders are mapped to null by {@link KalshiClient}.
 */
public final class StaleAnalysis {

    /** A fill counts as "at the stale quote" within this much of it. ARBITRARY: hand-set, one tick. */
    public static final BigDecimal STALE_TOLERANCE = new BigDecimal("0.01");
    /** Kalshi taker fee rate per the handoff (0.07 × p × (1 − p) per contract). Not checked against Kalshi's fee page. */
    public static final BigDecimal TAKER_FEE_RATE = new BigDecimal("0.07");

    private StaleAnalysis() {}

    public enum Resolution { SECONDS, MINUTE }

    /**
     * Where the quote stood before the news, and where/when it first moved by at least the threshold. {@code pulled}:
     * the first move was a side of the pre-news quote disappearing (its owner cancelled), not a new price.
     */
    public record Move(BigDecimal preBid, BigDecimal preAsk, Long moveTs, Long delayLow, Long delayHigh,
                       BigDecimal postBid, BigDecimal postAsk, boolean movedInNewsMinute, boolean pulled,
                       Resolution resolution) {
        public boolean moved() {
            return moveTs != null;
        }
    }

    public record Fills(BigDecimal totalContracts, int totalTrades, BigDecimal staleContracts, int staleTrades,
                       BigDecimal staleCost, BigDecimal edgeEstimate, BigDecimal feeEstimate) {}

    // ---- from 1-minute candles --------------------------------------------------------------

    /**
     * Pre-news quote = each side's close in the last candle ending at or before {@code newsTs} that carries that side
     * (null when that close was Kalshi's no-quote placeholder). Kalshi only returns candles for minutes where something
     * changed, so the caller should fetch well before the news: a quiet market's last candle can be hours old.
     *
     * <p>Move = the first later candle in which a pre-news side reaches {@code threshold} away, or is pulled. A candle
     * ends at {@code endTs} and covers the minute before it, so the move happened in {@code (endTs − 60, endTs]}: the
     * delay is that range, clipped at 0. A move in the candle that straddles the news time may predate the news.
     */
    public static Move fromCandles(List<KalshiClient.Candle> candles, long newsTs, BigDecimal threshold) {
        BigDecimal preBid = null, preAsk = null;
        boolean seen = false;
        for (KalshiClient.Candle c : candles) {
            if (c.endTs() > newsTs) break;
            if (c.yesBid() != null) {
                preBid = c.yesBid().close();
                seen = true;
            }
            if (c.yesAsk() != null) {
                preAsk = c.yesAsk().close();
                seen = true;
            }
        }
        if (!seen || (preBid == null && preAsk == null)) return null;
        BigDecimal lastBid = preBid, lastAsk = preAsk;
        for (KalshiClient.Candle c : candles) {
            if (c.endTs() <= newsTs) continue;
            boolean bidPulled = preBid != null && c.yesBid() != null && c.yesBid().pulled();
            boolean askPulled = preAsk != null && c.yesAsk() != null && c.yesAsk().pulled();
            boolean moved = reaches(c.yesBid(), preBid, threshold) || reaches(c.yesAsk(), preAsk, threshold);
            if (c.yesBid() != null) lastBid = c.yesBid().close();
            if (c.yesAsk() != null) lastAsk = c.yesAsk().close();
            if (moved || bidPulled || askPulled) {
                long low = Math.max(0, c.endTs() - 60 - newsTs);
                long high = c.endTs() - newsTs;
                return new Move(preBid, preAsk, c.endTs(), low, high, lastBid, lastAsk, c.endTs() - 60 < newsTs,
                        !moved, Resolution.MINUTE);
            }
        }
        return new Move(preBid, preAsk, null, null, null, lastBid, lastAsk, false, false, Resolution.MINUTE);
    }

    private static boolean reaches(KalshiClient.Ohlc side, BigDecimal pre, BigDecimal threshold) {
        if (side == null || pre == null) return false;
        for (BigDecimal v : new BigDecimal[] {side.open(), side.high(), side.low(), side.close()}) {
            if (v != null && v.subtract(pre).abs().compareTo(threshold) >= 0) return true;
        }
        return false;
    }

    // ---- from the poller's stored quote changes ---------------------------------------------

    /**
     * Same question from seconds-resolution quote changes: {@code pre} is the last stored quote at or before the news,
     * {@code after} the stored changes strictly after it, oldest first. The delay is exact to the poll interval. The
     * caller must only use this when the poller ran across the whole span (a restart's baseline row is not a move).
     */
    public static Move fromQuotes(KalshiRepository.Quote pre, List<KalshiRepository.Quote> after, Instant newsAt,
                                  BigDecimal threshold) {
        if (pre == null || (pre.yesBid() == null && pre.yesAsk() == null)) return null;
        for (KalshiRepository.Quote q : after) {
            if (!q.ts().isAfter(newsAt)) continue;
            boolean moved = differs(q.yesBid(), pre.yesBid(), threshold) || differs(q.yesAsk(), pre.yesAsk(), threshold);
            boolean pulled = (pre.yesBid() != null && q.yesBid() == null) || (pre.yesAsk() != null && q.yesAsk() == null);
            if (moved || pulled) {
                long d = Math.max(0, q.ts().getEpochSecond() - newsAt.getEpochSecond());
                return new Move(pre.yesBid(), pre.yesAsk(), q.ts().getEpochSecond(), d, d, q.yesBid(), q.yesAsk(), false,
                        !moved, Resolution.SECONDS);
            }
        }
        KalshiRepository.Quote last = after.isEmpty() ? pre : after.get(after.size() - 1);
        return new Move(pre.yesBid(), pre.yesAsk(), null, null, null, last.yesBid(), last.yesAsk(), false, false,
                Resolution.SECONDS);
    }

    private static boolean differs(BigDecimal now, BigDecimal pre, BigDecimal threshold) {
        return now != null && pre != null && now.subtract(pre).abs().compareTo(threshold) >= 0;
    }

    // ---- fills ------------------------------------------------------------------------------

    /**
     * A yes-taker lifts the ask, so a stale yes fill is a yes-taker trade at the pre-news ask (± tolerance). A no-taker
     * hits the bid, so a stale no fill is a no-taker trade whose yes price is the pre-news bid. A side with no pre-news
     * quote has no stale fills. Edge per stale contract, before fees, is how far the post-move mid ended up from the
     * fill in the taker's favour: {@code mid − p} for a yes fill at p, {@code p − mid} for a no fill at yes-price p. It
     * is signed: negative means the stale side was the right side after all. Edge is null when the post-move quote is
     * missing a side, since a one-sided "mid" would be invented (CR-01).
     */
    public static Fills fills(List<KalshiClient.Trade> trades, BigDecimal preBid, BigDecimal preAsk,
                              BigDecimal postBid, BigDecimal postAsk) {
        BigDecimal total = BigDecimal.ZERO, stale = BigDecimal.ZERO, cost = BigDecimal.ZERO, fee = BigDecimal.ZERO;
        BigDecimal edge = BigDecimal.ZERO;
        int staleTrades = 0;
        BigDecimal mid = postBid != null && postAsk != null
                ? postBid.add(postAsk).divide(BigDecimal.valueOf(2), 4, RoundingMode.HALF_UP) : null;
        for (KalshiClient.Trade t : trades) {
            total = total.add(t.count());
            if (!isStaleFill(t, preBid, preAsk)) continue;
            boolean yesStale = "yes".equals(t.takerSide());
            staleTrades++;
            stale = stale.add(t.count());
            BigDecimal paid = yesStale ? t.yesPrice() : BigDecimal.ONE.subtract(t.yesPrice());
            cost = cost.add(paid.multiply(t.count()));
            fee = fee.add(TAKER_FEE_RATE.multiply(t.yesPrice()).multiply(BigDecimal.ONE.subtract(t.yesPrice()))
                    .multiply(t.count()));
            if (mid != null) {
                BigDecimal perContract = yesStale ? mid.subtract(t.yesPrice()) : t.yesPrice().subtract(mid);
                edge = edge.add(perContract.multiply(t.count()));
            }
        }
        return new Fills(total, trades.size(), stale, staleTrades, scale(cost), mid == null ? null : scale(edge),
                scale(fee));
    }

    /** One trade at the pre-news quote: the single definition the report's totals and the price chart's dots share. */
    static boolean isStaleFill(KalshiClient.Trade t, BigDecimal preBid, BigDecimal preAsk) {
        if (t.yesPrice() == null) return false;
        return ("yes".equals(t.takerSide()) && near(t.yesPrice(), preAsk))
                || ("no".equals(t.takerSide()) && near(t.yesPrice(), preBid));
    }

    private static boolean near(BigDecimal price, BigDecimal quote) {
        return quote != null && price.subtract(quote).abs().compareTo(STALE_TOLERANCE) <= 0;
    }

    private static BigDecimal scale(BigDecimal b) {
        return b.setScale(2, RoundingMode.HALF_UP);
    }
}
