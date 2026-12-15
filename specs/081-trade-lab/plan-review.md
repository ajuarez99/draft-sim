# Adversarial plan review: 081 Trade lab

**Date**: 2026-12-14 · **Reviewer**: adversarial plan-review pass (read cold, no 081 code exists)

**Inputs read**: `AGENTS.md`; `specs/081-trade-lab/{spec.md, plan.md, research.md, data-model.md, contracts/trade-lab-api.md, quickstart.md}`; `claude/nba-2026-score-drift.md`; code on `081-trade-lab` (= origin/main 7477c4c): `engine/WaiverPickupAttribution.java`, `engine/SeasonSuperlativesService.java` (waiver section, `scoredWindow`, `parseWeeks`), `engine/ScoredWeeks.java`, `engine/LockInService.java`, `engine/OwnershipTimeline.java`, `engine/TradeVerdictService.java`, `engine/LeagueSeasonResolver.java`, `store/{PlayerGameRepository, RosterWeekPointsRepository, RosterSeasonRepository, LeagueMembership, ManagerRepository, WeekScoreResolver, LeagueTransactionRepository, SportScheduleRepository}.java`, `config/WebConfig.java`, `api/{RosterManagementController, LeagueLockInterceptor, PlatformGuard}.java`, `AccessControlMvcIT.java`, `web/src/{App.tsx, destinations.ts, analytics.ts, analytics.test.ts}`, `web/src/pages/RosterManagement.tsx`.

**Checks I ran** (read-only, scratchpad only): read-only SQL (`default_transaction_read_only=on`) against `localhost:5433/draftsim` (re-ingested today: NBA 2026 league 1, weeks 1-8 final; NFL 2026 league 351, weeks 1-13 final; NBA 2025/2024 and NFL 2025 complete); `curl` of Sleeper `/league/{id}/rosters` and `/matchups/{week}` for the NBA 2026 and NFL 2026 leagues, compared in node from the scratchpad; `git ls` of migrations.

**VERIFIED** = I ran or read something that shows it. **REASONED** = argument only.

Severity as requested: **BLOCKER** = change the plan before tasks; **SHOULD** = fix in the plan, wrong numbers or a broken route otherwise; **NIT** = doc drift, hygiene.

## Summary

