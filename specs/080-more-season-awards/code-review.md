# Bug-hunting code review: 080 Four more season awards

**Date**: 2026-12-14 · **Reviewer**: bug-hunting code review pass (not a style review)

**Read**: `AGENTS.md`, `claude/lessons.md` recurring classes, `spec.md`, `plan.md` (the "Amended after review" F1–F21
table and "Amended after T001"), `plan-review.md`, `t001-measurements.md`, `contracts/superlatives-api-080.md`,
`tasks.md`. Code: the full uncommitted diff against `origin/main` 9034bd7 (`git diff` plus the untracked files), and
the code it meets: `SeasonSuperlativesService.forLeague`/`scoredWindow`/`absenceSuperlative`/`rankContributions`,
`SuperlativeStandings`, `OwnershipTimeline` (evaluate, side, verdict), `TradeVerdictService` (whole file),
`ScoredWeeks`, `refresh/WeekFinality`, `ingest/PlayerGameIngestService.doRefresh`, `LeagueMatchupRepository.pairedWithScores`,
`ScoreOverrideService`, `PlayerGameRepository`/`PlayerAbsenceRepository.forPlayers`, `SportWeekStatsRepository`,
`FootballRules`/`BasketballRules.playedIn`, and on the web side `api.ts`, `awardTitles.ts`, `Superlatives.tsx`,
`LeagueHome.tsx`, `SuperlativeStandings.tsx`, `AwardWinners.tsx`, `TrophyCase.tsx`.

**What I ran** (nothing in the project was changed except this file; read-only SQL on the shared 5433 cluster):
- Backend, targeted: `gradlew test` filtered to `*Streaks* *ScoreSpread* *DeadSlots* *TradeBalance* *MatchupResult*
  *NewSeasonAwards* *Superlative* *TradeVerdict* *PlayerContributions* *ExpectedWins* *TransactionAnalysis*
  *OwnershipTimeline*`: **279 tests, 0 failures, 0 errors, 7 skipped**. All 7 skips are `TradeVerdictServiceIT`
  (hard-codes old league ids, as the brief says). `SuperlativesStandingsIT` (8) and `SuperlativesControllerIT` ran
  with 0 skips, so the Spring context starts with the four new constructor dependencies (lesson 76).
  I did not rerun the full suite; the brief's 3262 / 7 failed / 32 skipped is taken as given.
- Web: `npx tsc -b` clean; `vitest run` on the five touched test files: **207 passed (5 files)**.
- A scratch program (`C:\Users\allan\AppData\Local\Temp\claude\s\975631533968\scratchpad\cr080\src\com\ballknowers\draftsim\engine\Repro080.java`)
  compiled against `backend/build/classes/java/main` drives `DeadSlots`, `ScoreSpread`, `Streaks` and `TradeBalance`
  directly. Its output is quoted in CR-01, CR-02, CR-05 and CR-07.
- SQL: `sport_week_stats` finality, `league_week_fetch`, `player_game` by week, `sport_schedule` week 14, and a
  simulation of "this week's stored lineups judged against this week's rows" for NBA 2026 and NFL 2026 (CR-01).
- Caveat: no `week_score_override` rows exist locally, so CR-03 cannot be reproduced on data here.

**VERIFIED** = reproduced by running something. **REASONED** = from reading the code only.
Severity per the brief: **Blocker** / **Should fix** / **Nit**.

## Summary

| ID | Sev | Area | One line |
|---|---|---|---|
| CR-01 | Blocker | EMPTY_SEAT | The in-progress week is judged: every starter whose game hasn't been played or ingested yet counts as a dead slot ("had no game") |
| CR-02 | Should fix | MR_CONSISTENT / BOOM_OR_BUST | A partial in-progress week goes into the week-normalised CV and swamps it (one Thursday-only week takes a ±1.2% team to ±28.9%) |
| CR-03 | Should fix | HEATER / ICE_COLD | W/L comes from feed `starters_points`, not override-resolved scores (FR-002), so a corrected result can leave a streak that contradicts the official record |
| CR-04 | Should fix | FLEECED | F21's coverage line (NBA 2026 weeks 1–2 per-player points are feed values) is not built, and it applies to today's data |
| CR-05 | Nit | HEATER / ICE_COLD | When the last regular-season week is still in progress, a run reaching it is reported as finished, with no "in progress" |
| CR-06 | Nit | EMPTY_SEAT coverage | A week where only one team has no stored lineup is counted as a whole excluded week in `Coverage.excluded` |
| CR-07 | Nit | FLEECED | A one-sided trade (player for nothing) is "one-sided trade" for the receiver only. The giver is listed as "no trades" |
| CR-08 | Nit | FLEECED drilldown | Not-counted trades are listed only under holders. Any other team's "1 not counted" can't be opened, and a team with only uncounted trades is a plain row |
| CR-09 | Nit | Hygiene | `usage-vocabulary.json` shows as modified but only its line endings changed. The `TrendingPickupDetail` javadoc now sits on `StreakDetail`. The `DeadSlots.Totals` invariant doc contradicts the code |
| CR-10 | Nit | Tests | The IT checks SC-001 (holder == rank 1) only for HEATER/ICE_COLD among the new kinds, and no test covers an in-progress week for EMPTY_SEAT or the spreads |

