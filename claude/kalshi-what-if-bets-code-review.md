# Bug-hunting code review: Kalshi "If we'd bet on the news" (what-if bets)

**Date**: 2026-12-07 · **Reviewer**: bug-hunting code review pass (not a style review)

**Read**: the uncommitted diff in worktree `kalshi-stale-watch` (on fff4787): `AdminKalshiController`, `KalshiClient`,
`KalshiService`, `StaleAnalysis`, `StaleAnalysisTest`, `web/src/api.ts`, `web/src/pages/AdminKalshi.tsx`, `styles.css`,
`kalshiNight.test.ts`, the new `web/src/kalshiBets.ts` and `kalshiBets.test.ts`. Also read the code they sit on:
`StaleAnalysis.fromCandles/fromQuotes`, `KalshiService.report/moveSource/row`, `KalshiClient.get/dollars/ohlc`,
`KalshiRepository.News.subjectOf`, `KalshiRateLimiter`'s priority contract, and `NewsList`'s report and refresh effects.

**What I ran** (nothing in the project was changed except this file; one scratch Vitest file was created under
`web/src/__scratch_cr/` and deleted straight after):
- `./gradlew.bat test --tests "com.ballknowers.draftsim.kalshi.*"`: BUILD SUCCESSFUL, the test task was UP-TO-DATE (an
  earlier run on identical inputs). Results from `build/test-results`: 8 classes, **82 tests, 0 skipped, 0 failures**
  (StaleAnalysisTest 22). None of these are DB integration tests, so Postgres was not involved.
- `npx tsc -b`: clean. `npx vitest run src/kalshi src/components/Kalshi`: **4 files, 64 tests passed**.
- Read-only `psql` against the verification DB on :5434 (ticker lengths, events per night, repeated auto events).
- `curl` against the running backend on :8190 (no admin token, so read-only, and it never reached the controller) with
  long `tickers` query strings.
- About 8 public `GET /markets?tickers=...` calls to Kalshi (one came back 429; I backed off).
- Did not stop or restart anything on :8190 / :5434.

**VERIFIED** = reproduced by running something. **REASONED** = from reading the code only.

## Summary

| ID | Sev | Area | One line |
|---|---|---|---|
| CR-01 | HIGH | kalshiBets.ts P&L | A line with "nothing to sell into" is the line that lost everything, and it is left out: event P&L shows a profit on a losing bet; night total drops the event and says "windows still open" |
| CR-02 | HIGH | settlements URL | A batch of 200 tickers on a GET query string goes over Tomcat's 8 KB header limit: HTTP 400, every held result stays "pending" |
| CR-03 | MEDIUM | side choice | An event with no player (manual log) bets one side on every teammate's points line, though a star's absence moves teammates the opposite way |
| CR-04 | MEDIUM | settlements load | Settlement reads go in the limiter's priority lane, and the effect re-asks every unsettled ticker on each report arrival and every 30 s |
| CR-05 | MEDIUM | night totals | The detector logs the same player again about 30 min later; both events bet the same markets, so "won X of Y" counts one outcome twice |
| CR-06 | LOW | labels | "No price for that moment yet" and "none pointed one way" shown where the real reason is the reaction time falling outside the window |
| CR-07 | LOW | entryFromCandles | At the window's last minute the containing candle is past the fetched range, so a carried close is labelled "worst price that minute" |
| CR-08 | LOW | stake input | Clearing the stake field snaps it to 1, so typing "250" over a cleared field gives 1250 |
| CR-09 | LOW | tests | No test pins the exact candle boundary, the unsellable exit, or a NO bet held to a NO settlement |

