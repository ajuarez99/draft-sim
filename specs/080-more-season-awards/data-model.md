# Data model: spec 080

> **Amended after review (2026-12-14):** see plan.md §"Amended after review" (F1–F21). Where the two disagree, plan.md wins: `DeadSlots` takes `Lineup` (raw starters) not `ParsedWeek` (F1), reasons are EMPTY/DID_NOT_PLAY/NO_GAME judged by the F8 steps without `sport_schedule`/`player.team`; `TradeBalance` takes the raw `OwnershipTimeline.Evaluated` list (F5) and counts NOT_COMPARABLE two-roster trades (F3); `TradeBalanceDetail` gains `notCounted: [{txId, week, why}]` (F4); no `SportRules.idleSlotReason()`.

No migration. Every new type is an in-memory record in `SeasonSuperlativesService` or a new pure helper
class in `engine/`, following the `TrendingPickups` / `AbsenceCost` pattern: a pure rule that is unit-tested
without Postgres, plus a loader that sits in `forLeague`.

## New `Kind` values (appended, in order)

`HEATER`, `ICE_COLD`, `MR_CONSISTENT`, `BOOM_OR_BUST`, `EMPTY_SEAT`, `FLEECED`.

`EARLY_ELIGIBLE` gains `EMPTY_SEAT` and `FLEECED`. MR_CONSISTENT and BOOM_OR_BUST are empty below the floor
(research R3), so marking them early is moot. They are left out.

## Pure helpers (new files, engine/)

### `Streaks`
- `record Game(int week, int rosterId, Result result)` with `enum Result { WIN, LOSS, TIE }`, plus "no pairing"
  weeks passed as a set.
- `record Run(int rosterId, Type type, int length, int fromWeek, int throughWeek, boolean active)`,
  `enum Type { WIN, LOSS }`.
- `static Map<Integer, Run> longest(List<Game> games, Set<Integer> unpairedWeeks, Type type, int throughWeek, boolean seasonOpen)`.
- Invariants: `length == throughWeek - fromWeek + 1` counted over paired weeks only. A run never spans an
  unpaired week or a tie. Within one roster, equal lengths resolve to the latest.

### `ScoreSpread`
- `static final int MIN_WEEKS = 4; // hand-set, arbitrary (research R3)`
- `record Spread(int rosterId, int weeks, double mean, double sd, double cv)`. `cv = sd / mean`, population SD.
  It is absent when `weeks < MIN_WEEKS` or `mean <= 0`, with a reason.

### `DeadSlots`
- `enum Reason { EMPTY, DID_NOT_PLAY, NO_GAME }` (amended F8). `BYE` is used for NFL and `NO_GAMES` for NBA. The same
  rule underlies both, and the word is chosen by sport through `SportRules` (one method, the multi-sport
  landmines rule).
- `record Slot(int rosterId, int week, int slotIndex, String playerId /*null iff EMPTY*/, Reason reason)`
- `record Unjudged(int rosterId, int week, String playerId, String why)`, where `why` is one of
  `UNCLASSIFIED`, `NOT_WALKED`, `NO_SCHEDULE`.
- `static Result judge(List<ParsedWeek> weeks, Map<String, Set<Integer>> playedWeeks, Map<String, Map<Integer,String>> absenceBasisByWeek, Set<String> walked, Map<Integer, Set<String>> teamsWithGameByWeek /*null week => no schedule*/, Function<String,String> teamOf)`
- Invariant: for each (roster, week), `counted + played + unjudged == starters.size()`.

### `TradeBalance`
- Input: `TradeVerdictService.Result` (regular-season window).
- `record Contribution(int rosterId, String playerId, double value /*2dp, signed*/, String txId, int week, int counterpartyRosterId, Direction dir)`, with
  `enum Direction { RECEIVED, SENT }`.
- `record Excluded(int rosterId, String txId, int week, String why)`, where `why` is a verdict state in words, or
  "three-team trade".
- `record Balance(int rosterId, double value /*sum of rounded contributions*/, int tradesCounted, int tradesNotCounted)`.
- Invariant: `value == Σ contributions.value` (exact, 2 dp) for every roster.

## New `DetailRow` records (wire `type` in brackets)

| Record | Fields | Wire type |
|---|---|---|
| `StreakDetail` | rosterId, runType (WIN/LOSS), length, fromWeek, throughWeek, active | `STREAK` |
| `SpreadDetail` | rosterId, weeks, mean, sd, cvPct | `SPREAD` |
| `DeadSlotTotalDetail` | rosterId, slots, weeksWithDeadSlot, byReason (EMPTY/DID_NOT_PLAY/BYE/NO_GAMES → count), unjudged | `DEAD_SLOTS` |
| `TradeBalanceDetail` | rosterId, balance, tradesCounted, tradesNotCounted | `TRADE_BALANCE` |

`byReason` is built as a mutable `LinkedHashMap` with every reason present (0 when none), never `Map.of` (constitution).

## Superlative values and units

| Kind | value | unit | holders | standings value / note |
|---|---|---|---|---|
| HEATER / ICE_COLD | run length | `STREAK` (new) | every roster at the max | length; note "weeks 3–8" + " · still going" |
| MR_CONSISTENT / BOOM_OR_BUST | cv % (1 dp) | `SPREAD_PCT` (new; `PERCENT` is Tony's, Superlatives.tsx:396) | min / max cv | cv; note "±18.2 pts around 118.4" |
| EMPTY_SEAT | slots | `SLOTS` (new) | max, nobody at 0 | slots; note "in 5 weeks" |
| FLEECED | balance (2 dp, negative) | `POINTS` | min, nobody if min ≥ 0 | balance; note "3 trades" |

## Wire change to an existing type

`PlayerContribution.playerId` becomes nullable (Empty Seat's "Empty slot" row). In Java it is already a
`String`. Mirror it in `api.ts` as `string | null`, and render a null id without a `PlayerLink`.
