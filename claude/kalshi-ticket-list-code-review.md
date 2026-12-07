# Bug-hunting code review: Kalshi detector hardening + "bet history" news list

**Date**: 2026-12-07 · **Reviewer**: bug-hunting code review pass (not a style review)
**Read**: AGENTS.md, claude/lessons.md (#73, #74 and the general classes), claude/kalshi-ticket-list.md,
claude/kalshi-what-if-bets.md context, the uncommitted diff in worktree `kalshi-stale-watch` (RefusalBackoff.java,
EspnNbaClient.java, KalshiNewsDetector.java, api.ts, kalshiNight.ts, kalshiBets.ts, AdminKalshi.tsx, styles.css, the new
tests), plus the code they meet: `markState`, `eventDirection`, `buildGroups` (KalshiTimeline.tsx), `eventBet`/`nightBets`,
`KalshiRepository.News.subjectOf`, the old note format in 3cab2d3, `KalshiClient.now()`.

**What I ran** (nothing in the project was changed except this file; two scratch tests were created and deleted):
- `cd web && npx vitest run src/kalshi src/pages/AdminKalshi`: **4 files, 68 passed, 0 skipped, 0 failed**.
- `cd web && npx tsc -b`: exit 0.
- `cd backend && ./gradlew test --tests 'com.ballknowers.draftsim.kalshi.*' --rerun`: BUILD SUCCESSFUL, **86 tests, 0
  skipped, 0 failures** (summed from the 9 kalshi TEST-*.xml files). The first run without `--rerun` was UP-TO-DATE; the
  forced rerun is the one counted. No kalshi test touches Postgres, so the skip count says nothing about the DB here.
- Scratch Vitest (deleted): `markState`/`listCategory`/`resultKind`/`nightBets` on a re-analyzing bet, on a bet whose
  lines cancel, and `noteFacts` on four notes. Output quoted under CR-01, CR-06, CR-08.
- Scratch JUnit (deleted): a real `EspnNbaClient` against a local server answering 502 on `/news` and 200 on
  `/scoreboard`. Output quoted under CR-03.

**VERIFIED** = reproduced by running something. **REASONED** = from reading the code only.

## Summary
| ID | Sev | Area | One line |
|---|---|---|---|
| CR-01 | MEDIUM | list counts | A re-analyzing (or failed re-run) bet counts as a Bet in the night and game totals but as "Not analyzed" in the filter and badge |
| CR-02 | MEDIUM | list focus | Under the Bets / No bet / Not analyzed filter, Run again or a finished Analyze removes the row the user is on and drops focus to `<body>` |
| CR-03 | MEDIUM | backoff | One shared backoff: a 5xx from `/news` or `/injuries` (page-only calls) blocks the detector's scoreboard for 30 s to 15 min |
| CR-04 | MEDIUM | backoff | Blocked calls throw even when a recent games map is cached, so every blocked tick fails instead of running on the last good games |
| CR-05 | MEDIUM | repeat bursts | Nesting is not "the rule skipReason uses": anchored vs chained, settings window vs report window, and computed over filtered rows |
| CR-06 | LOW | row badge | Strict `> 0` on a float sum: lines that cancel give "Won" with a hero of "$0.00" |
| CR-07 | LOW | delete | A failed Delete is stored as the row's analysis error, so the row flips to "Couldn't read" / Try again and into Not analyzed |
| CR-08 | LOW | noteFacts | An ESPN comment with a line break loses the ESPN tag (`.` and `$` stop at the newline) |
| CR-09 | LOW | detector status | `stop()` keeps `failingSince`/`failedChecks`; after Resume the alert can claim days of failure that include the paused time |
| CR-10 | LOW | alert clock | The alert subtracts a Kalshi-corrected server instant from the browser's raw `Date.now()`; the page has the offset and doesn't use it |
| CR-11 | LOW | backoff | Timeouts / connection resets (an IP blackhole rather than a 403) never back off; concurrent in-flight 403s double-count |
| CR-12 | LOW | tests | No test covers a bet in analyzing/error state, filter counts vs rendered rows, or nesting; the spec's acceptance asked for the second |

Checked and fine: `api.ts` `KalshiDetectorStatus` matches the `Status` record field for field (`lastOkAt`, `failingSince`
as `string | null`, `failedChecks` long → `number`); `won + lost + even === soldEvents` holds by construction
(if/else-if/else); By game and Newest first both render every `shown` row (buildGroups puts every event in a group:
`unknown`/`none` keys; anchors + repeats partition the group); `noteFacts` parses both real detector formats
(new: `Auto: X props down: 8 of 18 repriced (...)`, old 3cab2d3: `Auto: 8 of 18 X props repriced`) with and without the
ESPN suffix; `succeeded()` before `readTree` means a parse error does not leave the backoff armed; 404 neither arms nor
resets it; the log line now repeats about twice per backoff cycle (the blocked message carries the count and `until`,
so it changes every cycle), so ~8 lines an hour at the 15 min cap, not 360; the styles guard test reads `styles.css`
through `node:fs`, not `?raw` (lesson on Vitest CSS stubs respected).

## Findings

### CR-01 (MEDIUM, VERIFIED) - one event, two answers: Bet in the totals, "Not analyzed" in the filter and badge
**Where**: `web/src/kalshiNight.ts` `listCategory` (state `analyzing`/`error` → `'todo'` regardless of `bet`) and
`resultKind` (state checked before the bet); `AdminKalshi.tsx:1562-1567` builds `bets[id]` from `reports[id].report`
whenever a report exists; `fetchOne` (`:1447`) and `patch` keep the old `report` while `loading: true`, and keep it after
a failed re-run with `error` set; `markState` returns `'error'` / `'analyzing'` before looking at the report.
**What happens**: press Run again on a won bet, or press "Work out all N events" on a night that is already worked out.
While it runs, every re-run event is still in `night$` ("staked on 8 bets", "5 won") and in each game's subtotal
("3 bets · if sold +$24.10"), but the filter strip says `Bets 0 · Not analyzed 8`, the rows say "Reading", and the
group line can say "3 bets · ... · 3 not analyzed" for the same three rows. A re-run that fails leaves this state
permanently: "Couldn't read" + Try again on the row, counted as Not analyzed, while its old P&L is still in the night total.
**Reproduced**: `markState({report, loading: true})` → `analyzing`; `listCategory` → `todo`; `resultKind` → `analyzing`;
`nightBets([b])` → `bets 1, soldWins 1`. With `error` set and the report kept: `error / todo / error`.
**Fix** (pick one rule and apply it in both places): either (a) categorize by the data: in `listCategory`, return the
bet's category whenever `bet` is non-null and only fall back to `'todo'` when there is no report; in `resultKind`, show the
previous result with a "Reading"/"Couldn't read" pill beside it rather than instead of it; or (b) build `bets` only from
entries that are neither loading nor errored, so the night/game totals drop the event too. (a) matches the spec's "Older
settings" treatment (show the result, add a pill) and keeps rows from jumping filters.
**Test**: a NewsList-level or pure test: one analyzed bet with `loading: true` must land in the same bucket in
`listCategory` as in `nightBets`; same with `error` set and a report present.

### CR-02 (MEDIUM, REASONED) - rows leave the active filter under the user, and focus goes to `<body>`
**Where**: `AdminKalshi.tsx:1600` (`shown` filters by `categories`), EventRow focus effect `:1185-1190`, ticket footer
`:1281-1284`.
**What happens**: with "Bets" on, open a ticket and press Run again: the state becomes `analyzing` → `'todo'` (CR-01), the
row and its open ticket vanish at once, and the focused button unmounts. With "Not analyzed" on, press Analyze: focus is
moved to the chevron (good), then when the report lands the row becomes `bet`/`nobet` and disappears, taking focus with it.
The Delete path already solves this (`pendingFocus`), the analyze path doesn't. Same with "No bet" + Run again.
**Fix**: keep a `sticky` set of ids the user acted on while a filter is active (add on Analyze/Run again/toggle open,
clear when the filter changes) and include them in `shown`; or, minimally, fix CR-01 (a) so Run again doesn't change the
category, and for the Not-analyzed case move focus to the next visible row's chevron (reuse `pendingFocus` with
`visibleIds`) when a row leaves the filter.
**Test**: render the list with filter Bets, click Run again in an open ticket, assert the row is still present and
`document.activeElement` is inside it.

