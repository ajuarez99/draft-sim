package com.ballknowers.draftsim.engine;

import com.ballknowers.draftsim.domain.Player;
import com.ballknowers.draftsim.domain.Position;
import com.ballknowers.draftsim.domain.Sport;
import com.ballknowers.draftsim.engine.OwnershipTimeline.*;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService.*;
import com.ballknowers.draftsim.store.LeagueMatchupRepository;
import com.ballknowers.draftsim.store.PlayerAbsenceRepository;
import com.ballknowers.draftsim.store.PlayerGameRepository;
import com.ballknowers.draftsim.store.RosterWeekPointsRepository;
import com.ballknowers.draftsim.store.WeekScoreResolver;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Spec 080: the six new cards as built by {@link NewSeasonAwards}, driven without Postgres. Every ranking here
 * asserts who comes FIRST and that the card's holders are the standings' rank 1.
 */
class NewSeasonAwardsTest {

    private static NewSeasonAwards.Teams teams(int... ids) {
        Set<Integer> set = new TreeSet<>();
        Map<Integer, String> names = new HashMap<>();
        for (int id : ids) {
            set.add(id);
            names.put(id, "Team " + id);
        }
        return new NewSeasonAwards.Teams(set, names, new HashMap<>(), new HashMap<>());
    }

    private static List<Integer> rank1(Superlative s) {
        return s.standings().stream().filter(x -> x.rank() != null && x.rank() == 1)
                .map(x -> x.team().rosterId()).sorted().toList();
    }

    private static List<Integer> holderIds(Superlative s) {
        return s.holders().stream().map(Holder::rosterId).sorted().toList();
    }

    // ------------------------------------------------------------------ streaks

    private static LeagueMatchupRepository.PairedGame game(int week, int a, double ap, int b, double bp) {
        return new LeagueMatchupRepository.PairedGame(2025, week, a, null, null, null, BigDecimal.valueOf(ap),
                b, null, null, null, BigDecimal.valueOf(bp));
    }

    /** Roster 1 beats roster 2 in weeks 1-4 and loses week 5; roster 3 vs roster 4 trade wins. */
    private static List<LeagueMatchupRepository.PairedGame> streakGames() {
        List<LeagueMatchupRepository.PairedGame> g = new ArrayList<>();
        for (int w = 1; w <= 4; w++) g.add(game(w, 1, 100, 2, 90));
        g.add(game(5, 1, 80, 2, 90));
        for (int w = 1; w <= 5; w++) g.add(w % 2 == 1 ? game(w, 3, 100, 4, 90) : game(w, 3, 90, 4, 100));
        return g;
    }

    @Test
    void heaterNamesTheLongestWinRunAndItsHolderIsStandingsRankOne() {
        Superlative s = NewSeasonAwards.streak(Kind.HEATER, Streaks.Type.WIN, streakGames(),
                List.of(1, 2, 3, 4, 5), true, true, 5, null, teams(1, 2, 3, 4, 5));
        assertEquals(4.0, s.value());
        assertEquals(List.of(1), holderIds(s));
        assertEquals(rank1(s), holderIds(s));
        StreakDetail d = (StreakDetail) s.detail().getFirst();
        assertEquals("WIN", d.runType());
        assertEquals(1, d.fromWeek());
        assertEquals(4, d.throughWeek());
        assertFalse(d.active(), "the run ended in week 5");
        // Roster 5 is in no game at all: unranked, not a zero.
        Standing five = s.standings().stream().filter(x -> x.team().rosterId() == 5).findFirst().orElseThrow();
        assertFalse(five.hasValue());
        assertEquals("no matchups played yet", five.missingReason());
        // Ordering: the 4-run outranks every 1-run (rosters 2, 3 and 4 tie).
        assertEquals(List.of(1, 2, 3, 4), s.standings().stream().filter(Standing::hasValue)
                .map(x -> x.team().rosterId()).toList());
    }

    @Test
    void iceColdNamesTheLongestLossRunAndSaysStillGoingOnlyWhenFinal() {
        List<LeagueMatchupRepository.PairedGame> g = new ArrayList<>();
        for (int w = 1; w <= 3; w++) g.add(game(w, 1, 80, 2, 90));
        Superlative open = NewSeasonAwards.streak(Kind.ICE_COLD, Streaks.Type.LOSS, g, List.of(1, 2, 3),
                true, false, 3, null, teams(1, 2));
        assertEquals(List.of(1), holderIds(open));
        assertEquals(rank1(open), holderIds(open));
        assertTrue(open.standings().getFirst().note().endsWith("through week 3, in progress"),
                open.standings().getFirst().note());
        Superlative fin = NewSeasonAwards.streak(Kind.ICE_COLD, Streaks.Type.LOSS, g, List.of(1, 2, 3),
                true, true, 3, null, teams(1, 2));
        assertTrue(fin.standings().getFirst().note().endsWith("still going"));
        Superlative over = NewSeasonAwards.streak(Kind.ICE_COLD, Streaks.Type.LOSS, g, List.of(1, 2, 3),
                false, true, 3, null, teams(1, 2));
        assertFalse(((StreakDetail) over.detail().getFirst()).active());
    }

