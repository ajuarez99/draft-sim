# Tasks: Trade lab (week-by-week trade check)

**Input**: `specs/081-trade-lab/` — spec.md, plan.md (its **"Amended after review" table overrides earlier plan
text**), research.md, data-model.md, contracts/trade-lab-api.md, quickstart.md, plan-review.md

**Tests**: requested by the plan (exact-output pure tests, a preference-ordering test, MVC IT, Vitest).

Paths: backend = `backend/src/main/java/com/ballknowers/draftsim/`, backend tests =
`backend/src/test/java/com/ballknowers/draftsim/`, web = `web/src/`. No migration (V53 stays highest).

## Phase 1: Setup

- [X] T001 Confirm baseline: run `cd backend && .\gradlew.bat test` and `cd web && npx tsc -b && npx vitest run` on the untouched branch and record pass/skip counts in `specs/081-trade-lab/baseline.log` (skipped ITs mean Postgres 5433 is down; say so, don't treat as green)

## Phase 2: Foundational (blocks every story)

- [X] T002 [P] Extract the per-(week, roster, player) pickup lookup from `WaiverPickupAttribution.attribute` (lines ~122-138: most recent complete arrival by `(week, createdAt)` with `week <= w`; WAIVER/FREE_AGENT; not before `seasonOpensAt`; `w - addWeek < PICKUP_WINDOW_WEEKS`) into `public static Optional<CompletedAdd> arrivalAsPickup(List<CompletedAdd> parsed, int week, int rosterId, String playerId, Instant seasonOpensAt)` in `engine/WaiverPickupAttribution.java`; `attribute` must call it. No behaviour change: existing `WaiverPickupAttributionTest` unchanged and green; add one test for the new method in `engine/WaiverPickupAttributionTest.java`
- [X] T003 [P] Make `OwnershipTimeline`'s week-holding rule reusable in `engine/OwnershipTimeline.java`: expose a package-visible static `holdingOf(Map<Integer, parsed breakdown> rostersThisWeek, String playerId)` (or equivalent) implementing the existing `Weeks.holding` rule (starter wins; else every listing roster, duplicate) and have `Weeks.holding` delegate to it. `OwnershipTimelineTest`/`TradeVerdict*` tests unchanged and green
- [X] T004 Define the pure engine types in new `engine/TradeLab.java` per data-model.md + amendments: `Inputs`, `Result(throughWeek, weeksCounted, weeksSkipped, spotsLost, weeks, total, direction, getPointsWhileNotStarted)`, `WeekRow(week, status COUNTED|MISSING, missingReason, give, get, pickups, missingPickups, pickupsMade, pickupsVisible, giveTotal, getTotal, net, running — totals Double, null on MISSING, lockData AVAILABLE|NONE, lockDataReason, mine/partner score-source fields, scoreMismatch)`, `Cell(playerId, points, heldPoints, flags, heldByRosterId, gamesPlayed, lock)`, `Flag = BENCHED | OTHER_TEAM | FREE_AGENT | ALREADY_YOURS | ALREADY_THEIRS | DIDNT_PLAY | SAT_CREDITED_GAME | BYE`, `Direction = GAINED | TO_MAKE_UP | EVEN`. Static `evaluate(Inputs)` stub

**Checkpoint**: suite green, types compile.

## Phase 3: User Story 1 — week-by-week check (P1) 🎯 MVP

**Goal**: pick give/get players and see per-week credited points, net, running total and the bottom line.
**Independent test**: Shai → Embiid + Mitchell (or the nearest real 1-for-2): every cell equals the holder's stored `players_points` value; `total == sum(net)`.

- [X] T005 [US1] Write failing tests in new `engine/TradeLabTest.java` (pure, exact numbers): per-week cell = holder's credit; holder via the T003 rule incl. the NBA-2025-week-1 two-listing shape (starter wins); `OTHER_TEAM` and `FREE_AGENT` (0) cells; `ALREADY_YOURS` (get player held by me → points 0, `heldPoints` = credit) and `ALREADY_THEIRS`; week MISSING when ANY roster lacks a breakdown, has `{}` or null starters (`missingReason` names the team) and is left out of running/total; sums round2 after every addition; even trade reads `EVEN` exactly; **ordering test**: a trade whose get side scored more ⇒ positive net and `GAINED`, its mirror ⇒ `TO_MAKE_UP`
- [X] T006 [US1] Implement `TradeLab.evaluate` cell/holder/MISSING/totals/running/direction logic in `engine/TradeLab.java` until T005 passes (`net = getTotal - giveTotal`; direction from the rounded total)
- [X] T007 [US1] New `engine/TradeLabService.java`: load the league via `LeagueMembership.visibleLeague`-checked row; `available=false` + reason when platform ≠ Sleeper ("Trade lab is Sleeper-only for now."), league complete, or not the chain head (`LeagueRepository.chainBySleeperId(...).getFirst()` / lineage), or no final week; caller roster from `callerManagerIn` → `RosterSeasonRepository.forLeague` manager→roster (null + reason when none); current rosters + `rostersAsOf` via `RosterSeasonRepository.rosterPlayers(leagueId)`; weeks = `LockInService.scorable(scoredWeeks.of(id).finalWeeks(), league.complete(), leagues.currentLeg(id))` filtered to `< playoffWeekStart` when `leagues.playoffFormat(id)` has `playoffWeekStart() >= 2`, sorted ascending; `breakdownsFor(id, season)`; names from `PlayerRepository` and team names as `TransactionAnalysisService` builds them; validation (give ⊆ my current roster, get ⊆ partner's, non-empty, no duplicates, partner ≠ me) → 400 messages
- [X] T008 [US1] Score source (F2) in `engine/TradeLabService.java`: one `WeekScoreResolver.resolve(List.of(leagueId))`; per COUNTED week fill `feedTotal` (stored `starters_points`) and `officialTotal` + `scoreSource` (FEED|OFFICIAL|COMMISSIONER) for my roster and the partner's; `scoreMismatch` when |diff| ≥ 0.01; standing caveat "Player credits are Sleeper's public weekly feed; your team's official score can differ."
- [X] T009 [US1] New `api/TradeLabController.java`: `GET /api/leagues/{sleeperId}/trade-lab/rosters` and `GET /api/leagues/{sleeperId}/trade-lab` with `partner`, `give`, `get` as `@RequestParam(required = false)` (comma-separated); order: `visibleLeague` (404) → availability → validation (400 `{ "error": ... }`); bodies per `contracts/trade-lab-api.md` incl. amendments, built with mutable `LinkedHashMap`/`ArrayList` — never `Map.of` (nullable: `myRosterId`, `reason`, `lock`, `heldBy`, `heldPoints`, `officialTotal`, `missingReason`, MISSING totals)
- [X] T010 [P] [US1] New `api/TradeLabControllerMvcIT.java`: 404 for no header, blank header, stranger on both routes; 400 for wrong-roster id, empty list, duplicate id, partner = me; 200 shape with null fields serialised. Add both routes (`trade-lab/rosters`, `trade-lab?partner=1&give=a&get=b`) to the 404 list in `AccessControlMvcIT.java` (~lines 130-133)
- [X] T011 [P] [US1] `web/src/api.ts`: `TradeLabRosters`, `TradeLabResult`, `TradeLabWeek`, `TradeLabCell`, `TradeLabFlag` types mirroring the Java bodies field-for-field (`giveTotal|getTotal|net|running: number | null`) + `fetchTradeLabRosters`, `fetchTradeLab` (same header/fetch helper other league fetchers use)
- [X] T012 [US1] New `web/src/pages/TradeLab.tsx` + route `/leagues/:sleeperLeagueId/trade-lab` in `App.tsx` via `KeyedByLeague`: partner select, give/get chip pickers, table Week · You give · You get · Net · Running, bottom line ("+N gained so far" / "N to make up so far" / "Even so far", "over W weeks (through week X)"), "Rosters as of …", caveats incl. "Adds up credited points; does not re-pick your lineup."; unavailable/empty states; phone (≤480px) one card per week; scoped `.trade-lab` rules in `styles.css` using existing tokens only
- [X] T013 [US1] Routing plumbing: `web/src/destinations.ts` row + `DestinationKey` member (href from `ctx.lineage.current`, placed next to "Bench points"); `web/src/analytics.ts` `LEAGUE_ROUTES` entry; "Try a trade" link in the League trades section of `web/src/pages/RosterManagement.tsx` (~line 240)
- [X] T014 [P] [US1] New `web/src/pages/TradeLab.test.tsx`: renders weeks and running total; bottom line wording for each direction; MISSING row text; unavailable reason; `destinations.test.ts` and `analytics.test.ts` stay green

**Checkpoint**: US1 works end-to-end with 1-for-1 trades.

## Phase 4: User Story 2 — roster-spot cost (P1)

**Goal**: a 2-for-1 adds the user's lowest-credited stored pickup(s) to the give side, named, with made vs visible counts.
**Independent test**: a week where Allan started one stored pickup shows him named and added to the give total.

- [X] T015 [US2] Tests in `engine/TradeLabTest.java`: `spotsLost = max(0, get - give)`; candidates = my **starters** in that week's stored breakdown passing `arrivalAsPickup`, excluding every proposal player; ascending by credit, tie → player id; take k; shortfall → `missingPickups` counted 0; 2-for-1 ⇒ no pickups + caveat "The roster spot you'd free up is not valued."; `pickupsMade` = completed WAIVER/FREE_AGENT adds to my roster with that transaction week, created at/after opening day; `pickupsVisible` = those present in my stored breakdown
- [X] T016 [US2] Implement in `engine/TradeLab.java`; in `engine/TradeLabService.java` load `LeagueTransactionRepository.forSeason`, `WaiverPickupAttribution.completedAdds`, opening day via `SeasonSuperlativesService.seasonOpensAt(schedules.forSeason(sport, season))` (null ⇒ caveat "Preseason adds were not filtered out (no schedule stored)."); standing caveat "Streamers you dropped before the week closed aren't in Sleeper's weekly breakdown, so the roster-spot cost usually understates the spot."
- [X] T017 [US2] Web: pickup named inside the give cell ("+ Streamer Name 18.5"), "N pickups made, M visible" per row, missing-pickup flag, caveats; extend `TradeLab.test.tsx`

## Phase 5: User Story 3 — flags and locks (P2)

**Goal**: every number that may not transfer is labelled; provable locks are shown.
**Independent test**: a benched Embiid week shows "not started (bench or IR)"; a known provable lock shows "locked <date> · last game N".

- [X] T018 [US3] Tests in `engine/TradeLabTest.java`: `BENCHED` (held, not in starters); `DIDNT_PLAY` (credit 0, no game row that week, team game rows exist for the week; no flag if the week's games aren't ingested); `SAT_CREDITED_GAME` with `gamesPlayed` (credit 0, ≥1 game row); NFL `BYE` from the schedule; D/ST team-code keys never flagged from games; lock marked from a fixture lock keyed `(week, rosterId, playerId)`; `lockData = NONE` with reason when lock computation isn't MEASURED or the week is outside `Computed.weeks()`; `getPointsWhileNotStarted` sums get-side points from BENCHED cells
- [X] T019 [US3] Implement in `engine/TradeLab.java`; in `engine/TradeLabService.java` load game rows via `PlayerGameRepository.forPlayers(sport, season, ids)` (plus team rows for "week ingested"), NFL schedule via `SportScheduleRepository.forSeason`, and locks only when `LockInService.isLockInLeague(league)`: `LockInService.computedOf(league)` (package-private, same package) → `allLocks()` indexed by `(week, rosterId, playerId)`, status from `report().status()` and `weeks()`; caveat "Only provable locks are marked; a lock on the week's last game looks the same as riding it out."
- [X] T020 [US3] Web: flag tags as text (not colour alone), lock text "locked Tue 12/2 · last game 38.5", "no lock data this week", score-mismatch row note with both totals, "of which N came from weeks a player you'd get wasn't started"; extend `TradeLab.test.tsx`

## Phase 6: Polish & cross-cutting

- [X] T021 Full suites: `.\gradlew.bat test` (check skip count, Postgres 5433 up) and `npx tsc -b && npm run build && npx vitest run`; record in `specs/081-trade-lab/baseline.log`
- [X] T022 Measure cold and warm request time for the trade-lab endpoint locally (lock computation cost, plan R4) and record the numbers in `specs/081-trade-lab/verification.md`
- [X] T023 Bug-hunting review → `specs/081-trade-lab/code-review.md`; fix findings
- [X] T024 Live verification per `quickstart.md` (SQL checks SC-001/SC-002 against `roster_week_points` and Allan's add log, browser at desktop and 375px) → `specs/081-trade-lab/verification.md`
- [ ] T025 Update `HANDOFF.md` and memory with state; ask Allan before committing

## Dependencies

- T002, T003 ∥; T004 after both. US1 (T005–T014) after Phase 2. US2 and US3 extend `TradeLab.java`/`TradeLabService.java`, so they run after US1 and after each other (same files); web tasks T017/T020 follow their backend tasks.
- Parallel: T010 ∥ T011 ∥ T014 once T009's body shape is fixed.

## Implementation strategy

MVP = Phase 2 + US1 (1-for-1 trades, exact credits). Then US2 (the user's own framing), then US3 (labels and locks).
One Sonnet builder per phase, sequentially, because every story touches `TradeLab.java`.
