# 081 addendum: enter your own locks, and check them against the official score (2026-12-15)

## Why

Sleeper's public `/matchups` per-player credits in an NBA lock-in league are not reliable, even well
after the week ends. Measured on 2026-12-15 against each game scored with the league's own scoring
(`GameScoringService`):

| Week | Player (roster) | Games that week | Feed credit | Owner says |
|---|---|---|---|---|
| 6 | Shai (1) | 33.0 (11/23), 26.5, 22.5 (11/28) | 33.0 | locked 22.5 |
| 6 | Luke Kornet (1) | 25.0 (11/23), 10.0, 6.0, 4.0 | 4.0 | locked 25.0 |
| 6 | Joel Embiid (12) | 28.5 (only game) | 0.0 as a starter | — |
| 7 | John Collins (1) | 22.5 (11/30), 10.0, 12.0 | prod 12.0, Sleeper now 22.5 | locked 22.5 |

The same feed moved again within an hour (week 7 roster 1: 245.5 → 244.0). Refetching cannot fix it
(see commit 6214738 and `claude/nba-2026-score-drift.md`).

An official team total does not pin down the locks either. For weeks 6–7, the number of lock
combinations that add up to a team's total was usually in the dozens to hundreds (104 for roster 1 in
week 6, 68 for roster 12), and only a few were 1–3. So there is no lock solver here.

## What gets built

### 1. Entered locks: the caller's own roster only

- **Table** (`V54__entered_lock.sql`, append-only): `entered_lock(league_id bigint, week int,
  roster_id int, player_id text, game_date date, entered_by text, entered_at timestamptz)`, with a
  primary key on `(league_id, week, roster_id, player_id)`. `game_date` is the game the owner says was
  credited. The player's last game that week means "not locked".
- **Write API** (league visibility first, then the caller's own roster):
  - `PUT /api/leagues/{sleeperId}/trade-lab/locks` with body `{week, playerId, gameDate}`. It
    answers 404 for an invisible league. It answers 400 when the caller has no roster, the week is out
    of range, or the game date is not one of that player's games that week. Clear errors otherwise.
  - `DELETE /api/leagues/{sleeperId}/trade-lab/locks?week=&playerId=` returns 204.
  - The roster is always the caller's own (`callerManagerIn`), never a parameter.
- **Engine** (`TradeLab`): for a cell or a pickup candidate held by MY roster that week, with an
  entered lock, use these instead of the feed credit:
  - `points` = that game's score;
  - `lock` = `{gameDate, lastGamePoints}`, with null `gameDate` dropped when the entered game is the
    last game;
  - a new field `entered: true`;
  - `feedPoints` = the feed credit, so the page can show what changed.
  Pickup selection (lowest started pickup) runs on the corrected points. The partner's side is
  never corrected.
- **Game choices** for the UI: every give cell and pickup on my roster carries `games: [{date,
  points}]`, that player's games that week in date order and scored, from the date he joined my
  roster. Games before he was added are excluded, using `WaiverPickupAttribution`'s arrival time where
  there is one. Null for partner cells.

### 2. Official-score check, with entered locks counted

`TeamScore` for MY roster gains `correctedTotal`: `feedTotal − Σ feed credit + Σ entered credit`
over my starters with an entered lock, rounded to 2 dp. It is null when nothing is entered that week.
The week note then reads one of:

- nothing entered, and the feed matches official → no note (as today);
- nothing entered, and the feed ≠ official → "Sleeper's player credits for {team} add to X; the
  official score is Y. Some locks below are probably wrong." Partner: the same sentence;
- something entered → "With your entered locks, your week adds to Z; official is Y" followed by
  "✓ matches" or "off by D".

Where no official total exists (`officialTotal` null), it says so for my team when I have entries:
"no official score stored for this week to check against".

### UI (`TradeLab.tsx`)

On each give cell and pickup row of mine, a small "Fix lock" button opens an inline select of that
week's games (`Sun 11/23 · 25.0`, the last game labelled "(last game, no lock)"), plus Save and "Use
Sleeper's". Saving re-runs the trade check. An entered row shows a tag "you entered" and "Sleeper had
X". No change on partner rows.

## Not built

- Entering locks for other managers. The partner side stays on the feed, labelled.
- A lock solver from official totals (not identifiable, see above).
- Sleeper's authenticated API (it needs the owner's Sleeper token server-side).
- Using entered locks anywhere but the trade lab. The matchups, awards and power pages still read
  the feed. That's a possible follow-up.

## Acceptance

- Week 6, Shai → Embiid + Mitchell, partner 12. Enter Shai = 11/28 (22.5) and Kornet = 11/23
  (25.0). Then:
  - Shai's cell reads 22.5, "you entered", "Sleeper had 33.0";
  - the charged pickup is recomputed on corrected points;
  - your corrected total = feed − 33.0 − 4.0 + 22.5 + 25.0.
- PUT for a game date that is not one of that player's week-6 games returns 400. PUT on a league
  you can't see returns 404. DELETE restores the feed values.
- Partner cells never carry `games` or `entered`.
