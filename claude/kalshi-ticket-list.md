# Kalshi page: the news list as a bet history (2026-12-07)

## Why

Allan, 2026-12-07, on a prod screenshot of "Logged news": "this big ass table isn't very friendly … pretty it up … look at
betting websites." Each row was about 98 px tall across 1,750 px. Every row looked the same: team chip, name, the detector
note that repeated the name, "No reason found yet. Analyze it…", a time, a dead middle, "Not analyzed yet", and then
Analyze / chevron / Delete.

Design by the `ui-designer` agent (read the code only, nothing rendered). The open questions were settled by the parent
session with the designer's defaults, listed at the end so Allan can overturn them.

## Borrowed from betting sites (structure confirmed by search, visuals from convention, not screenshots)

- Sportsbook "My Bets" (DraftKings/FanDuel/Betfair): a result word on every ticket (Won / Lost / Open), a thin result-coloured
  edge, and a filter strip over the list.
- PrizePicks / Underdog: per-leg results inside a ticket (Won / Lost / DNP / Pending). DNP covers Kalshi's "scalar" settle.
- Action Network tracker: a record and P&L per group. Here that is a per-game subtotal.
- Kalshi portfolio: the side shown as a YES / NO pill.
- Not borrowed: neon fills, cash-out buttons, odds formats.

## Design (presentation only: no endpoint or payload change)

Anchors (worktree): AdminKalshi.tsx `EventRow` ~921, `NewsList` ~1063, `ReportView` ~795, `BetTable` ~697, bet panel
~1391-1517, list header ~1519 (the count bug is at ~1525), list render ~1621. kalshiNight.ts `directionFromNote` ~94,
`markState` ~562, `money/clock/cents` ~541. kalshiBets.ts `EventBet`, `nightBets`. KalshiTimeline.tsx `buildGroups`
(exported). PlayerFace.tsx `teamLogoSrc(sport, team)`. styles.css kx block ~7640-7850.

### List structure (inside `.panel.kx-list`)
1. **Panel head count fix:** it shows `news.length` across ALL nights while the list shows one night. It becomes
   "N events on <night>", from the same list the rows render.
2. **Timeline:** unchanged.
3. **`.kx-list-controls` strip** (flex, wrap, gap 8px 12px, margin 12px 0 4px). Do NOT wrap it in `.controls`:
   `.controls button` repaints buttons.
   - **Filter** `.segmented.sm` + `.segment` + `aria-pressed`, in `role="group" aria-label="Show"`:
     `All 42 · Not analyzed 30 · Bets 8 · No bet 4`. The counts come from the same maps the rows use:
     - Not analyzed = markState none / error / analyzing.
     - Bets = `bets[id]?.side && !skipped`.
     - No bet = analyzed and (`!side || skipped`).
   - **Order** `.segmented.sm`: `By game · Newest first`, default By game.
   - The existing `kx-settings` details stays below the strip.
   - If the filter leaves no rows: "No events match." plus a `.chip` "Show all".
4. **By game:** use `buildGroups(nightNews, ctx?.games ?? null)` so group titles match the timeline lanes word for word.
   - Each group is a `<section class="kx-game" aria-labelledby>` containing:
     - `h3.kx-game-head`: the title.
     - `.kx-game-sum`: `3 bets · if sold +$24.10 · if held −$8.00 · 2 not analyzed`, computed with `nightBets(groupBets)`.
       Omit any clause whose count is zero. Colour the signed amounts `.kx-pos` / `.kx-neg`. Its `title` reads "Counts only
       bets whose every line is known".
     - `ul.row-list.kx-events`: rows ascending by time.
5. **Newest first:** one flat list, newest at the top, no group heads.
6. **Repeat bursts** (By game only): an event whose subject matches an earlier event in the same group, within
   `settings.windowMinutes`, renders as `li.kx-event.is-repeat` directly under that first event. This is the same rule
   `skipReason` uses.
   - 36 px tall, indented under the "who" column, no logo, no reason.
   - Shows time · a "Repeat burst" tag · N of M lines moved · its own result slot · chevron.
   - It keeps its own id, report and disclosure.

### Row (EventRow rewrite)
Desktop ≥1200 px:
- `grid-template-columns: 76px minmax(240px,1fr) minmax(0,1.2fr) 260px 36px`
- `grid-template-areas: "time who reason result disc"`
- min-height 56 px, padding 8px 12px

561-1199 px:
- columns `64px minmax(0,1fr) 220px 36px`
- areas `"time who result disc" "time reason result disc"`

≤560 px:
- columns `minmax(0,1fr) 36px`
- areas `"who disc" "reason reason" "result result"`
- The time moves into the who line as a prefix.
- The result row uses `display:flex; justify-content:space-between`.

At ≥561 px the reason is one line with an ellipsis and the full text in `title`. On a phone it wraps.

