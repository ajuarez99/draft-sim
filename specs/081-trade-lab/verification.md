# Live verification: 081 Trade lab

**Date**: 2026-12-14 · **Run by**: Claude (built-in browser pane) ·
**API**: launch entry `081-api` (main checkout's `.claude/launch.json`), port 8181. The `bootRun` log line reads
`Starting DraftSimApplication ... (C:\Users\allan\source\draft-sim\.claude\worktrees\081-trade-lab\backend\build\classes\java\main ...)`,
both runs (PID 19140, then PID 8980 after a restart). `/trade-lab` answers 200, and that route exists only on this
branch. `/api/health` returned `weightsLoaded: true`. ·
**Web**: `081-web`, vite on 5281, proxied to 8181 ·
**Database**: local Postgres 14 on `localhost:5433` (db/user `draftsim`). All checks were read-only SQL. No
ingest, no writes. ·
**Leagues used**: "Ball Knowers" (NBA 2026, in season, weeks 1–8 final, league id 1 /
`1339351318115946496`); "(Foot) Ball Knowers" (NFL 2026, in season, weeks 1–13 final, id 351 /
`1346366555759341568`); "Ball Knowers" (NBA 2025, complete, `1229352720222134272`); "(Foot) Ball Knowers"
(NFL 2025, complete, `1254190892974084096`). Identity: popsharky, Sleeper user `1122386008709910528`, roster 1 in
both 2026 leagues. Signed in through the app's own sign-in page by typing the username.

Automated suites: **not re-run by this pass.** The figures in `code-review.md` are: backend 3232 tests, 7 known
local-data failures, 32 data skips; web vitest 3804/3804; `tsc -b` clean. They predate the fix pass, and this
pass did not re-run them.

Servers were started twice. The first pair stopped when the session was cut off. The second pair was started,
reconfirmed (same classpath line, health up, an identical payload) and stopped with `preview_stop` at the end.

## Results

| # | Scenario | Sport / league | Result | Evidence |
|---|---|---|---|---|
| Q1 | `/rosters` as Allan: `myRosterId` is his, every team listed | NBA 2026, NFL 2026 | PASS | NBA: `myRosterId 1`, 12 teams, 16 players on roster 1 (matches `array_length(players)=16`). NFL: `myRosterId 1`, 12 teams, `rostersAsOf 2026-12-14T19:36:43.879171Z` = `roster_season.players_fetched_at` |
| SC-001 | Shai (1957, roster 1) for Embiid (1511) + Davion Mitchell (2301), both on roster 12 "(PAO)nding Wags". This is the spec's exact example; the rosters match it | NBA 2026 | PASS | All 24 cells for weeks 1–8 equal `roster_week_points.players_points` on the holder (SQL). The BENCHED flag equals `not (starters ? pid)` in all 24. Nets 2.0, −29.0, −4.0, −20.0, 9.5, 9.0, 3.0, −3.0 sum to −32.5 = `total`; `direction TO_MAKE_UP`. `getTotalCounted 369.5` = sum of get totals. `getPointsWhileNotStarted 44.5` = Mitchell wk6 24.5 + wk8 20.0 (his only BENCHED non-zero weeks) |
| SC-002 | Named roster-spot pickup = lowest-credited started pickup (WAIVER/FREE_AGENT most recent arrival, after opening day 2026-10-20 ET, within 6 weeks); "N made, M visible" | NBA 2026 | PASS | An independent Python derivation from the exported `league_transaction` and `roster_week_points` agrees in all 8 weeks: Gafford 24.0, Diabaté 34.5, Cardwell 14.0, Grimes 21.5, Hayes 6.0, Caleb Martin 11.0, John Collins 22.5, Ja'Kobe Walter 18.0. Made/visible agree every week (4/2, 9/2, 9/4, 7/2, 18/4, 11/4, 14/3, 12/4). Week 7 correctly drops Diabaté (added wk 1, 7−1 = 6, expired) |
| SC-002b | 1-for-3 (Shai for Embiid + Mitchell + Sabonis): two lowest pickups, shortfall flagged | NBA 2026 | PASS | Weeks 1–2 have one started pickup each in SQL. The API returns that pickup plus `missingPickups 1`. Weeks 3–8 take the two lowest SQL candidates, e.g. wk3 Cardwell 14.0 + Gafford 21.0 |
| SC-004 | Flag sweep: 0 / benched / other team / free agent / already yours / already theirs / lock | NBA 2026 | PASS | Example trade: Embiid wk2 and wk4 are `BENCHED, SAT_CREDITED_GAME, gamesPlayed 2`. `player_game` has 2 games each week (10-28, 10-30 / 11-10, 11-12); PHI's last games were 10-31 and 11-15. Extra trades to reach the other flags: Walter → Sabonis + Mark Williams gave `FREE_AGENT` (Walter wk1/3/6/7, Williams wk4–7), `ALREADY_THEIRS` (Walter wk2 credit 16.0, wk5 12.0, SQL holder roster 12), `OTHER_TEAM` "on Wagstinian Denicide" (Sabonis wk1–7, Walter wk4), and `DIDNT_PLAY` (Williams wk1–3 and wk8, no `player_game` rows). Shai → Collins + Mikel Brown gave `ALREADY_YOURS` (Collins wk1–4 and 7, credits 22.0/12.0/14.5/34.0/22.5 shown as "(credit N)"). Sabonis wk3 `SAT_CREDITED_GAME 3` (3 games through 11-06, SAC's last 11-08). No 0 cell was unflagged in any of the 5 NBA trades swept |
| SC-004 lock | Provable lock shows "locked <date> · last game N" and matches LockInService | NBA 2026 | PASS | All 8 locks for the three example players match `GET /lock-ins?player=` exactly: Mitchell wk1 10-23 / 25.5, wk5 11-18 / 12.5; Embiid wk5 11-16 / 42.0, wk8 12-10 / 26.0; Shai wk3 11-02 / 27.5, wk6 11-23 / 22.5, wk7 12-02 / 33.0, wk8 12-10 / 23.0. The page renders e.g. "locked Fri 10/23 · last game 25.5"; all 7 weekday labels checked against the calendar. `lockData AVAILABLE` all weeks |
| 4a | Browser desktop: picker, table, bottom line, caveats, "Rosters as of" | NBA 2026 | PASS | Real clicks: partner select, Shai, Embiid, Mitchell, Check. Page text: "32.5 TO MAKE UP SO FAR / over 8 weeks (through week 8) / Of the 369.5 points you'd get, 44.5 came from weeks that player wasn't started by his manager." All 4 caveats are shown. "Rosters as of Dec 14, 8:53 AM." = `players_fetched_at` 08:53:54 PT. Table values match the payload. Screenshot: `C:\Users\allan\AppData\Local\Temp\claude\s\513567576516\scratchpad\081-desktop-example.jpg` and `...\081-desktop-picker.jpg` |
| 4b | Browser 375px: picker, table → cards | NBA 2026 | **FAIL (V-01)** for the button; PASS for the cards | Cards: `table`/`tr` become `display:block`, no element wider than 375px, the week card shows give/get/net/running (`...\081-phone-cards.jpg`). But "Check this trade" sits under the fixed bottom bar at max scroll, so a real tap is refused (element at point = `A.bottom-bar-item`). See V-01. Long partner name "Jay Son or Thot Daughter" truncates with an ellipsis in the pill and shows in full in the select; no horizontal overflow |
| 4c | Stale-response guard (CR-01 fix) | NBA 2026 | PASS | Clicked Check, then 5 ms later toggled Mitchell off and Sabonis on. The request completed 200 (network panel), and the page then showed no bottom line, 0 table rows, and an enabled button. Picks stayed as changed |
| 4d | Changing partner clears the result | NBA 2026 | PASS | Partner change → `.tl-bottom-line` gone, give picks kept, get picks cleared |
| 4e | Console errors | both | PASS for trade lab | Only errors: `POST /api/leagues/*/refresh → 403` (local CORS allows origin :5173 only; vite ran on 5281; this is not a trade-lab call), and 500s logged from the tab's first load while bootRun was still starting (assumed to be the vite proxy with 8181 down; they had dropped out of the network buffer before they could be read). No error from a trade-lab request |
| 5a | No header / blank / stranger / non-existent league → same 404 | NBA 2026 | PASS | `curl -D -`: all four return `404` with an empty body, on both `/trade-lab` and `/trade-lab/rosters` |
| 5b | Get id from own roster → 400 | NBA 2026 | PASS | `400 {"error":"A player to get is not on that manager's roster."}`. Also 400 for give-from-partner, self partner, empty `get`, duplicate id, non-numeric partner, unknown partner, missing params, each with its own message |
| 5c | Past season → unavailable reason | NBA 2025, NFL 2025 | PASS | `/rosters` and `/trade-lab` return 200 `available:false`, "This season is over. Trade lab looks at the season in progress." The browser page for the NBA 2025 league shows that sentence and nothing else |
| 5d | NFL 1-for-1 and 1-for-2 | NFL 2026 | PASS | Bowers → Saquon (partner 2): 13 weeks, total −53.1; no lock caveat and no lock data in football. Bijan → Saquon + LV D/ST: total −182.7. D/ST and K appear as pickups. LV `FREE_AGENT` weeks 1–7 and 10–13 and `OTHER_TEAM` "on Master Bates" weeks 8–9 match SQL (LV only in roster 10's breakdown wk8/9). Wk1 text "1 roster spot: no pickup made this week · counted as 0 / 0 pickups made, 0 visible"; wk2 "no started pickup in the stored breakdown (2 made, 0 visible)" (CR-03 fix shown in the browser) |
| 5e | NFL BYE on a real 0, opponent codes | NFL 2026 | PASS | Real cases: Saquon wk10 (PHI bye wk 10), Bijan wk11 (ATL bye 11), Bowers wk13 (LV bye 13). The bye weeks were derived in SQL as weeks with no `sport_schedule` game for that team. The page shows "bye week". Bowers wk11–12 (0, benched, no game rows, LV played) correctly have no BYE flag. `player_game.opponent` has 32 distinct NFL codes over 20,178 rows; `opponent EXCEPT (home ∪ away)` is empty, so the codes match the schedule's |
| 6 | T022 timing, NBA example trade, on bootRun | NBA 2026 | Measured | Run 1 (first trade-lab call after start): **1.010 s** cold, then 0.089 / 0.092 / 0.086 / 0.083 / 0.075 s. Run 2 (after a restart): **1.203 s** cold, then 0.118 / 0.112 / 0.100 / 0.098 s. Byte-identical payload across runs. Cold misses the plan's 1 s target by 0.0–0.2 s in two runs; warm is ~0.1 s. `curl` time_total, localhost, no browser |
| 7 | Rail entry and "Try a trade" land on the current season | NBA 2026, NBA 2025 | PASS | On the 2026 Roster Management page the rail "Trade lab" and "Try a trade" both point to `/leagues/1339351318115946496/trade-lab`. On the **2025** page both also point to the 2026 id (CR-05 fix), and clicking "Try a trade" landed on the 2026 lab with the picker loaded. The rail row on the 2025 lab page points to 2026 too |
| SC-003 | Under 30 s, one selection per player | NBA 2026 | PASS (desktop) | 1 select + 3 chip clicks + 1 button. The 1-for-2 needs 5 actions and the answer renders under 0.2 s warm. The 30 s itself was not timed with a stopwatch. Phone fails, see V-01 |

Not run: the backend/web suites (see the note above); `npm run build`; a real 12-team league with every manager name
at maximum length (the NBA league is 12 teams; its longest names were checked); a league with no final week or one
whose final weeks are all MISSING (none exists locally; CR-04 is covered only by tests); ESPN gating (no ESPN league
locally); a score-mismatch row (every counted week here has `scoreSource FEED`, `officialTotal null`, so the
FR-011 mismatch note was never rendered).

## Defects found during verification

- **V-01 (HIGH on phones, root cause pre-existing) - "Check this trade" is under the bottom bar at 375px and
  can't be tapped.** At ≤700px `.app-main` keeps `flex: 1 1 0; min-height: 0` inside a 100vh `.app-shell`, so main is
  clamped to the leftover height (604 px of 812). The page overflows main, and main's `padding-bottom: 80px`
  (the bottom-bar clearance) lies inside the clamped box, not after the content. At max scroll the last ~56 px of
  every page is under the fixed `.bottom-bar` (top 756). On other pages that hides trailing text (checked:
  `/expected-wins` last section ends at 812). On the trade lab the hidden element is the primary action, because
  the picker ends the page until a result exists.
  **Repro:** resize to 375×812, open `/leagues/1339351318115946496/trade-lab`, choose any partner and picks,
  scroll to the end. `document.elementFromPoint` at the button's centre returns `A.bottom-bar-item on`, and the
  browser tool refused the click ("covered by another element"). Screenshot:
  `C:\Users\allan\AppData\Local\Temp\claude\s\513567576516\scratchpad\081-phone-button-under-bar.jpg`.
  After a result renders, the end of the last week card / "How this works" is also unreachable (last element
  bottom 901 px at max scroll, viewport 812).
  This branch's `styles.css` diff does not touch the shell rules. The page is new, but it is the first where the
  hidden element is the button.
- **V-02 (LOW) - a week whose spot cost is waived reads as no cost, with no reason.** Per CR-09, a week where a get
  player is `ALREADY_YOURS` charges one fewer spot. Shai → John Collins + Mikel Brown (partner 9): weeks 1–4 and 7
  show no pickup line and no "counted as 0" line, only "4 pickups made, 2 visible", so give total = Shai alone.
  The number is right by the rule, but nothing on the row says the spot was not charged because Collins was
  already yours. Repro: that trade, week 1.
- **Observation (not filed) - sub-tab highlight.** One screenshot taken 2 s after clicking "Try a trade" from the
  2025 page showed "Bench points" highlighted instead of "Trade lab". Two later repeats (4 s and 2.5 s, class
  `on` and `aria-current` read from the DOM) showed "Trade lab" correctly both times. Not reproduced; possibly a
  transient while the lineage loads.
- **Observation (not a product bug)** - firing several chip `click()`s from script in one tick loses updates (the
  toggle uses the render's state, not a functional update). A real user cannot click twice within one render, so this
  was not filed.

## Verified (ran it)

Everything in the Results table marked PASS or Measured; the SQL cross-checks for SC-001 (24 cells), SC-002 (8 weeks,
plus 1-for-3) and the zero/bye flags; the LockInService comparison; 404/400/unavailable responses by `curl -D -`;
the browser render on desktop and 375px; the stale-response guard; the rail and link targets; both servers proved to
run the worktree's classes.

## Assumed, not verified

- Backend and web suites green after the fix pass: from `code-review.md`'s run, not re-run here.
- The 500s in the console were the vite proxy during bootRun start-up (the requests had left the buffer).
- FR-011 mismatch rendering, CR-04 all-MISSING wording, ESPN and "no final week" gating: no local data reaches them;
  tests only.
- SC-003's 30 seconds: inferred from the action count and the response time, not stopwatch-timed.
- Phone behaviour on a real device: emulated 375×812 in the browser pane only.

## V-01 fixed and re-verified (parent session, 2026-12-14 20:38)

**Fix:** `web/src/pages/TradeLab.tsx` root now opts into the existing `.content.scrolls` rule
(`styles.css`: `.app-main:has(> .content.scrolls) { flex: 1 0 auto; }` on phones), which Power Rankings already uses.
The shared-layout cause is unchanged for other pages (only Power Rankings and now the trade lab opt in).

**VERIFIED** (bootRun 8181 + vite 5281 from this worktree, 375×812 emulation, signed in as popsharky):
- At full scroll before checking, "Check this trade" sits above the bottom bar; a real coordinate tap ran the check
  (it was refused before the fix) and rendered "32.5 to make up so far", the same −32.5 as SC-001.
- With the result rendered, at max scroll (scrollY 3724 = scrollHeight − innerHeight) the page content ends at
  731px, above the bottom bar's top at 756px; the last card and "How this works" are reachable.
- Week 8 card: Shai "locked Thu 12/10 · last game 23.0", "+ Ja'Kobe Walter 18.0 roster-spot pickup",
  "12 pickups made, 4 visible", Embiid "locked Thu 12/10 · last game 26.0", Mitchell "not started (bench or IR)".
- `npx tsc -b` clean; `TradeLab.test.tsx` 22/22.

**Still open:** V-02 (LOW, wording only): a week where an incoming player was already yours charges no roster
spot but the row doesn't say why. Not fixed.
