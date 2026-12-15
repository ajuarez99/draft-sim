# Implementation Plan: Trade lab (week-by-week trade check)

**Branch**: `081-trade-lab` | **Date**: 2026-12-14 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/081-trade-lab/spec.md`

## Summary

A read-only page where a league member picks players to give (his roster) and get (one partner's roster) and sees,
for every final week of the current season, what each player was actually credited on the team that held him, plus
the roster-spot cost of a two-for-one (his lowest-credited recent pickup started that week), the net and a running
total ending in "N gained / N to make up so far". No migration: everything comes from stored weekly breakdowns,
transactions, current rosters and the existing lock-in inference. The rules are a pure engine class
(`TradeLab`) with exact-output tests; a thin service loads inputs; a controller exposes two GETs; a React page
renders the table.

## Technical Context

**Language/Version**: Java 21 (Spring Boot 3.5, virtual threads), TypeScript (React + Vite)

**Primary Dependencies**: existing only: `RosterWeekPointsRepository`, `ScoredWeeks`, `LeagueTransactionRepository`,
`WaiverPickupAttribution`, `RosterSeasonRepository`, `LeagueMembership`, `LockInService`, `PlayerGameRepository`,
`PlayerRepository`

**Storage**: PostgreSQL, read-only for this feature; no migration (highest on main is V53, untouched)

**Testing**: JUnit 5 (pure `TradeLabTest` with exact numbers; MockMvc IT for scoping/400s), Vitest for the page

**Target Platform**: leagues site (leagues.ballknowers.co), desktop and phone widths

**Project Type**: web application (backend + web)

**Performance Goals**: one request per trade evaluated; target under 1 s locally for a 12-team league mid-season.
The lock read (`LockInService.report`) is the expensive part (R4); measured during verification, not assumed.

**Constraints**: numbers must be reproducible from `roster_week_points` (FR-011); no projections; no stored state

**Scale/Scope**: ~12 rosters × ~20 weeks × a handful of players per request

## Constitution Check

| Rule | Status |
|---|---|
| Migrations append-only | Pass: no migration |
| `api.ts` mirrors Java records field-for-field | Applies: new `TradeLabRosters`/`TradeLabResult` types land in the same change as the controller bodies |
| No retuning hand-set constants | Pass: reuses `PICKUP_WINDOW_WEEKS = 6` as-is, does not change it |
| No `Map.of` on a nullable JSON path | Applies: `myRosterId`, `lock`, `heldBy`, `reason`, `pickups` entries are nullable; bodies built mutably |
| Ask before committing | Applies at the end |
| Planning framing is not a spec | Pass: every reuse claim checked in code (research.md cites lines) |

Post-design re-check: same table, no new violations.

## Design

### Backend

1. **`WaiverPickupAttribution`**: extract the per-(week, roster, player) "most recent arrival is a counted pickup"
   lookup from `attribute(...)` into a public static method (R1). `attribute` calls it. Existing tests unchanged
   and green is the acceptance.
2. **`SeasonSuperlativesService.seasonOpensAt`**: make it callable from the new service (public static, or move to a
   small `SeasonOpening` helper both call). One implementation.
3. **`engine/TradeLab`** (new, pure, static): inputs and outputs per `data-model.md`. Per final week, in order:
   - if my roster's breakdown is missing or `{}` → `MISSING`, skipped;
   - each give/get player: holder = roster whose `players_points` has him (R2); points = round2(value); flags:
     `BENCHED` (held, not in starters), `OTHER_TEAM` (holder ≠ that side's roster: me for give, partner for get),
     `FREE_AGENT` (no holder, 0), `NO_GAME` (basketball, 0 credit, no game row); `lock` from the lock map;
   - pickups: `k = max(0, get.size - give.size)`; candidates = my starters that week passing the pickup lookup,
     excluding every proposal player; ascending by credit, tie → player id; take `k`; shortfall → `missingPickups`;
   - totals are sums of the rounded cells; `net = getTotal - giveTotal`; running total accumulates COUNTED weeks.
   - `direction` from the sign of the final total.
4. **`engine/TradeLabService`**: load league (current season), membership → my roster, rosters, breakdowns, final
   weeks, transactions, opening day, players/names, locks (only in a lock-in league), game weeks (basketball);
   validate; call `TradeLab`; attach names and caveats.
5. **`api/TradeLabController`**: `GET /api/leagues/{sleeperId}/trade-lab/rosters` and
   `GET /api/leagues/{sleeperId}/trade-lab` per `contracts/trade-lab-api.md`; 404 via `visibleLeague`; 400 on
   validation; mutable maps.

### Web

6. **`web/src/api.ts`**: types and two fetchers mirroring the contract exactly.
7. **`web/src/pages/TradeLab.tsx`** (+ route in `App.tsx`, `KeyedByLeague`): partner picker, two player pickers
   (chips; give from my roster, get from partner's), the week table (Week · You give · You get · Net · Running), the
   pickup named inside the give cell, flags as small labelled tags (text, not color alone), lock marker as text
   ("locked Tue · last game 38.5"), bottom line sentence, caveat lines. Phone: the table collapses to one card per
   week. Existing tokens/components only (design-reviewer pass).
8. **Links**: "Try a trade" from Roster Management's League trades section; rail entry next to Roster Management.

## Tests

- `TradeLabTest` (pure, exact output): 1-for-2 with a pickup; two pickups → lowest chosen; no pickup → 0 + flag;
  1-for-3 with one pickup → one missing; 2-for-1 → no pickups + caveat; benched incoming; player on a third team;
  free agent week; a proposal player who is also a pickup is not double-counted; MISSING week skipped from running;
  rounding: total == sum of nets; direction for +, −, 0. **Ordering test** (AGENTS bug class 1): a trade whose get
  side scored more must produce a positive net and `GAINED`, the mirror trade `TO_MAKE_UP`.
- `WaiverPickupAttributionTest` unchanged and green after the extraction; one new test for the extracted lookup.
- `TradeLabControllerMvcIT`: 404 without header / non-member; 400 for wrong-roster id, empty list, self partner;
  200 body shape incl. null fields serialised.
- `TradeLab.test.tsx`: renders weeks, bottom line wording for each direction, flag tags, empty state.

## Project Structure

### Documentation (this feature)

```text
specs/081-trade-lab/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/trade-lab-api.md
└── checklists/requirements.md
```

### Source Code

```text
backend/src/main/java/com/ballknowers/draftsim/
├── engine/TradeLab.java                 (new, pure)
├── engine/TradeLabService.java          (new)
├── engine/WaiverPickupAttribution.java  (extract lookup)
├── engine/SeasonSuperlativesService.java (seasonOpensAt reuse)
└── api/TradeLabController.java          (new)
backend/src/test/java/com/ballknowers/draftsim/
├── engine/TradeLabTest.java             (new)
└── api/TradeLabControllerMvcIT.java     (new)
web/src/
├── api.ts                               (types + fetchers)
├── App.tsx                              (route)
├── pages/TradeLab.tsx, TradeLab.test.tsx (new)
├── pages/RosterManagement.tsx           (link)
└── styles.css                           (scoped .trade-lab rules)
```

**Structure Decision**: the repo's existing backend/web split; engine rules pure and static like
`WaiverPickupAttribution` and `OwnershipTimeline`, so the math is tested without Postgres.

## Not being built

Projection of remaining weeks; lineup re-optimisation; trade verdict/value; saved proposals; three-team trades;
picks/FAAB in a proposal; past seasons (current season only).

## Complexity Tracking

None: no constitution violations.

## Amended after review (2026-12-14)

`plan-review.md` found 3 BLOCKER, 8 SHOULD and 5 NIT findings. Allan decided F3 ("stored only, labelled") and F6
("count 0, flag"). Every finding is taken; where this section and the text above disagree, **this section wins**.
The sections above are left as written so the change is visible.

| ID | Change to the plan |
|---|---|
| F1 | Locks come from `LockInService.computedOf(league).allLocks()` (package-private, same package; cached on an input fingerprint), indexed by `(week, rosterId, playerId)`, **not** `report(...).locks()` (always empty league-wide). Per week, a `lockData` status: `AVAILABLE` when the computation is MEASURED and the week is in `Computed.weeks()`, else `NONE` with the reason. Caveat line on provable locks only. Test: a known lock is marked. |
| F2 | Call `WeekScoreResolver.resolve(List.of(leagueId))` once. Per COUNTED week carry, for my roster and the partner's, `feedTotal` (stored `starters_points`) and `officialTotal` + `scoreSource` when resolved. Row flag when they differ by ≥ 0.01. Standing caveat: player credits are Sleeper's public weekly feed. |
| F3 | Roster-spot pickups stay "stored breakdown only". Each COUNTED week also carries `pickupsMade` (completed WAIVER/FREE_AGENT adds to my roster with that transaction week, after opening day) and `pickupsVisible` (those present in my stored breakdown). Caveat: "Streamers you dropped before the week closed aren't in Sleeper's weekly breakdown, so the roster-spot cost usually understates the spot." |
| F4 | Holder rule: make `OwnershipTimeline`'s week-holding rule (starter wins; otherwise every listing roster) package-visible static and call it. Only when nobody started him and several rosters list him: my roster, then the partner, then lowest id. Pure test with the NBA 2025 week-1 shape. |
| F5 | Flags `DIDNT_PLAY` (credit 0, no `player_game` row that week, and team game rows for that week exist; otherwise no flag) and `SAT_CREDITED_GAME` (credit 0, he played ≥1 game that week; text includes games played). Replaces `NO_GAME`. |
| F6 | Flags `ALREADY_YOURS` (get player held by me that week) and `ALREADY_THEIRS` (give player held by the partner): points counted 0, raw credit kept in `heldPoints` for display. |
| F7 | A week is COUNTED only if every roster in `roster_season` has a non-`{}` breakdown with non-null starters; else `MISSING` with `missingReason` naming the team(s). |
| F8 | Backend: `available=false` with a reason when the league row is complete or is not the chain head (`LeagueSeasonResolver`/lineage). Web: rail row `href` from `ctx.lineage.current`; add `destinations.ts` row + `DestinationKey`, `analytics.ts` `LEAGUE_ROUTES` entry, `AccessControlMvcIT` 404 cases (no header, blank header, stranger) for both routes. Rail label sits next to "Bench points". |
| F9 | Weeks = `LockInService.scorable(ScoredWeeks.finalWeeks, complete, currentLeg)`, regular season only (`< playoff_week_start`, as superlatives' `scoredWindow`), sorted ascending. |
| F10 | Params `required = false`; handler order: `visibleLeague` (404) → availability → validation (400). |
| F11 | `giveTotal/getTotal/net/running` are `Double` / `number \| null`; contract uses `pickups` (list) only. Every addition is followed by round2 (or `BigDecimal`), and `direction` is taken from the rounded total. Exact test that an even trade reads `EVEN`. |
| F12 | `BENCHED` text: "not started (bench or IR)". |
| F13 | Sleeper leagues only: non-Sleeper platform → `available=false`, "Trade lab is Sleeper-only for now." |
| F14 | Football: `DIDNT_PLAY`/`SAT_CREDITED_GAME` don't apply; a 0 in an NFL week whose team had no game (from `sport_schedule`) is flagged `BYE`. D/ST (team-code keys) are never flagged from `player_game`. |
| F15 | Rosters via `RosterSeasonRepository.rosterPlayers()`; response carries `rostersAsOf` (min `players_fetched_at`); spec assumption amended. |
| F16 | Result carries `getPointsWhileNotStarted`; bottom line adds "of which N came from weeks a player you'd get wasn't started". |

Tests added by the amendments: F1 lock marked; F4 two-holder week; F5 each zero flag; F6 already-yours/theirs = 0;
F7 partner row missing → MISSING; F9 in-progress week excluded; F11 exact EVEN; F14 NFL bye; F10/F8 IT cases.