Checked and clean (no finding): side signs for every price (a NO bought at `1 − bid` sells at `1 − exitAsk` and is paid
`1 − value`; the existing test "a NO bought at the stale bid and sold after the drop makes money" covers the sold path);
the fee formula and the round-up-to-the-cent; NaN/Infinity (stake clamped to at least 1, price limited to the open
interval (0,1), exit price > 0); candle containment `(end − 60, end]` (`endTs - 60 < at <= endTs`, correct including
`at == endTs`); carried closes when Kalshi omits a side or a minute; Java records vs `api.ts` (`MarketRow` +4 fields,
`EntryQuote`, `Settlement`; `Settlement.finalized()` is not a bean getter, so Jackson does not emit it, and the TS type
omits it, which is right); Kalshi's `tickers` query (comma sent as `%2C`, accepted; 50 and 100 tickers return all
markets, status `finalized`, `settlement_value_dollars` present, `settlement_value` null, so `dollars()` reads the right
field); admin gate (the new route answers 403 with no token, VERIFIED); reports cached before this change (the
`reportCache` is in memory and a deploy restarts the JVM, so no pre-change report can be served; open windows are
never cached, and the front end reads `r.entries ?? []`).

## Findings

### CR-01 (HIGH, VERIFIED) - "Nothing to sell into" means the line is worth about zero, and it is dropped from the P&L

**Where**: `web/src/kalshiBets.ts` `eventBet` (`soldAt = exitPrice != null && exitPrice > 0 ? exitPrice : null`, then
`soldPnl` sums only `sold` lines); `nightBets` (`if (b.soldPnl != null && b.linesSold === b.lines.length)`);
`AdminKalshi.tsx` EventRow `<Mini value={signed(bet.soldPnl)} label="sold N min after">` and the night panel's
`'windows still open'` fallback.

**What happens**: `KalshiClient` maps Kalshi's "no bid" (0.00) and "no ask" (1.00) to null. So a YES line whose
`exitBid` is null is a line where nobody will pay anything for YES: the YES you hold is worth about 0. A NO line whose
`exitAsk` is null is one where YES is near certain: your NO is worth about 0. These are exactly the bets that went
wrong. The code treats them as "couldn't be sold" and leaves them out:
- Per event, `soldPnl` is the sum over the lines that could be sold. The row's Mini shows it as a signed, green number
  with no "k of n lines" note (only the open BetTable footer has that note).
- Per night, the whole event is dropped from `soldEvents`/`soldPnl`, but its stake stays in `staked`. A reader dividing
  the two gets a return on a different set of bets.
- If every event has one such line, `soldEvents` is 0 and the panel says "windows still open", which is false.

**Reproduced** (scratch Vitest, stake $100, no fees): side YES; line A bought at 0.52, exit bid 0.70; line B bought at
0.52, exit `bid: null, ask: 0.03`. `eventBet` returns `soldPnl = +17.31, linesSold 1 of 2`. Marked at zero, B loses its
whole $50 slice, so the event is really about −$32.69. The row shows **+$17.31** in green. With a second event whose
lines are all like B, `nightBets` returns `soldEvents 0, soldPnl 0, staked 200`, and the panel prints "–" with
"windows still open".

This is survivorship bias, pointed at the page's headline question (would we have made money?).

**Fix**: when the window has closed and the side you would sell into is empty, value the line at 0 (it is the
honest worst case, and it is what the quote says) and count it as sold, with its own flag (`soldAt: 0`,
`unsellable: true`), shown as "no buyers: marked at 0¢". Keep `soldPnl: null` only for `exitAfterSeconds == null` (window
open). If you'd rather not mark to zero, then at least (a) show "k of n lines" on the row Mini whenever
`linesSold < lines.length`, (b) give the night panel a count of events left out of the sold total and their stake, and
(c) fix the fallback text so it does not say "windows still open" when they are closed.

**Regression test**: in `kalshiBets.test.ts`, a YES event with one line at `exitBid: null` must have a negative
`soldPnl` equal to the other line's P&L minus that line's full slice; `nightBets` must count it in `soldEvents`. Same
for NO with `exitAsk: null`.

### CR-02 (HIGH, VERIFIED) - 200 tickers on the query string go over the 8 KB request-header limit

**Where**: `AdminKalshi.tsx` settlements effect (`for (let i = 0; i < tickers.length; i += 200)`),
`api.ts getKalshiSettlements` (GET with `?tickers=` joined and `encodeURIComponent`-ed), and
`AdminKalshiController.MAX_SETTLEMENT_TICKERS = 200`.

