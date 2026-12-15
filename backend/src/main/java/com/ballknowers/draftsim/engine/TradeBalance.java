package com.ballknowers.draftsim.engine;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;

/**
 * Each roster's running balance over a season's trades (spec 080, the FLEECED award): the started
 * points of every player it received, minus the started points of every player it sent away.
 * Pure: it reads the raw, unrounded {@link OwnershipTimeline.Evaluated} list from
 * {@link TradeVerdictService#evaluate} and decides nothing about ownership or weeks itself.
 *
 * <p>Rounding (F5): every contribution is computed from the unrounded per-asset started points and
 * rounded to 2 dp once. A roster's value is the sum of its rounded contributions, so the rows
 * printed under a total add up to it exactly.
 *
 * <p>Counted (F3): a two-roster trade whose verdict is WINNER or EVEN, or NOT_COMPARABLE when at
 * least one side received a player-like asset. FAAB and picks not yet resolved to a player count as 0,
 * which is a stated simplification, not a value judgement (Allan, 2026-12-14).
 */
public final class TradeBalance {
    private TradeBalance() {}

    public enum Direction { RECEIVED, SENT }

    /** {@code value}: the signed started points this player moved for the roster, 2 dp. */
    public record Contribution(int rosterId, String playerId, double value, String txId, int week,
                               int counterpartyRosterId, Direction direction) {}

    /** A trade left out of {@code value}, and why, in words a league-mate can read. */
    public record NotCounted(String txId, int week, String why) {}

    public record Balance(int rosterId, double value, int tradesCounted, List<NotCounted> notCounted) {}

    /**
     * {@code countedWeeks}: every week behind a counted trade's player points, so a caller can tell whether
     * any of them was a week whose total was corrected after the feed (spec 080 F21).
     */
    public record Result(Map<Integer, Balance> byRoster, List<Contribution> contributions,
                         Set<Integer> countedWeeks) {}

    /**
     * @param regularSeasonEnd last regular-season week, or null when unknown (nothing is then excluded
     *                         as "after the regular season")
     */
    public static Result compute(List<OwnershipTimeline.Evaluated> trades, Integer regularSeasonEnd) {
        Map<Integer, List<Contribution>> contribByRoster = new TreeMap<>();
        Map<Integer, List<NotCounted>> notCountedByRoster = new TreeMap<>();
        Map<Integer, Integer> countedByRoster = new TreeMap<>();
        List<Contribution> all = new ArrayList<>();
        Set<Integer> countedWeeks = new TreeSet<>();

        for (OwnershipTimeline.Evaluated e : trades) {
            String why = notCountedReason(e, regularSeasonEnd);
            if (why != null) {
                // The receiving sides, and the rosters that gave something up: a one-sided trade has a giver
                // with no side of its own, who would otherwise read as "no trades" (CR-07).
                Set<Integer> involved = new TreeSet<>(e.givers());
                for (OwnershipTimeline.Side s : e.sides()) involved.add(s.rosterId());
                for (int r : involved) {
                    notCountedByRoster.computeIfAbsent(r, k -> new ArrayList<>())
                            .add(new NotCounted(e.txId(), e.leg(), why));
                }
                continue;
            }
            for (OwnershipTimeline.Side s : e.sides()) {
                for (OwnershipTimeline.Asset asset : s.assets()) {
                    OwnershipTimeline.PlayerAsset p = playerOf(asset);
                    if (p != null) countedWeeks.addAll(p.countedWeeks());
                }
            }
            OwnershipTimeline.Side a = e.sides().get(0), b = e.sides().get(1);
            for (int i = 0; i < 2; i++) {
                OwnershipTimeline.Side receiver = i == 0 ? a : b, sender = i == 0 ? b : a;
                countedByRoster.merge(receiver.rosterId(), 1, Integer::sum);
                for (OwnershipTimeline.Asset asset : receiver.assets()) {
                    OwnershipTimeline.PlayerAsset p = playerOf(asset);
                    if (p == null || p.startedPoints() == 0.0) continue;
                    double v = round2(p.startedPoints());
                    Contribution got = new Contribution(receiver.rosterId(), p.playerKey(), v, e.txId(), e.leg(),
                            sender.rosterId(), Direction.RECEIVED);
                    Contribution gave = new Contribution(sender.rosterId(), p.playerKey(), round2(-p.startedPoints()),
                            e.txId(), e.leg(), receiver.rosterId(), Direction.SENT);
                    contribByRoster.computeIfAbsent(receiver.rosterId(), k -> new ArrayList<>()).add(got);
                    contribByRoster.computeIfAbsent(sender.rosterId(), k -> new ArrayList<>()).add(gave);
                    all.add(got);
                    all.add(gave);
                }
            }
        }

        Set<Integer> rosters = new TreeSet<>();
        rosters.addAll(contribByRoster.keySet());
        rosters.addAll(notCountedByRoster.keySet());
        rosters.addAll(countedByRoster.keySet());
        Map<Integer, Balance> out = new TreeMap<>();
        for (int r : rosters) {
            BigDecimal sum = BigDecimal.ZERO;
            for (Contribution c : contribByRoster.getOrDefault(r, List.of())) sum = sum.add(BigDecimal.valueOf(c.value()));
            out.put(r, new Balance(r, sum.doubleValue(), countedByRoster.getOrDefault(r, 0),
                    List.copyOf(notCountedByRoster.getOrDefault(r, List.of()))));
        }
        return new Result(out, List.copyOf(all), Set.copyOf(countedWeeks));
    }

