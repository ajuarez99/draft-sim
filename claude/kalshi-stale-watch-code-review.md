# Bug-hunting code review: Kalshi stale-prop watcher (admin page)

**Date**: 2026-11-30 · **Reviewer**: bug-hunting code review pass (not a style review)
**Read**: `AGENTS.md`, `claude/lessons.md` (headings and relevant entries), `claude/kalshi-stale-watch.md`, every file under
`backend/src/main/java/com/ballknowers/draftsim/kalshi/`, `V52__kalshi_stale_watch.sql`, `StaleAnalysisTest.java`,
`web/src/pages/AdminKalshi.tsx`, and the diffs to `web/src/api.ts`, `App.tsx`, `analytics.ts`, `usage-vocabulary.json`.
**What I ran** (nothing in the project was changed except this file):
- `./gradlew.bat test --tests "com.ballknowers.draftsim.kalshi.*"`: StaleAnalysisTest 10 tests, 0 skipped, 0 failed. No
  integration test touches the new SQL. The full backend suite was not run.
- `npx tsc -b` in `web`: exit 0.
- Two scratch Java mains compiled against `backend/build/classes/java/main` with the Gradle JDK 21, calling
  `StaleAnalysis.fromCandles` and `StaleAnalysis.fills` (in the scratchpad, not the project). Outputs are quoted below.
- Read-only GETs against Kalshi's public API (markets, candlesticks, trades, a settled market) and against the running
  backend on :8190 (`/status`, `/news`, `/news/1/report?allSeries=true`). I did not touch the poller or delete news.
- `curl -I` Date headers from Kalshi and Google against this machine's clock.

**VERIFIED** = reproduced by running something. **REASONED** = from reading the code only.

## Summary

| ID | Sev | Area | One line |
|---|---|---|---|
| CR-01 | HIGH | StaleAnalysis | Kalshi's "no quote" values (bid 0.00, ask 1.00) are used as prices. A pulled ask flips the edge sign, and an empty pre-news bid makes fake stale fills |
| CR-02 | HIGH | Candles window | Candles exist only for minutes when something changed, so a market whose quote sat for more than 30 min before the news reads "no quote", which drops the quiet markets the tool is looking for |
| CR-03 | HIGH (env) | Clock | This machine's clock is 99 min behind real time. Every "now" news stamp and every poller row is 99 min early against Kalshi's timestamps |
| CR-04 | MEDIUM | Service / poller | Seconds resolution is used without checking that the poller actually covered the window. A gap (stopped, restarted, failing) gives a fake "exact" delay or a false "no move" |
| CR-05 | MEDIUM | Report cache | A closed-window report is cached for good even when rows failed with a transient Kalshi error |
| CR-06 | MEDIUM | Summary | Markets that never moved still add their at-the-quote trades to "contracts filled at the stale quote" and to the edge and fee totals |
| CR-07 | MEDIUM | Status / DB | `/status` runs `count(*)` on `kalshi_quote` every 15 s while the poller runs, on a table sized at millions of rows, in the shared Postgres |
| CR-08 | LOW | Cap ordering | With all series and no player, the 80-market cap keeps 3PT/AST/BLK/PRA and drops points first |
| CR-09 | LOW | Seconds blind spot | The news time is truncated to whole seconds, so a quote row in `(newsTs, newsTs+1s)` is in neither `pre` nor `after` |
| CR-10 | LOW | Edge definition | Post-move mid is read at the first move of 3¢ or more, which understates the repricing |
| CR-11 | LOW | Market snapshot | A backdated news item, or the empty-snapshot fallback, uses the markets open *now*, which can be a different game |
| CR-12 | LOW | Error mapping | A DB or parse error inside `analyse` comes back as 502 `kalshi_unavailable` |
| CR-13 | LOW | Poller | Small stop/start races, and the prune runs on the request thread while holding the monitor |
| CR-14 | LOW | Tests | No test covers the sentinel values, sparse candles, or `KalshiService.analyse` choosing a source |