    @Test
    void noGamesGivesAnEmptyReasonAndEveryoneUnranked() {
        Superlative s = NewSeasonAwards.streak(Kind.HEATER, Streaks.Type.WIN, List.of(), List.of(1), true, true, 1,
                null, teams(1, 2));
        assertEquals("no final scores yet", s.emptyReason());
        assertTrue(s.holders().isEmpty());
        assertEquals(2, s.standings().size());
        assertTrue(s.standings().stream().noneMatch(Standing::hasValue));
    }

    // ------------------------------------------------------------------ spread

    private static RosterWeekPointsRepository.WeekBreakdown wb(int week, int roster, double pts) {
        return new RosterWeekPointsRepository.WeekBreakdown(week, roster, pts, "{}", null);
    }

    /** Roster 1 is steady (100 each week); roster 2 swings 60/140; roster 3 is steady at 100 too, but only 3 weeks. */
    private static List<RosterWeekPointsRepository.WeekBreakdown> spreadRows() {
        List<RosterWeekPointsRepository.WeekBreakdown> rows = new ArrayList<>();
        for (int w = 1; w <= 5; w++) {
            rows.add(wb(w, 1, 100));
            rows.add(wb(w, 2, w % 2 == 0 ? 60 : 140));
            if (w <= 3) rows.add(wb(w, 3, 100));
        }
        return rows;
    }

    private static final Set<Integer> WEEKS_1_TO_5 = Set.of(1, 2, 3, 4, 5);

    @Test
    void mrConsistentIsTheLowestSpreadAndBoomOrBustTheHighest() {
        NewSeasonAwards.Teams t = teams(1, 2, 3);
        Superlative steady = NewSeasonAwards.spread(Kind.MR_CONSISTENT, true, spreadRows(), WEEKS_1_TO_5, t);
        Superlative boom = NewSeasonAwards.spread(Kind.BOOM_OR_BUST, false, spreadRows(), WEEKS_1_TO_5, t);
        assertEquals(List.of(1), holderIds(steady));
        assertEquals(rank1(steady), holderIds(steady));
        assertEquals(List.of(2), holderIds(boom));
        assertEquals(rank1(boom), holderIds(boom));
        assertTrue(steady.value() < boom.value(), "the steadiest team's swing is below the boomiest's");
        assertEquals("SPREAD_PCT", steady.unit());
        // Roster 3 played only 3 weeks: unranked under the floor, never ranked first for being steady.
        Standing three = steady.standings().stream().filter(x -> x.team().rosterId() == 3).findFirst().orElseThrow();
        assertFalse(three.hasValue());
        assertEquals("only 3 final weeks (needs 4)", three.missingReason());
        assertTrue(steady.standings().getFirst().note().startsWith("±"));
        assertTrue(steady.standings().getFirst().note().endsWith("% week to week, vs. the league average"),
                steady.standings().getFirst().note());
        assertNull(steady.coverage(), "every stored week is final, so nothing is left out");
    }

    @Test
    void underTheWeekFloorNobodyIsNamedAndTheReasonCountsWeeks() {
        List<RosterWeekPointsRepository.WeekBreakdown> rows = List.of(wb(1, 1, 100), wb(2, 1, 90), wb(1, 2, 80));
        Superlative s = NewSeasonAwards.spread(Kind.MR_CONSISTENT, true, rows, Set.of(1, 2), teams(1, 2));
        assertTrue(s.holders().isEmpty());
        assertEquals("needs 4 final weeks (a hand-set floor); 2 so far", s.emptyReason());
    }

