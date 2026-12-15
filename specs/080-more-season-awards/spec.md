# Feature Specification: Four more season awards

**Feature Branch**: `080-more-season-awards`

**Created**: 2026-12-14

**Status**: Draft

**Input**: User description: "Four new season awards on the existing awards page, appended after the Trending Tony so existing cards keep their order: Fleeced (worst across its trades, from the spec 033 trade verdicts), Mr. Consistent / Boom-or-Bust (lowest and highest spread of weekly scores), Streakiest (longest win streak and longest losing streak, with the weeks), and Empty Seat (most starter slots left empty or filled by a player who did not play). Full standings and team drilldown where they apply. Both sports, regular season only, same season window. Honest empty states, hand-set and labelled floors, every award measured on the real leagues before its rules are settled. Weekly awards and league voting are later, separate specs."

## Context

The awards page (season superlatives, specs 008, 010, 040, 051, 058) shows 14 season-to-date awards. Each one has:

- a card naming the holder or holders;
- "See all" full standings, which rank every roster;
- a click-through from a team row to that team's players, wherever an award has player contributions.

Every card uses the same regular-season window, so no two cards on the page can disagree about which weeks count. The four awards here are added on the same terms. Two of them are pairs, so this spec adds **six cards**.

The data behind each award already exists:

- the trade verdicts from spec 033: realized started points per side of each trade;
- the weekly scores and head-to-head results the other cards already read;
- each week's stored starter list (an empty slot is stored as one) and the games-played records the Joel Embiid Award already uses.

The open question for each award is which rules make it honest on thin data, not whether the data exists. That is why each one has to be measured before its rules are settled.

## Clarifications

> **Amended after planning and review (2026-12-14, plan.md):** A1 spreads empty below 4 weeks; A2 Empty Seat excludes per slot, not per week (FR-008); A3 Fleeced uses the regular-season window and completed weeks only, so SC-003 compares against the verdict engine on that window and is exact; A4 Fleeced's drilldown is per traded player and its Players view is hidden; F3 below. US4 #4's "shown in the drilldown" now means the team's standings note and detail, not a player row (F4).

### Session 2026-12-14

- Q: Do trades with only FAAB or an unconverted future pick on one side count toward Fleeced? → A: Yes (plan-review F3, decided 2026-12-14): FAAB and picks that haven't become a player count as zero points; a trade with no player on either side counts nothing.
- Q: How is the spread of weekly scores measured for Mr. Consistent / Boom-or-Bust? → A: Relative to the team's own average (coefficient of variation), not raw points; raw is measured alongside for comparison only (FR-006).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Streakiest: the longest win and losing streaks (Priority: P1)

A league-mate opens the awards page and sees two new cards. **Heater** names the team with the season's longest run of consecutive head-to-head wins. **Ice Cold** names the team with the longest run of consecutive losses. Each card states the length of the run and the weeks it covered, for example "6 straight, weeks 3–8". "See all" ranks every team by its longest run of each kind.

**Why this priority**: It is the simplest to read, it needs nothing beyond results the page already holds, and it carries the least risk of crowning noise.

**Independent Test**: Open the page for a league with a completed regular season. Check each card's holder and week span against the league's week-by-week results.

**Acceptance Scenarios**:

1. **Given** a team won weeks 3 through 8 and no team has a longer run, **When** the page loads, **Then** Heater names that team with "6 straight, weeks 3–8".
2. **Given** two teams share the longest losing run, **When** the page loads, **Then** Ice Cold names both, as other shared-holder cards do.
3. **Given** a team's current run is still going, **When** the page loads, **Then** the card says the run is active ("through week N, still going") rather than implying it ended.
4. **Given** a tied matchup inside a run, **When** streaks are computed, **Then** the tie ends both the win run and the losing run, and the card's help text says so.

---

### User Story 2 - Mr. Consistent and Boom-or-Bust (Priority: P2)

Two new cards rank how much each team's weekly score swings. **Mr. Consistent** has the smallest spread and **Boom-or-Bust** the largest. Each card shows the spread in plain words next to the number, for example "usually within ±12% of a 118-pt average". "See all" ranks every team.

**Why this priority**: It only needs weekly scores, which are already proven on this page. A spread needs a handful of weeks before it means anything, so it ships with a floor.

**Independent Test**: For one league, compute each team's spread of regular-season weekly scores by hand and compare it with the standings.

**Acceptance Scenarios**:

1. **Given** fewer scored regular-season weeks than the floor, **When** the page loads, **Then** both cards show their empty state, naming the floor and how many weeks have been scored.
2. **Given** enough weeks, **When** the page loads, **Then** Mr. Consistent names the team ranked lowest by the spread measure and Boom-or-Bust the team ranked highest. Each card states the measure used and its value.
3. **Given** a week that is excluded from the season window for any reason the page already applies, **When** spreads are computed, **Then** that week is excluded here too.

---