**Checked and found correct** (so the parent knows what not to re-check):
- **Fleeced sign.** The receiver gets +started and the sender gets −started of the same asset
  (`TradeBalance.java:56-72`). Standings rank ascending (`NewSeasonAwards.java:312`). Nobody is named when the
  minimum is ≥ 0. The fixture test asserts that the team that gave away the bigger scorer is the holder.
- **Mr Consistent vs Boom.** `rank(entries, consistent)` puts the lowest CV first for MR_CONSISTENT and the highest
  first for BOOM_OR_BUST (`NewSeasonAwards.java:152`). `ScoreSpreadTest` asserts preference ordering (a steady high
  scorer beats an erratic low scorer under CV, the opposite of raw SD).
- **Holders == standings rank 1.** HEATER/ICE_COLD both come from `Streaks.longest`, which uses the same values.
  Spread, EMPTY_SEAT and FLEECED take their holders straight from the standings' rank-1 rows.
- **Streaks per roster.** A missing game for that roster in any scored week ends its run
  (`Streaks.java:56-64`, F19). A tie ends both kinds of run. Equal runs keep the latest. A run is active only when it
  reaches the last scored week and `seasonOpen` (F9). "Still going" appears only when the week is final (F11).
- **Week-normalised CV.** Ratios are each week's score over the mean of every stored roster that week. A league
  mean ≤ 0 or a team mean ≤ 0 leaves the team unranked. Population SD. Raw CV and SD are carried for display only.
- **DeadSlots step order** matches F8: `"0"`/blank/null → EMPTY; any `player_game` row in the week → played;
  ENTRY_WITHOUT_PLAY/TEAM_PLAYED_NO_ENTRY → DID_NOT_PLAY; UNCLASSIFIED → unjudged; walked and week loaded →
  NO_GAME; otherwise unjudged. The basis merge prefers a conclusive basis over UNCLASSIFIED.
- **Embiid hoist (SC-005).** `absenceFromRows` filters the shared load back to its own `allPlayerIds`
  (players_points keys) before `neverWalked`, the gate and the costs. Neither `forPlayers` query has an
  `ORDER BY` before or after, so row order was never part of the contract. `embiidIsUnchangedWhen...` pins it.
  EMPTY_SEAT's own gate uses the same `allPlayerIds`.
- **TradeBalance counting.** NOT_COMPARABLE with a player-like asset counts (F3). FAAB and unresolved picks
  contribute 0. The not-counted reasons are "trade details not loaded", "after the regular season",
  "three-team trade", "not counted yet", "undone" and "no week counted". Each contribution is rounded to 2 dp once,
  and the value is their BigDecimal sum, so Σ contributions == value exactly. Contributions that round to 0 are
  dropped by `rankContributions`, and they were 0 in the sum too.
- **`TradeVerdictService.forLeague` after the refactor.** The same steps run in the same order: snapshot,
  moves/trades, draft, weeks, `evaluate`, then `analyze` on the same `inputs`, translate, sort. `assetsLoaded`,
  `snapshot`, `seasonFinal` and the result fields come from the same expressions. I see no behaviour change
  (REASONED; the IT skips here).
- **Controller pattern switch.** Every existing branch writes the same keys in the same order. Only the indentation
  of the `BENCH_TOTAL` `biggestWeek` block shifted. The switch is exhaustive over the sealed interface, so a fifth
  new record would fail to compile.
