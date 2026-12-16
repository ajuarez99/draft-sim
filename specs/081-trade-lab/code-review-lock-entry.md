# Bug-hunting code review: 081 Trade lab, lock-entry addendum

**Date**: 2026-12-15 · **Reviewer**: bug-hunting code review pass (not a style review)
**Read**: `specs/081-trade-lab/lock-entry.md` (with the builder's deviations 1-8), `AGENTS.md`; the uncommitted diff against HEAD 6214738 (`TradeLabController`, `TradeLab`, `TradeLabService`, `WaiverPickupAttribution`, `api.ts`, `TradeLab.tsx`, `styles.css`, tests) and the untracked `EnteredLockRepository`, `V54__entered_lock.sql`, `EnteredLockMvcIT`; around the diff: `LockInService` (game set, `isLockInLeague`), `SeasonBoxCache`, `LeagueMembership.visibleLeague`, `JsonUtil.readMap`, `TransactionIngestService` (`createdAt` = `status_updated`), `PlayerGameIngestService` (game date = Sleeper's calendar date).
**What I ran** (nothing in the project was changed except this file):
- `./gradlew.bat test` (full): 3336 tests, **7 failed, 106 skipped**. Postgres 5433 was up: `EnteredLockMvcIT` 6/6 ran, 0 skipped; `AccessControlMvcIT` 23/23; `TradeLabTest` 35/35. The 7 failures are all real-data ITs that expect NBA 2024/2025 rows (`PlayerStatsReadIT` x3, `DraftGradesReadIT.nba2025`, `PlayerTrendsReadIT`, `LeagueRepositorySuccessorIT`, `AdminDigestControllerIT`). The local cluster holds NBA 2026 only since the 12-14 wipe, so they are unrelated to this diff (REASONED, not bisected). The 106 skips are data-dependent assumptions in other ITs, not a down database.
- `npx tsc -b`: clean. `npx vitest run`: 230 files, 3850 passed.
- jshell with the project's Jackson 2.19.2: `readValue("null", Map)` returns `null` (CR-02).
- Flyway on 5433 already records V54 `entered lock` (applied 16:27 today). `git for-each-ref` plus `ls-tree` on every branch and remote, and a listing of every worktree: no other V54 or higher anywhere.

**VERIFIED** = reproduced by running something. **REASONED** = from reading the code only.

Checked and found correct (no finding):
- **Write scoping.** Both writes call `visibleLeague` before reading the body, so null, blank, whitespace and a stranger get 404. The IT and AccessControlMvcIT both cover this. The roster comes from `callerManagerIn` via `context()` and is never a parameter (`?rosterId=` is ignored, IT covered). An admin token with no user gets the "no roster" 400 and writes nothing.
- **SQL and JDBC.** `java.sql.Date.valueOf` binds to a `date` column; `rs.getDate().toLocalDate()` reads it back; `entered_at` is stamped by the database, so no timestamptz bind. The upsert and delete ran for real in the IT.
- **correctedTotal.** It is feed total − feed credit + entered credit, over my starters only, using the same `effective()` as the cells, so a give cell and the total agree. It is null when nothing valid is entered. The partner side passes `mineSide=false`.
- **Pickups.** The cheapest pickup is now chosen on corrected points, with a preference-ordering test (`preferenceOrdering_anEnteredLockThatRaises...`).
- **The game set** matches `LockInService`: team-game filter, `sp > 0`, the same scoring map and the same `GameScoringService`.
- **The ET cut.** Arrival is `status_updated` converted to an ET date. Game dates are Sleeper's calendar dates, so the cut compares like with like.
- **No answer cache.** `TradeLabService` keeps none, and `SeasonBoxCache` only caches `player_game`. An entered lock shows on the next GET, with no restart needed; the IT proves it.
- **Unchanged behaviour elsewhere.** NFL and NBA leagues without lock-ins never read `entered_lock` and send `games: null`. The flag condition `credit == 0 && points == 0` reduces to the old one whenever nothing is entered.
- **api.ts** matches the Java side field for field: `entered`, `feedPoints`, `games` on cells and pickups, `TradeLabGame {date, points}`, `correctedTotal`. Every new response map is a `LinkedHashMap`, and no `Map.of` holds a nullable value.

## Summary
| ID | Sev | Area | One line |
|---|---|---|---|
| CR-01 | MEDIUM | web | A save that finishes after the picker changed re-runs the OLD trade and shows its report under the new picker |
| CR-02 | LOW | API | A PUT body of the JSON literal `null` from a member gives a 500, not a 400 |
| CR-03 | LOW | engine | A lock entered on a benched give player changes the trade's give total but not `correctedTotal`, and Sleeper has no lock for a bench player |
| CR-04 | LOW | engine/UI | An entry for a player not shown in this trade (or one whose game moved) still changes `correctedTotal` or is silently dropped, and the UI cannot show or clear it |
| CR-05 | LOW | migration | V54 is free, but branch 077 has its own V52 that already collides with main and now has to go past V54 |
| CR-06 | LOW | tests | No test for an add after midnight UTC that falls on the previous ET day, and no web test for the save-then-toggle race |