**What happens**: real tickers average 36.7 chars and reach 42 (`kalshi_news_market` on :5434, 2,296 rows). Each
comma becomes `%2C`. 200 tickers is about 8.0 to 8.4 KB of query string alone. Spring Boot's embedded Tomcat caps the
request line plus headers at 8 KB (`server.max-http-request-header-size`, not overridden in `application.yml`), so
Tomcat answers 400 before the controller runs. `Promise.all` then rejects, no settlement is stored, and every held
result on the page stays "pending" with "Couldn't read Kalshi's settlements". The 30 s refresh repeats the same failure.

**Reproduced**: against :8190, the 200 longest real tickers (8,422 chars encoded) give **400**; 80 tickers give 403
(the admin gate, i.e. the request was parsed). The night of 2026-11-30 in that DB has 21 events and 540 distinct stored
tickers. Each report is scoped to one player, but a night with 10 to 15 analyzed events is already near or over 200.
The real browser also adds the admin-token header, cookies and the user agent to the same 8 KB, so the limit is lower
than in my curl.

**Fix**: make it `POST /api/admin/kalshi/settlements` with a JSON body `{ "tickers": [...] }` (keep the 200 cap and the
regex), or keep GET and batch at 50 in the front end (about 2.2 KB). POST is the better fix, because the cap then
stops depending on ticker length.

**Regression test**: a controller/MockMvc test that sends 200 tickers of 42 chars and expects 200; a Vitest test that
`getKalshiSettlements` is called with batches whose encoded URL stays under 4 KB (if GET is kept).

### CR-03 (MEDIUM, REASONED) - A no-player event bets the same side on all teammates

**Where**: `kalshiBets.ts` `sideOf` + `eventBet` (one side for every quoted line); scoping in
`KalshiService.report` (`labelMatches(m.label(), effectivePlayer)` with `effectivePlayer == null` keeps every
`KXNBAPTS` line for the team).

**What happens**: a manual event logged with a team and no player (the form allows it; the 3 manual events in the
:5434 DB have none) gets a report over the whole team's points lines, up to 80 of them. When a star is ruled out, his
lines fall and his teammates' lines rise. `sideOf` takes the majority (often the teammates, since there are more of
them), and `eventBet` then buys that side on every line, including the star's. Some lines are bet on purpose in the
direction the market went against. Auto events are fine: `subjectOf` reads the player from the note.

**Fix**: decide the side per player (group rows by the player part of the label or ticker), or don't bet an event that
has no subject. The latter is simpler: `side: null` with the reason "no player named", shown in BetTable.

**Regression test**: a report with one player's lines going down and two teammates' lines going up, and no subject:
either no bet, or NO on the first player's lines and YES on the teammates'.

### CR-04 (MEDIUM, REASONED) - Settlement reads use the priority lane and are re-asked far more often than they change

**Where**: `KalshiClient.settlements` calls `get("/markets", q)`, which is `priority = true`. The front-end effect
depends on `unsettledKey` and `contextRefresh`.

**What happens**: `KalshiRateLimiter`'s javadoc says priority is for the detector and poller reads "which are what
game-night alerting depends on", and that "Priority calls are rare". Settlement lookups are neither. On the current
night nothing is finalized until the games end, so:
- During "Work out all N events", every report that lands changes `unsettledKey`. That aborts the previous browser
  fetch (the server request keeps running) and re-asks **all** unsettled tickers. With 21 events of about 15 lines,
  that is about 21 requests × up to 7 Kalshi calls each, all in the priority lane. Report candle/trade reads yield to
  queued priority calls, so this slows the very analysis that triggered it.
- After that, `contextRefresh` re-asks everything every 30 s (15 s while the poller runs, since `news` is reloaded on
  that interval) until the games are final.

**Fix**: add a `settlements(list)` overload that calls `get(path, q, false)`. In the front end, only ask once a market
can have settled: skip tickers from tonight's events until their game has started plus about 3 hours (or simply don't
include `contextRefresh` and re-ask on a slower timer, 5 min), and debounce the key change during `analyseAll` (ask
once `busy` goes false).