Checked and clean (VERIFIED unless noted):
- **Side logic.** In 1000 live trades `taker_side` was always equal to `taker_outcome_side`. The only combinations were
  (`yes`,`yes`,book `bid`) and (`no`,`no`,book `ask`), so `taker_side=yes` means YES was bought. Checking a yes-taker
  against the old ask and a no-taker against the old yes-bid is right.
- **Edge sign** (`mid − p` for YES, `p − mid` for NO) is right when the mid is real. The existing ordering test pins it.
- **Delay bounds** `(max(0, endTs−60−news), endTs−news]` and the news-minute flag are right for a candle covering
  `(endTs−60, endTs]` (REASONED).
- **Records against `api.ts`.** Status (11 fields), the status body (10), Game, Prop (9), News (5), Logged, MarketRow
  (19), Summary (7) and Report (9) all match field for field. Instants serialize as ISO strings and BigDecimals as
  numbers (checked on the live `/status`).
- **No `Map.of`** on a response path: `body()` is a `LinkedHashMap`. Null `firstQuoteAt` on an empty table is fine.
- **`timestamptz` binds** use `OffsetDateTime` throughout, and the reads use `getObject(…, OffsetDateTime.class)`.
- **Lambdas.** `exec.submit(() -> analyse(m, …))` captures effectively-final values only.
- **Cache key prefix.** `"1|"` does not match `"11|…"`, so deleting news 1 leaves news 11's cache alone.

## Findings

### CR-01 (HIGH, VERIFIED): "no quote" values used as prices, so edge flips sign and stale fills are invented

**Where.** `KalshiClient.dollars`/`ohlc`/`parseMarket` (KalshiClient.java:147-166) pass the values through.
`StaleAnalysis.fromCandles` (:41-63), `reaches`, `fills` (:101-131) and the poller `Key` (KalshiPoller.java:69-77)
treat them as real prices.

**What Kalshi sends (live, 2026-11-30).** In the open points markets, 8 of 343 had `yes_bid_dollars "0.0000"` with
`yes_bid_size_fp "0.00"`, and 8 had `yes_ask_dollars "1.0000"` with `yes_ask_size_fp "0.00"`. Candles use the same
values. After Grant Williams 5+ traded through, its candles read `yes_ask {open,high,low,close} = 1.0000`. So 0.00 and
1.00 mean "nobody is quoting this side". They are not prices.

**What goes wrong.** The tool exists to watch what market makers do on news, and what they do is pull quotes. Three
cases:

1. **Sign flip (reproduced).** Bad news for a player. The ask is pulled first (it reads 1.00) while the bid is still
   0.69. A yes-taker lifted the stale 0.70 ask just after the news. That is the losing side, worth about 0.10 afterwards.
   ```
   Move[preBid=0.69, preAsk=0.70, moveTs=1080, delayLow=20, delayHigh=80, postBid=0.69, postAsk=1.00, ...]
   Fills[... staleContracts=100, staleTrades=1, staleCost=70.00, edgeEstimate=14.50, feeEstimate=1.47]
   ```
   The report shows **+$14.50**. The real figure is about **−$60**. The "mid" of 0.69/1.00 is 0.845.
2. **Understated edge (reproduced).** The bid is pulled to 0.00 and the ask stays at 0.70, so the mid is 0.35. A stale
   no-taker at 0.69 shows +$34 per 100 contracts where the real figure is about +$59.
3. **Invented stale fills (reproduced).** A longshot with no pre-news bid (0.00). A 0.01 bid appears after the news and
   a no-taker hits it. `near(0.01, 0.00)` is within tolerance, so the trade counts as 500 "stale" contracts with
   $495 stale cost and −$27.50 edge. The 0.00 to 0.03 bid appearing is also counted as a "move", so it goes into the
   median delay.

