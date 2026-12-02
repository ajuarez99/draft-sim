# Bug-hunting code review: Kalshi night timeline, price chart, likely reason, shared rate limiter, async reports

**Date**: 2026-12-02 · **Reviewer**: bug-hunting code review pass (not a style review)
**Base**: main 84b54c4; reviewed the uncommitted diff plus untracked files in worktree `kalshi-stale-watch`.
**Read**: the contract (`scratchpad/kalshi-timeline-contract.md`), AGENTS.md, the full diff of KalshiService, KalshiClient,
KalshiRateLimiter, BurstDetector, KalshiNewsDetector, KalshiRepository, StaleAnalysis, EspnNbaClient, KalshiContext,
AdminKalshiController, api.ts, AdminKalshi.tsx, kalshiNight.ts, KalshiTimeline.tsx, KalshiPriceChart.tsx, and the new tests.

**What I ran** (nothing in the project was changed except this file):
- `./gradlew.bat test --tests "com.ballknowers.draftsim.kalshi.*"`: BUILD SUCCESSFUL, **57 tests, 0 skipped, 0 failed**
  (BurstDetectorTest 17, StaleAnalysisTest 17, KalshiRateLimiterTest 5, KalshiReportJobTest 5, KalshiPriceSeriesTest 3).
  Gradle reported the test task up to date, so these are the results of the last run against the same sources. None of
  these are database integration tests, so Postgres being up or down doesn't affect them.
- `npx tsc -b && npx vitest run src/kalshiNight.test.ts src/components/KalshiTimeline.test.tsx src/api.kalshiReport.test.ts`:
  tsc clean, **3 files, 26 tests passed**.
- Reproductions in the scratchpad: I ran `web/src/kalshiNight.ts` (a copy) under `node --experimental-strip-types`, and
  I compiled a Java probe in package `com.ballknowers.draftsim.kalshi` against `backend/build/classes` to call
  `BurstDetector.classify` and `News.subjectOf`.
- Live ESPN fetches: `/injuries` (101 entries, each with `athlete.team.abbreviation`, dates going back to 2026-07-30),
  `/scoreboard?dates=20261201` (the games are grouped by Eastern date), and `/news?limit=50` (50 articles, covering only
  2026-12-01T07:03Z to 2026-12-02T15:34Z).
- Local DB 5433 (read only): `kalshi_news` has both note formats (ids 3-10 old, id 11 new:
  `"Auto: Trey Lyles props mixed: 8 of 18 repriced (2 down, 2 up, 0 pulled)"`).
- **Not done**: I didn't drive the dev backend on 8085. It answers 403 and I don't have its admin token. So the
  `/context`, `/prices` and 202-polling paths were not exercised over HTTP, and the field-for-field api.ts check below
  comes from reading the code.

**VERIFIED** = reproduced by running something. **REASONED** = from reading the code only.

## Summary

| ID | Sev | Area | One line |
|---|---|---|---|
| B1 | Blocker (HIGH) | Likely reason (kalshiNight.ts) | ESPN's *current* injury list is used with no time bound. Past nights get a made-up "posted 10:51 AM, 6681 min after Kalshi moved" head start, and a weeks-old Day-To-Day tag beats a clear price direction |
| S1 | Should fix (MEDIUM) | Direction sign (BurstDetector.classify + rowDirection) | A one-sided baseline mid is compared to a two-sided latest mid, so a side *appearing* reads as DOWN or UP and can invert the verdict |
| S2 | Should fix (MEDIUM) | Likely reason / timeline | A move between midnight and 6 AM ET is assigned to the previous evening's game and explained as "After tip-off: game flow", even hours after that game ended |
| S3 | Should fix (MEDIUM) | Price chart | Draws the pre-news quote over [−10 min, first change) and throws away the backend's carried lead point, so the first stretch shows the wrong price |
| S4 | Should fix (MEDIUM) | Report jobs (served once) | A second tab rebuilds the whole report; an uncollected job is served up to 10 min later as if fresh (Report has no build time); errored jobs never expire |
| S5 | Should fix (LOW) | ESPN scoreboard cache | The "past date" test uses the calendar date, not the night, so a night still in progress after midnight ET is cached for 6 h |
| S6 | Should fix (LOW) | Analyze-this-night progress | The run's ids and the "N of M" denominator come from different sources (the live `nightNews.length`) |
| N1 | Nit | Rate limiter | `pausedUntil == 0` is used as a sentinel against `System.nanoTime()` values |
| N2 | Nit | api.ts vs record | `TradePoint.yesPrice` can be null in Java but is `number` in TS; the chart would plot it at 0¢ |
| N3 | Nit | Job map | `jobs.remove(job.key)` should be `jobs.remove(job.key, job)` |
| N4 | Nit | Honesty | ESPN's news feed covers ~32 h, so past nights never get a headline reason; the caveat doesn't say so |
| N5 | Nit | Note / reason | The note counts don't add up to "moved" (flat markets aren't listed); an analyzed all-flat event says "Analyze it" |
| N6 | Nit | Frontend | Context is re-fetched every 30 s for past nights too; "pulled" is shown for a side that was never quoted; `tonight` uses the browser clock |

