package com.ballknowers.draftsim.engine;

import com.ballknowers.draftsim.domain.Player;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService.Coverage;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService.DeadSlotTotalDetail;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService.DetailRow;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService.Holder;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService.Kind;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService.NotCountedTrade;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService.PlayerContribution;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService.RawContribution;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService.SpreadDetail;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService.Standing;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService.StreakDetail;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService.Superlative;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService.TradeBalanceDetail;
import com.ballknowers.draftsim.store.LeagueMatchupRepository;
import com.ballknowers.draftsim.store.RosterWeekPointsRepository;

import java.util.*;

/**
 * The six season awards added by spec 080 (HEATER, ICE_COLD, MR_CONSISTENT, BOOM_OR_BUST, EMPTY_SEAT,
 * FLEECED), as pure static builders over already-loaded rows so a test can drive each without Postgres.
 * {@link SeasonSuperlativesService#forLeague} gathers the inputs and calls these. The rules themselves
 * live in {@link Streaks}, {@link ScoreSpread}, {@link DeadSlots} and {@link TradeBalance}; no sport names here.
 */
final class NewSeasonAwards {

    private NewSeasonAwards() {}

    /** The roster universe and the maps that turn a roster id into a {@link Holder}. */
    record Teams(Set<Integer> rosterIds, Map<Integer, String> names, Map<Integer, String> avatars,
                 Map<Integer, Long> managers) {
        Holder holder(int id) {
            return SeasonSuperlativesService.holder(id, names, avatars, managers);
        }

        String name(int id) {
            return names.getOrDefault(id, "Roster " + id);
        }
    }

    private static Superlative build(Kind kind, boolean early, Double value, String unit, List<Holder> holders,
                                     String emptyReason, List<DetailRow> detail, Coverage coverage,
                                     List<Standing> standings, List<PlayerContribution> contributions) {
        return new Superlative(kind, true, null, early, value, unit, holders, emptyReason, detail, coverage,
                List.of(), standings, List.of(), contributions, null);
    }

    private static double round1(double d) {
        return Math.round(d * 10.0) / 10.0;
    }

    private static double round2(double d) {
        return Math.round(d * 100.0) / 100.0;
    }

    // ------------------------------------------------------------------ HEATER / ICE_COLD

    static Superlative streak(Kind kind, Streaks.Type type, List<LeagueMatchupRepository.PairedGame> games,
                              List<Integer> scoredWeeks, boolean seasonOpen, boolean throughWeekFinal,
                              int throughWeek, Coverage pairingCoverage, Teams t) {
        List<Streaks.Game> sg = new ArrayList<>();
        Set<Integer> withGames = new HashSet<>();
        for (LeagueMatchupRepository.PairedGame g : games) {
            double a = g.aPoints().doubleValue(), b = g.bPoints().doubleValue();
            if (t.rosterIds().contains(g.aRosterId())) {
                sg.add(Streaks.Game.of(g.week(), g.aRosterId(), a, b));
                withGames.add(g.aRosterId());
            }
            if (t.rosterIds().contains(g.bRosterId())) {
                sg.add(Streaks.Game.of(g.week(), g.bRosterId(), b, a));
                withGames.add(g.bRosterId());
            }
        }
        Map<Integer, Streaks.Run> longest = Streaks.longest(sg, scoredWeeks, type, seasonOpen);
        List<Streaks.Run> holders = Streaks.holders(longest);

        List<SuperlativeStandings.Entry> entries = new ArrayList<>();
        for (int id : t.rosterIds()) {
            Holder team = t.holder(id);
            if (!withGames.contains(id)) {
                entries.add(new SuperlativeStandings.Entry(team, null, null, "no matchups played yet"));
                continue;
            }
            Streaks.Run run = longest.get(id);
            if (run == null) {
                entries.add(new SuperlativeStandings.Entry(team, 0.0, null, null));
                continue;
            }
            String note = run.fromWeek() == run.throughWeek() ? "week " + run.fromWeek()
                    : "weeks " + run.fromWeek() + "–" + run.throughWeek();
            if (run.active()) {
                note += throughWeekFinal ? " · still going" : " · through week " + run.throughWeek() + ", in progress";
            }
            entries.add(new SuperlativeStandings.Entry(team, (double) run.length(), note, null));
        }
        List<Standing> standings = SuperlativeStandings.rank(entries, false);

        if (holders.isEmpty()) {
            return build(kind, false, null, "STREAK", List.of(), "no final scores yet", List.of(),
                    pairingCoverage, standings, List.of());
        }
        List<Holder> hs = new ArrayList<>();
        List<DetailRow> detail = new ArrayList<>();
        for (Streaks.Run r : holders) {
            hs.add(t.holder(r.rosterId()));
            detail.add(new StreakDetail(r.rosterId(), r.type().name(), r.length(), r.fromWeek(), r.throughWeek(),
                    r.active(), throughWeekFinal));
        }
        return build(kind, false, (double) holders.get(0).length(), "STREAK", hs, null, detail, pairingCoverage,
                standings, List.of());
    }