**Fix.**
- Normalise at parse time. In `parseMarket`, a bid of 0 (or bid size 0) becomes null, and an ask of 1 (or ask size 0)
  becomes null. In `ohlc`, map a bid of 0 to null and an ask of 1 to null for each value.
- Treat a side going null after the news as its own event (`quotePulled`) and not as a price move. Show it, but never
  feed it to the mid.
- In `fills`, require a non-null pre quote on the side being checked. That is already true once nulls flow through.
- Compute the post-move mid only from a candle (or quote) where both sides are real: the first one at or after the move,
  falling back to the last two-sided close in the window. If there is none, set edge to null and keep the existing
  "no post quote, no edge" behaviour.
- The poller `Key` should use the normalised values, so a pull and re-post round trip still writes rows.

**Regression tests.** The three cases above as `StaleAnalysisTest` methods: (a) an ask pulled to 1.00 must not make a
wrong-side yes fill's edge positive; (b) an empty pre-bid makes no stale no-fill; (c) a 0 to 0.03 bid appearing is not a
move.

### CR-02 (HIGH, VERIFIED): sparse candles, so a market quiet before the news reads "no quote"

**Where.** `KalshiService.analyse` (KalshiService.java:195, 207, 209-211) asks for candles from
`newsTs − windowMinutes*60`. `StaleAnalysis.fromCandles` returns null when no candle in that range ends before the news.

**What happens.** Kalshi's 1-minute candlesticks are not one per minute. They exist only for minutes when something
changed. On WILLIAMS2-5 the gaps between candles were 60 to 720 s. BKNJRANDLE30-35 had **zero** candles in an hour while
holding a resting 0.10 ask with 650 contracts. A market whose quote did not change for more than 30 minutes before the
news has no pre-news candle in the window, so the row says "no quote in the 30 minutes before the news" and is dropped
from every number. Those quiet markets, the bench players and alt lines, are the ones most likely to be stale.

**Reproduced on the running backend.** `GET /news/1/report?allSeries=true` (DET Thompson, `ts` 22:30:12Z) returned
`KXNBABLK-26NOV30DENDET-DETATHOMPSON9-3` with `problem: "no quote in the 30 minutes before the news"`. Kalshi's own
candles for that ticker:
- last pre-news candle at news −3672 s, bid 0.13 / ask 0.15;
- next candle at news +1008 s, still 0.13 / 0.15;
- a 2¢ bid move at +1308 s;
- the bid at 0.10, a 3¢ move, at +1608 s, inside the 30-minute window.

The correct row is pre 0.13/0.15 with a move at 1548-1608 s. Two other rows (AST-10, STL-3) in the same report show the
same symptom. The "markets moved N of M" headline and the median are computed without them.

**Fix.** Look for the pre-news quote further back than the analysis window. For example, request candles from
`newsTs − max(window, 6h)`. That is 360 + 30 candles, well under the per-request limit, and a second request
(`period_interval=60` over the prior day) can cover the rare case where even that is empty. Report "no quote" only when
the market had no candle at all since it opened. Keep `from` for the trades call unchanged. Also reword the problem
string: an empty pre-window means the quote was unchanged, not absent.

**Regression test.** `fromCandles` given a single pre-news candle at news −3600 s and a 3¢ move at +1608 s returns
pre = that candle's close and a delay range of 1548-1608 s. The service test should check the requested `from` reaches
back past the window.

### CR-03 (HIGH for anything run on this machine, VERIFIED): the server clock is 99 minutes behind Kalshi

At the same moment, `date -u` and the JVM (`/status` `lastPollAt`) read **23:21:41Z**, while Kalshi's and Google's
`Date` headers read **01:00:22Z (Dec 1)**. Kalshi's trades are stamped in real time: the newest WILLIAMS2-5 trades read
`2026-12-01T00:35:03Z`, which is in this machine's future.

