# Bugs found, and what would have caught them

Kept because each one is a *class* of mistake, not a one-off, and the same classes
will recur in this codebase.

## 1. `valueDelta` had its sign inverted

`(boardPosition - pickNo)` instead of `(pickNo - boardPosition)`. The engine
preferred the **worst** available player at every pick.

**Every structural test passed.** All 210 picks made, no player drafted twice,
kickers correctly gated to round 13, softmax distribution correct to three decimals,
completed picks replayed exactly. None of them asserted that *good players go first*.

Caught by running a draft at temperature 0 and looking at the 1.01 pick, which came
back as the last man on the board.

**The class:** invariant tests verify structure, not direction. A model can be
perfectly well-formed and pointed backwards. Any scoring change needs at least one
assertion about *preference ordering* — `theModalBoardStartsWithTheBestPlayerAndStaysNearTheTop`
and `aPlayerWhoFellPastHisBoardSlotIsValueAndReachingIsNot` exist for this. Keep them.

Note also that the design doc has the same inversion in its definition of
`reachBias`. The doc is wrong; the code is right. Do not "fix" the code to match.

## 2. `UPDATE ... FROM d JOIN s ON s.x = dp.x`

Postgres rejects referencing the UPDATE target from inside a JOIN's `ON` clause:
*"invalid reference to FROM-clause entry for table dp"*. Every board rebuild would
have failed at runtime. Fixed by comma-joining the FROM relations and moving all
predicates into `WHERE`.

**The class:** SQL that reads correctly and the database refuses. Not findable by
inspection, trivially findable by execution. Postgres is installed in the sandbox —
see `environment.md`. Run the SQL.

## 3. Predicted a failure that was not real

Flagged `make_interval(days => ?)` as likely to reject a bind parameter. It does not.
The guess went into a plan document and would have sent Allan looking for a
non-problem.

**The class:** asserting an untested hypothesis with the same confidence as a tested
one. If something is a guess, say "guess" — or spend the five minutes and find out.

## 4. Nearly shipped a coin flip

`LeagueRepository.upsert` bound a bare `String[]` to a `text[]` column, relying on
pgjdbc inferring the SQL type. That could not be tested here (no Maven). Rather than
document it as a risk, it was rewritten to use an explicit `createArrayOf` — nothing
left to infer.

**The class:** when a thing cannot be verified, prefer designing the uncertainty out
over documenting it. A caveat in a runbook is worse than a fix.

(Rewriting it introduced a second bug — `JdbcTemplate.execute` takes the SQL first,
not the callback — caught by reading the signature. Compile what you change.)

## 5. Declared something unverifiable too early

Told Allan the Spring layer could not be tested because Maven Central was blocked.
True as far as it went, but PostgreSQL 16, Node and npm were all sitting there
unused. He pushed back, and checking properly found bug #2 plus a clean frontend
build and 19 SSE-parser assertions.

**The class:** one failed check generalised into a capability claim. Enumerate what
is actually available before saying something cannot be done. `environment.md` now
records what works so this does not need rediscovering.

## Standing rule that came out of all five

Separate **verified** from **assumed** in every summary, and never let the second
borrow the tone of the first. `claude/verification-log.md` in the Claude project
exists to keep that split explicit across sessions.

## 6. The frontend displayed configured seats as unconfigured

`api.ts` types are hand-maintained and had gone stale: they carried no
`provenance`, `note` or `unpredictability` after those were added to the backend.
So `SeatList` branched on `picksScored === 0`, and a seat the user had explicitly
configured rendered as *"No history. Running the league-average model."*

Their input was displayed as an absence of input — the exact honesty failure
`Provenance` had been added to prevent, reintroduced one layer up.

**The class:** extra fields in a JSON response are silently ignored by TypeScript.
A stale hand-maintained type produces no error anywhere — not at build, not at
runtime — it just quietly renders the old behaviour. Any backend contract change
needs the matching edit in `web/src/api.ts` in the same commit.

**How it was found:** building the app against a mock API and screenshotting it in
headless Chromium. Invisible in source review and invisible to a passing
`tsc -b`. The recipe is in `environment.md`; use it after any UI change.

## 7. The predicted board showed one player at seven slots

Round one had Justin Jefferson as the "predicted" pick at seven different slots.
Not an arithmetic error: each cell was the most-voted player at that pick computed
independently, which is the correct *marginal* statistic and carries no
exclusivity constraint. But nobody reads a board that way, and it looks like
broken software rather than like a distribution.

Two different objects were being conflated:

- the **marginal mode per cell** — what was built
- the **single most likely board** — what a reader assumes they are looking at

Fixed in `BoardAssembler`: walk picks in order, assign each pick's highest-voted
player that is not already placed. The reported probability stays the assigned
player's own marginal share — reporting the modal player's share next to a
different player would be the worst of both worlds — and `isModal` marks cells
where the two diverge, which are exactly the least certain cells.

**The class:** a statistic can be correct and still be the wrong thing to show.
Check what the reader will assume a display means, not only whether the numbers
are right.

## 8. A lambda captured a reassigned local

`BoardAssembler` assigned `chosen` in a loop and then referenced it inside a
`stream().filter()`. Not effectively final; does not compile.

Trivial, but notable for *when* it was caught: the device bridge dropped
mid-edit, and reconstructing the file locally to test the algorithm surfaced a
compile error that would otherwise have reached Allan's first build. **Anything
written straight to the device without compiling somewhere is unverified**, no
matter how simple it looks. Copy it into `/home/claude/verify` and run `javac`.

## 9. `bootRun`'s first real call was a 500, on a bind type Java's compiler can't catch

`DraftRepository.upsert` bound `java.sql.Timestamp.from(startTime)` against
`Types.TIMESTAMP_WITH_TIMEZONE` for a `timestamptz` column. Compiles fine —
`setObject(int, Object, int)` takes `Object`. Fails at runtime, every time:
pgjdbc refuses to cast `java.sql.Timestamp` (no offset) to a WITH TIME ZONE
target. Fixed by binding `OffsetDateTime` instead, which pgjdbc accepts for
that SQL type.

**The class:** same as #4 (the `text[]` binding) — a JDBC bind where the Java
type and the declared `java.sql.Types` constant look compatible but aren't, and
nothing before actual execution catches it. Not findable by `javac`, not
findable by the `PREPARE`/`EXECUTE` recipe either unless the prepared value is
an actual timezone-bearing type — only running the real code path that
constructs the bind value surfaces it. This is also the first bug in the
project found by running the *Spring app itself* rather than an isolated piece
of it: the standalone-compile and real-Postgres recipes in `environment.md`
each verify half of this codepath, but `DraftRepository` is a `@Repository`
wired through `JdbcClient`, autoconfigured by Spring — nobody had run that glue
until `bootRun` did.

## 10. A guessed sanity-check band was wrong, and got corrected rather than chased

HANDOFF predicted round-1 modal probabilities in the 20–60% band, as a thing to
check before trusting a first real simulation. The actual run: 3.5%–8.8%,
consistently. Traced to the math, not a bug: `weights.yml`'s `adpScale: 12.0`
makes the score gap between adjacent top-of-board players tiny (a 3-pick ADP
gap is worth 0.25), and at `temperature: 1.0` a softmax over score gaps that
small is close to uniform among the whole top tier.

**The class:** distinct from #3 ("predicted a failure that was not real") in
the opposite direction — here the guess *was* wrong, confirmed by running it,
and the fix is not obvious (is T=1.0 miscalibrated, or is the board's top tier
genuinely this flat this year?). The move per project convention is not to
retune `weights.yml` to hit the number a previous session guessed — that would
be designing to match a guess, the exact failure mode this file exists to
avoid — but to record that the guess was checked and failed, name the two live
hypotheses, and leave the parameter change to whoever decides which hypothesis
is right. See HANDOFF's "First real simulation" section.

**Follow-up, same evening:** after building the FFC ADP source (below) and
re-running the same simulation on the improved board, the numbers didn't move.
That's useful — it isolates the flatness to the scoring math, not the board —
and it's a second instance of the same discipline: a plausible alternative
explanation existed (bad board) and got checked rather than assumed away.

## 11. `RestClient.body(Map.class)` refused a response that was valid JSON

Building the FFC ADP source (`claude/adp-sources.md`): FFC's API serves a
correct JSON body but declares `Content-Type: text/html; charset=utf-8`.
Confirmed with plain `curl -D -` first, so it's genuinely the server, not a
Spring quirk. Spring's content negotiation picks an `HttpMessageConverter` off
the declared content type, and none of the default ones parse JSON out of a
body marked `text/html`, so `.retrieve().body(Map.class)` threw on every call.

**The class:** trusting a header instead of the thing it describes. Same shape
as #4 and #9 — a value that *looks* like it constrains what's safe to do, and
doesn't. Fixed by fetching as `String` and parsing with Jackson directly,
sidestepping content-type negotiation entirely. Worth remembering for any
future external API this project pulls from directly: check the actual
`Content-Type` header with `curl -D -` before assuming `RestClient`'s defaults
will parse it, especially for anything that isn't a well-behaved documented
API (FFC's is neither documented nor obviously build-tested against Java
clients).

## 12. `Map.of("team", null)` — the workaround was worse than the null

`LeagueController.board()` serialized a player's team as
`String.valueOf(e.player().team())` instead of the field directly. Not a typo
— `Map.of()` throws `NullPointerException` on a null value, and a free agent
or retired player legitimately has a null team (Todd Gurley, still sitting in
Sleeper's static player dump and apparently still draftable in someone's mock,
surfaced this directly in the real board this session). `String.valueOf(null)`
doesn't throw, but it returns the four-character string `"null"`, which is
valid JSON and indistinguishable from a real team code to anything that isn't
specifically checking for it.

**The class:** the same as #6 (the frontend displaying configured seats as
unconfigured) one layer down — a workaround for a language/library constraint
that quietly changes what a field *means* rather than failing loudly. Fixed by
building the response with a mutable `LinkedHashMap` instead, which tolerates
nulls directly. Worth a general check: any other `Map.of(...)` in an API
response path that might carry a nullable field is worth the same look.

## 13. A team can draft one position 6+ times in a row, and it's real, not display