## Findings

### CR-01 (MEDIUM, REASONED) - a save finishing after a picker change re-runs a stale trade
**Where**: `web/src/pages/TradeLab.tsx`: `Lab` passes `onLockChanged={run}` (the `{result && <Report ... onLockChanged={run} />}` line), and `FixLock.act` calls `onChanged()` in `.then`.
**What happens**: `run` is a closure over the `partner`/`give`/`get` of the render that drew the Report. The user clicks Save, the PUT is in flight, and the user toggles a chip or changes the partner. `clear()` bumps `seq` and sets `result = null`, so the Report and the FixLock unmount. When the PUT resolves, `act`'s `.then` still calls the captured `onChanged`: the **stale** `run`. It takes `++seq.current`, so it is now the newest request and passes the guard, then fetches the OLD trade and `setResult`s it. The page then shows the old trade's weeks and totals under a picker showing a different trade, with nothing to say so. The sequence guard does not help, because the stale call takes a fresh sequence number of its own.
**Reproduce**: a Vitest with `putTradeLabLock` behind a deferred promise. Open Fix lock, click Save, click a give chip before resolving, then resolve. Assert that `getTradeLab` is not called again, or is called with the new give list.
**Fix**: do not re-run from a FixLock that has unmounted or whose result has been superseded. Either:
- in `Lab`, record `const resultSeq = useRef(0)`, set it to `mine` when a result lands, and pass `onLockChanged={() => { if (seq.current === resultSeq.current) run() }}`. A `clear()` after the result moves `seq` past it, so the re-run is skipped;
- or keep a mounted ref in `FixLock` and skip `onChanged` once it has unmounted.

Read the current `give`/`get` through refs either way, so the re-run can never use an older selection.
**Regression test**: the Vitest above.

