# Kalshi page: hold to settlement, with money-over-time graphs (2026-12-07)

## Why

Allan, 2026-12-07, after running a night: "this doesn't make sense, I would buy at news occurrence but then sell when the
bet is settled … no the table, I need a graph on how much money I win or lose during the time."

He was asked and answered:
- **Result:** hold to settlement ONLY. The "sold N min later" ending leaves the page entirely: rows, badges, game sums,
  night totals, the bet slip and the record pills.
- **Graphs, both of them:**
  1. Inside an opened bet: the bet's profit or loss from the minute it was bought until it settled, marked to what you
     could sell for each minute and ending at the settled payout. It replaces the line-by-line table as the main view.
  2. At the top: the night's running total, cumulative profit or loss as each bet settles, in time order.

## Measured facts (live Kalshi API, 2026-12-07)

- Every market carries `settlement_ts` (when it settled), `close_time`, `status`, `result` and `settlement_value_dollars`.
- **Props close early:** `can_close_early: true`, "will close and expire early if the event occurs". A YES line settles the
  moment the player reaches it, often mid-game.
  - Example: `KXNBAPTS-26DEC07GSWNOP-NOPJGREEN4-30` closed 03:48:07Z and settled 03:50:09Z, against an expected expiration
    of 04:00Z.
  - So each line's graph ends at its own `settlement_ts`, and a bet is settled when its last line is.
- **An inactive player's props settle "scalar" at a fair price** (already handled; see `claude/kalshi-what-if-bets.md`).
- **Batch candles:** `GET /markets/candlesticks?market_tickers=` (already in `KalshiClient.candlesBatch`). Limits are 100
  markets and markets × span-minutes ≤ 10,000. News to settlement is about 10 h ≈ 600 min, so about 16 markets per call.
  `candlesBatch` already sizes batches from the span.
- **Rate:** ~6-7 calls/s is Kalshi's real ceiling (cost 50 of a 600 bucket). Don't raise `MAX_REQUESTS_PER_SECOND`.

## Design

### Result everywhere = held to settlement
`kalshiBets.ts` and `kalshiNight.ts`:
- The row result, badge, edge, tint, game sums, night totals and record pills all follow `heldPnl`.
- The badges are **Won / Lost / Even** once every line has settled, and **Waiting** before that (neutral pill, with
  `title="Kalshi hasn't settled every line yet"`).
- The hero is the held P&L. While waiting it shows `–` with the label "settles after the game", or, when some lines have
  settled, "3 of 5 lines settled".
- Remove the sold ending from the UI: `soldPnl` / `exitPnl` / `rode` / "sold N min after" / "Returned if sold" / "if sold"
  sums.
- The backend can keep computing `exitBid/exitAsk` (cheap, and the price-move detail still uses the window). Just stop
  showing the sale.
- Remove the bet panel's sold big number and its "nothing to sell into" notes. The panel's big numbers become:
  - **Held until Kalshi settled** (the hero), with record pills `[5 won] [3 lost] [1 even] [2 waiting]`.
  - **Staked**, with "returned $X" once every bet has settled.
- Update the "How the bet is worked out" copy to describe holding to settlement and drop the selling text. Keep the
  scalar, hindsight and Auto-timing caveats. Keep the fee line, now one fee (on the buy only; none at settlement).
- Existing tests that pin the sold ending: rewrite them for held. Keep the scalar / fair-price test. Keep the invariant
  `won + lost + even = settled bets`.

### Backend: the prices a held bet went through
1. **Extend `KalshiClient.Settlement`** with `settledAt` (`settlement_ts`, Instant, nullable) and `closeTime`
   (`close_time`, nullable). Mirror both in `web/src/api.ts` `KalshiSettlement` (`settledAt: string | null`,
   `closeTime: string | null`). This is a hard rule: field for field, in the same change.