Allan noticed this by eye in the UI. Reproduced and quantified with a standalone
harness (1000 trials, real `DraftSimulator`, one seat, `T=1.0`): run-length
histogram `{1:6, 2:277, 3:417, 4:188, 5:80, 6:23, 7:5, 8:3, 9:1}` — about 3% of
trials hit a run of 6 or worse, worst observed was 9 straight WRs.

**First hypothesis, checked and ruled out:** that this was a `BoardAssembler`
display artifact like #7 (the marginal-mode-per-cell issue) rather than real
per-trial behavior. It is not — a single `T=0` deterministic trajectory alternates
positions normally (max run of 2), but real `T=1.0` per-trial roster construction
does produce long runs in the tail. Confirmed by instrumenting `DraftSimulator`'s
own scoring loop and replaying the worst seed with a printed candidate/score
breakdown at every pick.

**Root cause, from the actual numbers, not a guess:** `rosterNeed` *is* discounting
correctly — a 5th+ WR scores `need=0.150` (`benchFloor`) exactly as designed,
correctly below `need=1.000` for an empty RB/QB/TE slot. The problem is what it's
discounted *against*: at `candidatePool=30`, WR is often 12-13 of the 30 candidates
scored. Even with each individual WR pick unlikely under the softmax, the
*aggregate* probability mass of "some WR wins" stays non-trivial every single
pick, because there are so many of them competing. Over a long draft (up to 9
of a manager's own picks watched here), a run of unlucky-but-not-impossible draws
compounds. Seed 303's pick 67, for example: top candidate was a TE at score 0.910,
the best WR candidate scored 0.175 (`need=0.150` already applied) — individually a
longshot, but one of ~12 similarly-longshot WRs, and it won anyway.

**Not yet fixed — this is a modeling decision, not a bug fix, per the project's own
rule against silently retuning `weights.yml`.** Two candidate directions, neither
implemented:

- Lower `benchFloor` globally (blunt, touches every position's bench value, not
  just the pathological case).
- A stacking/diminishing term scoped to *count already rostered at this
  position*, independent of starting-slot math — so a team's 6th WR is worth
  measurably less than its 5th even though both are technically "bench," which
  `rosterNeed` alone can't currently express since it only asks "does this fill a
  starting slot," not "how many have I already taken."

See `claude/live-reveal-and-tendencies-ui.md`'s "Related" section for where this
is tracked next.

## 14. Manager tendencies could never have worked from a browser, and nothing caught it until a browser tried

`WebConfig.addCorsMappings` allowed `GET, POST, OPTIONS` only. `PUT
/api/managers/{id}/tendencies` and `DELETE /api/managers/{id}/tendencies` —
the only PUT/DELETE calls in the whole app — have existed since `76d661d`
(the tendencies feature itself). Every save and clear from an actual browser
origin was silently rejected by Spring's own CORS preflight before ever
reaching `ManagerController`: `403 Forbidden`, `"Invalid CORS request"`. The
endpoints worked flawlessly by every method this project used to verify them —
curl in this session, Postman per HANDOFF's own instructions — because neither
sends a CORS preflight. **This bug was invisible to every verification method
in this file except the one that actually drove it from a browser.**

Found by a verification-pipeline agent that ran a real simulation, opened the
real UI, and clicked "save" on a seat card, in a session where a coding agent
had just built the first-ever frontend consumer of these endpoints. The bug
predates that session's frontend work entirely — it was sitting there,
unreachable by design of how it had only ever been tested, since the tendencies
feature was born with no UI in front of it.

**The class:** an API that has genuinely never been called the way its real
client will call it isn't verified by that client's absence — it's untested in
exactly the dimension that matters. `claude/lessons.md` #5 already warned about
generalizing one failed check into a capability claim; this is the same lesson
about the *positive* case — passing every check available so far is not the
same as being correct, when none of the checks available so far exercised the
actual path. The general version: **"has no UI yet" is not the same claim as
"works," and shouldn't be allowed to quietly become one** just because nothing
has said otherwise. Fixed by adding `PUT, DELETE` to `allowedMethods`.

## 15. Three draft-night bugs that only exist in a state nothing had ever reached

Found by a review pass on 2026-09-02, hours before the first truly
`drafting`-status Sleeper draft this project has ever polled. None of the three
is reachable by any test, any curl, or any code path that had ever executed:

- **`Thread.sleep` inside the `try`.** `LiveDraftPoller.loop` slept as the last
  statement of the try block, so an exception out of `pollOnce` jumped straight
  past it. The failure isn't the missed sleep, it's what the missed sleep
  causes: an unthrottled retry loop trips Sleeper's rate limit, which is itself
  an exception, which sustains the loop. One transient 500 becomes a
  self-inflicted outage. It reads as correct in review because the sleep is
  visibly right there.
- **A "stop" condition that skipped the work it was stopping after.** The same
  poller returned on `status == "complete"` *before* fetching picks, so the last
  few picks of every draft — the ones made between the final `drafting` tick and
  the draft closing — were silently never ingested.
- **State captured once and held for the thread's whole life.** The poller's
  slot->manager map came off an immutable `DraftRow` read at `/track` time.
  Sleeper populates `draft_order` only when the commissioner sets the order, so
  the map persisted for a `pre_draft` league was *empty* and would have stayed
  empty all night. Every autopick (Sleeper leaves `picked_by` blank on those)
  would have landed unattributed, and all 14 seats would have simulated as
  league-average bots.

**The class:** correct-looking code whose bug exists only in a state the process
has never been in — a transient failure, a terminal transition, or a field that
starts null and fills in later. The useful test question is not "does this work"
but **"what does this do the first time it is wrong?"** Related to #14 from the
other side: a code path that has only ever run against `complete` drafts is not
verified for `drafting` ones, and the absence of a failure report is not
evidence.

**Corollary found while fixing them:** the obvious change-detector
(`derived.equals(stored)`) is a trap here, because the stored map comes back
from Jackson with `Integer` values while the derived one holds `Long`s.
`Integer.valueOf(5).equals(5L)` is `false`, so the "only write when it changed"
guard would have written every 10 seconds forever — the opposite of what it was
added for. Normalize before comparing, or skip the comparison: an UPDATE by
primary key is cheaper than the bug.

**And one from the same batch that isn't about liveness at all:**
`DraftSimulator.run` called `available.remove(e)` and ignored the return value.
A duplicate id in `startState` therefore made the removal a no-op while the
roster add on the next line still ran — the same player on a roster twice,
double-counted in `rosterNeed`. Same shape as #1: structurally valid, silently
wrong, and it surfaced only as an opaque downstream error message. **A
collection mutator that returns a boolean is telling you something; dropping it
is a decision, and it should be an explicit one.**

---

## 16. A second implementation of the pick order defaulted to plain snake — for the third time

Found while building NBA mock drafts (`claude/nba-mock-drafts.md`), by opening
the room in a browser. The board grid rendered the user's own highlighted picks
**in Bot 12's column** from round 3 on.

Nothing was wrong with either piece. `DraftBoard` takes a `reversalRound` prop
and computes cell pick numbers with it — that was itself the fix for the same
bug one round earlier (HANDOFF's "Three bugs the live pass found", where
`DraftBoard` had drawn plain snake from a literal `round % 2 === 1`).
`MockDraftView` simply never passed it, so it took the prop's default of `0`
while `myPicks`, computed on the backend, was reversal-aware. Two correct
implementations, one silent default between them.

**The class: an optional parameter that encodes a rule.** `reversalRound = 0`
reads like "no opinion" and means "plain snake" — a real, specific claim about
pick order. Every caller that omits it is asserting that claim without knowing
it. The same shape produced #6 (a football-shaped default nothing failed on) and
the `?sport=` default that wrote basketball notes onto football managers.

This is the third time the pick order has been re-implemented and defaulted
wrong, which says the problem is not carelessness but the shape:

- `DraftSlot.slot(pickNo, teams)` and `picksForSlot(slot, teams, rounds)` exist
  as plain-snake convenience overloads, and they are what a caller reaches for.
- **Before adding one, ask what the no-argument version silently asserts.** A
  convenience overload that guesses a *rule* is different from one that guesses
  a *value*.

**What caught it:** a browser, in about four seconds of looking. What did not:
379 backend tests and 211 frontend tests, including tests written that same hour
specifically about the reversal round — because they asserted the numbers
(`myPicks == [1, 24, 36, 37]`), and the numbers were right. The bug was in where
those numbers were *drawn*. **An assertion about data does not cover a layout
that reads the same data through a second path.**

**Found in the same pass, same lesson from the other end:** `buildState` loaded
the board with a hardcoded `Sport.NFL` on the one branch no test exercised —
the plain `GET`, which is every page load of the room. Create and pick both
passed a real `DraftContext` and behaved perfectly. A basketball draft room
offered Jahmyr Gibbs. **When you delete a guard, grep for what the guard was
making redundant**; three of the four hardcoded sports were found by reading,
and the fourth only by driving the thing.

---

## 17. A field the frontend shipped and the backend didn't took the whole site to a white page

2026-09-14, in production. The home screen of ballknowers.co rendered nothing at
all:

```
Uncaught TypeError: Cannot read properties of undefined (reading 'toUpperCase')
  at Array.map (<anonymous>)
```

`MockSessionSummary` gained a `sport` field, and the mock-drafts list rendered
`{m.sport.toUpperCase()}` on every row. Correct against the backend it was
written with. The frontend and backend are **separate Railway services that
deploy independently**, the frontend auto-deployed and the backend did not, and
for the whole window in between the list mapped over rows with no `sport` on
them. One absent string, one dead site — not a broken badge, the *entire page*,
because an exception in render unmounts the tree.

**The class: a wire contract that changes on both sides of an independent
deploy boundary.** The failure is not in either version. It is in the state
between them, which every rollout passes through and which nothing in the
repo's tests can reach, because tests only ever see both halves at the same
commit.

Worse, the risk *was* flagged before the push — as "deploy both services, or an
NBA mock's board will draw plain snake." That is the harmless direction, and
naming it created a false sense of having thought it through. The fatal
direction is the other one:

| rollout state | symptom |
|---|---|
| old frontend + new backend | extra JSON fields ignored; app fine |
| **new frontend + old backend** | **unguarded read of an absent field; white page** |

**The rule:** when a frontend starts reading a field a backend release adds,
that read must tolerate the field's absence until the backend release is
everywhere. Not forever, and not as a shrug about API contracts — for the
length of one rollout. Do it at the boundary the data enters (one
normalizer in `api.ts`), not at each of the N call sites that read it.

**Deploy order follows from the same asymmetry:** backend first, then frontend.
Additive backend fields are invisible to an old frontend; new frontend reads are
fatal against an old backend. If both are one push, the tolerance is what buys
the gap.

**What caught it:** Allan opening the site. Not 379 backend tests, not 211
frontend tests, not a typecheck — TypeScript believed the field was there,
because in the repo it *is*. `src/api.mockSport.test.ts` now pins the tolerance
using a response body copied verbatim from the old backend while it was still
serving.

## 18. A JDBC stream that nobody closed held a pool connection per request

**2026-09-23, spec 008.** `PlayerGameRepository.playersWithGames` returned
`.query(String.class).stream().collect(toSet())`. Spring's `JdbcClient` `stream()` holds its
connection until the `Stream` is closed, and `collect` doesn't close it. Every superlatives
request leaked one Hikari connection, and after 10 page loads the endpoint hung while
`/api/health` (no DB) still answered.

The method had been on `main` since spec 005 with **no callers**, so it was dead code until 008
called it. 650 green tests never saw the problem, because each makes one call. What found it was
reloading the real page a dozen times; `pg_stat_activity` then showed all 10 connections idle
after that exact query.

**The rule:** from `JdbcClient`, use `.list()` or `.set()`; use `.stream()` only inside
try-with-resources. The other `.stream()` sites in `store/` were all `.list().stream()`, which is
safe. A pool-sized repeat IT (`PlayerGameRepositoryConnectionLeakIT`: pool 3, 25 calls) fails on
the leaking form.

## 19. A lenient measurement script can hide the exact shape the code gets wrong

**2026-09-23, spec 008.** Research R9 measured Sleeper's per-week stats and wrote football down as
"one entry per week". The script that took the measurement did `e = v if isinstance(v, dict)
else v[0]`: it silently accepted both a bare object and a list. So the *difference*, that football
weeks are bare objects while basketball weeks are lists, never reached the research text. The
ingest, written from the text, cast every football week to a list. The first live run threw on all
315 NFL players, stored nothing, and reported 5,670 "unclassified" weeks.

**The rule:** when research records a data shape, write down the literal type the measurement saw,
not the meaning. A script that normalises its input is measuring the normaliser. The same feature
had a sibling: research R10's "regular contributor" denominator (*weeks he played*) became *weeks
rostered* in code, which silently dropped the award's namesake case. Research text and code
drifted apart and no test compared them. The review caught it by reading one against the other.

## 20. Fail-open on a missing identity is worse than no scoping at all

**2026-09-28 audit, fixed 2026-09-29.** Every scoping check in the app read `if the header is
blank, allow`: `LeagueMembership.canSee`, `canSeeManager`, `MockDraftService.mayUse`,
`OwnerSlot.mayActAsSlot`, and the draft and mock lists. Each was written with a reasonable
sentence ("the pre-identity contract; nothing that never signs in breaks"), and each was true on
the day it was written, because the header did not exist yet. Once the header did, the rule
inverted the incentive: **leaving the header off got more than signing in as a stranger.**
Measured on production, GET only: `/api/leagues/<id>/analysis` was 200 with no header and 404
with `X-Sleeper-User: 999999999999`; `/api/drafts` returned every league's drafts with no header
and `[]` with a stranger's. Locally the same rule let a header-less caller read and pick into
anyone's mock and write any seat's manual pick.

A missing identity is not a weaker identity, it is the *absence of a claim*, and the only safe
answer to no claim is nothing. A scoping scheme that fails open rewards opting out, so it is worse
than none: with no scoping nobody believes the data is private, and with fail-open scoping
everyone does while the one request shape an attacker needs (the empty one) is the most
permissive of all. The signed-in path had been tested thoroughly for years; nobody had a reason to
ask what the *unsigned* path returned, because every browser sent the header.

**What caught it:** the audit sending a request with no header and one with a wrong header and
diffing the answers. 800 green tests had never made that comparison, because each test named a
caller. Fixing it found the same class one layer over: five league routes
(`roster-management`, `transactions`, `expected-wins`, `forecast`, `weekly-report`) had **no
scoping at all**, header or not, and `/power/compute` labelled "commissioner" checked membership
only. The new `AccessControlMvcIT` loops every league route through no-header, blank-header and
stranger, so adding an unscoped route is a failing test.

**The rules:**
- **No identity means no access.** The operator's way around it is a separate, explicit,
  server-side secret (`ADMIN_TOKEN`), never "the caller left something out".
- **Test the absent input next to the wrong one.** For any gate, assert `null`, `""`, `"  "` and
  a stranger produce the same refusal.
- **A secret's blank value must fail closed.** `API_TOKEN` blank means *off* (the local-dev
  default) and `ADMIN_TOKEN` blank means *disabled*; the opposite polarity is deliberate and each
  has a test, because a blank secret that matches a blank header is the same bug wearing a
  different hat.