- **api.ts vs Java, field for field.** STREAK (rosterId, runType, length, fromWeek, throughWeek, active,
  throughWeekFinal), SPREAD (rosterId, weeks, mean, sd, cvPct, rawCvPct), DEAD_SLOTS (rosterId, slots,
  weeksWithDeadSlot, byReason, unjudged) and TRADE_BALANCE (rosterId, balance, tradesCounted,
  notCounted[{txId, week, why}]) all match. The three new units, the six kinds and `playerId: string | null` are
  present. `TITLES` is now `Record<SuperlativeKind, …>`, so a missing title is a compile error.
- **No `Map.of` with nullable values.** `byReason` is a `LinkedHashMap` in the engine and is copied into a new
  `LinkedHashMap` in the controller. Contribution rows were already mutable maps.
- **Web.** A null `playerId` renders as plain text at both `PlayerLink` sites. The FLEECED Players view is hidden
  while the team drilldown stays. Switching the shared value line from `formatValue` to `standingFigure` changes no
  existing card: the kinds that reach that line (TRENDING_TONY, plus CLOSE_* handled separately) have no special
  case in `standingFigure`.

## Findings

### CR-01 (Blocker, VERIFIED) - EMPTY_SEAT counts the in-progress week, so unplayed games become dead slots

**Where**: `SeasonSuperlativesService.java:1811-1813` (`loadedWeeks` = every `sport_week_stats` row, final or not);
`DeadSlots.java:114-117` (walked + week loaded + no row → `NO_GAME`); the window is `scoredWindow`
(`SeasonSuperlativesService.java:320-329`), which is every **stored** week, not every **final** week.

**What happens**: NBA stores the current week partially while it is being played (`ScoredWeeks` javadoc: "the
current week is stored partial and keeps changing"; `WeekFinality`: NFL also stores leg N with partial points once
Thursday night is scored). The player-games ingest writes a `sport_week_stats` row for any week with a started game
(`PlayerGameIngestService.java:295`). It writes nothing for a game dated today or later (the `!gameDate.isBefore(today)`
branch), and nothing at all for games after the last nightly run. So during a live week, every starter whose game
is still to come (or played since the last ingest) is "walked, week loaded, no game row, no absence row", and
`DeadSlots` counts him as **NO_GAME, "had no game that week"**. The same holds for DID_NOT_PLAY: an NBA starter with a
Monday DNP who plays Wednesday counts as dead until Wednesday's row lands. EMPTY is not final either, because a
Sleeper slot can be filled until that slot's game locks.

**Reproduction**:
- Scratch program, case 1: a lineup for week 14, the player walked (played week 13), weeks {13, 14} loaded, no
  week-14 row. Output: `[Slot[... week=14, playerId=4046, reason=NO_GAME], Slot[... reason=EMPTY]]`.
- Real rows, NBA 2026 (league 1). `sport_week_stats` has week 9 (non-final, fetched today) and 0 `player_game` rows
  for week 9. Week 8's 108 stored starters judged against week 9's rows gives **108 of 108 as NO_GAME**. That is
  what the card would show the moment the refresher stores week 9's partial points.
- Real rows, NFL 2026 (league 351, today is Monday of week 14). Week 13's 120 starters judged against week 14's rows
  gives 15 would-be NO_GAME slots. 8 are real byes (ARI, DAL, no week-14 game in `sport_schedule`). **7 are JAX and
  PIT starters whose game is tonight** (`sport_schedule` 202611415, 2026-12-14, `pre_game`).

In NBA, a live season has a partial week stored almost every day, so the card would be wrong most of the season.
The holder, the counts and the "had no game" wording would all be wrong.

**Fix**: judge EMPTY_SEAT only on weeks that are final. Two parts:
1. In `forLeague`, pass `ScoredWeeks.of(league.id()).finalWeeks()` (already fetched for `throughWeekFinal`;
   fetch the snapshot once) and build `lineups` only for `w.week()` in `scoredWeeksFinal ∩ finalWeeks`. Report the
   rest as one coverage note: "week N is still being played, so it isn't judged yet".
2. Also require the per-game data to be complete. Build `loadedWeeks` only from `sport_week_stats` rows with
   `fin() == true`, and route a non-final week to an unjudged reason (`WEEK_IN_PROGRESS`) instead of NO_GAME.
   (Locally, NBA week 8 is league-final but its `sport_week_stats` row is not yet final, so part 2 alone would
   correctly hold week 8 back until its corrections window closes.)