- **time:** `clock(item.ts)` with seconds, `.mono`, 13 px, `--muted`.
- **who**, line 1: team logo 24 px (`teamLogoSrc('nba', team)`; `alt=""`; on error, hide the image) + `ATL` text (always
  rendered) + player name (15 px, 700) + the existing Auto / New pills. The Auto pill's `title` reads "Auto event: timed at
  the first price move".
- **who**, line 2 (13 px, `--muted`) replaces the repeated detector note:
  - Auto events: `10 of 24 lines moved · 5 down, 2 pulled, 3 widened` (non-zero counts, in words, no glyph arrows). An ESPN
    suffix becomes a `.kx-reason-tag`-style tag. An old-format note gives only "N of M lines moved".
  - Once analyzed: use the report's `marketsMoved of marketsWithQuote` instead, because the report recounts at the page's
    threshold and window.
  - Manual events: the note as typed.
  - Team news without a player: as today.
- **New helper** `noteFacts(note): { moved, of, espn } | null` in kalshiNight.ts:
  - New format: `/: (\d+) of (\d+) repriced/`.
  - Old format: `/^Auto: (\d+) of (\d+) .+? props repriced/`.
  - ESPN suffix: `/\. ESPN: (.+)$/`.
  - Unit-test both formats, plus a manual note returning null.
- **reason:** `ReasonLine`, but hidden when `reason.kind === 'none'`, so the repeated "No reason found yet…" goes away
  (the Analyze button says it). When the reason is an ESPN injury, leave the ESPN tag off line 2 so the label isn't said
  twice.
- **result:** see the state matrix. An unanalyzed row shows only an outline Analyze button.
- **disc:** the existing `.kx-disclose` chevron, keeping `id="kx-disc-${id}"`. Its accessible name is `Show/Hide ticket for
  <player|team news>, <TEAM>, <time>: <badge>[, <signed pnl> if sold]`.
- **Click on empty row space** toggles the ticket: ignore clicks inside button / a / input / select, set
  `cursor: pointer`, and give the row no tabIndex. Keep `onPointerEnter/Leave` → `onHover`.
- **After Analyze** the button unmounts. Move focus to that row's chevron.

### State matrix (result cell / left edge 3px inset / badge / tint)