### CR-02 (LOW, VERIFIED) - PUT body `null` is a 500
**Where**: `TradeLabController.enterLock`: `in = JsonUtil.readMap(body)`, then `in.get("week")`.
**What happens**: `JsonUtil.readMap` returns `Map.of()` only for a null or blank string. For the 4-character body `null`, Jackson returns `null` (verified with jshell on the project's Jackson 2.19.2). `in.get(...)` then throws an NPE, and `ErrorHandler` maps only `IllegalArgumentException`, so the response is a 500. This only happens after the visibility check, so a stranger still gets 404. There is no exposure, just a wrong status for a member's malformed request.
**Fix**: `if (in == null) return error("The request body must be JSON: {week, playerId, gameDate}.");`, or make `readMap` return `Map.of()` for a null result.
**Regression test**: add `"null"` to `badRequestsAre400WithAMessageAndWriteNothing`.

### CR-03 (LOW, REASONED) - entered locks on benched give players
**Where**: `TradeLab.cell`, in the `if (isGive && holder == in.myRosterId())` block. `TradeLabService.enterLock` and `gamesFor` accept any player in `players_points`, bench included.
**What happens**: a give cell flagged BENCHED still gets `games` and the Fix lock button. Saving makes the cell's points, and so `giveTotal` and the week's net, equal to the chosen game's score. `correctedTotal` deliberately walks starters only, so the note ignores that entry. In a Sleeper lock-in league a bench player has no lock, so the entry describes something that cannot happen and quietly moves the trade number. The IT seeds `a2` on the bench but never enters a lock for him.
**Fix**: offer choices and apply an entry only when the player is my starter that week. In `cell`, require `hb.starters().contains(player)` before calling `effective`, or have `effective` return `games = null` for a non-starter. In `gamesFor`, reject a player who is not in that week's `starters` ("He was on your bench that week; there is no lock to enter").
**Regression test**: TradeLabTest, a benched give player with an entered lock keeps the feed credit and has `games == null`; IT, PUT for `a2` returns 400.

### CR-04 (LOW, REASONED) - entries the page cannot show
**Where**: `TradeLab.correctedTotal` (every starter of mine), `TradeLab.effective` (a stale date falls back to the feed), and the `FixLock` and `EnteredTags` rows in `TradeLab.tsx` (give cells and *charged* pickups only).
**What happens**:
- (a) I enter Kornet's lock while he is the charged pickup, and the correction makes another pickup cheaper. Kornet's row disappears, but his entry still moves "With your entered locks, your week adds to Z". The same happens in any other trade I check where he is neither given nor charged. That number depends on an entry the page never names, and "Use Sleeper's" can no longer be reached for it.
- (b) An entry whose date is no longer one of his games (deviation 4) is dropped without a word. The row shows Sleeper's value with no "you entered", and the user's save appears lost.

Both are honest arithmetic but break "what you see adds up to the note".
**Fix**: add an `enteredLocks: [{week, playerId, name, gameDate, applied}]` list to the evaluation, or per week the entries that are not on a visible row. Name them in the week note, for example "includes your entry for Luke Kornet (Sun 11/23)", with a clear button. Mark `applied: false` for a stale date, with the text "your entry for X (11/23) no longer matches one of his games; Sleeper's value is used".
**Regression test**: TradeLabTest, an entered starter who is not a pickup or give still appears in the week's entered list; a stale entry is listed as not applied.

### CR-05 (LOW, VERIFIED) - migration numbering
`V54__entered_lock.sql` is correct: append-only, a primary key matching the upsert's conflict target, `on delete cascade` from `league`, `week >= 1`. It is already applied on 5433. No other branch, remote or worktree has V54 or higher. One thing to watch: `077-nba-week-planner` carries `V52__projection_snapshot_first_seen.sql`, which already collides with main's `V52__kalshi_stale_watch.sql`. Whoever merges 077 must renumber it past V54 (lesson #43 pattern), not to V54.

### CR-06 (LOW, REASONED) - test gaps
- `gamesBeforeHeJoinedMyRosterAreNotChoices` uses daytime UTC instants only. Add one at `2026-11-24T03:00:00Z` (22:00 ET on 11/23) and assert the 11/23 game is still a choice. That pins the ET conversion; a UTC date would drop the game.
- CR-01's race has no web test.
- Hygiene: the convenience `TradeLab.Inputs` constructor defaults `enteredLocks` and `weekGames` to empty. Only tests call it today. A future production caller using it would silently ignore entered locks (the "optional parameter encodes a rule" lesson). Consider keeping it test-only.

## Fixes (2026-12-15)

- **CR-01 (fixed).** `Lab` in `web/src/pages/TradeLab.tsx` now keeps a selection `epoch` ref (bumped by `clear()` and on
  unmount) and a `resultEpoch` ref (the epoch a result was requested under, set when it lands). `Report` gets
  `refreshAfterLockChange`, which calls `run()` only when the two are equal, so a save or clear that finishes after the
  selection changed does nothing. Chosen over the review's `seq` comparison because `seq` also moves when a re-run is in
  flight, which would drop a legitimate refresh. Tests: `CR-01: a save that finishes after the selection changed...`
  (confirmed to FAIL with the guard removed) and `still refreshes after a save when the selection did not change`.
- **CR-02 (fixed).** `TradeLabController.enterLock` answers 400 when the body reads as a null map (the literal `null`).
  `EnteredLockMvcIT.badRequestsAre400...` now also sends `null`, `[1, 2]`, `42` and `"text"`.
- **CR-03 (fixed).** `TradeLab.effective` takes `started`; a give cell for a player not in my starters keeps the feed
  credit, `entered=false` and `games=null` (no Fix lock), and `enteredView` only walks starters. `TradeLabService.gamesFor`
  refuses a listed non-starter with 400 "Only a starter's lock can be entered." Tests: `TradeLabTest.aBenchedGivePlayerHas
  NoLockToEnter...`; `EnteredLockMvcIT.aBenchPlayerHasNoLockToEnter` (PUT for `a2`).
- **CR-04 (fixed).** New `WeekRow.enteredElsewhere` (`{playerId, name, points, feedPoints}`: applied entries on a starter
  that is neither a give player nor a charged pickup) and `enteredIgnored` (`{playerId, name, gameDate}`: entries on a
  starter whose game no longer matches). Both are always arrays (empty on a MISSING week), built as `LinkedHashMap`s, and
  mirrored field for field in `api.ts` (`TradeLabEnteredElsewhere`, `TradeLabEnteredIgnored`). Names ride in the
  existing `Evaluation.pickupNames`. The week note prints "Also counted: your entered lock for X (25.0)." and "Ignored:
  your entered lock for X on Tue 11/24 no longer matches one of his games." each with a "Use Sleeper's" button that calls
  DELETE and then refreshes through the CR-01-safe path; the note row also shows when only an ignored entry exists.
  Ignored entries on bench players are not listed (they cannot be entered any more, per CR-03). Tests:
  `TradeLabTest.anEnteredStarterOnNoRowOfThisTradeIsNamed...`, `anEntryWhoseGameNoLongerMatchesIsListedAsIgnored...`,
  `EnteredLockMvcIT.anEntryWhoseGameNoLongerMatches...`, and two vitest cases for the note text and the clear buttons.
- **CR-05.** No code, as agreed. Whoever merges 077 renumbers its V52 past V54.
- **CR-06 (fixed).** Added `anAddJustAfterMidnightUtcStillCountsAsThePreviousEasternDay` (add at 2026-11-24T03:00Z keeps
  the 11/23 game). The convenience `TradeLab.Inputs` constructor is removed; every test call site passes
  `enteredLocks` and `weekGames` explicitly, and the `with` / `basketball` helpers carry the base inputs' values.
- **Extra.** "Sleeper had X" is hidden when X equals the entered points (`EnteredTags` takes the points); vitest
  `does not print Sleeper had X when X equals the entered points`.

Not run: a browser check of the new note lines and buttons, and the full backend suite (only the three requested
filters were run).