    /**
     * CR-02: a partial in-progress week must not move either spread card. Rosters 1, 3 and 4 score 100 every week
     * and roster 2 swings 60/140, over five final weeks. Week 6 is stored mid-week: roster 1 has no starter who
     * has played yet (0) and everyone else is at 100. Counted, that one week makes roster 1 the wildest team and
     * takes it off Mr. Consistent. Left out (as it must be), roster 1 stays steady and roster 2 stays the wildest.
     */
    @Test
    void aStoredButNotFinalWeekDoesNotMoveEitherSpreadCardAndIsNamed() {
        List<RosterWeekPointsRepository.WeekBreakdown> rows = new ArrayList<>();
        for (int w = 1; w <= 5; w++) {
            rows.add(wb(w, 1, 100));
            rows.add(wb(w, 2, w % 2 == 0 ? 60 : 140));
            rows.add(wb(w, 3, 100));
            rows.add(wb(w, 4, 100));
        }
        rows.add(wb(6, 1, 0));
        rows.add(wb(6, 2, 100));
        rows.add(wb(6, 3, 100));
        rows.add(wb(6, 4, 100));
        NewSeasonAwards.Teams t = teams(1, 2, 3, 4);

        Superlative steady = NewSeasonAwards.spread(Kind.MR_CONSISTENT, true, rows, WEEKS_1_TO_5, t);
        assertEquals(List.of(1, 3, 4), holderIds(steady), "three identical steady teams tie");
        assertEquals(rank1(steady), holderIds(steady));
        Superlative boom = NewSeasonAwards.spread(Kind.BOOM_OR_BUST, false, rows, WEEKS_1_TO_5, t);
        assertEquals(List.of(2), holderIds(boom));
        assertEquals(rank1(boom), holderIds(boom));

        // Counting the partial week (what the unfixed code did) really does move both cards, so the test bites.
        Superlative steadyCounted = NewSeasonAwards.spread(Kind.MR_CONSISTENT, true, rows, Set.of(1, 2, 3, 4, 5, 6), t);
        assertEquals(List.of(3, 4), holderIds(steadyCounted), "roster 1 falls off for a week it had not played");
        Superlative boomCounted = NewSeasonAwards.spread(Kind.BOOM_OR_BUST, false, rows, Set.of(1, 2, 3, 4, 5, 6), t);
        assertEquals(List.of(1), holderIds(boomCounted));

        // The figures equal what the final weeks alone give: a partial week stored or not changes nothing.
        List<RosterWeekPointsRepository.WeekBreakdown> finalOnly = rows.stream().filter(r -> r.week() <= 5).toList();
        assertEquals(NewSeasonAwards.spread(Kind.MR_CONSISTENT, true, finalOnly, WEEKS_1_TO_5, t).value(),
                steady.value());
        assertNull(NewSeasonAwards.spread(Kind.MR_CONSISTENT, true, finalOnly, WEEKS_1_TO_5, t).coverage());

        assertNotNull(steady.coverage());
        assertEquals(5, steady.coverage().weeksCovered());
        assertEquals(1, steady.coverage().weeksExcluded());
        assertEquals(List.of("week 6 isn't final yet, so it isn't counted"), steady.coverage().reasons());
        assertEquals(steady.coverage(), boom.coverage());
    }

    // ------------------------------------------------------------------ empty seat

    private static Player player(String sleeperId, String name) {
        return new Player(Math.abs(sleeperId.hashCode()), Sport.NFL, sleeperId, name, List.of(Position.WR), "AAA", "Active", null, 25, 3);
    }

    @Test
    void emptySeatNamesNobodyBelowTheFloorButStillRanksEveryone() {
        List<DeadSlots.Lineup> lineups = List.of(
                new DeadSlots.Lineup(1, 1, List.of("0", "P1")), new DeadSlots.Lineup(1, 2, List.of("P2", "P3")));
        DeadSlots.Result res = DeadSlots.judge(lineups, Map.of("P1", Set.of(1), "P2", Set.of(1), "P3", Set.of(1)),
                Map.of(), Set.of("P1", "P2", "P3"), Set.of(1));
        Superlative s = NewSeasonAwards.emptySeat(res, lineups, 1, List.of(), false, Map.of(), teams(1, 2));
        assertTrue(s.holders().isEmpty());
        assertNull(s.value());
        assertEquals("no team has 2 dead slots yet (a hand-set floor)", s.emptyReason());
        assertEquals(1, rank1(s).getFirst());
        assertEquals(1.0, s.standings().getFirst().value());
    }

    @Test
    void emptySeatHoldersAreRankOneAndContributionsSumToTheTeamFigure() {
        // Roster 1: weeks 1-2, slot 0 empty each week + P9 didn't play in week 2 = 3 dead slots. Roster 2: 1.
        List<DeadSlots.Lineup> lineups = List.of(
                new DeadSlots.Lineup(1, 1, List.of("0", "P1")), new DeadSlots.Lineup(2, 1, List.of("0", "P9")),
                new DeadSlots.Lineup(1, 2, List.of("P2", "P3")), new DeadSlots.Lineup(2, 2, List.of("P2", "P3")));
        Map<String, Set<Integer>> played = Map.of("P1", Set.of(1, 2), "P2", Set.of(1, 2), "P3", Set.of(1));
        Map<String, Map<Integer, String>> basis = Map.of("P9", Map.of(2, "ENTRY_WITHOUT_PLAY"),
                "P3", Map.of(2, "TEAM_PLAYED_NO_ENTRY"));
        DeadSlots.Result res = DeadSlots.judge(lineups, played, basis, Set.of("P1", "P2", "P3", "P9"), Set.of(1, 2));
        Map<String, Player> players = Map.of("P9", player("P9", "Nine"), "P3", player("P3", "Three"));
        Superlative s = NewSeasonAwards.emptySeat(res, lineups, 2, List.of(), true, players, teams(1, 2));
        assertEquals(List.of(1), holderIds(s));
        assertEquals(rank1(s), holderIds(s));
        assertEquals(3.0, s.value());
        assertTrue(s.early());
        DeadSlotTotalDetail d = (DeadSlotTotalDetail) s.detail().getFirst();
        assertEquals(Map.of("EMPTY", 2, "DID_NOT_PLAY", 1, "NO_GAME", 0), d.byReason());
        // SC-002 for this card: each team's contribution rows add up to its standings value.
        for (Standing st : s.standings()) {
            double sum = s.playerContributions().stream().filter(c -> c.team().rosterId() == st.team().rosterId())
                    .mapToDouble(PlayerContribution::value).sum();
            assertEquals(st.value(), sum, 1e-9, "team " + st.team().rosterId());
        }
        PlayerContribution empty = s.playerContributions().stream()
                .filter(c -> c.playerId() == null).findFirst().orElseThrow();
        assertEquals("Empty slot", empty.playerName());
        assertEquals(2.0, empty.value());
        assertEquals(1, empty.rank(), "two empty slots outrank one didn't-play");
    }