## 21. Ten cached Spring contexts starved Postgres, and the ITs SKIPPED instead of failing

**2026-09-29.** Adding two `@SpringBootTest` configurations (a MockMvc IT with mocked services and
one with `draftsim.admin.token=` overridden) took 74 integration tests from *run* to *skipped* and
left `BUILD` line reading fine. Each distinct configuration caches its own Spring context, each
context opens a Hikari pool of `DB_POOL_SIZE` (10) that stays open for the whole test JVM, and
Postgres's default `max_connections` is 100, so around ten cached contexts leave nothing for the
next IT's `@BeforeAll` `DriverManager.getConnection`. That assumption fails, and the class is
skipped with no message. Same shape as the "backend suite skips ITs silently" note, with a new
cause: it was not "Postgres is down", it was "Postgres is full".

**The rule:** after adding a `@SpringBootTest` variant, read the skipped count, not just the
build line. The test JVM now sets `spring.datasource.hikari.maximum-pool-size=3`
(`build.gradle.kts`), which leaves room for many more contexts.

## 22. An IT run applied a destructive migration to the shared dev database

**2026-09-29.** V25 (`manager_note_private`) deletes every existing manager note, because old
notes have no recorded author. It was meant to run on the next deploy. Instead, it ran the moment
the implementing agent ran its integration tests. The ITs boot Spring with Flyway against
`localhost:5433/draftsim`, the same database the dev servers and every other session on this
machine use.

The two local notes were gone before anyone had reviewed the migration. Nothing else broke. Flyway
ignores applied migrations newer than a branch's own (`*:future`), so a pre-V25 branch still booted
and passed `LeagueMembershipIT` with 0 skipped.

**The rule:**
- A migration that deletes or rewrites data is live on the shared dev DB as soon as its tests
  run, not when it merges.
- Before running the suite on such a branch, snapshot what it will touch:
  `pg_dump -t <table>`, or copy the rows you care about.
- Or point the ITs at a scratch database.

Review a destructive migration before its tests run, not after.

## 23. CPU-bound work on virtual threads starved every other request

**2026-09-29.** Tomcat runs request handlers on virtual threads (`spring.threads.virtual.enabled`),
and `MonteCarloRunner` started one virtual thread per iteration. That meant 5,000 CPU-bound tasks
that never yield, sharing the same few carrier threads as every request handler. While a sim ran,
unrelated requests queued behind it.

Measured locally on 12 cores, loading Expected wins:
- idle: 0.037 s;
- during a 5,000-iteration sim: 0.61 s;
- during a 20,000-iteration sim (the old cap, still what production accepts): 3.7 s.

It surfaced as a different bug. A "replace my run" request couldn't get a carrier back after its
own JDBC calls, so it reached the cancel only after the old run had finished. The lease logic was
correct, and every unit test passed, because none of them ran the runner and a request handler on
the same scheduler.

After moving iterations to a fixed platform-thread pool, one thread per core, the same page load
during a 5,000-iteration sim took 0.23 s, and replacement cancels the old run live (409 at 0.86 s).

**The rule:**
- Virtual threads are for blocking I/O, not CPU-bound fan-out.
- Heavy compute goes on a bounded platform pool.
- A test of cancellation or fairness has to put the heavy work and a request handler on the same
  scheduler, or it can't see this.

## 24. A lookup that silently drops its misses turns bad input into a plausible wrong answer

**2026-09-30, spec 012 (T023).**

**What happened.**
- Measuring the per-pick re-projection, the first runs sent a `startState` of 24 real picks exported with `psql` on Windows.
- Every sleeper id carried a trailing `\r`.
- `SimulationService.resolveStartState` looks each id up in `idsBySleeperId` and **skips any that miss**, so all 24 were dropped with no error and no log line.
- The engine then simulated the whole draft as if nothing had been picked.
- The response was a normal, well-formed 200: 500 iterations, 180 cells, sensible-looking timings.

**How it was caught.** Only by reading a number that should have been certain: pick 1, a locked
real pick, read **0.094** instead of **1.0**. The timings were off by that mistake too, since an
unlocked run simulates more picks.

**Why it matters beyond the script.** The app's own live tab builds `startState` from
`RealPick.player.sleeperId`, so it is not exposed today. Any future caller that passes ids from
anywhere else gets the same silent unlock. The DB-replay fallback has the same shape: it skips a
`draft_pick` row whose `player_id` is null.

**The rule:**
- When input maps through a lookup, a miss is either an error or a counted, logged event. It is never a silent `continue`, least of all when the missing entries change what the output means (locked vs. simulated).
- Before trusting a measurement, check one value whose answer you already know. Here, a locked pick must read 1.0.

## 25. Build agents re-derive the rule they were told already exists (spec 013, four times in one build)

Spec 013 was built by Sonnet coding agents, each given the tasks plus AGENTS.md's
"two implementations of one rule" warning. Four separate agents still wrote a
second copy of something:
- the 4-week "early" threshold, as a frontend constant on the Luck page, and again
  in `GradeChip` for a sentence;
- the Power page's hero-week rule, re-derived for League home, and already choosing
  the season differently (MEMBER entries vs all entries);
- the 860px phone breakpoint, a third JS copy beside AppShell's.

Each one passed its own tests. They were caught only because the parent session read every
diff with this one question in mind.