    // ------------------------------------------------------------------ MR_CONSISTENT / BOOM_OR_BUST

    /**
     * @param allResolved override-resolved week scores for every stored week of the window
     * @param finalWeeks  the weeks that are final for the league. Only these are measured (CR-02): a partial
     *                    week's league mean is small and each team's share of it depends on who has played so
     *                    far, so one Thursday-only week would swamp a dozen real ones. The other stored weeks
     *                    are named in the coverage note.
     */
    static Superlative spread(Kind kind, boolean consistent,
                              List<RosterWeekPointsRepository.WeekBreakdown> allResolved, Set<Integer> finalWeeks,
                              Teams t) {
        List<RosterWeekPointsRepository.WeekBreakdown> resolved = allResolved.stream()
                .filter(w -> finalWeeks.contains(w.week())).toList();
        Set<Integer> excludedWeeks = new TreeSet<>();
        for (RosterWeekPointsRepository.WeekBreakdown w : allResolved) {
            if (!finalWeeks.contains(w.week())) excludedWeeks.add(w.week());
        }
        Set<Integer> finalWeekSet = new TreeSet<>();
        for (RosterWeekPointsRepository.WeekBreakdown w : resolved) finalWeekSet.add(w.week());
        Coverage coverage = excludedWeeks.isEmpty() ? null
                : new Coverage(finalWeekSet.size(), excludedWeeks.size(), List.of(excludedWeeksNote(excludedWeeks)));
        Map<Integer, List<Double>> allByWeek = new TreeMap<>();
        for (RosterWeekPointsRepository.WeekBreakdown w : resolved) {
            allByWeek.computeIfAbsent(w.week(), k -> new ArrayList<>()).add(w.startersPoints());
        }
        Map<Integer, Double> leagueMean = new HashMap<>();
        allByWeek.forEach((wk, xs) -> leagueMean.put(wk, xs.stream().mapToDouble(Double::doubleValue).average().orElse(0)));

        Map<Integer, List<RosterWeekPointsRepository.WeekBreakdown>> byRoster = new HashMap<>();
        for (RosterWeekPointsRepository.WeekBreakdown w : resolved) {
            if (t.rosterIds().contains(w.rosterId())) byRoster.computeIfAbsent(w.rosterId(), k -> new ArrayList<>()).add(w);
        }
        Map<Integer, ScoreSpread.Spread> spreads = new TreeMap<>();
        for (int id : t.rosterIds()) {
            List<RosterWeekPointsRepository.WeekBreakdown> rows = new ArrayList<>(byRoster.getOrDefault(id, List.of()));
            rows.sort(Comparator.comparingInt(RosterWeekPointsRepository.WeekBreakdown::week));
            List<Double> scores = new ArrayList<>();
            List<Double> means = new ArrayList<>();
            for (RosterWeekPointsRepository.WeekBreakdown w : rows) {
                scores.add(w.startersPoints());
                means.add(leagueMean.get(w.week()));
            }
            spreads.put(id, ScoreSpread.of(id, scores, means));
        }

        List<SuperlativeStandings.Entry> entries = new ArrayList<>();
        for (ScoreSpread.Spread s : spreads.values()) {
            Holder team = t.holder(s.rosterId());
            entries.add(s.ranked()
                    ? new SuperlativeStandings.Entry(team, round1(s.cvPct()),
                            String.format(Locale.ROOT, "±%.1f%% week to week, vs. the league average", round1(s.cvPct())), null)
                    : new SuperlativeStandings.Entry(team, null, null, s.unrankedReason()));
        }
        List<Standing> standings = SuperlativeStandings.rank(entries, consistent);

        List<Standing> ranked = standings.stream().filter(Standing::hasValue).toList();
        if (ranked.isEmpty()) {
            int most = spreads.values().stream().mapToInt(ScoreSpread.Spread::weeks).max().orElse(0);
            String reason = most < ScoreSpread.MIN_WEEKS
                    ? "needs " + ScoreSpread.MIN_WEEKS + " final weeks (a hand-set floor); " + most + " so far"
                    : "no team has a league average to compare against yet";
            return build(kind, false, null, "SPREAD_PCT", List.of(), reason, List.of(), coverage, standings, List.of());
        }
        double extreme = ranked.get(0).value();
        List<Holder> holders = new ArrayList<>();
        List<DetailRow> detail = new ArrayList<>();
        for (Standing s : ranked) {
            if (s.rank() != 1) break;
            ScoreSpread.Spread sp = spreads.get(s.team().rosterId());
            holders.add(s.team());
            detail.add(new SpreadDetail(sp.rosterId(), sp.weeks(), round2(sp.mean()), round2(sp.sd()),
                    round1(sp.cvPct()), round1(sp.rawCvPct())));
        }
        return build(kind, false, extreme, "SPREAD_PCT", holders, null, detail, coverage, standings, List.of());
    }

