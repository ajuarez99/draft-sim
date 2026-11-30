# Kalshi stale-prop watcher (admin page)

Source: `kalshi_stale_watch.py` (added to the main checkout untracked, 2026-11-30) and its handoff. This
moves the script into the backend and gives it a page at `/admin/kalshi`, behind the existing admin token
(`/api/admin/**` is already gated by `AdminGateInterceptor`, WebConfig).

**Question it answers:** after injury/lineup news breaks, how long do Kalshi NBA player props keep their
pre-news quote, and how many contracts trade at that stale quote before it moves?

Read-only against Kalshi's public market-data API. It never places, cancels or prices an order.

## What was checked live (2026-11-30, from this machine, against the real API)

The script had never run against Kalshi. Its four unverified assumptions, measured:

| Assumption | Result |
|---|---|
| `yes_ask_dollars`, `last_price_dollars` exist | **Yes.** Also `yes_bid_size_fp` / `yes_ask_size_fp` (size resting at the best quote) |
| Label field | `yes_sub_title` = `"Coby White: 30+"`. `title` = `"Coby White: 30+ points"` |
| Trade quantity | `count_fp` (string, fractional); price `yes_price_dollars`; `taker_side` `yes`/`no`; `created_time` ISO |
| Other stat series | `KXNBAREB`, `KXNBAAST`, `KXNBA3PT`, `KXNBAPRA`, `KXNBASTL`, `KXNBABLK` all list open markets |

Two findings that change the design:

1. **Candlesticks carry bid/ask OHLC**, not only trade prices: each 1-minute candle has `yes_bid{open,high,low,close}_dollars`
   and `yes_ask{...}`. So the "before vs after news" analysis can be rebuilt **after the fact** at one-minute resolution,
   with no poller running. The handoff's "backfill mode" is therefore the default path, not an add-on.
2. **The market ticker names the player's team**: `KXNBAPTS-26NOV30WASCHA-CHACWHITE3-30`, where the third segment starts with
   `CHA`. The script matched on the event's two teams, so DET news also showed DEN's props. Matching the player's
   own team cuts that noise in half without any name lookup.

## Design

- **News log** (`kalshi_news`): time, team code, optional player name, note. Time defaults to now but can be set
  (you log a tweet you saw two minutes ago).
- **Report per news event, computed on demand**: for the matching markets (player's team, optionally a player-name
  substring on the label), fetch 1-minute candles from 30 min before to 30 min after, and public trades from the news
  time to the first move. Per market:
  - pre-news bid/ask = close of the last candle ending at or before the news time
  - first move = first later candle whose bid or ask high/low differs from the pre-news value by >= threshold (3¢ default,
    the script's arbitrary constant, still labelled arbitrary)
  - delay = a bound, not a point: the move happened within the minute ending at that candle, so the page shows
    `≤ N s` from candles. When the poller has seconds-resolution quotes for the window, those are used instead and the
    row says so.
  - traded in window = all contracts in `[news, move]`; **stale fills** = trades priced at the pre-news quote ± 1¢
    on the side the taker hit (yes-taker at the old ask, no-taker at the old bid). The script counted everything.
  - edge estimate per stale fill, before fees: |post-move mid − fill price|. Fee shown alongside:
    `0.07 × p × (1 − p)` per contract (the handoff's taker figure — not verified against Kalshi's fee page here).
- **Optional live poller** (seconds resolution). Off at start; switched on from the page (in memory, so a deploy turns it
  off) or by `KALSHI_POLL_ENABLED=true`. Stores **only quote changes** (`kalshi_quote`), not every snapshot: the full
  points series alone was 342 open markets at the time of writing, and storing every 15 s snapshot for seven series
  would be millions of rows a day in the shared Postgres.

### Amended after live verification (2026-11-30)

- **Poller change key is price only.** The first build stored a row when bid, ask *or the size at either* changed.
  Measured on the points series: 129 of 468 change rows (28%) were size-only. Sizes are still stored on each row;
  they just don't trigger one.
- **Poller volume, measured:** ~470 price/size changes in ~50 s on points markets alone, pre-game on a 7-game night.
  "Millions of rows a day" in the design above was a guess at the time; this measurement supports it. So the poller
  now **auto-stops** after a set number of hours (default 6, max 24, both arbitrary) and **deletes quotes older than
  14 days** each time it starts (arbitrary: the handoff's two-week collection window).
- **The poller bypasses the 5 s markets cache.** With a 5 s interval it was re-reading the cached list every other
  tick and storing nothing.
- **Startup bug found only by running it:** `KalshiService` had two constructors and Spring refused to start.

## Not built, and why

- No order placement, no auth'd Kalshi calls, no orderbook endpoint (docs disagree on auth; not needed).
- No automatic news source (NBA injury-report PDFs, tweets). Logging stays manual; the handoff itself notes beat writers
  beat the PDF.
- No "decide if it's worth it" verdict. The page shows the numbers per event and a running summary; the call is Allan's.

## Acceptance

- Page refuses without the admin token; the backend refuses `/api/admin/kalshi/**` without it.
- Logging news for a team with live games returns that team's current props.
- A report for a news event at a time with real quote activity shows pre/post quotes, a delay bound and trade counts that
  match Kalshi's own candle/trade data for that window.
- Poller start/stop works and writes only changed quotes.

## Automatic news (added 2026-11-30, after Allan: "i dont want to do it")

Manual logging was the part nobody would keep doing. `KalshiNewsDetector` now logs news by itself:

- Every 10 s it reads every open NBA prop (7 series) and keeps only games ESPN's public scoreboard says are `pre`
  (not tipped off). In-game props move constantly, so watching them would be noise.
- `BurstDetector` (pure, tested) groups markets by player (ticker segment, same in every series). A burst is at least
  3 of that player's markets, and at least 40% of them, moving 3¢ or being pulled within 120 s of the oldest snapshot
  in the window. The news time is the first move. 30-minute cooldown per player. All thresholds ARBITRARY.
- Each detection is a `kalshi_news` row with `source = 'auto'` (V53), labelled with ESPN's injury note when ESPN lists
  that player. Stores no quote rows, so it can run all season. On by default; `KALSHI_AUTO_DETECT=false` turns it off;
  the test JVM turns it off in build.gradle.kts.
- Fails closed: a Kalshi market whose game ESPN doesn't know is never watched, and its event shows on the page. The
  ESPN-to-Kalshi codes NO/SA/WSH were confirmed live; GS/NY/UTAH are guesses that will show up there if wrong.
- "Analyze all" on the page runs every event's report and totals them.

Sources considered: ESPN injuries JSON and the NBA's official injury-report PDFs both work but arrive after the
tweets, so they label rather than time. Underdog NBA posts live only on X (paid API); its Bluesky mirror stopped on
2026-03-04 and its site is articles, not a feed.

Verified live 2026-11-30: watched only NOP @ SAC (the one game not yet tipped, 220 markets), ignored the in-progress
games, matched every Kalshi team to ESPN. In a few minutes before tip-off it fired 0 times. That's a tiny sample; the
false-positive rate and whether it catches real news are both UNMEASURED.