### User Story 3 - Empty Seat: lineup neglect (Priority: P2)

A new **Empty Seat** card names the team that started the most slots with nobody in them, or with a player who did not play that week (for example on a bye, or with zero games played). It is the counterpart to Most Bench Points: that card measures points left on the bench, and this one measures slots wasted in the lineup. The card states the count, for example "11 dead slots across 7 weeks". "See all" ranks every team, and clicking a team row lists each dead slot: the week, the player (or "empty"), and the reason.

**Why this priority**: It is the most fun of the four, and the data is stored. Defining "did not play" for past weeks in both sports is the riskiest rule, and it has to be measured before it is trusted.

**Independent Test**: For one team and one week, compare the counted dead slots with that week's stored starter list and the games-played records.

**Acceptance Scenarios**:

1. **Given** a stored starter list with an empty slot, **When** the page loads, **Then** that slot counts once for that team and week, with the reason "empty".
2. **Given** an NFL starter whose team was on bye that week, **When** the page loads, **Then** that slot counts, with the reason "bye".
3. **Given** an NBA starter with zero games played that week, **When** the page loads, **Then** that slot counts, with the reason "no games played". A starter who played at least one game does not count, even if he scored zero or negative points.
4. **Given** a starter who played and scored zero (for example an NFL kicker with no attempts), **When** the page loads, **Then** that slot does **not** count.
5. **Given** no team has any dead slot, **When** the page loads, **Then** the card shows its empty state and names nobody (the spec 010 rule: a value of zero crowns nobody).
6. **Given** a week where the games-played records for that sport and week are missing, **When** the page loads, **Then** that week is excluded from this award only, and the card's coverage note says how many weeks were excluded and why.

---

### User Story 4 - Fleeced: the worst trader (Priority: P3)

A new **Fleeced** card names the team that came out furthest behind across all of its trades this season. A team's trade balance is the sum, over every trade it was part of, of:

- the realized started points the players it received scored for it,
- minus the realized started points the players it gave away scored for their new teams.

That is the same arithmetic spec 033 uses for each trade's verdict. The card states the deficit and the number of trades, for example "−84.2 pts across 3 trades". "See all" ranks every team that made a trade. Clicking a team row lists its trades, each with that trade's margin from the team's side.

**Why this priority**: It depends on the trade verdicts, so it inherits their edge cases (picks, FAAB, multi-team trades, trades still in progress). Many teams make few or no trades, so thin data is a real risk here.

**Independent Test**: For one league, add up the per-trade margins on the existing trade verdicts page for one team and compare the sum with that team's Fleeced value.

**Acceptance Scenarios**:

1. **Given** a team made two trades, losing one by 50 started points and winning one by 10, **When** the page loads, **Then** its trade balance is −40 across 2 trades.
2. **Given** a team made no trades, **When** "See all" opens, **Then** that team is listed unranked with "no trades".
3. **Given** no team has a negative trade balance, **When** the page loads, **Then** the card shows its empty state and names nobody.
4. **Given** a trade whose verdict is not yet counted (for example made in the latest week), **When** the page loads, **Then** that trade adds nothing to the balance and is shown as "not counted yet" in the drilldown. It never counts as zero.
5. **Given** a trade with draft picks or FAAB on one side, **When** the balance is computed, **Then** only realized started points count. A pick counts only through the player it became, if any, exactly as on the trade verdicts page, and the help text says so.

---

### Edge Cases