    @Test
    void aTeamWithNoStoredLineupIsUnrankedAndTheCoverageCountsNoLineupWeeksSeparately() {
        List<DeadSlots.Lineup> lineups = List.of(
                new DeadSlots.Lineup(1, 1, List.of("0", "0")), new DeadSlots.Lineup(1, 2, null));
        DeadSlots.Result res = DeadSlots.judge(lineups, Map.of(), Map.of(), Set.of(), Set.of(1));
        Superlative s = NewSeasonAwards.emptySeat(res, lineups, 1, List.of(), false, Map.of(), teams(1, 2));
        Standing two = s.standings().stream().filter(x -> x.team().rosterId() == 2).findFirst().orElseThrow();
        assertEquals("no lineup stored", two.missingReason());
        assertEquals(List.of(1), holderIds(s));
        // CR-06: roster 1 did store week 1's lineup, so the week is not an excluded week; the gap is a note.
        assertEquals(0, s.coverage().weeksExcluded());
        assertEquals(1, s.coverage().weeksCovered());
        assertEquals("1 week where a team's lineup wasn't stored", s.coverage().reasons().getFirst());
    }

    @Test
    void aWeekNoTeamStoredALineupForIsExcludedAndStoredNotFinalWeeksAreNamed() {
        List<DeadSlots.Lineup> lineups = List.of(
                new DeadSlots.Lineup(1, 1, List.of("0", "0")), new DeadSlots.Lineup(1, 2, List.of("0")),
                new DeadSlots.Lineup(2, 1, null), new DeadSlots.Lineup(2, 2, null));
        DeadSlots.Result res = DeadSlots.judge(lineups, Map.of(), Map.of(), Set.of(), Set.of(1, 2));
        Superlative s = NewSeasonAwards.emptySeat(res, lineups, 2, List.of(3), false, Map.of(), teams(1, 2));
        assertEquals(1, s.coverage().weeksCovered(), "two judged weeks, one of which nobody stored");
        assertEquals(2, s.coverage().weeksExcluded(), "week 2 (no lineups) and week 3 (not final)");
        assertEquals("week 3 isn't final yet, so it isn't counted", s.coverage().reasons().getFirst());
    }

    /**
     * CR-01: EMPTY_SEAT judges only weeks that are final for the league AND final in the per-game stats. A week
     * that is stored but not final (or whose game rows are not final) is left out and named, never judged.
     */
    @Test
    void emptySeatJudgesOnlyWeeksFinalForTheLeagueAndInThePerGameStats() {
        SeasonSuperlativesService.EmptySeatWeeks w = SeasonSuperlativesService.emptySeatWeeks(
                Set.of(1, 2, 3, 4), Set.of(1, 2, 3), Set.of(1, 2, 4));
        assertEquals(Set.of(1, 2), w.judged());
        assertEquals(List.of(3, 4), w.excluded(), "3: games not final; 4: week not final for the league");
        assertEquals("weeks 3, 4 aren't final yet, so they aren't counted",
                NewSeasonAwards.excludedWeeksNote(w.excluded()));
        assertEquals(Set.of(), SeasonSuperlativesService.emptySeatWeeks(Set.of(5), Set.of(), Set.of()).judged());
    }