**The class:** an agent asked to *show* a number reaches for the nearest literal.
The fix is mechanical every time: the server sends the value (`early`,
`earlyThresholdWeeks`), or one exported function/hook is shared (`leagueVoteHero`,
`useNarrow`), plus a test that pins the single source (`SeasonWindowSingleSourceTest`,
`useNarrow.test.ts`). **When reviewing agent output, grep its diff for new numeric
literals and new `const X = <number>` declarations before reading anything else.**

## 26. A file written on Windows came back in two encodings at once

A build agent's edit left `AvailabilityPanel.tsx` with three lines saved as
Windows-1252 bytes inside an otherwise UTF-8 file. Type-check, all 885 tests and the
production build passed. The page showed "ADP 1�60" instead of "ADP 1–60", and a
broken tooltip separator. A whole-file `iconv -f cp1252` would have double-encoded the
lines that were already correct (the ▾/▴ arrows became "â–¾"); the repair had to be
per-line (decode UTF-8, fall back to cp1252 only for lines that fail).

**The class:** nothing in the toolchain checks source encoding. `web/src/sourceEncoding.test.ts`
now does (strict `TextDecoder('utf-8', { fatal: true })` over `src/**/*.{ts,tsx,css}`),
proven to fail on an injected 0x96 byte.

## 27. A guard test that reads `styles.css?raw` under Vitest passes against nothing

Vitest stubs CSS, so `import css from './styles.css?raw'` yields `""` in tests. The
first breakpoint-guard test asserted on that empty string. It *failed* (luckily the
assertion was `toContain`); written as `not.toContain` it would have passed forever.
Read the file from disk (`node:fs`, cwd = `web/`), and assert the content is non-trivial
(`css.length > 1000`) before asserting anything about it.

## 28. Rank-based display can manufacture certainty from nothing

League home said "You're 1st of 12 at 0-0" for an NBA league whose season hadn't
started: an `isMe` row exists, so its index was shown as a position. Same build:
an award block showed 2025's winner on the 2026 home with no year, because the
endpoint falls back a season. Unit tests passed for both. Both were found by reading the
rendered page for a league in an unusual state (pre-season, fallback season).
**Live checks need at least one league in each odd state**, not just the populated one.

## 29. "It falls out of the same rule for the other sport" is a claim, not a proof

Spec 014's plan inferred a football bye from "no game row, and his team is nobody's opponent this week",
and research R3 said basketball "has no byes, and that falls out of the same rule without a sport check."
Both halves were wrong. A basketball NIGHT is one date, and on most NBA nights only 12–20 of 30 teams play,
so every off-night would have read "Bye". In an unfinished football week, a team that simply hasn't
kicked off yet is also nobody's opponent, so week 1 would have said "Bye in Week 1". The unit tests passed,
because they encoded the same assumption. A cold bug-hunting review caught it with one SQL query
(distinct opponents per `game_date`).
**When a rule is called sport-agnostic, count the cases that make it true in each sport, against real
data, before writing it down.** And never infer an absence ("bye", "no game") from a period that isn't settled.
*Second instance, 2026-10-02:* spec 009's week-finality rule read `last_scored_leg` as "the week being
played", which was reasoned from NBA. In NFL it's the last completed week, so every NFL week was marked
final a full week late. One `curl` of the live league settings while a week was in progress showed it.

## 30. A "flaky" test that was a false claim passing on storage rounding

`RefreshControllerIT.aChainRunShowsRunningAtTheTopEvenWhenTheShownSeasonIsLoadedComplete` was
written off as intermittent in four specs in a row (010–014): "fails on base too, passes on
re-run". It was never flaky. It asserted that the 1998 page's `lastSuccessAt` moved after a
1999 refresh, but `chainBySleeperId` walks backwards, so 1998's chain is [1998] and 1999's success
can't reach it. It passed only when Postgres rounded `oldSuccess`'s sub-microsecond digits
(Windows `Instant.now()` has 100 ns ticks) **up** on storage, which made the stored "old" success
a few hundred ns later than the in-memory one. Truncating `oldSuccess` to `MICROS` made it fail 4 of 4.
Fixed 2026-10-02 by testing the page the fix was about: the newest season's id, with the resolver
showing an older played season. Mutation-checked: reverting either guarded behaviour fails it.
**A test that fails "sometimes" with no concurrency in the asserted value is a deterministic bug
plus a coin flip. Find the coin before re-running.** And compare timestamps that went through the
DB at the column's precision (`truncatedTo(MICROS)` for `timestamptz`), or `isAfter` can pass on rounding.

## 31. A guard test's javadoc is not its rule set

Spec 016 rewrote two user-facing strings and planned them against
`NoIngestHintsInMessagesTest`. The plan read the class javadoc, "fails if a string literal
contains `/api/ingest` or `POST /api/`", and wrote wording that avoided both. Both strings
still failed. `hasHint` has a second rule, added during live verification on 2026-09-28 and
documented only in an inline comment: any sentence-like literal (one with a space) that
uses the word "ingest" at all fails as developer jargon. The javadoc was never updated.
The fix was the text ("only has football projections"), not the scanner.
**When a guard test constrains what you're about to write, read its assertion code, not
its summary.** A guard that grows by accretion documents its first rule and enforces all
of them.

Same feature, same class of miss, one layer out: the plan's live checks assumed
`GET /analysis` and `POST /ingest/projections` were open locally. Since spec 013 / the
honour-system change, one needs a member's `X-Sleeper-User` (else 404, by design) and the
other `X-Admin-Token` (else 403, fail-closed when blank). A curl in a quickstart should
name the identity it runs as.

## 32. A baseline built from a draft's own picks is biased at its edges, and moving the edge doesn't fix it

Spec 018 judged each pick against "the picks around it". Three versions, each measured on
NBA and NFL 2025 after it looked right on paper:

1. **All positions, ±half a round.** It passed the pick-10-beats-picks-1–9 ordering test.
   On real data NFL 2025's top 5 steals were all late QBs (QB mean +94.9). It compared a QB
   with the WRs taken beside him. Caught by the adversarial plan review.