| State | Result cell | Edge | Badge | Tint |
|---|---|---|---|---|
| Not analyzed | Analyze `.action-button` | none | none | none |
| Analyzing | 120 px `.progress` bar (`role=progressbar`) + `12 of 40` or "Reading Kalshi…" | none | `Reading` `.kx-pill` | none |
| Couldn't read | Try again button | `--danger` | `Couldn't read` `.kx-pill-err` | none |
| Older settings | as its result, at opacity 0.6 (existing `.is-stale`) | as result | plus `Old settings` `.kx-pill-warn`, with the detail in `title` | as result |
| Window still open | `sells at 7:12 PM`, hero `–` | `--brand` | `Open` (`.kx-pill.kx-state`, hollow ring) | none |
| Sold partial (`linesSold < lines`) | hero + `so far, 3 of 5 lines` | `--brand` | `Open` | none |
| Won (sold > 0, complete) | hero `+$12.40` `--up`, `sold 10 min after` label, `held +$4.10 · on $100` | `--up` | `Won` `.kx-pill-on` | `color-mix(in oklab, var(--up) 6%, transparent)` |
| Lost | hero `−$8.20` `--down` | `--down` | `Lost` `.kx-pill-loss` (new; err colours, no dot) | `--down` 6% |
| Even (sold === 0) | `$0.00` | `--line` | `Even` | none |
| Skipped | `No bet` + skip reason (ellipsis) | none | `Skipped` | none |
| No clear side | `No bet` + `3 up, 4 down` | none | `No clear side` | none |
| Side but 0 lines | `No bet` + `nothing to buy then` | none | `No bet` | none |

- **Held line:** when `linesSettled < lines`, it reads `held, 3 of 5 settled`. With a side and no held value yet, it reads
  `held: waiting on Kalshi`.
- **Labels:** the window minutes come from `report.windowMinutes`. The badge sits beside the SOLD label only; held always
  shows its own signed number.
- **Opened row:** `.kx-event.is-open` keeps `--raised` but drops the brand inset stripe, so the edge means result only.
- **Removed:** delete `.kx-event.is-idle` (opacity 0.75) and the `.kx-actions` layout.
- **Hover:** `--raised` (from `.row-list`), no shadow.
- **New rows:** a new event gets a one-shot `kx-arrive` fade (brand 14% → transparent over 1200 ms), none under reduced
  motion.

### Opened ticket (ReportView)
1. ReasonLine, full text (as today).
2. **`.kx-slip` strip** of labelled values (the label `--muted`, the value `.mono`):
   - `Side [NO]`, as a pill.
   - `5 lines`.
   - `Stake $100.00`.
   - `In 1 min after the news`.
   - When every line is sold: `Returned if sold $112.40` (staked + soldPnl) and `Profit if sold +$12.40`. Otherwise
     `Profit so far +$3.20 (3 of 5 lines)`.
   - `Profit if held +$4.10`.
3. **BetTable as legs:**
   - Header: `Legs: NO on 5 lines, $100 split evenly`.
   - Columns: `Line | Entry | Sold N min after | Settled`.
   - The Settled cell starts with a badge: `Won` (result === side), `Lost`, `DNP` (scalar; keep the "didn't play: paid a
     fair N¢" text) or `Pending`.
   - The tfoot reads `Ticket total`.
   - Every existing caveat sub-line stays.
4. "How the prices moved" and everything after it: unchanged.
5. **`.kx-ticket-actions`** footer (flex end, gap 8, border-top `--line`): Run again / Analyze / Try again
   (`.action-button`) and Delete (`.action-button.kx-delete`).
   - Delete keeps its `window.confirm`.
   - After Delete, focus moves to the next row's `kx-disc-${id}`, as today.

### Bet panel (light touch)
- **Record pills** under the sold number replace "won N of M": `[5 won] [3 lost] [1 even] [2 open]`.
  - Won is `.kx-pill-on`, lost is `.kx-pill-loss`, even and open are neutral.
  - won + lost + even must equal `soldEvents`: add `soldLosses` / `soldEven` to `NightBets` and test that invariant.
  - "open" counts bets not yet in the sold total.
- **Staked number** gets the sub-line `$X returned if sold`, only when `soldEvents === bets`.
- No ROI %.
- Every caveat and the lede stay word for word.

## Not built
- **Player headshots:** there is no Sleeper id on `KalshiNews`, and matching by name would be a guess.
- **An overflow menu:** it would need a popup layer for one rare action.
- **ROI %:** the bases would be mixed.
- **A per-game Analyze button:** that is new behaviour.
- **Result colour on timeline dots:** that would be a second encoding on the same mark.
- **Sticky group heads.**
- **Moving the "how long the old prices held" tiles.**
- **Changing the detector note text.**

## Open questions, decided by default (Allan can overturn)
1. **Grouping:** by game is the default, for live and past nights alike. Newest first is one click away.
2. **The Won/Lost badge follows the SOLD ending**, matching the bet panel's lead number. If held-to-settle is what
   matters, the badge and hero flip.
3. **Repeat bursts** are nested under their first event, not hidden behind a "+N repeats" toggle.
4. **Delete** lives in the opened ticket, not on the row.
5. **The panel name** stays "Logged news".

## Acceptance
- Unit tests: `noteFacts` on both note formats and a manual note. `nightBets` won + lost + even = soldEvents. Filter
  counts equal the rows rendered.
- tsc and the Kalshi web tests pass.
- Live, on the local page (:5290), Dec 7 and Nov 30:
  - A ~56 px row height on desktop.
  - Groups match the timeline lanes.
  - The Won / Lost / Open / Skipped states each seen at least once.
  - Phone width (375) checked.
  - Contrast measured for `--down` text on the lost tint.

## Amended after review and live check (2026-12-07)

- Four reviews (design, copy, accessibility, bug-hunter). The decided fixes are in `claude/kalshi-ticket-list-fixes.md`;
  the bug review is in `claude/kalshi-ticket-list-code-review.md`.
- Changed from this doc:
  - Row badges read "Won if sold" / "Lost if sold". Lines inside a bet read Hit / Missed / DNP / Pending.
  - "Not analyzed" is now "To do".
  - The side pill is neutral, and Old settings is a neutral pill.
  - Repeats are anchored on the first event: a burst 50 min after a 0 min anchor with a 30 min window gets its own bet.
  - The result column is 330 px (260 px cut "sold 30 min after the first move"), and the 2-line layout starts at 1399 px.
- Found live, not by any test:
  - `bootRun` failed at startup: there was a second `EspnNbaClient` constructor and no `@Autowired` (lessons #76).
  - No-side rows read "0 lines up, 0 down" when nothing moved; they now read "no line moved up or down".
- Live on :5290, Dec 7 night (18 events, all pre-game Auto), $100 per bet, 1 min after:
  - 13 bets, 4 with no clear side, 1 skipped repeat; the filter counts are 18 = 13 + 5.
  - Sold 30 min later: 0 won, 12 lost, 1 open, −$284.35. Held: none settled yet.
  - Rows are 60 px.
  - Contrast on lost rows: hero 5.81, badge 4.72, muted 7.07.
  - At 375 px: no horizontal overflow and a 44 px chevron.
  - Run again under the Bets filter kept the row, its bet and the focus, and the count stayed at 13.
- Not checked:
  - With a screen reader (the status region was only seen in the DOM).
  - The 1200–1399 px layout with the rail open.
  - The Won state live (none on Dec 7).
  - The detector alert on a real failure (unit-tested only).