    /**
     * CR-01 end to end at unit level: a starter whose game is still to come reads as a dead slot if the in-progress
     * week is judged, and does not once only the final weeks are passed in.
     */
    @Test
    void anInProgressWeekAddsNoDeadSlotsOnceItIsLeftOut() {
        SeasonSuperlativesService.EmptySeatWeeks w = SeasonSuperlativesService.emptySeatWeeks(
                Set.of(13, 14), Set.of(13), Set.of(13));
        List<DeadSlots.Lineup> stored = List.of(
                new DeadSlots.Lineup(13, 1, List.of("P1", "0")), new DeadSlots.Lineup(14, 1, List.of("P1", "P2")),
                new DeadSlots.Lineup(13, 2, List.of("P2", "P3")), new DeadSlots.Lineup(14, 2, List.of("P2", "P3")));
        Map<String, Set<Integer>> played = Map.of("P1", Set.of(13), "P2", Set.of(13), "P3", Set.of(13));
        Set<String> walked = Set.of("P1", "P2", "P3");
        // Judging the in-progress week 14 (no game rows yet) makes four phantom NO_GAME slots.
        DeadSlots.Result unfixed = DeadSlots.judge(stored, played, Map.of(), walked, Set.of(13, 14));
        assertEquals(5, unfixed.counted().size());
        List<DeadSlots.Lineup> kept = stored.stream().filter(l -> w.judged().contains(l.week())).toList();
        DeadSlots.Result res = DeadSlots.judge(kept, played, Map.of(), walked, Set.of(13));
        assertEquals(1, res.counted().size(), "only the genuinely empty slot");
        assertEquals(DeadSlots.Reason.EMPTY, res.counted().getFirst().reason());
        Superlative s = NewSeasonAwards.emptySeat(res, kept, 1, w.excluded(), false, Map.of(), teams(1, 2));
        assertEquals(List.of("week 14 isn't final yet, so it isn't counted"), s.coverage().reasons());
    }

    // ------------------------------------------------------------------ fleeced

    private static final Instant AT = Instant.parse("2025-10-01T00:00:00Z");

    private static PlayerAsset pa(String key, double started) {
        return new PlayerAsset(key, Status.COUNTED, 2, 4, started, 0.0, List.of(2, 3, 4), List.of(), 2, 4);
    }

    private static Evaluated trade(String tx, int leg, boolean loaded, State st, Side... sides) {
        return new Evaluated(tx, leg, AT, loaded, new Verdict(st, null, null, 3, true), List.of(sides),
                Set.of());
    }

    @Test
    void fleecedCrownsTheTeamThatGaveAwayTheBiggerScorerAndHoldersAreRankOne() {
        // Roster 1 receives A (60 started), roster 2 receives B (15): roster 2 is behind by 45.
        Evaluated e = trade("t1", 2, true, State.WINNER,
                new Side(1, List.of(pa("A", 60.0)), 60, 0, 3), new Side(2, List.of(pa("B", 15.0)), 15, 0, 3));
        TradeVerdictService.Evaluation ev = new TradeVerdictService.Evaluation(List.of(e), true);
        TradeBalance.Result res = TradeBalance.compute(ev.trades(), 17);
        Map<String, Player> players = Map.of("A", player("A", "Alpha"), "B", player("B", "Bravo"));
        Superlative s = NewSeasonAwards.fleeced(ev, res, players, Map.of(), false, 4, Set.of(), teams(1, 2, 3), 1);

        assertEquals(List.of(2), holderIds(s));
        assertEquals(rank1(s), holderIds(s));
        assertEquals(-45.0, s.value(), 1e-9, "the more negative balance ranks first");
        assertEquals(2, s.standings().getFirst().team().rosterId());
        assertEquals(1, s.standings().get(1).team().rosterId());
        Standing three = s.standings().get(2);
        assertEquals(3, three.team().rosterId());
        assertEquals("no trades", three.missingReason());
        // Each team's rows add up to its figure, with signs and the counterparty named.
        for (Standing st : s.standings().stream().filter(Standing::hasValue).toList()) {
            double sum = s.playerContributions().stream().filter(c -> c.team().rosterId() == st.team().rosterId())
                    .mapToDouble(PlayerContribution::value).sum();
            assertEquals(st.value(), sum, 1e-9);
        }
        PlayerContribution gave = s.playerContributions().stream()
                .filter(c -> c.team().rosterId() == 2 && c.playerName().equals("Alpha")).findFirst().orElseThrow();
        assertEquals(-60.0, gave.value());
        assertEquals("traded to Team 1, week 2", gave.note());
        assertEquals("1 trade", s.standings().getFirst().note());
    }

    @Test
    void fleecedHasNoHolderWhenNobodyIsBehindAndSaysNoTradesWhenThereAreNone() {
        Evaluated even = trade("t1", 2, true, State.EVEN,
                new Side(1, List.of(pa("A", 10.0)), 10, 0, 3), new Side(2, List.of(pa("B", 10.0)), 10, 0, 3));
        TradeVerdictService.Evaluation ev = new TradeVerdictService.Evaluation(List.of(even), true);
        Superlative s = NewSeasonAwards.fleeced(ev, TradeBalance.compute(ev.trades(), 17), Map.of(), Map.of(),
                false, 4, Set.of(), teams(1, 2), 1);
        assertEquals("no team is behind on its trades", s.emptyReason());
        assertTrue(s.holders().isEmpty());

        TradeVerdictService.Evaluation none = new TradeVerdictService.Evaluation(List.of(), true);
        Superlative n = NewSeasonAwards.fleeced(none, TradeBalance.compute(none.trades(), 17), Map.of(), Map.of(),
                false, 4, Set.of(), teams(1, 2), 1);
        assertEquals("no trades this season", n.emptyReason());
    }