**Regression test**: in `DeadSlotsTest`, a walked starter with no row in a loaded but **non-final** week is unjudged,
not NO_GAME. In `NewSeasonAwardsTest` (or a service-level test), a stored non-final last week contributes no dead
slots and shows the in-progress coverage note.

### CR-02 (Should fix, VERIFIED) - A partial in-progress week dominates the week-normalised spread

**Where**: `SeasonSuperlativesService.java:493-494` passes `resolvedBreakdowns` (every stored week, including a
partial current week) to `NewSeasonAwards.spread`, and `NewSeasonAwards.java:120-141` normalises each week by its
league mean.

**What happens**: in a partial week the league mean is small and each team's share depends on who has played so far,
not on how the team scores. That week's ratio can be 0 or 3, so it outweighs a dozen real weeks. Scratch program,
case 2: team A is steady (ratio ~1 for 12 weeks, CV 1.2%) and team B is erratic (CV 17.5%). Add one Thursday-only
week (league mean 9; A has no TNF starter and scores 0; B scores 18). A jumps to **28.9%** and B to 29.3%. Mr.
Consistent and Boom-or-Bust become "who had a Thursday/Monday starter" for most of each week in NFL, and every day
but the last in NBA. The F15 decision (week-normalised) made this worse than raw CV would have been, because a
partial week's ratios are much noisier than its raw points.

(HIGHEST_WEEK/LOWEST_WEEK already read the same partial week. That exposure predates this change and is out of
scope here, but it has the same root.)

**Fix**: compute the spreads on `resolvedBreakdowns` filtered to `ScoredWeeks.finalWeeks()`. While the latest week
is in progress, say so in the standings note or coverage ("through week N−1; week N in progress"). Use the same
final-weeks set as CR-01, so the two cards agree.

**Regression test**: in `NewSeasonAwardsTest`, a fixture where adding a non-final partial week would flip the
MR_CONSISTENT holder, and the holder doesn't flip.

### CR-03 (Should fix, REASONED) - Streak W/L uses feed scores, not the override-resolved scores FR-002 requires

**Where**: `NewSeasonAwards.java:66-75` decides each result from `PairedGame.aPoints()/bPoints()`, which come from
`LeagueMatchupRepository.pairedWithScores` (`roster_week_points.starters_points`, the feed). `SeasonSuperlativesService.java:395-397`.

**What happens**: spec 057 overrides exist to correct week scores where the feed is wrong (memory: NBA 2026 weeks 1–2
in prod). `ScoreOverrideService.Records` checks W-L computed from **resolved** scores against Sleeper's record.
Spreads here use resolved scores. Streaks don't. Where an override flips a result, HEATER/ICE_COLD count a win or
loss that the league's official record doesn't have. The run, its length and its week span are then wrong. NBA
2026's measured Heater (r12, weeks 1–8, still going) starts in exactly the overridden weeks. FR-002 says every new
card uses "commissioner score overrides". The plan's "streaks from `games`" followed the margin cards, which also
read the feed, but those don't decide W/L. (Not reproducible locally: `week_score_override` has 0 rows.)

**Fix**: build `Streaks.Game` from resolved points. For each `PairedGame`, use
`resolvedScores.points(league.id(), g.week(), g.aRosterId(), g.aPoints())` and the same for b; `resolvedScores`
is already in scope in `forLeague`. Then pass `MatchupResult.of(resolvedA, resolvedB)`.

**Regression test**: a `NewSeasonAwardsTest`/service fixture where the feed says A beat B in week 2 and the override
says B won. A's run breaks at week 2 and B's run includes it.

### CR-04 (Should fix, VERIFIED) - F21's Fleeced coverage line is not implemented, and it applies now

**Where**: `NewSeasonAwards.fleeced` (`NewSeasonAwards.java:326-329`). The only coverage line is "trade details
haven't loaded". `grep` finds no feed-value note anywhere in `backend/src/main` or `web/src`. tasks.md T021 promises
it ("…and the NBA 2026 weeks 1–2 feed-value note when a counted window includes them (F21)").

**Size**: NBA 2026 has a completed trade at leg 1 (`1346741394630250496`, accepted 2026-04-09), so its window starts
at week 1. T001 counts 3 of NBA 2026's 4 trades. The week-1 trade is one of the counted ones (the week-8 trade is
NO_WEEK_YET), so the Fleeced figure for both teams in it includes weeks 1–2 per-player points that are feed values
(about 8% low per memory). Leaving the note out is a small honesty gap rather than a wrong number. It's small to
build.

