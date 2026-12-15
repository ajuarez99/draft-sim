# Ball Knowers — handoff

## 081 trade lab (2026-12-14) — built + live-verified locally, UNCOMMITTED

Worktree `.claude/worktrees/081-trade-lab`, branch `081-trade-lab` off origin/main 7477c4c. No migration.
`/leagues/:id/trade-lab`: pick give (your roster) / get (one partner), see each final regular-season week's stored
credit per player on whoever held him, the roster-spot cost of a 2-for-1 (lowest started stored pickup, Waiver
Warrior rule), net, running total, flags and provable locks. Full trail in `specs/081-trade-lab/`
(plan-review.md, code-review.md, verification.md). Allan's decisions: stored pickups only, labelled (mid-week
streamers are mostly absent from Sleeper's breakdown); a player already on the receiving side counts 0, flagged.
Backend suite: 3239 / 7 failed / 32 skipped; the 7 also fail on the untouched base (local data). Web 3810 pass.
Open: V-02 wording (LOW); other phone pages that don't opt into `.content.scrolls` lose trailing content under the
bottom bar (shared layout, not fixed). Launch entries `081-api` (8181) / `081-web` (5281) in main's launch.json.

## CURRENT STATE 2026-11-18 (read this first; everything below is history)

Checked against `git log origin/main` (tip `725d547`), `git worktree list`, Railway logs and prod on 2026-11-18.

**On main and deployed:** everything through **076**. The two blocks right below (076, 074) were written before
their merge and say "NOT committed"; that is stale, see the dated notes added at their tops. No feature branch is
waiting to merge, apart from the unmerged list further down.

**Checked on prod today (read-only, except one junk `POST /api/usage {}` that the server answers 204 and does not count):**
- **076:** backend booted 15:33 UTC and logged `Successfully applied 1 migration ... now at version v51` (the
  `started_as_guest` backfill is an `update` inside V51, so it ran too); the lock allowlist includes `/api/usage`;
  `GET /api/admin/usage` is 403 without the token; CORS preflight from `https://www.ballknowers.co` is allowed;
  the live Redraft bundle (`index-DnsKIrul.js`) contains the `/api/usage` sender.
- **074, in the browser pane:** V-02 passes (a client-side move from `/nba` into `/nba/2020-21`, and from `/nfl`
  into `/nfl/2007`, leaves focus on the season's `<h1>`). V-05: footer links are 44 px at 375 px, no sideways
  scroll. Football season page `/nfl/2007` renders its static content. Sitemap: 86 URLs.
- **Defect found today, FIXED on branch `claude/redraft-canonical-fix-75cfdf` (not merged, not deployed):** after a
  client-side move, `<link rel="canonical">` (and og:url, description, og/twitter title+description, JSON-LD) kept
  the FIRST page's values; only the title followed. The served HTML was always right (curl), so crawlers fetching
  a URL fresh were unaffected. `usePageTitle` → `usePageHead` (`web/src/pageTitle.ts`), fed the same `RedraftPage`
  entry the static head is written from; 404 and game pages drop canonical/og:url and add noindex, as their static
  files do. Vitest walks season → index → season and compares the live head to `pageHeadTags`; verified in the
  browser pane on the built Redraft site (local data, NBA only: /nba → 2016-17 → /nba → 1985-86 → /daily, one
  document load). Prod not re-checked until it deploys.
- Wordmark link in the top bar: was 18 px tall at 375 px, now a 44 px target (same branch; measured 44 px, look unchanged).

**Still owed, and why it was not done today:**
- **Done since (amended 2026-11-20):** apex now answers **301** to `www` (curl, 2026-11-18); Google Search Console
  Domain property for `ballknowers.co` verified by a TXT record on `@` and the sitemap submitted (Allan, 2026-11-20;
  the first TXT attempt sat on host `google-site-verification` and failed for two days); `APP_OWNER_SLEEPER_USER_ID`
  is set on `draft-sim` (Railway variables, 2026-11-20). Bing import from Search Console: not confirmed.
- **Allan only:** Umami
  (`VITE_UMAMI_WEBSITE_ID`) still unset; 020 AI recap still needs `ANTHROPIC_API_KEY`; 053 Kaggle provenance call.
- **076 `X-Real-IP`:** not provable yet. No "usage sends not counted" line in the logs so far; look again after a
  day of real traffic. A real cross-origin send from `leagues.ballknowers.co` was not made.
- **074 guest flow on prod** (limit, claim, shared reduced daily) was **not run**: it writes guest games to prod.
  V-04 (no guest flash for a signed-in visitor) was not run either.
- Older, unchanged since 11-13: 055's 12 rows at `through_week` 2, 057's real week 1–2 score entry, the NBA 2026
  score drift (`claude/nba-2026-score-drift.md`).

**Unmerged work (branches kept, each still has a worktree):**
- `038-season-wrapped` — plan, review and T001 measurements (3 commits, Oct 16); nothing built. Far behind main.
- `021-codebase-cleanup` (`../draft-sim-021`) — 24 commits off October main; needs a rebase over ~50 merged specs.
- `054-weekly-median-what-if` — one doc commit `1b866fc`, the 11-03 prod check table for
  `specs/054-weekly-median-what-if/verification.md`. Cherry-picked to main 2026-11-18 as `9c1146c`; the branch
  can go.
- `037-review-fixes` — `369bf97`, a rivalry-code refactor (5 files) never merged. Check against current rivalry code
  before reviving.
- `adp-multi-source` — `b6a1a57` (Sep 2), multi-source ADP (FantasyPros CSV, Yahoo, ESPN). Two months stale.

**Worktree tidy-up 2026-11-18:** 50 clean worktrees whose commits were already on `origin/main` were removed
(`git worktree remove`; branches kept), plus `013-fan-first-redesign` (patch-equivalent to main). Left in place:
`074-redraft-seo` (remove failed, likely a Windows file lock), and nine merged worktrees with leftover untracked
files — mostly `pr-description.md` drafts for PRs that have merged, the 045 capture folders, a `launch.json` tweak
in 039, and an uncommitted `PlayerStatsLeaderboardReadIT` edit in `funny-bouman-bad4bb`. The main checkout is still
parked on `017-nba-schedule-grid` with old uncommitted edits; don't read its HANDOFF.

## UPDATE 2026-11-17: spec 076 (usage analytics we own) built, reviewed and live-verified locally; NOT committed, NOT merged, NOT deployed

**Amended 2026-11-18:** merged to main as `725d547` and deployed (V51 applied on prod at 15:33 UTC). See CURRENT
STATE above for what was checked after deploy.

**State in plain words:** built, bug-hunt reviewed (0 high, 2 medium, 6 low, all fixed), live-verified locally
2026-11-17. **Uncommitted** in worktree `.claude/worktrees/076-usage-analytics`, branch `076-usage-analytics`, on
top of `origin/main` `d6a2ac4`. Not merged, not deployed. Commit, push and deploy wait for Allan. Spec folder:
`specs/076-usage-analytics/` (`spec.md`, `plan.md`, `plan-review.md`, `code-review.md`, `verification.md`).
Lessons 62 to 65 in `claude/lessons.md` come from this spec.

**What it is.** Our own daily counters in Postgres (migration **V51**, table `usage_daily`), fed by a no-identity
`POST /api/usage` from `web/src/analytics.ts` (no user id, guest id, league session or token is sent or stored).
The Redraft funnel (started, finished, gave up, left open, guest vs signed in, game of the day) is **not counted
in the browser**: it is read from `historical_game` rows plus a new nullable `started_as_guest` column. The
owner page is `/admin/usage`, behind the admin token. One new browser event: `result-shared`. **Spec 052's Umami
sink is a separate thing and is still inert without `VITE_UMAMI_WEBSITE_ID`; 076's own counters need no id.**

**VERIFIED by running it** (`specs/076-usage-analytics/verification.md`, local backend on port 8086, vite on
5186/5187, the built-in browser, a scratch logging proxy, shared local Postgres 5433):
- Views counted by in-app navigation on the Redraft, combined and league builds (five Redraft sends, five rows);
  a game room left open counts once; the signed-out landing is stored, not rejected.
- Nothing identifying: 42 captured `/api/usage` requests, none carrying `X-Sleeper-User`, `X-Guest-Id`,
  `X-League-Session`, `X-Admin-Token`, `Authorization`, `Cookie` or `Referer`; the stored columns are day, site,
  kind, route, name, props, league_id, sport, count.
- Abuse: 1,000 junk sends made 0 new rows; a 200-send burst from one address counted 60; 700 addresses counted
  600 (the site-wide ceiling); odd shapes and a crawler user agent were not counted; 28 rows after 2,622
  scripted and 43 browser sends.
- A failing collection address leaves the game working (three sends lost, no analytics exception). Opt-out
  (`localStorage['umami.disabled']`) stops sends. A locked league site sends nothing.
- Owner page numbers match psql row for row; days before counting read "not counted", never 0; the owner's
  signed-in games are left out when `APP_OWNER_SLEEPER_USER_ID` is set (5 started, 4 finished, 1 not finished,
  against 8 / 6 / 2 with it blank), and claimed guest games are not subtracted twice.
- Gate: `GET /api/admin/usage` is 403 without the token; bad ranges are 400. CORS preflight by curl only.
- Suites at verification time: web `tsc -b` clean, vitest 218 files, 3,607 passed, build passed. Backend full
  suite **3,070 tests, 48 skipped, 12 failed**. The same 12 (`TargetControllerIT` 8,
  `LeagueRepositorySuccessorIT` 2, `AdminDigestControllerIT` 1, `AccessControlMvcIT` 1) fail on unchanged main
  `d6a2ac4` against the same local database (run 2026-11-17), so they are local-data failures, not this change.
  The feature's own classes all pass.

**Fixed after verification, NOT re-checked in a browser:** V-02 long route templates now wrap on the owner page
(CSS, `.us-table`); V-01 the owner line now says shares include the owner's own; V-03 days before counting
collapse to one line. Web `tsc` clean, vitest 3,607 passed and build passed after those edits. One earlier full
vitest run showed 1 failure that was not identified and did not recur in two re-runs.

**NOT VERIFIED / not run:** a real clipboard or share-sheet share (clipboard was stubbed); an NFL Redraft game
(no NFL season is loaded locally); an NBA league view or two leagues; the 10,000-address cap, a database failure
during a send and the vocabulary guard; SC-009 (not timed); a production build (only `vite dev` was driven); the
phone layout after the V-02 fix.

**Owed after deploy:**
- **Deploy the backend before the web.** Apply V51 and the `started_as_guest` backfill on production, and check
  both landed.
- `X-Real-IP` is what Railway delivers. If not, the whole site shares one 60 a minute bucket; watch the
  "usage sends not counted" INFO line (`limited=`).
- A real cross-origin keepalive send from `www.ballknowers.co` and `leagues.ballknowers.co` lands a row (every
  browser send in verification was same-origin through the vite proxy).
- CSP report-only shows nothing new.
- `APP_OWNER_SLEEPER_USER_ID` set in production if the owner's games should be left out of the funnel.

**Hand-set guesses, not measured:** 60 sends a minute per address, 10,000 tracked addresses, 600 writes a minute
site-wide, the crawler word list.

**Decisions the session took that Allan can overrule:**
- The owner's signed-in games are left out of the funnel numbers (shares cannot be, they carry no identity).
- No game-started or draft-finished browser events: the rows count them.
- The wording "finished" vs "not finished".

**Local database.** Verification left `historical_game` ids 605 to 609 (NBA, owned by the made-up id
`verify076-owner`) in the shared `draftsim` database on 5433. V51 is applied there too; `usage_daily` was
emptied again.

## UPDATE 2026-11-17: spec 074 (Ball Knowers Redraft: rename, static season pages, guests) built and verified locally; NOT committed, NOT deployed

**Amended 2026-11-18:** merged and deployed 2026-11-17 (`e6a63a9`, `d6a2ac4`). Next item 2's V-02 and V-05 were
re-checked on prod 2026-11-18 and pass; V-04 and the guest flow were not. Football pages were checked on prod
(curl 2026-11-17, browser 2026-11-18), which covers the intent of item 3 for real data; T047's fixture rebuild is
still not done.

**Read this block first for 074.** The sections below it do not cover specs 063 to 073 either. Check
`git log origin/main` and `claude/` before trusting them.

**State in plain words:** built, reviewed five ways, fixed once, live-verified locally. A second small fix pass
for the verification defects V-02 to V-08 is **under way and not re-verified**. Nothing is committed.
Branch `074-redraft-seo`, worktree `.claude/worktrees/074-redraft-seo`, on top of `origin/main` `81c780e`.
**Commit, push and deploy wait for Allan.** Spec folder: `specs/074-redraft-seo/`.

**What it is.** The public game "Time Machine" is now **Ball Knowers Redraft** (the `VITE_SITE` value, file
and CSS names keep the old word). The Redraft site build writes static pages from data it fetches from the
backend at build time: a page per offered season (`/nba/<label>`, `/nfl/<label>`), the two sport indexes,
`/daily`, a real 404, a noindex app shell and a sitemap. The web container runs `serve` without `-s`, with a
per-site `serve.site.json` generated by the build. Guests can play without signing in (`X-Guest-Id`: the daily
every day, plus one season of their choice, enforced by the server) and claim their games when they sign in.
A chosen-season game never counts toward XP, achievements, streaks or best and average draft score. A
finished game is readable by anyone at `/game/<id>`, in a reduced form while it is today's daily. Migration
**V50**. Public routes live under `/api/history/public/**`. The 29-finding plan review (1 critical: the
routes would have been locked in production) is `plan-review.md`; the cross-artifact analysis is in
`tasks.md`; the five implementation reviews and the fix pass are `code-review.md` and `review-fixes.md`.
Deploy steps are in `DEPLOY.md` "Ball Knowers Redraft: static season pages and search". Lessons 56 to 61
in `claude/lessons.md` come from this spec.

**VERIFIED by running it** (`specs/074-redraft-seo/verification.md`, 2026-11-17, local backend on
`draftsim_074`, port 8081, plus the real `serve` command and the built-in browser):
- Basketball only, 47 local seasons: all 50 indexable pages have their own title, description and canonical and
  carry their content without scripts (2,867 player rows compared with the backend: 0 problems); the sitemap
  has exactly those 50; unoffered seasons and made-up paths answer a real 404; old app addresses answer a
  noindex shell; the league-site build is unchanged and the combined build builds with no dead links.
- Page numbers against real games of the same season (65 point comparisons, 25 position ranks, 63 going-in
  ranks, 43 weeks-played: 0 mismatches), and earlier 0 mismatches over three seasons (`t017-measurements.md`).
- Guest flow in a browser: the one-chosen-season limit is refused by the server (403 `GUEST_LIMIT`), signing in
  from the limit panel lifts it without a reload, claim moves games once each, a chosen game earns nothing,
  today's shared daily is reduced, a finished game reads in the third person for a stranger.
- Suites at verification time: backend **3020 tests, 13 failed, 48 skipped** (12 are the baseline named in
  `t001-local-data.md`; the 13th is a flake, V-07, which passed on re-run); web **215 files, 3540 tests, all
  pass**; `tsc -b` clean; Redraft, leagues and combined builds all build.
- Cold cost of the season fetch: 47 NBA seasons in 39.4 s, one after another. The JVM ran C1-only with the
  default heap, **not `-Xmx1024m`** (`t017-measurements.md`).

**Corrected 2026-11-17, after this block was written: the link-preview image is now re-rendered and reads "Ball Knowers Redraft" (Allan approved the renderer install; the PNG was opened and checked; T030 ticked). What follows is the earlier state, kept as written.** Was: FAILS a requirement until done: the link-preview image. `web/public/og-image-tm.png` still reads "Time
Machine" and "Free with a Sleeper username". The SVG source is reworded; the PNG was never re-rendered, and
every page's `og:image` points at it. That breaks spec FR-001 and US2.1 (verification V-01, code-review CR-01;
task T030 is unticked). Re-rendering needs `@resvg/resvg-js`, whose install was denied to a subagent and
**awaits Allan's go-ahead**; then look at the PNG.

**ASSUMED / NOT RUN:**
- **Football against real data: not run.** There are no NFL seasons in `draftsim_074`. Every football page, the
  football daily, football counts and the football `pointsNote` are checked only by unit tests and the fixture.
  T047's "build against production-shaped data with both sports and rebuild the fixture from real output" is
  **not done** (T047 unticked): verification built against the local backend with NBA only and
  `REDRAFT_ALLOW_EMPTY_SPORT=1`.
- **Production: not run.** No deploy, no Railway build, so the build's network path to the backend, Railway's
  edge in front of `serve`, the production CORS list and the CSP `connect-src` are unverified.
- Search engines, Search Console, Bing, link-preview renderers, screen readers, 200% zoom, a browser with
  scripts off, a true private window, the midnight ET rollover, the real share sheet: not run.
- **Found in verification, fixed in fix pass 2 (suites green: web 215 files, 3555 tests; backend 3020 tests with the 12 baseline failures), NOT re-verified in a browser:** V-02 focus lands on `<body>` after a
  client-side move into a season page; V-03 a build made with `REDRAFT_ALLOW_EMPTY_SPORT=1` still talks about
  football; V-04 a signed-in visitor sees the guest markup until the bundle mounts (reasoned); V-05 two touch
  targets under 44px (footer links 43, `.tm-fold-link` 21); V-06 the "behind" arrow is 4.45:1; V-07 a test
  flake on id substrings; V-08 ten small copy and behaviour items (a to j in `verification.md`).
- **The 12 baseline backend failures** (`AccessControlMvcIT.draftRoutesAre404WithNoIdentity`,
  `AdminDigestControllerIT.anExplicitDateIsAccepted`, eight in `TargetControllerIT`, two in
  `LeagueRepositorySuccessorIT`) fail on the untouched branch too. Their cause was **not investigated**;
  "needs local league data" is a guess.
- Heap of the season summaries alongside real traffic under `-Xmx1024m`: **unmeasured**.

**Decisions the session took that Allan can overrule:**
- A shared result of **today's daily** is reduced (finish, record, score, squares; no names) until midnight ET.
- An **abandoned chosen-season game still spends the guest's allowance**.
- Shared results are written in the **third person**.
- Season search descriptions **name no players** (the page folds the outcome as a spoiler). This overrules
  `contracts/pages.md`.
- **CR-02 accepted:** a guest daily can be replayed under throwaway guest ids before signing in, and the
  game that is claimed earns XP and a streak. The alternative is a `claimed` flag that keeps the game in history
  but earns nothing.
- **CR-03 accepted:** the daily names its season before the draft, and that season's public page is an answer
  key (a famous season is an answer key anyway). The independent part, bucketed marks instead of raw ranks in
  the reduced view, is fixed.

**Owed (Allan), none of it doable from the repo** (`DEPLOY.md` has the detail):
- Make `ballknowers.co` redirect to `www` with a **301** at the registrar (measured **302** on 2026-11-17).
- Verify the site in Google Search Console and Bing Webmaster Tools; submit `sitemap.xml`.
- After two to four weeks: pages indexed, and visits to the season-page route as a whole (analytics records
  route templates, not individual seasons). No ranking or traffic is expected or promised.

**Follow-ups, not started:**
- **Spec 075, an email sign-in link.** Allan's choice for what an "account" is; needs an outside email
  service. Guests then get a third owner namespace and reuse `claim`.
- **Unclaimed guest games have no retention rule**: they stay in `historical_game` forever.
- A guest id is a bearer credential (CR-11): knowing it is enough to read that guest's drafting games and to
  claim them. Nothing the server returns exposes it; keep it that way.

**Local database.** This feature uses **`draftsim_074`** on the 5433 cluster, a clone of `draftsim`. Reason:
V50 applied to the shared `draftsim` would make Flyway refuse to start for every other session whose branch
has no V50. Run the backend with `DB_URL=jdbc:postgresql://localhost:5433/draftsim_074`. Verification
deleted the 12 games it made; the sequences were not reset.

