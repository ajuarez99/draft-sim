# Adversarial plan review: 080 Four more season awards

**Date**: 2026-12-14 · **Reviewer**: adversarial plan-review pass (read cold, no 080 code exists)

**Inputs read**: `AGENTS.md`; `claude/lessons.md` (#42–#48, #52–#55, #64–#65, #75–#77); `specs/080-more-season-awards/`
`spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/superlatives-api-080.md`, `quickstart.md`;
`specs/033-trade-verdicts/spec.md` (FR-008, FR-016–FR-019, :262–272); `specs/017-nba-schedule-grid/research.md` R1;
`specs/009-auto-data-refresh/research.md` (DNP entry counts); `specs/076-usage-analytics/plan-review.md` (format).
Code at `origin/main` 9034bd7 in this worktree:
`engine/SeasonSuperlativesService.java` (Kind, records, `scoredWindow`, `forLeague` :300–445, `absenceSuperlative`
:1159–1270, `boundedPlayerGames` :1398–1414, standings builders :1840–1900, `rankContributions` :1904–1930,
`ParsedWeek`/`parseWeeks` :2050–2073, `teamMaps`), `engine/TradeVerdictService.java` (whole file),
`engine/OwnershipTimeline.java` :1–470, `engine/TransactionAnalysisService.java` :241–352, `engine/ScoredWeeks.java`,
`engine/ExpectedWinsService.java` :120–215, `engine/WeeklyReportService.java` `startersOf` :809–821,
`engine/LineupCheck.java`, `engine/LockInService.java` :720–745, `engine/NbaGameLines.java`,
`refresh/WeekFinality.java`, `ingest/LeagueHistoryIngestService.java` :270–356,
`ingest/PlayerGameIngestService.java` :140–390, `ingest/SportSchedule.java`, `ingest/espn/EspnLeagueIngestService.java`
:505–535, `sport/SportRules.java`, `FootballRules.playedIn`, `BasketballRules.playedIn`,
`store/LeagueMatchupRepository.java` :115–185, `store/RosterWeekPointsRepository.java`,
`store/PlayerGameRepository.java`, `store/SportScheduleRepository.java`, `store/SportWeekStatsRepository.java`,
`api/SuperlativesController.java` :290–508, `test/.../NoSportNameInSuperlativesTest.java`.
Web: `api.ts` (Superlative types), `awardTitles.ts`, `pages/Superlatives.tsx`, `pages/Superlatives.test.tsx`,
`pages/LeagueHome.tsx`, `components/SuperlativeStandings.tsx`, `components/AwardWinners.tsx`,
`components/TrophyCase.tsx`; `git grep` of branch `038-season-wrapped` for superlative consumers.

**Checks I ran** (read-only; scratchpad only; nothing written to any database or tracked file):
- Sleeper `GET /v1/league/{id}` for "(Foot) Ball Knowers" NFL 2025 and "Ball Knowers" NBA 2025: roster positions,
  `start_week`, `playoff_week_start`, reserve/taxi slots.
- Sleeper `/matchups/{w}` for NBA 2025 weeks 1–18 and NFL 2025 weeks 1–14: `"0"` entries in `starters`, starter
  list lengths, null `matchup_id`s, consecutive repeated pairings.
- Sleeper `/transactions/{leg}` for both leagues, every leg: completed trades by receiving side and asset type.
- Sleeper `/schedule/nba/regular/2025`: games per team per schedule week.
- Sleeper `/stats/nfl/2025/5` (DEF and bye entries) and `/stats/nba/2025/{10,17}` (non-empty-stats rows with no
  minutes, and All-Star rows).
- **No SQL.** The local 5433 cluster is broken (research.md header), so nothing about stored rows was measured. Every
  claim about stored rows below is either read from the ingest code or turned into a T001 item.

**VERIFIED** = I ran or read something that shows it. **REASONED** = argument only.
Severity: **Blocker** = will crash, or cannot ship as planned; **Should fix** = a wrong number or a broken promise in
normal use, or an unresolved contradiction; **Nit** = doc drift, hygiene, a missing measurement.

## Summary

| ID | Sev | Area | One line |
|---|---|---|---|
| F1 | Blocker | Empty Seat | `parseWeeks` drops `"0"` starters and slot order, and `ParsedWeek` is private, so EMPTY can never be counted and the slot invariant can't hold |
| F2 | Blocker | Contributions | `rankContributions` throws an NPE on two null-`playerId` rows with equal value. NBA 2025 has three teams with 2 empty slots each, so the whole awards page returns 500 |
| F3 | Blocker (Allan) | Fleeced | The plan drops `NOT_COMPARABLE` trades, but spec US4 #5 counts them. NBA 2025 has 2 player-for-FAAB sales that the plan would silently not count |
| F4 | Should fix | Fleeced | The contract's value-0 "not counted" rows are removed by `rankContributions`, so US4 #4 can never render |
| F5 | Should fix | Fleeced | Per-asset points from `TradeVerdictService` are already `round1`, not unrounded; the ±0.1 SC-003 tolerance fails on multi-asset NFL trades |
| F6 | Should fix | Fleeced | `seasonComplete = league.complete()`: after the regular season ends but during the playoffs, trades read "not counted yet" when they will never count |
| F7 | Should fix | Fleeced | `assetsLoaded` / `tradeAssetsLoaded` is ignored, so trades with no stored picks/FAAB are graded on half their assets |
| F8 | Should fix | Empty Seat | BYE is a second implementation of the ingest's bye rule, built on the known-wrong `player.team`; the R4 table isn't exhaustive; NBA `NO_GAMES` can't occur |
| F9 | Should fix | Streaks | The "still going" formula has a precedence bug: a run that ended weeks ago reads active all season |
| F10 | Should fix | Streaks | The tie rule `\|a−b\| < 0.005` is a second implementation of `ExpectedWinsService`'s `Double.compare` |
| F11 | Should fix | Window | Stored weeks include non-final weeks; streaks and spread use them, but Fleeced uses final weeks only. The plan says nothing about this |
| F12 | Should fix | ESPN | ESPN leagues store `players_points = {}` and `starters = null`, so Empty Seat and Fleeced would show "nobody" instead of unavailable |
| F13 | Should fix | Wiring | Consumers and guards the plan misses: `LeagueHome.tsx`, the test `KINDS` list, `NoSportNameInSuperlativesTest`, the controller's silent `{}` fallthrough, untyped `TITLES` |
| F14 | Should fix | SC-005 | Hoisting the loads is safe only if Embiid's `neverWalked` and unavailable gate keep the old player set; Empty Seat's unavailable condition is misworded |
| F15 | Should fix (Allan, optional) | Spread | CV of raw weekly scores includes league-wide week effects (NFL byes, short NBA weeks); T001 must measure it before CV is settled |
| F16 | Nit | Copy | Four different spread sentences across the docs; "usually within ±1 SD" overstates; the standings note shows raw points beside a % rank |
| F17 | Nit | UI | The auto Players view for Fleeced ranks the league's best acquisitions first (the opposite of the award) and lists traded players twice |
| F18 | Nit | Doc drift | No "trophy counts" exist; no by-week schedule read exists; every existing card's hue shifts; unavailable new kinds show in the Hall of Fame |
| F19 | Nit | Streaks | `unpairedWeeks` is league-wide, so a roster's own bye week (ESPN odd leagues) bridges a run |
| F20 | Nit | Quickstart | The SC-003 comparison must hit `/transactions` with the payload's resolved `leagueSleeperId` |
| F21 | Nit | Honesty | NBA 2026 weeks 1–2 per-player points are feed values (score drift); Fleeced inherits them, and the card doesn't say so |

Count: **3 Blocker** (F3 needs Allan), **12 Should fix** (F15 optionally Allan's), **6 Nit**.

### Checked and OK (no finding)

- **`rankByWeek` is read only by `postMoveRank`** (VERIFIED). Its only read is `TradeVerdictService.player()` :202–210
  (`rankByWeek.getOrDefault(wk, Map.of()).get(...)`), which is safe on an empty immutable map. `Map.of()` is fine.
  The R5 "provisional" can be closed.
- **Fleeced sign and the two-sided identity** (VERIFIED by reading `OwnershipTimeline.evaluate` :135–160 and `side()`):
  `bySide` is keyed by the *receiving* roster, so a side's `startedTotal` is what that roster received and started.
  For a two-sided trade, "own startedTotal − other startedTotal" = Σ received started − Σ sent (started for the new
  team). That is the spec's arithmetic, and the team that gave away the bigger scorer goes negative. `ALREADY_HELD`
  and `UNDONE` assets carry 0 started points on both sides of the identity. Duplicate weeks go to `bench`, never
  `started`. A pick contributes through `PickAsset.player()` in both `side()` and `rawStarted()`. The per-player
  decomposition sums to the side difference exactly, before rounding (but see F5).
- **Regular-season-filtered breakdowns don't break `OwnershipTimeline`** (VERIFIED). The filter is a prefix
  (`week < playoff_week_start`), so windows (`window()` walks `holding(last+1)`) can only be truncated at the
  end. `countedWeeks` iterates window weeks only, so the extra playoff weeks in `finalWeeks` are inert.
  `ScoredWeeks.of` is read independently of the breakdowns passed in. The one behaviour change is F6.
- **Overrides on W/L**: `pairedWithScores` resolves both sides through `WeekScoreResolver` (LeagueMatchupRepository
  :175–185), and `resolvedBreakdowns` (:343) does the same for team totals (VERIFIED).
- **Sleeper stores an empty slot as `"0"` in `starters`** (VERIFIED live). NBA 2025: 7 empty slots in weeks 1–18
  (roster 11 ×2, roster 1 ×2, roster 4 ×2, roster 2 ×1). NFL 2025: 1 (week 13, roster 10). Starter lists have
  a fixed length (9 NBA, 10 NFL), and IR is `reserve_slots`, never in `starters`.
- **"A `player_game` row ⇔ played"** holds on the rows checked (VERIFIED for NBA 2025 weeks 10 and 17, NFL week 5).
  NBA week 10 has 1,861 entries: 648 with empty stats (they become absences) and **0** non-team entries with
  non-empty stats and no minutes. Those are the rows the `sp <= 0` filters in `NbaGameLines`/`LockInService`
  defend against. NBA week 17 has **0** played entries outside the schedule's games, so no All-Star rows. NFL DEF
  entries carry `gp` (`DET` week 5 `gp: 1`), so DEF starters can be judged. A team on bye (PIT, week 5) has no
  entry at all.
- **NBA fantasy weeks = schedule weeks**: `start_week: 1`, regular season weeks 1–18 (`playoff_week_start: 19`).
  NFL: 1–14 (`playoff_week_start: 15`) (VERIFIED, 2025 leagues).
- **Multi-week matchups**: NBA 2025 weeks 1–18 and NFL 2025 weeks 1–14 have no null `matchup_id` and no
  consecutive repeated pairing set (VERIFIED). No regular-season matchup spans two legs in 2025. 2026 is T001's.
- **Three-team trades**: 0 of 18 NBA 2025 and 0 of 5 NFL 2025 completed trades have 3+ receiving sides (VERIFIED,
  Sleeper). A5 is harmless on current data.
- **No migration; no new route** (no access-control surface). `byReason` is planned as a mutable map, and the
  controller already builds `LinkedHashMap`s.
- **No test calls `new SeasonSuperlativesService(...)`** (VERIFIED by grep), so adding constructor dependencies only
  touches Spring wiring. Still start the app (lesson 76).
- **No backend or other-branch consumer iterates superlatives kinds.** Only `SuperlativesController` reads the
  result. `ManagerCareerService` and `WeeklyPotController` mention it only in comments. `038-season-wrapped` has
  no Wrapped reader of superlatives (VERIFIED, `git grep`).

## Findings

### F1 (Blocker, VERIFIED): the planned input for Empty Seat has already thrown away empty slots

- `parseWeeks` (SeasonSuperlativesService.java:2060–2073) builds `ParsedWeek.starters` with
  `WeeklyReportService.startersOf` (:809–821). That function skips every `"0"` entry
  (`!"0".equals(String.valueOf(o))`) and collects into a `LinkedHashSet`, so slot positions are gone.
- `ParsedWeek` is `private record` (:2050), so a separate `engine/DeadSlots.java` can't take `List<ParsedWeek>` as
  data-model.md's `judge(...)` signature says.
- As planned, EMPTY would always be 0, `Slot.slotIndex` couldn't be filled, and the invariant
  `counted + played + unjudged == starters.size()` would be computed over a list with the empties removed.
  US3 #1 would never fire, though Sleeper stores 7 NBA and 1 NFL empty slot in 2025 alone (checked above).
- **Amend:** Empty Seat parses `WeekBreakdown.startersJson` itself, as a `List<String>` that keeps `"0"`, blanks and
  order, into a new package-visible record (e.g. `DeadSlots.Lineup(week, rosterId, List<String> slots)`).
  `startersJson == null` (Sleeper sent no list; ESPN, F12) means the week's slots are **unjudged**, not empty. Add a
  unit test with a `"0"` in the middle of the list. Correct research R4's "`parseWeeks` already gives
  `ParsedWeek.starters()`".

### F2 (Blocker, VERIFIED): a null `playerId` crashes `rankContributions`

- `rankContributions` (:1910–1913) sorts with `.thenComparing(RawContribution::playerId)`. That is
  `Comparator.comparing(keyExtractor)`, which calls `a.playerId().compareTo(b.playerId())`. It throws an NPE when
  two rows tie on rounded value and on case-insensitive `playerName`, and either id is null.
- The plan gives every team's empty slots one row: `playerId = null`, `playerName = "Empty slot"`. Any two teams
  with the same empty-slot count tie on both keys. NBA 2025 has **three** teams with exactly 2 empty slots.
- The exception propagates out of `forLeague`, so the whole awards endpoint fails, not just one card. The Hall of
  Fame's per-season awards fail too (TrophyCase calls the same endpoint).
- The plan calls the null id "the one existing component change with a blast radius" and puts it only in the
  frontend. The backend sort is the other one.
- **Amend:** use a null-safe comparator, e.g.
  `.thenComparing(RawContribution::playerId, Comparator.nullsLast(Comparator.naturalOrder()))`. Add a
  `PlayerContributionsTest` case with two null-id rows of equal value from different rosters. This changes the
  shared comparator, so assert the existing kinds' order is unchanged (no existing row has a null id, so it is).

### F3 (Blocker, needs Allan, VERIFIED): `NOT_COMPARABLE` trades: the spec counts them, the plan drops them

- Spec US4 #5: "Given a trade with draft picks or FAAB on one side … only realized started points count. A pick
  counts only through the player it became, if any." Read literally, a player-for-FAAB trade counts: the FAAB side
  gets 0 and the player side gets his started points.
- The verdict engine calls any trade where a side has no player-like asset `NOT_COMPARABLE` (OwnershipTimeline
  `verdict()`, `hasPlayerLikeAsset`; 033 FR-018). Research R5 says `NOT_COMPARABLE` "contributes nothing".
- Real data (Sleeper, NBA 2025): of 18 completed trades, **4** have a side with no player. Legs 2 and 9: roster 1
  sent players to roster 8 and received only FAAB. Legs 13 and 14: FAAB-only transfers with one receiving side.
  Under the plan, roster 1's two player sales never touch its balance. Those are exactly the trades a "Fleeced"
  award is about.
- This changes what the award measures, so it is Allan's call. The options:
  - **(a)** Count `NOT_COMPARABLE` two-roster trades: own started − other started, FAAB and undrafted picks = 0. This
    is the spec's literal rule. Per-trade margins then have no counterpart on the trades page, which crowns no
    winner, and SC-003 / FR-009 must say so.
  - **(b)** Exclude them, and say so in the help text: "Trades for only FAAB or future picks aren't counted".
    List them as not counted (see F4 for where).
  - Either way, amend US4 #5 to say which, and have T001 count `NOT_COMPARABLE` trades per league-season.

### F4 (Should fix, VERIFIED): "not counted" trades can't appear as value-0 contributions

- The contract: "Trades not counted appear as rows with `value: 0` … attached to the first player of the trade, so
  the drilldown shows them (spec US4 #4)."
- `rankContributions` keeps only rows whose rounded value is non-zero: `if (round2(r.value()) != 0) rows.add(r)`
  (:1907). Those rows are removed before they reach the wire.
- Attaching a not-counted note to "the first player of the trade" also collides with that player's real row when
  he appears in a counted trade too.
- **Amend:** carry not-counted trades on the team's **standings note** (e.g. "3 trades · 1 not counted yet (wk 14)")
  and in `TradeBalanceDetail` (`tradesNotCounted`, plus a list of `{txId, week, why}`). Don't fake rows. Do not make
  the zero-filter conditional: that touches every existing kind (SC-005).

### F5 (Should fix, VERIFIED): Fleeced reads rounded per-asset points, not the unrounded ones research cites

- Research R5 says each asset's `startedPoints` is "unrounded, OwnershipTimeline.java:95". That is true of
  `OwnershipTimeline.PlayerAsset`. The plan calls `TradeVerdictService.forLeague`, whose `PlayerResult.startedPoints`
  is `OwnershipTimeline.round1(p.startedPoints())` (TradeVerdictService.java:212).
- `SideResult.startedTotal` is `round1` of the raw sum, and `VerdictResult.margin` is `round1` of the raw difference.
- A team value built from per-player `round1` values can differ from the trades page by up to 0.05 per asset plus
  0.05. NFL player points have two decimals (e.g. 26.02), so a 3-for-2 trade can miss by 0.3, outside the
  amended SC-003 tolerance of ±0.1.
- **Amend:** add a non-wire method on `TradeVerdictService` that returns the raw `OwnershipTimeline.Evaluated` list,
  with the same loading code, so no second implementation. Build contributions from raw values, rounded to 2 dp
  once per contribution. SC-003 then compares `round1(own raw − other raw)` with the trades page margin and can be
  exact (±0) for seasons with no scored playoff weeks. Keep the 2-dp-first rule for SC-002 only.

### F6 (Should fix, VERIFIED): playoff-time trades read "not counted yet" when they never will count

- `TradeVerdictService` sets `seasonFinal = league.complete()` (:131), and `OwnershipTimeline.cause()` returns
  `NO_WEEK_YET` whenever `!seasonComplete` (:330).
- With breakdowns cut at the regular season, a trade whose window starts in a playoff week finds no week to count.
  While the league is in its playoffs (NFL 2026 is, as of this date, if its `playoff_week_start` is 15), that trade
  reads "not counted yet" (US4 #4) though it can never count in this window. After completion it flips to
  `NEVER_PLAYED_FOR_THEM` → `NONE_COUNTED`.
- **Amend:** decide the reason in `TradeBalance`, not by adding a defaulted `seasonComplete` parameter to
  `TradeVerdictService` (memory: optional params that encode rules). If `regularSeasonEnd != null` and the trade's
  first counted-or-window week, or its acceptance week, is past `regularSeasonEnd`, the reason is "after the
  regular season". Test it with a fixture league in its playoffs.

### F7 (Should fix, VERIFIED): `assetsLoaded` is ignored

- `TradeResult.assetsLoaded` is false when a trade's `draft_picks` JSON was never stored (TradeVerdictService:113),
  and `Result.tradeAssetsLoaded` is false if any trade is like that.
- Such a trade has no picks or FAAB, so a pick-for-player trade looks one-sided (`NOT_COMPARABLE`), and a
  player+pick-for-player trade is graded without the pick's player. The plan never reads either flag.
- **Amend:** a trade with `assetsLoaded == false` is not counted ("trade details not loaded"). If
  `!tradeAssetsLoaded` for the season, the card's coverage says how many trades are affected. T001 records the count.

### F8 (Should fix, VERIFIED code + Sleeper; REASONED on stored rows): BYE re-implements the ingest's bye rule with the wrong team

- **What the ingest already decides.** `PlayerGameIngestService.doRefresh` step 3 (:300–347) judges every loaded week
  for every rostered player with no entry. It writes `UNCLASSIFIED` (team unknown), `TEAM_PLAYED_NO_ENTRY` (team
  played), or **nothing** when "his team had no game that week — a bye" (:346). The team comes from
  `nearestTeam(teamWeeks, week)`, the player's per-week team from his own entries.
- **What R4 does instead.** It rebuilds the bye rule from `sport_schedule` plus `player.team`, which research itself
  calls wrong for a player traded in real life.
- **The R4 table isn't exhaustive.** "Walked, no game/absence row that week, his team *had* a game" is in no row.
  Neither is "week not loaded".
- **NBA `NO_GAMES` can't happen.** In Sleeper's 2025 NBA schedule (VERIFIED), every one of the 30 NBA teams has
  1–5 games in every week 1–25. The only codes with zero games are the All-Star `STP`/`STR`. So for NBA the R4
  "his team has no game" branch never fires, and `idleSlotReason()` encodes a case basketball doesn't have.
- **Amend.** Judge each starter slot from the ingest's own conclusions, with no `sport_schedule` and no
  `player.team`:
  1. `"0"`/blank → `EMPTY`.
  2. Any `player_game` row in the week → played, not counted. Precedence over absences matters for NBA: one game
     played, one missed.
  3. Else `ENTRY_WITHOUT_PLAY` or `TEAM_PLAYED_NO_ENTRY` → `DID_NOT_PLAY`.
  4. Else `UNCLASSIFIED` → unjudged.
  5. Else, walked **and** the week is in `sport_week_stats` for the sport-season (`SportWeekStatsRepository.forSeason`)
     → `BYE` (the ingest's own bye verdict).
  6. Else → unjudged ("week not loaded" / "not walked").

  Keep `idleSlotReason()` only if T001 finds an NBA row reaching step 5. Otherwise NBA's word is moot and the enum
  can be a single `IDLE`. T001 cross-checks step 5 against the stored schedule and lists disagreements. Also add the
  four new helpers to `NoSportNameInSuperlativesTest`.

### F9 (Should fix, VERIFIED by Java precedence): the "still going" formula marks old runs active

- Research R2: `lastWeek == throughWeek && regularSeasonEnd != null ? throughWeek < regularSeasonEnd : !league.complete()`.
- `?:` binds loosest, so this parses as `(lastWeek == throughWeek && regularSeasonEnd != null) ? … : !league.complete()`.
  Any run that ended before `throughWeek` takes the else branch and reads **active for the whole season** until the
  league completes.
- **Amend:**
  `active = lastWeek == throughWeek && (regularSeasonEnd != null ? throughWeek < regularSeasonEnd : !league.complete())`.
  Add a `StreaksTest` case with an early run in an open season. Data-model's `longest(..., boolean seasonOpen)` should
  receive exactly this, computed once in `forLeague`.

### F10 (Should fix, VERIFIED): the tie rule is a second implementation

- `ExpectedWinsService.actualWins` and `headToHead` (:191–214) decide W/L/T with `Double.compare(aPoints, bPoints)`.
  The Luck card, the weekly report's W-L and the head-to-head record all use it ("so the two always agree").
- R2 introduces `|a−b| < 0.005`. They agree on 2-dp scores today, and diverge the day a resolved score carries a
  third decimal.
- **Amend:** classify W/L/T with the same `Double.compare` on the same `PairedGame` points, ideally through one
  package-visible helper that `headToHead` also uses. Say in the help text that a tie ends both runs (already
  planned).

### F11 (Should fix, VERIFIED code; REASONED effect): a stored week isn't a final week

- `scoredWindow` uses `weekPoints.storedWeeks` (all stored rows), and `ScoredWeeks`' own javadoc says "Stored is not
  final: NBA scores during the week, so the current week is stored partial and keeps changing".
  `WeekFinality.isFinal` exists because of that.
- Heater/Ice Cold and the spreads will count the latest stored week even if it is non-final. A W on a partial week
  can make "still going" true and later flip. A partial low score inflates a CV.
- Fleeced, through `OwnershipTimeline`, counts **final** weeks only. FR-002's "same weeks every card uses" is
  therefore false for Fleeced in-season, and the plan doesn't say so.
- Existing cards share the stored-week window, so this isn't new to 080. It is newly visible: a streak's "still
  going" and a CV are the two figures most changed by one partial week.
- **Amend:** (a) T001 records, for NBA 2026 and NFL 2026, whether the latest stored regular-season week is final
  at measurement time. (b) Streaks say "still going" only when `throughWeek` is final; otherwise "through week N
  (in progress)". (c) The Fleeced help text says it counts completed weeks only. (d) Record the window difference
  in plan amendment A3.

### F12 (Should fix, VERIFIED): ESPN leagues would show "nobody" instead of "unavailable"

- `EspnLeagueIngestService` :518–525 writes `players_points = "{}"` and no `starters` for every ESPN week ("needs
  per-player data the R9 shape does not carry").
- As planned, Empty Seat sees no starters at all and Fleeced sees every trade with no counted week. Both would
  render as empty ("no team has started an empty or idle slot" / "no counted trades"), a zero presented as a
  measurement (FR-012, the spec 010 rule).
- The plan also passes `Map.of()` for `externalNames`, so any `espn:` player in the drilldown reads "Unknown player".
  `TransactionAnalysisService` (:275–284, :344–346) looks those names up.
- **Amend:** Empty Seat is unavailable when no scored week has a stored starter list ("Lineups aren't stored for
  this league"). Fleeced is unavailable when no breakdown has per-player points. Pass real external names, or
  reuse the trades page's lookup. Streaks and spreads are fine on ESPN data (team totals and pairings are stored),
  but see F19.

### F13 (Should fix, VERIFIED): consumers and guards the plan's file list misses

- **`web/src/pages/LeagueHome.tsx`**: `unitLabel` (:128–143) and the top-award line (:781) are a per-unit switch with
  a `''` default. `STREAK`/`SPREAD_PCT`/`SLOTS` would print a bare number. Add the three units or route through
  `standingFigure`.
- **`pages/Superlatives.test.tsx`**: `KINDS` (:35–39) is the 14-kind list behind `toHaveLength(KINDS.length)` (:120,
  :1616–1617). Extend it, and assert the six new kinds' order.
- **`Superlatives.tsx`**:
  - `standingFigure`/`formatValue` (:385–410) print POINTS as `value.toFixed(2)` with an ASCII hyphen and no sign.
    FLEECED needs its own signed branch ("−84.20 points on trades"), and so does the Players-view
    `contributionFigure` (+/−).
  - Decide whether the new kinds join `READING_KINDS`/`SINGLE_EVENT_KINDS` (:313–318), or their holder lines repeat
    the value.
- **`awardTitles.ts`** is `Record<string, …>`, so a missing title compiles and renders `undefined`/the raw kind.
  Type it `Record<SuperlativeKind, …>` in this change so `tsc -b` enforces it.
- **`SuperlativesController.detailRow`** (:415–505) is an `if/else instanceof` chain with no final `else`. A
  forgotten branch serialises `{}` with no `type` and the web silently drops it. `DetailRow` is sealed, so make it a
  pattern `switch` (exhaustive at compile time), or add `else throw`.
- **Both `PlayerLink` sites in `SuperlativeStandings.tsx`** take the null id: `contributionRow` (:115) and the team
  drilldown (:199). Plan §Web 4 names the component, so make the test cover both views.
- **`NoSportNameInSuperlativesTest`**: add `Streaks`, `ScoreSpread`, `DeadSlots` and `TradeBalance`.
- **Lesson 76**: the service gains constructor dependencies (`TradeVerdictService`, `SportWeekStatsRepository` per
  F8), so the verification must start the app, not just run the suite.

### F14 (Should fix, REASONED): hoisting the loads stays byte-identical only under two conditions

- Hoisting `games.forPlayers` and `absences.forPlayers` out of `absenceSuperlative` (:1206–1207) is safe for
  `boundedPlayerGames`, `AbsenceCost.compute` and `unclassifiedWeeksByPlayer` even if the loaded id set grows. All
  three are keyed lookups driven by `memberships`.
- It is **not** safe for `neverWalked(allPlayerIds, …)` (:1208) or the unavailable gate (:1212). Both are computed
  over Embiid's own `allPlayerIds`, the `players_points` keys.
- If Empty Seat loads the union of `players_points` keys and starter ids, and that union also feeds
  `neverWalked`, Embiid's "N rostered players have no game-by-game records yet" can change. Starters are normally
  a subset of `players_points` keys, but not provably.
- **Amend:**
  1. Compute `allPlayerIds` exactly as today. Load rows for `allPlayerIds ∪ starterIds`. Pass Embiid the same
     `allPlayerIds` for `neverWalked`.
  2. Pin it with a test: same inputs, Embiid's `Superlative` equal before and after.
  3. Rephrase Empty Seat's unavailable condition. The contract's "no starter can be judged" is wrong, because empty
     slots are always judgeable. The condition is "this league's player-game records aren't loaded" (Embiid's
     `neverWalked == all`). Otherwise a season with no game records would show a card counting only empty
     slots, a partial number shown as whole (FR-012).

### F15 (Should fix, optionally Allan's, VERIFIED schedule; REASONED effect): a CV of raw scores includes the week, not just the team

- NBA weeks are not alike. In Sleeper's 2025 schedule, week 8 has 1–3 games per team, week 17 1–3 and week 18 1–3
  (4 days), against 2–5 in a normal week. NFL weeks lose players to byes. Every team's score drops in those weeks
  together, so a team's CV partly measures the calendar.
- That doesn't break the relative-vs-raw decision Allan made. It may decide who wins, though: a team whose starters
  are hit hardest by short weeks reads "Boom-or-Bust".
- **Amend T001:** per league-season, report each team's CV of raw weekly scores **and** the CV of
  `score ÷ that week's league mean`, with the two holder sets. If the holders differ, bring it to Allan per FR-013
  rather than choosing. Nothing changes in the plan unless they differ.

### F16 (Nit, VERIFIED): one spread, four sentences

- Spec US2: "usually within ±12% of a 118-pt average". FR-006: "±13% week to week". Plan: `"±18.2% week to week"`.
- Data-model standings note: `"±18.2 pts around 118.4"`, which is raw SD in points, printed beside a ranking by %.
- One SD covers about two weeks in three, so "usually within" overstates it.
- **Amend:** one sentence everywhere, e.g. "weekly scores typically swing ±18% around a 118-pt average (one standard
  deviation)". The standings note uses the same unit as the ranked value. Raw SD stays in the detail row (lessons:
  label the axis, spell out the number).

### F17 (Nit, VERIFIED): the Players view is on by default for any kind with contributions

- `hasContributions` (SuperlativeStandings.tsx:65) turns the Teams/Players toggle on. For FLEECED, the Players view
  ranks every traded-player row by value **descending**: the league's best acquisitions first, the opposite of the
  award. The same player appears twice, + for the receiver and − for the giver.
- For EMPTY_SEAT, "Empty slot" rows from different teams interleave with players.
- **Amend:** decide per kind whether the Players view is shown. Suggestion: hide it for FLEECED and keep the team
  drilldown only. State the decision in the plan.

### F18 (Nit, VERIFIED): doc drift

- Research R1's "Hall of Fame trophy counts gain six award kinds" is wrong: `TrophyCase.SeasonAwards` renders
  `AwardWinners` per kind, and no count exists. What does change: TrophyCase hides only an unavailable
  TRENDING_TONY (:147), so unavailable EMPTY_SEAT/FLEECED rows (past seasons, ESPN) will show as reason text in
  every Hall of Fame season.
- Plan §Backend 4: "there is already a repository for V27. Reuse its by-week read". `SportScheduleRepository` has
  only `forSeason`/`fetchedAt`/`replaceSeason`. With F8 it isn't needed at all.
- `hueForIndex(i, data.superlatives.length)` (Superlatives.tsx:132, TrophyCase:148) recolours every existing card
  when the count goes from 14 to 20. That is outside SC-005, but a visible change; say so in quickstart step 7.

### F19 (Nit, VERIFIED code; data 0 on Sleeper 2025): a roster's own bye bridges a run

- `Streaks.longest` gets `unpairedWeeks`, a league-level set of scored weeks with no pairing at all. A week where
  most rosters are paired but one has `matchup_id = null` (an odd-team bye) isn't in it, so that roster's run
  silently spans the week.
- ESPN writes exactly that shape (`m.away() == null` → null pairing, EspnLeagueIngestService:512–513). Both 2025
  Sleeper leagues have 0 null `matchup_id`s.
- **Amend:** a run ends on any scored week in which *that roster* has no paired game.

### F20 (Nit, VERIFIED): quickstart step 4 compares against the wrong league in a walked-back season

- The awards payload is resolved with `LeagueSeasonResolver.Rule.PLAYED_WEEKS` and can fall back to an earlier
  season (`requestedSeason`).
- The trades page resolves `leagues.bySleeperId` directly (TransactionAnalysisService:242).
- **Amend:** call `/api/leagues/{payload.leagueSleeperId}/transactions`, not the URL's id.

### F21 (Nit, REASONED): NBA 2026 weeks 1–2 per-player points are feed values

- Memory (spec 057 override, 2026-11-13): weeks 1–2 team totals are overridden, but "per-player breakdowns for weeks
  1–2 are still feed values", about 8% low.
- Fleeced (and the trades page) count per-player started points, so NBA 2026 balances inherit that drift. Overrides
  can't reach them (FR-002's override clause covers team totals only).
- **Amend:** T001 notes it for NBA 2026. If any counted trade window includes weeks 1–2, the card's coverage line
  says so.

## What T001 must measure instead of SQL now (the 5433 DB is broken)

Add these to research T001 items 2–7:

1. Stored empty slots (`"0"` in `starters`) per league-season. Expected from Sleeper: NBA 2025 = 7, NFL 2025 = 1.
   Count weeks with `starters` null.
2. Empty Seat slot outcomes by F8 step (played / DID_NOT_PLAY / BYE / UNCLASSIFIED / not loaded / not walked). Step-5
   BYEs whose stored-schedule team *did* play. Any NBA row reaching step 5.
3. NBA starters with only `player_game` rows that have no `sp` (expected 0), and rows from non-team games (All-Star).
4. Per league-season: `NOT_COMPARABLE` trades (expected NBA 2025 = 4 from Sleeper), trades with
   `assetsLoaded = false`, and trades whose window starts after `regularSeasonEnd`.
5. Fleeced per-trade margin from raw values (F5) vs the trades page, exact, for seasons with no scored playoff
   weeks.
6. Whether the latest stored regular-season week is final for NBA 2026 and NFL 2026 (F11), with the timestamp of
   the ingest it reflects (lesson 47).
7. The CV of raw scores vs the CV of week-normalised scores, with the holders of each (F15).
8. Repeated consecutive pairings and null `matchup_id`s in the 2026 seasons (0 in both 2025 seasons).
9. Orphan rosters: their dead slots and CV. An orphan winning Empty Seat or Boom-or-Bust is a FR-013 "back to
   Allan" case, not something to tune.

## For the parent session

- **3 Blocker, 12 Should fix, 6 Nit.**
- **Changes what the feature is (needs Allan):** **F3**, whether player-for-FAAB / player-for-future-pick trades count
  toward Fleeced. The spec says yes and the plan says no, and NBA 2025 has two such sales. **F15** is a measurement
  that may come back to him under FR-013, if the raw and week-normalised CV crown different teams.
- Everything else is how it's built. F1 and F2 must be fixed in the plan before tasks: F1 makes EMPTY uncountable,
  and F2 is a 500 on real NBA 2025 data.
