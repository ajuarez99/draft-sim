# Bug-hunting code review: 081 Trade lab

**Date**: 2026-12-14 · **Reviewer**: bug-hunting code review pass (not a style review)

**Read**: `AGENTS.md`; `specs/081-trade-lab/{spec.md, plan.md (amended table), plan-review.md, research.md, data-model.md, contracts/trade-lab-api.md, contract-deviations.md, tasks.md, baseline.log}`; the diff on `081-trade-lab` (uncommitted on 7477c4c): `engine/TradeLab.java`, `engine/TradeLabService.java`, `api/TradeLabController.java`, the extractions in `engine/WaiverPickupAttribution.java` and `engine/OwnershipTimeline.java`, `TradeLabTest`, `TradeLabControllerMvcIT`, `AccessControlMvcIT`; `web/src/{api.ts, App.tsx, destinations.ts, analytics.ts, styles.css}`, `web/src/pages/{TradeLab.tsx, TradeLab.test.tsx, RosterManagement.tsx}`. Surrounding code: `LockInService` (`computedOf`, `compute`, `scorable`, `Lock`), `LeagueRepository.successorOf`, `LeagueSeasonResolver.seasons`, `RosterSeasonRepository.{rosterPlayers, rosteredPlayers, forLeague}`, `WeekScoreResolver`, `PlayerGameRepository.{forPlayers, datesForSeason}`, `RosterWeekPointsRepository.breakdownsFor`, `WeeklyReportService.startersOf`, `railLeague.useSeasonLeagueIds`, `api.ts` `json`/`apiError`.

**What I ran** (nothing in the project was changed except this file; two scratch tests were written, run and deleted, `git status` clean of them afterwards):
- `backend: .\gradlew.bat test` → **3232 tests, 7 failed, 32 skipped**. The 7 failures are exactly the known pre-existing local-data ones (AdminDigestControllerIT, DraftGradesReadIT, PlayerStatsReadIT ×3, PlayerTrendsReadIT, LeagueRepositorySuccessorIT). The 32 skips are data assumptions ("NBA 2024/2025 is not in the local database" etc.), not Postgres down: TradeLabTest 17/17, TradeLabControllerMvcIT 5/5 (0 skipped), WaiverPickupAttributionTest 22/22, OwnershipTimelineTest 32/32 all ran. Note TradeVerdictServiceIT (7) is among the skipped, so the `OwnershipTimeline` extraction is covered only by the pure tests.
- `web: npx tsc -b` exit 0; `npx vitest run` → **230 files, 3804 tests, all passed, 0 skipped** (the usageVocabulary failure noted in baseline.log is gone now that the JSON has the route).
- **Real code path, real data**: a scratch `@SpringBootTest` MockMvc test hitting `/trade-lab` and `/trade-lab/rosters` as popsharky on the local 5433 DB: NBA 2026 (league 1) Shai → Embiid + Mitchell, a 1-for-3, a 2-for-1; NFL 2026 (league 351) a 2-for-3 with D/STs (PHI, LV); NBA 2025 rosters. Timings in that JVM: first NBA trade 818 ms (cold lock computation included), warm 80–102 ms, NFL 39 ms, `/rosters` 275 ms cold.
- **SQL cross-checks** (read-only) against `roster_week_points` and `league_transaction`: every Shai/Embiid/Mitchell cell for weeks 1–8 equals the stored `players_points` and started/benched state (SC-001); the chosen roster-spot pickup in every week 1–8 equals an independent SQL derivation of "lowest-credited started WAIVER/FREE_AGENT arrival within 6 weeks" (SC-002), including the week-7/8 cases where the 10-25 add had expired; Kyrie Irving's week-1 0 (`SAT_CREDITED_GAME`, 2 games) matches `player_game` (played 10-21, 10-23; DAL's last game 10-24).
- A scratch Vitest file against `TradeLab.tsx` reproduced CR-01, CR-03 and CR-04 below.