2. **New endpoint** `GET /api/admin/kalshi/news/{id}/hold-path`, admin-token protected like its siblings.
   - **Tickers:** the same market list the report uses (reuse the scoping in `KalshiService.report`: subject filter,
     points-only rule, `MAX_REPORT_MARKETS`).
   - **Span:** from the news time to the latest of the lines' `settledAt`. For a line not settled yet, its span ends at
     `min(now, closeTime)` when known, else now.
   - **Data:** read the lines' settlements first (`client.settlements`), then the candles in one `candlesBatch` over the
     span.
   - **Returns:** `{ newsAt, lines: [{ ticker, series, label, settledAt, closeTime, result, value, points: [[epochSec,
     bid, ask], …] }] }`. Points are 1-minute candle closes, with bid / ask the yes_bid / yes_ask close. A side missing in
     a candle carries the last known value forward, matching `StaleAnalysis`'s carry-forward. A null means never known.
   - **Caching:** cache the answer once every line is finalized, the same way finalized settlements are cached. Never
     cache a path while any line is open.
   - **Tests:** the span and ticker selection, the carry-forward, a finalized path cached, and an open path not cached.
   - **Lesson #76:** with any new or changed `@Component` constructor, exactly one is `@Autowired`. Start the app.
3. Add the matching api.ts type and a `getKalshiHoldPath(token, newsId, signal)` helper.

### Web: per-bet graph (inside the opened bet)
- **Loaded lazily** the first time a bet is opened. A per-id cache lives in NewsList state, and reopening doesn't refetch.
  A loading line shows meanwhile, and an error line offers a retry.
- **Math:** pure functions in `kalshiBets.ts`, `holdCurve(bet: EventBet, path) → { t: number; pnl: number }[]`.
  - Use the bet's own lines: contracts and side from `EventBet.lines`, entry at the reaction time.
  - At each minute from the entry time to the last `settledAt`, each line is worth either:
    - its sell price, contracts × (YES: `bid`; NO: `1 − ask`), or
    - once that line's `settledAt` has passed, contracts × its settled value (YES: `value`; NO: `1 − value`).
  - pnl(t) = Σ line values − stake − entry fees. No exit fee: the curve is "what it's worth now", and it is labelled that
    way.
  - The last point (at the last `settledAt`) must equal `bet.heldPnl` (test it).
  - A line with no price at a minute counts its last known value; before any price is known it counts its entry cost
    (pnl contribution 0) until a price appears.
  - Tests: the end equals `heldPnl`, an early-settling YES line jumps to $1 at its `settledAt`, NO-side math, the scalar
    end, and the carry-forward.
- **Chart (dataviz rules):**
  - A single series, so no legend: the title names it, "Profit or loss if held, by time".
  - One 2px line. The area between the line and $0 is filled in a light tint, `--up` above zero and `--down` below (a
    diverging pair, the page's existing tokens).
  - A $0 baseline in the axis colour, and recessive grid lines.
  - **X:** ET clock times from the buy time to settlement, with ticks every hour, plus marks for:
    - "bought" at the start, with a small marker and label;
    - each line's settle time, as a small tick on the line, with the hover naming the line and "settled YES / NO / fair
      price";
    - "settled" at the end, with the end value direct-labelled, e.g. "−$18.06".
  - **Y:** dollars with signed labels.
  - **Hover:** a crosshair plus a tooltip, "8:42 PM · worth −$12.40 · 3 of 5 lines settled". The hit area is the full plot
    width.
  - Text wears text tokens, not the series colour.
  - Size: about 640×220 on desktop and full width on a phone, using the same width handling as `KalshiPriceChart.tsx`.
    Reuse its SVG approach and helpers where they fit.
  - `role="img"` with an aria-label that names the end value and says the lines are listed below.
- **The table view stays, as the accessible and auditable fallback** (dataviz rule: a table view exists). The existing
  line-by-line table moves into a collapsed `<details>` under the graph: "Show the N lines".
  - The table drops its "Sold N min after" column and keeps Line, Entry and Settled (Hit / Missed / DNP / Pending).
- **The slip strip:** Side, Stake, Bought ("1 minute after the news" / "after the first move"), Returned (once settled)
  and Profit if held. Drop the sold items.

### Web: the night's running total (top of the bet panel)
- Put it directly under the panel's big numbers once at least one bet has settled.
- **Data:** settled bets only. Each bet settles at the max `settledAt` of its lines, so the settlements need `settledAt`
  (item 1).
- **Series:** a step line of the cumulative held P&L in settle-time order. It starts at $0 at the first bet's buy time and
  steps at each bet's settle time.
- **Chart:**
  - One series with no legend, titled "Running total if held, by time".
  - The same tint-to-zero, $0 baseline, ET hour ticks and signed $ axis as the per-bet graph.
  - A dot (≥8px) at each step.
  - The hover tooltip reads "10:48 PM · Jalen Green settled −$13.11 · total −$84.20". Clicking a dot opens and scrolls to
    that bet's row (it calls the same open handler as the chevron).
  - The end value is direct-labelled.
  - Under the chart, muted: "N bets not settled yet are left out" when N > 0.
- **No-data states:** nothing settled yet shows "The running total starts when Kalshi settles the first bet (after the
  games)". With no bets, hide it.