- **A season with no scored weeks yet**: every new card shows the same early-season empty state as the existing cards.
- **Early season**: Mr. Consistent, Boom-or-Bust, Empty Seat and Fleeced join the set the page already marks as "mostly noise" early in the season. Heater and Ice Cold do not, because a streak is a fact, not an estimate.
- **Orphaned rosters** (no manager): they are included in every ranking, as spec 010 settled.
- **Multi-team trades**: a team's margin in a trade is its own side against what it gave up, using the per-side totals the verdicts already compute.
- **Basketball weeks**: one matchup per week, so a streak counts matchups. Spreads use credited weekly scores. Empty Seat uses zero games played that week, the same rule the Joel Embiid Award settled in spec 040.
- **Commissioner score overrides** (spec 057): wherever an existing card reads the official week score, the new cards read the same score.
- **Past seasons**: every new card works for any completed season whose data is stored. Where the data needed is missing for a past season (for example the games-played records), the card says it is unavailable for that season rather than showing a partial number as if it were whole.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The awards page MUST show six new cards, in this order and after every existing card: Heater, Ice Cold, Mr. Consistent, Boom-or-Bust, Empty Seat, Fleeced. Existing cards keep their order.
- **FR-002**: Every new card MUST use the page's single regular-season window, the same weeks every other card on the page uses, including commissioner score overrides. *(Amended 2026-12-14: see the amendment note under Clarifications and plan.md.)*
- **FR-003**: Every new card MUST have "See all" full standings that rank every roster in the season, orphaned rosters included. A roster that cannot be ranked is listed unranked with a plain reason ("no trades", "only N weeks").
- **FR-004**: Empty Seat and Fleeced MUST support the click-through from a team row to its contributions: dead slots for Empty Seat, trades for Fleeced. The team's listed contributions MUST add up exactly to its value. *(Amended 2026-12-14: see the amendment note under Clarifications and plan.md.)*
- **FR-005**: Heater and Ice Cold MUST state the run's length and the weeks it covered, and MUST say when a run is still active. A tie ends both kinds of run. Equal longest runs share the card.
- **FR-006**: Mr. Consistent and Boom-or-Bust MUST rank teams by the spread of their regular-season weekly scores. They MUST name nobody until the season has at least a hand-set minimum number of scored weeks, and that floor MUST be labelled as hand-set where the empty state names it. The spread measure is the spread relative to the team's own average weekly score (standard deviation divided by the mean, the coefficient of variation), so a team's scoring level does not decide which card it lands on. The card states it as a percentage, for example "±13% week to week", next to the team's average. The raw spread in points is also measured and recorded in the research notes for comparison (clarified 2026-12-14: Allan chose relative over raw).
- **FR-007**: Empty Seat MUST count, for each team and each regular-season week, the starting slots that were empty, or held by a player who did not play that week. "Did not play" means the player's team had no game that week, or the player is recorded with zero games played that week. Scoring zero points is not the test. Each counted slot MUST carry its reason.
- **FR-008**: Empty Seat MUST exclude, and say it excluded, any week whose games-played records are missing for that sport. A missing record MUST NOT count as "did not play". *(Amended 2026-12-14: see the amendment note under Clarifications and plan.md.)*
- **FR-009**: Fleeced MUST compute each team's trade balance from the trade verdicts' own per-side realized started totals, so that one team's per-trade margins on this page match the trade verdicts page exactly. Trades not yet counted contribute nothing and are shown as such. *(Amended 2026-12-14: see the amendment note under Clarifications and plan.md.)*
- **FR-010**: Empty Seat and Fleeced MUST name nobody when the best value crowns nobody (zero dead slots, or no negative trade balance), following the spec 010 rule for Waiver Wire Warrior and the Joel Embiid Award.
- **FR-011**: Each card MUST have help text that says in plain words what is counted, what is not (ties, picks, zero-point starters who played), and any hand-set floor.
- **FR-012**: The new cards MUST work for both sports and for every stored season. Where a season lacks the data a card needs, the card MUST say it is unavailable for that season instead of showing a partial value.
- **FR-013**: Before any rule above is treated as settled, each award MUST be measured on the real leagues ("(Foot) Ball Knowers" NFL 2025/2026 and "Ball Knowers" NBA 2025/2026). The measured holders and values are recorded in the feature's research notes. A floor or rule that the measurement shows crowning noise MUST be brought back to Allan rather than quietly tuned.

### Key Entities

- **Streak**: a team, its kind (win or loss), its length in matchups, its first and last week, and whether it is still active.
- **Score spread**: a team, its number of scored weeks, its average weekly score, and its spread value under the chosen measure.
- **Dead slot**: a team, a week, a slot, the player (or none), and the reason (empty, bye, no games played).
- **Trade balance**: a team, its counted trades, each trade's margin from the team's side, and the sum of those margins.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On each of the four real league-seasons, every new card's rank-1 holder matches its "See all" rank 1, with 0 mismatches.
- **SC-002**: For every team in Empty Seat and Fleeced, the drilldown's listed contributions add up exactly to the team's value, with 0 mismatches.
- **SC-003**: For every team in Fleeced, each per-trade margin equals the same trade's margin on the trade verdicts page, with 0 mismatches. *(Amended 2026-12-14: see the amendment note under Clarifications and plan.md.)*
- **SC-004**: For one hand-checked team per sport, the Heater and Ice Cold runs and the week spans match the week-by-week results exactly.
- **SC-005**: Every existing card's holders and values are identical before and after this change, on all four real league-seasons.
- **SC-006**: A league-mate can tell what each new card counts from the card and its help text alone, without opening the standings. The copy-editor pass checks this.

## Assumptions

- Streaks count head-to-head matchup results only. A league's median win (spec 054 what-if) is not a matchup result and does not count.
- A tie ends both a win run and a losing run. Ties are rare in both sports, and treating them as neither keeps the rule simple to state.
- Trade balance uses only realized started points, as spec 033 does. Bench points, projections and trade values are out of scope.
- "Did not play" for past weeks relies on schedules and games-played records, not injury tags: a tag is a live status, and the page cannot honestly reconstruct it for a past week. Status captures from spec 008 exist only from their ship date onward, so they are not the test either.
- Hand-set floors live beside the existing ones (Jabari's 2-add floor, the Trending Tony's 5-judged floor) and are labelled the same way.
- Weekly awards and league voting on awards are out of scope here. Each is planned as its own later spec.