Checked and clean (REASONED): no deadlock (`runJob` never takes the service lock; the limiter sleeps without holding a
lock and has no wait/notify to lose). The `finally` decrements priority waiters on an interrupt. Interrupts from
`deleteNews`' `cancel(true)` end the nested report executor (the interrupt flag is restored before
`ExecutorService.close()`, which then calls `shutdownNow`). Reports can't be starved by priority calls at the current
detector and poller rates (~1-2 priority calls/s against 8/s). The job and cache maps are bounded (200 / 200 / 60). No
`Map.of` on a nullable response path (`body()` is a LinkedHashMap). `nightKey` (frontend) and `KalshiContext.tonight()`
(backend) use the same 6-hour shift; I ran `nightKey` on 23:30 ET / 01:00 ET / 05:59 ET / 06:01 ET and the last one
rolls over. The C1 subject regex parses both formats; the probe gave `Trey Lyles` for each. Every new Java record field
matches its api.ts type except N2.

## Findings

### B1 (Blocker / HIGH, VERIFIED): the "likely reason" uses ESPN's current injury list with no time bound

**Where**: `web/src/kalshiNight.ts:131-140` (rule 1 of `reasonFor`).

**What happens**: `/injuries` is ESPN's list *right now*. Live, its entries are dated from 2026-07-30 to today. Rule 1
takes any entry for the subject and returns it before any other rule. There are two failures:
1. **A head start that didn't happen.** For a past night, today's entry is "posted" days after the move. The code prints
   only a clock time, with no date, and the gap in minutes. Reproduced: an event on 2026-11-28T00:30Z plus an injury
   dated 2026-12-02T15:51Z gives `ESPN now: Out (ankle) · posted 10:51 AM, 6681 min after Kalshi moved`. That "minutes
   after Kalshi moved" is the number this feature exists to measure, and here it is invented.
2. **A stale tag beats real evidence.** If his props rose tonight (a teammate is out) and he still carries a three-week-old
   "Day-To-Day (toe)" entry, the reason reads `ESPN now: Day-To-Day (toe)`, and the price rule ("Likely a bigger role")
   never runs. Reproduced with the note `(0 down, 8 up, 0 pulled)`.

**Fix**: only use an injury entry whose `date` falls near the event, for example `ts − 24 h ≤ posted ≤ ts + 6 h`, and
otherwise fall through to the later rules. Only print the head start when `posted` is on the same night as the event,
and print the date when it isn't today. Treat the after-tip and price rules as stronger than an injury entry posted
long before the event.

**Regression test** (kalshiNight.test.ts): (a) an injury dated 4 days after the event produces no "min after" text;
(b) an injury dated 3 weeks before an "up" event yields the price reason, not the injury.

### S1 (Should fix / MEDIUM, VERIFIED): one-sided midpoints can invert the direction (bug class #1)

**Where**: `BurstDetector.java:51-62` (`classify`, `mid`) and the same rule in `web/src/kalshiNight.ts:43-53`
(`mid`, `rowDirection`).