- Put shared chart pieces (scales, axis, crosshair) in a small `web/src/components/KalshiMoneyChart.tsx` used by both
  graphs.

### Not changing
- The detector, the timeline, row grouping, the filter, repeat nesting and the price-move detail.
- Fetching trades only for moved lines (still used by the price-move detail).

## Acceptance
- The unit tests above. tsc, the Kalshi web tests and the backend Kalshi tests pass. **The backend starts** (`bootRun`).
- Live on :5290:
  - **Nov 30:** every line is settled. The per-bet graph ends at the bet's held P&L, the running total's last value
    equals the panel's held total, and an early YES settle shows as a jump.
  - **Dec 7:** the games have finished by tonight. Waiting badges show before settlement and graphs after.
  - **Phone width:** both graphs fit with no horizontal scroll.

## Amended after review 2026-12-07

Two reviews read the built feature: the bug-hunting code review (`claude/kalshi-hold-to-settlement-code-review.md`,
CR-01 to CR-10) and a design review. This note says what changed, and where it overrides the text above.

**Rules that changed**
- **Repeat nesting (CR-02).** The spec's "Not changing: repeat nesting" is amended. A later news item for the same player
  is a repeat while the anchor's bet is still held, that is until it settles (`anchorOpenUntil` in `kalshiNight.ts`), not
  for the report window. It nests under the anchor and buys nothing, so one outcome is never counted twice. An anchor
  with no bet (no report yet, no side, nothing to buy), or one settled with no settle time, still uses the report window.
- **A null in the hold path (CR-03).** The spec said "a null means never known". It now means "no real quote at that
  minute": never quoted yet, or PULLED (Kalshi's 0/1 placeholder) after a real quote. A candle that omits a side still
  carries the last value (backend); a pulled side is null from then on until a real quote returns. The web tells the two
  apart by order. Before a line's first quote it counts what you paid. After one, a null minute is NOT drawn, rather than
  marked to the stale pre-pull price (that was the most misleading minute: the news minute). The buy minute always draws
  (a pulled line counts its cost there). The caption says how many minutes were left out. Chosen over a separate marker
  because the order already carries the distinction, and over carrying the price because there is nothing to sell into.
- **One source for a line's settlement (CR-04).** `holdCurve` takes each line's payout and time from the path's own
  `value` and `settledAt ?? closeTime`, and falls back to the settlements state. `HoldLine` gained `finalized`
  (`api.ts` too), and the web's "final" (stop re-reading) is the backend's cache rule: every line finalized
  (`pathIsFinal`).