2. **Same-position neighbours, n each side, shifted inward at the ends.** Built and green, 20
   unit tests. On real data Jokić (#1) and Dončić (#2) were top-4 *steals*, and picks 1–6
   averaged +106.7. The first player at a position has only later, worse players to be
   compared with. Same-position windows span more picks, so the bias got bigger than in
   version 1, not smaller.
3. **Rank-matched** (k-th drafted vs. k-th best finisher): the bias flips. Pick 1 can at
   best break even, and the last 12 NBA picks averaged +227.

What shipped: a per-position least-squares fit `production ≈ a + b·ln(pick)`. Its residuals
sum to 0 within each position, so neither end is favoured by construction. Measured
edges: NBA picks 1–6 +14.7, last 12 +56.7; NFL picks 1–12 +0.9.

**For any "value vs. expectation" number, report the mean by draft region (first 6–12
picks, the middle, the last 12) and by position before believing it.** Ordering tests on
synthetic picks can't see an edge bias, because they don't have a sloped, skewed real
distribution. Two of these three rules passed every test written for them.

## 33. A test named for a rule can pass because the fixture happens not to need it

Spec 017's `sc003_2025HasThirtyTeams…AndNoExhibitionRows` asserted no All-Star rows on the real
2025 schedule, and passed. The grid had no exhibition rule at all. It passed because Sleeper
happened to mark 2025's All-Star game (STP/STR) `canceled`, so the postponed/canceled filter
dropped it by accident. The 2024 schedule, backfilled to production on 2026-10-07, marks its
All-Star final (CHK vs SHQ) `complete`, and the grid showed 32 teams.

**When a test's name claims a rule, check the fixture actually exercises that rule rather than
another one that happens to cover it, e.g. by switching the rule off and watching the test fail.**
One real season is one sample of how the source encodes an edge case; a second season can
encode it differently.

## 34. A source that encodes an edge case as ordinary data can only be caught against an outside count

Spec 022's hand check against Basketball Reference was meant to test formulas. It also found
that Jalen Brunson had 75 games where the NBA counts 74. Sleeper stores the NBA Cup final as an
ordinary regular-season game, with two real team codes and status `complete`, so no rule built
from Sleeper's own fields could flag it.

The data was internally consistent: NYK and SAS had 83 games, and every other team had 82. It took
an independent source's count to make 83 look wrong. It had already been feeding Trends (spec 019)
since that shipped. 2024's final (OKC vs MIL) was encoded the same way.

**When a feature counts things such as games, rows or players, compare a sample against an
outside source's count at least once, even if the outside source is only read by hand.** Then put
the result into the data rule explicitly. The fix here was a hand-maintained, labelled exclusion
list, because the source gives nothing to detect it from.

A related pattern from the same spec: a live check in the browser found six display defects that
1,123 passing unit tests had all asserted around. Examples were a percentage without makes and
attempts, and a rank described as "season total" when it was per game. Two of our own design docs
were also wrong, and a builder or reviewer caught each one: a percentile formula that could exceed
100, and a value labelled "per week" that was a season sum. Each correction is dated in place.

## 35. A fix for one component on a 0px container doesn't fix its siblings on the same container

Spec 012 (T042) found that at phone width `.board-stage` measures 0 px tall, so the pick card,
hung off the stage, landed below the fold. It was fixed by pinning the pick card to the viewport.
The **available-players sheet** was positioned against the same stage with `max-height: 46%`.
That resolved to 0 px, its content spilled out, and the board painted over it: every tap on a
chip or a player row hit a board cell instead. It had been like this in production since then.
Spec 023 found it only because its new Stats switch lived in that sheet and the 375 px check
tried to tap it. `elementFromPoint` at the button's centre returned a board cell.

**When a layout root cause is found and fixed for one component, list every other component
positioned against the same container and check each one at the same width.** The fix is one
line per component. The check is `elementFromPoint` at the control's centre, because a
screenshot of an overlapped control can look perfectly fine.

Two more from the same verification, both found by driving the real room and not by the 1,290
tests that passed before it:

- **A memoized-looking table can still re-render on every tick.** The room re-renders once a
  second for its "Live · Ns" clock. A 400-row table with no `memo` and with inline callbacks
  cost 18 long tasks (65–147 ms) per 10 seconds, against 0 for the view beside it. A
  `PerformanceObserver({type: 'longtask'})` sample, taken with the view open and then closed,
  is the check. Make sure the view really did switch before trusting the "closed" sample: the
  first one here was taken with a pick card covering the switch, so the click never landed.
- **A test harness that writes to the shared dev database changes other features' tests.** A
  synthetic `drafting` copy of the 2026 NBA draft made spec 022's IT skip ("the 2026 draft has
  been held"). The skip count went from 0 to 1 with no failure, which is exactly the signal
  that's easy to read past (memory: "Backend suite skips ITs silently"). Delete harness rows when
  the check is done, and re-run whatever skipped.

## 36. A threshold of "> 0" on a score with a floor filters nothing

Spec 024's first plan defined "fits an open slot" for mock auto-pick as
`SportRules.rosterNeed(candidate, lineup) > 0`. `rosterNeed` documents its range as
`[benchFloor, 1]`, and `benchFloor` is 0.15 in `config/weights.yml` for both sports. So `> 0`
was true for every player. The "need over ADP" step would have collapsed to plain ADP, and its
test could only have passed if it were written wrong. The adversarial plan review caught it by
reading the two implementations, before any code existed.

The fix compares against the floor read from config (`> benchFloor`), never a literal. It
also keeps the bots' hard gate (`isDraftable`) in front, so auto-pick can't take a kicker in
round 9. The guarding test was checked by flipping the rule back to `> 0` and seeing it fail
(exactly one test went red), then restoring it.

**Before thresholding a score, read the function's documented range and its early returns.
A floor, a clamp or a default turns "> 0" into "always". Prove the test can fail under the
wrong threshold, not just pass under the right one.**

Two more from the same build, both caught by running the code rather than by reading it:

- **A Java text block drops a line's trailing space.** A SQL fragment ending `... and` with a
  trailing space was concatenated into `andt.sleeper_draft_id`. Unit tests with a mocked
  repository could not see it; the real-Postgres IT failed on its first run (lessons #2's
  class). Put the separator at the start of the next fragment, or concatenate `" and "`
  explicitly, never rely on trailing whitespace in a text block.
- **Delete-then-insert "replace the whole list" needs a lock.** Two concurrent PUTs for the
  same owner and list both deleted, then both inserted, and the second hit the partial unique
  index with `DuplicateKeyException`, which surfaced as a 500.
  `pg_advisory_xact_lock(hashtext(owner || ':' || scope))` at the start of the transaction
  fixed it. The IT was checked by commenting the lock out and watching it fail.

## 37. `open(p, 'w').write(transform(s))` empties the file if the transform throws first

A spec 024 fix agent edited `AvailabilityPanel.tsx` with a Python one-liner in the
`open(p, 'w').write(...)` shape. On Windows, Python's default text encoding is cp1252. The new
content had a "ⓘ" in it, so encoding failed. `open(p, 'w')` had already truncated the file, and
the 0-byte result was left in the working tree. The file was uncommitted, and `git checkout`
would only have restored main's version, dropping three agents' worth of edits from this
feature.

Recovery was possible only because every edit was still in the session transcripts. Main's
version was replayed through the four scripts that had actually succeeded, in order, into a
scratch copy. The scratch copy was checked for the expected markers, then copied over the empty
file. `tsc` came back clean, and the suite gave 1,408/1,408, the last known count.

**Edit source files with the Edit tool, or in Python only through
`io.open(p, encoding='utf-8', newline='')`, building the whole new string before opening the
file for writing. A script that opens for writing before its content is ready can destroy the
file it was meant to change.** On this machine, also set `PYTHONUTF8=1` for any ad hoc Python.


## 38. "First in the list" is not "primary": Sleeper sorts positions alphabetically

The app treated `player.positions[0]` as an NBA player's primary position. Sleeper's
`fantasy_positions` is sorted alphabetically for every player (1478 of 1478 active
multi-position NBA players), and Sleeper's own stated primary (`position`) matched the first
entry for only 52% of them. So Anthony Edwards was a "PG", Kevin Durant a "PF", and SG/SF
almost never appeared first. That surfaced as "SG 0/0" chips, an SG filter that found 0 of 42
SG-eligible players, and positional ranks ("PF4") counted within an alphabetical artefact.

**Before treating an ordered list from an external API as meaningful (first = primary, first
= best), check whether the source sorts it, against the source's own explicit field if it has
one.** One query over the real payload answered it here.

Two more from spec 025:

- **A test can assert the bug.** A `teamNeeds` test expected "Fills SG" for a roster where the
  re-seated lineup actually filled G. The test encoded the same wrong heuristic as the code, so
  it passed until a property test ("the named slot is the one that becomes filled") compared the
  claim with the result. When a label describes the outcome of a computation, test it against
  that computation, not against a hand-written expectation.
- **A layout spec that says "compact" needs a measured reading, not just a measured height.**
  Spec 024 measured rounds and rows to the pixel and never measured the name inside a compact
  cell: it had 15–19 px, about 2–3 characters, for every player. `scrollWidth <= clientWidth`
  per cell is the check. Inside the Browser pane's scaled viewport, compare layout widths, not
  `getBoundingClientRect`, which disagreed by about 10% here.

## 39. A subagent's commit can store `\r\r\n` and turn a 250-line change into a 7,700-line one

**What happened (2026-10-10).** A Sonnet build agent on Windows committed 26 files whose blobs held `\r\r\n` line endings. That's a doubled CR, most likely from writing CRLF text into a checkout with `core.autocrlf=true`. `git diff --stat` showed 3,945+/3,752−. `git diff -w` showed the real 248+/55−. `--ignore-cr-at-eol` did **not** hide it, because the extra CR isn't at the end of the line.

**Check every agent commit before merging:** `git diff main...BRANCH --stat` against `git diff -w` on the same range. If they differ wildly, run `git cat-file -p HEAD:<file> | od -c | head` and look for `\r \r \n`.

**The fix:** strip every `\r` from the affected files (`sed -i 's/\r//g'`), then re-add and amend. autocrlf stores LF.

## 40. A "parity" diff can catch nondeterminism that was already on `main`

**What happened (2026-10-11, spec 030 V6).** The NFL `/analysis` before/after diff showed one
roster's total move from 1156.7 to 1156.6. The starters, per-player points and position split
were identical. The unrounded sum was exactly **1156.65**, and `LeagueSettings.dedicatedStarters()`
is a `Map.of(...)`, **whose iteration order is salted per JVM**. That makes the lineup order,
the floating-point summation order, and the rounding all vary by restart. `main` by itself gave
1156.7 / 1156.6 / 1156.6 / 1156.7 across four fresh starts.

**Before blaming a refactor for a last-digit diff, capture the baseline twice. Do it across a
JVM restart, not two calls to one process.** Two captures from the same running `main` agreed,
and that proved nothing about restarts. And `Map.of`/`Set.of` iteration feeding a numeric sum is
a determinism bug, even when every individual value is right.

Two more from the same verification:

- **"Already built" isn't "available now".** Spec 030 assumed draft grades could fill the
  preseason home. They're computed from scored games and answer `NO_SCORED_WEEKS` until week 1
  (research R6). Check what a feature *needs* at the moment you plan to show it.
- **Sleeper reports an NBA league as `in_season` the day after its draft, ten days before
  tip-off** (`leg: 1`, `last_scored_leg: null`). Its status can't tell you the preseason
  window. Stored final weeks (`ScoredWeeks.latestFinal`) can.

## 41. Standardized inputs break every operator that isn't + or −, not just the one a review names

**What happened (2026-10-13, spec 032).** The plan review found that dividing by a z-scored stat
ranks players by how close they sit to the average, so the plan blocked `÷` by a stat under
"standardize inputs". The code review then measured the same failure for `×`. Two below-average
players have negative z-scores, their product is a large positive number, and the "Efficient
volume" preset ranked the worst scorer first. Both reviews read the same R7. The first fixed the
operator it was shown, and nobody asked which *other* operators assume their inputs are positive.

**When a transform changes an input's sign or scale (z-scores, differences, logs), check every
operator that consumes it, not just the one in the example.** Sums and differences of z-scores
are meaningful. Products and ratios aren't. The ordering test (bug class 1) is what caught it.

Two more from the same live pass:

- **A `<select>` is as wide as its longest option.** One 80-character definition made a picker
  549 px wide and pushed the phone layout out to 565 px. jsdom has no layout, so 2,017 green tests
  couldn't see it. Measuring `scrollWidth` against `innerWidth` at 375 px in a real browser did.
- **Live checks need a comparison.** The calculator's 565 px only read as a bug next to the
  leaderboard measuring 375 px on the same emulated device. Before blaming the emulator, measure
  a known-good page.

## 42. A heavy restore into the shared dev Postgres can PANIC it, and a "playoff week" isn't a playoff game

**What happened (2026-10-14, spec 034).** Two things worth keeping from one session.

1. **The shared 5433 server crashed under a restore.** To build a scratch copy beside it, a
   `pg_dump | pg_restore` went into a second database on the **same** server (`draftsim-pg`, whose data
   directory is a Windows bind mount). Partway through an index build, Postgres logged
   `PANIC: could not write to file "pg_wal/xlogtemp…": Interrupted system call`. Every backend was
   killed, and the server sat in recovery for about 20 s. It recovered cleanly (row counts checked
   afterwards), but other sessions' in-flight work against 5433 would have failed in that window.
   **Don't run bulk writes on the shared dev server.** For a scratch DB, start a separate container
   on a Docker named volume (not a bind mount) on another port, and restore into that.
   `docker run -d --name draftsim034-pg -p 5434:5432 -v draftsim034-pgdata:/var/lib/postgresql/data postgres:17-alpine`
   took the same 7 MB dump without trouble. Also: the host's `pg_dump` 14 refuses a 17 server, so
   run `pg_dump` inside the container.

2. **Every week at or after `playoff_week_start` holds consolation games too.** A 6-team-playoff league
   stores 14 scored pairings in its playoff weeks: 7 from the winners bracket and 7 consolation
   games. `roster_season.final_placement` only stores the champion, so nothing stored could tell them
   apart until spec 034 stored Sleeper's `winners_bracket` (V33). Even the bracket needs care: before
   the playoffs it's a *provisional* seeding that moves with the standings, the 3rd- and 5th-place
   games are in it, and a round-type-1 final spans two weeks whose legs can split 1-1 (measured on
   West Coast 2025). **Never treat "week ≥ playoff_week_start" as "a playoff game".**

Also measured that session: two of two stored NBA finals disagree with Sleeper's bracket winner,
while 14 of 16 other bracket games agree with the stored scores. That's still an open data question,
not a code bug; see HANDOFF.

My prediction that most football rivalry pairings would be "thin" was wrong: 2 of 6 measured,
because the matching *selects* the most-met pairs. A guess about a selected subset can't be read off
the whole population's distribution.

## 43. A Sleeper trade's `leg` is the week it was proposed, not the week it took effect

Found 2026-10-13 in spec 033's review (`specs/033-trade-verdicts/spec-review.md` S1). The spec
measured that traded NBA players kept scoring for their old roster for up to two weeks after
the trade's stored `week`. It read that as data drift. It wasn't:

- Sleeper's `leg` on a trade comes from `created`, the **proposal**. Trade 816 was proposed
  2025-11-06 (leg 3) and accepted 2025-11-28 (week 6). `league_transaction.week` stores the leg.
- `league_transaction.created_at` stores Sleeper's `status_updated`, the **acceptance**
  (`TransactionIngestService.java:128-131`), despite the column's name. Mapped to the schedule
  week, it predicts the first week on the new roster in 23 of 28 NBA moves. The 5 misses were
  accepted at a week boundary.
- Stored ids aren't chronological either: trade 1720 was accepted after 1753. Order by
  `created_at`.

The same review found a second "measured" claim built on the first. "Trade weeks are split
between rosters (21 new / 19 old)" was measured against the proposal week. Re-measured
directly, weeks are never split. A player appears on two rosters in a week only 4 times, with
identical full points, started on exactly one side.

**A column's name is a claim about its contents, like a `Content-Type` header (bug class 4).
Before building on a time field, check which upstream field fills it.** When a measurement rests
on a field that turned out to mean something else, re-run everything measured against it, not
just the first number.

## 44. Two systems' "same id" is a hypothesis, not a join key: measure it, and look at the rows that disagree

**What happened (2026-10-14, spec 035, research R2).** Sleeper's player table carries an `espn_id`,
which looks like a ready crosswalk to ESPN's players. Joining on it matched **61 of the 200
most-owned ESPN NFL players** and **0 of 200 NBA** (Sleeper has no NBA `espn_id` at all). Among the
NFL hits, 63 had different names on the two sides. Most were suffix noise, but **one was a wrong
person**: ESPN's Tyler Conklin pointed at Sleeper's Ryan Izzo. A wrong match is worse than a miss,
because nothing downstream can tell it from a right one.

**Before trusting a foreign id as a key, count what it covers on the population you will actually
query (the most-owned players, not the whole table), and read the rows where the two sides'
display names differ.** The covered fraction says whether it's usable at all. The disagreeing rows
say whether it's *safe*. Here the id is kept only as a tie-breaker among same-name candidates, and
only when exactly one candidate's id agrees. It is never a key.

## 45. `putIfAbsent` on a lookup is a silent guess, and the guess is invisible in every test

**What happened (same spec, research R3).** `PlayerMatcher.build` fills its name+position index with
`putIfAbsent`. When two players share a name and a position (two Byron Youngs), the first one
inserted silently wins. Nothing fails, no test notices (the structure is fine), and the match is
presented exactly like a certain one. For Sleeper's own use that was tolerable. For a new platform
whose data has to be *honest about thin evidence* it was not, so `buildStrict` records the key as
ambiguous and refuses it.

**Any first-wins insert into an index that is later read as "the answer" is a decision made without
looking.** Grep for `putIfAbsent` / `computeIfAbsent` / `Collectors.toMap` without a merge function
where the key is a human-readable name. The existing `build` was left alone on purpose (FR-013:
changing it would change Sleeper boards), and the difference is pinned by a test that asserts it
still returns the first id.

## 46. A request record of plain Strings prints its secrets in the framework's own DEBUG line

**What happened (2026-10-14, spec 035 T049).** The plan said credentials ride in a class with a
redacted `toString`, and the add endpoint did that. The "replace cookies" endpoint, written in the
same pass, took a `record CredentialRequest(String espnS2, String swid)` instead, and a record's
free `toString` prints every component. Spring logs `Read "application/json" to [<the body object>]`
at DEBUG from `RequestResponseBodyMethodProcessor`, so both cookies landed in the log at DEBUG. No
line of application code logged them. It was found only because `CredentialLeakIT` sends a sentinel
through every cookie-touching path with the root logger at DEBUG and greps what was captured.

**A secret's protection is the type, not the call sites.** If the only thing keeping a value out of
a log is that nobody calls `log.info` with it, any framework that logs "the request body" defeats
it. Give the secret a type whose `toString` and serializer are redacted, and use that type at every
boundary (request body, DB row, client argument), then prove it with a sentinel and a log capture
rather than by reading the code. The capture is not vacuous only if the test also asserts that the
sentinel reached the collaborator and that application log lines were captured.

Two smaller ones from the same pass:

- **A test asserting `status().isBadRequest()` passes for the wrong 400.** The mock-seating test
  first sent `"sport":"NBA"` (the enum is lowercase), got "unknown sport code", and went green. Adding
  an assertion on the *message* is what showed the rule under test never ran.
- **A refusal that only ESPN leagues see must cost a Sleeper request nothing.** The platform guard
  and the frontend gate both check the platform first off data they already hold (a primary-key
  lookup, the cached league list), and only an ESPN or unknown league asks further. A gate that
  made every Sleeper page, or the live draft room, wait on an extra request would have broken FR-013
  without changing a byte of any payload.

## 47. Sleeper's `/state/nba` week is not the fantasy week, and a scratch copy's `leg` goes stale

Found 2026-10-15 verifying spec 037. Two different "current week" readings both looked authoritative
and both were wrong for the check:

- Before tip-off, `https://api.sleeper.app/v1/state/nba` returned `season_type: "pre"`, `week: 3`. That is
  Sleeper's preseason calendar. The NBA fantasy league's `leg` was 1, and fantasy week 1 hadn't started.
  A "never offer a played week" check against `/state/nba` flagged weeks 2–3 falsely.
- A `pg_dump` copy of the shared DB, served with on-visit refresh **off** (the safe setting for scratch
  work), carries whatever `leg` the last ingest wrote. West Coast had `leg = 4` while the NFL was on
  week 6, so the page legitimately offered weeks 5–6. Re-ingesting into the scratch copy fixed it.

**How to apply:** for "is this week in the past" checks, use the league's own `leg` *after* a fresh
ingest (record when), not the sport-wide state endpoint, and never the payload's own `currentWeek` (that
is circular). When a verification runs against a copied DB, treat every time-dependent field as stale
until re-ingested.