**Fix**: there is no general "per-player breakdowns are feed but the week total is overridden or official" signal
on the payload yet. The cheapest honest version: for each counted trade, check the weeks its counted assets cover
(`PlayerAsset.countedWeeks`) against `resolvedScores.source(league.id(), w) != FEED`. If any intersect, add a
coverage note: "weeks X–Y use the feed's per-player points; the week totals were corrected, so these trades can be
off by a few points". This also covers future overrides, not just NBA 2026.

**Regression test**: a `NewSeasonAwardsTest` fixture with a counted trade covering an overridden week carries the
note, and one with no overridden weeks doesn't.

### CR-05 (Nit, VERIFIED) - A run reaching the final regular-season week while it is in progress reads as finished

**Where**: `SeasonSuperlativesService.java:487`: `seasonOpen = throughWeek < regularSeasonEnd`. When `throughWeek ==
regularSeasonEnd` and that week is not final, `seasonOpen` is false, so `active` is false and neither "still going"
nor "(in progress)" is shown.

**Repro**: scratch program, case 3: wins in weeks 10–14, `seasonOpen=false` →
`Run[... throughWeek=14, active=false]`. The UI prints "weeks 10–14" as a completed run, even though week 14's
result is still provisional and could end it at 4.

**Fix**: compute `seasonOpen` as `(regularSeasonEnd != null ? throughWeek < regularSeasonEnd : !league.complete()) ||
!throughWeekFinal`. Alternatively (cleaner, and consistent with CR-01 and CR-02), compute streaks only through the
last final week.

**Test**: `StreaksTest`/`NewSeasonAwardsTest`: last regular-season week non-final → "(in progress)".

### CR-06 (Nit, REASONED) - EMPTY_SEAT coverage counts a team-level lineup gap as a whole excluded week

**Where**: `NewSeasonAwards.java:184-189, 258-259`. `noLineupWeeks` gets a week if **any** roster lacked a lineup
that week, and `Coverage(weeksScored − noLineupWeeks.size(), noLineupWeeks.size(), …)` reports it as an excluded
week for the whole league. The note text ("N team-weeks have no stored lineup") is right; the counts aren't.

**Fix**: pass `excluded` = weeks where **no** roster has a stored lineup, and keep the team-week count in the note.

### CR-07 (Nit, VERIFIED) - A one-sided trade leaves the giver out entirely

**Where**: `OwnershipTimeline.evaluate` creates sides only for receivers, so a player-for-nothing trade has one side.
`TradeBalance.java:49-53, 113` then lists "one-sided trade" only under that side.

**Repro**: scratch program, case 4: a one-side NOT_COMPARABLE evaluation →
`{2=Balance[... tradesCounted=0, notCounted=[... why=one-sided trade]]}`. The giving roster isn't in `byRoster`, so
its standings row says "no trades". F3's wording ("a two-roster trade … counts when at least one side received a
player-like asset") arguably says this trade should count (receiver +x, giver −x). Latent: I found no such trade
in the DB. All five single-receiver trades carry FAAB, so they have two sides.

**Fix**: in `TradeBalance`, for a one-side trade with a player-like asset, take the sender from the player's old
roster (`Trade.drops`, which `Evaluated` would need to carry) and count it as a two-roster trade. At minimum, add a
NotCounted entry for the giver so it isn't shown as "no trades".

### CR-08 (Nit, REASONED) - Not-counted trades can only be read for holders

**Where**: `SuperlativeStandings.tsx` `notCountedFor` reads `s.detail`, which carries `TradeBalanceDetail` only for
rank-1 holders (`NewSeasonAwards.java:342-349`). The team row only opens when it has contribution rows
(`teamRow`, `own.length === 0` → plain row).

**What happens**: a non-holder whose note says "2 trades · 1 not counted" can't see which trade or why. A team
whose trades are all uncounted ("no counted trades") is a plain, unopenable row. This matches F4 to the letter
("standings note and detail"), but spec US4 #4 promises the drilldown shows "not counted yet".

**Fix**: emit a `TradeBalanceDetail` for every roster with a Balance (the card's holder lines filter to holders
anyway), or add `notCounted` to the standing. Let `teamRow` open when `notCountedFor(id).length > 0` as well.

