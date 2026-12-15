# Research: Four more season awards (spec 080)

> **Amended after review (2026-12-14):** see plan.md §"Amended after review" (F1–F21). Where the two disagree, plan.md wins: R4's slot table is replaced by F8; R5's "NOT_COMPARABLE contributes nothing" is reversed by F3, its "unrounded" claim is corrected by F5, and its drilldown note by F4/F17; R2's active formula is corrected by F9/F11 and its tie rule by F10. R1's "Hall of Fame trophy counts" was wrong: no count exists (F18). T001 additionally runs plan-review.md items 1–9.

Read against `origin/main` 9034bd7 on 2026-12-14. Every decision below names the code it rests on.
**Nothing here has been measured yet**: the local 5433 cluster's files were removed by a temp cleanup again
(psql: `could not open file "global/1260"`), so measurement is task T001, run before any rule is settled
(spec FR-013). Rules marked *provisional* wait on T001.

## R1. Where the awards live, and what "add a kind" touches

- `SeasonSuperlativesService.Kind` (engine/SeasonSuperlativesService.java:94) is display order, and
  `forLeague` (:301) fills `built` per kind, then emits `Kind.values()` in order (:437). New kinds are appended
  after `TRENDING_TONY`, as spec 051 did.
- `DetailRow` is a sealed interface (:113). Each new detail record must be added to `permits`, to the
  controller's `instanceof` chain (api/SuperlativesController.java:417–500, which writes the wire `type`), and to
  `web/src/api.ts`'s `SuperlativeDetail` union (constitution: same change).
- Web consumers of kinds: `web/src/awardTitles.ts` (TITLES), `pages/Superlatives.tsx` (figure per kind
  :380–400), `components/AwardWinners.tsx` (Home: per-kind detail lines :176–200),
  `components/SuperlativeStandings.tsx` (standings and the team→players drilldown), and
  `components/TrophyCase.tsx` (Hall of Fame: renders every kind's holders, so new kinds appear there
  automatically).
- **Decision:** six kinds, appended in this order: `HEATER`, `ICE_COLD`, `MR_CONSISTENT`, `BOOM_OR_BUST`,
  `EMPTY_SEAT`, `FLEECED`.
- **Consequence to flag:** Hall of Fame trophy counts gain six award kinds for every stored season. That is the
  intended reach, but it changes those counts. SC-005 covers existing *cards*, not trophy totals.

## R2. Streaks (Heater / Ice Cold)

- Source: `games`, the `matchups.pairedWithScores(...)` rows `forLeague` already loads and filters to scored
  regular-season weeks (:352). `pairedWithScores` already applies spec 057 overrides
  (store/LeagueMatchupRepository.java:175–185), so W/L here matches every other card. No new query.
- Rule: per roster, walk the season's paired weeks in order. A win extends the win run and ends the loss
  run, and the reverse for a loss. A tie (`|a−b| < 0.005`, i.e. equal to two decimals) ends both. A scored week
  with no stored pairing (`excludedWeeks`, :356) **ends both runs**: an unknown result never bridges a run, and
  the existing `pairingCoverage` note is attached.
- The longest run per roster; on equal lengths within one roster, the most recent one. Holders are every roster
  tied at the league-wide longest.
- "Still going": `lastWeek == throughWeek && regularSeasonEnd != null ? throughWeek < regularSeasonEnd : !league.complete()`.
  *Provisional:* T001 checks this against a finished season and the live one.
- Not early-eligible (spec Edge Cases): a run is a fact.
- Median wins (spec 054) are a what-if, not matchups. They are not in `league_matchup` and are not read here.
- Alternatives rejected: Sleeper's `roster_season` W/L streak field, because it ignores spec 057 overrides and
  covers playoff weeks.

## R3. Spread (Mr. Consistent / Boom-or-Bust)

- Source: `resolvedBreakdowns` (:343), the override-resolved team week totals already used by HIGHEST/LOWEST_WEEK.
- Measure (clarified 2026-12-14): coefficient of variation = population SD ÷ mean, shown as a percent to one
  decimal. **Population** SD (÷n), not sample (÷n−1): this is a description of the weeks that happened, not an
  estimate of a larger population, and ÷n is the plainer thing to say. Raw SD is computed alongside, carried
  in the detail row, and measured in T001.