## 48. An exclusion list belongs to the question it was made for: the NBA Cup final is a basketball exclusion, not a fantasy one

Found 2026-10-22 in spec 044's plan review (F1, F2). The plan said to read `player_game` "minus the
excluded-game-ids, the same filter as other readers". That is wrong twice for a fantasy question:

- `weights.yml` excludes the Cup final because the **NBA** doesn't count it in regular-season stats. Sleeper's
  **fantasy** week does credit it: one starter's credit per season uniquely matched only the Cup final.
  Applying the filter would have turned a real lock into "unmatched".
- The All-Star game is the reverse. It's never credited (0/30), but it isn't on the exclusion list: only
  `NbaGameLines`' "opponent isn't a season team code" rule drops it. Raw rows would have created fake
  "later games".

A second finding from the same review: the unlocked default was "unknown" until someone looked at **bench
players, who can't lock**. They're credited their last game in 99% of weeks, and every "unmatched" starter credit
was exactly 0, a default onto a missed last game. A population that can't make the choice shows you what the
default is.

**How to apply:** before reusing a filter, ask which question it was written to answer (real-basketball stats vs
what the fantasy platform scored). Build the game set from what the platform counted. When a platform's default
behaviour is undocumented, look for a group that can't exercise the choice, and measure what happens to it.


## 49. A coarse metrics bucket can turn one deploy-overlap sample into hours of "sustained" memory

Found 2026-10-20 planning spec 041. `railway metrics --raw` over 7–14 days returns 4-hour buckets.
They showed the backend "ratcheting" to 675–983 MB and holding there for 8–12 hours, and the first
plan was built on that. At minute resolution the 10-16 bucket was **one 912 MB sample at 23:00**,
during the 23:00/23:02 deploy, when the old and new containers overlap and are counted together. The
rest of the night was a flat 371 MB. The plan review caught it, not the planner.

A real effect still turned up, but a different one. In a 2 GB container the old JVM settings held
~760 MB committed for 10+ minutes after a load spike, with ~56 MB live, because nothing triggers a GC
on an idle service. That was measured locally, never in the production graph that started the hunt.

**How to apply:** before calling a memory or CPU number a *level*, read it at the finest resolution
the source offers (narrow `--since/--until` windows) and line every spike up against
`railway deployment list`. A bucket reading is a hint, not a measurement.


## 50. An auction's pick order is nomination order, and `draft_type` is a model rule, like `platform`

Found 2026-10-23 building spec 046. Nothing filtered drafts by `draft_type`. Measured on a scratch copy with the
old code: ingesting one real $200 auction ("Legacy Ball Knowers", 230 picks) changed **all 47** NBA manager
profiles (a 4th "draft" each, reach bias swings like +4.36 → −6.22) and gave two auction-only managers FITTED
profiles built from nomination order. The fix is one rule, `DraftRepository.modelsSnakeOrder`, with SQL filters
pointing at it and one 409 helper for the simulator, fork-to-mock and manual pick. After it: 44/44 real profiles
identical to the pre-auction baseline.

**How to apply:** a new value of an existing enum-like column (`draft_type`, `platform`, `status`) is a new rule
until proven otherwise. Grep every reader of the rows it describes, and decide per reader before ingesting real
data of the new kind.

## 51. `color-mix(in oklch, <hue>, var(--panel))` drags the hue toward the panel's blue

Found 2026-10-23 in spec 046's live verification. The page's legend said "green" and "red", and the computed
colours were teal (hue 197), blue (hue 236, the gap pill) and purple (hue 307). OKLCH interpolates **hue**, so a
saturated colour mixed with the low-chroma blue panel (hue 255) rotates toward blue even at 18–55%. `in oklab`
has no hue to interpolate and keeps it. No unit test catches it; only reading the computed colour does.
The ADP block is fixed. About 229 other `in oklch` mixes across `styles.css` have the same drift; not audited.