    @Test
    void fleecedShowsNotCountedTradesOnTheNoteAndCountsUnloadedDetailsInCoverage() {
        Evaluated ok = trade("t1", 2, true, State.WINNER,
                new Side(1, List.of(pa("A", 60.0)), 60, 0, 3), new Side(2, List.of(pa("B", 15.0)), 15, 0, 3));
        Evaluated late = trade("t2", 20, true, State.WINNER,
                new Side(1, List.of(pa("C", 5.0)), 5, 0, 1), new Side(2, List.of(pa("D", 1.0)), 1, 0, 1));
        Evaluated unloaded = trade("t3", 3, false, State.WINNER,
                new Side(1, List.of(pa("E", 5.0)), 5, 0, 1), new Side(2, List.of(pa("F", 1.0)), 1, 0, 1));
        TradeVerdictService.Evaluation ev = new TradeVerdictService.Evaluation(List.of(ok, late, unloaded), false);
        Superlative s = NewSeasonAwards.fleeced(ev, TradeBalance.compute(ev.trades(), 17), Map.of(), Map.of(),
                false, 4, Set.of(), teams(1, 2), 1);
        assertEquals("1 trade · 2 not counted", s.standings().getFirst().note());
        TradeBalanceDetail d = (TradeBalanceDetail) s.detail().getFirst();
        assertEquals(2, d.notCounted().size());
        assertEquals("after the regular season ended", d.notCounted().stream()
                .filter(n -> n.txId().equals("t2")).findFirst().orElseThrow().why());
        assertNotNull(s.coverage());
        assertTrue(s.coverage().reasons().getFirst().startsWith("1 trade's details haven't loaded"));
        // An unmatched player is named from the external lookup, never invented.
        assertTrue(s.playerContributions().stream().allMatch(c -> c.playerName().equals("Unknown player")));
    }

    /** F21 / CR-04: a counted trade that covers a corrected week says its per-player points are the feed's. */
    @Test
    void fleecedNamesCorrectedWeeksOnlyWhenACountedTradeCoversThem() {
        Evaluated e = trade("t1", 2, true, State.WINNER,
                new Side(1, List.of(pa("A", 60.0)), 60, 0, 3), new Side(2, List.of(pa("B", 15.0)), 15, 0, 3));
        TradeVerdictService.Evaluation ev = new TradeVerdictService.Evaluation(List.of(e), true);
        TradeBalance.Result res = TradeBalance.compute(ev.trades(), 17);
        assertEquals(Set.of(2, 3, 4), res.countedWeeks());

        Superlative plain = NewSeasonAwards.fleeced(ev, res, Map.of(), Map.of(), false, 4, Set.of(), teams(1, 2), 1);
        assertNull(plain.coverage(), "no corrected week, no note");

        // The service intersects the counted weeks with the weeks whose source is not FEED.
        Superlative corrected = NewSeasonAwards.fleeced(ev, res, Map.of(), Map.of(), false, 4, Set.of(2, 3),
                teams(1, 2), 1);
        assertEquals(1, corrected.coverage().reasons().size());
        assertTrue(corrected.coverage().reasons().getFirst().startsWith("per-player points for wks 2–3 come from the feed"),
                corrected.coverage().reasons().getFirst());
        // The figure itself is untouched: the note is provenance, not an adjustment.
        assertEquals(plain.value(), corrected.value());
    }