| ID | Sev | Area | One line |
|---|---|---|---|
| F1 | BLOCKER | Locks (R4) | `LockInService.report(league, null, false).locks()` is always empty, so no lock is ever marked; `report` also computes the whole chain's thresholds |
| F2 | BLOCKER | Honesty | Per-player credits are the public `/matchups` feed, which is known not to match Sleeper's official NBA 2026 scores; nothing tells the reader |
| F3 | BLOCKER | Roster-spot cost (US2) | Streamers dropped before the week ends are missing from `players_points`: 212 of 219 same-week add-then-drop pickups in NBA 2026. **Changes what US2 means. Allan decides** |
| F4 | SHOULD | Holder rule (R2) | A player listed on two rosters in one week does happen (NBA 2025, 4 cases). The plan's tie order is a second holder rule that disagrees with `OwnershipTimeline` |
| F5 | SHOULD | Flags (R5) | All 13 started zero credits in NBA 2026 played that week and sat the credited last game. The plan shows them as unflagged "real zeros"; `NO_GAME` actually means "didn't play" |
| F6 | SHOULD | Counterfactual | A get player held by *me* that week, or a give player held by the *partner*, is double-counted. 31 of 190 current NBA players spent time on another roster. **Allan decides** |
| F7 | SHOULD | Missing data | Holder inference needs every roster's row for the week, but only mine is checked; a null `starters` is not handled |
| F8 | SHOULD | Season and routing | Season-scoped rail links can open the lab on a past season. Missing `destinations.ts`, `analytics.ts` and `AccessControlMvcIT` edits |
| F9 | SHOULD | Final weeks (R3) | `ScoredWeeks` can count an in-progress NBA week (LockInService guards this, the plan doesn't); returns an unordered set; includes playoff weeks |
| F10 | SHOULD | Access control | A missing required `@RequestParam` returns 400 before the visibility check (stranger gets 400, not 404); blank header not in the IT |
| F11 | SHOULD | Wire shape | MISSING rows have null totals that the data model types as numbers; `pickup`/`pickups` drift; floating sums can make "even" read as "0.00 to make up" |
| F12 | NIT | IR | IR players are in `players_points` (Sleeper, both sports), so they read as `BENCHED`; `roster_season.reserve` is null locally |
| F13 | NIT | ESPN | The plan doesn't say what happens with `espn:` keys, ESPN names or the lock gate |
| F14 | NIT | Football | `NO_GAME` is basketball-only, so an NFL bye shows an unflagged 0, against US3.3/SC-004 |
| F15 | NIT | Doc drift | Spec assumption contradicts the 6-week window; R6 names a repo method with no players; roster freshness not shown |
| F16 | NIT | Display | Bench-week credit on the get side adds to "gained" with only a per-cell flag |

Checked and **OK** (no finding):
- **Migrations.** None planned; V53 is the highest on this branch and on main (VERIFIED).
- **`WaiverPickupAttribution` extraction.** The inline lookup at `WaiverPickupAttribution.java:122-138` (most recent by `(week, createdAt)`, `week <= w`, complete, WAIVER/FREE_AGENT, not preseason, `w - addWeek < 6`) extracts cleanly to a static. R1's description matches the code exactly (VERIFIED).
- **`seasonOpensAt` reuse.** It is package-private static in `engine` (`SeasonSuperlativesService.java:813`), so `engine/TradeLabService` can call it as-is. `SportScheduleRepository.forSeason(String, int)` exists (`:74`). The schedule is stored for NBA 2026 and NFL 2026 (VERIFIED).
- **Bench and zeros in `players_points`.** Bench players are included (16 keys vs 9 starters per NBA roster-week) and zero credits are stored explicitly (239 zero values in NBA 2026) (VERIFIED).
- **`starters_points`.** Equals the sum of the stored starters' `players_points` on every row of leagues 1, 2 and 351 (VERIFIED).
- **Lock keys.** `LockInService.Lock` carries `week`, `rosterId`, `playerId`, `gameDate`, `lastGame` (`:133`), so R4's key and the contract's `{gameDate, lastGamePoints}` map directly (VERIFIED). `computedOf` is cached on an input fingerprint (`:333-367`). The cold cost is unmeasured; the plan already says it will measure.
- **Per-week game lookup.** `PlayerGameRepository.forPlayers(sport, season, ids)` exists (`:188`) and returns `week` per row (VERIFIED).
- **Existing claims.** `TradeVerdictService` uses `ScoredWeeks` at line ~95 as R3 says. `LeagueTransactionRepository.forSeason` exists (VERIFIED).
- **CORS and league lock.** CORS allows GET with `X-Sleeper-User` on `/api/**` (`WebConfig.java:61-75`). `LeagueLockInterceptor` covers `/api/**` and is off by default (VERIFIED).
- **Callers without a roster.** `callerManagerIn` returns empty for an anonymous or admin caller, and the plan already maps that to `myRosterId = null` (VERIFIED).
- **Co-owners.** Neither real league has co-owners (Sleeper `/rosters`, VERIFIED).
- **Link target.** The Roster Management "League trades" section exists (`RosterManagement.tsx:240`).
- **Contract example arithmetic.** 52.5 + 18.5 = 71.0; 0 + 21 = 21; net -50.0.

## Findings

### F1 (BLOCKER, VERIFIED) - R4 reads a list that is always empty

**What's wrong.** R4 marks a cell LOCKED when `LockInService.report(league, null, false).locks()` has a matching row. That list is always empty for a league report:
- `compute` builds the MEASURED report with `List.of()` for `locks` (`LockInService.java:990-993`).
- `view(c, null)` returns `c.report()` unchanged (`:678-680`).
- The record's own javadoc says so: "locks: only when a player was asked for; otherwise empty" (`:161`).

As written, the lab never shows a lock, which is the user's own ask ("see what locks that manager did").

`report(...)` also calls `thresholds(league)` (`:316`). That runs `computedOf` for every completed season in the chain (`:378-390`), which is cold work the lab doesn't need.

**Recommended change.**
- `TradeLabService` lives in `engine`, so call the package-private `computedOf(league)` and read `allLocks()` (`:254`). Index by `(week, rosterId, playerId)`.
- Carry a per-week lock status so a missing marker is never read as "didn't lock":
  - `computedOf(...).report().status()` can be non-MEASURED (e.g. `SHARE_BELOW_THRESHOLD`, `:931-943`) even when `isLockInLeague` is true. Then `allLocks` is empty for every week.
  - `Computed.weeks()` excludes `w >= currentLeg` while the league is live (`scorable`, `:654-657`). A final week outside it has no lock data.
- Add a caveat line: only provable locks are marked; a lock on the week's last game looks the same as riding it out.
- Add a test that a known lock is marked (fixture from `allLocks`).

### F2 (BLOCKER, VERIFIED + REASONED) - Stored per-player credit is not Sleeper's official number, and the page would not say so

**What's wrong.** `claude/nba-2026-score-drift.md` (measured 2026-11-03/11-10, VERIFIED by reading) records the following about NBA 2026:
- Stored scores are Sleeper's public `/matchups` feed. They ran about 8% below Sleeper's official fpts.
- `/matchups` showed a real lock (Grafton's 10-29 Fears lock) five days late.
- Credits reshuffled after the week closed.
- Week 3's feed never matched official on 12 of 12 rosters.

Prod now resolves team totals: weeks 1-2 by commissioner override (spec 057), later weeks from official snapshots (spec 055). `WeekScoreResolver` states "Per-player breakdowns are never resolved (FR-012)" (`store/WeekScoreResolver.java`, class javadoc).

So FR-011's "the same source the matchup and trade-verdict pages use" is only half true. The matchup page shows the resolved team total, while the lab would sum raw feed credits with no sign they disagree.

Acceptance scenario US1.2 ("week 3's get number for him is that manager's credited points") is exactly the case the drift doc shows going wrong: a lock missing from the feed.

**Recommended change.** Allan's decision (use the stored credit) stands; this only labels it.
- Call `WeekScoreResolver.resolve(List.of(league.id()))` once.
- Per week, carry `scoreSource` (`FEED`/`OFFICIAL`/`COMMISSIONER`) and, for my roster and the partner's, the feed total next to the resolved total.
- When they differ, flag the row: "Sleeper's official score for your team this week: X; these player credits come from the public weekly feed, which adds to Y."
- Add one standing caveat in the response.
- Amend FR-011 to say "reproducible from `roster_week_points`" and drop "the same source the matchup page uses".

### F3 (BLOCKER, VERIFIED; changes what the feature is) - The streamer "I locked that week" is usually not in the stored data

**What's wrong.** The stored week is an end-of-week snapshot of each roster. I measured this on NBA 2026 (league 1, final weeks 1-8):
- 219 WAIVER/FREE_AGENT adds were dropped by the same roster later in the same transaction week. Only 7 appear in that roster's `players_points` for that week, and 3 in its `starters`.
- On the real roster 1 (Allan): 88 completed pickups in 8 weeks, 25 present in the add week's breakdown, 17 ever stored as a starter within the 6-week window.
- Per week, Allan made 7-18 adds while 1-5 stored starters were recent pickups.

NFL 2026 is less extreme (42 same-week add-then-drop, 27 present).

So the plan's roster-spot cost is "the lowest-credited pickup who was still on my roster and in my lineup when the week closed". It is not "the free agent I picked up and locked that week", which is Allan's framing in the spec input. Pick-up, lock, drop streaming is the case most likely to be missing.

REASONED, not verified: those dropped streamers' locked points probably do count in Sleeper's official score, and are plausibly part of the 8% drift in F2.

**Recommended change.** Allan's call; options:
- (a) Keep the rule and label it: "pickups you dropped before the week closed are not in Sleeper's weekly breakdown and can't be counted". Show per week how many pickups were made vs how many were visible.
- (b) Value dropped streamers from `player_game` plus `CreditedGames`. This is a re-locking inference, which FR-003 forbids, so it needs his explicit OK.
- (c) Value the spot as a stated replacement level. That is a new hand-set number, to be labelled as such.

The quickstart's SC-002 check should also compare against Allan's actual add log, not only the stored starters.

### F4 (SHOULD, VERIFIED) - Two holders in one week happens, and the plan's tie order is a second holder rule

**What's wrong.** R2 says two holders "should not happen in stored data". It does. In NBA 2025 (league 2):
- Week 1: players 1830, 1845 and 2012 are each listed on rosters 4 and 9.
- Week 3: player 2136 is listed on rosters 2 and 4.

In each case both rows carry the same points and exactly one roster starts him (a mid-week trade).

`OwnershipTimeline.Weeks.holding` (`OwnershipTimeline.java`, the `Holding holding(int week, String player)` method) already decides this: the starting roster wins; otherwise every listing roster, flagged duplicate.

The plan's order is "my roster first, then the partner, then the lowest id". With that order, a player the partner started that week would show on my side as `BENCHED`, held by me. That is a second implementation of one rule that disagrees with the first.

**Recommended change.**
- Use starter-wins and never sum across rows. Make `OwnershipTimeline`'s holding rule package-visible static and call it, rather than writing a new one.
- Fall back to the plan's order only when nobody started him.
- Add a pure test using the 2025 week-1 fixture.
- Strike "should not happen" from R2.

### F5 (SHOULD, VERIFIED) - "A 0 with game rows is a real zero" is wrong in a lock-in league, and NO_GAME means "didn't play"

**What's wrong, part 1: unflagged zeros.** In NBA 2026 (league 1), 13 started player-weeks are credited 0.
- All 13 have 1-3 `player_game` rows that week.
- In every case his team played after his last played game. Examples: Donovan Mitchell week 4, last played 11-13, team's last game 11-14; Isaiah Hartenstein week 8, 12-10 vs 12-13.
- So Sleeper's last-game default landed on a game he sat.
- On the bench, 61 of 226 zero credits also have game rows.

R5 leaves these unflagged as real zeros. That breaks SC-004, and the spec's own example is Embiid, the archetypal player who sits games.

**What's wrong, part 2: what `NO_GAME` means.** `player_game` stores only games played: 0 of 8,171 NBA 2026 player rows have zero minutes. So "credit 0 and no row" means "didn't play a game" (injured or rested), not "his team had no game".

**Recommended change.**
- Keep the stored number, but use two distinct flags:
  - `NO_GAME_PLAYED`: credit 0, no rows. Text: "didn't play".
  - `SAT_CREDITED_GAME`: credit 0, rows exist. Text: "0: sat out his team's last game; played N games".
- Before flagging `NO_GAME_PLAYED`, check that the week's games are in `player_game` (team `TEAM_*` rows exist for that week). Otherwise an ingest lag reads as an absence.
- Add a pure test for each flag.

### F6 (SHOULD, VERIFIED measurement; the rule needs Allan) - Weeks where a traded player was already on the receiving side

**What's wrong.** US3.2 counts "the credit from whichever team held him". Two cases make that a double count:
- A get player held by **me** in week w: his credit is already in my real score. Counting it as a gain adds points I had anyway.
- A give player held by the **partner** in week w: counting it as a loss subtracts points I never had.

The plan's `OTHER_TEAM` treats "me" as just another team. This is the hypothetical version of spec 033's ALREADY_HELD, which R2 dismisses.

It is not rare. In NBA 2026, 31 of the 190 currently rostered players appear in some other roster's `players_points` in at least one stored week (106 player-weeks). In a league with 436 free-agent adds in 8 weeks, a partner's player is often someone Allan streamed earlier.

**Recommended change.** Either count 0 for such cells with flags `ALREADY_YOURS` / `ALREADY_THEIRS`, or keep the credit and flag it distinctly so the total can be read. This changes numbers, so it goes to Allan. The plan's recommendation should be the 0 + flag version.

### F7 (SHOULD, VERIFIED code; edge not present locally) - Holder inference needs every roster's row, not just mine

**What's wrong.**
- The plan marks a week MISSING only when **my** row is missing or `{}`. If the partner's row (or a third team's) is missing, his players have no holder and read as `FREE_AGENT`, credited 0. That is a fabricated loss or gain.
- `roster_week_points.starters` is nullable (`\d roster_week_points`). A null would make every held player `BENCHED` and every week's pickups 0. The superlatives code excludes such weeks (`SeasonSuperlativesService.java:779-784`).

Locally there are no `{}` or null-starters rows today (VERIFIED), so this is an edge case. ESPN and old seasons are where it would bite.

**Recommended change.**
- A week counts only when every roster in `roster_season` has a non-`{}` row with non-null starters. Otherwise it is MISSING, with the reason named ("roster X has no stored breakdown").
- Add a pure test for each.

### F8 (SHOULD, VERIFIED) - Current season vs season-scoped links, and three files the plan omits

**Season scoping.**
- The plan loads "league (current season)" via `visibleLeague(sleeperId)`, which answers about whatever season the URL names (`LeagueMembership.java:187-191`).
- The rail's season-scoped rows link to `ctx.season.sleeperLeagueId` (`destinations.ts:325`, Roster Management). Power deliberately uses `ctx.lineage.current` (`:248`).
- A lab row "next to Roster Management" built the same way would open on a complete past season with end-of-season rosters, which "Not being built: past seasons" excludes.
- **Fix:** `href` from `ctx.lineage.current`. The backend refuses (`available=false`, a reason naming the season) when the row is complete or not the chain head.

**Required edits missing from the Source Code list** (each test fails without them):
- `web/src/destinations.ts`: a row plus a `DestinationKey` member. `destinations.test.ts` fails when App.tsx gains a league route without one (module javadoc, `:24-26`).
- `web/src/analytics.ts`: `LEAGUE_ROUTES` entry. `analytics.test.ts:236-268` compares App.tsx's routes with this table.
- `AccessControlMvcIT.java:130-133`: add `trade-lab/rosters` and `trade-lab?partner=1&give=a&get=b` to the 404 list (no header, blank header, stranger).

The rail label next to it is now "Bench points", not "Roster Management" (`destinations.ts`).

### F9 (SHOULD, VERIFIED) - Which weeks: partial NBA week, ordering, playoffs

**What's wrong.**
- **Partial week.** `ScoredWeeks.of` treats every stored week as final when the league has no POINTS fetch rows, "the cost: a pre-009 season still being played reads as final" (`ScoredWeeks.java:28-32, 62-63`). NBA stores the current week partial. `LockInService` guards this with `scorable(finalWeeks, complete, currentLeg)`, which drops `w >= leg` while live (`:654-657`). The plan doesn't, so a partial week could be counted.
- **Ordering.** `finalWeeks` is a `HashSet` (`:61-66`), not "ascending".
- **Playoffs.** Playoff weeks are stored for every roster (NBA 2025: 21 weeks × 12 rows, playoff week start 19). The spec says "every week of the season". Superlatives count the regular season only (`scoredWindow`, `SeasonSuperlativesService.java:292-301`).

**Recommended change.**
- Reuse `LockInService.scorable` (package-private static, same package) on top of `ScoredWeeks`, and sort.
- Decide on playoffs: either regular season only, matching superlatives, or include and label playoff rows. Say which in the spec.

### F10 (SHOULD, VERIFIED code; REASONED behaviour) - Order of 404 and 400

**What's wrong.**
- **Missing params.** With `@RequestParam` required, Spring rejects a request missing `partner`/`give`/`get` with 400 during argument binding, before the handler can call `visibleLeague`. A stranger, or a caller with no header, gets 400 instead of 404, which differs from every other league route (`AccessControlMvcIT.java:129-138`).
- **Order inside the handler.** The plan doesn't state it.

**Recommended change.**
- Declare the params `required = false`.
- In the handler, check `visibleLeague` first (404), then validate (400).
- The MVC IT should cover blank `X-Sleeper-User` as well as none and a stranger. The plan lists only "without header / non-member".

### F11 (SHOULD, VERIFIED docs) - Nullable totals, a field-name drift, floating-point sums

**Nullable totals.** The contract says a MISSING row's totals are null. The data model's `WeekRow` has `giveTotal, getTotal, net, running` as plain numbers, and the plan's nullable list (`myRosterId, lock, heldBy, reason, pickups`) omits them.
- **Fix:** `Double` in Java, `number | null` in `api.ts`, and mutable maps for those rows.

**Field-name drift.** The contract's intro lists `pickup` (singular) as nullable, but the body has a `pickups` list.

**Floating-point sums.** "Totals are sums of the rounded cells": summing 2-dp doubles still leaves binary residue. A total of `-1e-15` would read `TO_MAKE_UP` "0.00 to make up".
- **Fix:** round2 after every addition (or use `BigDecimal`), and take `direction` from the rounded total.
- Add an exact test that "even" really reads EVEN.

### F12 (NIT, VERIFIED) - IR players read as benched

Sleeper `/matchups` includes reserve (IR) players in `players`/`players_points` (fetched today):
- NBA 2026: every roster's IR players (2 each on 10 rosters, 1 on 2).
- NFL 2026: 5 rosters with an IR player.

So an IR player in a trade is flagged `BENCHED`. `roster_season.reserve` is NULL on every local row even though Sleeper has reserves, so per-week IR can't be told apart.

**Fix:** word the flag "not started (bench or IR)".

### F13 (NIT, REASONED) - ESPN leagues unspecified

`players_points` keys for unmatched ESPN players are `espn:<id>`. Names come from `externalNames` (`TradeVerdictService.java:79-83`). The lock gate refuses non-Sleeper leagues (`LockInService.java:630-633`).

**Fix:** state whether ESPN is in scope (names via external names, no locks, the pickup rule on ESPN transaction types) or gated through `LeagueAvailability`.

### F14 (NIT, VERIFIED) - Football zeros are unflagged

R5 limits `NO_GAME` to basketball. US3.3 and SC-004 aren't sport-limited, so an NFL bye week shows an unflagged 0. NFL 2026 has 20,178 `player_game` rows and a 272-game `sport_schedule` (VERIFIED), so a bye can be read from the schedule.

D/ST keys are team codes with no player rows. Don't flag those from `player_game`.

### F15 (NIT, VERIFIED) - Doc drift

**Spec assumption.** The spec says a pickup counts from "any earlier week, not only that week". Research R1 adopts the 6-week window and the preseason filter. Amend the spec in place.

**R6's repository call.** R6 resolves rosters via `RosterSeasonRepository.forLeague`, but `StandingRow` has no players. Use `rosterPlayers()` (`:229`, tolerant of a null roster) or `rosteredPlayers()` (`:198`, gives up on any null).

**Roster freshness.** Carry the minimum `players_fetched_at` so the picker can say "rosters as of …". Current rosters lag a trade made since the last refresh.

### F16 (NIT, REASONED) - Bench credit counted as a gain

Per US3.1, a benched incoming player's last-game-default credit is added to the get total. Those points never counted for anyone, so they inflate "gained".

**Fix:** keep the number per the spec, and add a line under the bottom line: "of which N came from weeks a player you'd get was on his manager's bench".

## To the parent session

**Count:** 3 BLOCKER (F1, F2, F3), 8 SHOULD (F4-F11), 5 NIT (F12-F16).

**Need Allan's decision (they change what the feature is):**
- **F3:** most streamers he locked and dropped aren't in the stored weeks, so the roster-spot cost isn't "the free agent I locked that week". Label it, infer it from game logs (FR-003 forbids re-locking), or use a replacement level.
- **F6:** whether a traded player's weeks already on the receiving side count 0 or are double-counted.

F2 only adds labels and doesn't change any number. The other findings fold into the plan with a dated "amended after review" note.
