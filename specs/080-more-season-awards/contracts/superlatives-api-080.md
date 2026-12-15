# Contract delta: GET /api/leagues/{sleeperLeagueId}/superlatives (spec 080)

> **Amended after code review (2026-12-14):** user-facing strings below are the post-review wording (copy edit). Behaviour
> changes: EMPTY_SEAT judges only weeks final for the league and final in the per-game stats (CR-01); MR_CONSISTENT and
> BOOM_OR_BUST use final weeks only (CR-02); streaks read the override-resolved scores (CR-03); FLEECED adds a coverage
> note when a counted trade covers a corrected week (CR-04); FLEECED `detail[]` carries one `TRADE_BALANCE` row per roster
> with a balance, holders first (CR-08). Each of those names the weeks it leaves out in `coverage.reasons`
> ("week 14 isn't final yet, so it isn't counted").

> **Amended after merge (2026-12-14, Allan's call):** FLEECED ranks only teams with at least 2 counted trades (`NewSeasonAwards.MIN_TRADES`, hand-set). A team below it is an unranked row: `missingReason` "needs 2 counted trades (a hand-set floor)", `note` "−45.00 net points on 1 trade". When trades were counted but no team reaches the floor, `emptyReason` is "no team has 2 counted trades yet (a hand-set floor)"; when every team at the floor is level or ahead but a team under it is behind, it is "no team with 2 counted trades is behind (a hand-set floor)".
>
> **Amended after review (2026-12-14):** see plan.md §"Amended after review" (F1–F21). Where the two disagree, plan.md wins: FLEECED not-counted trades are NOT value-0 contribution rows — they travel in `TradeBalanceDetail.notCounted` and the standings note (F4); `byReason` keys are `EMPTY`, `DID_NOT_PLAY`, `NO_GAME` (F8); EMPTY_SEAT unavailable reasons are "Game-by-game records for this season haven't loaded yet." (Embiid's never-walked gate, F14) and "Lineups aren't stored for this league." (F12); FLEECED is also unavailable when no week has per-player points (F12).

Extends `specs/051-trending-tony-award/contracts/superlatives-api.md`. The endpoint, its auth and the top-level
`Result` are unchanged. Only the following are added.

## `superlatives[]`: six more entries, always present, after `TRENDING_TONY`

`HEATER`, `ICE_COLD`, `MR_CONSISTENT`, `BOOM_OR_BUST`, `EMPTY_SEAT`, `FLEECED`. Each has the existing
`Superlative` shape. `playerHolders` and `playerStandings` are always `[]`. `trendingCoverage` is always `null`.

`available: false` reasons (exact strings, so tests can assert them):
- EMPTY_SEAT: `"Game-by-game records for this season haven't loaded yet."` (the same text as JOEL_EMBIID, used
  when no starter can be judged).
- FLEECED: `"Transactions for this league haven't loaded yet."` (the same text as the trades page).
- Every other new kind is available whenever the page is.

`emptyReason` (available, no holder):
- HEATER/ICE_COLD: `"no final scores yet"` (amended after code review 2026-12-14)
- MR_CONSISTENT/BOOM_OR_BUST: `"needs 4 final weeks (a hand-set floor); N so far"` / `"no team has a league average to compare against yet"` (amended after code review 2026-12-14)
- EMPTY_SEAT: `"no team has 2 dead slots yet (a hand-set floor)"` (amended after code review 2026-12-14)
- FLEECED: `"no team is behind on its trades"` / `"no trades this season"` (amended after code review 2026-12-14)

## New `unit` values

`STREAK`, `SPREAD_PCT`, `SLOTS`. (`POINTS` is reused by FLEECED.)

## New `detail[]` row types

```jsonc
{ "type": "STREAK", "rosterId": 3, "runType": "WIN", "length": 6, "fromWeek": 3, "throughWeek": 8, "active": false, "throughWeekFinal": true }
{ "type": "SPREAD", "rosterId": 3, "weeks": 13, "mean": 118.42, "sd": 21.6, "cvPct": 18.2, "rawCvPct": 18.2 }
{ "type": "DEAD_SLOTS", "rosterId": 3, "slots": 11, "weeksWithDeadSlot": 7,
  "byReason": { "EMPTY": 2, "DID_NOT_PLAY": 5, "NO_GAME": 4 }, "unjudged": 1 }
{ "type": "TRADE_BALANCE", "rosterId": 3, "balance": -84.2, "tradesCounted": 3,
  "notCounted": [ { "txId": "1234", "week": 14, "why": "after the regular season ended" } ] }
```

One detail row per holder, like BenchTotalDetail. Exception (CR-08, amended after code review 2026-12-14): FLEECED
carries a `TRADE_BALANCE` row for every roster with a balance, holders first, so any team's standings row can list the
trades left out of its figure. Not-counted `why` strings: `"trade details haven't loaded"`, `"after the regular season
ended"`, `"three-team trades aren't counted"`, `"no final week since the trade"`, `"trade was undone"`, `"rosters were
traded back"`, `"no scored week since the trade"`, `"only one side received anything"`, `"no players changed teams"`.
A one-sided trade is listed for the giver as well as the receiver.

## `playerContributions[]`

- EMPTY_SEAT: one row per (team, player), `value` = dead slots, `note` = `"weeks 4, 9 · bye"` style. One row per
  team for empty slots, with `playerId: null` and `playerName: "Empty slot"`, `position: null`.
- FLEECED: one row per (team, traded player), `value` signed to 2 dp, `note` = `"received from Team B, week 5"` /
  `"traded to Team B, week 5"` (amended after code review 2026-12-14). Trades not counted appear as rows with `value: 0` and `note` = the reason, attached to
  the first player of the trade, so the drilldown shows them (spec US4 #4).
- Invariant (SC-002): for each team, `Σ value` over its rows equals its standings `value` exactly.

## `standings[]`

Every roster (orphans included), per spec 010's `Standing` invariants. Unranked reasons:
`"no matchups played yet"`, `"only N final weeks (needs 4)"`, `"average score is 0 or less, so a % can't be worked
out"`, `"no trades"`, `"no counted trades"`, `"no starter could be checked"` (amended after code review 2026-12-14).

## `PlayerContribution.playerId`

Now `string | null` on the wire. It is null only for EMPTY_SEAT's "Empty slot" rows.
