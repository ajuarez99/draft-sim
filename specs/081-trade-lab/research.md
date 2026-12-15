# Research: Trade lab (spec 081)

Every decision below was checked against the code on `081-trade-lab` (cut from origin/main 7477c4c), not taken
from a planning doc.

## R1. What counts as "the free agent I picked up and locked that week"

- **Decision**: reuse the Waiver Wire Warrior rule exactly, applied per (week, my roster, starter):
  the player's most recent arrival on my roster (by `(week, created_at)`, `week <= w`, `status = 'complete'`)
  was a `WAIVER` or `FREE_AGENT` add, that add was not made before opening day, and `w - addWeek < 6`
  (`WaiverPickupAttribution.PICKUP_WINDOW_WEEKS`). Among my **starters** that week who pass, excluding any player in
  the proposal, take the `k` lowest-credited (`k = get.size - give.size`).
- **Rationale**: the repo already has one definition of "a pickup", amended by Allan today (2026-12-14, commit
  7477c4c) to drop preseason adds and expire after six weeks. A second definition would be the "two
  implementations of one rule" bug class. The six-week window also answers the spec's open assumption: a pickup
  held all season stops being "the streaming slot" after six weeks.
- **Code change it needs**: `WaiverPickupAttribution.attribute` inlines the lookup. Extract it to a public static
  `arrivalAsPickup(parsedAdds, week, rosterId, playerId, seasonOpensAt) -> Optional<CompletedAdd>` and have
  `attribute` call it. No behaviour change; `WaiverPickupAttributionTest` must still pass unchanged.
- **Opening day**: `SeasonSuperlativesService.seasonOpensAt(schedules.forSeason(...))` (line ~813). Make it reusable
  (package-level static already; move or call it). When null (no schedule stored), preseason adds are not filtered
  and the response carries a caveat, same as the award.
- **Alternatives**: "added that same week" only (rejected: a Monday add locked through the next week is still a
  stream, and it would disagree with the award); "any pickup ever" (rejected: counts core players found in week 2).

## R2. A player's weekly number and who held him

- **Decision**: `RosterWeekPointsRepository.breakdownsFor(leagueId, season)` (one query, all rosters, all weeks).
  For week `w`, the holder of player `p` is the roster whose `players_points` has key `p`; his number is that
  value; `started` = `p` in that roster's `starters`. No holder → 0, flag `FREE_AGENT`.
- **Rationale**: the same source and rule spec 033's `OwnershipTimeline` reads (FR-011: reproducible from the
  stored weekly results). Credit under the holder's locks is exactly what is stored (spec 044: Sleeper credits the
  locked game, or the last game by default for a bench player).
- **Edge**: a breakdown with `players_points = '{}'` is "no answer for this week" (repository javadoc). If **my**
  roster's row is missing or `{}` for a final week, the week is `MISSING`, left out of the totals and counted in
  `weeksSkipped`.
- ~~**Two holders in one week** (should not happen in stored data)~~ *Amended after review (F4): it happens (NBA 2025, 4 cases); use `OwnershipTimeline`'s starter-wins rule.*: take the user's own roster first, then the
  partner, then the lowest roster id, and flag nothing extra; log a warning. Spec 033's ALREADY_HELD rule is about
  trades within a week and does not apply to a hypothetical.

## R3. Which weeks count

- **Decision**: `ScoredWeeks.of(league.id()).finalWeeks()` for the league's current season, ascending. An
  in-progress week is never shown. `throughWeek` = max final week.
- **Rationale**: the same finality the trade verdicts and lock-ins use (`TradeVerdictService` line ~95).

## R4. Showing the locks ("what locks that manager did")

- **Decision**: in a lock-in league (`LockInService.isLockInLeague(league)`), mark a cell `LOCKED` when
  `LockInService.report(league, null, false).locks()` has a row for `(week, holderRosterId, playerId)`, carrying
  the locked game's date and the week's last-game points, so the cell reads e.g. "locked Tue 12/2 · last game 38.5".
  Otherwise no lock marker. Football leagues never show it.
- **Rationale**: Allan's wording asks to "see what locks that manager did". `LockInService` already infers provable
  locks with `CreditedGames` (one implementation). Only **provable** locks are marked (spec 044's rule): a lock on
  the last game is indistinguishable from riding out and is not marked.
- **Cost**: `report` builds the whole league computation. The plan review must check whether `computedOf` is
  cached; if not, the trade lab calls it once per request, and the request is user-initiated, so that is accepted
  but measured during verification.

## R5. "No game" vs a real zero

- **Decision**: basketball only. A held player whose credit is exactly 0 is flagged `NO_GAME` when he has no
  stored game row that week (`PlayerGameRepository`, the same per-game rows spec 044 matches against). Otherwise a 0
  is a real zero and is unflagged. Football: no `NO_GAME` flag.
- **Alternative**: omit the flag (rejected: the spec's US3.3 asks for it, and a 0 with no explanation reads as a
  data bug).

## R6. My team and the partner

- **Decision**: `LeagueMembership.callerManagerIn(league.id(), sleeperUserId)` → my manager id → my roster via
  `RosterSeasonRepository.forLeague`. Current rosters from `RosterSeasonRepository` (`roster_season.players`,
  spec 019). The partner is any other roster. Give players must be on my current roster, get players on the
  partner's; anything else is a 400.
- **Admin / commissioner view of someone else's team**: out of scope; the lab is always "my team". A caller who can
  see the league but has no roster in it (admin) gets `myRosterId = null` and a reason, not a guessed team.

## R7. Rounding and the bottom line

- **Decision**: every per-player number is the stored value rounded to 2 dp. Side totals, net and running total are
  sums of those displayed values, so every row adds up on screen and the bottom line equals the sum of the nets
  (SC-001). Bottom line wording: `+N gained so far` / `N to make up so far` / `Even so far`, with
  "over W weeks (through week X)".

## R8. Where it lives

- **Decision**: new page `/leagues/:sleeperLeagueId/trade-lab`, linked from the Roster Management page's
  "League trades" section ("Try a trade") and the league rail next to Roster Management. Read-only GETs, so the
  existing league scoping (404 for non-members) and CORS behaviour of other league GETs apply.

## Amended after review (2026-12-14)

R2 (two holders), R3 (week set), R4 (lock source), R5 (zero flags), R6 (roster read) are superseded by the
"Amended after review" table in `plan.md` (F1, F4, F5, F9, F15). R1's rule stands, with F3's limitation: the stored
breakdown is an end-of-week snapshot, so mid-week streamers are mostly invisible (Allan: label it).
