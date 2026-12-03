# Kalshi page: the NBA's official injury report as a reason source

2026-12-03. Follows `claude/kalshi-timeline-code-review.md` (the "Likely reason" line). Allan: the reasons "usually
just say don't know — are we checking any sources to confirm?"

## What's there now

- `web/src/kalshiNight.ts` `reasonFor`, which picks the first match among:
  1. ESPN's current injury list (posted within −24 h/+6 h of the move)
  2. an ESPN headline
  3. after tip-off
  4. a guess from prices
  5. nothing
- `KalshiContext` (`/api/admin/kalshi/context?date=`) serves ESPN games, injuries and headlines.

Measured on 2026-12-02 (local detector, 123 events):
- About 10 events had a matching ESPN injury entry, and about 15 had a headline naming the player. The rest fell
  through to the price guess or to "don't know".
- Events cluster: 35 at 1:00–1:05 PM ET across 6 teams, and about 50 at 6:25–7:05 PM ET before the 7:00 tips.

## The source

The NBA publishes its official injury report as a PDF every 15 minutes, around the clock, at
`https://ak-static.cms.nba.com/referee/injury/Injury-Report_{yyyy-MM-dd}_{hh}_{mm}{AM|PM}.pdf`. The time is Eastern,
on a 12-hour clock with a zero-padded hour, e.g. `_06_30PM`, `_01_00AM`.

Measured 2026-12-03:
- 06:00 AM, 09:00 AM, 12:00 PM, 11:45 PM and next-day 01:00 AM all exist.
- 2026-11-15's reports still download.
- An off-grid slot (06:40 PM) returns **403** with an XML body, not 404.
- Each report is about 100 KB and 9 pages.

The columns are Game Date, Game Time, Matchup, Team, Player Name ("Last, First"; suffixes such as "Holmes II, DaRon"
and "Pippen Jr., Scotty"), Current Status (Out / Doubtful / Questionable / Probable / Available), and Reason (which
wraps onto continuation lines).

Layout facts from `pdftotext -table`:
- Date, time, matchup and team appear only on the FIRST row of their group and carry down, **including across page
  breaks**. Page 2 starts with GG Jackson, who is still Memphis.
- Pages after the first have no column header, and x positions differ per page, so columns can't come from the
  header.