    // ------------------------------------------------------------------ EMPTY_SEAT

    /**
     * @param weeksJudged   the weeks that were judged: final for the league and final in the per-game stats
     * @param excludedWeeks stored weeks left out because they are not final yet (CR-01); named in the coverage
     */
    static Superlative emptySeat(DeadSlots.Result res, List<DeadSlots.Lineup> lineups, int weeksJudged,
                                 Collection<Integer> excludedWeeks, boolean early, Map<String, Player> players,
                                 Teams t) {
        Set<Integer> withStored = new HashSet<>();
        for (DeadSlots.Lineup l : lineups) if (l.hasStoredLineup()) withStored.add(l.rosterId());

        Map<Integer, Integer> unjudgedSlots = new HashMap<>();
        Map<String, Integer> unjudgedByWhy = new TreeMap<>();
        Set<Integer> noLineupWeeks = new TreeSet<>();
        int unjudgedTotal = 0;
        for (DeadSlots.Unjudged u : res.unjudged()) {
            if (u.slotIndex() < 0) {
                noLineupWeeks.add(u.week());
            } else {
                unjudgedTotal++;
                unjudgedSlots.merge(u.rosterId(), 1, Integer::sum);
                unjudgedByWhy.merge(u.why(), 1, Integer::sum);
            }
        }

        List<SuperlativeStandings.Entry> entries = new ArrayList<>();
        for (int id : t.rosterIds()) {
            Holder team = t.holder(id);
            DeadSlots.Totals tot = res.byRoster().get(id);
            int unj = unjudgedSlots.getOrDefault(id, 0);
            if (tot == null || !withStored.contains(id)) {
                entries.add(new SuperlativeStandings.Entry(team, null, null, "no lineup stored"));
            } else if (tot.counted() == 0 && tot.played() == 0 && unj > 0) {
                entries.add(new SuperlativeStandings.Entry(team, null, null, "no starter could be checked"));
            } else {
                String note = tot.counted() == 0 ? "no dead slots"
                        : "in " + tot.weeksWithDeadSlot() + (tot.weeksWithDeadSlot() == 1 ? " week" : " weeks");
                if (unj > 0) note += " · " + unj + (unj == 1 ? " slot" : " slots") + " couldn't be checked";
                entries.add(new SuperlativeStandings.Entry(team, (double) tot.counted(), note, null));
            }
        }
        List<Standing> standings = SuperlativeStandings.rank(entries, false);

        // Contributions: one row per (team, player); empty slots collapse to one row per team.
        record Key(int rosterId, String playerId) {}
        Map<Key, TreeSet<Integer>> weeks = new LinkedHashMap<>();
        Map<Key, TreeSet<String>> reasons = new LinkedHashMap<>();
        for (DeadSlots.Slot s : res.counted()) {
            if (!t.rosterIds().contains(s.rosterId())) continue;
            Key k = new Key(s.rosterId(), s.playerId());
            weeks.computeIfAbsent(k, x -> new TreeSet<>()).add(s.week());
            reasons.computeIfAbsent(k, x -> new TreeSet<>()).add(s.reason().name());
        }
        Map<Key, Integer> counts = new HashMap<>();
        for (DeadSlots.Slot s : res.counted()) {
            if (t.rosterIds().contains(s.rosterId())) counts.merge(new Key(s.rosterId(), s.playerId()), 1, Integer::sum);
        }
        List<RawContribution> raw = new ArrayList<>();
        for (Map.Entry<Key, TreeSet<Integer>> e : weeks.entrySet()) {
            Key k = e.getKey();
            Holder team = t.holder(k.rosterId());
            if (k.playerId() == null) {
                raw.add(new RawContribution(team, null, "Empty slot", null, counts.get(k),
                        SeasonSuperlativesService.weekSpan(e.getValue()) + " · nobody in the slot"));
            } else {
                List<String> why = new ArrayList<>();
                for (String r : reasons.get(k)) why.add("DID_NOT_PLAY".equals(r) ? "didn't play" : "had no game");
                raw.add(new RawContribution(team, k.playerId(),
                        SeasonSuperlativesService.playerName(players, k.playerId()),
                        SeasonSuperlativesService.playerPosition(players, k.playerId()), counts.get(k),
                        SeasonSuperlativesService.weekSpan(e.getValue()) + " · " + String.join(" / ", why)));
            }
        }
        List<PlayerContribution> contributions = SeasonSuperlativesService.rankContributions(raw);

        // A week counts as excluded only when NO team has a stored lineup in it (CR-06); a week where just one
        // team's lineup is missing stays counted and is named in a note.
        Map<Integer, Integer> rostersPerWeek = new HashMap<>();
        for (DeadSlots.Lineup l : lineups) rostersPerWeek.merge(l.week(), 1, Integer::sum);
        Map<Integer, Integer> noLineupPerWeek = new HashMap<>();
        for (DeadSlots.Unjudged u : res.unjudged()) if (u.slotIndex() < 0) noLineupPerWeek.merge(u.week(), 1, Integer::sum);
        int wholeWeeksWithoutLineups = 0;
        for (Map.Entry<Integer, Integer> e : noLineupPerWeek.entrySet()) {
            if (e.getValue().equals(rostersPerWeek.get(e.getKey()))) wholeWeeksWithoutLineups++;
        }

        List<String> notes = new ArrayList<>();
        if (!excludedWeeks.isEmpty()) notes.add(excludedWeeksNote(excludedWeeks));
        if (unjudgedTotal > 0) {
            List<String> parts = new ArrayList<>();
            unjudgedByWhy.forEach((why, n) -> parts.add(n + " " + whyWords(why)));
            notes.add(unjudgedTotal + (unjudgedTotal == 1 ? " slot" : " slots")
                    + " couldn't be checked (" + String.join(", ", parts) + ")");
        }
        if (!noLineupWeeks.isEmpty()) {
            notes.add(noLineupWeeks.size() + (noLineupWeeks.size() == 1 ? " week" : " weeks")
                    + " where a team's lineup wasn't stored");
        }
        Coverage coverage = notes.isEmpty() ? null
                : new Coverage(Math.max(0, weeksJudged - wholeWeeksWithoutLineups),
                        excludedWeeks.size() + wholeWeeksWithoutLineups, notes);

        int max = standings.stream().filter(Standing::hasValue).mapToInt(s -> (int) Math.round(s.value())).max().orElse(0);
        if (max < DeadSlots.MIN_TO_NAME) {
            return build(Kind.EMPTY_SEAT, early, null, "SLOTS", List.of(),
                    "no team has " + DeadSlots.MIN_TO_NAME + " dead slots yet (a hand-set floor)", List.of(), coverage,
                    standings, contributions);
        }
        List<Holder> holders = new ArrayList<>();
        List<DetailRow> detail = new ArrayList<>();
        for (Standing s : standings) {
            if (!s.hasValue() || s.rank() != 1) continue;
            DeadSlots.Totals tot = res.byRoster().get(s.team().rosterId());
            holders.add(s.team());
            detail.add(new DeadSlotTotalDetail(tot.rosterId(), tot.counted(), tot.weeksWithDeadSlot(),
                    new LinkedHashMap<>(tot.byReason()), unjudgedSlots.getOrDefault(tot.rosterId(), 0)));
        }
        return build(Kind.EMPTY_SEAT, early, (double) max, "SLOTS", holders, null, detail, coverage, standings,
                contributions);
    }