    /** The hand-set floor: a team with one counted trade is listed with its figure but not ranked or named. */
    @Test
    void fleecedNeedsTwoCountedTradesBeforeRankingATeam() {
        assertEquals(2, NewSeasonAwards.MIN_TRADES);
        // Roster 2 loses 45 on its only trade; roster 3 loses 10 + 5 over two trades with roster 1.
        Evaluated big = trade("t1", 2, true, State.WINNER,
                new Side(1, List.of(pa("A", 60.0)), 60, 0, 3), new Side(2, List.of(pa("B", 15.0)), 15, 0, 3));
        Evaluated small1 = trade("t2", 3, true, State.WINNER,
                new Side(1, List.of(pa("C", 20.0)), 20, 0, 3), new Side(3, List.of(pa("D", 10.0)), 10, 0, 3));
        Evaluated small2 = trade("t3", 4, true, State.WINNER,
                new Side(1, List.of(pa("E", 8.0)), 8, 0, 3), new Side(3, List.of(pa("F", 3.0)), 3, 0, 3));
        TradeVerdictService.Evaluation ev = new TradeVerdictService.Evaluation(List.of(big, small1, small2), true);
        Superlative s = NewSeasonAwards.fleeced(ev, TradeBalance.compute(ev.trades(), 17), Map.of(), Map.of(),
                false, 4, Set.of(), teams(1, 2, 3));

        assertEquals(List.of(3), holderIds(s), "the bigger one-trade loss is under the floor, so it isn't named");
        assertEquals(rank1(s), holderIds(s));
        assertEquals(-15.0, s.value(), 1e-9);
        Standing two = s.standings().stream().filter(x -> x.team().rosterId() == 2).findFirst().orElseThrow();
        assertFalse(two.hasValue());
        assertEquals("needs 2 counted trades (a hand-set floor)", two.missingReason());
        assertEquals("\u221245.00 net points on 1 trade", two.note());

        // Nobody at the floor: no holder, and the empty reason names the floor.
        TradeVerdictService.Evaluation one = new TradeVerdictService.Evaluation(List.of(big), true);
        Superlative e = NewSeasonAwards.fleeced(one, TradeBalance.compute(one.trades(), 17), Map.of(), Map.of(),
                false, 4, Set.of(), teams(1, 2));
        assertTrue(e.holders().isEmpty());
        assertEquals("no team has 2 counted trades yet (a hand-set floor)", e.emptyReason());

        // The only team at the floor is ahead while a one-trade team is behind: say the floor, not "nobody is behind".
        Evaluated gain1 = trade("t4", 5, true, State.WINNER,
                new Side(1, List.of(pa("H", 5.0)), 5, 0, 3), new Side(3, List.of(pa("G", 30.0)), 30, 0, 3));
        TradeVerdictService.Evaluation mixed = new TradeVerdictService.Evaluation(List.of(big, small1, gain1), true);
        Superlative m = NewSeasonAwards.fleeced(mixed, TradeBalance.compute(mixed.trades(), 17), Map.of(), Map.of(),
                false, 4, Set.of(), teams(1, 2, 3));
        // Roster 3: -10 then +25 = +15 over 2 trades; roster 1: +45 +10 -25 = +30; roster 2: -45 on 1 trade.
        assertTrue(m.holders().isEmpty());
        assertEquals("no team with 2 counted trades is behind (a hand-set floor)", m.emptyReason());
    }

    // ------------------------------------------------------------------ overrides and in-progress (CR-03, CR-05)

    /**
     * CR-03: a streak's win/loss comes from the override-resolved scores. The feed says roster 1 beat roster 2 in
     * week 2 (100 to 90); the override says 2 won (95 to 99). On the feed roster 1 has a 4-run; resolved it is 2,
     * and roster 2's run includes the corrected week.
     */
    @Test
    void anOverrideThatFlipsAResultChangesTheStreaks() {
        List<LeagueMatchupRepository.PairedGame> feed = new ArrayList<>();
        for (int w = 1; w <= 4; w++) feed.add(game(w, 1, 100, 2, 90));
        WeekScoreResolver.Resolution overridden = WeekScoreResolver.Resolution.of(Map.of(7L, Map.of(2,
                new WeekScoreResolver.Resolved(WeekScoreResolver.Source.COMMISSIONER,
                        Map.of(1, new BigDecimal("95.00"), 2, new BigDecimal("99.00"))))));
        List<LeagueMatchupRepository.PairedGame> resolved = feed.stream()
                .map(g -> SeasonSuperlativesService.resolvedGame(g, 7L, overridden)).toList();
        assertEquals(new BigDecimal("99.00"), resolved.get(1).bPoints());
        assertEquals(0, BigDecimal.valueOf(100).compareTo(resolved.get(0).aPoints()),
                "weeks that are not overridden keep the feed score");

        NewSeasonAwards.Teams t = teams(1, 2);
        List<Integer> weeks = List.of(1, 2, 3, 4);
        Superlative feedHeater = NewSeasonAwards.streak(Kind.HEATER, Streaks.Type.WIN, feed, weeks, false, true, 4, null, t);
        assertEquals(4.0, feedHeater.value());
        assertEquals(List.of(1), holderIds(feedHeater));

        Superlative heater = NewSeasonAwards.streak(Kind.HEATER, Streaks.Type.WIN, resolved, weeks, false, true, 4, null, t);
        assertEquals(2.0, heater.value(), "roster 1's run now breaks at the corrected week 2");
        assertEquals(List.of(1), holderIds(heater));
        StreakDetail d = (StreakDetail) heater.detail().getFirst();
        assertEquals(3, d.fromWeek());
        assertEquals(4, d.throughWeek());
        Superlative cold = NewSeasonAwards.streak(Kind.ICE_COLD, Streaks.Type.LOSS, resolved, weeks, false, true, 4, null, t);
        assertEquals(2.0, cold.value());
        assertEquals(rank1(cold), holderIds(cold));
        // Roster 2 now has a win in week 2, so it is not the one with the 3-loss streak the feed gave it.
        Superlative feedCold = NewSeasonAwards.streak(Kind.ICE_COLD, Streaks.Type.LOSS, feed, weeks, false, true, 4, null, t);
        assertEquals(4.0, feedCold.value());
    }