**Regression test**: a `KalshiClient` test with a recording limiter asserting settlements use the non-priority lane.

### CR-05 (MEDIUM, VERIFIED data / REASONED effect) - Repeat auto events for one player are counted as separate bets

**Where**: `nightBets` sums every event; `eventBet` bets every quoted line of each.

**What happens**: in the :5434 DB, five players got a second auto event 1,750 to 1,904 s after the first
(Achiuwa 7/18, Poole 5/17, Bey 6/15, Queen 8/21, Watford 4/20; events 4 and 20 share 102 stored tickers). That is the
detector firing again on the same, still-moving story. With the default 30-minute window, each gets its own stake on
the same markets. Held to settlement, both bets ride one outcome, so "won X of Y bets" counts one result twice and the
dollar total doubles that player's exposure. The page presents these as independent bets.

**Fix**: in `nightBets`, treat a later event about the same subject whose news time is within the earlier event's
window as the same bet (skip it, or show it as "repeat of #id, not counted"). At minimum, say on the panel how many
events share a player with an earlier event.

**Regression test**: two events with the same subject 25 minutes apart produce one counted bet.

### CR-06 (LOW, REASONED) - Wrong reason text when the reaction time falls outside the window

**Where**: `KalshiService.withBets` skips `d` when `newsTs + d > windowEnd`; the front end counts those lines as
`noEntry` ("no price for that moment yet") and, if no event has lines, says "None of the analyzed events pointed one
way clearly enough to bet".

**What happens**: with a window of 1 to 4 minutes (the API accepts 1 to 180) and reaction 300 s, there will never be a
price, and the events did have a side. Same for a 5-minute reaction on an event under 5 minutes old: `bets === 0`
is reported as "no direction".

**Fix**: send the window in the text ("the 5-minute reaction is past this report's 3-minute window"), and branch the
night lede on `noSide` vs no lines.

### CR-07 (LOW, REASONED) - The last-minute entry is a carried close, labelled as the worst price

**Where**: `StaleAnalysis.entryFromCandles`; candles are fetched only up to `windowEnd`.

**What happens**: when `newsTs + d` falls in the minute that ends after `windowEnd` (reaction 300 s with a 5-minute
window, news not on a minute boundary), the containing candle is outside the fetched range, `containing` stays null and
the entry is the previous close. The table still says "worst price that minute". The same happens for the current
minute while the window is open, if Kalshi has not yet published that candle.

**Fix**: fetch candles to `windowEnd + 60`, or return a flag when no containing candle was found and show "last price
before that minute" instead.

### CR-08 (LOW, REASONED) - Stake input snaps to 1 while typing

**Where**: `AdminKalshi.tsx` stake `onChange` (`Math.max(1, Number(e.target.value) || 1)`).

**What happens**: backspacing to empty sets 1 at once; typing "250" then gives "1250". **Fix**: keep the raw string in
state and clamp on blur (or when computing).

### CR-09 (LOW) - Test gaps that hid CR-01 and would hide a boundary slip

No test for: an entry at exactly a candle's `endTs` (`at == endTs` must use that candle) and at `endTs - 60` (must use
the next one); `exitBid`/`exitAsk` null after a closed window (CR-01); a NO bet held to a `result: 'no'` settlement
(value 0 → NO paid $1, must be a profit); a settlement with status `finalized` being not re-asked. Add these to
`StaleAnalysisTest` and `kalshiBets.test.ts`.

## Note to the parent session

2 HIGH, 3 MEDIUM, 4 LOW. CR-01 is a lesson for `claude/lessons.md`: **a null quote after a mapping like
`bidOrNull`/`askOrNull` is not "unknown", it often means "worth nothing", and dropping those rows from a P&L is
survivorship bias that flips a loss into a gain.** CR-02 is also a recurring class: a GET with a list in the query
string has a size limit nobody tests (8 KB in Tomcat), which only shows with real data volumes.