- Floor: `ScoreSpread.MIN_WEEKS = 4`, hand-set and arbitrary, labelled in the empty state. It equals
  `SeasonWindow.EARLY_THRESHOLD_WEEKS` (4, SeasonWindow.java:14) on purpose, so these cards are **empty**
  during the early window rather than "early, mostly noise". *Amends the spec's Edge Cases* (see plan.md
  amendment A1).
- A roster with mean ≤ 0 is listed unranked ("average at or below zero"). This can't happen in either real
  sport but costs one line.
- A roster with fewer scored weeks than the floor (a late-joining orphan) is unranked, "only N weeks".

## R4. Empty Seat: what "did not play" can mean for a past week

Data available (migrations V20, V22, V23, V27):

- `roster_week_points.starters` (`startersJson`); `"0"` is an empty slot (engine/LineupCheck.java:97, :212).
  `parseWeeks` already gives `ParsedWeek.starters()`.
- `player_game`: one row per game **played** (`boundedPlayerGames` derives `playedWeeksByPlayer` from it, :1400).
- `player_absence`: `ENTRY_WITHOUT_PLAY` (entry exists, did not play), `TEAM_PLAYED_NO_ENTRY` (football week with
  no entry while his team played), `UNCLASSIFIED` (V23: unknown).
- `sport_schedule` (V27): `home`/`away` per game per week, NBA and NFL, which is what distinguishes a bye.
- "Walked" (the Embiid award's rule, :1205–1214): a player has at least one game or absence row this season.
  The backfill is per league.

**Decision:** a starter slot in a scored regular-season week is

| Case | Counted | Reason |
|---|---|---|
| `"0"` / blank | yes | `EMPTY` |
| player has a `player_game` row that week | no | played |
| `ENTRY_WITHOUT_PLAY` or `TEAM_PLAYED_NO_ENTRY` absence that week | yes | `DID_NOT_PLAY` |
| walked, no game/absence row that week, his team has no `sport_schedule` game that week | yes | `BYE` (NFL) / `NO_GAMES` (NBA) |
| `UNCLASSIFIED` absence, or never walked, or no schedule stored for that week | **no, and reported** | coverage: "N slots couldn't be judged" |

Scoring zero is never the test (spec US3 #4). This replaces the spec's FR-008 per-*week* exclusion with a
per-*slot* one (plan amendment A2), because the backfill is per player, so a week is rarely all-or-nothing.

- *Provisional:* the player's real team for the bye test. `player.team` is his team **now**, which is wrong for
  a player traded in real life mid-season. The absence row's `team` column is the per-week truth when present.
  T001 measures how many BYE judgements rely on `player.team`. If more than a handful would flip, BYE falls back
  to "couldn't be judged" for players whose team changed.
- *Provisional:* NBA starters. Memory (2026-09-19, project_nba_one_game_per_week_is_correct) says NBA weekly
  starters are credited once per week. T001 must confirm that NBA `startersJson` is one lineup per week and not
  the last day's lineup, before NO_GAMES is trusted for basketball.
- Unit `SLOTS`. Value = counted slots. Nobody is named at 0 (spec 010 rule).

## R5. Fleeced: reusing trade verdicts without a second implementation

- `TradeVerdictService.forLeague(league, rows, breakdowns, playersBySleeperId, nameByRoster, managerByRoster,
  rankByWeek, externalNames)` (engine/TradeVerdictService.java:86) runs `OwnershipTimeline.evaluate`. Per trade
  it returns `sides` with `startedTotal`, and per asset `startedPoints` (unrounded, OwnershipTimeline.java:95).
- A verdict's `margin` is side[0] − side[1] (OwnershipTimeline.java:213), so it is only a "team margin" for
  two-sided trades. Spec 033 measured that no stored trade has more than two receiving sides (033 spec.md:270).
  **Decision:** a trade with three or more sides contributes nothing and is listed as "three-team trade, not
  counted". This is honest, and costs nothing on current data.
- A trade's contribution to a roster: its own `startedTotal` minus the other side's `startedTotal`, for verdict
  states `WINNER` and `EVEN` only. `NO_WEEK_YET`, `UNDONE`, `RESTORED`, `NONE_COUNTED` and `NOT_COMPARABLE`
  contribute nothing and are listed with the state in words (spec US4 #4).
- **Window decision (needs review):** the trade verdicts page passes **every stored week**, playoffs included
  (TransactionAnalysisService.java:291). The awards page's invariant is regular season only (FR-002). Fleeced
  passes `leagueBreakdowns`, already filtered to scored regular-season weeks (:338), so the verdict *engine* is
  the same and only its input window differs. Consequence: for a season with playoff weeks scored, a trade's
  margin here can differ from the trade verdicts page by exactly the playoff weeks. **SC-003 is amended** to
  compare against the verdict engine run on the regular-season window, and equality with the trades page is
  asserted only for seasons without scored playoff weeks (plan amendment A3).
- **Drilldown, per player not per trade:** spec 058's drilldown and the Players view are built on
  `PlayerContribution` with a `PlayerLink` per row (SuperlativeStandings.tsx:95, :115, :199). Fleeced's
  contributions are therefore per traded player: a received player is `+startedPoints for this team`, a player
  traded away is `−startedPoints for his new team`, and a pick resolves to its drafted player as on the trades
  page. FAAB contributes 0 and gets no row. For two-sided trades these sum exactly to the trade contribution.
  The note names the trade: "from Team B, week 5" / "to Team B, week 5".
- Exact sums (SC-002): each contribution is rounded to 2 dp **first**, and the team value is the sum of the
  rounded contributions. Per-trade margins are then sums of rounded asset values, which can differ from the
  trades page's `round1(raw margin)` by rounding only. The SC-003 comparison uses ±0.1.
- `rankByWeek` only feeds `postMoveRank`, which Fleeced doesn't show, so `Map.of()` is passed. *Provisional:*
  plan review confirms that nothing else reads it.
- Unit `POINTS`. The value is the trade balance. Holders: the most negative balance. Nobody is named if no
  balance is below 0. A roster with no counted trade is unranked, "no trades" / "no counted trades".

## R6. Empty-seat and spread detail rows vs. "playerContributions"

- Empty Seat contributions: one per (team, player) with value = dead slots he caused and note = weeks + reason.
  Empty slots are one row per team with `playerId = null`, `playerName = "Empty slot"`. **This makes
  `SuperlativePlayerContribution.playerId` nullable in `api.ts`**, and `SuperlativeStandings` must render a
  null-id row as plain text, not a `PlayerLink`. That is the one existing component change with a blast radius;
  Embiid/Waiver/Unethical/Tony never send null.
- Spreads and streaks have no player contributions (FR-004 limits the drilldown to Empty Seat and Fleeced).

## R7. Performance

`forLeague` already loads transactions, breakdowns and player games. The new work is in-memory over rows already
loaded, plus one `drafts.forLeague` + `drafts.picks` (inside TradeVerdictService) and one `sport_schedule` read
per request. Expected cost is small next to the existing absence walk. Not measured: T001 times the endpoint
before and after.

## T001 (measurement, before rules settle) — what it must record

1. Rebuild local 5433 (memory reference_local_pg_5433_restart, in a durable dir, not a scratchpad), then
   `bootRun` and ingest all four real league-seasons with player-game backfill.
2. For each of the four league-seasons and each of the six cards: the holders and values, the full standings,
   and the coverage counts.
3. Spread: raw SD **and** CV per team. Record whether the CV winner differs from the raw-SD winner (expected: it
   does at the extremes).
4. Empty Seat: slots by reason, and the unjudged count. How many BYE calls rely on `player.team` vs an absence
   row's `team`. NBA `startersJson` shape for one week.
5. Fleeced: per-trade margins on the regular-season window vs the trades page. List every trade where they
   differ and why (playoff weeks / rounding).
6. Endpoint wall-clock before and after (5 runs each).
7. Any rule the numbers show crowning noise goes back to Allan, untuned (FR-013).