    /** CR-05: a run that reaches the last regular-season week is provisional while that week is not final. */
    @Test
    void aRunReachingTheLastRegularSeasonWeekIsOpenUntilThatWeekIsFinal() {
        assertTrue(SeasonSuperlativesService.seasonOpen(14, 13, false, true), "weeks still to play");
        assertFalse(SeasonSuperlativesService.seasonOpen(14, 14, false, true), "last week final: the season is over");
        assertTrue(SeasonSuperlativesService.seasonOpen(14, 14, false, false), "last week still in progress");
        assertTrue(SeasonSuperlativesService.seasonOpen(null, 8, false, true), "no end known, league not complete");
        assertFalse(SeasonSuperlativesService.seasonOpen(null, 8, true, true));

        List<LeagueMatchupRepository.PairedGame> g = new ArrayList<>();
        for (int w = 10; w <= 14; w++) g.add(game(w, 1, 100, 2, 90));
        boolean open = SeasonSuperlativesService.seasonOpen(14, 14, false, false);
        Superlative s = NewSeasonAwards.streak(Kind.HEATER, Streaks.Type.WIN, g, List.of(10, 11, 12, 13, 14), open,
                false, 14, null, teams(1, 2));
        assertTrue(((StreakDetail) s.detail().getFirst()).active());
        assertTrue(s.standings().getFirst().note().endsWith("through week 14, in progress"),
                s.standings().getFirst().note());
    }

    // ------------------------------------------------------------------ Embiid hoist pin (T015)

    private static PlayerGameRepository.Row gameRow(int week, String pid, int recYd) {
        return new PlayerGameRepository.Row(Sport.NFL, 2025, week, pid, "g" + week + pid, LocalDate.of(2025, 9, 1),
                null, null, "{\"rec_yd\":" + recYd + "}");
    }

    private static PlayerAbsenceRepository.Row absenceRow(int week, String pid) {
        return new PlayerAbsenceRepository.Row(Sport.NFL, 2025, week, pid, "a" + week + pid,
                LocalDate.of(2025, 9, 1), null, "ENTRY_WITHOUT_PLAY");
    }

    @Test
    void embiidIsUnchangedWhenTheLoadedRowsAlsoCoverStartersAndStrangers() {
        List<RosterWeekPointsRepository.WeekBreakdown> bd = new ArrayList<>();
        for (int w = 1; w <= 3; w++) {
            bd.add(new RosterWeekPointsRepository.WeekBreakdown(w, 1, 10, "{\"P1\":10.0}", "[\"P1\"]"));
        }
        List<SeasonSuperlativesService.ParsedWeek> parsed = SeasonSuperlativesService.parseWeeks(bd);
        List<PlayerGameRepository.Row> own = List.of(gameRow(1, "P1", 100), gameRow(2, "P1", 100));
        List<PlayerAbsenceRepository.Row> ownAbs = List.of(absenceRow(3, "P1"));
        // The hoisted load adds rows for a starter slot and a stranger that Embiid must not see.
        List<PlayerGameRepository.Row> union = new ArrayList<>(own);
        union.add(gameRow(1, "S9", 500));
        union.add(gameRow(2, "S9", 500));
        List<PlayerAbsenceRepository.Row> unionAbs = new ArrayList<>(ownAbs);
        unionAbs.add(absenceRow(3, "S9"));

        Map<String, Double> scoring = Map.of("rec_yd", 0.1);
        Map<String, Player> players = Map.of("P1", player("P1", "Pee"));
        Map<Integer, String> names = Map.of(1, "Team 1");
        Superlative before = SeasonSuperlativesService.absenceFromRows(scoring, new GameScoringService(),
                Set.of(1, 2, 3), parsed, players, false, Set.of(1), names, Map.of(), Map.of(), own, ownAbs);
        Superlative after = SeasonSuperlativesService.absenceFromRows(scoring, new GameScoringService(),
                Set.of(1, 2, 3), parsed, players, false, Set.of(1), names, Map.of(), Map.of(), union, unionAbs);
        assertEquals(before, after);
        assertEquals(10.0, before.value(), "one missed week at 10 points per game, so the fixture is not trivially empty");
        // And the gate: with only strangers' rows loaded, Embiid still sees nobody walked.
        Superlative gated = SeasonSuperlativesService.absenceFromRows(scoring, new GameScoringService(),
                Set.of(1, 2, 3), parsed, players, false, Set.of(1), names, Map.of(), Map.of(),
                List.of(gameRow(1, "S9", 500)), List.of());
        assertFalse(gated.available());
        assertEquals("Game-by-game records for this season haven't loaded yet.", gated.reason());
    }
}