**VERIFIED** = reproduced by running something. **REASONED** = from reading the code only.
Severity: **BUG/RISK/NIT** as asked, with the house scale alongside (HIGH / MEDIUM / LOW).

## Summary

| ID | Sev | Area | One line |
|---|---|---|---|
| CR-01 | BUG · MEDIUM · VERIFIED | Web, stale result | A slow response for the previous selection lands after the picks change and is shown under the new selection |
| CR-02 | BUG · LOW · VERIFIED | Web, label | "Of which 44.5 came from weeks a player you'd get wasn't started" printed under "32.5 to make up": a get-side share read as part of the total |
| CR-03 | BUG · LOW · VERIFIED | Web, label | The missing-pickup line always says "not in the stored breakdown", including weeks with 0 pickups made |
| CR-04 | BUG · LOW · VERIFIED | Odd state | Every final week MISSING reads "Even so far" / "No final week to count yet." |
| CR-05 | BUG · LOW · REASONED | Link | "Try a trade" on Roster Management links to the viewed season's league, so a past season lands on the "not the current season" refusal |
| CR-06 | RISK · LOW · REASONED | NFL BYE | Bye weeks come from the player's current NFL team, applied to every past week |
| CR-07 | NIT · VERIFIED (timing) | Service | `context()` runs twice per trade request; a state flip between the two calls is a 500 |
| CR-08 | NIT · REASONED | Wire type | `lock.gameDate` is `string` in api.ts, but the controller has an explicit `null` branch that `shortDay()` would crash on |
| CR-09 | NIT · REASONED | Engine | `throughWeek` includes MISSING weeks; the roster-spot cost still applies in a week a get player was already mine |
| CR-10 | NIT · REASONED | Labels | Duplicated lock-reason text; `OFFICIAL` label on a resolver fallback that is really the feed |

Checked and **OK** (no finding):
- **Sign and ordering.** `net = getTotal - giveTotal`, direction from the rounded total; `preferenceOrdering_…` test asserts GAINED/TO_MAKE_UP on a mirror pair. Real run: Shai (32.5) for Embiid 38 + Mitchell 20.5 with Gafford 24 as the spot = +2.0 in week 1; total −32.5 equals the sum of the eight nets (VERIFIED).
- **Double counting.** Proposal players are excluded from pickup candidates (FR-005); ALREADY_YOURS / ALREADY_THEIRS count 0 with `heldPoints` kept (VERIFIED by tests and code).
- **Holder rule.** `OwnershipTimeline.holdingOf` is a move of `Weeks.holding`'s body, unchanged; rows are sorted by roster id, which is the order `breakdownsFor` gives `OwnershipTimeline`, so "first starter" picks the same roster in both (REASONED, pure tests green).
- **`arrivalAsPickup` extraction.** Line-for-line the old inline loop; `attribute` calls it; 22/22 tests green, plus the SQL cross-check above (VERIFIED).
- **Season gating.** `successorOf(sleeperId)` is the same forward step `LeagueSeasonResolver.seasons` walks to find the chain head, so "has a successor" is exactly "not the chain head". The NBA 2025 league answered `available:false` ("This season is over…"), checked before the successor test (VERIFIED).
- **Weeks.** `LockInService.scorable` + regular-season cut + sort: NBA 1–8 (leg 9), NFL 1–13 (leg 14, playoffs 15) (VERIFIED).
- **Locks.** Keyed `(week, rosterId, playerId)` from `computedOf().allLocks()`; `Lock.rosterId` is the roster that started him, which is the holder by the starter-wins rule. Locks shown on both sides in the real run (Mitchell week 1 locked 10-23 · last game 25.5; Shai week 3 locked 11-02 · last game 27.5) (VERIFIED). `lockData` is only AVAILABLE for a MEASURED computation.
- **Zero flags.** `DIDNT_PLAY` (Nurkić weeks 1–5), `SAT_CREDITED_GAME` (Embiid weeks 2/4, Kyrie week 1), NFL `BYE` incl. a D/ST code (Saquon week 10, Bowers week 13). Schedule and `player.team` NFL codes are the same 32 strings (SQL, VERIFIED).
- **404 before 400.** Params are `required=false`; `visibleLeague` first; `parseRoster` throws inside the `try`; no/blank/whitespace/stranger headers are 404 on both routes (IT green, VERIFIED).
- **`Map.of` on a response path.** None; every body is a `LinkedHashMap`; nulls serialise (IT asserts `lock`, `heldBy`, `heldPoints`, `officialTotal` as JSON null).
- **api.ts vs controller keys.** Compared against the `put(...)` calls, not the docs: `/rosters` (7 keys, team 4, player 4), result (15), week (18), cell (7), pickup (3), score (5), unavailable (2) all match by name and nullability (`total` is `number | null` in TS while Java never sends null: harmless, and CR-04 suggests using it).
- **Performance.** No `findAll`: players are loaded by id (`byIds`), games by proposal ids, `datesForSeason` is one GROUP BY. Lock computation is cached on its input stamp; cold 818 ms, warm ~100 ms in the test JVM (the T022 measurement on bootRun is still owed).