### CR-03 (MEDIUM, VERIFIED) - a page-only endpoint's outage blocks the detector
**Where**: `EspnNbaClient.java:58-59` (one `RefusalBackoff` for every path), `:227` (any 5xx arms it).
**What happens**: `/news` and `/injuries` are called by the page's context (`KalshiContext`) and `/injuries` by the
detector only for a label. When ESPN's news endpoint has a 5xx blip (a different backend from the scoreboard), the next
detector tick's `games()` is refused locally for 30 s, then 60 s, 120 s ... up to 15 min if the page keeps hitting the
flaky endpoint every 30 s refresh. That is three-plus missed ticks for a burst detector whose window is seconds, caused
by an endpoint it doesn't need. The comment's premise ("one refused endpoint means the host is refusing us") holds for
403/429, not for 5xx.
**Reproduced**: local server, 502 on `/news`, 200 on `/scoreboard`:
`headlines: ESPN answered 502 for /news?limit=50` then
`games: ESPN answered 502 1 time; not asking again until 2026-12-07T20:22:07.549899900Z` (no request sent).
**Fix**: keep the host-wide backoff for 403/429 only; back 5xx off per path (a `Map<String, RefusalBackoff>` keyed by the
path without the query, or simply don't count 5xx at all, since 5xx is not "stop asking us"). Also consider exempting the
detector's scoreboard read from a backoff armed by a page call.
**Test**: the scratch case above as a real test: 5xx on `/news` must not stop `games()` from sending a request.

### CR-04 (MEDIUM, REASONED) - blocked ticks don't fall back to cached games
**Where**: `EspnNbaClient.games` `:95-105`; `get` throws before the request when blocked.
**What happens**: the games map (tip times and `pre/in/post`) has a 60 s cache. During any backoff (30 s to 15 min) the
cache expires and every tick throws, so the detector watches nothing even though the games it read 61 s ago are still
right (tip times don't move; `pre` → `in` changes at most once per game). That turns a 30 s refusal into the same
"no news is logged" outcome the hardening is meant to make visible, rather than reduce. Fail-closed matters for the
`pre`-game check, so a stale map must not be used for long.
**Fix**: in `games()`, when `get` throws and a cached map exists younger than a bounded age (say 10 min), return it and
treat any game whose `tip` is at or before `now` as not pre-game (that keeps fail-closed: a stale `pre` never watches a
game past tip). Surface it in Status ("using games from 7:12 PM") so the page doesn't claim a fresh check.
**Test**: refuse once after a successful `games()`, advance `now` 90 s, assert `games()` returns the old map without a
request and a game with `tip < now` reads as not pre-game.

### CR-05 (MEDIUM, REASONED) - repeat-burst nesting disagrees with skipReason, and moves with the filter
**Where**: nesting `AdminKalshi.tsx:1607-1623`; skipReason `:1553-1561`.
**What happens**, three separate divergences:
1. *Anchored vs chained.* Nesting measures from the first (anchor) event; skipReason finds any earlier event of the same
   subject within the window. Window 30 min, Lyles events at 7:00, 7:25, 7:50: skipReason skips 7:25 and 7:50 (7:50 is
   within 30 min of 7:25) and says "Lyles's bet from 7:25 PM is still open" although 7:25 had no bet; nesting puts 7:25
   under 7:00 but renders 7:50 as a full row (50 min from the anchor), a full-size "Skipped" row that looks like a new
   news event. (The "bet from 7:25 still open" text is a pre-existing skipReason bug: it should look only at earlier
   events that actually got a bet.)
2. *Which window.* Nesting uses `settings.windowMinutes` (the input box); skipReason uses `r.windowMinutes` (the report's).
   Change the box from 30 to 10 without re-running: rows re-nest while badges still say Skipped, or the reverse.
3. *Filtered input.* `buildGroups(shown, ...)` nests over the filtered rows. Under "No bet", the 7:00 anchor (a bet) is
   hidden, so 7:25 becomes an anchor and 7:50 nests under 7:25: a different parent than under All. If nesting were
   computed on all rows, a repeat whose anchor is filtered out would render slim with no team or name, so that case needs
   handling too.
**Fix**: compute one `repeatOf: Record<id, anchorId | null>` per night from `nightNews` (not `shown`), with the same rule
skipReason uses, and make skipReason read it (or vice versa) so one function decides both. Use one window (the report's
when it exists, else settings). In the render, render a row with `repeat` true only if its anchor is in `shown`;
otherwise render it full-size.
**Test**: three same-player events at 0/25/50 min with window 30: assert nesting and skip agree for each, and that
filter "No bet" doesn't change which anchor a visible repeat sits under.

### CR-06 (LOW, VERIFIED) - "Won" with a hero of $0.00
**Where**: `kalshiNight.ts` `resultKind` last line; `kalshiBets.ts` `nightBets` (`> 0` / `< 0`); `signed` in
AdminKalshi.tsx (`v > 0.004`).
**What happens**: `soldPnl` is a float sum over lines with fractional contracts. Lines worth +0.1, +0.2, −0.3 sum to
5.55e-17: `resultKind` → `won`, nightBets counts a win and no even, and the hero prints `$0.00` next to a green Won. Any
|pnl| < $0.005 does the same. Rare in practice (fees are rounded per trade, contracts are fractional), but the comment
"strict comparisons, the same ones nightBets counts with" means both are wrong together.
**Reproduced**: `bet([0.1, 0.2, -0.3])` → `soldPnl 5.551115123125783e-17, kind won, soldWins 1, soldEven 0`.
**Fix**: compare the cent-rounded value in both places (`const c = Math.round(pnl * 100)`; won `c > 0`, lost `c < 0`,
even `c === 0`), one shared helper so they can't drift.
**Test**: the case above → `even` in both `resultKind` and `nightBets`.

### CR-07 (LOW, REASONED) - a failed Delete reads as a failed analysis
**Where**: `AdminKalshi.tsx:1525-1527` `patch(item.id, { error })`; `markState` puts `error` first.
**What happens**: a network error on Delete sets the row's `error`, so an analyzed Won row turns into "Couldn't read" +
Try again, moves to Not analyzed, and the error appears in the ticket where the report was (`:1279`). Previously the error
showed as text; now it rewrites the result slot and the category.
**Fix**: keep delete errors in their own state (`deleteError` per id, shown beside the Delete button) instead of the
analysis entry.

### CR-08 (LOW, VERIFIED) - noteFacts drops a multi-line ESPN comment
**Where**: `kalshiNight.ts` `noteFacts`, `/\. ESPN: (.+)$/`.
**What happens**: `.` does not match `\n` and `$` is end of input without the `m` flag, so an ESPN `shortComment` with a
line break returns `espn: null` and the row loses its ESPN tag (the counts still parse).
**Reproduced**: `...pulled). ESPN: Out (Lyles will miss.\nHe is out.)` → `{"moved":8,"of":18,"espn":null}`.
**Fix**: `/\. ESPN: ([\s\S]+)$/`, and collapse whitespace in the tag.

### CR-09 (LOW, REASONED) - pause doesn't reset the failure run
**Where**: `KalshiNewsDetector.stop()` `:92-99`.
**What happens**: failing since Dec 3, paused Dec 4, resumed Dec 7; if the first tick after Resume fails, the alert says
"has not worked for 4 days" with `failedChecks` carried over. The paused days weren't failures. (The panel's "Check
failed" pill while paused is pre-existing.)
**Fix**: in `stop()` (or `start()`), clear `failingSince` and `failedChecks` (keep `lastOkAt`, it stays true).

### CR-10 (LOW, REASONED) - alert time math mixes clocks
**Where**: `AdminKalshi.tsx:2073` `nowMs={Date.now()}`; `failingSince` comes from `kalshi.now()` (`Instant.now() + Kalshi
offset`).
**What happens**: the page already corrects for a skewed local clock (`kalshiNowMs`, "the machine clock has been 99
minutes off before"), the alert doesn't. On a dev machine 99 min ahead, a 10 s failure is shown at once as "has not worked
for 1 hour"; 99 min behind, a real failure stays hidden for 1h41. In prod (Railway clock fine, browser fine) it is right.
**Fix**: pass `Date.now() + (status.kalshiClockOffsetSeconds ?? 0) * 1000`, the same expression NewsList uses. (Note
`minutesText` also rounds 59.5 min to "1 hour" and 90 min to "2 hours"; cosmetic.)

### CR-11 (LOW, REASONED) - backoff blind spots
**Where**: `EspnNbaClient.get`, `RefusalBackoff.refused`.
- A timeout or connection reset (`HttpTimeoutException`, `ConnectException`) is an `IOException` from `send`, never
  reaches `isRefusal`, and the detector keeps opening 15 s connections every 10 s. If prod's block ever becomes a drop
  rather than a 403, the hammering is back.
- Requests already in flight when the first 403 lands each call `refused()`, so the page's context read plus a detector
  tick turn one refusal into "2 times in a row" and a 60 s wait. A 200 from an older in-flight request also resets a
  fresh block. Harmless at this scale.
**Fix**: count connect/timeout failures as refusals (catch around `send`); optionally ignore `refused()` when `now` is
already before `until`.

### CR-12 (LOW) - test gaps that hid CR-01/02/05
- `listCategory` / `resultKind` tests only use `null` bets for `analyzing`/`error`, the exact case that hides CR-01.
- The spec's acceptance item "Filter counts equal the rows rendered" has no test; `NewsList` is not exported or rendered
  in any test.
- Repeat nesting has no test at all.
- `RefusalBackoffTest.espnClientStopsAskingAfterARefusal` passes `now + 10 s` to `games()`, but `get()` reads
  `Instant.now()`, not the passed `now`, so the test is checking the wall clock, not the 10 s step. It passes because
  the real step is well under 30 s; pass a `Clock` (or `now`) into `get` if the timing matters.