- **Span cap (CR-05).** A line's curve ends at its settlement, else `min(close time, now)`, and never later than
  news + 48 h (`MAX_HOLD_SECONDS`, ARBITRARY, hand-set), so one market's candle request stays under Kalshi's 10,000
  limit when a night is a week old. An event with no stored markets returns an empty path instead of reading what is
  open now (it would be tomorrow's game).
- **The settlements poll is not gated on the report window (CR-01).** A held bet needs entry prices and the settlement,
  not the window's end. `tickersToSettle` is the one place that decides which lines to ask about.

**Smaller review fixes**
- CR-06: `runningTotal` returns `settledNoTime` beside `left`; the page captions "settled but Kalshi sent no settle time".
- CR-07: every line settled before the buy gives two points at the result with its own caption; a line settled before the
  buy has no mark and pays from the start.
- CR-08: the hold cache is keyed by news id and the "all stats" setting.
- CR-09: the tooltip position is scaled with the SVG when the box is under its minimum width.
- CR-10: dead `.kx-held` CSS and its grid row removed; the "long closed" comment replaced.

**Design review fixes**
- Night hero: tinted only once something has settled, by the cent-rounded kind ("–" and $0 are not green); the label reads
  "held, 7 of 12 bets settled" while any are waiting (`heldHero`, one source for the count and label). The 0 won / 0 lost
  pills are hidden.
- A part-settled bet shows muted "So far, 2 of 5 lines settled: +$X" on the slip and the table footer, with no win or
  loss colour.
- Wording: "−$12.40 so far" replaces "worth −$12.40" in tooltips; one plain caption under the graph ("Each minute shows what
  you'd have made or lost if you sold then, after the buying fee. It ends at Kalshi's payout.") followed by short caveats;
  "(after the games)" dropped; the "Lines, $X split evenly" heading moved inside the folded table.
- Chart: the end value moved into the title row (right margin 16 px, so nothing clips); the start marker is a ring; a
  step line reads the last point at or before the pointer; the tooltip sits near the point, sizes to its text and is not a
  live region.
- Input: a touch keeps its tooltip after the finger lifts and clears on a tap elsewhere or Escape; the chart is focusable
  and the arrow keys, Home and End step the crosshair; each running-total dot is a focusable button (Enter or Space opens
  its bet). The chart's role is `group` (an `img` makes its children presentational).
- The Waiting pill's reason is visually hidden text as well as a title.

**Not done / still to check in a browser**
- The settle MARKS on the per-bet curve are hover-only; keyboard users reach the same facts through the folded line table.
- Nothing here was run against the live Kalshi API or in a browser: the phone-width fit, the tooltip placement near the
  top edge, the touch behaviour and the focus ring are unconfirmed outside jsdom.
- A bet in the page's repeat rule is judged from the settlements state; the graph reads the path's own settlement, so for
  a few seconds after settlement the badge and the graph can differ until the 30 s poll catches up.

## Amended after live check 2026-12-08

The Nov 30 night showed four things; each is changed here and overrides the text above where they differ.

- **Pulled minutes are a gap, and one pulled line no longer drops a minute.** A minute is left out only when pulled lines
  hold MORE THAN HALF the stake (exactly half still draws). Below that, each pulled line is valued at its last real quote
  and the point carries `stale` (tooltip: "2 of 19 lines had no quote, valued at their last price"). Left-out runs are
  `HoldCurve.gaps`: the chart breaks the line and the tint there, shades a run of 2+ minutes with a hatched band, and the
  hover inside it reads "no quote to sell into". The end point is still `heldPnl`. Replaces CR-03's "that minute is not
  drawn" for the partial case.
- **Running total x-axis** starts before the first settle (10% of the settle span, at least 10 min), not at the first buy.
  The "first bet" marker is gone; "First bet bought 9:34 PM" is in the note under the chart. Spans under two hours tick
  every 5/10/15 min. Dots are no longer pointer targets themselves (still keyboard stops): the hit area picks the nearest,
  so dots a few px apart are each reachable.
- **Title value** says "Final" when no bet is waiting and "So far" while some are (was always "Now").
- **Phone:** the "bought" word is dropped under 420 px wide (it sat on the "$0" axis label); the ring and tooltip stay.

## Live verification (2026-12-08, about 12:40-1:00 AM ET, bootRun :8190 + vite :5290 from this worktree)
- The backend started (health: weightsLoaded true), so lesson #76 is clear.
- **Nov 30:** the panel shows +$94.56 held, 5 won and 8 lost. The 13 row results sum to exactly +$94.56, and the running total reads "Final +$94.56".
  - The running total covers 12:32-1:05 AM with 10-minute ticks.
  - The Sabonis graph ends at +$165.02, with jumps at the line settles. After the stake-weighted rule, it has no gaps.
  - The hover reads "12:21 AM · +$122.85 so far · 0 of 19 lines settled · 1 of 19 lines had no quote…".
- **Dec 7, run live during the games:**
  - At first, all 25 bets were Waiting ("held, 0 of 25 bets settled"), and the running-total placeholder showed.
  - Within about 40 s, the settlement poll had settled 18 of 27 with no reload, which verifies CR-01 live.
  - Those 18 rows sum to −$362.59 against the panel's −$362.56. The panel sums unrounded values and the rows are cent-rounded.
  - 8 won + 10 lost = 18, and the "9 bets not settled yet are left out" note matches the 9 Waiting badges.
  - A Horford repeat nested as "bet from 12:47:07 PM is still open", which is CR-02 as decided.
- **Phone (375px):** no horizontal scroll (scrollWidth 375). The per-bet chart drops the "bought" word.
- **Not checked:** real touch (finger-lift tooltip), keyboard focus ring and arrow stepping in a real browser, and a curve that actually has a hatched gap (none of the bets opened had one).