**How to apply:** tint with `color-mix(in oklab, …)`. When a UI names a colour in words, read
`getComputedStyle(...).backgroundColor` in the browser and check the hue says the same thing.

## 52. "Newest league season" is one stray row away from 2099

Found 2026-10-23 in spec 046's live verification. "The ADP page's season = the newest NBA league's season"
passed every unit test, then refused every real capture on the scratch DB, because an IT fixture league
("IT 014 NBA", season 2099) was the newest. ITs leave fixture rows in whatever DB `DB_URL` points at. Fixed by
ignoring seasons past next calendar year.

**How to apply:** a max/newest over user-supplied rows needs a plausibility bound. Run live checks against a DB
the full test suite has also run against; that's where fixture residue shows up.

## 53. A history that was never kept can't be judged later, and a live season isn't a past one

Found 2026-10-27 to 28 in spec 051 (Trending Tony). Trending had been overwritten on every fetch since spec 014, so an
award about "trending *at the time*" could only start counting the day history was first stored. There was no
backfill: Sleeper only answers "now". The first "nothing judged" reason, "history wasn't being recorded yet",
was true of finished seasons and read as *never* on NBA 2026, a season still being played. Only live
verification showed it. The unit tests asserted the string, not what a reader would conclude from it (class 5).

Also found: hand-seeding rows at fixed ids (`setval(999)`, then ids 1001–1006) collided with the next IT's inserts
from the same sequence.

**How to apply:** before designing on a stored "current" value, check whether its history exists. If it doesn't,
start keeping it first and say plainly what can never be judged. Choose an "unavailable" reason by the
season's state (complete vs in play), not only by data presence. Seed test rows through the sequence, never at a
hand-picked id.

## 54. `roster_season.final_placement` is champion-only; the playoff field lives in the bracket

Spec 054 checked "did this app's regular-season order pick the same playoff teams Sleeper did" by
comparing the top N against `final_placement <= N`. Both ingests (`LeagueHistoryIngestService`
for Sleeper, `EspnSeason` for ESPN) only ever write `final_placement = 1` for the champion and
null for everyone else, so for any N >= 2 the check could never pass. Every finished season would
have come back "order disagrees" and the page would have printed a claim it never tested. The unit
tests and the IT passed because their fixtures gave every roster a placement 1..N, which real
ingest never produces.

The bug-hunting review caught it by reading the ingest code, not the feature code. The fix reads
the playoff field from `league_bracket_match` (every t1/t2 roster in the winners bracket) and
gives "no bracket stored" its own code (`BRACKET_UNKNOWN`) rather than folding it into a mismatch.
On the real league both finished seasons now pass the check (measured 2026-11-02, local re-ingest).

**Rule:** a fixture must be shaped like what ingest actually writes. Before asserting on a stored
column, grep for where it's written, not just where it's read.

## 55. A historical dataset can quietly rewrite the past to match today
Spec 056's nflverse weekly files normalize `team`/`opponent_team` to the current franchise codes, so a
2004 card said Tomlinson played for "LAC" and Torry Holt for "LA". Every test passed: the fixtures used
the codes the file uses, and nothing checks a team code against its year. It surfaced only in live
verification, by reading a real 2004 card. The fix (`NflverseSource.franchiseCodeIn`) maps relocations
back by season (LAC→SD up to 2016, LA→STL up to 2015, LV→OAK up to 2019), then a re-import.

**Rule:** for any "as of then" data, ask which columns the source re-keys to the present (team codes,
positions, names), and check one known old fact against a real row before trusting it. Positions have
the same problem here (Pryor 2012 shows as WR). That one was left as-is and disclosed, by Allan's call.

## 56. `serve`'s `headers` rules match the rewritten file, not the URL that was asked for

**2026-11-17.** Spec 074's plan put `X-Robots-Tag: noindex` on `source: "/game/**"` in `serve.site.json`, so
private app paths would carry it while real pages did not. Measured with serve@14.2.6
(`specs/074-redraft-seo/research.md` R4 amended): the header never appears on `/game/1`, because `/game/**`
is rewritten to `index.html` and the rule is matched against `/index.html`. Putting it on `/index.html`
would have marked the home page noindex too.

**What caught it:** the plan review ran the real handler instead of trusting the plan's reading of the docs
(`plan-review.md`); `t027-serve.md` then measured every path with the production command.

**The rule:** a header you want on an SPA path needs its own shell file. Here `app-shell.html` is a byte
copy of `index.html` with a static noindex meta, and the rewrites point at it. Read a hosting tool's
matching rules by running it, and curl the headers of a rewritten path.

## 57. A route added outside the league lock's public list passes every local run and answers 401 in production

**2026-11-17.** The plan for spec 074 mounted its public routes at `/api/redraft/public/**`, claiming "the
league lock does not apply". It does: `LeagueLockInterceptor.PUBLIC_PATHS` lists `/api/history/**` and a
few others, not that prefix. `LEAGUE_LOCK` defaults to off, so every test, the quickstart and a local build
would have passed. In production the season list, every season summary and every shared result would have
answered 401, and the web build, which fetches them, would have failed (`plan-review.md` PR-01, the one
critical finding).

**What caught it:** the plan reviewer read `WebConfig` and the interceptor and found the allowlist.

**The rule:** put a new public route under a prefix that is already public (here
`/api/history/public/**`), and add a case with the lock **on** for each new route to
`LeagueLockMappingsIT`. A default-off switch hides every bug behind it.

## 58. A Vite plugin's normal-order `generateBundle` does not see `index.html`

**2026-11-17.** The plan said to emit every static page "in `generateBundle`, by running the built
`index.html` through `transform`". The reviewer ran a real build: in a plugin with no `enforce`,
`generateBundle` runs before Vite's own HTML plugin has emitted `index.html`, so the file is not in the
bundle (`plan-review.md` PR-02: "index.html in bundle = false"; with `enforce: 'post'` it is true).
`transform` also throws on an already-filled template.

**What caught it:** the plan review, by running a build and printing what the hook could see.

**The rule:** capture the built template in a `transformIndexHtml` hook with `order: 'post'`, and write the
extra pages from `closeBundle` with `fs`. Check a hook's input by logging it in a real build before
designing around it. A build that fails part-way must not still write files (CR-07).

## 59. A rendered asset is not shipped by editing its source, and a text guard cannot see pixels

**2026-11-17.** Spec 074 renamed the game to "Redraft" and reworded `og-image-tm.svg`, but
`web/public/og-image-tm.png`, the file every page's `og:image` points at, was never re-rendered and still
read "Time Machine" and "Free with a Sleeper username". The "Time Machine" naming test and
`grep -ril "time machine" web/dist` both passed, because they read text (`code-review.md` CR-01;
`verification.md` V-01, which opened the PNG). At the time of writing it is still open: re-rendering needs
`@resvg/resvg-js`, and the install was not approved.

**What caught it:** the code reviewer opened the image; the live verification confirmed it from `dist/`.

**The rule:** a name change is not done until every rendered asset (images, PDFs) has been rendered again
and looked at. Pin source and output together, for example a stored hash of the SVG beside the PNG, so an
edit to one fails a test until the other follows.

## 60. "Move my games to my account" is also a way around every one-per-user rule

**2026-11-17.** Spec 074 lets a guest play and then claim their games on sign-in. The daily game is one go
per person per day, but a guest id costs nothing (a private window gives a new one). So a player can play
today's daily as several guests until it goes well, then sign in from the browser holding the best attempt;
claim moves that game to the Sleeper id, where it settles like any daily (`code-review.md` CR-02). Verified:
a finished guest daily claimed into a Sleeper id settled at once (XP 500, one game). The repetition itself
is reasoned, not run. **Accepted by the session, 2026-11-17, and Allan can overrule it** (HANDOFF, spec 074): the cost is XP and
a streak for a free game.

**What caught it:** the bug-hunt review listed what claim transfers, not only what it moves.

**The rule:** before building a claim, merge or transfer, list every one-per-user rule the things were
limited by and decide for each whether the transfer keeps it. The version that accepts the gap must say so
in the code and in HANDOFF.

## 61. A page shared by two site trees must take its links from `site.ts`

**2026-11-17.** Spec 074's shared home, footer and result pages linked to `/daily`, `/nba` and `/nfl` as
path literals. Those routes exist on the Redraft site only, so on the combined build (`VITE_SITE` unset,
which every `npm run dev` uses) `/history` rendered links that landed on "Nothing here". A non-owner at
`/history/<id>` also began seeing the shared result, and the Redraft tab title stuck on league pages
(`code-review.md` CR-04, found by reading). The same class as lessons that name a second copy of one rule:
a literal path asserts the route exists everywhere the page renders.

**What caught it:** the bug-hunt review diffed the shared components against the routes of each tree. The
verification then confirmed the combined build's `/history` links resolve (`verification.md`, "Combined build").

**The rule:** a component that renders on more than one site gets every link from a `site.ts` helper that
returns null where the route does not exist, and renders no link on null. Test it by collecting every
`a[href]` on each build's page and resolving them.

## 62. Check whether rows already answer the question before designing a counter

**2026-11-17.** Spec 076 began from the assumption that "games started, finished, abandoned" had to be counted
from the browser as events, starting at deploy. `historical_game` already held every game with its status and
dates, exactly, with history from before the feature. The funnel is read from those rows; the one thing they
lacked, whether a game was started as a guest, became a single nullable column (`started_as_guest`). Browser
counters were kept only for what rows cannot show (page views, shares).

**What caught it:** reading the schema against the spec's list of events, while planning.

**The rule:** before adding an event or counter, query the tables for the same fact. A counter that starts on
deploy day is worse than rows that go back, and the two can disagree.

## 63. A NOT NULL column with its default dropped breaks every writer that does not know the column

**2026-11-17.** The first V51 shape added `started_as_guest boolean NOT NULL` and dropped the default after the
backfill. Every process that inserts into `historical_game` without the column then fails: the old container
during a deploy overlap, a rollback, and other branches' tests on the shared local database (`plan-review.md`
F1, HIGH). The shipped shape is nullable, where null means "not recorded".

**What caught it:** the plan review, which grepped every insert on `historical_game` in main and test.

**The rule:** in a one-deploy migration a new column is nullable (or keeps its default) so old code keeps
working. Make null mean something honest ("not recorded") and let readers treat it that way. Tighten it in a
later migration only when no old writer can exist.

## 64. When a page leaves a group out of a total, check every other number against the same exclusion

