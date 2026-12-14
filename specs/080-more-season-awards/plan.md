# Implementation Plan: Four more season awards

**Branch**: `080-more-season-awards` | **Date**: 2026-12-14 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/080-more-season-awards/spec.md`

## Summary

Add six cards (Heater, Ice Cold, Mr. Consistent, Boom-or-Bust, Empty Seat, Fleeced) to the season awards
payload and page. Each is a pure helper in `engine/`, fed from rows `SeasonSuperlativesService.forLeague`
already loads, plus one schedule read and one run of the existing trade-verdict engine on the regular-season
window. There is no migration and no new endpoint. Rules for Empty Seat and Fleeced stay provisional until T001
measures them on the four real league-seasons ([research.md](research.md) T001).

## Technical Context

**Language/Version**: Java 21 (Spring Boot 3.5), TypeScript (React + Vite)

**Primary Dependencies**: existing only

**Storage**: Postgres. Reads `roster_week_points`, `league_matchup`, `player_game`, `player_absence`,
`sport_schedule`, `league_transaction`, `draft`/picks. Nothing is written, and there is no migration.

**Testing**: JUnit (pure helper unit tests plus preference-ordering tests per AGENTS bug class 1), the existing
`Superlatives*` ITs, Vitest for the page and components

**Target Platform**: Railway (backend + web services)

**Project Type**: web application (backend/ + web/)

**Performance Goals**: no visible change in awards page load. Measured before and after in T001.

**Constraints**: both sports, the regular-season window only, override-resolved scores (spec 057), no
`Map.of` with nullable values

**Scale/Scope**: 4 real league-seasons, 10–12 rosters each

## Constitution Check

| Rule | Status |
|---|---|
| Migrations append-only | No migration. ✅ |
| `api.ts` mirrors Java records | Four new detail rows, three units, six kinds, and nullable `PlayerContribution.playerId`, all in the same change (T0xx web tasks are paired with the backend tasks). ✅ planned |
| No retuning hand-set constants to match a guess | `ScoreSpread.MIN_WEEKS = 4` is new, hand-set and labelled. T001 reports, it does not tune (FR-013). ✅ |
| `Map.of` null trap | `byReason` is built mutably. The controller's detail maps are built with `LinkedHashMap` (the existing pattern). ✅ planned |
| Ask before committing | Pipeline stops before commit. ✅ |
| Planning doc ≠ spec | Every claim in research.md has a file:line reference. Plan review reads it cold. ✅ |

## Amendments to the spec made by planning (2026-12-14)

> **A1 (Edge Cases, early season).** Mr. Consistent and Boom-or-Bust are **empty**, not "early", while fewer than
> 4 weeks are scored: the hand-set floor equals the early threshold (research R3).
> **A2 (FR-008).** Exclusion is per **starter slot**, not per week: a slot that can't be judged (UNCLASSIFIED,
> player never walked, no stored schedule) is not counted and is reported in coverage (research R4).
> **A3 (SC-003).** Fleeced runs the trade-verdict engine on the regular-season window. Per-trade margins equal the
> trades page only for seasons with no scored playoff weeks. Otherwise they differ by exactly the playoff weeks.
> The comparison allows ±0.1 for 2-dp-first rounding (research R5).
> **A4 (US4 drilldown).** The Fleeced drilldown is per traded player (received +, sent −), not per trade, so it
> reuses spec 058's drilldown and Players view unchanged (research R5).
> **A5 (Fleeced, 3+-team trades).** These are not counted and are listed as such. Spec 033 measured that none exist.

These are recorded in spec.md as dated notes when this plan is reviewed.

## Design

### Backend (engine/)

1. `Streaks.java`, `ScoreSpread.java`, `DeadSlots.java`, `TradeBalance.java`: pure, static, no Spring.
   Shapes are in [data-model.md](data-model.md).
2. `SeasonSuperlativesService`:
   - `Kind` gets six values appended. `EARLY_ELIGIBLE` gets EMPTY_SEAT and FLEECED.
   - Four `DetailRow` records are added to `permits`.
   - `forLeague` adds, after TRENDING_TONY:
     - streaks from `games` + `excludedWeeks`;
     - spreads from `resolvedBreakdowns`;
     - dead slots from `parsedWeeks` plus the same `games.forPlayers` / `absences.forPlayers` rows that
       `absenceSuperlative` reads. **Refactor:** hoist those two reads so both awards share one load, the same
       move as the 2026-09-23 "load once" follow-up, and keep the Embiid result byte-identical (SC-005);
     - Fleeced from a new `TradeVerdictService` dependency, called with `txRows`, `leagueBreakdowns`,
       `playersBySleeperId`, the name and manager maps, `Map.of()` ranks and `Map.of()` external names.
   - Standings builders `streakStandings`, `spreadStandings`, `deadSlotStandings`, `tradeBalanceStandings`
     follow `benchStandings`' shape (:1840), with every roster and unranked reasons per the contract.
   - Contributions go through the existing `rankContributions` (:1912).
3. `SportRules`: one method, `String idleSlotReason()`, returning `"BYE"` for NFL and `"NO_GAMES"` for NBA. That
   keeps it to one per-sport branch (memory project_multi_sport_landmines).
4. `sport_schedule` read: there is already a repository for V27. Reuse its by-week read, rather than adding
   a query.
5. `SuperlativesController`: four `instanceof` branches for the new detail rows. `byReason` is serialised as is.

### Web

1. `api.ts`: six kinds in `SuperlativeKind`, three units, four `SuperlativeDetail` variants, and
   `SuperlativePlayerContribution.playerId: string | null`.
2. `awardTitles.ts`: titles and notes. The notes say plainly what is counted (FR-011): ties end runs, zero-point
   starters who played don't count, picks count through the player they became, and the 4-week floor is hand-set.
3. `Superlatives.tsx` figures: `"6 straight"`, `"±18.2% week to week"`, `"11 dead slots"`, `"−84.20 pts on trades"`.
   The holder line gets the week span / "still going" / "N trades".
4. `SuperlativeStandings.tsx`: a null `playerId` renders as plain text. That is the only change to shared
   behaviour, and it gets its own test.
5. `AwardWinners.tsx` (Home): detail lines for the four new detail types.
6. `TrophyCase.tsx`: nothing to change beyond TITLES. Verify it in the browser.

### Tests (AGENTS bug class 1: ordering, not just structure)

- `StreaksTest`: a tie and an unpaired week each break a run; equal runs keep the latest; an active run is flagged
  only when the regular season is open.
- `ScoreSpreadTest`: **ordering**. A steady high scorer ranks steadier than an erratic low scorer under CV, and the
  same fixture under raw SD gives the opposite order. This proves the CV choice is in effect. Floor and mean ≤ 0.
- `DeadSlotsTest`: each row of research R4's table, including "played and scored 0 → not counted"; the
  counted + played + unjudged invariant.
- `TradeBalanceTest`: **sign**. The team that gave away the bigger scorer is negative; Σ contributions == value;
  non-counted states contribute 0 and are listed; 3-sided trades are excluded.
- `SeasonSuperlativesService` IT: 20 kinds in order, and the existing 14 unchanged against a fixture snapshot
  (SC-005).
- Vitest: the new cards render, the null-id contribution renders without a link, and AwardWinners handles the
  new kinds.

## Project Structure

### Documentation (this feature)

```text
specs/080-more-season-awards/
├── spec.md
├── plan.md            # this file
├── research.md        # R1–R7 + T001 brief
├── data-model.md
├── quickstart.md
├── contracts/superlatives-api-080.md
├── plan-review.md     # next stage
└── tasks.md           # /speckit-tasks
```

### Source Code

```text
backend/src/main/java/com/ballknowers/draftsim/
├── engine/Streaks.java, ScoreSpread.java, DeadSlots.java, TradeBalance.java   (new)
├── engine/SeasonSuperlativesService.java                                       (kinds, wiring, standings)
├── engine/SportRules*.java                                                     (idleSlotReason)
└── api/SuperlativesController.java                                             (detail serialisation)
web/src/
├── api.ts, awardTitles.ts
├── pages/Superlatives.tsx
└── components/SuperlativeStandings.tsx, AwardWinners.tsx
```

**Structure Decision**: the existing web application layout. Each new rule is a pure helper next to `AbsenceCost`
and `TrendingPickups`.

## Complexity Tracking

| Item | Why | Simpler option rejected because |
|---|---|---|
| Hoisting player-game/absence loads out of `absenceSuperlative` | Empty Seat needs the same rows | Loading them twice doubles the heaviest query on the page |
| Nullable `PlayerContribution.playerId` | "Empty slot" isn't a player | A fake id would reach `PlayerLink` and 404 |

## Amended after review (2026-12-14, [plan-review.md](plan-review.md))

The review found 3 Blockers, 12 Should fix and 6 Nits. Every one is taken. Where a finding changes text elsewhere,
that doc carries a pointer back here. The rules below **replace** the matching parts of Design and research.md.

| ID | Resolution |
|---|---|
| F1 | Empty Seat parses `WeekBreakdown.startersJson` itself into `DeadSlots.Lineup(week, rosterId, List<String> slots)`, keeping `"0"`, blanks and order. `startersJson == null` means the week's slots are **unjudged**, not empty. `ParsedWeek`/`startersOf` are not used. |
| F2 | `rankContributions` uses `Comparator.nullsLast(naturalOrder())` on `playerId`. A test covers two null-id rows of equal value, and asserts existing kinds' order is unchanged. |
| F3 | **Decided 2026-12-14 (Allan: "go ahead" on the recommended option):** a two-roster trade the engine calls `NOT_COMPARABLE` **counts** when at least one side received a player-like asset. Own started − other started, with FAAB and undrafted picks = 0. Help text: "FAAB and draft picks that haven't become a player count as zero points." A trade with no player-like asset on either side (FAAB-only transfers) contributes nothing. Its per-trade margin has no trades-page counterpart, and SC-003 excludes it. |
| F4 | Not-counted trades are not contribution rows. They go on the team's standings note ("3 trades · 1 not counted") and in `TradeBalanceDetail.notCounted: [{txId, week, why}]`. The zero-filter in `rankContributions` is untouched. |
| F5 | A new non-wire `TradeVerdictService.evaluate(...)` returns the raw `OwnershipTimeline.Evaluated` list. `forLeague` is refactored to call it, so there is one loading path. Contributions come from unrounded asset points, each rounded to 2 dp once. SC-003 is then exact: `round1(own raw − other raw)` == the trades page margin. |
| F6 | `TradeBalance` decides the reason: a trade accepted after `regularSeasonEnd`, or whose first window week is past it, is "after the regular season", not "not counted yet". There is no new parameter on `TradeVerdictService`. |
| F7 | `assetsLoaded == false` → not counted, "trade details not loaded". If any trade is like that, the card's coverage counts them. |
| F8 | Each slot is judged from the ingest's own conclusions, in order: `"0"`/blank → EMPTY; any `player_game` row → played; `ENTRY_WITHOUT_PLAY`/`TEAM_PLAYED_NO_ENTRY` → DID_NOT_PLAY; `UNCLASSIFIED` → unjudged; walked **and** the week is in `sport_week_stats` → NO_GAME (the ingest wrote nothing because his team didn't play); otherwise unjudged ("week not loaded"/"not walked"). There is no `sport_schedule`, no `player.team`, and no `SportRules.idleSlotReason()`. The reasons are `EMPTY`, `DID_NOT_PLAY`, `NO_GAME`. The copy says "bye" for NFL through the existing sport label, only if T001 finds NBA never reaches NO_GAME. |
| F9 | `active = lastWeek == throughWeek && (regularSeasonEnd != null ? throughWeek < regularSeasonEnd : !league.complete())`, plus F11(b). Test: an early run in an open season is not active. |
| F10 | W/L/T comes from `Double.compare` through one package-visible helper shared with `ExpectedWinsService.headToHead`. |
| F11 | "Still going" only when `throughWeek` is final (`ScoredWeeks.of(league).finalWeeks()` contains it). Otherwise "through week N (in progress)". The Fleeced help text says "completed weeks only". T001 records finality for both 2026 seasons. |
| F12 | Empty Seat is unavailable when no scored week has a starter list ("Lineups aren't stored for this league"). Fleeced is unavailable when no breakdown has per-player points. External (`espn:`) names come from the trades page's lookup, extracted into one package helper used by both. |
| F13 | Added to scope: `LeagueHome.tsx` `unitLabel`; `Superlatives.test.tsx` `KINDS`; a signed FLEECED figure and contribution figure; `READING_KINDS` membership decided per kind; `TITLES` typed `Record<SuperlativeKind, …>`; `SuperlativesController.detailRow` becomes an exhaustive pattern `switch`; the null-id test covers both `PlayerLink` sites; the four helpers added to `NoSportNameInSuperlativesTest`; the app is started during verification (lesson 76). |
| F14 | Embiid keeps its own `allPlayerIds` for `neverWalked` and its unavailable gate. The hoisted load fetches `allPlayerIds ∪ starterIds`. A test pins Embiid's `Superlative` equal before and after. Empty Seat is unavailable exactly when Embiid's "never walked == all" holds. |
| F15 | T001 reports the CV of raw scores and the CV of week-normalised scores (÷ league mean that week), with the holders of each. If the holders differ, it goes back to Allan (FR-013). Raw CV stays the plan until then. |
| F16 | One sentence everywhere: "weekly scores typically swing ±18% around a 118-pt average (one standard deviation)". The standings note uses % (the ranked unit). Raw SD stays in the detail row. |
| F17 | The Players view is hidden for FLEECED (team drilldown only). It stays for EMPTY_SEAT. |
| F18 | Research R1's "trophy counts" is wrong (no count exists; corrected there). TrophyCase additionally hides **unavailable** EMPTY_SEAT/FLEECED, the same rule it applies to TRENDING_TONY. Card hue shifts for every existing card go in quickstart step 7. The plan's "reuse a by-week schedule read" is void (F8). |
| F19 | A run ends on any scored week in which *that roster* has no paired game. |
| F20 | Quickstart step 4 uses `/api/leagues/{payload.leagueSleeperId}/transactions`. |
| F21 | T001 notes it. If a counted NBA 2026 trade window includes weeks 1–2, the Fleeced coverage line says those weeks' player points are feed values. |

T001's measurement list is now research.md's list plus plan-review.md "What T001 must measure", items 1–9.

### Amended after T001 (2026-12-14, [t001-measurements.md](t001-measurements.md))

> - **Spread (F15 resolved by Allan):** the measure is the CV of **week-normalised** scores (score ÷ that week's
>   league mean), not of raw scores. It replaces research R3's raw CV. `SpreadDetail` carries `mean`, `sd` (raw
>   points), `cvPct` (normalised, ranked) and `rawCvPct`.
> - **Empty Seat floor (Allan):** `DeadSlots.MIN_TO_NAME = 2`, hand-set. Below it, the card names nobody: "no team
>   has 2 dead slots yet (a hand-set floor)".
> - **One idle reason:** `NO_GAME`, worded "had no game that week" in both sports. Measured once in NBA (a player
>   not yet on a team), so no sport branch is needed.
