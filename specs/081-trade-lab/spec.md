# Feature Specification: Trade lab (week-by-week trade check)

**Feature Branch**: `081-trade-lab`

**Created**: 2026-12-14

**Status**: Planned; amended after adversarial plan review (2026-12-14, `plan-review.md`)

**Input**: User description: "When looking for trades I want to go on a week by week basis on the players I'm
trading away vs trading for. If I'm trading Shai for Embiid and Davion Mitchell I want to see what locks that
manager did, to see how many more points I get / need to make up for this trade. So in this case Shai vs a
waiver wire agent that I wouldn't need to pick up." Follow-up answers (2026-12-14): the roster spot a 2-for-1
costs is valued at "the free agent I locked that week but have picked up"; incoming players use their
manager's actual credit; season to date only, no projection.

## Context

Ball Knowers already judges trades that **happened** (spec 033, trade verdicts): realized started points per side,
week by week, from the stored weekly credit. Nothing answers the question a manager asks **before** a trade:
"had this deal been in place all season, would I be up or down, and by how much?"

In the lock-in basketball leagues this matters more than a season average can show. A starter is credited one game
a week, the one his manager locked (or the last game by default, spec 044). So a player's weekly number is partly
his manager's decision. The user wants that decision kept: the players he would get are counted exactly as their
current manager was credited, and the player he would give is counted exactly as he himself was credited.

A two-for-one also costs a roster spot. In these leagues that spot is the streaming slot: a free agent picked up
and locked for the week. Its value is real points the trade would take away, so it belongs on the give side.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Week-by-week check of a trade I'm considering (Priority: P1)

A league member picks his own team, the trade partner, the players he would give and the players he would get. The
page shows one row per week already played this season: what the give side scored, what the get side scored, the
net for that week and the running total. A single line at the bottom says how many points the trade would have
gained him so far, or how many he would need to make up.

**Why this priority**: this is the whole feature. Without it there is nothing.

**Independent Test**: in a league with played weeks, choose Shai Gilgeous-Alexander (own team) for Joel Embiid +
Davion Mitchell (partner). Every week's give and get number equals the credited points those players have in that
week's stored weekly results, and the bottom line equals the sum of the per-week nets.

**Acceptance Scenarios**:

1. **Given** a season with 8 played weeks, **When** the user picks a 1-for-2 trade, **Then** 8 rows appear, each
   with give points, get points, net and running total, and the final running total equals the bottom line.
2. **Given** an incoming player was started and locked by his manager in week 3, **When** the table is shown,
   **Then** week 3's get number for him is that manager's credited points, not his best or average game.
3. **Given** the trade is positive overall, **Then** the bottom line reads as points gained; **given** negative,
   **then** it reads as points to make up. Zero reads as even.
4. **Given** any trade, **Then** the page states that it adds up credited points and does not re-pick the user's
   lineup (whether an incoming player would have started for him is not modelled).

---

### User Story 2 - The roster spot a two-for-one costs (Priority: P1)

When the user would receive more players than he gives, each extra player costs one roster spot. For every week,
the give side includes the free agent(s) he actually picked up and started that week, named, so the cost of the
lost spot is visible and checkable.

**Why this priority**: the user's own framing of the question ("Shai vs a waiver wire agent I wouldn't need to
pick up"). Without it a 1-for-2 trade always looks better than it is.

**Independent Test**: for a week where the user's roster started one waiver/free-agent pickup, the give side shows
that player's name and his credited points for that week, added to Shai's.

**Acceptance Scenarios**:

1. **Given** a 1-for-2 trade and a week where the user started one pickup, **Then** that week's give side is
   Shai's credit plus the pickup's credit, and the pickup is named in the row.
2. **Given** several pickups started that week, **Then** the lowest-credited one is used (the spot the user would
   most plausibly give up), and it is named.
3. **Given** no pickup started that week, **Then** the roster-spot cost is 0 and the row is flagged as "no
   pickup that week".
4. **Given** pickups made that week that are not in Sleeper's stored weekly breakdown (added and dropped
   before the week closed), **Then** the row says how many pickups were made vs how many are visible, and only the
   visible ones can be counted.
