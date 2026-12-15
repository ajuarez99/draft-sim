# Data model: Trade lab (spec 081)

No migration. Nothing is stored; every number is read from existing tables at request time.

| Read | Table / source | Used for |
|---|---|---|
| Weekly credit, starters | `roster_week_points` (`players_points`, `starters`) via `RosterWeekPointsRepository.breakdownsFor` | every player cell, holder, BENCHED |
| Final weeks | `ScoredWeeks.of(leagueId)` | which weeks count |
| Pickups | `league_transaction` via `LeagueTransactionRepository.forSeason` + `WaiverPickupAttribution` | roster-spot cost |
| Opening day | `sport_schedule` via `SeasonSuperlativesService.seasonOpensAt` | preseason-add filter |
| Current rosters | `roster_season.players` | picker, validation |
| Locks | `LockInService.report(...).locks()` | LOCKED marker |
| Game rows | `PlayerGameRepository` | NO_GAME flag (basketball) |
| Names | `PlayerRepository`, members / `roster_season` team names | display |

## In-memory shapes (engine, pure)

- `TradeLab.Inputs(season, finalWeeks, breakdowns, pickupArrivals, myRosterId, partnerRosterId, give, get,
  locks, gameWeeks)` → `TradeLab.Result`.
- `Result(throughWeek, weeksCounted, weeksSkipped, spotsLost, weeks: List<WeekRow>, total, direction)`.
- `WeekRow(week, status, give: List<Cell>, get: List<Cell>, pickups: List<PickupCell>, missingPickups,
  giveTotal, getTotal, net, running)`.
- `Cell(playerId, points, flags: EnumSet<Flag>, heldByRosterId, lock)`; `Flag = BENCHED | OTHER_TEAM | FREE_AGENT | NO_GAME`.

Validation (service, before the pure step): give ⊆ my current roster, get ⊆ partner's current roster, no duplicates,
partner ≠ me, both lists non-empty.

## Amended after review (2026-12-14)

- Added reads: `WeekScoreResolver.resolve` (official vs feed totals, F2); `LockInService.computedOf(...).allLocks()`
  replaces `report(...).locks()` (F1); `sport_schedule` for NFL byes (F14); `RosterSeasonRepository.rosterPlayers()`
  replaces `forLeague` for players (F15).
- `WeekRow` totals are `Double` (nullable on MISSING); adds `missingReason`, `lockData`, `pickupsMade`,
  `pickupsVisible`, score-source fields. `Cell` adds `heldPoints`, `gamesPlayed`.
- `Flag = BENCHED | OTHER_TEAM | FREE_AGENT | ALREADY_YOURS | ALREADY_THEIRS | DIDNT_PLAY | SAT_CREDITED_GAME | BYE`.
- Holder rule is `OwnershipTimeline`'s (starter wins), not a new one (F4).
