# Bug-hunting code review: Kalshi page, hold to settlement + money-over-time graphs

**Date**: 2026-12-07 · **Reviewer**: bug-hunting code review pass (not a style review)
**Read**: `AGENTS.md`, `claude/kalshi-hold-to-settlement.md` (the spec), the uncommitted diff in worktree
`kalshi-stale-watch` (`KalshiClient`, `KalshiService`, `AdminKalshiController`, `api.ts`, `kalshiBets.ts`, `kalshiNight.ts`,
`AdminKalshi.tsx`, `styles.css` and their tests) and the untracked `KalshiHoldPathTest.java`, `KalshiMoneyChart.tsx`,
`KalshiMoneyChart.test.tsx`, plus the code around them: `KalshiService.settlements/priceSeries/candlePoints`,
`KalshiClient.candlesBatch/candleBatchSize/ohlc`, `NewsList`'s settlement refresh, `repeatAnchors`, `listCategory`.

**What I ran** (nothing in the project was changed except this file):
- `cd web && npx vitest run`: **229 files, 3758 tests passed, 0 failed, 0 skipped**. (`ErrorBoundary.test.tsx` prints a
  deliberate stack trace; it passes.)
- `cd web && npx tsc -b`: clean.
- `cd backend && ./gradlew test --tests 'com.ballknowers.draftsim.kalshi.*'`: BUILD SUCCESSFUL, tasks UP-TO-DATE (the
  sources had not changed since the last run, so Gradle reused its results). The 12 kalshi result XMLs, including
  `KalshiHoldPathTest`, add up to **102 tests, 0 skipped, 0 failures, 0 errors**. These are unit tests with mocks, so
  Postgres plays no part.
- **Reproductions:** `holdCurve`, `runningTotal` and `nightBets` run under Node with type stripping, from a scratch script
  that imports the real `web/src/kalshiBets.ts`. Vitest refuses test files outside the web root, so the script ran in Node.
  Cases A to D are listed under the findings.