5. **Given** a 1-for-3 trade (two spots lost), **Then** the two lowest-credited started pickups are used, and any
   missing ones count 0 and are flagged.
6. **Given** the user would receive fewer players than he gives, **Then** no roster-spot cost or credit is added,
   and the page says the freed spot is not valued.

---

### User Story 3 - Flags that say where a number may not transfer (Priority: P2)

Some weeks' numbers would plausibly have been different on the user's team. The page marks them instead of
hiding them.

**Why this priority**: the project's rule that a number must not look more certain than it is. The totals are
still shown; the flags tell the reader which weeks to discount.

**Independent Test**: a week where the partner benched Embiid shows Embiid's number flagged "benched: last-game
default", and a week Embiid was on neither team shows him flagged with the team he was on (or "free agent").

**Acceptance Scenarios**:

1. **Given** an incoming player was on his manager's bench that week, **Then** his number is that week's stored
   credit (the last-game default) and it is flagged "benched".
2. **Given** a player in the trade was on a different team that week (acquired mid-season), **Then** his number is
   the credit from whichever team held him, flagged with that team's name; **given** he was on no team, **then**
   his number is 0, flagged "free agent".
3. **Given** a player credited 0, **Then** the cell says why: "didn't play" (no game played that week, games
   ingested) or "sat his team's last game" (he played earlier games but the credited game was one he sat).
4. **Given** a player I'd get was already on **my** team that week (or one I'd give was on the partner's),
   **Then** he counts 0 that week, flagged "already yours" / "already theirs".

> **Amended after review (2026-12-14, plan-review F5/F6/F12):** US3.3 originally said a 0 is "no game"; measured,
> every started 0 in NBA 2026 had played that week and sat the defaulted last game, so the flags now say which.
> Scenario 4 is Allan's decision on F6 (count 0, flag). "Benched" is worded "not started (bench or IR)", because
> IR players are in Sleeper's weekly breakdown too.

---

### Edge Cases

- **No played weeks yet** (preseason or week 1 not final): the page says there is nothing to compare yet, rather
  than showing an empty table with a 0 bottom line.
- **The current week in progress**: excluded; only weeks with final results count, and the page says through
  which week it counts.
- **Same player picked on both sides, or a player not on the chosen team**: not selectable; give players come
  only from the user's current roster, get players only from the partner's current roster.
- **A pickup who is himself in the trade**: he counts once, as a traded player, never also as the roster-spot cost.
- **Weeks the user's own roster data is missing** (*amended after review 2026-12-14: any roster's data, see
  FR-013*) for a week (ingest gap): the row says data is missing and is left
  out of the total, and the bottom line says how many weeks it covers.