## Findings

### CR-01 (BUG · MEDIUM, VERIFIED) - A late response for the old trade is shown under the new selection

**Where**: `web/src/pages/TradeLab.tsx:125-152` (`clear`, `toggle`, `run`).

**What happens**: `run()` has no request token or cancel. While it is in flight only the button is disabled; the chips and the partner select stay live. `toggle` calls `clear()` (result → null), but when the old promise resolves, `.then` calls `setResult(r)` for the trade that is no longer selected. The bottom line ("+N gained so far") and the table then sit under chips that say something else. The first request of a lock-in league is the slow one (cold lock computation, 818 ms measured in the test JVM), so this is within normal use. A `setState` after unmount happens the same way if the user leaves mid-request.

**Reproduction** (scratch Vitest, deleted): pick Shai + Embiid, click Check, then while pending switch Embiid off and Mitchell on, then resolve the first promise. Printed: `STALE RESULT SHOWN: +99.0 gained so far | selected Mitchell pressed = true | Embiid pressed = false`.

**Fix**: keep a request sequence in a ref (`const seq = useRef(0)`; `const mine = ++seq.current` in `run`; in `.then`/`.catch`/`.finally` return early unless `mine === seq.current`), and bump `seq.current` in `clear()` and on unmount. Alternatively keep the selection the result was computed for and render the report only when it equals the current selection.

**Regression test**: the scenario above, asserting no `tl-bottom-line` after the late resolve.

### CR-02 (BUG · LOW, VERIFIED) - "Of which N" is larger than, and the opposite sign of, the line it qualifies

**Where**: `web/src/pages/TradeLab.tsx:273-277`; backend `TradeLab.java:155` (`getPointsWhileNotStarted` = get-side points from BENCHED cells).

**What happens**: FR-015 asks how much of the **get side** came from not-started weeks. The page prints it as a sub-line of the bottom line: "Of which N came from…". On the real NBA example the page reads:

> 32.5 to make up so far
> Of which 44.5 came from weeks a player you'd get wasn't started.

(`total = -32.5`, `getPointsWhileNotStarted = 44.5`, from the scratch IT.) "Of which" attaches 44.5 to a 32.5 deficit, which can't be read correctly. This is the "count and label from different sources" class: the number is right, but the label points it at the wrong total.

**Fix**: word it against the get side: "Of the N points you'd get, M came from weeks that player wasn't started by his manager." Use `sum(getTotal)` over COUNTED weeks (or add `getTotal` to the result) so both numbers come from one place. Or "M of the points you'd get came from…" with no "of which".

**Regression test**: a Vitest with `total: -32.5, getPointsWhileNotStarted: 44.5` that asserts the sentence does not start "Of which" and names the get side.

### CR-03 (BUG · LOW, VERIFIED) - The missing-pickup line gives the wrong reason