**Consequences.**
- News logged "now" (`KalshiService.logNews`, `clock.instant()`) gets a timestamp 99 minutes early. News 1, logged
  around 00:09 real time, was stored as 22:30:12Z, so its report analysed a window that ended more than an hour before
  the news.
- Poller rows (`pollOnce`, `ts = clock.instant()`) are stamped 99 minutes early. In `analyse` they are then combined
  with Kalshi-stamped trades (`client.trades(..., newsTs, move.moveTs())`), so even in production any skew of a few
  seconds goes straight into a "seconds-resolution" delay and its trade window.
- `logNews` rejects `at` values "in the future" against the skewed clock. An exact tweet time typed in real UTC is
  refused here.

The parent's live check ("trade count matched a raw pull") is still internally consistent, because both sides used the
same wrong timestamps. But no report produced on this machine so far measures the real news moment.

**Fix.** Code: stamp poller rows from the Kalshi response's `Date` header, or record the offset between it and
`clock.instant()` and show it on `/status` and the page, warning when it is over 2 s. Environment: resync Windows time
(`w32tm /resync`) before any further live verification, then re-log test news.

**Test.** A unit test for the skew computation, or none. The real check is `/status` showing the offset.

### CR-04 (MEDIUM, REASONED): seconds resolution trusted without poller coverage

**Where.** `KalshiService.analyse` (KalshiService.java:201-205). It uses the poller's quotes when `pre` is within
`windowMinutes` of the news and `after` is non-empty. Neither condition shows the poller was running across the news
and the move. The poller writes only changes, and `start()` clears `lastWritten`, so it writes a full baseline on every
restart.

**Failure 1: fake "exact" delay.**
1. The poller stops at news −20 min (auto-stop, page, or deploy).
2. The quote changes at news −10 min, unrelated to the news, and nobody records it.
3. The poller restarts at news +5 min and writes a baseline row that differs from the stored `pre`.
4. `fromQuotes` reports a move at exactly 300 s with resolution "seconds". The caveat on the page says those are
   "exact to the poll interval".

**Failure 2: false "no move".** The poller auto-stops at news +2 min, after writing one unchanged row, and the move
happens at +4 min. `after` is non-empty, so the candles are never consulted. The row says "no move in window". Repeated
`lastError` series failures (429s) create the same kind of gaps without stopping the poller.

**Fix.**
- Persist poller coverage: a `kalshi_poll_run(started_at, ended_at, series[])` table, or a heartbeat row per poll in a
  small table, or at least the start and stop times plus failures.
- Use seconds resolution only if one run covers `[pre.ts, moveTs or windowEnd]` for that ticker's series with no failed
  polls. Otherwise use candles.
- As a cheap cross-check, also compute the candle move and fall back to it when the quote move falls outside the candle
  move's minute.

**Regression test.** A `KalshiService` unit test with a fake repo: `pre` at −20 min, one `after` row at +5 min, and no
coverage, must produce resolution `minute`.

### CR-05 (MEDIUM, REASONED): transient Kalshi failures cached forever

**Where.** KalshiService.java:216-218 turns a `KalshiException`, including "Kalshi kept rate-limiting" and timeouts,
into a row with `problem`. Lines 187-190 then cache the whole report whenever the window is closed. "Run again" after a
burst of 429s returns the same failed rows until restart, or until 200 other reports evict them.

**Fix.** Do not cache a report where any row has `problem` from an exception. Keep a separate flag so that the real
"no quote" outcome can still be cached. **Test:** a stub client that throws once, then succeeds. The second `report()`
call must recompute.

### CR-06 (MEDIUM, REASONED): unmoved markets counted as stale fills in the headline

**Where.** `analyse` (KalshiService.java:212-214) computes `fills` from news to window end for markets with no move.
`summarize` (:244-246) adds them in, and the page shows that total as "contracts filled at the stale quote" and in the
net edge.