- **Football league**: the same weekly credit exists, so the comparison works; lock wording ("benched: last-game
  default") is shown only for basketball lock-in leagues.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Users MUST be able to choose, within one league and season, their own team, one trade partner, one
  or more players to give (from their own current roster) and one or more players to get (from the partner's
  current roster).
- **FR-002**: For every week of the season with final results, the system MUST show give points, get points,
  the week's net (get minus give) and the running total.
- **FR-003**: A player's weekly number MUST be the credited points stored for him on the team that held him that
  week, unchanged: no re-locking, no best game, no average.
- **FR-004**: When get-count exceeds give-count by k, each week's give side MUST add the k lowest-credited
  players who were started on the user's team in that week's stored breakdown and count as a pickup under the
  Waiver Wire Warrior rule (waiver/free-agent arrival, not preseason, within 6 weeks), each named; missing ones
  count 0 and are flagged. Each row MUST state how many pickups the user made that week and how many are visible
  in the stored breakdown.

  > **Amended after review (2026-12-14, plan-review F3, Allan's decision):** the stored week is an end-of-week
  > snapshot; streamers added and dropped mid-week are mostly absent (NBA 2026: 7 of 219 same-week add-then-drop
  > pickups present). Allan chose "stored only, labelled" over inferring from game logs or a replacement level.
  > The roster-spot cost therefore usually **understates** the spot, and the page says so.
- **FR-005**: A player in the trade MUST NOT also count as a roster-spot pickup.
- **FR-006**: Weeks where an incoming or outgoing player was benched, on another team, on no team, or had no game
  MUST carry a visible flag naming which, next to that player's number.
- **FR-007**: The page MUST end in one line stating the total and its direction ("+N points gained so far" /
  "N points to make up so far" / "even"), with the number of weeks it covers.
- **FR-008**: The page MUST state that it sums credited points and does not re-pick the user's lineup.
- **FR-009**: Only weeks already final MUST be counted; no projection of remaining weeks is shown.
- **FR-010**: The check MUST be available to anyone who can already see the league's rosters and weekly results,
  and to no one else; it changes no data and saves nothing.
- **FR-011**: Every per-week number MUST be reproducible from the stored per-player weekly breakdown, so a reader
  can check any cell. Where the team's official score for that week differs from the sum of those per-player
  credits, the row MUST say so with both numbers.

  > **Amended after review (2026-12-14, plan-review F2):** the per-player credits come from Sleeper's public weekly
  > feed, which for NBA 2026 ran ~8% below official and showed some locks late (`claude/nba-2026-score-drift.md`).
  > Team totals are corrected elsewhere; per-player credits never are. The page labels this rather than hiding it.
- **FR-012**: Only regular-season weeks of the league's **current** season count; a finished season or a past
  season's league gets "not available" with the reason. Sleeper leagues only in this version; ESPN leagues get
  "not available". (Amended after review 2026-12-14, F8/F9/F13.)
- **FR-013**: A week counts only if every roster has a stored breakdown with a starting lineup; otherwise it is
  shown as missing, naming which team's data is absent, and left out of the totals. (Amended after review, F7.)
- **FR-014**: In a lock-in league, a cell MUST say when the holder provably locked an earlier game (with that game's
  date and the week's last-game points), and the page MUST say that a lock on the last game cannot be told apart
  from riding it out. Weeks with no lock data say so rather than reading as "no lock". (Amended after review, F1.)
- **FR-015**: The bottom line MUST also say how much of the get side came from weeks an incoming player was not
  started by his manager. (Amended after review, F16.)

### Key Entities

- **Trade proposal**: one league-season, the user's team, the partner team, give players, get players. Not stored.
- **Week row**: week number; per player: credited points, the team that held him, a flag; roster-spot pickups
  used (names and points); give total, get total, net, running total.
- **Summary**: final running total, its direction, weeks counted, weeks skipped for missing data.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For the Shai → Embiid + Mitchell example in the real NBA league, every per-week player number matches
  that player's stored weekly credit for that week (checked against the database for every played week), and the
  bottom line equals the sum of the nets.
- **SC-002**: In every week where the user started at least one pickup, the named roster-spot pickup is the
  lowest-credited one started that week (checked against the database for every played week).
- **SC-003**: A user can go from opening the page to reading the bottom line for a chosen trade in under 30
  seconds, with no more than one selection per player.
- **SC-004**: Every week whose number came from a bench default, another team, no team or no game carries a flag;
  zero unflagged cases in a sweep of the example trade's weeks.

## Assumptions

- ~~"A free agent I picked up and locked that week" is read as: a player started on the user's team that week who
  came onto it by a waiver or free-agent add (any earlier week, not only that week).~~ **Amended after review
  (2026-12-14, F15/F3):** read as the Waiver Wire Warrior rule (6-week window, preseason adds excluded), limited to
  what the stored weekly breakdown shows (FR-004).
- The partner is a single team; three-team trades are out of scope.
- Players are chosen from current rosters; weeks when they were elsewhere are covered by FR-006's flags.
- Draft picks and FAAB are not part of a proposal here (spec 033 handles them for completed trades).
- The page lives inside the league site next to the existing transactions/trades material; exact placement is a
  plan decision.
- No new stored data is needed: weekly credit per player, starters per week and pickup transactions are already
  ingested (to be verified by the plan, not assumed).

## Not being built

- A projection of the rest of the season (Allan, 2026-12-14: season to date only).
- Lineup re-optimisation (would an incoming player have started for the user): stated on the page instead.
- A verdict or trade value chart: the page shows points, not "accept/decline".
- Saving or sharing proposals.