**Where**: `web/src/pages/TradeLab.tsx:351-359`.

**What happens**: whenever `missingPickups > 0` the cell reads "N roster-spot pickup(s) not in the stored breakdown … counted as 0". That is only one of three causes:
- **No pickup was made at all.** NFL 2026, the 2-for-3 run: week 1 had `pickupsMade 0, pickupsVisible 0, missingPickups 1`. Spec US2.3 asks for "no pickup that week" here.
- **The visible pickups were benched, or past the 6-week window.** NBA 1-for-3 week 1: `pickupsMade 4, pickupsVisible 2`, one started pickup used, `missingPickups 1`. The row says "4 pickups made, 2 visible" and also "1 … not in the stored breakdown", which contradict each other.
- **The stored-snapshot gap** (F3) that the text describes.

Scratch Vitest with `missingPickups 1, pickupsMade 0` printed `1 roster-spot pickup not in the stored breakdown` next to "0 pickups made, 0 visible".

**Fix**: choose the text by cause. `pickupsMade === 0` → "no pickup that week, counted as 0". Otherwise → "N spot(s) without a started pickup in the stored breakdown, counted as 0". Exact causes would need a backend reason per week (e.g. `missingPickupReason: NONE_MADE | NOT_STARTED_OR_NOT_STORED`). The plain-text fallback is enough to stop the contradiction.

**Regression test**: Vitest rows for `pickupsMade 0` and `pickupsMade 4, pickupsVisible 2, missingPickups 1`, each asserting its own wording.

### CR-04 (BUG · LOW, VERIFIED) - Every week MISSING reads as an even trade

**Where**: `backend/.../engine/TradeLab.java:202-203` (`total = 0.0` → `EVEN` when nothing was counted); `web/src/pages/TradeLab.tsx:62-67, 269-271`.

