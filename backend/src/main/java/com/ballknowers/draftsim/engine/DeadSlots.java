package com.ballknowers.draftsim.engine;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * Dead starter slots (spec 080, "Empty Seat"): a starter slot that scored nothing because the seat was empty,
 * the player was listed but did not play, or the player's team had no game that week. Pure and static. It reads
 * only what the ingest concluded (game rows, absence bases, which weeks are loaded). It never consults points,
 * so a player who played and scored 0 is not a dead slot. No sport names here.
 */
public final class DeadSlots {

    /**
     * Hand-set (Allan, 2026-12-14), not derived from anything: the floor below which the award names nobody.
     * The service applies it; this class only exposes it.
     */
    public static final int MIN_TO_NAME = 2;

    public static final String WHY_NO_LINEUP = "no lineup stored";
    public static final String WHY_UNCLASSIFIED = "UNCLASSIFIED";
    public static final String WHY_NOT_WALKED = "NOT_WALKED";
    public static final String WHY_WEEK_NOT_LOADED = "WEEK_NOT_LOADED";

    /** One idle reason for both sports; the UI words NO_GAME as "had no game that week". */
    public enum Reason { EMPTY, DID_NOT_PLAY, NO_GAME }

    /** {@code slots == null} means no lineup was stored for the week: every slot is unjudged. */
    public record Lineup(int week, int rosterId, List<String> slots) {
        public boolean hasStoredLineup() {
            return slots != null;
        }
    }

    /** A counted dead slot. {@code playerId} is null iff {@code reason == EMPTY}. */
    public record Slot(int rosterId, int week, int slotIndex, String playerId, Reason reason) {}

    /** A slot (or a whole week when {@code slotIndex == -1}) that could not be judged. */
    public record Unjudged(int rosterId, int week, int slotIndex, String playerId, String why) {}

    /**
     * Per roster. {@code byReason} always holds all three keys. Over the weeks that have a stored lineup,
     * {@code counted + played + (unjudged slots)} equals {@code slots}. {@code unjudged} also counts one per week
     * with no stored lineup (0 slots, one week-level entry), so it can exceed the slot-level figure.
     */
    public record Totals(int rosterId, int slots, int counted, int played, int unjudged,
                         int weeksWithDeadSlot, Map<String, Integer> byReason) {}

    public record Result(List<Slot> counted, List<Unjudged> unjudged, Map<Integer, Totals> byRoster) {}

    private static final ObjectMapper MAPPER = new ObjectMapper();

    /** Parses a Sleeper starters JSON array, keeping "0", blanks, nulls and order. Null/blank/unparseable gives no stored lineup. */
    public static Lineup parse(int week, int rosterId, String startersJson) {
        if (startersJson == null || startersJson.isBlank()) return new Lineup(week, rosterId, null);
        try {
            JsonNode n = MAPPER.readTree(startersJson);
            if (n == null || !n.isArray()) return new Lineup(week, rosterId, null);
            List<String> out = new ArrayList<>(n.size());
            for (JsonNode e : n) out.add(e == null || e.isNull() ? null : e.asText());
            return new Lineup(week, rosterId, out);
        } catch (Exception ex) {
            return new Lineup(week, rosterId, null);
        }
    }

    private static boolean isEmpty(String id) {
        return id == null || id.isBlank() || id.equals("0");
    }

    public static Result judge(List<Lineup> lineups,
                               Map<String, Set<Integer>> playedWeeksByPlayer,
                               Map<String, Map<Integer, String>> absenceBasisByPlayerWeek,
                               Set<String> walked,
                               Set<Integer> loadedWeeks) {
        List<Slot> counted = new ArrayList<>();
        List<Unjudged> unjudged = new ArrayList<>();
        Map<Integer, int[]> acc = new TreeMap<>();                 // slots, counted, played, unjudged, weeksWithDead
        Map<Integer, Map<String, Integer>> reasons = new TreeMap<>();

        for (Lineup l : lineups) {
            int[] a = acc.computeIfAbsent(l.rosterId(), k -> new int[5]);
            Map<String, Integer> br = reasons.computeIfAbsent(l.rosterId(), k -> newReasonMap());
            if (!l.hasStoredLineup()) {
                a[3]++;
                unjudged.add(new Unjudged(l.rosterId(), l.week(), -1, null, WHY_NO_LINEUP));
                continue;
            }
            boolean anyDead = false;
            for (int i = 0; i < l.slots().size(); i++) {
                String id = l.slots().get(i);
                a[0]++;
                Reason reason = null;
                String why = null;
                if (isEmpty(id)) {
                    reason = Reason.EMPTY;
                    id = null;
                } else if (playedWeeksByPlayer.getOrDefault(id, Set.of()).contains(l.week())) {
                    a[2]++;
                    continue;
                } else {
                    String basis = absenceBasisByPlayerWeek.getOrDefault(id, Map.of()).get(l.week());
                    if ("ENTRY_WITHOUT_PLAY".equals(basis) || "TEAM_PLAYED_NO_ENTRY".equals(basis)) {
                        reason = Reason.DID_NOT_PLAY;
                    } else if ("UNCLASSIFIED".equals(basis)) {
                        why = WHY_UNCLASSIFIED;
                    } else {
                        boolean isWalked = walked.contains(id);
                        boolean loaded = loadedWeeks.contains(l.week());
                        if (isWalked && loaded) reason = Reason.NO_GAME;
                        else why = isWalked ? WHY_WEEK_NOT_LOADED : WHY_NOT_WALKED;
                    }
                }
                if (reason != null) {
                    counted.add(new Slot(l.rosterId(), l.week(), i, id, reason));
                    a[1]++;
                    br.merge(reason.name(), 1, Integer::sum);
                    anyDead = true;
                } else {
                    unjudged.add(new Unjudged(l.rosterId(), l.week(), i, id, why));
                    a[3]++;
                }
            }
            if (anyDead) a[4]++;
        }

        Map<Integer, Totals> byRoster = new LinkedHashMap<>();
        for (Map.Entry<Integer, int[]> e : acc.entrySet()) {
            int[] a = e.getValue();
            byRoster.put(e.getKey(), new Totals(e.getKey(), a[0], a[1], a[2], a[3], a[4], reasons.get(e.getKey())));
        }
        return new Result(counted, unjudged, byRoster);
    }

    private static Map<String, Integer> newReasonMap() {
        Map<String, Integer> m = new LinkedHashMap<>();
        for (Reason r : Reason.values()) m.put(r.name(), 0);
        return m;
    }

    private DeadSlots() {}
}
