# Contract: Trade lab API (spec 081)

Both routes are read-only GETs, scoped like every other league route: no `X-Sleeper-User`, or a caller not in the
league, gets the same 404 as a league that does not exist (`LeagueMembership.visibleLeague`). Response maps are built
mutably (nullable fields: `myRosterId`, `lock`, `heldBy`, `reason`, and a MISSING week's totals).

## GET /api/leagues/{sleeperId}/trade-lab/rosters

The picker's data: current rosters and which one is the caller's.

```json
{
  "available": true,
  "reason": null,
  "season": 2026,
  "sport": "nba",
  "myRosterId": 4,
  "teams": [
    { "rosterId": 4, "teamName": "Popsharky", "avatarId": "abc",
      "players": [ { "playerId": "1234", "name": "Shai Gilgeous-Alexander", "position": "PG", "team": "OKC" } ] }
  ]
}
```

`available=false` with a `reason` when: no final week yet ("Nothing to compare until a week is final."), rosters
not loaded, or the caller has no roster in this league (`myRosterId=null`).

## GET /api/leagues/{sleeperId}/trade-lab?partner={rosterId}&give={id,id}&get={id,id}

- `give`: 1+ player ids, all on the caller's current roster. `get`: 1+ ids, all on `partner`'s current roster.
- 400 with `{ "error": "..." }` when: partner is the caller's own roster or unknown, a list is empty, an id is on
  the wrong roster, or the same id appears twice.

```json
{
  "season": 2026, "sport": "nba", "lockInLeague": true,
  "throughWeek": 8, "weeksCounted": 8, "weeksSkipped": [],
  "spotsLost": 1,
  "give": [ { "playerId": "1234", "name": "Shai Gilgeous-Alexander" } ],
  "get":  [ { "playerId": "5678", "name": "Joel Embiid" }, { "playerId": "9012", "name": "Davion Mitchell" } ],
  "weeks": [
    { "week": 3, "status": "COUNTED",
      "give": [ { "playerId": "1234", "points": 52.5, "flags": [], "heldBy": null,
                  "lock": { "gameDate": "2026-11-04", "lastGamePoints": 38.0 } } ],
      "get":  [ { "playerId": "5678", "points": 0.0, "flags": ["BENCHED"], "heldBy": null, "lock": null },
                { "playerId": "9012", "points": 21.0, "flags": [], "heldBy": null, "lock": null } ],
      "pickups": [ { "playerId": "3456", "name": "Some Streamer", "points": 18.5 } ],
      "missingPickups": 0,
      "giveTotal": 71.0, "getTotal": 21.0, "net": -50.0, "running": -12.5 }
  ],
  "total": -12.5,
  "direction": "TO_MAKE_UP",
  "caveats": [ "Adds up credited points; does not re-pick your lineup." ]
}
```

- `flags` (per player cell): any of `BENCHED` (held but not started that week), `OTHER_TEAM` (held by a roster
  other than the side's own; `heldBy` = `{ rosterId, teamName }`), `FREE_AGENT` (no holder; points 0),
  `NO_GAME` (basketball: credit 0 and no game row that week).
- `lock`: non-null only in a lock-in league for a provable lock (`LockInService` locks) on that holder.
- `status`: `COUNTED` or `MISSING` (caller's roster has no stored breakdown that week; totals are null and the row is
  left out of `running`/`total`).
- `spotsLost` = max(0, get.size - give.size). `pickups` has up to `spotsLost` entries; `missingPickups` is how many
  were absent (counted 0). When get.size < give.size, `spotsLost = 0` and the caveats add "The roster spot you'd
  free up is not valued."
- `direction`: `GAINED` (total > 0), `TO_MAKE_UP` (< 0), `EVEN` (= 0). `net = getTotal - giveTotal`; give total
  includes pickups.
- Caveats also carry "Preseason adds were not filtered out (no schedule stored)." when opening day is unknown.

## Amended after review (2026-12-14, plan-review.md)

Where this section and the text above disagree, this section wins.

- `/rosters` adds `rostersAsOf` (ISO timestamp, nullable). `available=false` also when: the league is not Sleeper,
  the season is complete, or the row is not the current season (reason names it).
- Week row adds: `missingReason` (string, MISSING only), `lockData` (`AVAILABLE` | `NONE`) + `lockDataReason`,
  `pickupsMade`, `pickupsVisible`, `feedTotal` / `officialTotal` / `scoreSource` (`FEED` | `OFFICIAL` |
  `COMMISSIONER`) for `mine` and `partner` (`officialTotal` nullable), `scoreMismatch` (boolean).
- Cell adds `heldPoints` (the stored credit, shown when `points` was zeroed by `ALREADY_YOURS`/`ALREADY_THEIRS`).
- Flags are: `BENCHED` ("not started (bench or IR)"), `OTHER_TEAM`, `FREE_AGENT`, `ALREADY_YOURS`, `ALREADY_THEIRS`,
  `DIDNT_PLAY`, `SAT_CREDITED_GAME` (with `gamesPlayed`), `BYE` (football). `NO_GAME` is removed.
- `giveTotal`, `getTotal`, `net`, `running` are `number | null` (null on MISSING).
- Result adds `getPointsWhileNotStarted`. Weeks: regular season of the current season only, ascending.
- Query params are optional at binding; 404 (visibility) is decided before 400 (validation).