- **Not run:** `bootRun` (no `@Component` constructor changed; `KalshiService` still has its one `@Autowired`
  constructor, so lesson #76 holds by reading). No live Kalshi call and no browser.

**VERIFIED** = reproduced by running something. **REASONED** = from reading the code only.

## Summary
| ID | Sev | Area | One line |
|---|---|---|---|
| CR-01 | HIGH | web, settlements | A report built while its 30 min window was open never gets settlements, so the bet shows "Waiting · Kalshi hasn't settled" forever, after Kalshi has settled |
| CR-02 | MEDIUM | design, repeat rule | Repeat nesting still uses the 30 min window. With holding, a later event for the same player buys the same lines again, so one outcome is counted twice |
| CR-03 | MEDIUM | backend+web, carry-forward | A pulled side is sent as `null` and the web carries the pre-pull price, so the minutes right after the news are marked to stale quotes |
| CR-04 | MEDIUM | web, two sources | `holdCurve` takes settle times and payouts from the `settlements` state and ignores the path's own `settledAt`/`value`, so the graph and the path can disagree |
| CR-05 | LOW | backend, span | A line with no settlement answer runs to `now`. Days later one market × span is over Kalshi's 10,000 candle cap, and the graph fails on every retry |
| CR-06 | LOW | web, count and label | A settled bet with no settle or close time is in the night total but left out of the running total, labelled "not settled yet" (VERIFIED) |
| CR-07 | LOW | web, edge | Every line settled before the buy: a settled bet shows "No prices to draw yet". A line settled before the buy gets a mark left of the plot at the wrong height (VERIFIED) |
| CR-08 | LOW | web, cache | The hold cache is keyed by news id only. A re-run with another "all stats" setting keeps the old path, and its lines draw flat |
| CR-09 | LOW | chart | The tooltip's `left` is in SVG units. When the SVG is scaled down (box under 260px), the tooltip drifts from the crosshair |
| CR-10 | LOW | hygiene | `.kx-held` CSS is dead, and the `repeatAnchors` doc still says "0's bet is long closed" |

The things the brief asked about that came out clean are listed at the end.

## Findings

### CR-01 (HIGH, REASONED) - an open-window report never settles: "Waiting" for good
**Where:** `web/src/pages/AdminKalshi.tsx:1535-1543` (the `unsettled` list), with `kalshiNight.ts:655` (`resultKind`).

**What happens:** settlements are asked only for reports with `r.windowClosed`:
```ts
return r && r.windowClosed ? r.rows.filter(...).map((x) => x.ticker) : []
```
That gate belonged to the sold ending, which needed the window's end quote. The held bet doesn't need the window at all:
it needs entry prices (present once the reaction time has passed) and the settlement. `resultKind` used to send an
open-window report to `'open'`, labelled "sells at 9:42 PM". The diff removed that branch, so the same bet is now
`'waiting'`, with the pill title "Kalshi hasn't settled every line yet" and the hero "settles after the game". The 30 s
refresh never asks about its lines. So after the game the badge stays Waiting, the bet sits in the `waiting` pill and stays
out of the held total and the running total. `HoldGraph` still loads the path, but the bet's lines carry no
`settledAtMs`, so the curve never jumps to the payout (see CR-04). It stays that way until the report is run again or the
page is reloaded.

This is normal use: Allan analyses news live, inside the window, and leaves the page open all night. It also breaks the
spec's Dec 7 acceptance check ("Waiting badges before settlement and graphs after") for any bet analysed during the game.

**Fix:** drop the `r.windowClosed &&` gate from `unsettled`, and ask about every analysed row's ticker that has a quote.
The held result doesn't depend on the window. Keep the "window still open" warning in the opened report, which is about
the move statistics.

**Regression test:** a NewsList or ticket test. Render a report with `windowClosed: false` and bet lines, mock
`getKalshiSettlements` to return them finalized, and assert that the row's badge becomes Won/Lost and that
`getKalshiSettlements` was called with those tickers.

### CR-02 (MEDIUM, REASONED) - the repeat rule assumes a bet closes after the window; held bets don't
**Where:** `web/src/kalshiNight.ts:684-700` (`repeatAnchors`), used by `skipReason` in `AdminKalshi.tsx` (~1727).

**What happens:** an event counts as a repeat only inside its anchor's `windowMinutes`. The doc gives the reason: "50 [is]
an anchor of its own, since 0's bet is long closed". CR-05's own rationale was that without the rule, "the same markets
would be bet twice and one outcome counted twice". Under the sold ending that was true: the 0-minute bet was sold at 30
minutes. Held to settlement, it isn't closed. It is held until the game ends. A second news item about the same player 50
minutes later (a common pattern: "questionable", then "out", then "ruled out for the half") buys the same lines again. The
night total then counts one settlement twice, and the record pills count it as two wins or two losses.

The spec lists "repeat nesting" under "Not changing", so this is a design question for Allan, not a coding slip. Under
holding, though, the reason for the rule now covers the whole game.

**Fix (if Allan agrees):** under holding, make a repeat anything for the same player before the anchor's bet settles
(`anchor bet.settledAtMs`, else the game's end or the same night), not before `windowMinutes`. Or keep both bets, but
say on the panel that they are on the same lines.

**Test:** two events for the same player 50 minutes apart with a 30 minute window. Assert that the second is nested or
skipped, and that `nightBets.heldEvents === 1`.

### CR-03 (MEDIUM, VERIFIED on the web half, REASONED on the backend half) - pulled quotes are carried as if live
**Where:** `KalshiService.java:570-583` (`holdPoints`), `kalshiBets.ts:279-288` (`holdCurve`'s carry).

**What happens:** `KalshiClient.ohlc` turns Kalshi's no-quote placeholders (bid 0.00, ask 1.00) into a `null` close and
`pulled=true`. `holdPoints` does `if (c.yesBid() != null) bid = c.yesBid().close();`, so a side present but pulled is
sent as `null` in the middle of the series. Its own Javadoc says so ("A side sent at the no-quote placeholder is null").
The spec's contract was different: "A null means never known." `holdCurve` then treats every `null` as "missing" and
carries the last value (`if (b != null) bid = b`).

Market makers pull quotes in exactly the minute this tool studies, the news minute. The report already has a `pulled`
column for it. Reproduction C: a NO line with the ask known at 52¢, pulled the next minute while the YES bid dropped to
18¢, then quoted at 22¢. `holdCurve` marks the pulled minute at the pre-news 52¢ ask (−$4.00 on $100), as if the market
hadn't moved. With no YES ask there is no buyer for the NO, so its real "sell now" value is nothing. Late in a game it
works the other way: a dying YES line whose bid vanishes keeps its last few cents. The end point is still right, because
settlement overrides it. The ride, which is what the graph is for, is wrong in its most interesting minutes.

**Fix:** pass "pulled" as its own state. For example, add a fourth element to each point (`[t, bid, ask, pulled]`), or
carry the last value in `holdPoints` and send a separate pulled flag. Then let `holdCurve` either break the line (no
point) or mark that minute as "no buyer" and say so in the caption. Whichever you choose, update the spec's "a null means
never known" to match what is sent.

**Test:** a backend `holdPoints` case with a placeholder close after a real one, asserting the flag. A web case asserting
that a pulled minute is not valued at the pre-pull price.

### CR-04 (MEDIUM, REASONED) - two sources for "when and how did this line settle"
**Where:** `kalshiBets.ts:291-297, 313` (`holdCurve` reads `bet.lines[].settledAtMs/settledAt`).
`AdminKalshi.tsx:803-806, 1505` (the `HoldGraph` refetch gate and `final`).

**What happens:** the hold path carries each line's `settledAt`, `result` and `value`, read at the same moment as the
candles. `holdCurve` ignores them and uses the `settlements` state, which a separate 30 s poll fills (gated by CR-01).
When the two disagree, the path's points stop at a settle time the curve doesn't know about. The line then carries its
last pre-settle price to the end of the graph instead of jumping to the payout, and the caption says "N of M lines
haven't settled". It happens whenever the path was read after settlement but the poll hasn't caught up, and permanently in
the CR-01 case. The refetch gate has the same split: it refetches when `allSettled` (from the settlements state) flips,
while `final` is computed from the path's lines. A path line without `settledAt` (Kalshi omits `settlement_ts`) is never
`final`, so every reopen refetches it, against the spec's "reopening doesn't refetch".

**Fix:** in `holdCurve`, prefer the path line's own settlement (`value` → payout, `settledAt ?? closeTime` → time) and
fall back to the bet line's. Better still, pass the path's settlement into `eventBet` so the badge and the curve read the
same fact. Make `final` follow the backend's cache rule (every line finalized), not `settledAt != null`.

**Test:** `holdCurve` given a bet whose lines have no settlement and a path whose line has `value: 1` and a `settledAt`.
Assert that the last point is the payout.

### CR-05 (LOW, REASONED) - an unsettled line's span runs to now and can exceed Kalshi's candle cap
**Where:** `KalshiService.java:559-563` (`holdEnd`), `KalshiClient.candleBatchSize`.

**What happens:** a line with no settlement answer (`s == null`), or with neither `settledAt` nor a past `closeTime`, ends
at `now`. The test `usesTheReportsScopingAndSpansFromTheNewsToTheLastSettlement` pins this. `candleBatchSize` floors at
1 market per call, so once news→now passes about 10,000 minutes (about 6.9 days), one market × the span is over Kalshi's
measured cap. Kalshi then returns 400, the controller answers 502/"Couldn't read Kalshi", and Try again fails the same way.

Two realistic triggers. The first is opening an old night's bet when one ticker is missing from `/markets?tickers=`. The
second is the `fromNow` scoping (no stored markets): `scopedMarkets` then takes the team's markets open *now* (tomorrow's
game), so every line is unsettled, the span runs from an old news time to now, and none of the tickers are the bet's
anyway. Even under the cap, the fetch spans days of candles for nothing.

**Fix:** cap the span. An unsettled line ends at `min(now, closeTime ?? newsAt + 24h)`. Skip, or clip to the cap, any line
whose span is still too long, and report it as "no prices". For `fromNow`, the hold path should take the report's rows'
tickers, not re-scope the open markets.

**Test:** `holdEnd(null, newsAt + 8 days)` is capped, and `candlesBatch` is never called with a span over 10,000
minutes.

### CR-06 (LOW, VERIFIED) - running total vs night total when a settled line has no time
**Where:** `kalshiBets.ts:146` (`settledAtMs` needs `settledAt ?? closeTime`) and `352` (`runningTotal` requires
`settledAtMs`), with the caption at `AdminKalshi.tsx` ~2003.

**Reproduction D:** bet `a` is settled with `settledAt` and `closeTime` both null, bet `b` is settled normally. `nightBets`
gives heldPnl 200 and heldPending 0. `runningTotal` ends at 100 with `left = 1`. The panel would show a +$200 hero, no
waiting pill, a running total ending at +$100, and "1 bet not settled yet is left out". That is a count and a label from
two sources, and the label is false. Kalshi has sent `close_time` on every market measured, so this is latent.

**Fix:** keep `runningTotal`'s count of these bets apart from `left` (`settledNoTime`), and caption it "settled, time not
known", or fall back to the last price point's time. Assert `steps.at(-1).total === nightBets.heldPnl` whenever
`left === heldPending`.

### CR-07 (LOW, VERIFIED) - lines that settled before the buy
**Where:** `kalshiBets.ts:297-298`, `AdminKalshi.tsx:826-828`.

**Reproduction A:** a settled bet whose only line settled 2 minutes before the buy gets `points = []`, so the panel shows
"No prices to draw yet. They come in as Kalshi quotes the lines." for a bet that has a held result.

**Reproduction B:** one of two lines settled before the buy. Its `settles` entry is at −2 min, which is not in the grid, so
`HoldGraph` plots the mark at x < plot left with `v = end` (the final value, not its own) and a tooltip "worth <end>". This
is rare: news logged after a line has already closed.

**Fix:** if `end < entryAtMs` and the bet is settled, return two points `[entry, end]`, both at `heldPnl`, with a
caption. Filter or clamp `settles` to `t >= entryAtMs` in `HoldGraph`, or start the grid at
`min(entry, first settle)`.

### CR-08 (LOW, REASONED) - hold path cached per news id, not per scope
**Where:** `AdminKalshi.tsx` (`holds: Record<number, HoldEntry>`, `loadHold(n.id, report.allSeries)`).

**What happens:** the path is fetched with the report's `allSeries`. If the event is run again with the other setting, the
bet's lines change, but `holds[id]` is kept, and if it was `final` it is never read again. The new lines are missing from
the path, so they draw flat at their cost until their settle step. The caption admits "N lines have no price in this
stretch", but it would be wrong to. Key the entry by `${id}|${allSeries}`, or clear `holds[id]` when a report for `id`
lands.

### CR-09 (LOW, REASONED) - tooltip position in a scaled SVG
**Where:** `KalshiMoneyChart.tsx:183, 269`. The SVG has `width={w}` with `w ≥ MIN_W = 260`, and CSS scales it down
(`max-width:100%`). `hover.x` is in SVG units but is used as CSS `left`. When the box is under 260px (a narrow phone with
nested padding), the tooltip sits right of the crosshair. Scale by `box.clientWidth / w`. Check it on the phone-width
acceptance pass.

### CR-10 (LOW, REASONED) - leftovers
- `styles.css:7814-7816, 7894`: `.kx-held` and the `held` grid area no longer have an element (`ResultSlot` stopped
  rendering it). Remove them, or the grid keeps an empty track if `grid-template-areas` names it.
- `kalshiNight.ts:688`: "since 0's bet is long closed" is no longer true under holding (see CR-02).

## Checked and clean
- **Last point = `heldPnl`:** for NO side, scalar, a line never quoted, and a settle time from `closeTime`. At
  `end = max(settledAtMs)`, every line is at `contracts × payout`, so Σ − cost = Σ heldPnl. `settledAtMs` is set only when
  `value != null`, so a payout always exists. The tests pin the end, NO-side math, scalar, carry-forward and an early YES
  jump.
- **`runningTotal`:** settle-time order with an id tie-break; `steps − 1 + left === nightBets.bets`. `real` uses the same
  filter as `nightBets` and `listCategory` (side, not skipped, lines > 0). The last step equals the night held total,
  except in CR-06.
- **Time units:** points in epoch seconds become ms (`t * 1000`). `settledAt` and `newsAt` are ISO strings parsed with
  `Date.parse`. `entryAtMs` and `buyAtMs` are ms. Nothing is mixed.
- **ET ticks:** epoch arithmetic across midnight is fine, and a UTC whole hour is an ET whole hour (ET offsets are whole
  hours, DST included). 2h and 3h steps fall on UTC multiples, so they may read 7 PM / 10 PM / 1 AM. That is legible, not
  wrong.
- **`candlesBatch` sizing for a ~10 h span:** `candleBatchSize` gives 10,000 / 602 = 16 markets per call, so 80 capped
  markets take 5 calls. For the over-cap case, see CR-05.
- **Caching:** cached only when every line is `finalized()`. An open path is never cached, which is tested both ways.
  `holdEnd` uses a past `closeTime`, else now.
- **The `scopedMarkets` extraction:** the filter, sort, cap, `fromNow` fallback and `skipped` are byte-for-byte the old
  code. `report()` reads `stored`, `markets`, `skipped` and `fromNow` from the record exactly as before.
- **`api.ts`:** `KalshiSettlement` has `settledAt` and `closeTime`. `KalshiHoldLine` and `KalshiHoldPath` match the
  records field for field (Instant → ISO string, BigDecimal → number, `List<List<Object>>` with nulls →
  `[number, number|null, number|null][]`).
- **No `Map.of` with nullable values** on the new path (it builds a `LinkedHashMap`). `Arrays.asList` holds the nulls.
- **Access:** `/api/admin/kalshi/news/{id}/hold-path` sits under `WebConfig`'s `/api/admin/**` `AdminGateInterceptor`.
  An unknown id gets a 404, and a Kalshi failure goes through the controller's `KalshiException` handler.
- **Lesson #76:** no new or changed `@Component` constructor.
- **Leftover sold text in `AdminKalshi.tsx`:** none. Only "would sell for" in the graph caption and "none for selling,
  since nothing is sold" in the fee line remain, both deliberate. No `soldPnl`, `linesSold`, `exitPnl` or `rode` remain
  anywhere in non-test web source.
- **Lifecycle:** `loadHold` aborts the previous request per id and all of them on unmount, and an aborted request never
  sets state. The `HoldGraph` effect fires once per first open, then once more when the bet settles. It doesn't double
  fetch on mount (the loading entry flips the dependency first).
- **The chart's style test** reads `styles.css` with `readFileSync`, not `?raw` (the Vitest CSS stub trap).