    /** "week 14 isn't final yet, so it isn't counted" / "weeks 13, 14 aren't final yet, so they aren't counted". */
    static String excludedWeeksNote(Collection<Integer> weeks) {
        List<Integer> sorted = new ArrayList<>(new TreeSet<>(weeks));
        if (sorted.size() == 1) return "week " + sorted.get(0) + " isn't final yet, so it isn't counted";
        List<String> names = new ArrayList<>();
        for (int w : sorted) names.add(String.valueOf(w));
        return "weeks " + String.join(", ", names) + " aren't final yet, so they aren't counted";
    }

    private static String whyWords(String why) {
        return switch (why) {
            case DeadSlots.WHY_UNCLASSIFIED -> "reason unclear";
            case DeadSlots.WHY_NOT_WALKED -> "player's games haven't loaded";
            case DeadSlots.WHY_WEEK_NOT_LOADED -> "that week's games haven't loaded";
            default -> why;
        };
    }

    // ------------------------------------------------------------------ FLEECED

    /** Fewest counted trades a team needs before Fleeced ranks it (hand-set: one lopsided trade isn't a pattern). */
    static final int MIN_TRADES = 2;

    static Superlative fleeced(TradeVerdictService.Evaluation ev, TradeBalance.Result res,
                               Map<String, Player> players, Map<String, String> externalNames, boolean early,
                               int weeksScored, Set<Integer> correctedWeeks, Teams t) {
        return fleeced(ev, res, players, externalNames, early, weeksScored, correctedWeeks, t, MIN_TRADES);
    }

