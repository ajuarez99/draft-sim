# Kalshi page: "If we'd bet on the news" (2026-12-07)

## Why

Allan, 2026-12-07: the page still didn't answer the question it exists for. The question is "if we put money in right
after the news, how would we have done?" The page reported stale-quote mechanics: delay ranges, fills at the old price,
and edge measured against the post-move mid. Nobody reading it could get from those numbers to a dollar answer.

## What's there now (before this change)

- `StaleAnalysis` (backend) measures, per market, the pre-news quote, the first move, and OTHER traders' fills at
  the stale quote with edge against the post-move mid (`fills`, `StaleAnalysis.java:130`).
- `AdminKalshi.tsx` opens with the two watcher panels. Then come the logged news, the per-event minis ("moved",
  "median held", "at old price", "after fees") and the night totals in the same terms.

## Design

Per news event, one simulated bet:

| Choice | Rule | Hindsight? |
|---|---|---|
| Side | The way the moved markets' midpoints went: mostly down = NO on every line, mostly up = YES. A tie = no bet. | Direction only. It stands in for reading the news. |
| Lines | Every market of the event with a pre-news quote, not only those that moved. | No |
| Entry | `reaction` s after the news (30 s / 1 / 2 / 5 min). Candles give the WORST price in the minute that holds that moment (highest ask, lowest bid). The poller's quotes give the exact one. A side pulled in that minute means no offer. | No |
| Stake | Split evenly across the lines; fractional contracts. | No |
| Exit A | Sold at the report window's end (default 30 min) into the bid. | No |
| Exit B | Held to Kalshi settlement (`settlement_value_dollars`). | No |
| Fees | `0.07 × p × (1 − p)` per contract per trade, rounded up to the cent. None at settlement. The rate is still not checked against Kalshi's fee page. | n/a |

Measured on the live API, 2026-12-07: **an inactive player's props settle "scalar" at a "fair price"** (market rules:
"If a player is inactive … the market settles to a fair price"). 17 of the last 1,000 finalized points markets settled
this way. So a bet on "he's out" pays roughly nothing if held. Only selling into the repriced market can win. The page
says so whenever a scalar settle shows up in the night's bets.

Backend additions: `MarketRow.entries` (one `EntryQuote` per reaction time already past),
`exitAfterSeconds/exitBid/exitAsk` (null while the window is open), and `GET /api/admin/kalshi/settlements?tickers=`
(Kalshi `GET /markets?tickers=`, in batches of 50). Finalized answers are cached for good. Everything else is fetched
again on tonight's 30 s refresh.

Page order is now: the bet answer for the selected night (night picker, stake, reaction time, the "Work it out" button,
three big numbers: sold, held, staked), then the logged news, then the watchers, then the caveats. Each event row shows
"Bet NO / YES", the sold P&L, the held P&L, and lines moved. Its report opens with the line-by-line bet table, above the
existing price-move detail.

## Not built, and why

- **Order-book depth.** Candles don't carry size, so the bet assumes the whole stake filled. The page says so.
- **News direction from the news text.** The side is read from the price move. A classifier over notes and injury
  statuses would remove the hindsight, but notes are free text and auto events have none.
- **A real news time for auto events.** Their clock starts at the first price move. The page says you'd only be that
  fast if you saw the news before the market moved.
- **Persisting stake and reaction choices.** Not needed yet.

## Acceptance

- A NO bought at the stale bid and sold after a drop shows a profit. Reacting after the move earns less than reacting
  before it. Fees lower the net. (`kalshiBets.test.ts`)
- The worst-price-in-minute, carry-forward and pulled-side cases are pinned in `StaleAnalysisTest`.
- Live: the Nov 30 night (21 events, local DB on :5434) shows real settlements and a dollar answer at the top of the page.

## Amended after review and live run (2026-12-07)

- **Unsellable lines (CR-01, also seen live):** the first build dropped any event with a line that had nothing to sell
  into at the window's end, so the losing lines vanished from "sold" and 8 of 20 bets went uncounted. Such a line now
  rides to settlement (`LineBet.rode`), and the panel says how many did.
- **Settlements URL (CR-02, measured):** 200 tickers made a ~7.6 KB URL. 290 got a 400. Batches are now 100.
- **No player named (CR-03):** a manual event without a player covers the whole team, where teammates move the other
  way. Such events get no bet.
- **Repeat events (CR-05):** the same player again inside his earlier bet's window would bet the same markets twice.
  The repeat gets no bet.
- **Settlement reads (CR-04):** these now use the non-priority rate-limit lane and wait until a "Work it out" run
  finishes.
- **Stake input (CR-08):** can be cleared now.
- **Window end (CR-06):** a reaction time past the window's end now says so.
- **Not fixed (CR-07, low):** at the window's last minute, that minute's candle can fall outside the fetched range. The
  entry is then the previous minute's close, still labelled "worst price that minute". This only affects a 5 min
  reaction with a 5 min window.

Live, the night of Nov 30, 2026 (21 auto and test events, all in-game; local DB :5434): $100 per bet, 1 min after,
16 bets. **Sold 30 min later: −$356.64 (2 of 16 won). Held to settlement: −$25.92 (6 of 16 won).** Malik Monk's 12
bet lines settled "scalar" (he didn't play). On these in-game requotes, crossing the spread twice at the worst price
in the minute costs far more than the stale-quote edge the old totals showed (+$46.22 across other traders' fills).

## Amended 2026-12-07: report build made faster

A night's "Work it out" took ~8-10 s per event: two Kalshi calls per market (candles + trades), ~20 markets each, through
an 8/s gate.

Measured on the live API:
- Every call costs 50 tokens of a 600-token bucket. Sustained ~7 calls/s barely drains it, so ~6-7 calls/s is the real
  ceiling and raising `MAX_REQUESTS_PER_SECOND` would not help.
- `GET /markets/candlesticks?market_tickers=` returns byte-identical candles for many markets at the cost of one call.
  Its limits are 100 markets and markets × span-minutes ≤ 10,000, so 25 markets for the 6 h 30 min span.
- `/markets/trades` ignores event/series/tickers filters.

Now:
- Candles come in one batched call per report (25 markets each).
- Trades are read only for markets that moved. Nothing was worked out from an unmoved market's trades; its "Traded"
  column is gone, with a note.
- A 22-market event with 13 moved makes 14 calls, down from 44.

Measured live, fresh builds: 18 markets (all moved) 2.9 s, 21 markets (12 moved) 5.1 s, 24 markets (14 moved) 2.4 s. The
Dec 7 per-event P&L was unchanged.