**What happens.** In a liquid market whose quote never moved by 3¢, every taker trade at the bid or ask during 30
minutes counts as "stale", but nothing was stale. The page already dims those rows ("no move in window") while the
headline still counts them.

**Fix.** Count stale contracts, edge and fee only for rows with a move. Show traded volume for the others. **Test:** a
summarize test with one moved and one unmoved row.

### CR-07 (MEDIUM, REASONED): `count(*)` on a table of millions of rows every 15 seconds

**Where.** `KalshiRepository.quoteStats` (`select count(*), min(ts), max(ts) from kalshi_quote`) is called by every
`/status`. The page calls `/status` every 15 s while the poller runs (AdminKalshi.tsx:564-568).

**Why it matters.** The parent's poller wrote 502 rows in 33 s on points alone. Seven series over 14 days of retention
is millions to tens of millions of rows, and `count(*)` is a full scan of the shared production Postgres every 15 s
for each open tab. `min`/`max` are cheap through `kalshi_quote_ts`.

**Fix.** Use `pg_class.reltuples` for an estimate, or show `rowsWrittenSinceStart`, which already exists. Compute the
exact count only on demand. Separately, about 150 bytes per row plus two indexes means gigabytes at the volume the
design doc measured. Worth stating in the design doc next to the 14-day retention.

### CR-08 (LOW, REASONED): the cap keeps the wrong series

`repo.newsMarkets` orders by `series, label`, and `subList(0, 80)` keeps the first 80. Alphabetically `KXNBA3PT <
KXNBAAST < KXNBABLK < KXNBAPRA < KXNBAPTS < KXNBAREB < KXNBASTL`. With all series and no player on a team of 118
markets (news 1 stored 118), the 38 dropped markets are the end of points, then rebounds and steals. The warning gives
only a count.

**Fix.** Sort points first (or by the order of `NBA_PROP_SERIES`) before capping, and name the series that were
skipped.

### CR-09 (LOW, REASONED): one-second blind spot at the news time

`newsTs = news.ts().getEpochSecond()` truncates. `quoteAtOrBefore(newsAt)` and `quotes(newsAt + 1 s, …)` then skip any
row in `(floor, floor + 1 s)`, and poller rows carry fractional seconds (`23:19:04.177`). At a 5 s interval about 1 poll
in 5 falls there. If it holds the move, and only changes are stored, the move is seen late, at the next change, or
never.

**Fix.** Use the full `Instant`: `pre` is `ts <= newsAt` and `after` is `ts > newsAt`. Compare `Instant`s in
`fromQuotes` and keep epoch seconds only for the Kalshi query parameters.

### CR-10 (LOW, REASONED): the edge uses the first-move mid

The post-move mid is the close of the first candle that moved by at least 3¢ (or the first changed quote). On injury
news the first tick is usually the start of a repricing, so the edge is understated. The design says "post-move mid",
so this is a definition question. Consider the window-end two-sided mid, or both, and label which one is shown.

### CR-11 (LOW, REASONED): backdated news snapshots the current markets

`logNews` saves the team's markets open *now* even when `at` is backdated. The API accepts any past time, and the page
allows up to 180 minutes. When the stored list is empty, `report()` falls back to the markets open *now*. For news
from a previous day that is a different game's props, analysed at a time when they did not trade. I could not check
whether Kalshi ever lists two games for one team at once: on 2026-11-30 every team had one open event.

**Fix.** For a fallback or backdated log, filter by the event date in the ticker (`26NOV30`) against the news date in
US Eastern time. Or refuse to analyse with a clear message.

### CR-12 (LOW, REASONED): non-Kalshi errors reported as Kalshi outages

`analyse` catches only `KalshiException`. A `DataAccessException` from `repo.quoteAtOrBefore`, or a
`NumberFormatException` from `new BigDecimal(...)` on an unexpected field, becomes an `ExecutionException`, which
`report()` rethrows as a `KalshiException`. The controller then answers 502 `kalshi_unavailable` with the DB's message.

