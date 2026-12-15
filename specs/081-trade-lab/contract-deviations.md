# Contract deviations (backend build, spec 081)

The contract (`contracts/trade-lab-api.md` plus its amendments) left these open or silent. The backend does the
following; `web/src/api.ts` must match.

1. **`GET /trade-lab` when unavailable** returns 200 `{ "available": false, "reason": "..." }` (same reasons as
   `/rosters`, decided before validation). A successful body adds `"available": true` as its first field.
2. **Score-source fields** are nested objects on the week row: `mine` and `partner`, each
   `{ rosterId, teamName, feedTotal, officialTotal (nullable), scoreSource: FEED | OFFICIAL | COMMISSIONER }`.
   On a MISSING week both are `null`. `officialTotal` is null when the feed is the answer (`scoreSource = FEED`).
3. **`weeksSkipped`** is a list of week numbers. **`getPointsWhileNotStarted`** is a top-level number.
4. **Week row** also carries `missingReason` (null unless MISSING), `lockData` (`AVAILABLE | NONE`),
   `lockDataReason` (nullable; only set in a lock-in league when `lockData = NONE`).
5. **Cell** fields: `playerId, points, heldPoints (nullable), flags[], heldBy ({rosterId, teamName} | null),
   gamesPlayed (nullable, set only with SAT_CREDITED_GAME), lock ({gameDate, lastGamePoints} | null)`.
   `heldBy` is set whenever the holder is not the side's own roster (so also on ALREADY_YOURS / ALREADY_THEIRS).
   `flags` come in enum order: BENCHED, OTHER_TEAM, FREE_AGENT, ALREADY_YOURS, ALREADY_THEIRS, DIDNT_PLAY,
   SAT_CREDITED_GAME, BYE.
6. **`/rosters`** `rostersAsOf` is an ISO-8601 instant string, or null. `available=false` reasons: non-Sleeper,
   season complete, not the chain head, no final week, rosters not loaded, caller has no roster.
7. A MISSING week's `give`, `get` and `pickups` are empty lists and its totals/`running` are null.
8. Pickup entries: `{ playerId, name, points }`.
9. **Fix pass after code-review (2026-12-14).** `total` and `direction` are `null` when no week was COUNTED
   (every final week MISSING), never `0.0` / `EVEN` (CR-04); `throughWeek` is the last COUNTED week, 0 when none
   (CR-09); a new top-level `getTotalCounted` is the get side's credited points over the counted weeks, the total
   `getPointsWhileNotStarted` is a part of (CR-02); `lock.gameDate` may be `null`, so api.ts types it
   `string | null` (CR-08); `lockDataReason` for a MEASURED league reads "Lock data does not cover this week."
   (CR-10). The roster-spot cost is charged per week: a week a get player was already on my roster
   (`ALREADY_YOURS`) charges one fewer spot (CR-09). A week whose stored starters list is empty is MISSING.
   The `GET /trade-lab` availability and validation order is unchanged, but both now read one loaded context
   (CR-07).