### CR-09 (Nit, VERIFIED) - Hygiene

- `backend/src/main/resources/usage-vocabulary.json` is listed as modified, but `git diff -w` / `--ignore-cr-at-eol`
  shows no content change. It's a line-ending-only touch. Revert it before committing so it doesn't land as noise.
- `SeasonSuperlativesService.java:174-181`: the new `StreakDetail` record was inserted between
  `TrendingPickupDetail`'s javadoc ("…Like {@link PickupDetail} it carries no team name") and its record. That
  javadoc now documents `StreakDetail`, and `TrendingPickupDetail` (:199) has none. Move the new records above the
  old javadoc.
- `DeadSlots.java:49-50`: "`counted + played + unjudged` equals `slots` (a week with no stored lineup adds 0 slots and
  one week-level Unjudged entry)" contradicts itself. The code adds 1 to `unjudged` (`a[3]++`) and 0 to `slots`.
  Nothing reads `Totals.unjudged` today (the service uses slot-level counts), so fix the doc or the arithmetic
  before something does.
- `LeagueHome.tsx` `signedMinus` prints "−84.2", while the awards page prints "−84.20 points". These are cosmetic
  and come from separate formatters.

### CR-10 (Nit, VERIFIED) - Test gaps that let CR-01 to CR-03 through

- `SuperlativesStandingsIT.EXPECTED_CHECKED` adds only HEATER and ICE_COLD. SC-001 (card holder == standings rank 1
  on real rows) isn't asserted end to end for MR_CONSISTENT, BOOM_OR_BUST, EMPTY_SEAT or FLEECED. The unit tests
  cover it on fixtures.
- No test has a stored, non-final week (CR-01, CR-02, CR-05), and none has an override that changes a result (CR-03).
  T001's own limits note that every real latest week was final and overrides were absent, so neither the
  measurement nor the suite exercised these paths.

## Message to the parent session

**Counts**: 1 Blocker (CR-01), 3 Should fix (CR-02, CR-03, CR-04), 6 Nits (CR-05 to CR-10).

**Lesson candidate for `claude/lessons.md`**: yes, CR-01 and CR-02 are one recurring class. **"Stored" is not
"final": a season-to-date figure computed over the stored window silently includes the week being played.** The
superlatives window (`scoredWindow`) is "every stored week", and T001 measured on a day when every latest week
happened to be final, so neither the measurement nor the tests saw a partial week. Any new card that reads absence
of data as a fact (EMPTY_SEAT: "no game row" → "had no game") or reads a week's relative shape (normalised CV) is
wrong for most of a live NBA week. The rule to record: an award that infers something from a missing row, or from
a week's distribution, must use `ScoredWeeks.finalWeeks()`, and its measurement pass must include an in-progress
day. CR-03 is a repeat of an existing class (a second implementation of one rule: W/L from feed in one place and
from resolved scores in another), already covered by the "one rule, one implementation" lesson.

## Fixes applied (2026-12-14, fix pass)

Heater and Ice Cold keep their existing behaviour for stored-but-not-final weeks: they count every stored week and flag a
run reaching an unfinished week as "in progress" (that flag is what CR-05 repairs). A single provisional result can only
extend or end a run, and the card says so, so it is not hidden. Mr. Consistent, Boom or Bust and Empty Seat infer from a
week's shape or from a missing row, so they use final weeks only.

