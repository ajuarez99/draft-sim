---
description: "Tasks for spec 080: four more season awards (six cards)"
---

# Tasks: Four more season awards

**Input**: `specs/080-more-season-awards/` — spec.md, plan.md (its "Amended after review" table **overrides** earlier
Design text), research.md, data-model.md, contracts/superlatives-api-080.md, quickstart.md, plan-review.md (F1–F21).

**Tests**: required. The plan calls for preference-ordering and sign tests (AGENTS bug class 1), and for an SC-005
no-change pin on the existing 14 kinds.

**Paths**: `B = backend/src/main/java/com/ballknowers/draftsim`, `BT = backend/src/test/java/com/ballknowers/draftsim`,
`W = web/src`.

**File ownership, for parallel builders:** each new `engine/*.java` helper and its test belong to one task.
`SeasonSuperlativesService.java` is touched by T003, T004, T009, T012, T016 and T020, which **run in that order,
one builder at a time**. `Superlatives.tsx` is touched by T010, T013, T018 and T022, also in order.

## Phase 1: Setup — measure first (gates the provisional rules)

- [x] T001 Measure on the real leagues and write `specs/080-more-season-awards/t001-measurements.md`. The 5433 DB is
  **shared with other sessions**: read-only SQL, plus idempotent `POST /api/ingest/all/{id}` and player-game backfill,
  nothing else. Ingest any of the four league-seasons not yet present ("(Foot) Ball Knowers" NFL 2025/2026,
  "Ball Knowers" NBA 2025/2026; ids in README's league table). Record research.md §T001 items 1–7 **and**
  plan-review.md "What T001 must measure" items 1–9:
  - empty `"0"` slots, and weeks with null `starters`;
  - Empty Seat outcomes for every F8 step, and any NBA slot reaching NO_GAME;
  - `NOT_COMPARABLE`, `assetsLoaded=false` and post-regular-season trades;
  - finality of the latest stored week (2026);
  - raw-score CV vs week-normalised CV, with the holders of each;
  - null `matchup_id`s and repeated pairings in 2026;
  - orphan rosters' values;
  - superlatives endpoint wall-clock (5 runs, before the change).

  Any rule the numbers show crowning noise is written up for Allan and **not tuned** (FR-013).
- [x] T002 Capture the SC-005 baseline: with the worktree at its pre-change commit, save
  `GET /api/leagues/{id}/superlatives` JSON for each of the four league-seasons to
  `specs/080-more-season-awards/baseline/<sport>-<season>.json`.

## Phase 2: Foundational (blocks every story)

- [ ] T003 In `B/engine/SeasonSuperlativesService.java`:
  - append `HEATER, ICE_COLD, MR_CONSISTENT, BOOM_OR_BUST, EMPTY_SEAT, FLEECED` to `Kind` after `TRENDING_TONY`;
  - add `EMPTY_SEAT, FLEECED` to `EARLY_ELIGIBLE`;
  - add records `StreakDetail(int rosterId, String runType, int length, int fromWeek, int throughWeek, boolean active, boolean throughWeekFinal)`,
    `SpreadDetail(int rosterId, int weeks, double mean, double sd, double cvPct, double rawCvPct)` (cvPct = week-normalised, amended after T001),
    `DeadSlotTotalDetail(int rosterId, int slots, int weeksWithDeadSlot, Map<String,Integer> byReason, int unjudged)`,
    `TradeBalanceDetail(int rosterId, double balance, int tradesCounted, List<NotCountedTrade> notCounted)` with
    `NotCountedTrade(String txId, int week, String why)` to the `DetailRow` `permits`;
  - new kinds fall back to `notBuiltYet` until their story lands.

  `byReason` is a mutable `LinkedHashMap` with keys `EMPTY`, `DID_NOT_PLAY`, `NO_GAME`, always present
  (constitution: no `Map.of` with nullable data).
- [ ] T004 Make `rankContributions` null-safe on `playerId` (`Comparator.nullsLast(Comparator.naturalOrder())`, F2) in
  `B/engine/SeasonSuperlativesService.java`. Add a case to `BT/engine/PlayerContributionsTest.java` (create it if
  absent): two null-id rows of equal value from different rosters don't throw, and existing non-null ordering is
  unchanged.
- [ ] T005 [P] Turn `SuperlativesController.detailRow` into an exhaustive pattern `switch` over the sealed `DetailRow`,
  with wire types `STREAK`, `SPREAD`, `DEAD_SLOTS`, `TRADE_BALANCE` (F13), in `B/api/SuperlativesController.java`.
  Use `LinkedHashMap` for the new rows, since nested lists and maps may hold nulls.
- [ ] T006 [P] Extract the W/L/T decision (`Double.compare` on the two points) into one package-visible helper. Make
  `ExpectedWinsService.headToHead`/`actualWins` call it with unchanged behaviour (F10), in
  `B/engine/MatchupResult.java` and `B/engine/ExpectedWinsService.java`. Test: `BT/engine/MatchupResultTest.java`.
- [ ] T007 [P] Web types: in `W/api.ts`
  - add the six kinds to `SuperlativeKind`;
  - add units `STREAK`, `SPREAD_PCT`, `SLOTS`;
  - add the four `SuperlativeDetail` variants, field for field with T003, plus `type`;
  - make `SuperlativePlayerContribution.playerId: string | null`.

  In `W/awardTitles.ts`, type `TITLES` as `Record<SuperlativeKind, …>` (F13) and add titles: "Heater", "Ice Cold",
  "Mr. Consistent", "Boom or Bust", "Empty Seat", "Fleeced". Each note says what counts (FR-011):
  - a tie ends a run;
  - the spread is relative to the team's own average, with "needs 4 scored weeks (hand-set)";
  - starters who played and scored 0 don't count;
  - FAAB and picks that haven't become a player count as zero, and only completed regular-season weeks count.

  Run `npx tsc -b` and fix every compile error it surfaces.

**Checkpoint**: the payload carries 20 kinds (the six new ones as "not built yet"), the web compiles, and the existing suites pass.

## Phase 3: US1 — Heater / Ice Cold (P1) 🎯 MVP

**Goal**: the longest win and losing runs, with weeks and an honest "still going".
**Independent test**: SC-004, one team per sport hand-checked against week-by-week results.

- [ ] T008 [P] [US1] Create the pure `B/engine/Streaks.java` per data-model.md:
  - a run ends on a tie and on any scored week in which **that roster** has no paired game (F19);
  - equal-length runs within a roster keep the latest;
  - `active = lastWeek == throughWeek && seasonOpen` (F9), where the caller passes `seasonOpen` already computed.

  Tests in `BT/engine/StreaksTest.java`:
  - a tie breaks a run;
  - a roster-only unpaired week breaks its run;
  - an early run in an open season is not active;
  - the latest equal run wins;
  - the max holders tie;
  - W/L comes from T006's helper.
- [ ] T009 [US1] Wire HEATER/ICE_COLD into `forLeague` in `B/engine/SeasonSuperlativesService.java`:
  - input: the existing `games` and per-roster paired weeks;
  - `seasonOpen = regularSeasonEnd != null ? throughWeek < regularSeasonEnd : !league.complete()`;
  - `throughWeekFinal` comes from `ScoredWeeks.of(league).finalWeeks()` (F11);
  - add `streakStandings` (every roster, unranked "no matchups") and attach `pairingCoverage`;
  - the empty reason is "no matchup results yet".

  Add an IT case in `BT/engine/SeasonSuperlativesServiceIT.java` or the existing superlatives IT: holders == standings rank 1.
- [ ] T010 [US1] Web: in `W/pages/Superlatives.tsx`, add `formatValue`/`standingFigure` for `STREAK` ("6 straight").
  The holder line reads "weeks 3–8", "· still going" only when active and final, or "through week N (in progress)"
  when the last week isn't final. Decide `READING_KINDS`/`SINGLE_EVENT_KINDS` membership. Add tests in
  `W/pages/Superlatives.test.tsx`.

## Phase 4: US2 — Mr. Consistent / Boom-or-Bust (P2)

**Goal**: the spread of weekly scores relative to each team's own average.
**Independent test**: a hand-computed CV for one league equals the standings.

- [ ] T011 [P] [US2] Create the pure `B/engine/ScoreSpread.java`:
  - `MIN_WEEKS = 4`, commented as hand-set and arbitrary;
  - population SD;
  - **amended after T001:** input is each week's score ÷ that week's league mean (week-normalised); `cv = sd/mean` of those ratios; raw CV is computed alongside as `rawCvPct`;
  - mean ≤ 0 is unranked, "average at or below zero";
  - fewer weeks than the floor is unranked, "only N weeks".

  Tests in `BT/engine/ScoreSpreadTest.java`: a team whose drop comes only in a week where every team dropped is steadier under the normalised CV than under raw CV; and an **ordering** test: a steady high scorer ranks steadier than an erratic
  low scorer under CV, and the same fixture under raw SD orders them the other way. Also test the floor and mean ≤ 0.
- [ ] T012 [US2] Wire MR_CONSISTENT/BOOM_OR_BUST into `forLeague` from `resolvedBreakdowns` in
  `B/engine/SeasonSuperlativesService.java`:
  - value = cvPct to 1 dp, unit `SPREAD_PCT`;
  - the standings note uses % (F16);
  - the empty reason is "needs 4 scored weeks (a hand-set floor); N so far";
  - `SpreadDetail` per holder.
- [ ] T013 [US2] Web: in `W/pages/Superlatives.tsx`, the figure for `SPREAD_PCT` uses (amended after T001): "compared with the league each week, scores typically swing ±12% (one standard deviation)". Add tests.

## Phase 5: US3 — Empty Seat (P2)

**Goal**: dead starter slots, judged only from what the ingest concluded.
**Independent test**: for one team-week, the counted slots match `starters` plus game/absence rows by hand.

- [ ] T014 [P] [US3] Create the pure `B/engine/DeadSlots.java`. `Lineup(int week, int rosterId, List<String> slots)` is
  parsed from raw `startersJson`, keeping `"0"`, blanks and order (F1). A null `startersJson` makes the week's slots
  unjudged. Judge each slot by the F8 steps, in order:
  1. EMPTY;
  2. played (any game row);
  3. DID_NOT_PLAY (`ENTRY_WITHOUT_PLAY`/`TEAM_PLAYED_NO_ENTRY`);
  4. unjudged `UNCLASSIFIED`;
  5. NO_GAME (walked **and** the week is in `sport_week_stats`);
  6. otherwise unjudged (`NOT_WALKED`/`WEEK_NOT_LOADED`).

  There is no `sport_schedule`, no `player.team` and no sport names. Tests in `BT/engine/DeadSlotsTest.java`:
  - every step;
  - a `"0"` in the middle of a list;
  - "played and scored 0" is not counted;
  - an NBA game row and an absence in the same week counts as played;
  - the invariant `counted + played + unjudged == slots.size()`.
- [ ] T015 [US3] Hoist the `games.forPlayers`/`absences.forPlayers` loads out of `absenceSuperlative` in
  `B/engine/SeasonSuperlativesService.java`. Load `allPlayerIds ∪ starterIds`, but pass Embiid its **own**
  `allPlayerIds` for `neverWalked` and the unavailable gate (F14). Pin it in `BT/engine/EmbiidHoistTest.java` (or the
  existing absence test): Embiid's `Superlative` is equal before and after on the same fixture.
- [ ] T016 [US3] Wire EMPTY_SEAT into `forLeague` in `B/engine/SeasonSuperlativesService.java`. Load
  `sport_week_stats` weeks via `SportWeekStatsRepository.forSeason` (a new constructor dependency).
  - **Unavailable:**
    - "Game-by-game records for this season haven't loaded yet." when Embiid's never-walked == all;
    - "Lineups aren't stored for this league." when no scored week has a starter list (F12).
  - **Card:** value = slots, unit `SLOTS`; nobody named below `DeadSlots.MIN_TO_NAME = 2` (hand-set, amended after T001): "no team has 2 dead slots yet (a hand-set floor)";
    `DeadSlotTotalDetail` per holder.
  - **Contributions:** one row per (team, player), note "weeks 4, 9 · didn't play"; one row per team for empty slots,
    with `playerId` null and `playerName` "Empty slot".
  - **Coverage:** count the unjudged slots.
- [ ] T017 [P] [US3] Web: in `W/components/SuperlativeStandings.tsx`, a null `playerId` renders as plain text (no
  `PlayerLink`) at **both** sites, `contributionRow` and the team drilldown (F13). Add tests in
  `W/components/SuperlativeStandings.test.tsx` covering both views.
- [ ] T018 [US3] Web: the figure for `SLOTS` in `W/pages/Superlatives.tsx` reads "11 dead slots", and the holder line
  reads "in 7 weeks". Add tests.

## Phase 6: US4 — Fleeced (P3)

**Goal**: the most negative trade balance over completed regular-season weeks.
**Independent test**: SC-003 exact against `/api/leagues/{payload.leagueSleeperId}/transactions` for seasons without
scored playoff weeks.

- [ ] T019 [US4] In `B/engine/TradeVerdictService.java`:
  - add a public non-wire `evaluate(...)` returning the raw `OwnershipTimeline.Evaluated` list plus `assetsLoaded`
    per trade;
  - refactor `forLeague` to call it, with identical output (the existing TradeVerdict tests must pass unchanged)
    (F5);
  - extract the `espn:` external-name lookup from `TransactionAnalysisService.java` into one package helper used by
    both (F12).
- [ ] T020 [US4] (after T019) Create the pure `B/engine/TradeBalance.java` over the raw evaluated list:
  - **Counted:** two-roster trades with state WINNER, EVEN, **or NOT_COMPARABLE when at least one side received a
    player-like asset** (F3: FAAB and unconverted picks count as 0). Per-player contributions: received
    `+startedPoints`, sent `−startedPoints for the receiver`, each from unrounded values rounded to 2 dp once (F5).
    The team value is the sum of the rounded contributions.
  - **Not counted**, with `why`: `assetsLoaded=false` → "trade details not loaded" (F7); accepted after, or window
    starting after, `regularSeasonEnd` → "after the regular season" (F6); 3+ sides → "three-team trade";
    NO_WEEK_YET → "not counted yet"; UNDONE/RESTORED/NONE_COUNTED → plain words; no player on either side →
    "no players moved".

  Tests in `BT/engine/TradeBalanceTest.java`:
  - **sign**: the team that gave away the bigger scorer is negative;
  - Σ contributions == value, exactly;
  - a FAAB-for-player trade charges the seller;
  - every not-counted reason;
  - the identity `round1(own raw − other raw)` == the verdict margin for WINNER/EVEN.
- [ ] T021 [US4] Wire FLEECED into `forLeague` in `B/engine/SeasonSuperlativesService.java`:
  - inject `TradeVerdictService` and call `evaluate` with `txRows`, `leagueBreakdowns` (regular-season window),
    players, the name and manager maps, `Map.of()` ranks, and the real external names;
  - **unavailable:** "Transactions for this league haven't loaded yet." when there are no tx rows, and when no
    breakdown has per-player points (F12);
  - holders: the min balance; nobody if min ≥ 0 ("no team is behind on its trades");
  - unranked: "no trades" / "no counted trades";
  - the standings note reads "3 trades · 1 not counted";
  - `TradeBalanceDetail` carries `notCounted` (F4);
  - the coverage line counts trades with assets not loaded, and the NBA 2026 weeks 1–2 feed-value note when a counted
    window includes them (F21).
- [ ] T022 [US4] Web: in `W/pages/Superlatives.tsx`, the FLEECED figure is signed with a real minus ("−84.20 points on
  trades"), and the contribution figure is signed (+/−). In `W/components/SuperlativeStandings.tsx`, hide the Players
  view for FLEECED (F17). List `TradeBalanceDetail.notCounted` under the team drilldown. Add tests.

## Phase 7: Polish & cross-cutting

- [ ] T023 [P] In `W/pages/LeagueHome.tsx`, add `unitLabel` for `STREAK`/`SPREAD_PCT`/`SLOTS`, plus FLEECED's sign
  (F13). In `W/components/AwardWinners.tsx`, add detail lines for the four new detail types. In
  `W/components/TrophyCase.tsx`, hide unavailable EMPTY_SEAT/FLEECED, the same rule as TRENDING_TONY (F18). Add tests
  in each component's test file.
- [ ] T024 [P] Extend `KINDS` in `W/pages/Superlatives.test.tsx` to 20 and assert the order of the six new kinds. Add
  `Streaks`, `ScoreSpread`, `DeadSlots` and `TradeBalance` to `BT/.../NoSportNameInSuperlativesTest.java`.
- [ ] T025 SC-005: diff each league-season's new payload against the T002 baseline with the six new kinds removed.
  It must be byte-identical. Record the result in `specs/080-more-season-awards/t001-measurements.md`. Re-time the
  endpoint (5 runs) against T001.
- [ ] T026 Copy pass by the copy-editor agent over the six titles, notes, empty reasons and figures. Apply its edits
  in `W/awardTitles.ts` and the backend reason strings.
- [ ] T027 Full suites: `cd backend && ./gradlew test` (check the **skip count**, memory
  project_backend_suite_skips_its_silently), then `cd web && npx tsc -b && npm run build && npx vitest run`.
- [ ] T028 Bug-hunting code review → `specs/080-more-season-awards/code-review.md`; fix what it finds.
- [ ] T029 Live verification per quickstart.md → `specs/080-more-season-awards/verification.md`. Start the real
  app (lesson 76) and use both sports in the browser, phone width included.

## Dependencies & execution order

- T001 → (T002) → Phase 2. T001's findings may amend T014, T016, T020 or T021 before they start.
- Phase 2: T003 → T004; T005, T006 and T007 in parallel after T003.
- Stories after Phase 2. Pure helpers **T008, T011, T014 and T020 in parallel** (separate new files).
  `TradeVerdictService` work (T019) runs in parallel with the helpers.
- `SeasonSuperlativesService.java` chain: T003 → T004 → T009 → T012 → T015 → T016 → T021 (one builder, in order).
- `Superlatives.tsx` chain: T010 → T013 → T018 → T022. `SuperlativeStandings.tsx`: T017 → T022.
- Polish: T023 and T024 in parallel, then T025 → T026 → T027 → T028 → T029.

## Parallel example

```text
Builder A: T008 Streaks + test      Builder B: T011 ScoreSpread + test
Builder C: T014 DeadSlots + test    Builder D: T019 then T020 TradeVerdictService.evaluate, TradeBalance + tests
then one builder: T009 → T012 → T015 → T016 → T021 (service wiring)
then one builder: T010 → T013 → T017 → T018 → T022 → T023 → T024 (web)
```

## Implementation strategy

The MVP is US1 (streaks): no new data dependency, and it rests on what T001 confirms about pairings. US2 follows
on the same rows. US3 and US4 carry the provisional rules, and their builders start only after T001 is written up.
Stop before commit: commit, push and merge need Allan's go-ahead.