**What happens**: the "no final week" case is gated by availability, but final weeks that are all MISSING (one team's breakdown absent, F7) pass the gate. The result is `weeksCounted 0, total 0.0, direction EVEN`. The page shows **"Even so far"** with the sub-line "No final week to count yet.", which is false twice: it claims a comparison, and the weeks were final but incomplete. The spec edge case asks for "nothing to compare … rather than … a 0 bottom line". `bottomLine` already handles `total == null` ("Nothing counted yet"), but the backend never sends null.

**Fix**: in `TradeLab.evaluate`, when `counted == 0` return `total = null` (`Result.total` → `Double`). For `direction`, either add a `NONE` value or make it nullable; mirror that in api.ts. In the page, when `weeksCounted === 0 && weeksSkipped.length > 0`, say "Nothing counted: every final week is missing a team's scores (weeks …)".

**Regression test**: pure `TradeLabTest` with every week MISSING → `total` null, not EVEN. Vitest asserts the bottom line is not "Even so far".

### CR-05 (BUG · LOW, REASONED) - "Try a trade" links to the season being viewed

**Where**: `web/src/pages/RosterManagement.tsx:242`, `leagueId` from `leagueIdForSeason(tx.season)` (`:192`).

**What happens**: the rail row deliberately uses `ctx.lineage.current` (`destinations.ts`, F8). The in-page link does not: it uses the league id of the season whose transactions are shown. On a past season's Roster Management page (NBA 2025 / 2024, NFL 2025, all reachable through the season-scoped rail), the link goes to `/leagues/<past id>/trade-lab`. That page answers "This season is over. Trade lab looks at the season in progress." (VERIFIED for the 2025 league id via the scratch IT; the link target itself is REASONED from code). The new test only matches `/^\/leagues\/[^/]+\/trade-lab$/`, so it can't catch this.

**Fix**: link to the chain head, e.g. the newest season's `sleeperLeagueId` from the same `cachedDrafts()` lineage `useSeasonLeagueIds` reads (or `useRailLeague().lineage.current`). Or render the link only when `tx` is the current, non-complete season.

**Regression test**: render RosterManagement on an older season of a two-season lineage and assert the link's href is the newest league id.

### CR-06 (RISK · LOW, REASONED) - NFL bye weeks use today's team for every past week

**Where**: `backend/.../engine/TradeLabService.java:264-272`.

**What happens**: `byeWeeks` is built from `players.byIds(...).team()`, the player's current NFL team, applied to all weeks. For a player traded, released or signed mid-season, an injured 0 in a week his old team played can be labelled "bye week", and a real bye with the old team gets no flag. It only affects 0-credit cells in NFL, so the numbers are untouched; the label can be wrong.

**Fix**: derive the team per week from `player_game` (NFL has rows: 20k for 2026) where present, and use the current team only as a fallback. Or flag `BYE` only when the player has no `player_game` row that week **and** his current team had no game.

**Regression test**: a pure test with a player whose team changes at week 6 and a 0 in his old team's game week.

### CR-07 (NIT, timing VERIFIED) - Context built twice per trade request

**Where**: `TradeLabController.java:88` → `TradeLabService.unavailableReason` → `context()`, then `evaluate` → `context()` again (`TradeLabService.java:171-172`).

**What happens**: each trade request repeats `successorOf`, `scoredWeeks.of`, `currentLeg`, `playoffFormat`, `rosterPlayers`, `forLeague`, `callerManagerIn` and `members.forLeague`. It is cheap (warm 80–100 ms measured), but if the league turns `complete` or a roster refresh nulls a `players` row between the two calls, `evaluate` throws `IllegalStateException`, which becomes a 500 rather than the availability answer.

**Fix**: one public method returning either the unavailable reason or the evaluation (a sealed result). The controller then branches on that. Drop the second `context()`.

### CR-08 (NIT, REASONED) - `lock.gameDate` nullability disagrees between Java and TS

**Where**: `TradeLabController.java:228` emits `null` when `gameDate` is null; `api.ts` types it `string`; `TradeLab.tsx:45-53` `shortDay(iso)` calls `iso.slice`, which would throw and blank the page. `LockInService` builds the date from a box-score game, so it is non-null today.

**Fix**: either drop the null branch (assert non-null), or type it `string | null` and render "locked an earlier game · last game N" without the date.

### CR-09 (NIT, REASONED) - Small engine edges

- `TradeLab.java:121`: `throughWeek` counts MISSING weeks too, so "over 7 weeks (through week 8)" can name a week that wasn't counted. Use the last COUNTED week, or say "through week 8, week 8 left out".
- `TradeLab.java:161`: `spotsLost` is per trade, so a week in which a get player was already on my roster (ALREADY_YOURS, counted 0) still charges a roster-spot pickup. In that week the trade would not have used a new spot. This is defensible under "don't model lineups", but say so in the caveat, or skip the spot for that player's weeks.
- `Breakdown.usable()` treats `starters = []`, or an unparseable starters JSON (`startersOf` returns `Set.of()`), as usable: everyone reads BENCHED and pickups 0. Not present locally; ESPN and old seasons are where it would appear. Treating an empty starters set as MISSING matches F7's intent.

### CR-10 (NIT, REASONED) - Label wording

- `TradeLabService.java:235` + `TradeLab.tsx:375-378`: the per-week reason is "No lock data for this week.", rendered as "no lock data this week: No lock data for this week." It is unreachable today, because the lab's weeks are a subset of `Computed.weeks()` from the same `scorable` call, but it will read badly if that ever changes.
- `TradeLabService.java:217-223`: when the resolver has an OFFICIAL/COMMISSIONER week but no value for one roster, `points(...)` returns the feed, and the cell is stored as `OfficialScore(feed, OFFICIAL)`. The UI only shows a note on a mismatch, so nothing is visible, but `scoreSource` says OFFICIAL for a feed number. Skip the entry when `resolved == feed` and the roster isn't in the resolved map.

## To the parent session

**Counts:** 5 BUG (1 MEDIUM: CR-01; 4 LOW: CR-02 to CR-05), 1 RISK (CR-06), 4 NIT (CR-07 to CR-10). Nothing HIGH.

The backend math is right on real data. Every cell for Shai → Embiid + Mitchell matched `roster_week_points` over 8 weeks, the chosen pickup matched an independent SQL derivation every week, and signs, locks, zero flags and the D/ST bye all checked out. The suites show no new failures: 3232 / 7 known / 32 data-skips backend, 3804/3804 web.

**Candidate lessons for `claude/lessons.md`:**
- **CR-01 is a recurring class**: a user-triggered fetch with no request token, whose late answer lands under a changed selection. The existing pages use a `cancelled` flag in effects, but click-driven fetches skip it. Worth one line: "a fetch started by a click needs a sequence/cancel guard like an effect does."
- **CR-02 and CR-03 are another instance of the existing "count and label, one source" lesson**: a correct number with a sub-label that attaches it to the wrong total or gives the wrong reason. No new lesson needed, just a pointer to the existing one.

## Fixes (2026-12-14)

Applied by the fix pass, uncommitted. Wire changes are in `contract-deviations.md` item 9.

- **CR-01**: `TradeLab.tsx` `Lab` keeps a `seq` ref; `run` takes `++seq.current`, `.then/.catch/.finally` return unless it is still current; `clear()` and unmount bump it (and `clear()` resets `busy`, so the button is not stuck). Test: a late response after the picks change renders no bottom line and leaves the button enabled.
- **CR-02**: the line now reads "Of the N points you'd get, M came from weeks that player wasn't started by his manager." New `Result.getTotalCounted` (backend, api.ts) is the N, so both numbers come from the counted weeks. Test replaced.
- **CR-03**: `missingPickupText(week)` derives the wording from `missingPickups`/`pickupsMade`/`pickupsVisible`: "no pickup made this week" when 0 were made, else "no started pickup in the stored breakdown (X made, Y visible)". Pure and page tests.
- **CR-04**: `Result.total` and `direction` are `null` when no week was counted (Java `Double`/nullable enum, controller puts null; api.ts `direction` is now `| null`, `total` was already nullable). Page: "Nothing to compare yet" and "Every final week is missing a team's scores." Pure `TradeLabTest` and page test.
- **CR-05**: new `useCurrentLeagueId` in `railLeague.ts` (the newest season of the route league's lineage, same `lineage.current` the rail uses; `useSeasonLeagueIds` shares one `useRouteDrafts` read). `RosterManagement` links "Try a trade" to it. Test: a 2025 page of a two-season lineage links to the 2026 league id.
- **CR-06**: NFL bye weeks use the team the player was on that week. `TradeLab.teamFacing` reads his team from his `player_game` row (opponent against that week's schedule games); `TradeLab.byeWeeksOf` takes the nearest earlier and later rows, flags a week only when they agree and that team had no game, and does not flag when they differ or he has no rows. A D/ST id is its own team. Three pure tests. Not run against real NFL data: the `player_game.opponent` format (a team code matching the schedule's codes) is assumed from other readers; if it does not match, the lab degrades to no BYE flag, never a wrong one.
- **CR-07**: `TradeLabService.answer(...)` builds the context once and returns the unavailable reason or the evaluation; the controller uses it. Order is unchanged (visibility 404, availability, then validation 400; `partner` is parsed after the availability check). Existing ITs pass.
- **CR-08**: api.ts `lock.gameDate` is `string | null`; `lockText` prints "locked an earlier game · last game N" without a date. Test.
- **CR-09**: `throughWeek` is the last COUNTED week; the roster-spot cost is charged per week and one fewer for each `ALREADY_YOURS` get player that week (pure test); a week with an empty stored starters set is MISSING (pure test).
- **CR-10**: the lock reason is printed alone ("Lock data does not cover this week."), not behind "no lock data this week:"; an official/commissioner score entry is skipped when the resolver has no value for that roster (asked with a null feed), so `OFFICIAL` is never shown for a feed number.