**Next:**
1. DONE 2026-11-17 (image re-rendered, see the correction above). Was: Allan: say yes or no to installing `@resvg/resvg-js`; then re-render `og-image-tm.png`, look at it, tick T030.
2. Re-check fix pass 2 in the browser (V-02 focus after moving between season pages, V-04 no guest flash for a signed-in visitor, V-05 touch heights); the suites were run after it, the browser was not.
3. Import NFL seasons into `draftsim_074` (or run the checks on a copy of production's data) and re-verify the
   football pages, the football daily and the sitemap count; then close T047.
4. Allan: overrule or confirm the decisions above, then commit, push and deploy in the order `DEPLOY.md` gives
   (backend first, then web, then the post-deploy checklist).

## CURRENT STATE 2026-11-05 (read this first; the UPDATE entries below are history)

**Amended 2026-11-13:** this block stops at 055. Read "UPDATE 2026-11-13" below first for 056–062 and
the latest prod check.

Checked against `git log origin/main` (tip `0446524`, 2026-11-02), `gh pr list` and the branch refs
on 2026-11-03. **Amended in place:** the 10-23 → 10-28 UPDATE headers below say "NOT committed" for
specs 045–052. That went stale. All of them merged since (PRs #45–#52), and 054 merged directly.
Merging to `main` deploys both Railway services. Merged is a git fact; where prod was actually
looked at, the line says so.

**Merged to main:** 044 lock-ins (prod checked), 045 matchups live season (prod not checked), 046 ADP
compare + auction board, 047 hall of fame, 048 weekly pot (prod checked), 049 compare two players, 050
landing page, 051 Trending Tony, 052 analytics (the Umami sink is inert until Allan sets `VITE_UMAMI_WEBSITE_ID`; spec 076's own counters do not need it), 054
weekly median what-if (prod checked 11-03: drift 2025=4 / 2024=0, two 2024 playoff-line crossings).
Also merged earlier: 032–037, 039–041, 043.

**Merged 2026-11-05 (main `7f9516e`), 053 first, then 055,** because Flyway's `outOfOrder` is unset
(false). If V44 had deployed before V43, the boot after 053 merged would have failed validation.
- **053 Time Machine** (PR #53, V43). The 11-02 UPDATE entry below still says "NOT committed"; that is
  stale. Prod still owes: Allan accepting the Kaggle provenance, a Railway volume-room check, then the
  one-off admin import (`POST /api/admin/historical/import {"part":"ALL"}`) and a `VACUUM`. See
  `specs/053-historical-draft-game/`.
- **055 official week scores** (V44 `roster_fpts_snapshot`). **Deadline:** prod has to capture fpts at
  leg 2 *and* leg 3, and leg 2 ends when week 3 scores (~11-09/10). Owed: 12 rows at `through_week`
  2 on prod. After week 3 scores, compare fpts(3)−fpts(2) with the Sleeper app.
- **Checked before the push** on a fresh Postgres (V1–V44 applied in order):
  - web 2,750/2,750 passing; tsc and build clean.
  - backend 2,683 tests, 13 failed, 54 skipped. The same 13 fail on unmerged `0446524` against the
    same DB. They need real data (an NFL board, the NBA league chain), so they're not from the merge.

**Not on main, in order of urgency:**

1. ~~055~~ and ~~053~~: merged, see above.
3. **Weekly report counts the median game in W-L**: branch `fix-weekly-report-median-record`
   (`3aa2bb9`, **unpushed**, no PR), no migration. It also carries `claude/nba-2026-score-drift.md`.
   Open question: Sleeper's tie-break at the median.
4. **038 Season Wrapped**: planned and reviewed, T001 measured, nothing built. Worktree
   `.claude/worktrees/038-season-wrapped` (off `abf839c`, now far behind main). Next: T002.
5. **021 codebase cleanup**: committed locally, never pushed, off `7b7238e` (October). It needs a
   rebase over ~30 merged specs before its parity method means anything again.

**Scheduled / owed measurements:**
- **Week-3 Sleeper poller** (Windows task `BallKnowers-week3-sleeper-poller`, Sun 11-08 21:00 CT →
  Tue 11-10 19:00 CT). Run its `analyze.py` afterwards. It names the first snapshot where
  `/matchups/3` equals Δfpts on 12/12 rosters, which is the earliest safe NBA 2026 re-ingest. Then
  delete the task. **Never re-ingest NBA 2026 weeks from `/matchups` before that.**
- After 055 deploys: 12 rows at `through_week` 2 on prod. After week 3 scores, compare
  fpts(3)−fpts(2) with Sleeper-app numbers.
- Open, not investigated: prod's stored NBA 2026 week 1–2 scores differ from `/matchups` on 22/24
  roster-weeks, and neither matches Sleeper's official record (`claude/nba-2026-score-drift.md`).
- 020 AI recap is deployed but inert. It needs Allan's `ANTHROPIC_API_KEY` for T036.

**Local-only state:** the main checkout (`C:\Users\allan\source\draft-sim`) is parked on the old
`017-nba-schedule-grid` branch with uncommitted edits from several sessions. Don't read its
HANDOFF.md as current; this file on `main` is the one.
## UPDATE 2026-11-13: prod check of 058, 061 and 062; the CURRENT STATE block above is behind

**Amended 2026-11-13:** the CURRENT STATE block is dated 11-05 and does not cover what merged after it.
Per `git log origin/main` (tip `1369668`): 056 Football Time Machine, 057 commissioner score override
(PR #54), 058 Trending Tony by share of pickups (PR #55), 059 mock-manager scoping (PR #56), 060 project
subagents (PR #57), 061 site redesign (PR #58), 062 Time Machine bot temperature 0.25 (PR #59). The
weekly-report median fix it lists as unpushed is on main too (`ffbdf74`). No pushed feature branch is
waiting to merge.

**Checked on prod 2026-11-13**, in the browser pane, signed in as popsharky, league "Ball Knowers"
(NBA 2026). Read-only: nothing was written.
- `api.ballknowers.co/api/health`: `up`, `weightsLoaded: true`.
- **061 verified.** Top bar, league tabs, Season sub-tabs, Barlow fonts and the new palette render. At
  375px the bottom bar and the More sheet work and the page does not scroll sideways. All ten API calls
  on league home returned 200; no console errors.
- **058 verified.** The Trending Tony ranks by share of judged pickups (83.3%, 71.4%, 40%...), and a
  team row in the full standings opens its players with their trending rank.
- **062 consistent, not proven.** Allan's in-progress 1972-73 basketball game (game 4, 49 picks in) has
  taken 48 of the board's top 49 players. That fits a low temperature; the configured 0.25 cannot be
  read from outside. No picks were made and no new game was started.

**Not checked:** Football Time Machine, a bot-only game run to the end on prod, the draft room and mock
room under the new shell, 059 mock-manager scoping.

**Still owed (unchanged, not looked at):** 055's 12 rows at `through_week` 2 on prod (its ~11-09
deadline has passed), 057's real week 1-2 score entry, the NBA 2026 score drift.

**Seen in passing, not investigated:**
- The signed-in home page's player spotlight read "Top players · Mon, Nov 9" on Nov 13.
- Power rankings show week 2 with 1 of 12 ballots while matchups are scored through week 3.
- The Time Machine board says "ranked by last season's points", but the order matches fantasy points
  per game (a 43-game player sits above 82-game players with nearly twice his total). Per-game is a
  reading of six rows, not a check of the code.

**Next:** 038 Season Wrapped (T002; its worktree needs a rebase), then the Time Machine audit leftovers
(landing page, stub weeks, lopsided bot rosters).

## UPDATE 2026-11-08: spec 056 (Football Time Machine) MERGED to main and DEPLOYED (both services); prod import done (26 seasons); browser-checked on prod

An NFL copy of 053, 2000–2025, on nflverse data. Details, reviews and the verification record are in
`specs/056-nfl-historical-draft-game/` (`verification.md` says what was run and what wasn't).

**Merge and deploy order. Get this right or prod's boot fails:**
1. ~~057 (commissioner score override, V45) merges and deploys first.~~ **Amended 2026-11-08 (Allan's
   call):** 057 was still uncommitted, so 056 merged first as V46. **057 must renumber its migration to
   V47 before it merges.** Flyway's `outOfOrder` is false, so a V45 arriving after V46 is refused. V45
   is left as a permanent gap; V45 was never applied anywhere in prod.
2. **Before 056's V46 runs, count `historical_game` rows in prod** (SC-008: those basketball games must
   reopen unchanged afterwards).
3. **Web before backend.** `sport` is now required on the history endpoints, with no default, so the old
   web gets 400s from the new backend. The new web works against the old backend (it reads a missing
   `sport` as basketball and hides Football until NFL seasons exist). Railway deploys both on a merge, so
   check which service finishes first, or deploy web by hand first.
4. **Then run the import:** `POST /api/admin/historical/import {"part":"NFLVERSE"}` (27 seasons, 1999–2025;
   1999 is only the prior-season line for 2000).

**Prod (2026-11-08):** backend on V46, NFLVERSE import done (26 seasons), one football game played end to end
on prod (see `verification.md`). The first web build failed on Railway but never reproduced (same commit built locally, and the next push
built on Railway); the web is live and browser-checked. Prod has no NBA history seasons at all: 053's own
import is still owed there, so Basketball can't be played on prod yet.

**Open for Allan:**
- **S2:** bots stack bench QBs (2.87 per bot roster, measured). Left unchanged.
- **Not run:** a real-data pass over every same-name pair (SC-007), and a live check of the new web against a
  real 053 backend (only vitest fixtures cover it).

**Local cleanup:** the scratch Postgres is docker `draftsim-pg-056` on 5439. Its `draftsim` DB still records
the pre-renumber V45 row, so recreate it before reuse or remove it (`docker rm -f draftsim-pg-056`).

## UPDATE 2026-11-02: spec 053 (Time Machine, historical draft game) built; NOT committed, NOT deployed, NOT browser-verified

- **What:** backend `historical/*` plus `api/Historical*Controller`, migration V43, resources in `historical/`, and the
  web pages `HistoricalDraft` / `HistoricalRoom` (rail entry "Time Machine"). Docs: `specs/053-historical-draft-game/`
  (`research-notes.md` has every measurement). Lives in worktree `.claude/worktrees/053-historical-draft-game`, branch
  `053-historical-draft-game`, uncommitted.
- **Verified:** full backend suite against a scratch Postgres on 5438 and the web type check, vitest and build (see
  `research-notes.md` and `tasks.md` T029). Import of all 58 seasons ran locally (~2 min); game create and final pick
  measured at 100 to 750 ms. SC-005 source parity for 2018-19: 99.2% of players within 0.5 pts. **Not verified:** a
  real browser session, Railway, or concurrent users.
- **Deploy order:** backend first (applies V43), then web. Then run the import once as admin:
  `POST /api/admin/historical/import {"part":"ALL"}` with `X-Admin-Token`, and poll
  `GET /api/admin/historical/import/{jobId}`. **Run `VACUUM` on the `historical_*` tables after any re-import** (the
  per-season replace leaves dead tuples; 397 MB unvacuumed vs ~173 MB true locally). **Check the Railway volume has
  room first** (~173 MB measured locally, up to ~290 MB true mid-reimport); Railway itself was not measured.
- **Allan to accept before production (provenance):** the Kaggle dataset is CC0, but its season file is
  Basketball-Reference-shaped and its box scores came via NBA.com. We rely on the uploader's licence.
- **Known gaps, none hidden:** Sleeper ADP failed the leak check, so every season uses the fallback ranking.
  (The All-Star/Rising Stars/Cup-final defect found by the parity run is FIXED by the code-review pass: the Sleeper
  import drops exhibition games with `ScheduleGridService.exhibitionGames` and Cup finals with `weights.yml`
  `excluded-game-ids`; re-measured 99.2% as imported.) **Do not run a historical re-import while games are
  DRAFTING:** a re-import that re-keys a person makes that game fail at its last pick with a 409 ("re-imported while
  this game was in progress") instead of scoring him 0. Smaller gaps: Charles Jones
  1988-89 (96 game rows left off), no box rows for Loy Vaught 1990-95 and Ed O'Bannon 1995-96, Johnson/Smith-style
  same-name people are curated by hand in `historical-same-name.csv`. Full list in `research-notes.md`.

## UPDATE 2026-10-28: spec 052 (site analytics) built; NOT committed, NOT verified in a browser or on production

- **What:** cookie-free usage counts via Umami Cloud, front end only (`web/src/analytics.ts`; hooks in `AppShell`,
  `main.tsx` and five call sites; one disclosure sentence on the sign-in screen and the static landing; CSP origins in
  `web/serve.json`; build arg in `web/Dockerfile`). Docs are in `specs/052-site-analytics/`; DEPLOY.md has an
  "Analytics" section.
- **Verified:** unit tests and the type check and build (see `tasks.md` "Implementation notes"). **Not verified:**
  anything in a real browser, the script actually loading, the real payloads reaching Umami, the CSP in a browser.
- **Owed:** Allan creates the Umami account and website and sets `VITE_UMAMI_WEBSITE_ID` as a build variable on the
  frontend service; then the production checks in `specs/052-site-analytics/quickstart.md`. Off until that variable exists.
  *(Amended 2026-11-17 after spec 076: that covers the Umami sink only. Spec 076 adds our own counters in Postgres
  that need no id; see the 076 block at the top.)*

## UPDATE 2026-10-28: spec 051 (The Trending Tony award) built, reviewed and live-verified locally; NOT committed

- **What:** a 14th award for the manager with the most completed pickups of players in the top 15 of Sleeper's
  platform-wide trending-adds list at the time of the pickup. The worktree is `.claude/worktrees/051-trending-tony-award`,
  on branch `051-trending-tony-award` off main 7168753. Docs are in `specs/051-trending-tony-award/`: spec (amendments
  A1–A5), plan-review, code-review and verification.
- **Migration V42** (`sport_trending_snapshot`, `sport_trending_snapshot_entry`). It was free on every branch and
  worktree on 2026-10-27; **re-check before merge** (lesson #43).
- **No backfill is possible.** Before this, trending was overwritten on every fetch, and Sleeper only answers "now". History
  starts the day V42 deploys. Every earlier pickup is "not judged", and the card says so. Past seasons show the award
  as unavailable with that reason.
- **Owed after deploy:**
  - Count snapshots per sport after one day (SC-006). The guaranteed floor is the 11:00 UTC daily cron; visits add
    more.
  - Look at NBA 2026's card once a scored week has pickups within a day of a snapshot.
- **Measured, not assumed:** NBA's `throughWeek` excludes the week in play, so the card lags up to a week
  (verification V2b). The one backend failure, `PlayerTrendsReadIT`, fails identically on main; it is date-dependent.

## UPDATE 2026-10-26: spec 049 (Compare two players; renumbered from 048, which main's weekly-pot spec took) built, reviewed and live-verified locally; NOT committed

- **Where:** worktree `.claude/worktrees/048-player-compare`, branch `049-player-compare` (from `origin/main`
  `ec72031`, spec 047 merged), all uncommitted. Docs in `specs/049-player-compare/`: spec, plan (A1–A15 win),
  research, data-model, contracts, quickstart, plan-review (F1–F15), tasks (T001–T021 plus "Amended during build"),
  code-review (B1–B3, S1–S4, N1–N7, all fixed except N7, which was measured), verification.
- **What it is:** `/leagues/:id/compare?a=&b=`, basketball only. It shows two players' player-page figures side by
  side and marks the better value only on fantasy pts/game, minutes/game, PTS/REB/AST/STL/BLK/3PM per game, and
  turnover rate (lower). These are never marked: shooting %, TOV/g, PF, games, the season box-score total, games
  this week (Allan's calls on review F4/F5/F6). Windows that are short, stale or a small sample are withheld, with
  the reason shown. There is no verdict anywhere. Entry: "Compare with another player" on the player page.
- **Backend:** two additive fields on the player page response: `thisWeek {week, played, remaining,
  scheduleStored}` (lock-ins' `liveWeek` and counting, from the URL league) and `windowQualification` (the
  server's `qualify` per window + `lastN` + a new `stale` flag). No migration, no new endpoint.
- **Verified locally:** 10 pairs, 0 value/mark errors against an independent rule; 375 px with no scroll; football
  refusal; one-column 404; this-week counts equal the stored week-2 schedule. Not verified: production, a real
  `played > 0` week (local box scores end 10-21).
- **Owed:** commit, PR, deploy (Allan's go-ahead). Backend suite: 1 known failure,
  `HallOfFameServiceIT.nameLastPlaceOnlyWhenTheRuleCouldReadIt`, reproduced on unmodified main (spec 047 bracket
  backfill missing from the shared DB).

## UPDATE 2026-10-26: spec 048 (Weekly pot) built and live-verified locally; NOT committed

- **Where:** worktree `.claude/worktrees/048-weekly-high-score-ledger`, branch `048-weekly-high-score-ledger` (from
  `origin/main` ec72031), uncommitted. Docs in `specs/048-weekly-high-score-ledger/` (spec with clarifications and
  amendments, plan with A1–A15, research, data-model, contract, plan-review, tasks, code-review + fix pass,
  `verification.md`). Commit, PR and deploy need Allan's go-ahead.
- **What it does:** `GET /api/leagues/{id}/weekly-pot` and commissioner-only `PUT .../weekly-pot/settings`; page
  `/leagues/{id}/weekly-pot` ("Weekly pot" in the rail's season group). V41 `league_weekly_pot` (per league-season
  row). Pure `engine/WeeklyPotLedger` does the cents math; `WeeklyPotService` applies finality (`ScoredWeeks`), the
  regular-season bound and `LiveWeekSource.peek`. `LiveWeekSource.hasStarted` is now the one "week has started"
  rule, shared with the weekly report.
- **Scope decision for Allan:** ESPN leagues are refused in v1 (plan A9): ESPN's playoff start is in matchup
  periods while its scores are per scoring period.
- **Known gaps:** leagues with Sleeper `start_week` > 1 (not stored by ingest); tied weeks and NOT_FINAL/MISSING
  weeks only exercised by tests, not real data.
- **Local test noise:** `HallOfFameServiceIT` fails on 5433 because spec 047's bracket backfill was never run
  locally (West Coast 2025: 7 winners-bracket rows, 0 losers). Not a 048 regression.

## UPDATE 2026-10-24: spec 047 (Hall of fame) built; backend + vitest verified, browser check owed; NOT committed

- **Where:** worktree `.claude/worktrees/047-hall-of-fame`, branch `047-hall-of-fame` (from `origin/main` ebf4ee8),
  uncommitted. Docs in `specs/047-hall-of-fame/` (spec, plan with A1–A16, research R2 amended, data-model, contracts,
  plan-review, tasks T001–T036, `verification.md`, `baseline/`). Commit, PR and deploy need Allan's go-ahead.
- **What it does:**
  - `GET /api/leagues/{id}/trophy-case`: one row per completed season (champion, runner-up, points leader(s), last
    place). Champion is now `engine/ChampionRule`, called by History, careers and the trophy case.
  - `Rivalries.discovery` (always present, optional in `api.ts` for deploy skew): mostPlayed / closest / lopsided /
    playoff, built from the matrix's own `calc` map. `RivalryService.chainGames` + `pairCalc` are package-visible so
    the hall of fame reuses them.
  - `GET /api/managers/{id}/rivals`: nemesis and victim per league chain, restricted to the caller's leagues (the
    chain is walked backward from the manager's newest *visible* season; an operator sees all).
  - **V40 `league_losers_bracket_match`** (same columns as V33) and `SleeperClient.losersBracket`;
    `BracketIngestService` now writes both brackets in its one write path.
  - `AwardWinners` extracted from `Superlatives.tsx` (no visual change), reused by the trophy case's Awards toggle.
- **Last place is built, and refuses on doubt** (`engine/LastPlaceRule`): the losers bracket's direction is read from
  stored week scores. Measured on the scratch DB after the backfill: "(Foot) Ball Knowers" 2025 → roster 2
  (TOILET_BOWL), West Coast 2025 → roster 10 (CONSOLATION), both NBA seasons → MIXED_DIRECTION (refused).
  West Coast 2026's 14-team shape is unmeasured; the rule's arithmetic refuses anything it doesn't fit.
- **Post-deploy step (do not skip):** after V40 ships, run the bracket backfill once per chain —
  `POST /api/ingest/brackets/{sleeperLeagueId}` with `X-Admin-Token`, for "(Foot) Ball Knowers", "Ball Knowers" (NBA),
  West Coast and fantasy. Never during a live draft. Until then finished seasons show runner-up "not available" and
  last place "not reported" (FBK 2025 has no stored bracket in prod either).
- **Owed:** the browser check (T035) at desktop and 375px, for one NFL and one NBA league; reading
  `specs/047-hall-of-fame/verification.md` for what was and wasn't run.
- **Amendments to the tasks** are in `specs/047-hall-of-fame/tasks.md` under "Amended during build" (the playoff
  list has no meetings floor; `NO_SCORES` is a seventh last-place reason).

## UPDATE 2026-10-23: spec 045 (Matchups shows the live season, then lock-ins on Matchups) built and live-verified locally; NOT committed

The "NEXT UP" brief below is built.

- **Where:** worktree `.claude/worktrees/045-matchups-live-season`, branch `045-matchups-live-season` (from
  `origin/main` 5512cd7), all uncommitted. The docs are in `specs/045-matchups-live-season/`:
  - spec (clarified: option (a) live scores; other pages name `PLAYED_WEEKS` and keep their behaviour)
  - plan (its A1–A18 amendments win)
  - research, data-model, contracts, quickstart
  - plan-review (F1–F20), tasks (T001–T033), code-review (B1–B2, S1–S4, N1–N8, fixes applied)
  - verification
  - baseline/after captures, made with `scripts/045/`
- **What it does:**
  - The one-argument `LeagueSeasonResolver.resolve(String)` is gone; every caller names a rule.
  - `Rule.LIVE_WEEK` is for Matchups only.
  - `LiveWeekSource` reads Sleeper's live `leg` + `/matchups/{leg}`, with its own timed-out RestClient, single-flight
    reads, and a 60 s / failure-TTL cache.
  - Matchups shows the unstored live week, labelled in progress, with Leading/Trailing (never Won) and no rankings or awards.
  - Per-side Lock/Wait calls on a live NBA week, and per-side provable locks on a final week.
  - New `/lock-ins?week=N`. Without `week`, the response is byte-identical to main.
  - Recap stays on `PLAYED_WEEKS` and refuses live weeks.
  - There's no migration.
- **Scope note (amended after plan review F3):** the league home's matchup block and the football spotlight follow
  Matchups to the live week, because they read the same response. The NFL current week now also shows live (spec
  assumption: both sports).
- **Measured:**
  - Backend 2269 tests, 0 failed, 6 skipped (the known `PlayerStatsLeaderboardReadIT`).
  - Web: full vitest 2397 passed, `tsc` and build clean.
  - Live, against Sleeper: NBA 2026 week 1 has 12/12 sides equal to `/matchups/1`, and NFL week 7 has 0 mismatches.
  - `/lock-ins?week=5` (2025): 64 locks, matching the player form.
  - The 121-endpoint before/after capture shows only the intended NBA 2026 `/0` change, plus a pre-existing float wobble.
- **Owed:**
  - Commit, PR and deploy need Allan's go-ahead.
  - Not verified live: the NBA week 1→2 rollover (~10-26/27), the "week hasn't started" refusal (NFL Tue/Wed), and
    true-cold `/lock-ins` latency.
  - At the week-2 rollover, also measure whether NBA `last_scored_leg` tracks the current leg (spec "Owed").

## BUILT + LIVE-VERIFIED LOCALLY (2026-10-23): spec 046, ADP compare + live auction board. NOT committed

**Worktree** `.claude/worktrees/046-adp-compare-auction-board`, branch `046-adp-compare-auction-board`,
fast-forwarded to main `48371dd` (spec 045) with all 046 work on top, uncommitted. Commit, PR and deploy need
Allan's go-ahead.

- **What it is.** A league page at `/leagues/:id/adp`:
  - It compares Sleeper dynasty ADP, Sleeper redraft ADP, Yahoo ADP, and Yahoo average auction price.
  - Rows are tinted green or red when Yahoo and Sleeper disagree by a big gap.
  - Trust-Yahoo sliders give a "Blend $" price, rescaled to the league's shape.
  - For auction drafts it adds a live mode: team budgets, max bid, a sales feed.
  - Auction picks are also excluded from every snake-order model (profiles, `adp_at_time`, grades,
    the simulator). Nothing filters by `draft_type` today.
- **Why.** Allan used a standalone prototype live in "Legacy Ball Knowers"' $200 dynasty auction on
  2026-10-21 and asked for it in the site.
- **Read.**
  - The brief: `claude/adp-compare-and-auction-board.md`
  - The prototype: `claude/prototypes/auction-board.html`
  - The spec and plan: `specs/046-adp-compare-auction-board/`
- **State.** The whole pipeline ran: spec, plan, plan review (17 findings), tasks and analyze, build (Sonnet), code
  review (13 findings, all fixed), and live verification. Details are in `specs/046-.../verification.md`.
  - **Measured with the old code** (`baseline/README.md`): ingesting the auction changed **all 47** NBA profiles.
  - **With the new code:** 44/44 real profiles are identical, and the two auction-only managers are NEUTRAL with 0
    drafts.
  - **Live:** budgets sum to $18 left (matches Sleeper), sale-to-screen median 1.55s and max 2.15s over 12 sales
    (stub Sleeper), refusals return 409, and routing redirects. The page was checked at desktop and 375px.
  - **Live verification also found and fixed 4 bugs:**
    1. The season rule picked a stray 2099 IT league.
    2. The green/red tints rendered teal/purple (`color-mix in oklch`; lessons #51).
    3. The legend wrapped wrong.
    4. The phone budget grid ran one card per row.
- **Not covered:** a real in-progress Sleeper auction, production, and an ESPN NBA league's page (IT only).
- **Not checked:** whether production ever ingested Legacy Ball Knowers. If it did, production NBA profiles are
  polluted until this ships and the league is re-ingested.
- **Scratch DB:** docker container `draftsim-pg-046` on 5436 (a copy of 5433 plus test residue). Delete it when
  done: `docker rm -f draftsim-pg-046`.
- **Migration.** V39 is still free on main `48371dd` (2026-10-23); re-check before merging.
- **POST-DEPLOY STEP (code review C2): re-ingest "Legacy Ball Knowers".** Run
  `POST /api/ingest/all/1415422393706455040` (admin token) after V39 + the code are live. Until then the completed
  230-pick auction has `draft.budget = NULL` and every `draft_pick.amount = NULL` (ingested before this spec), so the
  page shows one "prices haven't been ingested yet" line, no budgets and no Blend $. Nothing in the daily refresh
  re-ingests a complete draft. `/all` also refits the NBA profiles (`profilesWritten`): check they are unchanged for
  managers with snake history, and that the auction draft contributes nothing. **Do not run it during a live draft**
  (the warning in the 2026-10 draft-night notes below: `/ingest/all` calls `replacePicks` and the board rebuild stalls
  the poller). It is safe here only because this draft is complete and no NBA draft is running; check first.
- **Review fixes applied 2026-10-23:** see "Fixes applied" at the end of `specs/046-adp-compare-auction-board/code-review.md`.

---

## NEXT UP (written 2026-10-23): fix Matchups showing 2025, then add lock-ins to Matchups

Allan asked for this order: **fix first, then add.** Nothing here is built yet. It's a brief for the next
session, and a candidate for `/speckit-specify` (spec 045).

### 1. FIX FIRST: Matchups & awards still shows 2025 while the 2026 NBA season is live

**Reproduced 2026-10-23** on the spec-044 local backend, as a member of the NBA league:

- `GET /api/leagues/1339351318115946496/weekly-report/0` (the 2026 league) returns `season: 2025`,
  `requestedSeason: 2026`, `week: 21`.
- Asking for week 1 explicitly (`/weekly-report/1`) returns **2025's** week 1.
- Allan sees the same on prod.

**Cause (read, not a crash):** it's a deliberate fallback that has outlived its moment.

- `WeeklyReportService.java:188` calls `seasons.resolve(sleeperLeagueId)`.
- That one-argument overload (`LeagueSeasonResolver.java:75`) **defaults** to `Rule.PLAYED_WEEKS`, which means
  "at least one stored `roster_week_points` week".
- 2026 has games played since 10-20 but no stored fantasy week yet, so the resolver walks back to 2025.
- The page does show a `SeasonFallbackNote` (`WeeklyReport.tsx:167`), but in a live week that's the wrong answer,
  not a disclosure.
- The resolver's own javadoc says the rule is "a required argument everywhere, never defaulted", yet the
  one-argument overload defaults it. That is the "optional params that encode rules" class (memory).

**Same rule, other pages.** Each of these calls the defaulted `resolve(String)` and will show 2025 until 2026's
first week is stored:

- `ExpectedWinsService` (`:361`, `:373`)
- `PlayoffOddsService:311`
- `RosterManagementService:140`
- `SeasonSuperlativesService:254`
- `SuperlativesController`
- `DraftGrades`, `ManagerCareer`, `NextMatchup`, `PlayerSpotlight`, `Rivalry`, `ScheduleGrid` (grep
  `LeagueSeasonResolver`)

`PlayerStatsService` (`:305`, `:471`) already passes `Rule.STORED_GAMES` explicitly. Decide per page. Don't flip
them all blindly: some (Superlatives, Expected wins) honestly have nothing to say before a week is scored.

**Open design question for Matchups (decide before building):**

- (a) Treat a season whose current week is in progress (league not complete, `currentLeg` ≥ 1, games stored) as
  the one to show, with a "week 1 in progress" state built from Sleeper's live `/matchups/{week}`. This is the
  honest "this week" view.
- (b) Show 2026 with "no week scored yet" until week 1 is final (~10-26).
- (c) Keep the fallback but let an explicit rail pick of 2026 stick.

(a) is the one that makes "Matchups" mean *this* week. Note that the current week has no `roster_week_points`
row, so in-progress points must come live from Sleeper (`SleeperClient` `/league/{id}/matchups/{week}`, the way
`LineupCheckService` reads rosters live).

**Done when:**

- The 2026 league's Matchups page shows 2026 during a live week.
- Past seasons are unchanged.
- The fallback note only appears when it's actually true.
- One-argument `resolve(String)` is gone or no longer defaults; every caller names its rule.
- A test pins opening-week behaviour, with games stored and no scored week.

### 2. THEN ADD: lock-ins on the Matchups page (from spec 044)

Spec 044 (merged as PR #42, deployed) has all the data. Matchups just needs to read it per matchup:

- **This week (live):** in each matchup card, both sides' starters' **Lock / Wait** calls. Use
  `GET /api/leagues/{id}/lock-ins` → `live.calls[]`, which is keyed by `rosterId`, so pair it to the matchup's two
  rosters. Show the latest game, the margin, the baseline label, games left, and the bar for that many games left.
  The calls already omit games still in progress or no longer lockable (044 code review B1, B2, P4).
  - Reuse the 60 s live TTL cache and **one** Sleeper rosters call per page load. Don't make one per matchup.
- **Past weeks:** for the week on screen, which games each manager locked and at what margin, e.g.
  "Mitchell +54% (2 left)". `/lock-ins` today narrows only by `?player=`, so add a `?week=` filter that returns
  that week's provable locks with manager attribution. Keep the 044 rules: provable locks only, the baseline kind
  named, no pooling with projections.
- **Depends on item 1.** Until Matchups shows 2026, there's no live week on the page to attach calls to.
- **Honesty rules carry over from 044:**
  - Locks are inferred; say so.
  - The thresholds are a rule learned from past weeks.
  - A STAND_IN or LAST_SEASON baseline is labelled as such, in the tweet and the card alike (044 P5).
  - NBA lock-in leagues only (`game_mode` 1 plus the share gate). Football's Matchups page is unchanged.

**Owed from 044, still open:**

- Check projection-baseline margins on prod after 2026 week 1 is final (~10-26).
- Paste the digest lock-in card into X.

## UPDATE 2026-10-22: spec 044 (lock-ins: margins, Lock/Wait calls, digest card) built and live-verified locally; since merged (PR #42, bff7640) and deployed (prod bundle and API route checked 2026-10-23)

- **Where:** worktree `.claude/worktrees/044-lock-in-threshold`, branch `044-lock-in-threshold` (from
  `origin/main` 7064eb5). The docs are in `specs/044-lock-in-threshold/`:
  - spec, with two clarify sessions and amendments shown in place
  - plan (its "Amended after plan review" section wins)
  - research (R2 v2 / R8 / R11 supersede the first tables)
  - data-model, contracts, quickstart
  - plan-review (F1–F14), tasks (T001–T040), code-review (B1–B2, S1–S4, N1–N4, P1–P5, with fixes), verification
- **What it does:** `GET /api/leagues/{id}/lock-ins[?player=&live=]`, a Lock-ins section on League analysis,
  a `lock-ins` tab on the player page, and `lockInCalls` on the admin digest. There's no migration.
- **Measured:**
  - **The default is the last scheduled game.** Bench players, who can't lock, are credited their last game in
    860/864 and 848/865 weeks.
  - **Inference.** Real inference failures are 0. Every "unmatched" credit is a 0 from defaulting onto a missed
    last game.
  - **Margins.** Locks land at a median +36% (2024) / +39% (2025) above the player's season-to-date average.
  - **Thresholds.** The 2024 + 2025 thresholds are +7 / +25 / +36 / +44% for 1 / 2 / 3 / 4+ games left.
  - **Out-of-sample.** Fitted on 2024 and applied to 2025, the rule scores +0.33 points per starter-week over
    what managers were credited.
- **SC-002 amended and accepted (Allan, 2026-10-22):** the bar went from "≥95% unique match" (2024 measured
  94.7%) to "real unmatched ≤ 1%".
- **Assumed, not measured:**
  - That `game_mode: 1` means lock-in. It's inferred from the settings and the data, with no Sleeper docs.
  - That only the latest game can be locked. Allan stated this; it wasn't measured.
- **Owed:**
  - Check projection-baseline margins on prod after 2026 week 1 is final (~10-26).
  - Paste the lock-in card into X.
  - Commit, PR and deploy need Allan's go-ahead.
- **Unrelated, pre-existing:** `BoardRepositoryLatestBeforeIT.theDraftRowCarriesTheScheduledStartTimeFromBothQueries`
  fails on clean `origin/main` too (checked 2026-10-22).

## UPDATE 2026-10-22: spec 041 (memory: JVM settings) built, verified locally, pushed on branch `041-memory-footprint` (PR to open), NOT deployed

- **Where:** worktree `.claude/worktrees/041-memory-footprint`, branch `041-memory-footprint` (from `origin/main` c987b92; main has since merged 042 and 043, and neither touches these files, but sync before the PR). Docs are in `specs/041-memory-footprint/`: spec (rescoped, with amendment notes), plan, research, plan-review (F1–F16), tasks, baseline, verification, code-review. Scripts are in `scripts/memory/`.
- **What it does:** the Dockerfile ENTRYPOINT now runs `java -XX:+UseG1GC -Xmx1024m -XX:G1PeriodicGCInterval=60000 $JAVA_OPTS`. `JAVA_OPTS` is empty and is for extra flags only. `config/JvmSettingsLogger` logs `JVM settings: maxHeapMb=… gc=… flags=[…]` at startup. `DEPLOY.md` "Memory" is rewritten, and lessons #49 is added.
- **Scope cut (Allan, 2026-10-20):** JVM settings only. Not built: the streaming Monte Carlo fold, cache limits, and frontend (20 MB in prod). The plan review showed the "ratchet" that started this was a 4 h-bucket artefact (lessons #49).
- **Measured (local 2 GB / 2 CPU container, median of 3):**
  - after a stress spike: +1/+5/+10 min = 522/464/414 MB (new) vs 756/757/762 MB (old);
  - at rest: 267 vs 245;
  - worst case (2 × 5,000-iteration sims + both player ingests): 956 vs 1,044 MB, no OOM;
  - resims no slower;
  - 39/39 endpoints identical, including a fixed-seed sim.
- **Failed, reported as failed:**
  - SC-004′ (back within 20% of rest at +5 min): +74%, vs +209% old. Non-heap stays grown after load.
  - SC-003′ stress peak: 834 vs 761, overlapping ranges.
  - Backend suite (merged with main 7064eb5, 2026-10-22): **2,141 tests, 0 failed, 6 skipped.** The two stale ITs were fixed: the NBA 2026 draft `start_time` pin (Sleeper replaced the scheduled 19:15:08Z with the actual 21:16:19Z), and the fallback-leaderboard draft/ADP test, which now asserts the post-draft state too. The 6 skips are every `PlayerStatsLeaderboardReadIT` fallback test. They skip by design now that the shared DB has NBA 2026 games (43 rows after the 10-20 tip-off). **That fallback path no longer has IT coverage against live data.** A follow-up should give it a fixture that doesn't depend on the season calendar.
- **Owed:**
  - Open the PR (gh is unauthenticated here), merge, and deploy (Allan).
  - After deploy, SC-009: minute-resolution `railway metrics -s draft-sim --memory` over a normal day plus the first spike. Check the logger line in the deploy log. Code-review #8: one of 3 local runs hadn't recovered by +5 min, so look at individual spikes, not a median.
  - Clean up the scratch DB `draftsim_041` and the `bk041:*` images when done.
- **If the Railway memory limit is ever lowered below ~1.5 GB, lower `-Xmx`** (Dockerfile comment).

## UPDATE 2026-10-20: spec 043 (morning tweet digest, admin copy-and-paste page) built, live-verified locally, NOT committed or deployed

- **Where:** worktree `.claude/worktrees/043-tweet-digest-admin`, branch `043-tweet-digest-admin`
  (from `origin/main` afc9b54). The docs are in `specs/043-tweet-digest-admin/`:
  - spec (clarified: Sleeper default points; key players = top 15 by Sleeper search rank)
  - plan (its "Amended after review" section overrides the body)
  - research, data-model, contracts, quickstart
  - plan-review (F1–F16), tasks (T001–T032), code-review (B1, S1–S4, L1–L11, with a
    fixes-applied section), verification
- **What it does:** `GET /api/admin/digest[?date=]` and `POST /api/admin/digest/refresh-stats`,
  both behind the existing `/api/admin/**` gate. The page `/admin/digest` has no nav link. It
  builds post cards with Copy, in-place edit and a weighted 280 counter. There is no migration.
- **Measured:** every figure equals Sleeper's stored points (51/51), and the top 10 matches an
  independent SQL ranking (30/30) on 2026-10-18, 10-19 and 04-12.
- **Two traps found in review, both measured:**
  - Sleeper **leaves out zero-valued stat fields**, so a missing `pts_std` means 0 points, not
    "didn't play" (plan-review F1).
  - **Nothing fetches the night's stat lines on a schedule.** The daily cron does players, board,
    trending and projections only, so the page has a fetch button (F2).
- **Owed:**
  - On the morning of 10-21: press "Fetch latest stats" and check the trending card's points on
    the first READY night.
  - Paste a card into X's composer (V11) and confirm the real clipboard.
  - Confirm `ADMIN_TOKEN` is set on the Railway backend.
  - Commit, PR and deploy need Allan's go-ahead.
- **Follow-up idea (not built):** add the `player_game` refresh to the daily cron so stats are
  fresh without the button. It changes every page's freshness, so it needs its own decision.

## UPDATE 2026-10-20: spec 040 (awards: commissioner's list, every player, Embiid per week) built, live-verified locally, NOT committed or deployed

- **Where:** worktree `.claude/worktrees/040-superlatives-commissioner-ux`, branch `040-superlatives-commissioner-ux` (from `origin/main` 7736114). Docs are in `specs/040-superlatives-commissioner-ux/`: spec (clarified, with "amended after review" notes), plan (review amendments section), research, plan-review (F1–F12), tasks (T001–T030), code-review (M1, L1–L3 fixed), verification, `baseline/`.
- **What it does:**
  - **Embiid:** a week now costs one game's average, once, and only when the player played zero games that week. A basketball week he played any game in costs 0. This reverses Allan's 2026-09-23 per-game rule at his own request. The value stays the per-game mean (Allan picked that over the league's credited weekly points after plan-review F1), so NFL totals are identical.
  - **Commissioner's list:** moved into the Unethical card as a panel. It has a name picker over the league's roster players, a through-week (**V38**), in-place edit (new `PUT …/conduct-list/{id}`), and per-entry charges / player-weeks. It edits the URL's own season, so the NBA 2026 list can be edited before week 1 is scored. That deliberately reverses the 2026-09-23 "never the URL id" fix, and the reversal is labelled.
  - **Players view:** `playerContributions` gives a Players view for Embiid, Waiver and Unethical, with Embiid and Waiver opening on Players. Jabari's player list is uncapped (the 2-add floor stays).
- **Measured:**
  - NFL ×3: 0 rosters changed.
  - NBA 2025 top went 3980.55 → 776.12. NBA 2024's winner changes from Fent Machines to Al Queta.
  - SC-004: 0 mismatches on 5 leagues.
- **Owed:**
  - Commit, push and PR (Allan's go-ahead). V38 is already applied to the shared 5433 DB.
  - Deploy, then a prod check.
  - After the first NBA 2026 week, check code-review L5 (in-progress week reads as missed).
  - Spec 038 should read its "top pickup" from `playerContributions` rather than add a second field (plan-review F7).
  - `BoardRepositoryLatestBeforeIT` fails on clean main too (shared-DB timestamps).

## UPDATE 2026-10-15: spec 037 (rivalry week picks a week) built, live-verified locally, committed + pushed (branch 037-rivalry-week-pick), PR not yet opened, NOT deployed

- **Where:** worktree `.claude/worktrees/037-rivalry-week-pick`, branch `037-rivalry-week-pick` (from `origin/main` 70159ea). Docs are in `specs/037-rivalry-week-pick/`: spec (with visible "amended after plan review" notes), plan ("Amended after review" overrides), research, plan-review (F1–F16), tasks, code-review (B1, S1–S3 fixed), verification, `check-week-pick.mjs`.
- **What it does:** the Rivalries page's rivalry week now names a week. For every regular-season week after the current one, spec 034's exact matching reruns with any pair that would meet a **third** time removed (cap 2, `draftsim.rivalry.max-regular-season-meetings`, a league rule from Allan). Rank: total, then history-best pairs kept, then earliest (Allan chose this tie-break). Shows held-back pairs, the matchups the week replaces, and every other week's pairings. No migration, no new query; spec 034's `pairings` are unchanged (asserted).
- **Measured:** "(Foot) Ball Knowers" → week 13, West Coast → week 14, NBA → week 8. The cap bites hard: 5 of 6 football and 4 of 6 NBA history-best pairs already meet twice, because Sleeper schedules wrap around.
- **Owed:** open the PR (gh is unauthenticated here; branch already merged with origin/main 6f98793); `config/weights.yml` will textually merge with `adp-multi-source`; NBA eligibility re-check after the 10-20 tip-off against a refreshed `leg`. Scratch DB `draftsim037-pg` (5436) can be removed once merged.

## UPDATE 2026-10-15: spec 035 (ESPN league ingest) built, committed on its branch and merged up with main (033 + 034); PARTIALLY live-verified; NOT pushed, NOT deployed

- **Verified 2026-10-15** (`specs/035-espn-yahoo-ingest/verification.md`): Sleeper parity across 214 routes on 10 leagues (only the added `platform` field differs), and the real-ESPN error paths for Allan's private NBA league 1314454666. **Not verified:** the happy path against real ESPN data. Every ESPN field mapping is still a guess (`unverified (T053)`). It needs Allan's saved API JSON in `fixtures-real/`, or his cookies pasted into the UI himself.

- **Where:** worktree `.claude/worktrees/035-espn-yahoo-ingest`, branch `035-espn-yahoo-ingest` (from `origin/main` 8346cdf). Docs are in `specs/035-espn-yahoo-ingest/`: spec, plan (its "Amended after review" section overrides the rest), research, data-model, contracts, plan-review, tasks (T001-T051 ticked; **T052-T054, the live verification, are not done**).
- **What exists:** an ESPN football or basketball points league can be added by link, claimed, refreshed on visit, and read through the shared tables. See the contracts for the endpoints and `LeagueAvailability` for which pages an ESPN league can't show. Yahoo is a separate, later spec.
- **Every ESPN shape is a guess.** No real ESPN league has been read: the only fixtures are hand-built and marked `"_synthetic": true`, and each guess carries `// unverified: confirm against real league (T053)`. The least certain one is the transactions payload (`mTransactions2`): if it is wrong the league still stores, `availability` and the add result say `transactions: ESPN_SHAPE_CHANGED`, and `league_refresh.last_failure` holds the code.
- **Migration:** `V37__espn_platform.sql` (built as V35, renumbered 2026-10-15 at the merge with main because 036 merged first with V36), applied only to the scratch DB (`draftsim035`, container `draftsim035-pg`, port 5435), which carries the 5433 history rows 31, 34 and 33 and therefore needs `spring.flyway.ignore-migration-patterns=*:missing,*:future`. **Merge order: 033's V34 (trade assets) and 034's V33 (league bracket match) go first; V35 is last.** Re-list every worktree's migration directory right before committing (T001).
- **Tests (all run, scratch DB):** see `specs/035-espn-yahoo-ingest/tasks.md` T051 for the counts. Pre-existing and unrelated: `BoardRepositoryLatestBeforeIT` fails on scratch data; `PlayerStatsLeaderboardReadIT` skips.
- **A real leak was found and fixed in this build:** `PUT .../credential` took a plain `record(String, String)`, so Spring's DEBUG body-read line printed both cookies. Now the body type is `EspnCredential` (redacted). `CredentialLeakIT` and `EspnClientHttpTest` guard it. lessons.md #46 (renumbered after main's #42/#43 landed).
- **Frontend gating reads the platform from the cached league list first**, so a Sleeper league (and the live draft room) makes no extra request. Only an ESPN or unknown league asks `GET /api/leagues/{key}/availability`.
- **Decided in-session, Allan can overturn:**
  - ESPN `stats` is a fixed-unavailable page (the per-game stat credit is Sleeper's), reported as `SCORING_UNTRANSLATED` when the scoring has no confirmed translation. Every `EspnScoringMap` entry is still `confirmed=false`, so today it is always that.
  - `next-matchup` is governed by the `schedule` key (it counts games from the NBA calendar and spec 017's one-credited-game rule).
  - A transactions failure never fails the add or refresh; it is isolated and reported by code.
  - A current ESPN season freezes (`loaded_complete`) only on a read *after* the one that first said it was over.
- **Owed (T052-T054):** SC-005 Sleeper parity baseline before/after (incl. `GET /api/managers?sport=nfl|nba` and the profile-fit log line), the real league added through the real UI (Allan pastes any cookies himself), field-by-field R9 confirmation, the R3 re-run against the app's `player` table, every in-scope and out-of-scope page opened in a browser, and the cookie grep over the live server log.
- **Owed before deploy:** `BK_CREDENTIAL_KEY` (32 random bytes, base64) on the backend service, or private ESPN leagues answer `CREDENTIALS_NOT_CONFIGURED` (public ones still work). Allan's go-ahead to commit.
## UPDATE 2026-10-14: spec 033 (trade verdicts, roadmap 2.5) built, live-verified locally, committed (f19f881), PR open, NOT deployed

- **Where:** worktree `.claude/worktrees/033-trade-verdicts`, branch `033-trade-verdicts` (from
  `origin/main` 8346cdf).
  - Docs in `specs/033-trade-verdicts/`: spec, spec-review, plan, plan-review (F1–F8 plus code
    review R1/R2), research, data-model, contracts, quickstart, tasks (T001–T028), verification.
- **What it does:** see README "Trade verdicts".
  - New migration `V34__trade_assets.sql`: `draft_picks` and `waiver_budget` on
    `league_transaction`.
  - No new route: `GET /api/leagues/{id}/transactions` grows.
- **Local dev DB already has V34 applied, and is backfilled**, because tests and verification
  ran against it. Main-based servers ignore the extra migration (Flyway treats it as future).
- **After deploy (owed):**
  1. Run, on prod with `X-Admin-Token`, one call per league-season with trades:
     `POST /api/ingest/transactions/{id}` for
     - `1254190892974084096` (NFL 2025)
     - `1141438340626231296` (NBA 2024)
     - `1229352720222134272` (NBA 2025)
     - `1339351318115946496` (NBA 2026)

     Finished seasons never refetch on their own; until this runs, the page says "Picks and
     FAAB not loaded".
  2. Check that `tradeWeeksMissingAssets` is empty, i.e. no TRADE row has a null `draft_picks`.
  3. Load Roster Management for NBA 2025 and check V2/V3/V4b against `verification.md`.
- **Open for Allan:**
  - verdict wording "over N weeks" counts weeks across both sides (verification.md, last
    section);
  - rail label "Bench points" vs a "Trades" relabel. Only an on-page jump link was added.
- **Lesson recorded:** #43, Sleeper's trade `leg` is the proposal week.

## UPDATE 2026-10-14: spec 034 (rivalries page) built, live-verified locally, NOT committed or deployed

- **Where:** worktree `.claude/worktrees/034-rivalry-schedule-grid`, branch `034-rivalry-schedule-grid` (from `origin/main` 8346cdf). Docs are in `specs/034-rivalry-schedule-grid/`: spec, plan (with "Amended after review"), research, plan-review, tasks (T001–T024 done), code-review (B1–B10 fixed, plus 2 found live), verification.
- **What it does:** `/leagues/:id/rivalries`, for both sports, under History in the rail. It has an all-time H2H matrix, this season’s schedule with the prior record on every opponent, and a recommended rivalry week (an exact best matching, with a reason per pair, thin pairs labelled, and N = 3 hand-set). New `GET /api/leagues/{id}/rivalries`, admin `POST /api/ingest/brackets/{id}`, and **migration V33** `league_bracket_match` (Sleeper winners bracket: a playoff week is about half consolation games, lessons #42).
- **MERGE ORDER, important:** V32 belongs to the uncommitted 033-trade-verdicts session, and is already applied to the shared 5433 DB. If 034 merges first, **033 must renumber to V34** before it merges, or Flyway refuses it on prod. *(Done 2026-10-14: 033 renumbered to V34 when merging main.)* Local verification ran on a scratch DB copy, `draftsim034-pg` on 5434 (remove with `docker rm -f draftsim034-pg && docker volume rm draftsim034-pgdata` when done).
- **After deploy (owed):** deploy both Railway services. Then run `POST /api/ingest/brackets/{id}` with `X-Admin-Token` for each league chain once. Later refreshes also fetch a missing or incomplete bracket on their own, bracket-only, never `/matchups`. Then load the page on one NFL and one NBA league.
- **Open data question:** both stored NBA finals (2025, 2024) disagree with Sleeper’s bracket winner, while 14/16 other bracket games agree. The page shows "final disputed" and prints both. Undiagnosed (verification.md).
- **Pre-existing, not 034:** `BoardRepositoryLatestBeforeIT` fails on current data (it hard-codes the NBA 2026 draft start at 19:15:08Z; the DB says 21:16:19Z).

## UPDATE 2026-10-13: spec 032 (stat calculator) built, live-verified locally, NOT committed or deployed

- **Where:** worktree `.claude/worktrees/032-stat-calculator`, branch `032-stat-calculator` (from `origin/main` e9f71aa). Docs are in `specs/032-stat-calculator/`: spec, plan, research, plan-review, code-review, verification, tasks (T001–T027 done).
- **What it does:** see README "Stat calculator". It's frontend only, with no Java, migration or `api.ts` change. The route is `/leagues/:id/stats/calculator`, reached from the Leaderboard/Calculator links on Player stats.
- **Verified live (local, NBA 2025):**
  - 11/11 hand-checked results against the payload, and 5/5 standardized values;
  - the 375 px layout, after fixing a picker that pushed it to 565 px;
  - window changes in 187–288 ms;
  - the season fallback, and rail links keeping the formula.
- **Not verified live:**
  - a real clipboard;
  - the saved list in a private window;
  - the scatter view at real widths;
  - SC-004 from a second signed-in profile.

  See verification.md.
- **Visible change outside the calculator:** the shared `missingReason` replaces the leaderboard's catch-all "not qualified" for some empty cells. The list is in verification.md, "Visible changes outside 032".
- **US5 (added 2026-10-13):** Spread, Change and Breakdown charts, each disabled with a reason when it doesn't fit. Review C1 (Change sign inverted on its default view) and C2 (totals compared across game counts) were fixed and then verified live. See verification.md "US5 live".
- **Owed:** Allan's go-ahead to commit, then PR and deploy (frontend service only).

## UPDATE 2026-10-11: spec 030 (season after the draft) built, verified locally, NOT committed or deployed

- **Where:** worktree `.claude/worktrees/030-post-draft-season-view`, branch `030-post-draft-season-view` (from `main` 943b303). Docs are in `specs/030-post-draft-season-view/`: spec, plan, research, plan-review, code-review, verification, notes.
- **What it does:** see README "The season after the draft". New migration `V31__player_season_projection.sql`, new `GET /api/leagues/{id}/season-start`, new admin route `POST /api/ingest/season-projections?sport=nba&season=2026`, and a best-effort `SEASON_PROJECTIONS` daily-refresh step.
- **Measured locally on "Ball Knowers" NBA 2026:** a projected three-way dead heat (222.4 / 219.8 / 216.4 pts/week; 4th at 213.6). Totals were rebuilt by hand to within 0.07, and 108/108 starters are slot-eligible. Each roster has 1–2 IR players excluded. The NFL parity diff's only change (0.1 on one roster) predates this branch: `Map.of` order is salted per JVM, measured on `main` across 4 restarts (lessons #40).
- **Deadline:** it must deploy before NBA week 1 is *final* (about 2026-10-26), or the preseason home can't be verified live until next season.
- **After deploy (owed):**
  1. Run `POST /api/ingest/season-projections?sport=nba&season=2026` on prod with `X-Admin-Token`.
  2. Load the NBA home, checking the block list against verification.md V5.
  3. Confirm the week-1 pairings show; locally they needed the league-history ingest.
  4. Check both Railway services are on the new build.
- **After tip-off:** quickstart V8.
- **Follow-ups offered as task chips:** NFL IR exclusion, and deterministic NFL totals. **Story 5** (preseason odds) is specified but not built.

## UPDATE 2026-10-10 ~16:50 UTC: spec 029 deployed (faster live polling)

- **Why.** Allan watched a test-league draft live and saw slow pick arrival. The poller slept a fixed 10 s between ticks, while Sleeper answered in 70–250 ms. Per-tick server time was never logged.
- **The change** (`specs/029-faster-live-poll/notes.md`):
  - poll every 2 s while `drafting`;
  - 10 s plus backoff for everything else, and on any failure;
  - a WARN "slow poll tick" for ticks over 1 s.
- **Deployed:** Railway deployment `8e691d83` = `d821e0e`, SUCCESS. Health up; NBA SG tilts intact (12/12).
- **Verify tonight:**
  - picks should land within about 2–3 s of Sleeper;
  - grep the prod log for "slow poll tick";
  - nobody has watched 029 in a real `drafting` draft yet.
- **Note:** this machine's clock runs about 3 min ahead of Railway's log timestamps.

## UPDATE 2026-10-10 ~16:15 UTC (pre-draft push): steps 2–5 below are DONE; step 1 is still owed after the draft

Pushed to `main` before the 21:15 UTC draft, at Allan's request:
- **Spec 026** (`specs/026-nba-primary-position/`): NBA players now store Sleeper's own `position` first, so `Player.primary()` is real (Edwards SG, Durant SF).
  - No migration; labels are unchanged.
  - Measured locally: all 12 NBA managers now carry an SG tilt, where before none did.
  - **Prod only changes after `POST /api/ingest/players?sport=nba` with `X-Admin-Token`.** The daily refresh already ran today. Do **not** use `/ingest/all` or `/ingest/board` during the draft: the board backfill stalls the poller.
  - Check: Edwards reads `{SG,PG}`.
- **027:** the 024/025 review follow-ups (025 R2, R3, N1–N8; 024 R7, R8). R1 and R4 were already done.
- **028** (`specs/028-draft-reset-stale-picks/notes.md`): a Sleeper draft reset now clears stored picks. That happens **only** on `pre_draft` with an empty pick list; never mid-draft, and never on a fetch error.
  - Not reproduced against a real Sleeper reset.
- **Deploy notes** were added to 024/025 `verification.md`.
- **Housekeeping:** stopped the 025 servers and removed the `draft-sim-024`/`-025` worktrees.
  - `draft-sim-026/027/028` are merged and removable.
  - Local servers `main-merge-api-8097` and `main-merge-web-5198` may still be running.
- **Suites on the merged tree:** backend 1,568 / 0 skipped / 0 failed; web 1,729; `tsc` and build clean.

**Still owed:**
- **§1, the draft-night checks:** pick timer, list rows, pick cards, targets, "Fills X". Record them in 024/025 `verification.md`.
- **Spec 017 T041:** the basketball paired next opponent.
- **T004 redo:** Tue 10-13.

## START HERE (written 2026-10-10, for the session after the NBA draft)

**Specs 024 and 025 are both merged and DEPLOYED** (PR #26 merged 025 into 024, then PR #25 merged 024 into `main` at `7b7472c`, on 2026-10-10, the day of the "Ball Knowers" NBA draft, 19:15 UTC).

**Production was checked read-only right after the deploy:**
- the backend health is up;
- V30 applied;
- `seats` carries `draftType: "snake"`;
- the pool carries `positions` (Edwards `[PG,SG]`, Şengün `[C,PF]`);
- the frontend serves bundle `index-h-PytgAf.js`, which contains spec 025's copy.

**Neither spec has ever run against a draft in progress.** Last night's draft was the first real use. The list below is what's owed to make the work complete, in order.

### 1. Check how the live room did on draft night (do this first)
- **The pick timer.** Ask Allan how the room behaved, and check production read-only. `GET https://api.ballknowers.co/api/drafts/1339351318128517120/seats` with `X-Sleeper-User: 1122386008709910528` returns `pickTimerSeconds`. It was **null right after the deploy**: V30 created the column, and it fills when the live poller ticks or the league is re-ingested. If it is still null after the draft ran, the poller-write path (`LiveDraftPoller.pollOnce` → `DraftRepository.updatePickTimer`) never ran in production, so investigate.
- **The live room mid-draft.** These have only been measured pre-draft or on a finished board:
  - **List rows** on the live board: 8 is arithmetic, `(310−88)/27`; it was never counted on a draft in progress.
  - **Pick cards and the compact row:** whether they kept up, and what the feed ticker showed.
  - **The targets strip** in a real room: "TAKEN" marks as picks landed, and survival numbers once the seat was known.
  - **"Fills X" tags** against the team strip as real picks landed (spec 025 B1).
- **If anything broke:** `git revert -m 1 7b7472c` restores the pre-024 room. Don't do it without Allan.

### 2. Record the deploy in the spec docs
Add a "Deployed 2026-10-10" section to `specs/024-draft-room-ux/verification.md` and `specs/025-multi-position-eligibility/verification.md`, with the production checks above and whatever step 1 finds. Neither file mentions the deploy yet.

### 3. The real NBA primary position in the simulation (the biggest remaining piece)
- **The problem.** Sleeper's `fantasy_positions` is **alphabetical** (lessons #38). `Player.primary()` = `positions[0]` is therefore wrong for 48% of multi-position NBA players: Edwards "PG", Durant "PF".
- **What spec 025 left alone:** the uses below still run on that alphabetical-first position. Spec 025 only stopped *labels* from presenting it.
  - manager positional-tilt fitting (`ProfileService.java:135`);
  - the board's position and positional rank (`BoardService.java:128`);
  - `onBrand.ts`'s lean (research R9).
- **The fix.** Store Sleeper's own `position` field at ingest (an append-only migration, V31 or later; check the highest first). Use it for `primary()` in NBA, then **measure the before and after**: fitted NBA tilts, `Spec025SimBaselineTest`, and `EngineOutputFrozenTest`. Both of those tests will change on purpose. Re-baseline them deliberately and say so. **Never edit `weights.yml` to match.**
- **The data.** The chip "Use Sleeper's real primary position in the NBA sim" carries the measured examples. It should be its own spec (026), run through the full pipeline (plan → adversarial review → build → review → live).

### 4. Smaller owed items, all recorded in the spec docs
- **Spec 025 review** (`specs/025-multi-position-eligibility/code-review.md`):
  - **R2:** football is unaffected only because no active NFL player has two positions.
  - **R3:** the TypeScript seating (`lineup.ts`) accepts any lineup template, while the backend hardcodes nine slots.
  - **Nits:**
    - the feed says "UTIL2" where the tag says "Fills UTIL";
    - a pill shows at most 3 colours;
    - an NBA player with no position gets WR colours;
    - the parity fixture has no ADP-tie or no-position cases;
    - the ScarcityMeter run sentence vanishes if every chip in the running family is hidden.
- **Spec 024 review** (`specs/024-draft-room-ux/code-review-frontend.md`): **R7**, a "linear" draft-type label over a board that always draws snake; **R8**, the stars without an identity.
- **Spec 024 edge case not met:** a Sleeper draft reset leaves stale "taken" marks, because of the open bug where `upsertPicks` never deletes picks (memory: "Sleeper draft reset leaves stale picks").
- **Idea, not built:** the team strip labels a filled entry with the player's positions ("PG/SG"). It could show *which slot* he fills instead (PG/SG/G/UTIL), now that seating follows the backend.
- **Research gap:** the Sleeper research agent only saw the signed-out lobby (`specs/024-draft-room-ux/research/sleeper.md`). If Allan signs into Sleeper in the in-app browser, a re-run could study the live draft room.

### 5. Housekeeping
- **Local dev servers** from 2026-10-10 may still be running: `draft-sim-025-api-8096` and `draft-sim-025-web-5197`. Stop them (`preview_stop`) if so.
- **The main checkout** `C:\Users\allan\source\draft-sim` is on branch `017-nba-schedule-grid`, with an uncommitted `.claude/launch.json`. Peer sessions added entries there, and so did this one: the 024 and 025 entries on ports 8094/5195/8095/5196/8096/5197. Don't commit it blindly (memory: concurrent sessions).
- **Worktrees** `../draft-sim-024` and `../draft-sim-025` are merged and can be removed once nothing is running from them (`git worktree remove`).
- **This handoff entry** was committed locally on `main` (worktree `.claude/worktrees/main-merge-006`) and **not pushed**, so production wasn't redeployed before the draft for a docs change. Railway has no watch paths, so any push to `main` redeploys. Push it once the draft is over.

---

**2026-10-10, branch `025-multi-position-eligibility` (worktree `../draft-sim-025`, built on
`024-draft-room-ux`): spec 025, multi-position eligibility for NBA players. All 29 tasks are built and
live-verified locally. NOT committed, NOT merged, NOT deployed.** Merge it with or after 024, and
only after the 2026-10-10 NBA draft.

- **Why.** Sleeper lists NBA `fantasy_positions` **alphabetically** (1478 of 1478 players), so the
  app's single "primary" position was alphabetical-first. It was wrong for 48% of multi-position
  players: Edwards and Booker show as PG but are SG; Tatum and Durant show as PF but are SF. The
  12-team room hid SG, the SG filter found 0 of 42 SG-eligible players, and auto-drafted rosters
  read 7–8 of 9 starters where the backend counts 9.
- **What changed.**
  - **Data:** every `PlayerRef` carries `positions` (a wire-only change; no migration).
  - **Scarcity:** counted by eligibility (PG 38 · SG 41 · SF 37 · PF 45 · C 31 on the 2026 draft's
    top 108).
  - **Filters and labels:** filters by eligibility; labels show "PG/SG", with no rank on any NBA
    badge.
  - **Board cells:** compact cells use family codes (G/F/C).
  - **Runs:** counted by family, 26 of 163 windows on the 2025 draft.
  - **"Your team" and "Fills X":** a TypeScript port of `BasketballRules`' seating, pinned by a
    37-case parity fixture that the backend test regenerates and checks. "Fills X" names the slot
    that actually fills.
- **Simulation unchanged (SC-004):** checked by a new 168-pick fixed-seed replay test, the existing
  frozen-output golden hash, and a diff showing only the wire record changed.
- **Found by driving it** (unit tests passed every time):
  - Football scarcity chips said "eligible". Fixed.
  - **A spec 024 defect:** compact board cells left names 2–3 characters wide. Fixed here (≥ 57 px,
    142 of 168 fully visible), and the same CSS is applied *uncommitted* in the 024 worktree.
- **Found by review:** "Fills X" contradicted the strip in 9 of 32 real picks. Fixed by definition.
- **Owed:**
  - The follow-up "Use Sleeper's real primary position in the NBA sim" (it changes simulation
    numbers, so it needs measuring).
  - Review risks R2–R3 (see `code-review.md`); R1 (steal/reach tint over split cells) is fixed.
  - Never run against a draft in progress.
  - Commit: ask Allan.

**2026-10-09, branch `024-draft-room-ux` (worktree `../draft-sim-024`, from `main` at `d145f38`):
spec 024, the draft room UI/UX redesign borrowed from Sleeper and FantasyAlarm. All five user
stories are built and live-verified locally. NOT committed, NOT merged, NOT deployed.** Don't merge
or deploy it before the "Ball Knowers" NBA draft (2026-10-10 19:15 UTC): it reworks the live room
that draft night uses.

- **What it is.** One `DraftRoomLayout` shared by the live, projection and mock rooms. The user's
  rule: "this should also look the same for actual draft".
  - **Layout.** The board sits above the player list, with a draggable, keyboard-operable divider
    remembered per device. It replaces the floating sheet that covered rounds 3–14. Below 1280 px,
    a Board | Players toggle.
  - **Compact cells and compact row.** In the split, cells are compact one-liners. The live room's
    feed, team and scarcity collapse into one compact row of 64 px.
  - **Board.** Cells say "2.03", with a snake arrow per round. Unclaimed seats get a Claim header.
    Your column is marked only from your slot; an assumed slot is labelled "assumed". The pick on the
    clock is marked in its cell.
  - **Header.** One status statement, plus "4 teams · 14 rounds · 2 min · snake". No "0/0"
    scarcity chips.
  - **Player list.** Accent-insensitive search, Hide drafted, and a target strip saved to the
    account per draft (V30 `draft_target`).
  - **Mocks.** Auto-pick and atomic auto-finish (`POST /api/mocks/{id}/auto`, source `AUTO`).
- **Verified live.** Everything is in `specs/024-draft-room-ux/verification.md`, with measured
  numbers. Highlights:
  - **SC-001 met** at 1440×900: mock 7 rounds / 8 rows; live pre-draft 8 / 8; live mid-draft
    8 rows by arithmetic.
  - Auto-finish takes **0.20 s** for a 12-team mock.
  - Targets survive a reload; a non-member gets 404 and an anonymous save 401.
  - The real league draft `1414306786223153152` shows the timer from the stored column.
- **Found by driving it** (unit tests passed every time):
  - a claimed seat still read "assumed";
  - a stale split measurement starved the list;
  - the pick card at 1024 px could be seen but not clicked.

  All three are fixed.
- **Owed:**
  - **Multi-position NBA.** The frontend reads only a player's first position (A11). One visible
    symptom: "8 of 9 starters" after a full auto-draft. Fixing it means `positions[]` on
    `PlayerRef`; it's a separate task.
  - **The Sleeper reset edge case is not met.** It depends on the open stale-picks bug.
  - **Review risks R7–R8,** recorded in `code-review-frontend.md`: a "linear" label over a snake
    board, and stars without an identity. R6 (a save in flight when you switch rooms) is fixed in
    `c26a3ec`. The projection room now fits 8 rounds / 8 rows too, measured.
  - **Never run against a draft in progress.** No drafting draft exists locally, so live mid-draft
    list rows are arithmetic (8).
  - **Commit and PR.** Ask Allan first.
- **Suites at the end:** web 1414/1414 (tsc and build clean); backend 1547 tests, 0 failures,
  0 skipped. Two bug-hunt reviews: backend found 0 bugs; frontend found 4 bugs, all fixed and
  re-checked live.

**2026-10-09, branch `023-draft-room-player-stats` (worktree `../draft-sim-023`, branched from
`022-player-stat-analysis` at `555592e`, so it carries 022): spec 023 (player stats in the draft
room, with stats you choose) US1, US2 and US3 built and verified live against a real backend and a
synthetic live draft. **Merged to `main` (`fb84885`) and DEPLOYED 2026-10-09**, and checked in
production. That covers both services, the new fields and the Stats view in the 2026 draft's live
room. It's for the "Ball Knowers" NBA draft, 2026-10-10 19:15 UTC.**

- **What it is.** The live room's available-players sheet gets a **Tiers | Stats** switch,
  basketball only.
  - **Stats** is a table of every undrafted player in the board's top 400 (a mock lists its own
    full pool). The name column is pinned. Values come straight from 022's leaderboard (one
    request per window, none per pick), rendered by the leaderboard's own `Cell`
    (`web/src/statCells.tsx`).
  - It names the season and window, and says "Last season's play, not a projection".
  - **Choose stats** is a modal over any of 32 stats (Basic, Shooting, Advanced including USG, and
    Fantasy) with order. It's remembered per device (`bk.draftStats.v1`). The window and mode
    controls match the leaderboard's. There's an optional "likely there at my next pick" filter
    that uses the sheet's existing 35% boundary (`web/src/survivalBands.ts`).
  - Mock rooms started from a league get the same view.
  - Backend: `seats` gains `sleeperLeagueId`; the leaderboard gains `scoringSeason` and
    `scoringMatchesRequested`. There's no migration.
- **Measured facts that shaped it:**
  - 2025 and 2026 "Ball Knowers" NBA scoring are **identical** (15 keys, 0 differences), so
    "last season's games under 2025–26 scoring" is also this season's scoring. The view says
    which scoring it used, and warns if a league's scoring changed (FR-006 amended).
  - The room's survival list is **not** the undrafted pool. It only holds players the simulation
    surfaced near your picks (FR-005 amended; the view reads `/pool?limit=400`).
- **Fixed in passing, already broken in production:** at phone width (≤700 px) the
  available-players sheet measured **0 px tall** and the board painted over it, so taps hit board
  cells. This was measured on 022 too, and `main` has the same CSS. The sheet is now
  viewport-fixed at layer 43, the same fix the pick card got in spec 012 (T042).
- **Verified** (details in `specs/023-draft-room-player-stats/verification.md`):
  - backend **1,522 / 0 skipped** (7 new); web **1,305**, `tsc` and build clean;
  - **10 players × 12 stats = 120/120 cells identical** to the stats page;
  - 20-pick synthetic live draft (fake Sleeper, real poller and SSE): the table never lagged the
    board for even one frame (28 picks frame-checked across two runs);
  - sort and scroll survive picks; the modal stays open with its toggles intact while picks land;
  - persistence across rooms; 375 px for both sheet and modal; old-backend degrade; football
    unchanged.
- **A bug-hunting review** (`code-review.md`): 0 blockers, 8 should-fix, all fixed and re-checked
  live. The two that mattered most: a window switch mid-load could leave Stats stuck loading, and
  on phones the jump-to button covered the sheet.
- **Bugs caught by live verification, now fixed:**
  - The pool was capped at 60 tier rows.
  - The 400-row table re-rendered on the room's 1 s clock: **18 long tasks (65–147 ms) per 10 s →
    0**.
  - Rapid clicks in the modal undid each other (stale closure). There's a regression test, proven
    to fail on the old code.
- **Not verified / owed:**
  - A player name opens the player page with `target="_blank"`, but the in-app browser pane
    opened it in the same tab. **Check in a real browser** that the live room stays open.
  - The per-pick cost of the Stats view versus Tiers (resimulation and pick-card bursts) was not
    separately measured. Idle cost is 0 for both.
  - The 2026 draft itself: nothing here has seen real Sleeper picks, only the fake.

**2026-10-08, branch `022-player-stat-analysis` (worktree `../draft-sim-022`, off `origin/main`
`2c72ead`): spec 022 (player stat analysis) US1, US2 and US4 built, reviewed and verified locally.
They are committed on the branch, but not pushed, not merged and not deployed. US3 (the nightly
report) is not built: it waits for an opening-night measurement, 2026-10-20 or later.**

- **What it is.** Basketball-only, league-scoped pages built entirely from Sleeper box scores we
  already store, including the `TEAM_*` rows. Basketball Reference was used only as a hand
  cross-check, because its terms forbid ingesting it.
  - **Player page** (`/leagues/:id/players/:pid`) shows:
    - the season line with makes and attempts, and a game log;
    - this league's fantasy points, league and position rank against his rank by real points,
      and a breakdown of where his fantasy points come from;
    - ownership as of a stated week, and a season picker that walks both ways;
    - an Advanced card: 13 pooled rates, per-36, game score and plus-minus for season / last 10
      / last 5, plus percentiles against NBA position peers and against this league's rostered
      players.

    NBA names link to it from Trends, Weekly Report, Roster Management, Superlatives and the home
    spotlight.
  - **Player stats** (`/leagues/:id/stats`, in the rail):
    - a sortable table with five column groups and a pinned name column;
    - filters, and the top 5 in nine categories;
    - value over replacement for this league's slots;
    - draft pick and drafting manager, Board ADP, and Draft Grades' value over slot.
- **Rules reused, not duplicated**: the Trends game-to-team join (`NbaGameLines`), usage rate,
  `GameScoringService` (now `contributions()` + `score()`), Draft Grades' value over slot, and
  `BasketballRules.isEligible`.
  - New shared infrastructure: `SeasonBoxCache` (one entry per season, lock-free, invalidated by
    the player-game refresh), and response compression for JSON only.
- **Data rule changed by decision (Allan, 2026-10-08)**: NBA Cup finals are excluded from every
  real-basketball figure, Trends included. Sleeper stores them as regular-season games, which made
  NYK/SAS show 83 games.
  - The ids are hand-listed in `weights.yml` (`draftsim.nba-games.excluded-game-ids`).
  - **Add the 2026-27 Cup final's id after it is played in mid-December.**
- **Verified** (details in `specs/022-player-stat-analysis/verification.md`):
  - backend 1,513 / 0 skipped; web 1,228, `tsc` and build clean;
  - Trends JSON byte-identical to pre-022 baselines on both NBA leagues, after every change;
  - scorer rebuild: 0 mismatches over 78,572 game×league pairs;
  - the hand cross-check against Basketball Reference (2025-26): all 5 players within tolerance
    on TS, eFG, USG and TRB;
  - all 168 picks of the 2025 draft;
  - browser checks at desktop and 375 px.
- **Not verified / owed:**
  - **US3 (T057–T067)**: measure how soon after a game goes final its box score is stored,
    starting 2026-10-20 (FR-036), then build the nightly report.
  - **Production timing (SC-006)**: measured locally only (warm player page ~0.1–0.2 s,
    leaderboard 0.28 s, gzipped 327 KB).
  - **After the 10-10 draft**: the 2026 leaderboard's "now" ownership and draft columns have only
    been seen pre-draft.
  - **SC-007**: a league member reading the definitions has not been checked.
- **Process notes**:
  - A plan review (13 findings), three code reviews and four live checks each changed the code or
    the docs. The corrections are dated in place.
  - Two of those corrections were wrong statements in our own docs: the percentile formula could
    exceed 100, and Draft Grades' value was mislabelled as per-week.

**2026-10-06, branch `019-minutes-streaming` (worktree `.claude/worktrees/019-minutes-streaming`,
off `origin/main` `787abd9`): spec 019 (roadmap 2.3 + 2.4) built and verified locally. Not committed.
Due in production before 2026-10-20.**

- **What it is.** A basketball-only **Trends** page (`/leagues/:id/trends`):
  - **Streaming candidates:** free agents ranked by season points per game, with last-5 form,
    the minutes trend and games this week and next beside them.
  - **Minutes risers and fallers:** the median of the last 3 games vs. the season, plus pooled
    usage rate and points per minute.
  - **Stored rosters:** V28 stores each roster's players from the `/rosters` call the refresh
    already made, so "rostered" is right between the draft and week 1.
- **Findings that shaped it:**
  - `player_game` holds `TEAM_*` team-total rows (excluded from players; they make true usage
    computable).
  - The credited NBA game is usually the week's best, so 4 scheduled games vs. 2 is worth about
    +4%, not 2×.
  - Lists read last season, labelled, until half the teams have played 3 (streaming) or 5 (roles)
    games.
- **Verified:**
  - backend 1,243 / 0 skipped, web 1,055;
  - V28 matches Sleeper `/rosters` exactly on an in-season league;
  - the endpoint on NBA 2024/2025/2026 and NFL (`NOT_BASKETBALL`);
  - the UI at desktop and 375px (before the review fixes).
- **Owed, dated:** after the 10-10 NBA draft, check that the streaming list excludes drafted
  players and that games match the grid. Record the cutover dates 10-20…10-29. Production timing.

**2026-10-06, branch `018-draft-grades` (worktree `.claude/worktrees/018-draft-grades`, off
`origin/main` `c450f67`): spec 018 (roadmap Phase 2 items 2.1 + 2.2) built and verified locally.
Not committed, not pushed, not deployed.**

- **What it is.** On a finished draft's board (`/drafts/:id/board`), a "How it played out" view
  shows the following. It's exclusive with Steals & reaches.
  - Each pick's value over a fitted baseline.
  - A grade strip per team, valued against the average team, with a letter.
  - Steals & busts.
  - On the PlayerCard: production, weeks played, the baseline, positional rank, and "counted
    for {team}" (Sleeper's credited points too, in NBA).

  Endpoint `GET /api/drafts/{id}/grades`. There's no migration, and everything is computed on
  read.
- **The rules, as decided:**
  - **Production:** the sum over the league's final weeks (that also have final per-game stats)
    of the week's average league-scored game. NFL: that's the game, verified exact. NBA: a
    stand-in for the one game Sleeper credits per week, labelled that way.
  - **Baseline:** a least-squares fit `a + b·ln(pick)` **per position in football** and **over
    the whole draft in basketball** (`SportRules.draftGradeGroup`, no default). Min 8 picks per
    group (`weights.yml`, ARBITRARY).
  - Two earlier rules were measured and dropped: all-positions neighbours (QBs were every NFL
    steal) and positional neighbours (Jokić and Dončić were "steals"). See `claude/lessons.md`
    #32.
- **Verified** (run, outputs in `specs/018-draft-grades/verification.md`):
  - NFL scoring parity through `GameScoringService` is 0 mismatches over ~5,300 starter-weeks in
    5 leagues. Roadmap 2.1 is closed.
  - Live endpoint on all 7 completed drafts, plus edge means by draft region.
  - UI at desktop and 375px.
  - Backend 1,187 / 0 skipped. Web 1,036, tsc and build clean.
- **Not verified / open:**
  - `NOT_CONFIGURED` on a live server.
  - Production.
  - With grades on, the strip and panel push the board below the fold. That's a design call
    for Allan.
  - Contract invariant 8 (counted ≤ production) holds only without negative weeks. It's amended
    in the contract, not the code.

**2026-10-05, branch `017-nba-schedule-grid` (main checkout, off `origin/main` `fffce72`): spec 017
(roadmap Phase 1) built and verified locally. Not committed beyond the plan docs, not pushed, not
deployed.**

- **What it is.** Basketball leagues get a Schedule grid (`/leagues/:id/schedule`, NBA-only in the
  rail): games per NBA team per fantasy week from the league's current week to its last week, with
  "Next 1–4 weeks" sorting and a Playoff weeks view. NBA league home gets a Next opponent block
  from the new projection-free `/next-matchup`. NFL league home is **deliberately unchanged** until
  T004's Tue/Wed `leg` measurement (10-06/10-07).
- **Stored schedule.** V27 `sport_schedule`. It's written by the per-game refresh after its week
  loop (no new Sleeper call), and a storage failure fails the refresh only after stats and trending
  have run.
- **Verified (run, outputs in `specs/017-nba-schedule-grid/verification.md`):**
  - backend 1,132 tests / 0 skipped, web 1,000 tests, tsc, build
  - stored = fetched (1,200)
  - week 1 = 5×2, 24×3, 1×4 (PHI)
  - 2025 counted totals 82, NYK/SAS 83, no STP/STR
  - playoffs 20–22 and 19–21
  - schedule week = league week on 3,223 player-weeks
  - next-matchup F1 live
  - browser at desktop and 375px, plus refetch-after-refresh
- **Not verified yet:** the basketball paired next opponent (after the 10-10 draft, T041), the NFL
  switch (T042–T044), production (T049, which needs a one-off admin backfill of NBA 2025/2024
  schedules after deploy, see tasks.md).
- **Docs to read:** `specs/017-nba-schedule-grid/` (spec, plan with "Amended after review",
  plan-review.md, code-review.md, verification.md, tasks.md).

---

**2026-10-02, branch `015-home-roster-players` (worktree `.claude/worktrees/015-home-roster-players`, off
`origin/main` `29073a1`): built and verified locally. Not committed, not pushed, not deployed.**

- **What it is.** The root home page (`/`) gets spec 014's Player spotlight (Top players, Trending,
  Rookie watch), placed between From Sleeper and Mock drafts, with **one tab per league** in "Your
  leagues" order under the rail's sport filter. Allan's words: "like this but on the main page".
- **How.** Frontend only: no Java production code, no migration, no `api.ts` change. Each tab calls the
  same `/player-spotlight` (and, for football's Top list, the same `weekly-report/0`) that
  `LeagueHome` calls, so the two pages can't disagree. `PlayerSpotlight.tsx` was split into
  `SpotlightLists` (reused by both pages) and its unchanged wrapper. `useBlock` moved to
  `web/src/useBlock.ts`. The new component is `components/HomeSpotlight.tsx`. Only the open tab is
  fetched; visited tabs stay mounted, so switching back makes no request.
- **Measured:** web 78 files / 978 tests, `tsc` clean, `npm run build` ok. The backend source scan
  `NoSportNameInPlayerSpotlightTest` ran 5 tests, 0 skipped, now covering `HomeSpotlight.tsx`
  unconditionally. The full backend suite was **not** re-run: no backend production code changed.
- **Live (local, dev build, worktree servers on :8085/:5185):** quickstart V1–V12 measured and
  passing; V13 (past-season tab) not run, since no such league exists locally, but it's covered by a
  unit test. The home tab and the league home's spotlight are text-identical for (Foot) Ball Knowers.
  NFL tabs pay one extra weekly-report round trip (~170 ms locally). See the Results table in
  `specs/015-home-roster-players/quickstart.md`.
- **The review found and fixed one bug:** a finished refresh started a wasted, cancelled weekly
  request. Its test was shown to fail on the old code (research.md, "Amended after review").
- **Stated trade-offs.** The home page starts no data refresh (research R7). Seen live: Trending sat
  at "Updated 27 hours ago" until a league page was opened. NBA's night cutoff is still owed after
  2026-10-21, inherited from 014.
- **Not measured:** the Slow-4G time-to-"Your leagues" versus `main` (V6, partial), and anything on
  prod.

---

**2026-10-02, branch `handoff-014-deployed` (worktree `.claude/worktrees/handoff-014-deployed`, off
`origin/main` `af71a6c`): five fixes, verified locally, pushed to `main`.**

- **`RefreshControllerIT` was never flaky; it is fixed.** Its `lastSuccessAt` assertion was false, and it
  passed only when Postgres rounded the stored old timestamp up. Truncating that timestamp to µs made it
  fail 4 of 4. It now tests the page the 2026-09-28 fix was about. It passed 5 of 5 in a row, and
  reverting either guarded behaviour fails it. See claude/lessons.md #30. No production change.
- **`POST /power/backfill` is now commissioner-gated** (spec 013's open follow-up): admin token + Sleeper
  commissioner, the same two gates as `/power/compute`. History's Compute button now goes through
  `commissionerFetch`, so it asks for the commissioner key once. `AccessControlMvcIT` covers refusal
  (member, commissioner without a token), 403 (member with a token) and the allowed path.
- **Measured:** backend 1,061 tests, **0 skipped, 0 failed**: the first fully green run since spec 010.
  Web 957/957, `tsc` clean.
- **Not verified:** the key prompt on History's Compute in a live browser. The same mechanism is live for
  `/power/compute`.
- **The reversal-round override (`PUT /drafts/{id}/reversal-round`) is now commissioner-gated too.**
  It re-lays every viewer's board. Order: visible → admin token → 409 if the draft is complete → Sleeper
  commissioner (403). `GET /drafts/{id}/seats` gained `canCommission` (mirrored in `api.ts`). The draft
  view still shows members the setting, disabled, with "Only the league's commissioner can change this."
  Covered by unit tests plus `ManualPickGuardsIT` (admin token, no identity → 403, nothing written).
  Backend after this: 1,064 tests, 0 skipped, 0 failed. **Not browser-verified:** the disabled control
  and the key prompt.
- **NFL weeks are marked final a week sooner.** This was spec 013's "week 3 not final after Sleeper moved
  to week 4". In NFL, `last_scored_leg` is the last *completed* week (measured: `leg` 4,
  `last_scored_leg` 3, with week 4 already scoring), so the old `last_scored_leg > week` rule waited for
  week N+1 to finish. `WeekFinality` now separates the two questions:
  - **counted:** `leg > week && last_scored_leg >= week`;
  - **refetching stops:** only once `week < last_scored_leg`, so stat corrections still land.
  See the R14 amendment in specs/009 research.md. Verified live against real Sleeper on a local backend:
  week 3 went `f` → `t`, and expected wins reports `weeksScored: 3`. Backend: 1,068 tests, 0 skipped,
  0 failed. **Owed:** measure NBA's `last_scored_leg` mid-week after 2026-10-21; the NBA half still
  rests on R14's unmeasured reading.
- **The transaction walk reaches the week being played.** It was bounded by NFL's `last_scored_leg`
  (the last completed week), so this week's free-agent moves weren't stored until the week finished.
  It now walks to `max(last_scored_leg, leg)`; that week is never final, so it's refetched every
  refresh. Readers were checked first: adds in an unscored week sort last, and pickup attribution
  only counts scored weeks. Verified live (local, real Sleeper): week 4 went from 0 to 8 stored
  moves, matching Sleeper's 8. Backend: 1,071 tests, 0 skipped, 0 failed.
- **Scheduled:** a one-off desktop task, `nba-first-week-checks`, runs 2026-10-22 09:00 local. It
  measures NBA's mid-week `last_scored_leg` and runs spec 014's V6 night-cutoff check.

---

**2026-10-01, branch `014-home-player-spotlight` (worktree `.claude/worktrees/014-home-player-spotlight`, off
`origin/main` `2dd47f2`): built and verified locally, merged to `main` as PR #12 (`af71a6c`) and deployed.**

*Amended 2026-10-02:* this header said "not committed, not pushed, not deployed"; that went stale when PR #12
merged. Prod was checked on 2026-10-02 without signing in:
- the live bundle (`index-Cmr3kiaM.js`) contains the `player-spotlight` call and the Trending and Rookie watch copy;
- `api.ballknowers.co/api/leagues/x/player-spotlight` returns the controller's own empty-body 404, the same as
  the known `weekly-report/0` route, where an unrouted path gets Spring's JSON "Not Found". So the route is live.

The spotlight has **not** been viewed signed in on prod.
`specs/014-home-player-spotlight/` is the brief; tasks.md has the Baseline and Verification sections.

**What it is.** The league home gains a Player spotlight:
- **Basketball:** top players of the night.
- **Football:** top players of the week, read from the Weekly Report's own list.
- **Both sports:** Trending (Sleeper's most-added, with what each player actually scored) and Rookie watch,
  scored under the viewing league's own settings.

It adds one endpoint (`GET /api/leagues/{id}/player-spotlight`), one migration (**V26** `sport_trending`), and a
best-effort trending step in both the league refresh and the daily refresh. **Deploy the backend before the
frontend.** An old backend 404s the new route, and the home then renders nothing for that block, so this order
is safe but not useful the other way round.

**Verified (measured, local, 2026-10-01):**
- **Backend suite:** 1,052 tests, 0 skipped. The only failure is the flaky
  `RefreshControllerIT.aChainRunShowsRunningAtTheTopEvenWhenTheShownSeasonIsLoadedComplete`. It also failed on the
  untouched base, and passed 3 out of 3 when run alone.
- **Web:** 950 of 950 tests pass, `tsc` is clean, and the build succeeds.
- **Live, against this worktree's backend on 8081:**
  - A missing or foreign identity gets a 404.
  - The NFL spotlight names the same week as `weekly-report/0`.
  - Trending order is identical to Sleeper's live list, and the stored points match Sleeper's to the decimal.
  - A non-game never carries points.
  - NBA 2026 shows its pre-season state, with tip-off 2026-10-20 read from stored data.
  - NBA 2025 returns `PAST_SEASON`.
  - A back-dated list is flagged stale with its true age.
- **Browser:** the NFL league home at desktop width and at 375 px, with no sideways scroll.

**Not verified / owed:**
- **Quickstart V6, the first real NBA night (after 2026-10-21).** The night-complete cutoff
  (`NIGHT_COMPLETE_HOUR_UTC = 10`) is an **assumption**. On the first morning after games, check that the spotlight
  names the previous night only after a refresh past 10:00 UTC, and that its points equal the Weekly Report's Best
  Nights. Record the result in research.md R6.
- **The "Yours" pill, live:** the browser profile's identity is not a member of the league checked. It is covered
  by ITs and component tests only.
- **A trending fetch failure, live:** covered by `TrendingRefreshIsolationIT`, not by a real dead upstream.
- **Light theme:** not applicable; the app is dark-only.
- **Production / Railway:** deployed (see the amendment above); route and bundle checked, not viewed signed in.

**Design-review pass (same day):** the block is now three columns under the dashboard on desktop (408 px, was 2,534) and a Top / Trending / Rookies tablist on phones. Trending and Rookie watch use the newest **complete** week, so they can differ from the matchup block's week, and each section names its own. Rookie watch drops K and DEF. Weekly top performers gained team, opponent and owner avatar. Before the regular season, NBA reads "No regular-season games yet … preseason games aren't counted here". Preseason nights are not ingested (research R7).

**Corrected during the build (shown, not hidden):** research R3 was wrong about byes. See its "amended after
review" section and claude/lessons.md #29. The contract gained `NO_ROSTERED_PLAYED`, and `BYE` became `NO_GAME`.

---


**2026-10-01, branch `013-fan-first-redesign` (worktree `.claude/worktrees/013-fan-first-redesign`,
off `origin/main` `f684189`): built and verified locally, committed on the branch, not pushed, not
deployed.** `specs/013-fan-first-redesign/` is the brief. `build-notes.md` there records every measured
number and every correction; `claude/design-review-fan-first.md` is the design source.

**What it is.** A fan-first redesign of every page, for both sports, at 1440 / 768 / 375:
- **Look:** two surfaces instead of nested boxes; one-sentence takeaway subtitles with the method under
  "How this works"; one meaning per color (crimson = you, lime `--volt` = the page's one primary action,
  `--up`/`--down` = better/worse, always with a sign or word); tabular sans numbers instead of monospace.
- **Navigation:** grouped This week / The season / Draft / History, with fan names (Luck, Bench points,
  Team strength, Playoff odds, Awards, Standings). Old names still work in jump-to, and **no URL changed**.
- **New League home** (`/leagues/:id`): your record, standings position and latest matchup first.
- **Weekly report:** your matchup leads as a scoreboard, with a week stepper.
- **Player photos and logos** everywhere players appear, plus a tiered best-available panel in all three draft rooms.
- **Grades and verdicts:** rank-based letter grades with an "early" caveat; a steals & reaches board built on
  **draft-time** ADP; archetypes on the scouting report.
- **Records:** record vs all and vs the weekly median (final weeks only).

**Backend:** additive fields only (canCommission + isMe on history, isMe on weekly sides, adpAtDraft on real
picks, allPlay/median/early on expected wins, grade/gradesEarly/earlyThresholdWeeks, health gradesLoaded),
a `draftsim.grades` block in `weights.yml` (labelled arbitrary; missing → null grades, never a failed
startup), and one `SeasonWindow.EARLY_THRESHOLD_WEEKS`. There's no migration and no new endpoint.
**Deploy the backend before the frontend.** Otherwise a new frontend hides History's Compute even from the commissioner.

**Behaviour change to know:** expected wins (Luck page, standings columns) now counts **final weeks only**.
Before, a live week's partial score counted as a real win. Sleeper's W-L can include a week this app hasn't
marked final yet, so the standings headers name their span ("2 final wks").

**Verified (measured, local):** 25 routes × 3 sizes = 75 loads, with nesting depth ≤ 2, no sideways
scroll, no broken images and no garbled text. All 488 inventoried caveats are mapped (none dropped). Web 923/923,
backend 965 tests with 0 skipped. Simulator skeleton at 242 ms. Grades, all-play, isMe and draft-time ADP were
checked against real league data, and all-play records match ffwrapped's exactly.

**Not verified:** production/Railway (not deployed); contrast with a browser tool (computed from OKLCH only);
History's Compute as seen by a commissioner live (no local league needed it; covered by a unit test).

**Open follow-ups (deliberately out of scope):**
- The reversal-round setting can be changed by any league member.
- History's backfill is hidden in the UI but not gated on the server.
- Week 3 is still not marked final after Sleeper moved to week 4 (finality lag, spec 009 territory).
- Bench-point grades are tight mid-table (0.934 → A-, 0.918 → B-). That's Allan's call once a full season is in.
- Whether Sleeper flags co-commissioners is unverified.
- Each history request reads the managers table a few extra times (small table).

---


**2026-09-30, branch `012-draft-pick-insight` (worktree
`.claude/worktrees/012-draft-pick-insight`, off local `main` `de1e1dd`): built and verified
locally against a harness, not committed, not deployed.** `specs/012-draft-pick-insight/` is the
brief. `plan-review.md`, `code-review.md` and `verification.md` record every correction and
measurement.

**What it is.** The live draft room, and only the live room, now has three new pieces:
- **A passive pick card for every pick.** It shows:
  - the slot it fills and what that roster still needs, with a summary;
  - the pick against ADP;
  - "model had this at N%";
  - an on-brand read against the manager's history;
  - their likely next pick, with its share and runners-up.
- **A position scarcity meter.** The starter pool is the board's top teams × starters. It shows how many are left now, and "~N at your pick" once that figure can be exact.
- **A per-manager "Room read"** panel.

**What changed underneath.**
- **Per-pick background re-projection is back.** It partially reverses `41b9426`: facts still never wait on it. Each run is pinned to an explicit `startState`, so every projected number knows which side of a pick it is on.
- **A new `GET /api/drafts/{id}/pool`** endpoint.
- **No migration.**

**Measured.**
- A 500-iteration run takes 150–270 ms locally.
- 12 concurrent callers got results within 2.2 s with 0 × 429, even at 2 permits.
- The old "~5 s" figure was about 20× too high.
- In the browser: 274–456 ms per pick.
- Railway is **unmeasured**.

**Verified live** through the real poller, SSE and UI, with a local fake Sleeper replaying the real 2026 "(Foot) Ball Knowers" picks into a synthetic draft (since deleted):
- **SC-003**: the card's model share and likely-next figures match the recorded pre- and post-pick projections exactly.
- Burst → one card; on the clock → no card; hidden tab → no card; the preference survives a reload.
- 375 px; basketball meters; the mock room and simulator are untouched.

**Live verification found three bugs the tests had missed.** All are fixed:
- the board was blank before the first projection;
- an on-brand verdict called a +0.7 drafter "on brand" against a +10 profile;
- the card was below the fold on phones.

**Tests.** Web vitest 806/806, `tsc` and the build are clean. Backend: 945 tests, 0 skipped, 1 failure, `RefreshControllerIT`, which is intermittent: it failed at baseline and passed in between.

**Not done.**
- A real Sleeper draft end to end.
- Railway numbers.
- The NBA meter shows "SG 0 / 0". That is board data, not a bug, but a candidate follow-up.

**2026-09-30, branch `011-season-scoped-rail-links` (worktree
`.claude/worktrees/011-season-scoped-rail-links`, off `origin/main` `587fbc3`): built and
verified locally, not deployed.** The brief is `claude/season-scoped-rail-links.md`, and
its amendment sections record every measurement. The tasks are in
`specs/011-season-scoped-rail-links/tasks.md`.

- **The reported bug is fixed and checked live.** Picking 2025 and then any one-season
  tab stays on 2025, and a year link keeps the page you're on. From a draft or mock page
  it goes to that year's board. From History it stays on History.
- Every one-season page's eyebrow names the season the response resolved to
  (`League · 2025`). A finished season's Forecast says it's over and links to History.
  The payload has a new `seasonComplete` field, and there is no migration.
- **Power rankings still links to the current season on purpose.** On a finished season,
  `/ballot` answers `canSubmit: true`, which is a write path into a completed season.
  That is filed as its own task and isn't fixed here.
- Tests: web vitest 656/656, and `tsc` and the build are clean. Backend: 880 tests, 0
  skipped, 1 failure, `RefreshControllerIT`, which fails identically on the base commit.
- To run it locally, `.claude/launch.json` in the main checkout has `wt011-api` and
  `wt011-web` entries that `cd` into this worktree. They're uncommitted, and preview_start
  always reads the main checkout's launch.json.

**2026-09-28, branch `009-auto-data-refresh`: built and verified locally, not yet committed or
deployed.** `specs/009-auto-data-refresh/` is the brief. `verification.md` records every number
and says which checks ran.

The app now refreshes its own data:
- **Refresh on visit**, from the rail.
- **A daily GitHub Action** for the player list (with suspensions), ADP and the board.
- **A rebuilt per-game ingest** on Sleeper's per-week stats and schedule: about 26 calls per
  sport-season, shared by every league, instead of 331 per league. Parity with the old walk was
  verified row for row.
- **Week finality**: a week stored mid-week is refetched until it's been fetched after it closed.
- **Plain wording** everywhere. A guard test fails the build on "/api/ingest" or "ingest" in a
  user-facing sentence.

**Why it was needed (measured, read-only, on production 2026-09-28)**: NBA 2025 has adds for
weeks 1–9 only (week 10 has 24 of 53; weeks 11–21 have none), and points for weeks 8, 9 and 19
don't match Sleeper. Sleeper *revised* some weeks after the fact, and every earlier copy kept the
old numbers; the local database had the same stale weeks. Spec 008's figures on production are
therefore wrong until this ships.

**To deploy** (task T046; ask Allan first, since merging to `main` deploys both Railway services):
1. **Set `REFRESH_SECRET`** on the Railway backend service **and** as a GitHub repository secret.
2. **V24 runs** on backend start.
3. **The first visit per league is a full load**, measured at about 2 minutes locally for a
   three-season NBA chain. Visit each production league once, off-peak.
4. **Cold start is about 5 minutes on production** (measured). The workflow retries only
   502/503/504 or no connection, for up to 15 minutes.
5. **Run `scripts/check-weeks-vs-sleeper.py https://api.ballknowers.co <id>`** for NBA 2025 and
   NFL 2025. It must PASS (T054).

**Month-later checks** (T047, can't run yet):
- SC-005: Railway compute stays within the $5 included, and under $1 over the ~$1.20/month pace.
- SC-006: at least 29 of 30 scheduled runs are green.
- SC-007: the backend still sleeps between runs.

**Not verified live**: the resolver-before-week-1 case (no league is there right now), the
`API_TOKEN` bypass of the daily route (integration test only), and an FFC failure during the
daily job (unit test only).

**Also noticed, not fixed**: `LeagueMembership.visibleLeague` lets anyone see a league with no
stored members (`fantasy😍` answered 200 for a non-member). That's existing scoping behaviour,
worth its own look.

---


**2026-09-23, branch `008-season-superlatives`: built and verified live, not yet committed
or deployed.** `specs/008-season-superlatives/` is the brief. Start with
`verification.md`, which records every number below and says which checks were and weren't
run.

A new **Superlatives** page (rail entry after Weekly report) with twelve season-to-date
superlatives for the regular season:
- highest and lowest week, blowout, closest game, and per-team close wins and close losses;
- luckiest and unluckiest, and most bench points;
- **Waiver Wire Warrior**, **the Joel Embiid Award** (missed games) and **the Unethical Award**
  (Sleeper suspensions plus a commissioner-kept list).

**Verified live**, recounted independently in SQL or by hand on NFL 2026, NFL 2025 and NBA 2025:
extremes, close games, luck (identical to Expected wins), waiver totals, and Embiid (Jokić 16
and Embiid 26 missed games, hand-counted). Also verified: the commissioner flow from the page,
403 / 404 / 400 paths, and CORS preflight. Backend **667 tests, 0 skipped**; frontend **546**.
**Not verified:** bench points against a hand-built optimal lineup, and the stale-row cleanup on
a live mid-season NBA ingest (no NBA season is live).

**2026-09-28: a thirteenth kind, the Jabari Smith Jr. Award** (spec US7, research R16,
tasks T071–T083). It names the player picked up off waivers/free agency the most times, and lists
every add with its week and team. The counting rule was Allan's call: total adds, re-adds included,
and football team defenses excluded.
- **Verified live**:
  - NBA 2025: LaRavia and Sensabaugh tie at 14 (8 teams each).
  - NFL 2025: a **six-way tie at 3** (Burden, Prater, Brissett, Hunt, Darnold, Kirk), no D/ST.
    Research R16 had named only two of them, because its script printed the top 8 entries and
    five were defenses.
  - Both seasons recounted in SQL and matched against Roster management's adds list.
  - The Waiver Wire Warrior is byte-identical before and after the shared-parse refactor.
  - Browser, desktop and phone width.
  - Backend **681 tests, 0 skipped**; frontend **550**.
- **No migration, no ingest change.** It reads `league_transaction` and `player`. Ingest
  transactions (`POST /api/ingest/transactions/{id}`) before the card shows anything.
- **Early-season ties**: NFL 2026, through week 2, tied 25 players at 1 add. Allan approved
  naming nobody until someone has 2 adds. The card now says "nobody's been picked up twice yet"
  (T084, verified live).
- **Not verified live**: the award's own "add after the last scored week" filter.
  `TransactionIngestService` never stores those weeks, so it's covered by `MostAddedPlayersTest`
  only.

**Behaviour changes to existing pages, not only additions:**
- **Expected wins is now regular-season only.** It used to include playoff and consolation games:
  NFL 2025 `weeksScored` went from 17 to 14, and NBA 2025's luckiest team changed. Allan
  approved this.
- **Career `winsAboveExpected` follows it.** Manager 7's NFL career figure went from +0.40 to
  −0.15. Found by analysis and flagged, **not yet explicitly approved.**
- **Player-games ingest now runs for football too**, and stores missed games (`player_absence`,
  V22/V23). It used to drop exactly those rows. Run
  `POST /api/ingest/player-games/{id}` per league before the Embiid card shows anything.
- **Player ingest now records Sleeper suspension tags** each time it runs during the regular
  season. There's no scheduler, so a week only counts as tracked if an ingest ran that week.

**Deploy:** backend first, then frontend (lessons #17). Migrations V22 and V23 run on backend
start.

**Found by live verification or review that tests missed**, all fixed:
- a JDBC connection leak (lessons #18);
- research R9 misreading football's data shape (lessons #19);
- the regular-contributor rule silently diverging from research R10 and dropping the award's
  namesake case;
- the award and the commissioner's list showing different seasons before week 1.

**2026-09-19, branch `005-daily-weekly-top-players`: best nights beside best
weeks, basketball only.** `specs/005-daily-weekly-top-players/` is the brief;
read `research.md` first, it is where the measurements are.

**The finding that set the shape.** This league's NBA scoring counts roughly
**one game per player per week** -- Jokic's stored week 5 is 58.5, while his four
games that week summed to 182.0. That is not an ingest bug: Sleeper's own
matchup payload reports 58.5, and weeks 1-18 reconcile against Sleeper's own
season `fpts` per roster (roster 3 exact at 4583.0). It is the league's format,
`game_mode: 1`. The mechanism picking which game counts is **not understood** --
not first, last, or highest -- and that is what forced the design: ranking "the
counted game" would rank a set nobody can explain, so Best Nights ranks every
game and the page says what the figures are and are not.

**Verified live, on two leagues with different scoring.** The backfill walked
331 players / 19,428 games for 2025 and 280 / 16,909 for 2024, both with zero
failures, in 75s and 110s. Re-running left the row count identical. Jokic reads
58.5 on 2025-11-17 vs CHI; his Best Week row reads 182.0 over 4 games, and 182.0
correctly never appears among the nights. The two rankings genuinely disagree --
Jalen Johnson and Josh Giddey top the week without owning a single night --
which is SC-002 and the reason the pair earns its place.

**What live verification caught that 522 green tests did not.** The service
returned a record with `@JsonInclude(NON_NULL)`, which looked like it produced
the contract's "absent, not empty" rule. It did not: `WeeklyReportController`
hand-builds a `LinkedHashMap`, so the annotation was decorative, the new fields
were never emitted, football silently lost `playersPlayMultiplePerPeriod`, and
the basketball path would have thrown on a null `topPerformers`. Only a request
to a running server found it. `WeeklyReportShapeTest` is now that request, made
cheap enough to run every time.

**Two deliberate inconsistencies, both commented in place.** The per-game
backfill is *not* wired into the ingest chain, the opposite of the transactions
call added to `LeagueHistoryIngestService` a day earlier -- transactions ride
that walk's own cadence, 331 per-player calls do not. And two tests grep source
text, because a one-line `sport === 'nba'` hotfix would otherwise pass every
other test in the suite.

**Still owed:** the pages have not been looked at in a browser, only driven
through the API. Football's Weekly Report is asserted unchanged by test and by a
live request, but not by eye.

---

**2026-09-18, branch `004-ffwrapped-feature-parity` (pushed, not merged): four
new league pages, both sports.** `specs/004-ffwrapped-feature-parity/` is the
brief; read `research.md` first, it is where the measurements are.

The spec walks ffwrapped's whole 19-view sidebar. Views 4 through 11 are now
covered: **Roster management**, **Expected wins**, **Season forecast** and the
**Weekly report**, with transactions as sections of the first.

**The finding that set the shape.** Every view here asks one of two questions.
Backward-looking ones (what already scored) read
`roster_week_points.players_points`, which V5 has stored since the beginning and
whose own comment anticipated exactly this use -- so they need **no new ingest**
and work for **both sports**, because Sleeper reports per-player weekly points
for NBA identically. Forward-looking ones need a projection source, and this
app's is football's stat keys. That line, not the feature list, is what decides
whether something can be basketball-compatible.

**US1 is the load-bearing change.** `SportRules.startingLineup` carried a
throwing default that `BasketballRules` inherited, justified in terms of
projections -- which locked basketball out of views whose data it already had.
It is now abstract, so a future sport gets a compile error rather than a runtime
one. No new solver: `prepareLineup` already took an arbitrary value function and
already solved the matroid; it just discarded the seating.

**Verified live against ffwrapped, not only by test.** Roster management totals
match on all 11 teams and `floor(our potential)` matches their displayed
potential on all 11. Expected wins reproduce their figures on all 11 and the
conservation invariant holds exactly (6.0000 = 6.0000). Three weekly awards and
the top-performer order reproduce their text verbatim; the fourth exposed a real
bug in the swap search, and after fixing it reproduces verbatim too.

**Two residual differences, recorded rather than tuned** (research R3, R12, and
the US6 commit): potential points differ from ffwrapped by under 0.81 points
(two different optimal-lineup rules), and post-move positional rank differs
because we rank among players rostered in the league and they use a wider pool.
Both are pool/rule differences with a stated rule on our side. Do not fit them.

**Migrations follow execution order, not story order.** V17 playoff-odds
distributions, V18 roster-week starters, V19 league transactions. Flyway's
`outOfOrder` is unset and therefore false, so numbering by story number would
break the next boot. The plan originally had V17/V18 the other way round and
`/speckit-analyze` caught it.

**The V18 trap is the one to remember.** The ingest skip gate tests whether ROWS
exist, not whether a COLUMN is populated, so adding `starters` and re-running
ingest would have skipped every settled week forever -- the same failure
`league_matchup` hit on 2026-09-14. The gate now asks about starters too, and
the backfill was proven by counting rows: 0 of 12 populated before, 12 of 12
after. Never verify a backfill with a green build.

478 backend tests / 0 failures / **0 skipped**, 439 frontend.

**NOT verified in a browser.** Six pages are verified by tests and live API
calls; none of the CSS has been seen rendered. Five dev-server slots were held
by other Claude sessions for the whole session and the cap is five. That is the
first thing to do next.

Also open: T004 (a full re-ingest is deliberately skipped -- it risks the
`adp_at_time` wipe, and the data is present and reconciled) and T008 (a fixture
helper nothing currently needs; adding it now would be dead code).

**2026-09-16, same branch: the page reads week by week.**
`claude/league-analysis-week-by-week.md` is the brief. The page had two time
horizons and nothing between them -- the whole rest of the season as one bar,
and the next game -- so every "when" question fell in the gap. Now: a **week
stepper** on the matchups, a **week strip** inside each lineup drawer, a
**scored-week grid**, and the **bump chart**.

The bump chart does not break the non-goal both earlier briefs set. It was
**extracted, not rewritten** -- `web/src/components/BumpChart.tsx` is the
component that used to live inside `PowerRankings.tsx`, moved unchanged, and
both pages import it. What differs is the series: power rankings plots its
composite ladder, this plots what each roster actually scored.

**Read the brief's "The bug this work created" before touching the strip.** The
obvious implementation re-optimises the lineup each week, and it summed to
1777.1 under a bar reading 1683.9 -- two correct answers to different questions,
a centimetre apart. The strip values the bar's own lineup now, and the bye it
was smoothing away (week 6: 89.2, not 116.5) is the whole reason to draw it.

402 backend tests / 0 failures / 0 skipped, 242 frontend, verified live on both
the 2026 season (1 scored week) and the finished 2025 one (17).

**Shipped 2026-09-16, merged to `main`: the League analysis page's second
pass.** `claude/league-analysis-lineups-and-matchups.md` is the brief. Three
additions, all answering the same complaint -- the page said a roster projects
to 1,683.9 points and named nobody: a **lineup drilldown** behind every bar
(starters in the league's own slot order, then the bench, where the zeroes and
their IR/PUP tags live), **head to head** for any two rosters slot against slot,
and a **week N matchup preview** off the league's real pairings.

Cheaper than it looks, twice over: `starters` was already computed and already
on the wire, unread by the page; and `league_matchup` -- the fixture table
playoff odds built -- already held the schedule, so the matchup preview is a
read and not an ingest. The one real engine change is that the weekly block
re-runs the same greedy lineup assembly against a one-week points map rather
than slicing the rest-of-season total, behind a `LineupPass` both blocks share.

399 backend tests / 0 failures / **0 skipped**, 236 frontend, then the whole
page driven in a browser against the real league. Read the brief's "What live
verification found" first: four bugs got past the green suite, and the worst had
the injury tag wearing `--crimson`, the token this stylesheet reserves for
"this is yours".

**Shipped 2026-09-15 on branch `nba-opinion-power-rankings` (not merged): the
two OPINION modes of power rankings for basketball** -- league-member ballots
and the commissioner ordering. Nothing computed (no box score, no preseason
baseline, no playoff odds). `claude/nba-power-rankings.md` is the brief; read
its "What live verification found" before trusting the plan half of it. The
scope works because both opinion modes are orderings of managers that read no
roster data at all, so basketball has them today -- five weeks before the NBA
season and before its draft.

The code was small (`nflState()` -> `sportState(Sport)`, three `Sport.NFL` gates
that each existed only because of that one hardcoded string, one frontend gate,
one wire rename). **The blocker was data**: `league_member` was empty for all
three NBA leagues because that chain's ingest last ran before V9, which meant
every NBA manager would have been shown a vote board of anonymous "roster 1..12"
chips and told voting was closed -- `members()` reads live Sleeper rosters so the
rows appear, while `canSubmit`/`canCommission` read `league_member` and both come
back false. Re-ingested; 12 members and 1 commissioner per NBA season now.

**`/state/nba` says `week: 0` all offseason**, and both modes are gated to the
current week, so week 0 had to become submittable or the feature shipped dead
until 2026-10-20. It is, and every surface says **"preseason"** rather than
"week 0" -- including two strings that survived the first pass because they only
exist in states you have to be in to see (the compute button, and the ballot
modal title, which needs the modal open).

**One write-once footgun was closed on the way**: the pre-draft NBA league has
`players: []` on all twelve rosters, so one press of Compute would have frozen a
twelve-way tie at zero into the week-0 baseline forever. It now refuses with a
reason -- verified by accidentally clicking that exact button in the real UI and
confirming nothing was written. The guard counts ROSTERED players, not
board-eligible ones: "the board does not cover these players" is a different
state from "nobody has drafted", and a test caught the conflation.

384 backend tests / 0 failures / 0 skipped, 215 frontend, then the whole path
driven in a browser against the real Ball Knowers NBA league.

**NBA mock drafts ship 2026-09-14 — the app has no "Soon" left in it.**
`claude/nba-mock-drafts.md` is the brief. The mock room was multi-sport's last
Non-goal; almost everything it needed already existed (the sport column since V6,
a 535-row NBA board, `BasketballRules`, sport-keyed frontend components), so the
work was deleting four hardcoded `Sport.NFL`s and one `MOCKABLE_SPORTS`
constant. The one real addition is **V14 `mock_draft_session.reversal_round`**:
the 2026 NBA draft reverses at round 3, and without it a mock of the draft this
project exists to rehearse hands every pick from 3.01 on to the wrong manager.

Read that brief's "What live verification found" before trusting the test count.
Two bugs got past a green suite, and the second is the third time this repo has
shipped a plain-snake default in a *second* implementation of the pick order
(see "Three bugs the live pass found" below for the first). Also recorded there:
**all 42 NBA managers are NEUTRAL and cannot be fitted** — zero of 336 basketball
picks carry an `adp_at_time`, and the board snapshots do not reach back to
2024/2025 to backfill them. Seating a real manager in an NBA mock currently gets
a league-average bot with their name on it, and `MockSetup` now says so.

**Multi-sport is done: phases 0 through 6b, built 2026-09-08/09 on branch
`ball-knowers-multi-sport` (not pushed, not merged).** Basketball is real end to
end — the Ball Knowers NBA chain ingests (2066 players, 336 picks, a 535-row
board topped by Wembanyama, Jokić and Dončić), simulates, and renders. Football
is bit-identical through every phase, re-checked after 6b with all the NBA data
in the same database. 296 backend tests (0 skipped, real Postgres) + 80 frontend
tests.

**Run the parity check as `python claude/scripts/football-parity-hash.py`** with
the backend up. It is acceptance criterion 1 written down instead of retyped:
two captured baselines, a fixed seed, a *partial* startState, and `name`/`team`
stripped before hashing. Both traps that cost real time are in its docstring.

**Three bugs the live pass found that no test would have.** The frontend called
every manager endpoint without a `sport`, and the backend defaults that to
`nfl` — so editing a note on a basketball seat wrote to that manager's football
row, and ten of the twelve Ball Knowers managers are the same Sleeper id in both
leagues. `DraftBoard` drew plain snake from a literal `round % 2 === 1`, so the
2026 NBA draft's board showed the wrong pick numbers from round 3 on while the
engine simulated the right ones. And an NBA seat with two seasons of history
rendered as "nothing entered", discarding a positional tilt the engine was
actually using. All three are the same shape: a football-shaped default that
nothing failed on.

**The reversal round is user-editable now, and it needed its own column.**
`draft.reversal_round` is Sleeper's and `DraftRepository.upsert` rewrites it on
every ingest, so an in-place edit would be reverted by one press of the picker's
"Add a draft" — the trap that ate `adp_at_time`. V7 adds
`reversal_round_override`; `bySleeperId` coalesces, so every existing reader
gets the effective value unchanged. `reversal_round: 3` is **still an
assumption** — no completed draft in reach exercises it — which is exactly why
the control exists.

**One thing left on the floor, pre-existing and out of 6b's scope:**
DraftView's `.start-overlay` covers the board's seat headers before a sim runs,
so its own copy ("Click your name in the board above if you know your seat")
points at something that cannot be clicked yet. The live room's headers work
fine; this is DraftView only.

**Superseded by the above — kept for its detail.** **Multi-sport, phases 0 through 5 — built 2026-09-08 on branch
`ball-knowers-multi-sport` (not pushed, not merged).** Basketball is real:
the Ball Knowers NBA chain ingests end to end (2066 players, 336 picks, 535
board rows), `BasketballRules` has a provably-optimal lineup model, and the
board's top three are Wembanyama, Jokić and Dončić. Football is bit-identical
through every phase, verified live after each one — including with all the NBA
data sitting in the same database, which is what proves the profile-contamination
fix. Only Phase 6 (frontend) is left. 292 tests, 0 skipped. Read
`claude/multi-sport-and-rebrand.md`'s "Where this stands" for the commit table.

**Two findings from that day worth carrying:** a green test suite said nothing
about basketball, because a sport with no fixtures is invisible to a suite built
around the sport that has them — the board came back empty from a live ingest
while 289 tests passed. And basketball's `picksScored` is 0 for every manager,
permanently, because no board snapshot exists within the freshness window of a
2024 or 2025 draft; Phase 6 has to say that out loud rather than let a
reach-less profile look like a fitted one.

**Superseded by the above — kept for its detail.** Multi-sport, phases 0 through 3b — built 2026-09-08 on branch
`ball-knowers-multi-sport` (not pushed, not merged).** `draft-sim` is now **Ball
Knowers**, and `Sport` is a runtime value rather than a hardcoded literal at ~35
call sites. Read `claude/multi-sport-and-rebrand.md` — its new "Where this
stands" section at the top has the per-phase commit table and, more importantly,
the measurement that has to happen before Phase 3c can be written. Seven commits,
one per phase, `dd98969` through `ba14f05`. Suite 272/272, 0 skipped, 10
integration tests against real Postgres.

What is actually different, beyond the name: `SportRulesRegistry` makes a second
`SportRules` an implementation rather than a startup failure; `LeagueSettings`
carries a `Sport`, which is where both the rules and the scoring block are now
resolved from; every endpoint derives or infers its sport (ingest reads Sleeper's
own `sport` field, so "add a draft by Sleeper link" supports basketball with no
route change) while **refusing** any non-NFL ingest until Phase 5; `Position` has
eleven constants; and V6 adds `draft.reversal_round` and
`mock_draft_session.sport`.

**One live bug was fixed on the way, and it was not a basketball bug.**
`DraftRepository.allCompletedPicks()` joined picks to drafts with no sport
filter, so the first NBA draft ingested would have inflated `observed` — the
shrinkage N — for every manager, silently under-shrinking their **football**
profiles toward thin fitted values. Ten of the twelve Ball Knowers managers are
the same Sleeper user id in both leagues. `SportContaminationIT` was written
first and observed failing (`expected: <1> but was: <2>`) before the fix.

**Simulations are now reproducible on request.** `SimulationRequest` takes an
optional `seed`; null keeps today's behaviour. Two traps if you use it to check
that a refactor moved nothing: an *empty* `startState` is not a cold start — it
replays every recorded pick, so against a `complete` draft (all of them locally)
the run simulates nothing and is byte-identical under any seed. And hash the
response with `name` and `team` stripped, or ordinary NFL roster churn from a
player re-ingest fails the check for you. Both cost real time to discover; both
are written up in the plan doc's acceptance criteria.

**Not done, in order:** 3c (basketball's `rosterNeed` — the only piece left with
design risk), 4 (`BasketballRules` + `scoring.basketball`), 5 (NBA ingest, board,
snake reversal), 6 (frontend, including a user-editable `reversalRound` control).
`reversal_round: 3` on the 2026 NBA draft was **deliberately** left as an
assumption rather than verified — no draft in reach exercises it — and Phase 6's
settings-popover override is what makes a wrong assumption recoverable by
whoever is running the draft.


**League suite Phase A — built and verified live, 2026-09-07 (same day, later
session).** `claude/league-suite.md` — read its new "Phase A — built and
verified live" section at the top for the full writeup, including two real
bugs a live run found (a per-slot array read as a scalar, silently zeroing
every realized score; a `BigDecimal`/`Double` JDBC-read cast that 500'd on
the first real request) and the design calls made where the plan
underspecified something (market value scores the whole roster's *optimal*
starting lineup via the engine's own lineup logic, not Sleeper's own
`starters` snapshot; realized includes playoff weeks, not just
`playoff_week_start`). New: `/leagues/:id/history`, `/leagues/:id/power` (a
hand-rolled SVG bump chart, three modes, per-team transpose view,
commissioner-ranking form), `/managers/:id/history`. Backend 250/250,
frontend 48/48, `tsc -b` and `vite build` clean. Phase B (league-member
ballots, auth) is unchanged from the plan — not started.

Last updated 2026-09-07 by a Claude session doing a documentation-only refresh
— no code changed. The entries below from 2026-09-02 were written across the
same day and the same machine but stopped **before** the day's last two
commits (`b6e6dd4` Phase 3, `646c067` fork-to-mock, `5e17b5f` manager
tendencies page), so most of this file's "not started" / "next feature"
language was stale by several hours. Corrected in place below rather than
rewritten — see "**Everything below this line was still accurate as of the
last commit**" near the top of "Where things actually stand" for the current
one-paragraph status. **Read this first.** `DEPLOY.md` covers deployment;
`README.md` covers running it. A Claude session should then read `claude/` —
orientation, sandbox recipes and bug post-mortems that are not worth
rediscovering. `claude/environment.md`'s recipes are written for a different
(cloud-sandbox) environment; this machine has real internet, real
JDK/Node/Postgres installs, and does not need most of them — see the new note
at the top of that file before assuming something is blocked.

**~~Time-sensitive: fantasy(heart)'s draft is 2026-08-31 21:15 CDT.~~ That draft
has happened.** It is `complete` in the DB with all 210 picks. Nothing in this
repo is on a deadline any more, and fantasy(heart) can no longer be used as a
simulation target — it replays 210 real picks and simulates nothing. Point sims
at **West Coast FF 2026** (`1389361939561332737`, 14 teams, `pre_draft`) instead.

**~~Phase 4 (D's live frontend) is built but unverified~~ — verified live
2026-09-02, see "Live-draft dry run" below.** A real disposable 4-team Sleeper
draft was run end to end through the live UI: SSE state/heartbeat delivery,
slot auto-detection, board rendering against real landed picks, resim overlay,
the on-the-clock indicator, the `/picks` escape hatch (400 + immediate write +
self-heal), and the `complete`-status SSE teardown all confirmed working. One
real bug was found and fixed in the process (`useLiveDraft.ts` never recovered
from a backend process being killed outright — see that section). **~~C's
interactive mock draft room (Phase 3) is planned in detail and not started~~ —
built and verified live the same day, `b6e6dd4`.** A's ad-hoc league sizing
was subsequently demoted out of the active roadmap entirely (`5e17b5f`,
`ideas/ad-hoc-league-sizing.md`) rather than just deprioritized — none of the
four real leagues need a team count outside 8/10/12/14. The roadmap's claim
that Phase 4 is "pure UI polish, not new risk" was wrong twice now: it opened
with a correctness fix in the ingest/poll path, and its own verification
surfaced a second real bug in the frontend half.

**Everything below this line was still accurate as of the last commit
(`5e17b5f`, 2026-09-02 evening) except where struck through and corrected.**
Current one-paragraph status: every phase of `claude/next-features-roadmap.md`
is built (D's poller, B's shell, C's mock room, D's live frontend; A's ad-hoc
sizing demoted to `ideas/`) — plus two things built after that roadmap was
written: **forking a live draft into a mock session**
(`POST /api/mocks/from-draft/{sleeperDraftId}`, `646c067` — continues a real,
`drafting`-status draft as a mock with the real managers' fitted profiles in
the bot seats, not neutral ones) and a **standalone `/managers` tendencies
page** (`5e17b5f` — set/view `reachBias`/`unpredictability`/`note` without an
active draft, next to the newly-exposed unshrunk `empiricalReachBias`, and
seat a real manager's profile into a from-scratch mock by slot). Working tree
is clean on `main`, 236 backend / 18 frontend tests green as of that commit.
There is no active in-flight roadmap item right now — see "Do this next"
below for what's actually queued versus merely speculative.

**Draft-room design pass built and verified, 2026-09-07:
`claude/on-the-clock-and-name-abbreviation.md`.** Steps 1-3 of a six-screen
design review Allan asked for. The board stopped ellipsizing its own content
(23 of 28 revealed names truncated at 1440px, now 0 -- initial-plus-surname
abbreviation in the new `web/src/playerName.ts`, plus a `padding-right: 20px`
on `.board .name` that was reserving room for an absolutely-positioned pick
number on a different line); three sub-10px elements came up to a 10px floor
and two of them out of WCAG AA failure; and the reveal scrubber
(`Pick 28 of 210 · skip · re-run`) was replaced by a shared **OnTheClock**
strip and a **PickFeed** with position-run detection, both fed entirely from
`SimulationResult` and revealed-board state with no backend work. The mock
room's old `.turn-indicator` collapsed into the same strip. A copy pass took
out the app's loudest engineer-ism -- the pre-start overlay used to print
`POST /api/ingest/all/1391509063170293760` for the reader to run themselves.
Frontend suite 18 -> 36 tests, `npm run build` clean. **What's left is
`claude/design-review-next-steps.md`** -- the live list, which supersedes the
review's own ordering because building steps 1-3 turned up seven things it
missed. Two of those are consequences of step 2 and should go first: the
**live room is now the odd one out** (two of three draft rooms share
`OnTheClock`; `LiveStatusBar` still carries its own `.live-onclock`), and the
copy pass **missed four files** (`LiveStatusBar`, `SeatPopover`,
`ManagerTendencies`, `LiveDraftView` -- including
`title="Re-tick the poller and refresh seat mapping"`). The largest gap the
review missed entirely: **the interactive mock room has no availability
panel** at all, and adding one is backend work, not a mount.

**Board re-skin built and verified, 2026-09-02:
`claude/pill-board-and-player-list-on-top.md`.** Allan's board feedback, planned
and then implemented in the same session: cells filled by position (22% tint,
measured 12:1 on the player name), the positional rank in a now-solid badge
(`RB4`, via the new `web/src/posRank.ts`), the per-cell probability and its bar
deleted (the number survives in the cell's tooltip and PlayerCard), rounded
tiles over a 4px gap instead of the hairline grid, and the board given the
**full** content area with the availability panel floating over the bottom of
it as a sheet that collapses to a corner pill. Verified in the running app on both the mock
and live pages; `npm run build` clean. The doc's "Built" section records the two
places the result departed from the plan and the one thing the current player
pool could not exercise (no `positionalRank === 999` players).

**`web/src/styles.css` now opens with a house-style header** — the position-color
system and its three usages, "crimson means you and yields the fill", radius by
role, when a shadow is allowed, the 100vh/`min-height: 0` layout rule and the
stacking order over `.board-stage`. Read it before adding a component or
inventing a color.

**For tonight: set `APP_OWNER_SLEEPER_USER_ID=1122386008709910528` before
`bootRun`**, or the live board's slot auto-detection stays off and every seat
shows "assumed — click your seat" instead of highlighting yours automatically.
Confirmed this is the only thing gating it — the feature itself works
correctly once the env var is set (verified live, see below).

**~~Read before touching profile output:~~ FIXED 2026-09-02** — a league ingest
run after a board rebuild used to silently zero every fitted manager profile.
See "Known live bug" below, kept as a record of what it looked like.

**Draft-night bug-fix batch, 2026-09-02.** Eight fixes ahead of
West Coast FF 2026 going live — the first truly `drafting`-status draft this
codebase has ever seen. See "2026-09-02: pre-draft-night bug batch" below.

**Several Claude sessions often run against this one working tree, DB and
server at once.** Two of them landed work on 2026-09-01 within minutes of each
other. Check `git status` before you start, and if you are taking a before/after
measurement, boot your own build on a second port and run both sides back to
back — the shared DB moves under you otherwise.

---

## 2026-09-02: pre-draft-night bug batch (committed, suite ended at 174/174 green)

Eight bugs found by a review pass, each of which would have broken or degraded
tonight's live draft. Nothing new was built. Backend suite went 137 -> 157
tests, 0 skipped (the ITs ran against the real Postgres on 5433 and
`DifferentialReplayIT` against the real Sleeper API), `npx tsc -b` clean.

1. **`LiveDraftPoller` busy-looped on any error.** `Thread.sleep` was the last
   statement *inside* the try, so an exception out of `pollOnce` skipped it and
   the loop re-entered instantly — an unthrottled hammer on api.sleeper.app,
   which trips Sleeper's rate limit, which throws, which sustains the loop. The
   sleep now lives outside the try, with a capped 6x backoff on consecutive
   failures.
2. **The poller dropped the final picks of a draft.** It returned on `complete`
   *before* fetching picks, so anything drafted between the last `drafting`
   tick and the draft closing was permanently missing from `draft_pick`. It now
   ingests once on the way out (`upsertPicks` is idempotent).
3. **The seat map was frozen at `/track` time.** Sleeper returns
   `"draft_order": null` until the commissioner sets the order — verified live
   against West Coast FF 2026 — so `LeagueIngestService` persisted an **empty**
   map for it and `/api/drafts/.../seats` came back `"seats": []`. Every
   autopick (Sleeper leaves `picked_by` blank) would have landed with
   `manager_id null`, been filtered out of `allCompletedPicks`, and left all 14
   seats simulating as league-average bots all night. The poller now re-derives
   slot->manager from the draft object it already fetches, **every tick,
   `pre_draft` included**, and persists it via a new
   `DraftRepository.updateSlotToManager`. The inversion is extracted into
   `ingest/DraftOrderMapper` and shared with `LeagueIngestService` (mirroring
   how `PickMapper` was extracted).
   **Corrected 2026-09-02 by a review pass:** this used to say
   "`DifferentialReplayIT` is the proof that extraction is behaviour-preserving."
   It is not. `DifferentialReplayIT.java:103-105` hand-builds its `slotLookup`
   from `draftRow.slotToManager()` — which `DraftOrderMapper` itself has just
   written via `ingestChain`. Both sides of the "differential" therefore derive
   from the same new code, so the test proves `Integer.parseInt` round-trips,
   not equivalence with the deleted inline loop. What actually covers the
   extraction is `DraftOrderMapperTest` plus `LiveDraftPollerTest`'s seat-map
   cases; `DifferentialReplayIT` remains a real test of the *pick-mapping*
   pipeline against live Sleeper data, which is what it was originally for.
4. **`/track` could 500, and lied about status.** `Map.of` throws NPE on a null
   value and `ErrorHandler` doesn't catch NPE. Rebuilt on `LinkedHashMap`. It
   also reported the *stored* status, so it would say "pre_draft" for a draft
   live for an hour — `track()` now runs one tick synchronously first and
   returns the freshly-observed `status`, plus `seatsMapped`/`teams` as a
   draft-night diagnostic. **Check `seatsMapped` before 8:15 PM: anything less
   than 14 means seats are unattributed bots.**
   **Caveat, added 2026-09-02:** West Coast FF 2026's `draft_order` was still
   `null` as of 01:50 CDT, so `seatsMapped: 0` is *expected* until the
   commissioner sets the draft order — it is not yet a failure. It becomes one
   if it is still 0 close to 8:15 PM. The poller now logs an ERROR the first
   time it sees zero mapped seats (it used to return early past the logging
   block, so the total-failure case was the one case that said nothing).
   The response also carries `"observed"`: false means the status came from the
   DB because the synchronous Sleeper tick threw, not from Sleeper.
5. **The picker screen white-screened on a null status.** `DraftSummary.status`
   was typed non-null while the column is nullable.
6. / 7. **Availability/picker filtering and a duplicate-player hole.** The
   revealed-board filter used `revealedThrough`, which equals `pausedAt` while
   paused, so the panel dropped the board's predicted player at your own
   undecided pick. `PlayerPicker` was still filtered on your own roster only, so
   it listed players the board showed as gone; taking one wrote a duplicate into
   `startState` and **`DraftSimulator` accepted it silently** — `available.remove(e)`'s
   return value was ignored, so the removal no-opped while the roster add ran
   and the player was double-counted in `rosterNeed`. Both halves fixed.
8. **`adp_at_time` null-wipe — closed, see below.**

### Second pass, same day: review fixes + two new endpoints

Six more findings from a code review of the batch above, plus the backend half of
Phase 4's live UI. All still uncommitted.

- `refreshSeatMap` was silent in exactly the case it exists to detect (0 seats
  mapped returned early past the logging block). Now an ERROR, rate-limited
  through the same `lastSeatMap` mechanism so it fires once, not 360 times an hour.
- `/track` reports `observed` — false when the synchronous tick threw and the
  status is the stale DB value.
- `/track` no longer runs a second full tick when the draft is already tracked.
  It used to `sleeper.draft` + `sleeper.draftPicks` + a 210-row upsert on the
  Tomcat request thread on every call, racing the poll loop — and `/track` is the
  only way to read `seatsMapped`, so refreshing it by hand doubled Sleeper load
  mid-draft. `trackCalledTwiceStartsExactlyOnePollerAndFetchesSleeperOnlyOnce`
  now asserts the fetch count, which is what made this invisible.
- `/track` on a `complete` draft used to answer `"tracking": true,
  "alreadyTracking": true` for a draft nothing was polling. `TrackResult` carries
  `pollerRunning` now.
- `LeagueIngestService.backfillAdpAtTime` moved out of the ingest transaction. It
  is a global `UPDATE draft_pick` and was taking row write-locks on tonight's
  picks and holding them across Sleeper HTTP calls until commit, while the poller
  upserts the same rows every 10s. **Note:** the reviewer's suggested
  `REQUIRES_NEW` would have been worse — it suspends the outer transaction but
  does not release the locks it already holds, so the inner one would block on
  its own caller. Done with an explicit `TransactionTemplate` instead.
- `DraftSimulator` logs a WARN (once per player per process, not per iteration)
  when a `startState` duplicate is dropped.
- **`GET /api/drafts/{id}/live-stream`** — SSE, GET so the browser's native
  `EventSource` drives it and reconnects for free. `state` on connect and on
  every tick where status/picksMade/seatsMapped changed, `heartbeat` every 15s
  regardless, `error`. Driven off the existing poll loop via a listener registry
  on `LiveDraftPoller`, **not** a second polling loop. Auto-`track()`s on open.
- **`POST /api/drafts/{id}/picks`** `{"pickNo": 38, "sleeperPlayerId": "4046"}` —
  the manual escape hatch when the poller lags a pick already visible in Sleeper.
  400 on an unknown player id rather than a silent `player_id = null`. Self-heals:
  the poller overwrites the row with truth on its next tick.
- **Not verified live.** Everything here is unit-tested only; nothing in this
  pass has been driven against a running server or a real `drafting` draft.

### Third pass, same day: the frontend half of Phase 4

- **`/drafts/:draftId/live`** is a real route now. `web/src/App.tsx:7-8` reserved
  it in a *comment* only — the roadmap called it "reserved," which was wrong.
  It goes through a `KeyedLiveDraftView` remount wrapper for the same reason
  `KeyedDraftView` exists: an in-flight resim for the old draft must not paint
  onto a new one.
- **`web/src/useLiveDraft.ts`** — native `EventSource` against `/live-stream`.
  Closes itself on `status === 'complete'`: `EventSource` auto-reconnects after a
  server-side close, and the reconnected request would see `complete` and close
  again, forever, every ~3s. Last-contact time lives in a ref, not state, so a
  15s heartbeat doesn't re-render the whole view.
- **`web/src/components/LiveStatusBar.tsx`** — status pill, on-the-clock seat
  (the largest element, `hueFor(managerId)` so it is the same identity colour the
  board uses), `picksMade/totalPicks` over the existing `.progress` track, and a
  freshness pill: `live · 4s` teal under 25s, `stale · 1m 40s` crimson past it.
  **That pill is the point of the component** — it is what tells you the backend
  died rather than the draft going quiet.
- **`web/src/pages/LiveDraftView.tsx`** — reuses `DraftBoard` unmodified, feeding
  `revealedThrough={live.picksMade}`: reality rather than an animation timer. The
  roadmap's §3.5 asked for a new `landed: boolean` field on the board-cell type;
  that is stale, `revealedThrough` already does the job and no `DraftBoard` edit
  was needed. Resim on a new live pick reuses `startState`-free DB replay
  (`SimulationService.resolveStartState` already falls back to the poller's own
  rows), 1.5s trailing debounce, coalesced not cancelled.
- **Picker screen** grew a `track` chip and a `live →` link as *siblings* of the
  row `<Link>` — a `<button>` cannot nest inside an `<a>`, and
  `.draft-row .chip { pointer-events: none }` would have killed a chip placed
  inside it. The chip shows `seatsMapped/teams` inline, crimson at 0, and marks
  the reading `· stale` when `observed === false`.
- Added `.chip.status-pre_draft`. There was no rule for it, so the picker's most
  common chip had been falling through to the base `.chip` by accident.

---

## ~~Stopped here~~ — resolved 2026-09-02 afternoon, see "Live-draft dry run" below

**This section originally described a session that ended mid-flight,
deliberately.** Two agents were building the backend and frontend halves of
Phase 4 in parallel and were stopped partway, with the test/verification pass
never run. That gap is now closed: a full live dry run (real disposable Sleeper
draft, real browser, real backend restarts) ran to completion the same day and
found one real bug, now fixed. Left below as a record of what was still
unverified going into that pass:

- `./gradlew test` — **174 tests, 0 failures, 0 skipped** (the ITs really ran
  against Postgres on 5433 and the real Sleeper API, they did not skip).
- `npx tsc -b` clean, `vite build` clean.
- **Nothing in Phase 4 has been driven against a running server.** The backend on
  8080 was deliberately left running pre-batch bytecode so other concurrent
  sessions were not disrupted, which means `/live-stream`, `/picks`, the live
  route and the whole SSE path are **unit-tested only**. Nobody has watched a
  `state` event arrive in a browser.
- The planned **test/verification agent pass never ran.** Same gap as the
  original poller work — see "This session: live draft poller built" below,
  which records the same omission for the same reason.

### If you are picking this up before the draft

West Coast FF 2026 (`1389361939561332737`, 14 teams) starts **2026-09-03
01:15 UTC = 2026-09-02 20:15 CDT**. In order:

1. **Restart the backend** — `bootRun` does not hot-reload, and everything above
   is inert until you do. The poller keeps no persisted tracking state, so a
   restart also silently un-tracks every draft.
2. `curl -X POST localhost:8080/api/drafts/1389361939561332737/track` and read
   **`seatsMapped`**. That one number is the draft-night health check.
3. **`draft_order` was still `null` as of 2026-09-02 01:50 CDT**, verified
   directly against Sleeper. It stays null until the commissioner sets or
   randomizes the order, and *nothing* — not this app, not Sleeper's own UI —
   can know your slot before then. `seatsMapped: 0` is EXPECTED until that
   happens, not a bug. Re-check every ~30 min from 6 PM; chase the commissioner
   if it is still null at 7:45 PM.
   - A fallback via `slot_to_roster_id` was considered and **rejected on
     evidence**: all four completed drafts in the DB carry a populated
     `draft_order` *and* a real `slot_to_roster_id`, while West Coast has null
     and an identity placeholder. The two fields fill in together, so the
     fallback would buy nothing.
4. **Do not run `POST /api/ingest/all` or `/api/ingest/league` while the poller
   is live.** Both call `replacePicks`, and the board rebuild moves the pool
   under a running draft.
5. ~~Dry run before 8:15 if there is time~~ — **done, 2026-09-02 morning/midday.
   See "Live-draft dry run" below for the full writeup.** The short version:
   it worked, one real bug was found and fixed (SSE reconnect after a killed
   backend process), and the throwaway league's DB rows are already cleaned up
   (`delete from league where sleeper_id = ...` cascades to `draft` and
   `draft_pick` — deleting the league from Sleeper's own UI does **not** touch
   this app's Postgres copy, so that DB delete is the part that actually
   matters for profile contamination, not the Sleeper-side deletion).

### Live-draft dry run, 2026-09-02 (morning/midday, ~10:15 AM–11:00 AM CDT)

Ran the manual pre-draft-night checklist for real, ~10 hours ahead of West
Coast FF going live. A real throwaway 4-team Sleeper league (`test`, league
`1400900466891567104`, draft `1400900467730489344`) was created by Allan,
autopicked through to `complete`, watched live in a real browser the whole
way, then deleted from this app's Postgres afterward.

**Confirmed working, live, not just unit-tested:**
- Slot auto-detection (`mySlot`) — was `null` locally the whole time before
  today because `APP_OWNER_SLEEPER_USER_ID` was never set (the documented
  local-dev default, not a bug). Set it, restarted the backend, and the board
  correctly highlighted the right seat with a "you" badge. **Set it for
  tonight — see the top of this doc.**
- SSE `state`/`heartbeat` delivery, the freshness pill flipping `live` ↔
  `stale` (forced by killing the backend and watching it happen), and
  recovering once the backend came back and `/track` was called again.
- Board rendering against real landed picks (not just simulated ones) —
  correct once a resim finishes; a mid-resim screenshot briefly showing dashes
  during a resim in flight was the only thing that looked wrong, and it
  self-resolved, not a bug.
- The `/picks` manual escape hatch: 400 on an unknown `sleeperPlayerId`, an
  immediate write for a pick ahead of where the real draft had gotten to, and
  a clean overwrite (no duplicate row) once the real Sleeper pick landed on
  the next poll tick.
- The `complete`-status SSE teardown: exactly one `net::ERR_ABORTED` in the
  network log when the client closed itself, no reconnect loop.
- Poller self-stops on `complete` (`tracking: false` on the next `/track`).
- Pick batching over a 10s poll tick looks choppy with 4 autopick bots racing
  each other, which is specific to an all-bot dry run — a real human's pick
  timer is long enough that 10s granularity will read as close to real-time.
- The DB-delete cleanup: `draftsObserved` for popsharky's manager profile went
  3 → 4 once the throwaway draft completed (confirming the contamination risk
  HANDOFF already warned about was real, not theoretical), then back to 3 —
  with `positionalTilt` byte-identical to before — immediately after `delete
  from league where sleeper_id = '1400900466891567104'` cascaded through
  `draft` and `draft_pick`.

**One real bug found and fixed — `web/src/useLiveDraft.ts`.** Killing the
backend process outright (`Stop-Process -Force`, not a graceful shutdown)
while a browser tab had an open `/live-stream` connection left the browser's
`EventSource` stuck in `readyState` OPEN/CONNECTING forever, at least through
Vite's dev proxy — no `error` event ever fired, so neither the native
auto-reconnect nor the existing `RETRY_MS`-on-`CLOSED` fallback ever
triggered. The pill correctly went `stale` and kept climbing, but nothing ever
recovered it — even a full ~2 minutes after the backend was back up and
`/track` had succeeded, confirmed via the network log showing exactly one
`live-stream` request the entire time. Fixed with a `WATCHDOG_AFTER_SECONDS =
60` fallback: a 5s-interval check that force-reconnects (closing the stuck
source first) if the stream has been silent that long, regardless of what
`readyState` claims. Re-verified live the same way — killed the backend again,
confirmed recovery within the 60–65s window with no page reload. A
code-review pass on the fix found one real follow-up bug before it shipped:
`connect()` didn't clear a pending `retryTimer`, so a stale CLOSED-path retry
could fire after a successful watchdog-triggered reconnect and tear it back
down for no reason — fixed by clearing it at the top of `connect()`. `npx tsc
-b` and `vite build` both clean after both changes; no backend code touched,
so the existing 174/174 backend suite is unaffected (confirmed still
up-to-date, not re-run, since nothing on that side changed).

**Not tested by this dry run:** the initial-connect-hang case (a request that
never completes at all, as opposed to a connection that was open and then
died) — the watchdog only starts counting from `lastContactRef`, which stays
`null` until first contact, so a hung *first* connection attempt isn't
covered by this fix. Considered low-priority: everything observed today was
the "already connected, then the process died" shape, which is what tonight's
restart-recovery procedure actually depends on.

### Then: Phase 3, the mock draft room

Planned in detail this session but **not started**. Two corrections to
`claude/next-features-roadmap.md`'s §4 Phase 3 that matter before anyone builds it:

- **Its central instruction is wrong.** It says to extract
  `DraftSimulator.choose()` into a reusable decide-and-apply unit. `choose()`
  deliberately reads and writes six instance-level scratch buffers allocated once
  in the constructor — that reuse is part of the ~20-30x speedup in `be423eb` —
  and it returns an *index into `available`*, not a `BoardEntry`, so it cannot be
  the shared unit's return type. It is also not the "apply" half at all; that
  lives in `run()`. The reusable unit is **the mutable per-draft state**: a new
  `DraftState` class plus a public `DraftSimulator.advance(state)`, with
  `choose()` becoming a private `chooseIndex(state)` and every buffer staying put.
  Acceptance is seeded-RNG output **byte-identical** before and after.
- **"Not started" overstates it.** Reactive resimulation already shipped a
  client-driven version of the user-visible flow — `choosePick()` in `DraftView`,
  `PickPrompt`, `PlayerPicker`, `useRevealedBoard`. Phase 3 is really: give that
  persistence, a real per-pick bot decision path, and an entry point that does
  not need an ingested Sleeper draft. Do not rebuild those components.

`V2__ffc_adp.sql` is the highest migration on disk, so the mock tables are a
genuine **V3**. Build the profile-contamination guard as **two** tests, not one:
the real-Postgres IT plus a no-database source-level check, because the IT
silently skips on any machine without a database and that is exactly the machine
where someone will add the join.

---

## ~~Known live bug~~ — fitted profiles are silently switched off (FIXED 2026-09-02)

Both halves are now closed. `DraftRepository.replacePicks` no longer deletes and
re-inserts: it prunes only the picks missing from the incoming list and hands the
rest to `upsertPicks`, whose `coalesce(draft_pick.adp_at_time, excluded.adp_at_time)`
already got this right. And `LeagueIngestService.ingestChain` now calls
`BoardService.backfillAdpAtTime` (made public) at the end, so a fresh ingest's own
picks are scoreable without remembering to `POST /api/ingest/board`. Coalescing a
stale value is safe because the backfill overwrites unconditionally rather than
only filling nulls. Pinned by `DraftRepositoryUpsertPicksIT.replacePicksPreservesABackfilledAdpAtTime`.

The original description follows, because the *symptom* is worth recognising:

### What it used to look like

`DraftRepository.replacePicks` (any league ingest) reinserts picks with
`adp_at_time = null`. Only `BoardService.backfillAdpAtTime`, at the end of a
board rebuild, puts it back. Ingest after a rebuild therefore leaves zero
scoreable picks, and every manager comes back `NEUTRAL` with `picksScored: 0`
while `/api/managers` still returns full-looking profiles. Found in exactly
this state on 2026-09-01, and it is invisible unless you look for it.

Check it:

    curl localhost:8080/api/board | head -c 120     # picksWithContemporaneousBoard
    # or: select count(adp_at_time) from draft_pick;

Zero used to mean re-run `POST /api/ingest/board`. Both durable fixes are now in
(coalesce on replace, and backfill at the end of a league ingest), so a zero here
now means something genuinely new — investigate rather than papering over it with
a rebuild.

---

## Where things actually stand

Repo `ajuarez99/draft-sim`. **The 2026-09-02 draft-night batch and Phase 4 live
frontend are committed on branch `draft-night-fixes-and-live-frontend`, not on
`main`** — deliberately, because none of it has been verified against a running
server (see "Stopped here" above). Merge it once it has been. Multiple
Claude Code sessions have been running concurrently against this same working
directory (one on this live-poller work, others on separate frontend work per
`git status`) — if you're picking this up, diff carefully before assuming the
working tree matches what this doc describes.

    f8df93d  Designs in and future work that needs to be done
    795975b  frontend: pick-by-pick board reveal, manager tendencies UI
    c4bf479  Add in simulation tests and booting up app locally first time
    4b5da75  claude/environment: record the UI screenshot and slf4j-stub recipes
    3d65302  fix: coherent predicted board, stale frontend types, memo deps
    39f4a72  frontend: seat cards branch on provenance, not pick count
    e58094a  handoff: point at claude/ instead of duplicating environment notes
    3297ee2  add claude/ notes: orientation, sandbox recipes, bug post-mortems
    76d661d  manager tendencies: stated beliefs as shrinkage prior, per-seat unpredictability
    e7ea1a1  add HANDOFF.md
    0b54d2d  deploy prep: env-var config, shared-token auth, Dockerfile, runbook
    ef17f3e  fix: backfillAdpAtTime UPDATE..FROM join, createArrayOf binding
    77f34bb  v0: ingest, board derivation, engine, Monte Carlo, SSE, React UI

### This session: live draft poller built (D, Phase 0 of `claude/next-features-roadmap.md`)

`claude/next-features-roadmap.md` (written 2026-08-29, reconciling four parallel
feature plans) prioritized D — live Sleeper draft polling — first, ahead of the
other three features, specifically because of tomorrow's deadline. Built this
session via a plan → build → code-review pipeline (three separate agent passes);
full design and reasoning in `claude/live-poller-plan.md`. Summary:

- `LiveDraftPoller` (new) — one virtual thread per tracked draft, polls Sleeper's
  `/draft/{id}` + `/draft/{id}/picks` every 10s while `status` is `drafting`,
  writes into the existing `draft`/`draft_pick` tables via a new
  `DraftRepository.upsertPicks()` (idempotent `ON CONFLICT` upsert, replacing the
  need for the destructive `replacePicks()` on the polling path).
- `POST /api/drafts/{sleeperDraftId}/track` (new, on `LeagueController`) starts
  tracking; safe to call any time before the draft goes live (no-ops on
  `pre_draft`), idempotent if called twice.
- `PickMapper` (new) — the raw-Sleeper-pick-to-`PickRow` mapping logic extracted
  out of `LeagueIngestService.ingestDraft` so both the batch ingest path and the
  poller share one implementation instead of two.
- Tests: 14 new (`PickMapperTest`, `LiveDraftPollerTest` with mocked
  `SleeperClient`/repositories, `DraftRepositoryUpsertPicksIT` and
  `DifferentialReplayIT` against a real Postgres + real Sleeper API, gated to
  skip cleanly with no Postgres reachable). Full suite: **74/74 passing**,
  verified independently by both the build pass and a separate code-review pass
  (which also killed Postgres mid-run to confirm the integration tests actually
  skip rather than silently pass).
- **What was NOT independently re-verified**: a fourth "test and verify" agent
  pass (booting the real server, hitting `/track` live, checking logs, clean
  shutdown) was planned but not run this session — Allan reviewed the plan +
  build + code-review results and judged them sufficient, and moved on to
  starting the next roadmap phase in a separate session. The one thing genuinely
  unverified by any of this — per `claude/live-poller-plan.md`'s own "Open
  risks" — is real `drafting`-status behavior; nothing in this codebase has ever
  observed a truly live Sleeper draft. Budget the disposable-mock-draft dry run
  in the manual checklist before trusting this against fantasy(heart) tomorrow.
- **Still uncommitted.** Ask before committing — this doc may be read while that
  decision is still pending.

**The application has been started, for the first time, this session — end to end,
against real Sleeper data, through the real UI.** Everything below labelled
"verified" was verified by actually running it, not by inspection.

### Verified by actually executing it, this session

| What | How |
|---|---|
| Spring context, bean wiring, Flyway migration, config binding, Jackson, pgjdbc | `./gradlew bootRun` against a real local PostgreSQL. Boots clean, `GET /api/health` returns `weightsLoaded: true` |
| Full backend test suite, 60 assertions | `./gradlew test`, real JUnit under real JDK 21 (Gradle toolchain auto-provisioned it — see "Build tooling" below) |
| FFC ADP source, live | Real ingest against fantasy(heart)'s board: 271/271 players matched, board rebuilt, re-simulated. See "Real ADP import" below |
| Real Sleeper ingest, all 4 leagues in "League facts" below | `POST /api/ingest/all/{leagueId}` — found and fixed a real bug, see "Bugs fixed this session" |
| The board, by eye | `GET /api/board?limit=40` after ingest — top of the board is Bijan/Gibbs/Allen/Chase-tier, reads like a real 2026 first round |
| `picksWithContemporaneousBoard` | 180, matching the ~180 HANDOFF predicted |
| A real 2000-iteration simulation, T=1.0, fantasy(heart) slot 11 | `POST /api/sims` — see "First real simulation" below for both the pass and the open question it surfaced |
| Availability monotonicity across a manager's own picks | Checked over the real 2000-iter run (0 violations / 1292 pairs) **and** now pinned by a new `MonteCarloRunnerTest` — this was flagged in HANDOFF as untested; it no longer is |
| Frontend build | `npm install`, `tsc -b`, `vite build` clean under `strict` |
| Frontend against the real backend, in a real browser | Not the mock-server workaround — `vite dev` proxied to the live `bootRun` instance, real ingested data. Seat cards, predicted board, availability panel, SSE progress streaming all confirmed correct. Zero console errors |
| SSE parser, 19 assertions | `api.ts` bundled with esbuild, run against a mock Node SSE server at chunk sizes 1, 7, 64, 100000 |
| Schema + every repository query | Applied to a real Postgres; each query re-run as `PREPARE`/`EXECUTE` so bind params behave as JDBC drives them |
| Manager tendencies, 53 assertions total | Stated-as-prior blending, clamping, per-seat unpredictability |

### Bugs fixed this session

1. **`DraftRepository.upsert` timestamp binding.** Bound a `java.sql.Timestamp`
   against `Types.TIMESTAMP_WITH_TIMEZONE` for the `timestamptz` `start_time`
   column. pgjdbc rejects this outright: *"Cannot cast an instance of
   java.sql.Timestamp to type Types.TIMESTAMP_WITH_TIMEZONE."* First real ingest
   call, 500 every time. Fixed by binding `OffsetDateTime.ofInstant(startTime,
   ZoneOffset.UTC)` instead — same class of bug as the `text[]` binding fixed in
   `ef17f3e`, caught the same way: by actually calling it.
2. **`FfcClient` — FFC serves valid JSON as `Content-Type: text/html`.**
   Confirmed with plain `curl -D -`, so it's genuinely the server, not Spring.
   `RestClient.body(Map.class)` refuses to parse JSON out of a body declared
   `text/html`. Fixed by fetching as `String` and parsing with Jackson
   directly. See `claude/lessons.md` #11.
3. **`LeagueController.board()` / `SimulationController` / `ErrorHandler` —
   `String.valueOf(null)` is `"null"`, not null.** `Map.of()` rejects a null
   value outright, and these all used `String.valueOf(...)` to route around
   that for a genuinely-nullable field (a player's team; an exception's
   message). It doesn't throw, but the literal four-character string `"null"`
   is valid JSON and indistinguishable from real data to a consumer that isn't
   specifically checking. Found via a real retired player (Todd Gurley, still
   sitting in Sleeper's static dump) surfacing a `"team":"null"` in the live
   board response. Fixed: board uses a mutable map so the field can be a real
   `null`; the error paths fall back to the exception's class name instead of
   a null message, which is more useful than either. See `claude/lessons.md`
   #12.
4. **`DraftSimulatorTest.higherTemperatureProducesMoreVariedBoards` was flaky by
   construction**, not by chance. It counted distinct boards out of 25 trials,
   which saturates at 25 the moment every trial differs from every other — and at
   this pool size that happens well before T=0.2. Both T=3.0 and T=0.2 hit the
   ceiling (25/25), so the assertion compared 25 to 25 and failed. Rewritten to
   measure average Hamming distance from the T=0 modal board instead, which keeps
   discriminating past the point a distinct-count ceiling stops being able to.
   Same lesson as `claude/lessons.md` #7: a statistic can be well-formed and still
   be the wrong thing to assert on.

### Build tooling note

No JDK 21 was preinstalled on this machine (only JDK 24) and the Gradle wrapper
was never committed. Fixed both: added the `foojay-resolver-convention` plugin to
`settings.gradle.kts` (lets Gradle auto-provision JDK 21 via its toolchain, no
manual JDK install needed) and generated + this-session-only-staged the wrapper
files (`gradlew`, `gradlew.bat`, `gradle/wrapper/*`) — **not yet committed**, they
should be, since HANDOFF's own "get it running" instructions assume they exist.

Local Postgres: this machine has a Postgres 14 service already running on 5432
for other things. Rather than touch it or need its credentials, this session
initialized a **throwaway** Postgres 14 cluster in a temp dir, listening on 5433
with trust auth for user/db `draftsim` — which happens to match
`application.yml`'s local-dev defaults exactly. That data directory will not
survive a reboot; `docker compose up -d` (once Docker is available on this
machine — it currently is not) or a real local install is still the durable
answer. See `claude/environment.md` for the exact commands used.

### First real simulation — the pass, and the open question it surfaced

Ran 2000 iterations, T=1.0, fantasy(heart), slot 11 (Allan). Two of HANDOFF's
three predicted sanity checks held: availability decreases monotonically (0
violations), and the 1.11 menu is recognizable (Gibbs/Bijan/Chase/CMC-tier).

**The third did not.** HANDOFF predicted round-1 modal probabilities in the
20–60% band. The actual run: 3.5%–8.8%, every round-1 pick, no exceptions — pick
1.01 goes to the modal player (Jahmyr Gibbs) only 8.8% of the time. This is not
noise; it is what the math in `PickScorer` produces at the current
`weights.yml` values: `adpScale: 12.0` means the ADP gap between the #1 and #4
overall players (a 3-pick spread) is worth `0.25` in score, and at `temperature:
1.0` a softmax over a candidate pool that flat is close to uniform among the top
handful. **The 20–60% figure was a guess, never run, and it was wrong** — per
this project's own convention, that gets corrected here rather than left to look
authoritative. Whether the *model* is wrong (T=1.0 is too flat for round 1 of a
real draft, where consensus is usually much sharper) or the *guess* was just off
is a real open question, not yet resolved, and it matters before Allan trusts the
round-1 output on draft day. Options, undecided: lower default temperature,
increase `adpScale`'s bite at the very top of the board specifically, or accept
that this league's real behavior is this flat and the guess was simply wrong.
**Worth 20 minutes before 2026-08-31.**

**Follow-up after building the FFC ADP source (below) and re-running the same
sim on the improved board: the numbers didn't move** (still 3.5%–9.4%,
monotonicity still 0/1368 violations). That isolates the flatness to
`weights.yml`'s scoring math, not board quality — useful, and still open.

### Never executed

CORS from a real browser origin other than the dev proxy, the Docker build, and
the `ApiTokenFilter` with a token actually set (ran this session with auth off,
the local-dev default).

---

## Do this next

**Schema is now live: `V1__init.sql` is applied and Flyway has recorded its
checksum (verified this session, real Postgres).** Any further schema change —
including the `adp_snapshot` columns in `claude/adp-sources.md` and the
`league`/`manager_profile` changes in `claude/borrowed-drafts.md` — is a **V2**
migration from here on. Do not edit V1 again.

### 1. Manager tendencies — DONE, both display and editing, verified live

Seat cards correctly **display** provenance (`3d65302`, `39f4a72`, verified live
in a browser). **Setting** `reachBias` / `unpredictability` / `note` now has a UI
too — added in a later pass this same session via an architect → coder →
reviewer → verification pipeline, `claude/live-reveal-and-tendencies-ui.md` has
the full design. Each seat card is now editable in place. That pass also found
and fixed a real, previously-invisible bug: `WebConfig`'s CORS config never
allowed `PUT`/`DELETE`, so save/clear silently 403'd from any browser the entire
time this feature existed — worked fine over curl (no preflight), never worked
from the UI it was built for. See `claude/lessons.md` #14.

`manager_profile` was dead; it now carries two separately-owned columns.
`feature_json` is fitted and written only by ingest. `manual_json` is what you say
about a seat and is written only through the API. Neither upsert touches the other.

A stated reach bias is the **shrinkage target**, not an override: no history means
your number is used exactly, two drafts means one third data and two thirds you.
That is what makes fantasy(heart) — zero history, fourteen otherwise-identical
league-average bots — actually worth simulating.

You can set `reachBias`, `unpredictability` (a multiplier on run temperature for
that seat alone) and a free-text `note`. Positional tilt stays fitted-only.

**~~There is no UI for this.~~ There is now — `/managers` (2026-09-02,
`5e17b5f`).** A standalone page, no active draft required, showing each
manager's stated values next to `empiricalReachBias` (the newly-exposed
unshrunk average of their own scoreable picks, so a stated call can be checked
against what their history actually says) and `effectiveReachBias` (what the
engine will use once shrunk toward that history). The seat-card editing from
inside a draft, described below, still works the same way. Still driveable
directly if needed:

    GET    /api/managers
    PUT    /api/managers/{managerId}/tendencies
           {"reachBias": 8, "unpredictability": 1.6, "note": "drafts his own Bengals"}
    DELETE /api/managers/{managerId}/tendencies

`GET /api/managers` shows `stated` (what you typed) next to `effectiveReachBias`
(what the engine will use), so the blending is visible rather than mysterious.

Provenance — `NEUTRAL` / `STATED` / `FITTED` / `BLENDED` — rides out to
`/api/drafts/{id}/seats` and the confidence panel, so a seat running on your
opinion is never displayed as though it were evidence. **Verified this session,
live in a browser**, against real fantasy(heart) seats: `njerickson` and
`popsharky` (Allan) show `FROM HISTORY` with real fitted reach/position text;
the other 12 correctly show the neutral "drafts like the room" copy.

### 2. Get it running — DONE this session, here's what it actually took

The steps below are what HANDOFF said to do; here is what was different in
practice, since the next session (or Allan, on a different machine) will hit
the same gaps:

    git pull
    cd backend
    ./gradlew test          # wrapper is now committed — see "Build tooling" above
    ./gradlew bootRun       # needs a Postgres reachable per application.yml's
                             # defaults (localhost:5433, db/user/pass "draftsim");
                             # docker compose up -d if Docker is available, otherwise
                             # see "Build tooling" above for the throwaway-cluster recipe
    curl localhost:8080/api/health          # weightsLoaded: true — confirmed

No JDK 21 needs to be manually installed — the toolchain auto-provisions it now.
Open `backend/` as the IDE project root, not the repo root, still applies.

### 3. Read the board before trusting anything — DONE, it looks real

    curl -X POST localhost:8080/api/ingest/all/1391509063170293760
    curl localhost:8080/api/board?limit=40

**Done this session.** Top of the board: Bijan Robinson, Jahmyr Gibbs, Josh
Allen, Jonathan Taylor, Ja'Marr Chase, James Cook, Puka Nacua, CMC, Jaxon
Smith-Njigba, Drake Maye... — reads like a real 2026 14-team PPR first round.
`picksWithContemporaneousBoard` came back 180, matching the ~180 predicted.
**This does not mean the board is good enough** — it is still `search_rank`
blended with observed order at a coin-flip weight, per the honest-headline
section below and `claude/adp-sources.md`. It means the pipeline that produces
it is not broken.

### 4. Then, in order

- **Real ADP import — DONE (§3 + §5 + §9), this session.** `claude/adp-sources.md`
  has the full writeup, including a real finding: FFC's `teams` parameter is
  scoring-aware but not yet team-count-aware this early in the preseason (verified
  live — see that doc), so the full 8-14-team matrix from §4 was deliberately not
  built; one cell (14-team PPR) was, and it self-corrects once FFC's data actually
  differentiates. 271/271 players matched, zero misses. QB1 moved from pick 3
  (search_rank alone) to pick 28 blended with FFC — the kind of move that confirms
  the new source is actually doing something. FantasyPros CSV, ESPN, and Yahoo
  are still not built — lower priority now that FFC is real market data rather
  than a popularity proxy.
- **First real simulation — DONE, see above.** Two of three sanity checks passed;
  the round-1 modal-probability one didn't and is now an open question, not a
  guess — see "First real simulation" above. Worth resolving before the ADP
  import, since a real ADP source will change these numbers again and you want
  to know whether today's flatness is temperature or the board.
- **Borrowed drafts — planned in detail, nothing built.**
  `claude/borrowed-drafts.md`. Its **normalization pass is now DONE**
  (2026-09-01, Phase 1 of the roadmap): positional priors and positional tilt
  are keyed on fraction-of-draft rather than round index, and K/DEF gating is on
  rounds-remaining rather than a fixed round number. That was the piece the doc
  flagged as a fix to existing behaviour worth doing on its own; the borrowed
  *data* half is still unbuilt and still conditional on the volume check.
  One item from that doc's normalization list was deliberately left: `runWindow`
  is a fixed 6 picks (43% of a round at 14 teams, 75% at 8), deferred to the
  ad-hoc-sizing work because it changes current behaviour rather than preserving
  it.
- **Live draft polling — built and committed.** See "This session" above and
  "Draft-day gap" below. **Still never dry-run against a real
  `drafting`-status draft**, and fantasy(heart)'s draft went by without one.
- **Variable league size — half-built.** The shared pieces landed with the
  normalization pass: `DraftContextFactory`, `SeatSpec` (3-state
  `USER`/`MANAGER`/`BOT`), `LeagueShape` (sizes {8,10,12,14}, fixed roster
  template). `SimulationService` already routes through them. What is left is
  the visible half — the ad-hoc `SimulationRequest` branch and the frontend
  dropdown — deliberately last, as Phase 5.
- **~~The interactive mock draft room is the next real feature~~ — built,
  verified live, and since extended.** Phase 3 of
  `claude/next-features-roadmap.md` shipped 2026-09-02 (`b6e6dd4`): V3
  migration for `mock_draft_session`/`mock_draft_pick`,
  `DraftSimulator.choose()` extracted into `engine/PickDecider.java` and
  shared with the batch `run()` loop, a row-locked service + controller, and a
  frontend at `/mock/new` reusing the `DraftBoard` grid. Two follow-ons landed
  the same day: forking a live draft into a mock (`646c067`) and a standalone
  `/managers` tendencies page plus per-seat real-manager assignment in mock
  setup (`5e17b5f`). See "Everything below this line..." above for the
  one-paragraph summary and each commit's message for the design detail —
  not re-narrated here.
- **Frontend `VITE_API_BASE` + auth header.** ~20 lines. Blocks any remote deploy.
  Not needed while running locally against `localhost`.
- **Two plans promoted out of `ideas/` on 2026-09-07, both planned, neither
  started.** Each was blocked on an assumption nobody had checked; both
  assumptions were measured against the live Sleeper API that day, and the
  answers changed the plans:
  - **`claude/league-suite.md`** — **Phase A now built and verified live,
    2026-09-07 (see the top of this doc and the plan's own "Built" section)**.
    league history, then polls. **Sleeper has no OAuth** (their docs:
    read-only API, no authentication), so any multi-user feature needs bespoke
    identity — that cost lands entirely on polls, which are Phase B and still
    not started. The history half needed no new ingest path, as predicted:
    `/league/{id}/rosters` for wins/losses/points, `metadata` for the
    champion, `SleeperClient.leagueChain` for the season walk.
  - **`claude/player-affinity.md`** — the feasibility script that doc had asked
    for since 2026-08-29 was finally written and run (`claude/scripts/`).
    **Public drafts can be enumerated at volume without auth**: ~6.5× league
    growth per crawl level, 214 calls / 43 s for two levels, picks fully
    attributed. So archetype clustering is unblocked. **But** the seed league's
    own twelve managers gained a *median of one* extra draft each (Allan: one),
    which is evidence against `claude/borrowed-drafts.md`'s borrow-individual-
    history premise — read that measurement before building its data half.

---

## Context a new session needs

### League facts

    fantasy(heart)       2026  league 1391509063170293760  draft 1391509064357273600  14 teams, COMPLETE (drafted 2026-08-31)
    West Coast FF        2026  league 1389361939561332736  draft 1389361939561332737  14 teams, pre_draft  <- the one to simulate
    (Foot) Ball Knowers  2026  league 1346366555759341568  draft 1346366555776126976  12 teams, complete
    (Foot) Ball Knowers  2025  league 1254190892974084096  draft 1254190894563729408  12 teams, complete
    West Coast FF        2025  league (see /api/drafts)     draft 1262506916932759552  12 teams, complete

All PPR, snake, 15 rounds. Starters QB/RB/RB/WR/WR/TE/FLEX/FLEX/K/DEF + 5 bench.
Sleeper user `popsharky` = `1122386008709910528`. Allan is **slot 11 of 14** in
fantasy(heart), which drafted 2026-08-31 21:15 CDT.

**fantasy(heart) is now a completed draft, which changes what it is good for.**
It is no longer a simulation target — `SimulationService` replays its 210
recorded picks and there is nothing left to predict. It is now *history*: 210
picks in a 14-team league, which is the first 14-team data this project has ever
had for profile fitting (everything fitted before was 12-team). Point live sims
at **West Coast FF 2026** instead.

### Corrections to `draft-simulator-plan.md`

The plan doc is the design of record but three things in it are now wrong:

1. **Football has two seasons of history, not one.** Ball Knowers drafted 2025 *and*
   2026, both complete. The no-backtest decision stands as instructed — but its stated
   premise ("one season, can't validate") is factually off by one.
2. **`reachBias` sign is inverted in the plan.** The plan writes reach as
   `pick_no - adp` and calls positive a reach. The code uses
   `boardPosition - pickNumber`, so positive means reaches.
3. **Ball Knowers 2026 already drafted**, so the league the plan was written around is
   not the one the tool can help with.

### The bug worth remembering

`valueDelta` was originally `(boardPosition - pickNo)` — inverted, making the engine
prefer the **worst** available player. Every structural test passed anyway: 210 picks
made, no duplicates, kickers gated. None asserted that good players go first. Caught by
running a modal draft and seeing the 1.01 pick come back as the last man on the board.
`PickScorerTest.aPlayerWhoFellPastHisBoardSlotIsValueAndReachingIsNot` and
`DraftSimulatorTest.theModalBoardStartsWithTheBestPlayerAndStaysNearTheTop` pin it.
**Keep them.**

### Known warts

| What | Weight |
|---|---|
| ~~No UI for setting tendencies~~ — DONE, seat cards are editable in place, verified live in a browser (see below) | closed |
| `ProfileService.fit()` runs per simulate call. Deliberate: fitting ~360 picks is cheap and a cache would only add staleness | low |
| `available.remove(choice)` is a linear scan — fine at 2k iterations, possibly minutes at 10k | medium |
| Positional priors fit on ~360 picks with `alpha = 8`; smoothing dominates | by design |
| 2025 picks excluded from reach fitting (no contemporaneous board) | by design |
| No backtesting; probabilities are internally consistent, not calibrated | by design |

### Deferred by design

`ideas/` holds speculative directions that are explicitly not planned work — see
`ideas/README.md` for the convention. Nothing there is scheduled or half-built.

`ideas/player-affinity.md` — whether manager tendencies and players belong in a vector store.
Summary: player-to-player similarity built from *features* is worth building and slots
into the scorer as the `w_aff` term the plan already reserves. Embedding notes and
players into a *shared* text space is the appealing wrong answer and the doc says why.
Notes want a one-off LLM extraction into structured attributes, not vector search.
Anything at corpus scale is blocked on an unverified assumption: that public Sleeper
drafts can be enumerated at volume. Check that with a small script first.
Use `pgvector` in the existing Postgres if it ever happens — not a second datastore.

### Retired players are off the board (2026-09-01)

Todd Gurley, out of football since 2021, was being recommended in round 2.
Sleeper's players dump is an archive, not a roster: it never walks `search_rank`
back when a player leaves the league, so Gurley still ships with `search_rank`
27, `status` "Active" and `active` true. Dense-ranking `search_rank` therefore
seeded the board with **1,177 undraftable players, 107 of them inside the top
400** — Tom Brady at 93, Drew Brees at 94, Antonio Brown at 114, Gronkowski at
192.

`status`/`active` are useless as the filter (Gurley reads Active/true). The
field Sleeper does maintain is `team`, nulled when a player is off an NFL
roster. `BoardService.dropOffRoster` now keeps a player only if he is rostered
**or** the wider market drafts him anyway (an FFC ADP row) — the second clause
is load-bearing: Dean Connors (LAR, FFC ADP 170) is a real rookie Sleeper has
not assigned a team yet. Board went 2,007 -> 830 entries; the drafted 210 are
now all rostered players.

Fixing this exposed a second bug worth knowing about: `BoardRepository.save`
upserted without deleting, so a snapshot could only grow. A rebuild that
*shrinks* the board left the dropped rows in place at their old ranks — the
first clean rebuild landed 830 rows on top of 2,007 stale ones and Gurley
stayed at board 33. Snapshot writes are now transactional delete-then-insert.
Any other rebuild that removes players would have hit the same wall.

### The honest headline

**The board is stronger than it was, and still not calibrated.** As of this
session it's a three-way blend — Sleeper's `search_rank` (popularity, not size-
or scoring-aware), observed pick order from completed drafts, and real FFC
market ADP (scoring-aware, not yet team-count-aware — see
`claude/adp-sources.md`) — at weights that are still coin flips wearing
parameters' clothes, just better-informed ones than a single popularity number.
The round-1 modal-probability finding above says the remaining gap between
"the board is real" and "the numbers are trustworthy" is now more likely in
`weights.yml`'s scoring math than in the board itself.

### Draft-day gap

**Built this session — see "This session: live draft poller built" above.**
`LiveDraftPoller` now does the ~10s polling job on `/draft/{id}/picks` while
status is `drafting` that this section used to describe as missing. Resume-
from-state still works the same way it always did (against whatever's in the
DB), it's just now kept current automatically once `/track` is called, instead
of needing ingest re-run by hand mid-draft.

**What's still actually open:**
- ~~Uncommitted~~ — committed.
- **No dry run has ever happened against a real `pre_draft → drafting →
  complete` transition, and fantasy(heart)'s draft went by without one.** The
  differential-replay test only proves the pick-mapping logic is stable against
  already-`complete` drafts; it says nothing about whether Sleeper's `status`
  field or pick-object shape behaves as assumed mid-draft. fantasy(heart) is
  now `complete` with all 210 picks in the DB, but **how they got there was not
  observed** — treat the poller's live behaviour as still unverified. The next
  opportunity is West Coast FF 2026 (`1389361939561332737`); the
  disposable-mock-draft dry run in `claude/live-poller-plan.md`'s "Manual
  pre-draft-night checklist" is still the cheap way to close it without waiting
  for a real draft.
- **There is no UI for any of this.** `/track` is curl-only and the picker card
  shows whatever `draft.status` was last written. That is Phase 4 of
  `claude/next-features-roadmap.md`, not started.
- `startState` still exists on the API and is still unexposed in the UI —
  unrelated to the poller, still an open gap if you want a manual override for
  a pick the poller hasn't caught up to yet.
- In-memory-only tracking state: an app restart mid-draft silently drops
  polling with no alert. Keep the process alive through the real draft.
- No `/untrack` endpoint — if `/track` is ever called against the wrong draft
  id, the only recovery in this version is an app restart.

---

## Environment notes for a future Claude session

Moved to `claude/environment.md` and expanded — what is reachable from the sandbox,
how to execute engine code without Maven, how to stand up Postgres to test SQL, the
`device_stage_files` depth limit, and the git lock-file problem.

`claude/lessons.md` has the bug post-mortems. Read it before trusting a green test
run: the `valueDelta` sign inversion passed every structural test in the suite.

### Working style that fits this project

Allan is a backend engineer — skip framework tutorials. He pushed back usefully when
told something couldn't be verified, and that push found a real bug. Prefer testing a
claim over asserting it, and say plainly which is which.
