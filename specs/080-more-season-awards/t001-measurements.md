# T001: measurements for spec 080 (2026-12-14)

**What was run:**
- Local 5433 (the shared cluster, restarted after its owner session stopped it).
- Backend `bootRun` from this worktree, still byte-identical to `origin/main` 9034bd7.
- NFL 2025/2026 ingested this session with `ingest/all` + `league-history` + `transactions` + `player-games` +
  `brackets` (all idempotent). NBA 2024–2026 had been ingested earlier today by another session.
- Script: read-only `psql` SELECTs plus `GET /api/leagues/{id}/transactions`. Saved at
  `%TEMP%\claude\s\975631533968\scratchpad\t001.py` (not in the repo).
- **Measured** = numbers below came from running it. Rosters are named by roster id only.

**Limits:**
- Streaks and spreads here use the **feed** `starters_points`. `week_score_override` has 0 rows locally, and
  official week scores were not resolved. The built service uses resolved scores, so its numbers can differ wherever
  prod has official/override weeks (memory: NBA 2026 weeks 1–2 in prod).
- All five league-seasons have their latest stored regular-season week **final** by the `ScoredWeeks` rule, so
  F11's "in progress" path was not exercised on real data. A fixture test covers it.

## Baseline (T002)

`baseline/{nba-2024,nba-2025,nba-2026,nfl-2025,nfl-2026}.json`: pre-change `GET .../superlatives`, 14 kinds each.
Endpoint wall-clock, 5 runs each, before the change:

| League-season | Times (s) |
|---|---|
| NBA 2024 | 0.075–0.083 |
| NBA 2025 | 0.45–0.54 |
| NBA 2026 | 0.16–0.18 |
| NFL 2025 | 0.13–0.14 |
| NFL 2026 | 0.12–0.14 |

## Per league-season

| | NBA 2025 | NBA 2026 | NFL 2025 | NFL 2026 |
|---|---|---|---|---|
| Regular-season weeks scored | 18 (pws 19) | 8 (pws 20) | 14 (pws 15) | 13 (pws 15) |
| Latest week final | yes | yes | yes | yes |
| Null `matchup_id` / ties in window | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| **Heater** | 6: r9 wk 3–8 | 8: r12 wk 1–8 (still going) | 7: r1 wk 4–10 | 6: r10 wk 1–6 |
| **Ice Cold** | 6: r5 wk 3–8 | 4: r4, r10 (wk 1–4), r11 (wk 4–7) | 7: r2 wk 6–12 | 7: r3 wk 7–13 (still going) |
| Mr. Consistent: raw CV | r10 5.6% | **r10 6.5%** | r1 12.5% | **r7 12.6%** |
| Mr. Consistent: week-normalised CV | r10 5.7% | **r7 4.4%** | r1 11.4% | **r11 12.0%** |
| Boom-or-Bust: raw CV | r4 14.7% | r11 14.6% | **r5 25.7%** | r1 30.9% |
| Boom-or-Bust: week-normalised CV | r4 13.6% | r11 12.1% | **r12 24.1%** | r1 28.9% |
| (raw SD in points, for contrast) | r10 / r4 | r7 / r11 | r9 / r5 | r2 / r1 |
| Starter slots judged | 1,944 | 864 | 1,680 | 1,560 |
| Empty Seat: EMPTY / DID_NOT_PLAY / NO_GAME / unjudged | 7 / 0 / 1 / 0 | 1 / 0 / 0 / 0 | 1 / 10 / 1 / 0 | 1 / 4 / 2 / 0 |
| **Empty Seat leader** | r4: 3 | r3: 1 | r9, r12: 3 | r12: 3 |
| Trades (states) | 18 (10 WINNER, 2 EVEN, 4 NOT_COMPARABLE, 1 UNDONE, 1 RESTORED) | 4 (2 WINNER, 1 NOT_COMPARABLE, 1 NO_WEEK_YET) | 5 (5 WINNER) | 0 |
| NOT_COMPARABLE with a player on some side (counted under F3) | 2 | 1 | 0 | 0 |
| `assetsLoaded=false` / post-regular-season / 3+ sides | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |

Full per-team spreads (mean / SD / raw CV / normalised CV) are in the script output, reproduced below.

