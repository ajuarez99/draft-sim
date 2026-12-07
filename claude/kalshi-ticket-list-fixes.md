# Kalshi ticket list: fix pass after review (2026-12-07)

Four read-only reviews of the first build of `claude/kalshi-ticket-list.md`:
- design-reviewer
- copy-editor
- accessibility-auditor
- bug-hunter (`claude/kalshi-ticket-list-code-review.md`, CR-01..12)

The parent session also looked at it live on :5290 (Nov 30 night).

This file is the decided fix list. Where reviewers offered options, the choice is made here. Line numbers are as the
reviewers saw them; re-find them.

## A. Correctness (bug-hunter)

1. **CR-01: the bucket follows the data.**
   - `listCategory` / `resultKind` must sort an event by its bet/report data, not by an in-flight state.
   - An event with a kept report that is re-analyzing, or whose re-run failed, stays in Bets / No bet and keeps its result.
     "Reading" (progress) or "Couldn't read Kalshi" shows as an extra mark beside it, like Old settings.
   - Only an event with no report at all is "To do".
   - Add tests: re-analyzing with a kept report, and errored with a kept report.
2. **CR-02 and the design review: a filter must not yank the row you're working on.**
   - Keep a "pinned" set of ids. A row whose category changes while a filter is active, because of Analyze, Run again or
     a run landing, stays visible, with its ticket and focus, until the filter or the night changes.
   - Add a test.
3. **CR-05: one repeat map per night.**
   - Compute it from all of that night's events, not the filtered rows, with the same predicate and window as
     `skipReason`. Pick one window source and use it in both places: the report's `windowMinutes` when there is a report,
     else the settings window.
   - Nesting and the skip both read this map.
   - Draw a row as a slim repeat only if its anchor is visible under the current filter; otherwise draw it full size.
   - Add a test with events at 0 / 25 / 50 min and a 30 min window.
4. **CR-06:** decide won / lost / even on cent-rounded values, in one shared helper used by `resultKind`, `nightBets` and
   the record pills.
5. **CR-07:** a failed Delete is its own error, shown in the opened bet with `role="alert"`. It is not stored as an analysis
   error.
6. **CR-08:** `noteFacts` must keep the ESPN tag when the comment contains a newline (dotall).
7. **CR-03 / CR-04 / CR-11, backend `EspnNbaClient` / `RefusalBackoff`:**
   - Only 403 and 429 arm the shared backoff. A 5xx throws and does not arm it.
   - When the scoreboard read is blocked or fails, `games()` falls back to the last good games map for up to 10 minutes.
     Every game whose `tip <= now` counts as started (not pre-game), so the detector still fails closed.
   - A refusal that arrives while the backoff is already armed (a request that was in flight) must not count again.
   - Tests:
     - 5xx doesn't arm.
     - The cached fallback works within 10 min and expires after.
     - A game past tip in the fallback is not pre-game.
     - The backoff test should inject a clock instead of reading the wall clock: pass a `Clock` / `Supplier<Instant>` into
       `EspnNbaClient` (a package-private constructor is fine).
8. **CR-09:** pausing the detector clears `failingSince` and `failedChecks`.
9. **CR-10:** `DetectorAlert`'s now uses the same Kalshi-offset now the page uses elsewhere
   (`Date.now() + kalshiClockOffsetSeconds*1000`).

## B. Layout and visual (design + a11y + live check)

1. **Dead middle on to-do rows (seen live):** a to-do row's `who` spans the reason column
   (`grid-column: who-start / reason-end`, via an `r-todo` rule). When the facts line has direction counts, they read in
   that space.
2. **Non-bet rows recede:**
   - Skipped / no clear side / nothing to buy get no bold hero word. Use a muted 14px/400 label: the skip reason, or
     "3 lines up, 2 down", or "nothing to buy then".
   - The badge carries the state.
   - The nothing-to-buy badge becomes "Nothing to buy".
3. **Hover on tinted rows:**
   - `.kx-event.r-won:hover` → `color-mix(in oklab, var(--up) 12%, var(--raised))`.
   - The same for `r-lost` with `--down`.
   - Make sure `is-open` and `is-hot` still read.