    /** {@code minTrades} is a parameter only so tests can isolate other rules; production always passes MIN_TRADES. */
    static Superlative fleeced(TradeVerdictService.Evaluation ev, TradeBalance.Result res,
                               Map<String, Player> players, Map<String, String> externalNames, boolean early,
                               int weeksScored, Set<Integer> correctedWeeks, Teams t, int minTrades) {
        List<SuperlativeStandings.Entry> entries = new ArrayList<>();
        for (int id : t.rosterIds()) {
            Holder team = t.holder(id);
            TradeBalance.Balance b = res.byRoster().get(id);
            if (b == null) {
                entries.add(new SuperlativeStandings.Entry(team, null, null, "no trades"));
                continue;
            }
            int nc = b.notCounted().size();
            if (b.tradesCounted() == 0) {
                entries.add(new SuperlativeStandings.Entry(team, null,
                        nc + (nc == 1 ? " trade not counted" : " trades not counted"), "no counted trades"));
                continue;
            }
            String note = b.tradesCounted() + (b.tradesCounted() == 1 ? " trade" : " trades")
                    + (nc > 0 ? " · " + nc + " not counted" : "");
            if (b.tradesCounted() < minTrades) {
                // Unranked, but the figure stays readable in the note: the floor hides the rank, not the number.
                entries.add(new SuperlativeStandings.Entry(team, null,
                        signed(b.value()) + " net points on " + note,
                        "needs " + minTrades + " counted trades (a hand-set floor)"));
                continue;
            }
            entries.add(new SuperlativeStandings.Entry(team, b.value(), note, null));
        }
        List<Standing> standings = SuperlativeStandings.rank(entries, true);

        List<RawContribution> raw = new ArrayList<>();
        for (TradeBalance.Contribution c : res.contributions()) {
            if (!t.rosterIds().contains(c.rosterId())) continue;
            String name = players.containsKey(c.playerId()) ? players.get(c.playerId()).name()
                    : externalNames.getOrDefault(c.playerId(), "Unknown player");
            String note = (c.direction() == TradeBalance.Direction.RECEIVED ? "received from " : "traded to ")
                    + t.name(c.counterpartyRosterId()) + ", week " + c.week();
            raw.add(new RawContribution(t.holder(c.rosterId()), c.playerId(), name,
                    SeasonSuperlativesService.playerPosition(players, c.playerId()), c.value(), note));
        }
        List<PlayerContribution> contributions = SeasonSuperlativesService.rankContributions(raw);

        long unloaded = ev.trades().stream().filter(e -> !e.assetsLoaded()).count();
        List<String> notes = new ArrayList<>();
        if (unloaded > 0) {
            notes.add(unloaded + (unloaded == 1 ? " trade's details haven't" : " trades' details haven't")
                    + " loaded, so they aren't counted");
        }
        // F21: a counted trade's per-player points are always the feed's; if a week it covers had its team
        // totals corrected (commissioner or official), say the per-player figures may be a little off.
        if (!correctedWeeks.isEmpty()) {
            notes.add("per-player points for " + SeasonSuperlativesService.weekSpan(new TreeSet<>(correctedWeeks))
                    + " come from the feed, but those weeks' team totals were corrected, so trades that include"
                    + " them can be off by a few points");
        }
        Coverage coverage = notes.isEmpty() ? null : new Coverage(weeksScored, 0, notes);

        // One row per roster with a balance, holders first (CR-08): a team's standings row can then list the
        // trades left out of its figure even when it isn't the holder. Holder lines read only their own row.
        List<Standing> ranked = standings.stream().filter(Standing::hasValue).toList();
        List<Holder> holders = new ArrayList<>();
        if (!ranked.isEmpty() && ranked.get(0).value() < 0) {
            for (Standing s : ranked) {
                if (s.rank() != 1) break;
                holders.add(s.team());
            }
        }
        List<Integer> order = new ArrayList<>();
        for (Holder h : holders) order.add(h.rosterId());
        res.byRoster().keySet().stream().filter(id -> !order.contains(id) && t.rosterIds().contains(id))
                .forEach(order::add);
        List<DetailRow> detail = new ArrayList<>();
        for (int id : order) {
            TradeBalance.Balance b = res.byRoster().get(id);
            List<NotCountedTrade> nc = new ArrayList<>();
            for (TradeBalance.NotCounted n : b.notCounted()) nc.add(new NotCountedTrade(n.txId(), n.week(), n.why()));
            detail.add(new TradeBalanceDetail(b.rosterId(), b.value(), b.tradesCounted(), nc));
        }

        if (ev.trades().isEmpty()) {
            return build(Kind.FLEECED, early, null, "POINTS", List.of(), "no trades this season", detail, coverage,
                    standings, contributions);
        }
        if (ranked.isEmpty() && res.byRoster().values().stream().anyMatch(b -> b.tradesCounted() > 0)) {
            return build(Kind.FLEECED, early, null, "POINTS", List.of(),
                    "no team has " + minTrades + " counted trades yet (a hand-set floor)",
                    detail, coverage, standings, contributions);
        }
        boolean behindUnderFloor = res.byRoster().entrySet().stream()
                .anyMatch(e -> t.rosterIds().contains(e.getKey()) && e.getValue().tradesCounted() > 0
                        && e.getValue().tradesCounted() < minTrades && e.getValue().value() < 0);
        if (holders.isEmpty() && behindUnderFloor) {
            return build(Kind.FLEECED, early, null, "POINTS", List.of(),
                    "no team with " + minTrades + " counted trades is behind (a hand-set floor)",
                    detail, coverage, standings, contributions);
        }
        if (holders.isEmpty()) {
            return build(Kind.FLEECED, early, null, "POINTS", List.of(), "no team is behind on its trades",
                    detail, coverage, standings, contributions);
        }
        return build(Kind.FLEECED, early, ranked.get(0).value(), "POINTS", holders, null, detail, coverage,
                standings, contributions);
    }

    /** "+12.30" / "−84.20" (U+2212), matching the web's net-points figure. */
    private static String signed(double v) {
        String abs = String.format(java.util.Locale.ROOT, "%.2f", Math.abs(v));
        return (v > 0 ? "+" : v < 0 ? "\u2212" : "") + abs;
    }
}