- **NBA 2025:** r10 243.3/13.7/5.6/5.7; r12 246.5/19.9/8.1/9.3; r9 244.4/20.5/8.4/7.0; r7 252.9/25.9/10.3/9.4; r2 232.2/24.4/10.5/8.6; r1 242.8/25.5/10.5/8.7; r5 236.1/25.7/10.9/10.2; r6 227.0/25.2/11.1/9.4; r8 226.5/26.4/11.6/10.5; r11 251.6/29.5/11.7/9.7; r3 254.6/31.8/12.5/12.8; r4 232.0/34.0/14.7/13.6
- **NBA 2026:** r10 218.3/14.2/6.5/9.5; r7 205.5/13.5/6.6/4.4; r9 212.9/14.6/6.9/7.4; r12 250.1/18.0/7.2/5.5; r3 223.3/17.2/7.7/8.0; r1 220.8/17.2/7.8/4.8; r4 198.5/15.5/7.8/7.4; r5 222.4/20.7/9.3/7.5; r2 221.6/21.2/9.5/7.3; r8 231.3/24.6/10.6/7.8; r6 236.6/26.1/11.1/11.4; r11 222.2/32.5/14.6/12.1
- **NFL 2025:** r1 145.9/18.3/12.5/11.4; r11 137.5/18.5/13.5/13.6; r9 113.4/16.8/14.8/14.6; r2 115.6/20.2/17.5/16.2; r3 126.2/22.9/18.2/18.3; r6 133.5/24.6/18.5/20.0; r7 132.6/27.3/20.6/19.0; r10 115.2/24.9/21.6/20.7; r8 128.6/28.4/22.1/22.7; r4 124.4/28.1/22.6/21.6; r12 119.3/29.6/24.8/24.1; r5 128.0/32.8/25.7/23.3
- **NFL 2026:** r7 130.2/16.4/12.6/15.2; r11 126.2/16.3/12.9/12.0; r2 117.1/15.2/13.0/15.3; r10 157.1/24.3/15.4/12.9; r6 131.3/20.9/15.9/13.3; r12 124.5/19.9/16.0/15.6; r4 131.8/24.8/18.8/16.4; r8 121.3/23.5/19.4/17.2; r3 108.3/22.7/20.9/21.5; r5 125.3/28.2/22.5/21.1; r9 121.2/27.4/22.6/22.8; r1 120.1/37.2/30.9/28.9

## Findings against the plan

1. **F8 NO_GAME in basketball does occur**, once (NBA 2025, week 18, roster 4, player 2644). His first game row is
   in week 19, so he had no NBA team yet: genuinely dead, and correctly not "unjudged". The review predicted NBA
   could never reach this step. Decision: **one reason, `NO_GAME`, worded "had no game that week" in both
   sports.** No sport branch is needed (no `SportRules` method, matching F8's fallback).
2. **0 unjudged starter slots** in all four seasons, although NFL 2026's player-games ingest reported 14 weeks
   "unclassified". Those rows belong to non-starters. The unjudged path is still built and tested (F8, F14) for
   leagues that aren't fully walked.
3. **NBA starter game rows without `sp`: 0** (plan-review T001 item 3).
4. **Trades:** F3 counts 3 NOT_COMPARABLE trades that the plan as drafted would have dropped (2 in NBA 2025,
   1 in NBA 2026). No unloaded, post-season or 3-team trades exist (F6, F7 and A5 are still built and tested).
   NFL 2026 has **0 trades**, so its Fleeced card shows "no trades yet".
5. **Empty Seat values are small:** the leader has 1–3 dead slots in every season. NBA 2026's leader is a single
   empty slot (r3), so one slot crowns a winner → **FR-013 question for Allan** (a floor?).
6. **Spread measure: the holders differ** between raw and week-normalised CV in **3 of 8** cards (NBA 2026
   Mr. Consistent r10 vs r7; NFL 2025 Boom-or-Bust r5 vs r12; NFL 2026 Mr. Consistent r7 vs r11) →
   **FR-013 / F15 question for Allan.**
7. Streaks: no ties, no unpaired weeks, nothing surprising. Two current runs are still going on 2026 data.

## Allan's decisions (2026-12-14)

- **(a) Spread measure: week-normalised CV.** Each regular-season week's resolved score is divided by that week's
  league mean (over every roster scored that week). The CV is the population SD ÷ mean of those ratios, as a
  percent. Raw CV and raw SD stay in the detail row for transparency. Copy: "Compared with the league each week,
  scores typically swing ±12% (one standard deviation)."
- **(b) Empty Seat floor: nobody is named below 2 dead slots** (`DeadSlots.MIN_TO_NAME = 2`, hand-set and labelled
  like Jabari's 2-add floor). On today's data NBA 2026 shows "nobody yet", and the other three seasons name their
  3-slot leaders. Standings still rank every team.