**Fix.** Catch `RuntimeException` per row into `problem`, or map non-Kalshi causes to 500.

### CR-13 (LOW, REASONED): poller edges

- `stop()` → `task.cancel(false)` lets an in-flight `pollOnce` finish. It writes rows and updates `lastPollAt` after the
  status says "Off". With a quick `start()`, the old pass writes into the freshly cleared `lastWritten` and adds its rows
  to the new run's `rowsWrittenSinceStart`. This is harmless to the data, because the single-thread executor never
  overlaps two polls.
- `start()` runs `pruneQuotesBefore` (a DELETE that can remove millions of rows) on the HTTP thread while holding
  `this`, so `/status` blocks for the duration. Run the prune on the poller thread as the first scheduled step.
- `pollSafely` catches `RuntimeException` only. An `Error` cancels the fixed-delay schedule silently, and the status
  keeps saying "Running".

### CR-14 (LOW): test gaps that hid CR-01, CR-02 and CR-04

`StaleAnalysisTest` uses only two-sided mid-range quotes and dense candles, and nothing tests `KalshiService.analyse`.
Add the tests listed under CR-01, CR-02, CR-04, CR-05 and CR-06.

### Also noted (not findings)

- `V52` collides with worktree 077's uncommitted V52. The SQL comment already says so: whichever merges second
  renumbers.
- The page has no caveat about in-game news. While a game is live, every prop reprices on scoring, so the delay and
  stale-fill numbers measure game flow, not the news. Worth one line in "How to read this".
- The caveat text "exact to the poll interval ({status.poller.intervalSeconds} s)" shows the *current* interval, not
  the one in use when the news broke.

---

## Disposition (amended after review, 2026-11-30, parent session)

| Finding | Status |
|---|---|
| CR-01 placeholders as prices | **Fixed.** 0.00 bid / 1.00 ask map to null at parse (markets and candle OHLC); a pulled side is its own move (`pulled` on the row); edge needs both post-move sides. Tests added. |
| CR-02 quiet markets dropped | **Fixed.** Pre-news lookback 6 h (arbitrary). Re-run live: the three "no quote" rows now resolve. |
| CR-03 clock 99 min slow | **Fixed in code**: all times use Kalshi's clock from response `Date` headers; the page sends minutes-ago, never a browser timestamp; `/status` shows the offset. Machine clock itself NOT resynced (needs Allan / admin). Live: news "40 min ago" stamped 00:32:15Z against Kalshi Date 01:12:17Z. |
| CR-04 poller gaps | **Fixed.** `kalshi_poll_run` table; seconds data used only when one run covers news → window end (60 s slack while open). Live: a run that stopped 10 s short fell back to minutes; a covering run used seconds for all 25 rows. |
| CR-05 failed rows cached | **Fixed.** Cached only when every row answered. |
| CR-06 unmoved markets in totals | **Fixed.** Stale fills/edge/fee only for moved rows. Test added. |
| CR-07 count(*) on status | **Fixed.** Planner estimate (`pg_class.reltuples`); min/max via index. |
| CR-08 cap drops points | **Fixed.** Sorted by series rank (points first). |
| CR-09 seconds truncation | **Fixed.** Quote lookups use full-precision instants (strictly after news). |
| CR-10 edge at first move | **Not changed; labelled** on the page ("understates a move that kept going"). |
| CR-11 fallback markets | **Flagged**: `marketsFromNow` on the report, warning on the page. |
| CR-12 DB error as 502 | **Fixed.** Non-Kalshi runtime errors propagate as themselves. |
| CR-13 races / prune under lock | **Fixed.** Prune runs on the poller thread; a poll that finishes after a stop/restart doesn't write into the new run. |
| CR-14 tests | 7 tests added (17 total). No IT for the new SQL; it was exercised live against a fresh Postgres 14. |