**What happens**: when one snapshot has only one side quoted, the "mid" is that one side, and it is compared against a
true two-sided mid in the other snapshot. A side appearing then looks like a price move. The Java probe and the TS repro
agree:
- `classify(bid null, ask 0.10 → bid 0.04, ask 0.10)` gives **DOWN**. Nothing fell; a bid appeared.
- `classify(bid 0.30, ask null → bid 0.30, ask 0.40)` gives **UP**.
- A realistic inversion: the baseline is ask 0.30 with no bid, then the ask rises 4¢ to 0.34 (a real move by
  `firstMove`'s rule) while a bid appears at 0.10. The mid is 0.22 < 0.30, so the result is **DOWN** even though the only
  quoted side went up.

Long-shot thresholds such as "30+ points" are often one-sided, so this decides real votes. It feeds the note word
(down/up/mixed) and the frontend's "Likely out / Likely a bigger role" line. The existing test
`classifyHandlesOneSidedQuotesAndSideThatWentNull` only covers the case where the *same* single side is quoted in both
snapshots.

**Fix** (both places): compare side by side. Use the average of `(now − base)` over the sides quoted in **both**
snapshots, and return FLAT when they share no side. Pulled keeps its precedence.

**Regression tests**: a bid appearing with the ask unchanged gives FLAT; the ask rising with a new low bid gives UP. Add
both in Java and in TS.

### S2 (Should fix / MEDIUM, VERIFIED): overnight moves are blamed on a game that is already over

**Where**: `kalshiNight.ts:155-159` (rule 3) together with the night mapping; `KalshiTimeline.tsx` "in game" shading
(the `kx-tl-live` rect runs from tip to the right edge); `eventFacts` "Logged after tip-off".

**What happens**: a night runs until 6 AM ET, and an event is matched to a game by `team` alone. A move at 3 AM ET is
put on the previous evening's game. That game finished hours earlier, and Kalshi's open props at that hour are for the
*next* night's games. Reproduced: an event at 2026-12-02T08:00Z (3 AM ET) for MIN, with the note
`(7 down, 0 up, 2 pulled)`, and MIN @ POR tipping at 04:00Z. The result is
`After tip-off: game flow moves every prop, probably not news.` A clear "Likely out" signal gets thrown away.

**Fix**: rule 3, the shading and the fact line should apply only while the game could be live, for example
`tip ≤ ts ≤ tip + 3 h` (labelled ARBITRARY). A more accurate fix: store the Kalshi event suffix already present in the
event's tickers (`26DEC01MINPOR`) and match on that instead of on team plus night.

**Regression test**: a 3 AM ET event with a down note against a 04:00Z tip reads "Likely ruled out" or "Likely out",
not after-tip.

### S3 (Should fix / MEDIUM, REASONED): the price chart shows the wrong quote for the first stretch

**Where**: `web/src/components/KalshiPriceChart.tsx:260`.

```ts
const pts: Pt[] = [{ t: s.fromT, bid: s.preBid, ask: s.preAsk }, ...[...s.points]...filter((p) => p.t > s.fromT)...]
```

**What happens**: `preBid/preAsk` is the quote **at the news** (`quoteAtOrBefore(newsAt)`, or the candle close at the
news minute). The backend sends a carried lead point at `t = fromT` holding the quote in effect at −10 min
(`quotePoints`, and `candlePoints`/`leadPoint`). The `p.t > s.fromT` filter drops that lead point and puts the at-news
quote in its place. Example: the quote is 40/45 at −10 min and changes to 38/42 at −5 min. The chart draws 38/42 from
−10 min onward, and 40/45 never appears. The backend added the lead point for exactly this case.

**Fix**: build `pts` from `s.points` sorted. Prepend `{fromT, preBid, preAsk}` only when the series has no point at or
before `fromT` and also no change before 0, or just start the line at the first point. Keep the table's "before the
news" row as it is; that row is correct.

**Regression test**: render the chart with points `[{t:-600, 40/45}, {t:-300, 38/42}]`, `preBid 0.38`, and assert the
ask path starts at the 45¢ y.

### S4 (Should fix / MEDIUM, REASONED): problems with the served-once job semantics

**Where**: `KalshiService.java:183-226` (`reportOrJob`, `runJob`, `evictJobs`); `Report` record (no build time).

1. **Two pollers, double the work.** Tab A and tab B (or phone and desktop) poll one key with the window still open. The
   job finishes, A's poll takes it, and the job is removed. B's next poll, at most 2 s later, finds no job and no cache
   entry, so it starts a **new** job: another full report against Kalshi at 8 req/s, while B waits another 40-70 s for
   the same answer A already has. The same thing happens when a superseded fetch is aborted on the client after the
   server has already handed it the 200.
2. **A stale snapshot served as fresh.** "Leaving the page stops every report poll (the server's jobs carry on)". The
   finished, uncollected, uncacheable job is then kept for up to `FINISHED_JOB_KEEP` = 10 min. The next Analyze or Run
   again gets that old report back immediately. Its `windowClosed` was frozen when it was built, and `Report` has no
   timestamp, so the page shows an up to 10-minute-old open-window report with nothing saying how old it is.
3. **Errored jobs never expire by time** (`evictJobs` filters on `j.error == null`). A failure, for example a DB error
   mid-report, is rethrown on the next click however long ago it happened. Only a 200-entry map clears it.

**Fix**: add `Instant builtAt` to `Report`, mirror it in api.ts, and show "as of" when `!windowClosed`. Give a finished,
uncacheable job a short grace period (for example 30 s after `finishedAt`) in which every poller is served it without
removing it. A request arriving after that starts fresh. Evict errored jobs on the same timer.

**Regression test** (KalshiReportJobTest): two polls of a finished uncacheable job inside the grace period both get the
same report and `jobs` starts nothing new; a request after the grace period starts a new job; an errored job older than
the grace period is not rethrown.

### S5 (Should fix / LOW, REASONED): tonight's scoreboard is cached for 6 h after midnight ET

**Where**: `EspnNbaClient.java:103-104`.

**What happens**: `today = now.atZone(ET).toLocalDate()`. At 12:30 AM ET on Dec 2, the night Dec 1 (still in progress
for West Coast games) counts as "past" and gets the 6 h TTL. An entry written at 11:58 PM keeps its pre/in state until
about 6 AM. Tip times don't change, so the visible effect today is small, but `state` is in the payload and the contract
promises 60 s for tonight.

**Fix**: compare against the night, `now.minus(6 h).atZone(ET).toLocalDate()`, the same rule as `KalshiContext.tonight()`.

### S6 (Should fix / LOW, REASONED): Analyze-this-night progress counts from two sources

**Where**: `AdminKalshi.tsx:1021` (the run captures `ids`) vs `:1249-1252` (the denominator is the live `nightEvents`).

**What happens**: if the user switches nights during a run, the page shows "3 of 23" for a run over 9 other events.
When the 30 s refresh adds a new auto event to tonight, it shows "9 of 10" and the bar never fills. This is the
count-and-label-from-one-source class.

**Fix**: keep `runTotal` in state, set to `ids.length` at the start, and use it for both `aria-valuemax` and the text.

### N1 (Nit, REASONED): limiter sentinel
`KalshiRateLimiter.java:52`: `pausedUntil == 0 ? now : pausedUntil`, and `pause` uses `Math.max(pausedUntil, now+nanos)`.
`System.nanoTime()` has an arbitrary origin and may be 0 or negative. With negative values, `max(0, negative)` keeps 0
and the pause is silently ignored. It's positive on HotSpot/Windows/Linux in practice, so this is latent. Fix:
initialise `pausedUntil = Long.MIN_VALUE` and use `slot = Math.max(nextFree, pausedUntil)` (with `slot <= now` the
check is unchanged).

### N2 (Nit, REASONED): `TradePoint.yesPrice` nullability
`KalshiClient.dollars` returns null when neither `yes_price_dollars` nor `yes_price` is present. `TradePoint` passes
that through, while api.ts types it `number`. `KalshiPriceChart` computes `t.yesPrice * 100`, which is 0, so the trade
is plotted at 0¢ and the y-axis is dragged to 0. Fix: drop null-price trades in `priceSeries`, or type it
`number | null` and skip them.

### N3 (Nit, REASONED): conditional remove
`KalshiService.java:218`: use `jobs.remove(job.key, job)` so a finishing job can never remove a different job that has
the same key. I found no interleaving that does this today, because a cacheable report is in `reportCache` before
`finishedAt` is set. This is a guard for the next change.

### N4 (Nit, VERIFIED): headline coverage
ESPN `/news?limit=50` returned 50 articles spanning about 32 h. Rule 2 can't match an event older than about a day, so
past nights fall straight through to a price guess. Add to the "Why it moved" caveat: "ESPN headlines only reach back
about a day."

### N5 (Nit, VERIFIED from local data): counts that don't add up, and "Analyze it" on an analyzed event
DB row 11: `8 of 18 repriced (2 down, 2 up, 0 pulled)`. Four flat markets (spread widened, mid unchanged, or moved and
came back) aren't listed, so append `, 4 flat`. When every moved row is flat, `verdict` returns null and the row reads
"No reason found yet. Analyze it to read the price direction." even though it has already been analyzed. Use "No clear
direction" when a report exists.

### N6 (Nit, REASONED): frontend odds and ends
- The context effect depends on `news`, so a *past* night re-fetches `/context` every 30 s. The server cache absorbs it;
  the contract asked for tonight only.
- In the price table, `p.bid == null ? 'pulled'` labels a side that was never quoted as "pulled". Use "–" unless the
  side had a price earlier.
- `tonight` and `dayLabel` use the browser clock, while `nowMs` adds the Kalshi offset. The machine clock was 99 min
  off before (CR-03), which matters near the 6 AM boundary.
- The timeline figcaption's "N analyzed" also counts reports run with older settings.

## Message to the parent session

Counts: **1 Blocker (HIGH), 6 Should fix (4 MEDIUM, 2 LOW), 6 Nits**. Verified: B1, S1, S2, N4, N5. Reasoned: S3-S6,
N1-N3, N6. The suites are green (backend 57/0 skipped, web 26), but none of the Verified findings are caught by them.

Two of these are recurring classes that belong in `claude/lessons.md`:
1. **A "now" source used as a "then" explanation** (B1). ESPN's current injury list, or any live feed, attached to a
   past event without a time window produces confident wrong causality and invented lead times. Every reason or
   evidence join needs a time bound on the evidence's own timestamp.
2. **Mixed-basis comparison in a direction sign** (S1, bug class #1 again). A one-sided "mid" compared with a two-sided
   mid makes a side *appearing* look like a price move. Compare like with like, side by side, and test the case where a
   side appears, not just the case where it is pulled.

S2 is a smaller version of the "a live season treated as finished" odd-state class: an event mapped to a game by team
and night alone, with no check that the game could still be on.

## Fixed (2026-12-02, fix pass)

Backend: `compileJava compileTestJava` and `test --tests "com.ballknowers.draftsim.kalshi.*" --rerun-tasks` green (53 tests, 0 skipped).
Web: `npx tsc -b`, `npm run build`, full `npx vitest run` green (73 files, 835 tests, 0 skipped). Nothing driven in a browser or over HTTP.

| Finding | What changed |
|---|---|
| B1 | `reasonFor` rule 1 uses an ESPN injury only when its own `date` is in [event - 24 h, event + 6 h] (`INJURY_BEFORE_MS`/`INJURY_AFTER_MS`, ARBITRARY). A null date is not used. The "posted ..., N min after Kalshi moved" suffix needs the entry after the event and on the same night (`nightKey` equal). Tests: a 5-day-later entry gives no suffix and no injury reason; a 3-week-old tag loses to a price direction, an in-range one wins; undated and too-late entries are skipped. |
| S1 | Backend `BurstDetector.classify` and frontend `rowDirection` compare only the sides quoted in both snapshots (sum of now - base), none shared is flat, a quoted-then-null side is still pulled. Tests (Java and TS): a bid appearing under an unchanged ask is flat, an ask appearing over an unchanged bid is flat, the only quoted side rising 4 cents next to a new low bid is up (it read down before). |
| S2 | `inGameWindow(ts, game)`: after-tip only for tip < ts <= tip + 3.5 h (`GAME_LIVE_MS`, ARBITRARY). `reasonFor` matches the game only when `context.date === nightKey(event.ts)` as well as by team. The timeline shades only [tip, tip + 3.5 h] clipped to the domain, and `eventFacts` "Logged after tip-off" uses the same helper. Test: a 3 AM ET MIN event against a 04:00Z tip reads "Likely out"; a move 1.5 h after tip is still after-tip. |
| S3 | New exported `chartPoints`: the chart is drawn from the server's points (the carried lead at -600 included). The pre-news quote is prepended at `fromT` only when no point exists at or before the news. Test: points `[-600 40/45, -300 38/42]` with `preAsk 0.42` start at 45 cents. |
| S4 | `Report` gains `Instant builtAt` (Kalshi's clock; `builtAt: string` in api.ts). A finished job is served to every poller for `FINISHED_JOB_GRACE` = 60 s (ARBITRARY) and then dropped by `evictJobs`; `jobs.remove(key, job)`. The service takes a `Supplier<Instant>` clock so tests can step past the grace. The open report shows "Built {time}" (plus ", while the window was still open"). `KalshiReportJobTest`: two pollers get the same report with one build, a request after the grace starts fresh. |
| S5 | `EspnNbaClient.scoreboard` decides "today" from `now - 6 h` in ET (`KalshiContext.NIGHT_BOUNDARY_HOURS`), the same night rule as `KalshiContext.tonight()`. |
| S6 | `runTotal` state is set to `ids.length` when a run starts and drives `aria-valuemax`, the bar and the "N of M" text. |
| N1 | `pausedUntil` starts at `Long.MIN_VALUE`; the slot is `max(nextFree, pausedUntil)`. Test with a negative nano clock. |
| N2 | `KalshiTradePoint.yesPrice: number | null`; the chart skips null-priced trades; `priceSeries` also drops them server-side before truncation (test added). |
| N3 | `jobs.remove(job.key, job)`. |
| N4 | The "Why it moved" caveat now says ESPN's feed only covers about the last day and a half, so older nights rarely get a headline, and states the injury time bound. |
| N5 | Note counts are `(down, up, widened, flat, pulled)` so they sum to "moved". An analyzed event with no readable direction says "Moves were too small or mixed to read a direction." (muted) rather than "Analyze it". |
| N6 | Past nights do not re-fetch `/context` on the 30 s refresh. The price table says "no bid"/"no ask" for a side never quoted and "pulled" only for one that was (`sideLabels`, tested). "Tonight" and the day heading use Kalshi's clock (`Date.now() + offset`). The timeline caption's "N analyzed" counts only current-settings reports and names the older ones apart. |
| W | `BurstDetector.Direction` gains `WIDENED` (bid fell and ask rose, both sides quoted before and after); `Burst` gains `widened` and `flat`. The word is the largest of down+pulled / up / widened, a tie is mixed; the note reads `props widened: 8 of 18 repriced (2 down, 2 up, 3 widened, 1 flat, 0 pulled)`. `News` subject regex accepts `widened`. Frontend `rowDirection`, `verdict`, `directionFromNote` (still reads the older 3-count format) and a new "Spreads widened: ..." reason, tag "guess from prices". Ordering tests for widened vs down vs up in Java and TS, and a subject-regex test on the new note. |
| T | `timeDomain(eventMs)` is the events only: [first - 10 min, last + 10 min], at least 60 min centred. Tips and "now" no longer stretch it; the tip stays in the group title, and the shading, tip line and "now" line draw only inside the domain. Unit test (morning events, 10:30 PM tip) and a render test. |
| P | For `source = 'auto'` the "May be before the news" pill is not shown in the moved table, and the chart labels the span "moved in this minute" instead of the hatched warning. The open report adds "Automatic event: timed at the first price move, so the first markets always move in the news minute." Manual events keep both. |

Deviations and unverified:
- Failed jobs expire after `FAILED_JOB_GRACE` = 5 s, not the 60 s success grace. A 60 s failure grace would replay the same error to a "Try again" click for a minute. Pollers poll every 2 s, so 5 s still reaches every tab already asking. (ARBITRARY.) Tested.
- W: "widened" is any bid fall with any ask rise (strict, no extra threshold), because the market already counted as moved by the 3-cent rule.
- Not run: the dev backend on 8085, the page in a browser, or a real `/context`, `/prices` or 202-polling call. The old 3-count notes already in the DB still parse in the TS and subject code; they have no widened or flat counts.