4. **Side pill:** neutral `.kx-pill` for both YES and NO, told apart by the text only. Green means won and nothing else.
5. **Old settings:** a neutral pill, not red, with no opacity on the result text (it likely failed contrast). Its detail goes
   in visible text inside the opened bet ("Ran with a 5¢ move threshold and a 10 min window, all stats. Run again to use
   the current settings.") as well as in `title`.
6. **Breakpoint:** switch to the 2-line layout (time / who+reason / result) at ≤1399px instead of ≤1199px, so the reason
   column isn't cut to ~20 characters with the rail open.
7. **Phone (≤560px):**
   - `.kx-result` keeps a grid, `grid-template-columns: 1fr auto; areas "hero badges" "held badges"`. Use flex only for the
     to-do state.
   - The Analyze / Try again button is full width.
   - `.kx-result > .action-button` and `.kx-ticket-actions .action-button` get `min-height: 44px` and the chevron is
     44×44.
8. **`r-even` edge:** `color-mix(in oklab, var(--muted) 40%, transparent)`.
9. **What-if framing:** a muted line under the list controls reads "Each result is a what-if bet, not a real one. See how
   the bet is worked out above." Put it once, not per row.

## C. Words (copy-editor; one noun per thing: "line", "bet")

| Where | New |
|---|---|
| Row badges | Won if sold / Lost if sold / Even if sold. Open keeps its word, with `title="Sold result not known yet"`. Couldn't read → "Couldn't read Kalshi". Drop the "Reading" badge while a progress bar shows. |
| Leg badges (Settled cell) | Hit / Missed / DNP / Pending. A Won bet can hold Missed lines, so the two words mustn't collide. |
| Hero label | `sold {wm} min after the news`; for Auto events `sold {wm} min after the first move` (pass `item.source`). |
| Partial | `3 of 5 lines sold so far` |
| Held pending | "not settled yet" everywhere (no more "waiting on Kalshi" / "nothing settled yet" variants) |
| No side label | `3 lines up, 2 down`. The opened bet's sentence: "the lines that moved didn't agree (3 up, 2 down), so the prices didn't point one way." |
| Slip | "In" → "Bought" ("30 s after the news" / "after the first move"). Drop the "Lines" item. "Profit so far (3 of 5 lines)" → "Profit on lines sold so far (3 of 5)". |
| Legs header | `Lines, $100.00 split evenly` |
| Table foot | "Ticket total" → "Bet total"; any "ticket" in aria labels → "bet" |
| No-buyer notes | "nothing to sell into …, so held" → "no buyer, so held" (all occurrences) |
| Bet panel big-number labels | "if sold {N} min after" / "if held to settlement" (drop "we") |
| Bet panel record aria | `role="group" aria-label="Record if sold"` |
| Held box | `3 of 5 bets won if held` |
| No bets sentence | "None of the N analyzed events produced a bet." |
| Each-bet sentence | add: "The side is read from that move, so this is a replay with hindsight." |
| Scalar note | "so a bet on "he's out" pays that fair price, not the full payout." |
| "automatic events" | "Auto events" |
| Group sum | when `soldEvents < bets`: `if sold +$4.00 on 2 bets` (the same for held); `title` "Only bets with every line sold (if sold) or settled (if held) are in these sums"; add "N skipped" when non-zero |
| Filter | "Not analyzed" → "To do"; group aria labels "Show events" / "Order events" |
| Tooltip "N of M quoted markets" | "N of M lines moved" |
| Skipped reasons list (bet panel) | keep it only if `skipReason` can return just those two reasons (it can today); otherwise "skipped (reasons are on each row)" |

## D. Accessibility (auditor)

1. **Live region:**
   - One visually hidden `role="status"` in NewsList announces "N of M events read" during a run (throttled to every 5
     events and at the end).
   - It also announces "Result for <player>: <badge>, <signed pnl> if sold" when a single Analyze lands.
   - It never moves focus.
2. **Chevron:**
   - Fixed name `Bet for <player|team news>, <TEAM>, <time>: <badge>[, <pnl> if sold]`; `aria-expanded` carries the state.
   - `aria-controls` only while open.
3. **Opened bet footer:** the Analyze / Run again / Try again buttons get `aria-label` with the subject, like Delete.
4. **Headings:** in Newest-first (no h3), the opened bet's h4 heads render as h3. Pass a heading level down.
5. **`.kx-held`:** gets `title={held}`.
6. **Reduced motion:** add `.progress-bar { transition: none }` and `.action-button:hover { transform: none }` inside the
   existing reduce block.

## Not changing (and why)
- The row is still click-to-toggle with no role or tabIndex (mouse/touch only by design); the chevron is the keyboard path.
- Analyze stays the per-row button and "Work it out" stays the night button.
- "Repeat burst" stays.
- The ESPN tag stays suppressed only for the `injury` reason kind.