**2026-11-17.** The `/admin/usage` page leaves the owner's signed-in games out of the funnel. Two traps. The
numbers beside the headline (the per-day table, the guest line) had to use the same exclusion, and the groups
being subtracted had to stay disjoint: claiming a guest's games re-owns the rows (lesson 60), so a claimed game
was both a guest game and the owner's and was subtracted twice, giving "Started signed in: -1" (`code-review.md`
CR-01, MEDIUM; CR-02 was the owner left out of three numbers under a sentence claiming all). Both were fixed,
and live verification showed 5 started with the claimed games counted once. One number still disagreed: shares
carry no identity, so the shares row includes the owner's own, under a sentence saying every number leaves his
games out (`verification.md` V-01, reworded afterwards, not re-checked in a browser).

**What caught it:** the bug-hunt review for the double subtraction; the live check against the page text for
the shares row.

**The rule:** an exclusion is a property of the whole section. List every number in it, apply the same filter
or say in words why it cannot be applied, and test with a row that a write (a claim) has moved between groups.
This extends lesson 60: a claim changes which group a row belongs to, not only who owns it.

## 65. A closed vocabulary must be built from what the sender can emit, not from the table it was derived from

**2026-11-17.** The server accepts only route templates from a closed list. The plan built that list from what
`routesFor(site)` exports, but `routeTemplate()` in `web/src/analytics.ts` also emits landing forms for a
signed-out visitor (`/(landing)` and `/(landing)` plus the entry's url), which are not routes. Every signed-out
view on the league and combined sites would have been refused (`plan-review.md` F2, HIGH). Verification 1c
confirmed the landing views are stored.

**What caught it:** the plan review compared the sender's output with the accepted set.

**The rule:** build the allowed set from the sender's real output, and test it by running every case the
sender can produce through the server's check, not by listing the structure it came from.

## 66. An external feed's "no value" placeholder parses as a real number

Kalshi sends an empty bid as `0.0000` and an empty ask as `1.0000` (markets and candles alike). The Kalshi
watcher's first build read them as prices: a pulled ask became a 1.00 "post-move mid" that turned a losing
stale fill into +$14.50 of edge, and a missing bid made a no-taker at 0.01 count as 500 "stale" contracts.
Same family as #4 (trusting a declared value over what it describes). Map placeholders to null at the parse
boundary and give "the quote was pulled" its own meaning. Found by the code review (claude/kalshi-stale-watch-code-review.md CR-01).

## 67. A time series that only has rows when something changed

Kalshi's 1-minute candlesticks exist only for minutes in which the quote or a trade changed. Looking for the
pre-news quote in "the 30 minutes before" dropped exactly the quiet markets most likely to be stale. When an
API reports changes, look back far enough to find the last change, not a fixed window (CR-02).

## 68. Check the machine clock before verifying anything time-windowed

On 2026-11-30 this Windows machine's clock was 99 minutes behind Kalshi's and Google's `Date` headers. Every
"now" timestamp was wrong, and a trade-count check still "matched" because both sides used the same wrong
time. Compare `date -u` to a server `Date` header first (`curl -sI https://www.google.com | grep -i ^date`).
Code that compares against an external service's timestamps should use that service's clock (the Kalshi
client takes it from each response's `Date` header).

## 69. A live "now" feed used to explain a past event needs a time limit on the evidence

The Kalshi page's "likely reason" line joined each logged event to ESPN's *current* injury list by player
name. ESPN's live list still had tags from July, so a weeks-old Day-To-Day tag would "explain" tonight's move
and beat a clear price direction. On a past night it also printed a made-up head start ("posted 6681 min
after Kalshi moved"). Any join of evidence to an event must bound the evidence by its own timestamp (here
[event − 24 h, event + 6 h]). Found by the bug-hunt review, 2026-12-02 (claude/kalshi-timeline-code-review.md B1).

## 70. A direction sign that compares two different kinds of value

Bug class #1 again, in a new shape. To classify a prop as "down" or "up", the code compared a one-sided
baseline (only an ask quoted) with a two-sided latest midpoint. A bid simply *appearing* read as the price
falling, even when the ask had risen. Compare only like with like (sides quoted in both snapshots, else
"flat"). The tests have to cover a side appearing, not just a side being pulled. The live data showed a
third case too: the bid fell while the ask rose ("spread widened"). That is market makers backing off, not a
direction, and calling it "down" told Allan a player was likely out when the market only knew news was
pending (claude/kalshi-timeline-code-review.md S1, 2026-12-02).

## 71. "Not on the list" is only evidence when the list could have had him

The Kalshi page's NBA-report reason said "Not on the NBA injury report." from the LAST report read. After the day
rollover that report no longer carries the night's games at all, so every player was "not on it". It also said it
while his team was still NOT YET SUBMITTED (the whole roster appears in one slot when a team files, which can be
after the move), and when 84 of 85 slots had errored. A negative claim needs the source to cover the question:
build "who was listed" from every report read, name the teams that had not filed, and make no claim when fewer than
half the slots were read. A "first appearance" is likewise not news when the whole team appears at once (found by
the bug-hunt review, 2026-12-03, claude/kalshi-official-report-code-review.md B1, B3, S2).

## 72. A parser checked on one real fixture has only been checked on that fixture

The NBA injury report parser matched `pdftotext -table` on the committed 6:30 PM PDF and still glued a reason that
wraps over a page break to the next page's first player (about 10 of 14 real reports; the reason column is also
vertically centred on its row, so a row's text sits above AND below its player line). Before trusting a parser of an
external layout, run it over many real samples, diff against an independent reader, and assert invariants (every
reason starts with a known category; every team is one of its matchup's two). Commit the PDFs that showed the bug as
fixtures (claude/kalshi-official-report-code-review.md B2).

## 73. An empty quote in a P&L is usually a loss, not an unknown

The Kalshi what-if bets first dropped any line with no bid at the window's end from the "sold" total, so an event's
losing lines vanished and a −$33 event showed +$17 in green. Kalshi's 0¢ bid / 100¢ ask placeholders are mapped to
null, and null read as "can't tell", but an empty sell side usually means the position is worth little. Never leave
those rows out of a P&L: value them (here, the line is held to settlement) and count them. Same review: a list in a
GET query string hits Tomcat's 8 KB header limit at about 200 Kalshi tickers, a limit only real data volumes show
(claude/kalshi-what-if-bets-code-review.md CR-01, CR-02, 2026-12-07).

## 74. A background job that fails closed needs an alarm where the reader looks, and a "fix" needs running first

Prod's Kalshi news detector failed every 10 s check from about Dec 3 to Dec 7, 2026 (ESPN's scoreboard answered 403), so
the page simply stopped getting news. A failing tick is skipped on purpose (it fails closed), but the only sign was one
line in a panel below the whole event list, and its "last check" time stayed fresh because failures set it too. Now:
the status carries `failingSince`/`lastOkAt`, the page shows a red alert at the top after 2 minutes of failure, ESPN
calls back off 30 s → 15 min after a refusal, and the log line repeats only when the error changes.

The first hardening guess, a polite crawler User-Agent ("… +https://www.ballknowers.co"), was itself what ESPN blocks:
a run against the real host got 403 for any agent with a "+https://" URL or "bot", and 200 for Java's default (which
prod was already sending). So prod's block wasn't about the agent at all. Running the guessed fix against the real
host is the only reason it didn't ship.

Amended after review (2026-12-07, claude/kalshi-ticket-list-code-review.md CR-03): the first backoff was shared by every
ESPN endpoint and armed on any 5xx, so a 502 from a page-only call (/news) silenced the detector's scoreboard read. Share
a backoff across endpoints only for host-level refusals (403/429), and let a job fall back to its last good answer for a
bounded time while blocked.

## 75. An in-progress state must not replace the result when sorting into buckets

The Kalshi bet list sorted each event by its UI state first ("Reading", "Couldn't read") and its bet second, while the
night and game totals summed bets straight from the kept report. Re-running an analyzed event, or a re-run that failed,
left it counted as a bet in the totals but listed under "Not analyzed" with the row saying "Reading": two views of one
event disagreeing, permanently after a failure. Sort by the data; show work in progress as an extra mark beside the
result (claude/kalshi-ticket-list-code-review.md CR-01, 2026-12-07).

## 76. A green unit suite says nothing about whether Spring can build the bean

The Kalshi fix pass gave `EspnNbaClient` a second, package-private constructor (taking a clock) so a test could inject
time. 91 of 91 Kalshi tests passed (they `new` the client directly) and `bootRun` then died at startup: "No default
constructor found", because with two constructors and none marked `@Autowired`, Spring doesn't pick one. Every page and
the detector were down. Adding a test-only constructor to a `@Component` needs `@Autowired` on the real one, and the
check that catches it is starting the app, not the suite (2026-12-07).

## 77. Removing a feature's output leaves its gates behind

The Kalshi page dropped the "sold 30 min later" ending for hold-to-settlement. The sale's precondition, read settlements
only once the 30-minute window had closed, stayed in front of the settlement fetch. So a bet analysed live, inside its
window, would say "Waiting" forever, out of every total, though Kalshi had settled it. The same change kept the repeat
rule ("a later news item can buy again, the first bet is long closed"), whose reason stopped being true once a bet is
held until the game ends. When an output goes, search for every condition that existed to serve it and ask whether its
reason still holds (claude/kalshi-hold-to-settlement-code-review.md CR-01/CR-02, 2026-12-07).

## 78. A callback a child captured passes the request-sequence guard, because the stale call takes a fresh sequence number

The trade lab's Fix lock saved an entered lock and then called the parent's `run()` to re-check the trade. `run` is a
closure over the picks of the render that drew the report, and a request-sequence guard (`++seq` at the start, "only
land if still current" at the end) protects the fetch inside it. A save that finished after the user changed the
partner or a chip still called that old `run`, which took a NEW sequence number, so it counted as the newest request,
fetched the old trade and showed it under a picker for a different one. The guard checks that a response is the latest
one started; it cannot tell that the call starting it is stale. A child-triggered refetch has to be checked against the
result it belongs to: record a selection epoch (bumped on selection change and unmount) when a result lands, and have
the callback do nothing unless the epoch is unchanged. Test it with the save held behind a deferred promise, a
selection change, then the resolve (081 CR-01, lock-entry review, 2026-12-15).