| CR | What changed | Test that pins it |
|---|---|---|
| CR-01 | `SeasonSuperlativesService.emptySeatSuperlative` now judges only weeks that are in `ScoredWeeks.finalWeeks()` AND whose `sport_week_stats` row has `fin = true` (pure helper `emptySeatWeeks`). `DeadSlots.judge` gets only those weeks as `loadedWeeks`, so a stored-but-not-final week can never produce `NO_GAME`. The left-out weeks are named in `Coverage` ("week 14 isn't final yet, so it isn't counted"). | `NewSeasonAwardsTest.emptySeatJudgesOnlyWeeksFinalForTheLeagueAndInThePerGameStats`, `anInProgressWeekAddsNoDeadSlotsOnceItIsLeftOut` (the unfixed judging gives 5 dead slots, the fixed gives 1), `DeadSlotsTest.aStarterWithNoRowInAStoredButNotFinalWeekIsUnjudgedNotNoGame` |
| CR-02 | `NewSeasonAwards.spread` takes every resolved week plus the set of final weeks and measures only the final ones. The rest are named in `Coverage` on both spread cards. | `NewSeasonAwardsTest.aStoredButNotFinalWeekDoesNotMoveEitherSpreadCardAndIsNamed` (counting the partial week moves both holders; leaving it out does not) |
| CR-03 | `forLeague` builds the streak games with `resolvedGame(...)`, which replaces each side's points with `resolvedScores.points(...)`, the same override-resolved scores the official record is checked against. | `NewSeasonAwardsTest.anOverrideThatFlipsAResultChangesTheStreaks` (feed: roster 1 has a 4-run; override flips week 2: 2-run, and the loss run changes with it) |
| CR-04 | `TradeBalance.Result` carries `countedWeeks` (the weeks behind counted trades). The service intersects them with weeks whose score source is not FEED and `NewSeasonAwards.fleeced` adds the coverage note ("per-player points for wks 1–2 come from the feed, but those weeks' team totals were corrected, so trades that include them can be off by a few points"). No note when no counted week was corrected. | `NewSeasonAwardsTest.fleecedNamesCorrectedWeeksOnlyWhenACountedTradeCoversThem`, `TradeBalanceTest.theCountedWeeksCoverEveryWeekBehindACountedTradeOnly` |
| CR-05 | `seasonOpen(...)` is now true when the last scored week is not final, so a run reaching it is `active` and reads "through week N, in progress". | `NewSeasonAwardsTest.aRunReachingTheLastRegularSeasonWeekIsOpenUntilThatWeekIsFinal` |
| CR-06 | EMPTY_SEAT coverage counts a week as excluded only when no roster has a stored lineup in it. A week with one team's lineup missing stays covered and is named ("1 week where a team's lineup wasn't stored"). | `NewSeasonAwardsTest.aTeamWithNoStoredLineupIsUnrankedAndTheCoverageCountsNoLineupWeeksSeparately`, `aWeekNoTeamStoredALineupForIsExcludedAndStoredNotFinalWeeksAreNamed` |
| CR-07 | `OwnershipTimeline.Evaluated` now carries `givers` (the rosters that gave something up). `TradeBalance` lists a not-counted trade under every involved roster, so the giver of a one-sided trade is no longer "no trades". Minimum fix from the review: a one-sided trade is still not counted (it is not turned into a two-roster trade). | `TradeBalanceTest.aOneSidedTradeIsListedForTheGiverAsWellAsTheReceiver` |
| CR-08 | FLEECED `detail[]` carries a `TRADE_BALANCE` row for every roster with a balance (holders first), also on the no-holder and no-trades results. `SuperlativeStandings` opens a team row when it has player rows OR left-out trades. | `SuperlativeStandings.test.tsx` "a team that is not the holder and has only uncounted trades still opens to say why (CR-08)" |
| CR-09 | `usage-vocabulary.json` restored to HEAD (line endings only). The `TrendingPickupDetail` javadoc is back on its record, the four new records sit above it. `DeadSlots.Totals` doc now says what the code does (a week with no stored lineup adds 0 slots and 1 to `unjudged`). The `signedMinus` vs `signedPoints` difference is gone: the home page and the awards page print the same "−84.20 net points on trades". | `git status` shows the file clean; `Superlatives.test.tsx` and `LeagueHome.test.tsx` assert the shared wording |
| CR-10 | Added the missing tests above (stored-but-not-final week for EMPTY_SEAT and both spreads, an override that flips a result, a non-final last week). SC-001 (holder == standings rank 1) is asserted for all six new kinds in `NewSeasonAwardsTest`; `SuperlativesStandingsIT` still checks only HEATER and ICE_COLD end to end, because its three-week NFL fixture cannot reach the 4-week spread floor, has no lineups for most rosters, and EMPTY_SEAT now depends on the shared `sport_week_stats` rows. | `NewSeasonAwardsTest` (`heater…`, `iceCold…`, `mrConsistent…`, `emptySeatHoldersAreRankOne…`, `fleecedCrowns…` all assert `rank1(s) == holderIds(s)`) |

Copy edits from the copy-editor were applied in both backend and web (spread figure keeps the "±"; streak "N games straight";
"checked" replaces "judged" in every new user-facing string; the Trending Tony strings from specs 051/058 still say "judged"
because they are a different card and out of scope). The contract was updated in place with the same dated note.