- A team that hasn't filed shows `NOT YET SUBMITTED` in place of player rows.
- A report covers more than one game date (the 6:30 PM report on 12-02 also lists 12-03's games).

The case that motivates this: Scottie Barnes (TOR) was Questionable (right knee soreness) in the 6:45 PM report and
Out (right elbow contusion) in the 7:00 PM report. Kalshi's automatic event for him fired at 6:50 PM, and ESPN's
injury entry is dated 7:02 PM.

## Design

### Backend

**`NbaInjuryReportClient`** (new, `kalshi` package):
- **Fetch.** `Optional<Report> fetch(LocalDateTime slotEt)` downloads one PDF. 403/404 means empty.
- **Parse.** It parses with **PDFBox 3** (`org.apache.pdfbox:pdfbox`, the only new dependency), reading text
  positions. Words are grouped into lines by baseline, and a line splits into cells at x gaps. Each cell is
  classified **by content, not by column x**:
  - date `\d\d/\d\d/\d{4}`
  - time `\d\d:\d\d \(ET\)`
  - matchup `[A-Z]{2,4}@[A-Z]{2,4}`
  - team: one of the 30 full names, mapped to the abbreviations `EspnNbaClient` already normalizes to (NOP, SAS,
    WAS, GSW, NYK, UTA, …)
  - status: one of the five words
  - player: contains `", "`
  - reason: anything after the status
- **Carry-forward.** A line with no player and no status is a reason continuation, appended to the previous row.
  Date, time, matchup and team carry forward across lines and pages. `NOT YET SUBMITTED` records that team as not
  submitted.
- **Names.** "Last Suffix, First" becomes "First Last Suffix".
- **Report label.** The report's own time comes from its title line ("Injury Report: 12/02/26 06:30 PM").
- **Row.** `Row(gameDate, tipEt, matchup, team, player, status, reason)`.
- **Cache.** A parsed report is immutable, so it is kept (LRU, 400 slots, ARBITRARY). A 403 for a slot more than 45
  min old (ARBITRARY) is cached as missing; a newer one is not, because it may still publish. At most 4 concurrent
  downloads (ARBITRARY). The CDN is not Kalshi, so these don't go through `KalshiRateLimiter`.

**`/api/admin/kalshi/official-report?date=`** (new; date defaults to tonight, like `/context`). This is a separate
endpoint because a cold night reads about 80 PDFs, and that must not hold up games and injuries.
- **Slots read.** It reads every 15-min slot from the night's 06:00 ET to the earlier of now (Kalshi clock) and the
  next day's 03:00 ET.
- **Filter.** It keeps only rows whose game date is the night's date.
- **Response.** It returns:
  - `changes`: a list of `{player, team, matchup, from, to, reason, reportAt}`, one per status transition between
    consecutive reports that both exist. `from` is null when the player first appears; `to` is null when he drops off
    a report that still lists his team.
  - `latest`: each listed player's status in the last report read.
  - `reportsRead`, `firstReportAt`, `lastReportAt`, `missing` (count of slots with no report).
  - `notSubmitted` (teams in the last report).
- **Failure.** If every slot fails, it returns 502 with a message; it does not return an empty success.

### Frontend (`kalshiNight.ts`, `AdminKalshi.tsx`, `api.ts`)

- **Fetch.** `api.ts` mirrors the records and adds `getKalshiOfficialReport`. The page fetches it alongside
  `/context`, with the same 30 s refresh for tonight and once for past nights. While it loads, the reason line works
  as before.
- **New reason steps.** `reasonFor` gains these first (they beat ESPN because they're the league's filing):
  - **0a. His own change near the move.** A change for the subject (by `normName`, and by team when both are known)
    with `reportAt` in [event − 3 h, event + 1 h] (ARBITRARY), nearest first. It reads
    `Official report: Questionable → Out (Right Elbow Contusion)`, followed by
    ` · first in the 7:00 PM report, 10 min after Kalshi moved` or `…, 20 min before Kalshi moved`.
    - Tag: `NBA report`.
    - `from` null reads "Added as Out"; `to` null reads "Dropped off the report".
    - The report time is the slot's label. It can appear on the CDN a few minutes later, so the wording is "in the
      7:00 PM report", never "posted at 7:00".
  - **0b. His standing status.** If he has no change in the window but is listed (not Available) in the last report
    at or before the move, the line reads `Official report: Questionable (Right Knee Soreness), listed since
    1:00 PM.` Tag: `NBA report`.
  - **0c. A teammate ruled out.** For a subject whose price direction is up or widened, with no listing of his own,
    look for a teammate (same team) changed to Out or Doubtful in the window. The line reads
    `Likely more minutes: {mate} went Questionable → Out in the 7:00 PM report.` Tag: `NBA report`.
- **Not listed.** When the report loaded and the subject is on no report read that night, the price-guess and nothing
  lines (steps 4 and 5) get ` Not on the NBA injury report.` appended. That is real negative evidence, worth showing.
- **Facts.** Event facts gain the subject's official status history for the night, e.g.
  `1:00 PM Questionable → 7:00 PM Out`.

## Not built, and why

- **Starting lineups** (explains the pre-tip clusters): a different source (ESPN game summaries). That's a separate,
  smaller change once this is in.
- **No DB table.** Old reports stay on the CDN, which makes it the archive.
- **No timeline marks for report changes.** The reason line and facts carry it. Add marks only if Allan wants them.
- **No team-level "half the roster repriced" reason.** The measured 1 PM cluster isn't explained by anything we have
  yet.

## Acceptance

- **Parser test** on the committed fixture `backend/src/test/resources/kalshi/Injury-Report_2026-12-02_06_30PM.pdf`.
  The expected values were read off `pdftotext -table`, not invented:
  - Report time 2026-12-02 18:30 ET.
  - **125** player rows.
  - `NOT YET SUBMITTED` for UTA and POR.
  - Rows dated 2026-12-02 for 11 games, plus 12-03 rows (WAS@MIA, CLE@CHI, UTA@POR).
  - Christian Braun · DEN · DEN@PHI · Questionable · "Injury/Illness - Illness".
  - Joel Embiid · PHI · Out · "Injury/Illness - Right Foot Plantar Fascia Injury Management" (wrapped reason joined).
  - GG Jackson · MEM · Out · "Injury/Illness - Left 5th Metatarsal Fracture" (carried across the page break).
  - Cade Cunningham · DET · Out.
  - Trey Murphy III · NOP · Probable.
  - Scottie Barnes · TOR · TOR@SAS · Questionable · "Injury/Illness - Right Knee Soreness".
  - Giannis Antetokounmpo · MIA · 12/03 · Available.
- **Diff test:** Questionable → Out yields one change; first appearance gives `from` null; a slot gap is not a change.
- **Ordering tests** for `reasonFor`:
  - An official change beats an ESPN injury.
  - A standing status beats a price guess.
  - A change outside the window does not count.
  - A teammate's Out explains an up move.
  - "Not on the report" is appended only when the report loaded.
- **Live check:**
  - The 2026-12-02 night shows Barnes's 6:50 PM event as `Questionable → Out … first in the 7:00 PM report, 10 min
    after Kalshi moved`.
  - Count how many of that night's events now get an NBA-report reason, versus about 10 before.