    /** Null when the trade counts; otherwise the reason it does not. */
    static String notCountedReason(OwnershipTimeline.Evaluated e, Integer regularSeasonEnd) {
        if (!e.assetsLoaded()) return "trade details haven't loaded";
        if (regularSeasonEnd != null) {
            if (e.leg() > regularSeasonEnd) return "after the regular season ended";
            if (e.verdict().weeksCounted() == 0 && windowStartsAfter(e, regularSeasonEnd)) {
                return "after the regular season ended";
            }
        }
        if (e.sides().size() >= 3) return "three-team trades aren't counted";
        OwnershipTimeline.State state = e.verdict().state();
        switch (state) {
            case NO_WEEK_YET: return "no final week since the trade";
            case UNDONE: return "trade was undone";
            case RESTORED: return "rosters were traded back";
            case NONE_COUNTED: return "no scored week since the trade";
            case WINNER:
            case EVEN:
                return e.sides().size() == 2 ? null : "only one side received anything";
            case NOT_COMPARABLE:
            default:
                break;
        }
        if (e.sides().size() != 2) return anyPlayerLike(e) ? "only one side received anything" : "no players changed teams";
        if (!anyPlayerLike(e)) return "no players changed teams";
        // A player moved, but none of his weeks counted: say why, as the verdict states do.
        if (e.verdict().weeksCounted() == 0) {
            boolean allUndone = true, anyNoWeekYet = false, allLeft = true;
            for (OwnershipTimeline.Side s : e.sides()) {
                for (OwnershipTimeline.Asset asset : s.assets()) {
                    OwnershipTimeline.PlayerAsset p = playerOf(asset);
                    if (p == null) continue;
                    if (p.status() != OwnershipTimeline.Status.UNDONE) allUndone = false;
                    if (p.status() != OwnershipTimeline.Status.LEFT_BEFORE_PLAYING) allLeft = false;
                    if (p.status() == OwnershipTimeline.Status.NO_WEEK_YET) anyNoWeekYet = true;
                }
            }
            if (allUndone) return "trade was undone";
            // V-04 (F3): a player who left before playing is a real outcome, not a missing one. He counts as 0
            // started points for his receiver (FAAB is 0 too), so the trade is counted with value 0 per side.
            if (allLeft) return null;
            return anyNoWeekYet ? "no final week since the trade" : "no scored week since the trade";
        }
        return null;
    }

    private static boolean windowStartsAfter(OwnershipTimeline.Evaluated e, int end) {
        Integer first = null;
        for (OwnershipTimeline.Side s : e.sides()) {
            for (OwnershipTimeline.Asset asset : s.assets()) {
                OwnershipTimeline.PlayerAsset p = playerOf(asset);
                if (p == null || p.windowFirst() == null) continue;
                first = first == null ? p.windowFirst() : Math.min(first, p.windowFirst());
            }
        }
        return first != null && first > end;
    }

    private static boolean anyPlayerLike(OwnershipTimeline.Evaluated e) {
        for (OwnershipTimeline.Side s : e.sides()) {
            for (OwnershipTimeline.Asset asset : s.assets()) if (playerOf(asset) != null) return true;
        }
        return false;
    }

    private static OwnershipTimeline.PlayerAsset playerOf(OwnershipTimeline.Asset a) {
        if (a instanceof OwnershipTimeline.PlayerAsset p) return p;
        if (a instanceof OwnershipTimeline.PickAsset k) return k.player();
        return null;
    }

    static double round2(double d) {
        return new BigDecimal(Double.toString(d)).setScale(2, RoundingMode.HALF_UP).doubleValue();
    }
}
