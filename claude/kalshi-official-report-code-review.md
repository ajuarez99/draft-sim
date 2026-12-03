# Bug-hunting code review: Kalshi page, the NBA official injury report as a reason source

**Date**: 2026-12-03 · **Reviewer**: bug-hunting code review pass (not a style review)

**Read**:
- `AGENTS.md` and the design doc `claude/kalshi-official-injury-report.md`.
- The uncommitted diff against 34d6abe:
  - backend: `NbaInjuryReport`, `NbaInjuryReportClient`, `InjuryReportDiff`, `NbaOfficialReport`, `AdminKalshiController`, `build.gradle.kts`
  - web: `api.ts`, `kalshiNight.ts`, `kalshiNight.test.ts`, `AdminKalshi.tsx`
- Surrounding code: `EspnNbaClient` (team codes), `KalshiNewsDetector`, `KalshiContext.tonight`, `KalshiClient.now`, `WebConfig` (admin gate).

**What I ran.** Nothing in the project was changed except this file. My temporary test files were deleted afterwards.
- **Backend tests.** `./gradlew.bat test --tests "com.ballknowers.draftsim.kalshi.*" --rerun-tasks`: BUILD SUCCESSFUL. 68 tests, **0 skipped**, 0 failures. The new classes have 6 diff tests, 4 parser tests and 4 service tests.
- **Web tests.** `npx vitest run src/kalshiNight.test.ts`: 40 passed.
- **Parser on 14 real reports.** I downloaded 14 reports into the scratchpad `review-pdfs` dir:
  - 11-15 6:30 PM, 11-20 7:00 PM, 11-28 8:00 PM, 12-01 5:00 PM
  - 12-02 at 6:00 AM, 12:00 PM, 1:00 PM, 6:45 PM, 7:00 PM, 11:45 PM
  - 12-03 at 12:15 AM, 1:00 AM, 2:45 AM, 10:00 AM

  A temporary JUnit test ran `NbaInjuryReport.parse` on each one, and I diffed the output against `pdftotext -table`:
  - **Row counts match on all 14** (149/144/145/106/77/64/125/126/140/64/31/31/31/31).
  - The `NOT YET SUBMITTED` counts match on all 14.
  - No null date, team or matchup. Every row's team is one of its matchup's two teams.
  - No duplicate (date, team, player).
  - Misparses are listed under B2 and S4.
- **Real night.** A temporary JUnit test ran `NbaOfficialReport.forNight(2026-12-02)` against the real CDN with the real HTTP client:
  - 85 slots, 85 read, 0 missing, 73 changes. Cold 2.8 s, warm 4 ms.
  - This confirms the 12 AM/PM URL formatting end to end: 12:00 PM through 12:45 PM and 12:00 AM through 12:45 AM all resolved.
- **Frontend.** A temporary Vitest file fed `reasonFor` the real 12-02 changes. Outputs are quoted below.
- **Kalshi team codes.** Checked against `kalshi_news.team` on 5433. All 28 codes in use (ATL…WAS, including NOP/SAS/WAS/NYK/UTA/PHX/BKN) match `TEAM_CODES`, and so do the subject name formats (P.J. Washington, Jr./III, apostrophes, hyphens). Name matching is fine on the observed data.

**VERIFIED** = reproduced by running something. **REASONED** = from reading the code only.

## Summary

| ID | Sev | Area | One line |
|---|---|---|---|
| B1 | HIGH | backend + web | `latest` and `notSubmitted` come from the last report read. After ~00:15 ET it no longer carries the night's games, so `latest` is empty and the page falsely says "Not on the NBA injury report" |
| B2 | HIGH | parser | A reason that wraps across a page break is glued to the next page's first player. Seen in about 10 of 14 real reports |
| B3 | HIGH | diff + web | A team's first filing of the day shows up as "Added as Out" for every long-term absentee. 0c then reads "Likely more minutes: Collin Murray-Boyles was added as Out" |
| S1 | MED | web | `standingAt` pairs his OLD status with the NEW reason. The committed test asserts the wrong text |
| S2 | MED | web | "Not on the NBA injury report" is claimed while his team is still `NOT YET SUBMITTED`, or when most slots failed |
| S3 | MED | web | One failed 30 s refresh nulls `official`, so every NBA-report reason flaps off and back |
| S4 | LOW | parser + diff | "Udeh, Jr., Ernest" becomes "Jr., Ernest Udeh". The diff key is the raw display name, so a format change mid-night reads as dropped plus added |
| S5 | LOW | web | 0c is skipped when the subject is listed as Available, contrary to its own comment. A tie between teammates is broken alphabetically |
| N1-N6 | LOW | various | no single-flight; semaphore per request; parse failures refetched every poll; any date accepted; DST fall-back hour; reason with ", " dropped |

## Blockers

### B1 (HIGH, VERIFIED): `latest` is empty for any finished night, and for tonight after midnight

**Where.**
- `NbaOfficialReport.java:280-283`: `InjuryReportDiff.listed(last, night)` and `last.notSubmitted()`.
- Read by `ownListing`, `onReport` and `standingAt` (`kalshiNight.ts:184-216`) and by the "not on report" suffix (`kalshiNight.ts:250`).

**What happens.** The report stops listing a date's games at the day rollover:
- The 12-02 11:45 PM report has 12/02 rows.
- The 12-03 12:15 AM, 1:00 AM, 2:45 AM and 10:00 AM reports have only 12/03 and 12/04 rows.

The slot range runs to 03:00 the next day, so for any past night (and for tonight from about 00:15 ET until the 6 AM night flip) the "last report" contains no rows for the night:
- **`latest` is empty.** Verified: `forNight(2026-12-02)` returned `latest=0`.
- **`notSubmitted` names the wrong night.** It returned `[ATL, DAL, PHI, SAS]`, which are 12-03 teams.

**Consequence.** Any player listed from 06:00 with no status change all night loses the 0b standing line. His price-guess line also gets " Not on the NBA injury report." That is false negative evidence, which this repo treats as worse than silence.

Reproduced in Vitest with `latest: []`, `reportsRead: 85`: a Questionable-all-day subject reads `Likely out or limited: his props fell. Not on the NBA injury report.`

On 12-02 every non-Out listed player happened to change at least once, so the night's real events mostly dodge it. But that is luck, not design. On 12-03 James Harden (Questionable in the 11:45 PM report) is exactly this case if he doesn't change.

**Fix.**
- Build `latest` from the last report that has any rows for `night`. Better still, take each (team, player)'s last-seen row across all reports read, so a player dropped with his whole team is not lost either.
- Take `lastReportAt` from the same report.
- Filter `notSubmitted` by night as well: the parser has to record the carried game date for the NOT YET SUBMITTED line (`NbaInjuryReport.java:170-171`, store `(date, team)`).

**Regression test.** `forNight` over two fixture reports where the second (an "after rollover" report, e.g. the real 12-03 01:00 AM PDF) has no rows for the night. Assert `latest` still lists the night's players and `notSubmitted` holds only that night's teams.

### B2 (HIGH, VERIFIED): reason text split by a page break goes to the wrong player

**Where.** `NbaInjuryReport.java:132-136`. A fragment line is assigned to the nearest anchor on the same page (`a.page() == l.page()`).

**What happens.** When a reason wraps across a page break, its tail is printed at the top of the next page, above the first row. The builder hands that tail to the next page's first player. That player's reason gets a junk prefix, and the real owner's reason is cut short. The status is unaffected. The reason text is wrong. Instances found in the real reports:

| Report | Wrongly gets the prefix | Should belong to |
|---|---|---|
| 12-02 6:45 / 7:00 / 11:45 PM | Jalen Green (PHX): "Repair / Surgery Injury/Illness - Illness" | Ben Simmons, "...Right Achilles Tendon Repair / Surgery" |
| 12-02 6:00 AM, 12:00 PM | Izaiyah Nelson (ORL): "Management Injury/Illness - Left Ankle injury recovery" | Jonathan Isaac, "Left Knee Injury Management" |
| 12-02 1:00 PM | Chet Holmgren: "Management Injury/Illness - Right Knee/ Injury Recovery" | (previous page's last row) |
| 12-01 5:00 PM | RJ Barrett: "Fracture Injury/Illness - Right Hamstring Strain" | (previous page's last row) |
| 12-01 5:00 PM | Jalen Wilson: "Surgery G League - Two-Way" | (previous page's last row) |
| 11-15 | Khalifa Diop: "Fracture G League - On Assignment" | (previous page's last row) |
| 12-02 11:45 PM | Jonas Aidoo: "Fracture G League - Two-Way" | (previous page's last row) |

The bad text reaches users. On the real 12-02 night, `forNight` emitted `19:45 PHX Jalen Green Questionable -> Out "Repair / Surgery Injury/Illness - Illness"`.

`officialReasonText` strips `Injury/Illness - ` only at the start, so the page shows `Official report: Questionable → Out (Repair / Surgery Injury/Illness - Illness)`. That line was reproduced through `reasonFor`.

**Fix.** Fragments above the first anchor of page N > 1 belong to the LAST anchor of page N-1 (appended) when the current page's first anchor already has its own reason starting with a category prefix:
- `Injury/Illness -`, `G League -`, `Not With Team`, `Personal Reasons`, `League Suspension`, …
- A row whose own text is a mid-reason continuation (11-15 Keshon Gilbert's own cell is "Inflammation; Non-Surgical") keeps its fragment above.

A simpler alternative: before nearest-anchor matching, carry such a fragment across the break whenever it sits between the page's title/header and the first anchor and that anchor's own reason begins with a known prefix.

**Regression test.** Commit `Injury-Report_2026-12-02_07_00PM.pdf` and `_06_00AM.pdf` as fixtures and assert:
- Ben Simmons = "Injury/Illness - Right Achilles Tendon Repair / Surgery"
- Jalen Green = "Injury/Illness - Illness"
- Jonathan Isaac ends in "Injury Management"
- Izaiyah Nelson starts with "Injury/Illness"

Also add a sweep assertion: every reason starts with a known category or is "-".

### B3 (HIGH, VERIFIED): a team's first filing reads as news, and drives the teammate rule

**Where.**
- `InjuryReportDiff.java:46-48`: `b == null` gives `from = null`. A player is "first listed" whether he is new news or his team simply had not filed yet.
- `kalshiNight.ts:300-309`: 0c keeps `from == null` mates.
- `kalshiNight.ts` 0a: words it as "Added as …".

**What happens.** At 06:00 on 12-02, 15 teams were `NOT YET SUBMITTED`. When each filed, every listed player became a from-null change in one slot. From the real `forNight(2026-12-02)` run:
- **1:00 PM:** ATL ×7, PHI ×6 (Embiid, Jaylen Brown, LeBron…).
- **1:15 PM:**
  - IND ×4
  - MEM ×6
  - TOR ×5: Kawhi Leonard, RJ Barrett, Quickley, Murray-Boyles, Barnes
- **Later:** 3:15 PM PHX, 4:00 PM MIN, 4:15 PM LAC.

Season-long absentees and two-way G-Leaguers are "Added as Out" here, which is not news.

The real TOR cluster on 12-02 was 1:06–1:08 PM (Poeltl, Walter, Graves, …). Reproduced with `reasonFor` for Jakob Poeltl's up move at 1:08 PM: `Likely more minutes: Collin Murray-Boyles was added as Out in the 1:15 PM report.` Among the five simultaneous mates the pick is just the alphabetically first one, and it could as easily have been Kawhi Leonard, who has been out for weeks.

0a likewise says `Official report: Added as Questionable … first in the 1:15 PM report` for Barnes. That is his team's routine first filing.

Note that a genuinely new listing also has `from == null`: Karl-Anthony Towns, 7:00 PM, NYK already filed. So `from == null` alone can't tell them apart.

**Fix.**
- Give `Change` a boolean, e.g. `firstFiling` = "the team had no rows for the night in the previous report" (it was absent or NOT YET SUBMITTED). Mirror it in `api.ts`.
- Exclude `firstFiling` changes from 0c.
- In 0a, word them as standing, not as a change. For example: `Official report: Questionable (Right Knee Soreness), in TOR's first report of the day (1:15 PM)`. Or route them to 0b.
- `officialHistory` can keep them.

**Regression test.**
- Diff: prev has TOR as NOT YET SUBMITTED, cur lists Kawhi Out. Assert `firstFiling == true`. A new player on an already-filed team is `false`.
- `reasonFor`: an up move with only firstFiling mates does not return kind `official`.

## Should fix

### S1 (MEDIUM, VERIFIED): the standing line pairs the earlier status with the later reason

**Where.** `kalshiNight.ts:211-213`: `{ status: c.from, reason: c.reason, … }`. `Change.reason` is the reason in the *after* report.

**What happens.** Barnes was Questionable (Right Knee Soreness), then Out (Right Elbow Contusion) at 7:00 PM. For a move more than an hour before 7:00, 0b reads `Official report: Questionable (Right Elbow Contusion), listed since …`. That is the wrong injury.

The committed test asserts exactly that wrong text (`kalshiNight.test.ts:411`).

**Fix.** Add `fromReason` to `InjuryReportDiff.Change` (from `b.reason()`) and to `KalshiOfficialChange` in `api.ts`, and use it here. Fix the test expectation to "(Right Knee Soreness)".

### S2 (MEDIUM, VERIFIED/REASONED): "Not on the NBA injury report" when the report couldn't know

**Where.** `kalshiNight.ts:188` (`reportsRead > 0`) and `:250`.

**Case 1, team not yet submitted (VERIFIED from the parsed reports).** At 12:00 PM on 12-02, TOR was `NOT YET SUBMITTED` and Barnes was on no report. A Barnes event at noon viewed at 12:30 PM gets "… Not on the NBA injury report." He was listed Questionable once TOR filed at 1:15 PM.

**Case 2, partial failure (REASONED).** `NbaOfficialReport.forNight` folds failed slots (IOException/500) into `missing` (`:265-267`). 84 of 85 slots failing still yields `reportsRead = 1`, and the claim is made from a single 06:00 report.

**Fix.**
- Suppress the suffix when the event's team is in the night-filtered `notSubmitted` (B1 fix).
- Return a separate `failed` count, and make no negative claim when `failed > 0`, or require a report read within some window before the event.

**Test.** `reasonFor` with `notSubmitted: ['TOR']` must not append the suffix to a TOR subject.

### S3 (MEDIUM, REASONED): a single failed refresh wipes every NBA-report reason for 30 s

**Where.** `AdminKalshi.tsx:1008-1011`: `.catch` sets `setOfficial(null)`.

**What happens.** Tonight's view re-fetches every 30 s (`contextRefresh = news`). One transient 502 (CDN hiccup, Kalshi-clock call, a timeout) drops all 0a/0b/0c lines back to ESPN or price guesses, and they come back on the next poll. The page flickers between two different "likely reasons" for the same event.

**Fix.** On error, keep the previous `official` when `official?.date === night`, and set `officialError` only. Clear it only on a night change.

### S4 (LOW, VERIFIED): "Udeh, Jr., Ernest" is mangled, and the diff key is format-sensitive

**Where.** `NbaInjuryReport.java:201-204` splits at the FIRST ", ".

**What happens.** The 11-15 report prints "Udeh, Jr., Ernest", which becomes "Jr., Ernest Udeh". The 12-02 reports print "Udeh Jr., Ernest", which becomes "Ernest Udeh Jr.".

- **Frontend.** `normName` happens to rescue matching, since "jr" is dropped and "ernest udeh" is left.
- **Diff.** `InjuryReportDiff.Key(team, player)` uses the raw display name. If the NBA switches format between two slots of one night, the player shows as "Dropped off the report" plus "Added as Out".

**Fix.**
- In `displayName`, split at the LAST ", " and strip a trailing ", Jr."/", Sr."/", II"… from the surname part, so "Udeh, Jr., Ernest" becomes "Ernest Udeh Jr.".
- Key the diff on a normalized name (lowercase, no punctuation, no suffix), and keep the display name for output.

**Test.** `displayName("Udeh, Jr., Ernest")` and `displayName("Udeh Jr., Ernest")` both give "Ernest Udeh Jr.".

### S5 (LOW, VERIFIED): 0c does not do what its comment says, and its tie-break is arbitrary

**Where.** `kalshiNight.ts:299-300`. The comment says "No listing of his own (or only "Available")", but the code requires `!st`, and `st` is non-null with status `Available`.

**What happens.** A subject listed as Available (a player just cleared) whose teammate goes Out gets the generic price line. Reproduced: `Likely a bigger role: his props rose, often because a teammate was ruled out.` That line is shown even though the report has the teammate's Out.

Separately, several mates in one slot tie on distance. The pick is then `changes` order, which is team then player alphabetically, not the most relevant player.

**Fix.**
- Use `(!st || st.status === 'Available')`.
- On a tie, prefer `from` in (Questionable, Probable, Available) over from-null (see B3). Or list up to two names.

## Nits

- **N1 (REASONED). No single-flight, and the semaphore is per request.**
  - Where: `NbaOfficialReport.java:249-250` and `NbaInjuryReportClient.java:150-168`.
  - A `new Semaphore(4)` per call means two cold tabs or nights run 8 downloads at once, and both download the same 85 PDFs (the cache is checked before the fetch, not reserved).
  - Fix: one static or instance semaphore, plus a `ConcurrentHashMap<LocalDateTime, CompletableFuture<…>>` in-flight map.
  - Cold is 2.8 s here, so this is hygiene.
- **N2 (REASONED). A 200 that fails to parse is never cached.**
  - Where: `NbaInjuryReportClient.java:156-157`.
  - `parse` throws (IOException, or IllegalArgumentException for "no title line"), so a corrupt or truncated report, or an HTML 200, is re-downloaded and re-parsed on every 30 s poll forever.
  - Fix: cache a settled failure like a settled 403, or cache it for N minutes.
- **N3 (REASONED). Any date is accepted.**
  - Where: `AdminKalshiController.java:198-205`.
  - `date=2015-01-01` runs 85 slot fetches, and 85 settled-missing entries evict real reports from the 400-slot LRU.
  - Admin-gated (`WebConfig` `/api/admin/**`), so low. Consider clamping to the last ~60 days and not caching misses for dates outside it.
- **N4 (REASONED). The DST fall-back hour is read once.**
  - Where: `NbaOfficialReport.java:245`.
  - Slots are `LocalDateTime`, so on the fall-back night 01:00–01:45 is read once, and `InjuryReportDiff.instant` picks the earlier offset.
  - Harmless today, since the night window rarely matters at 1 AM. Worth a one-line comment.
- **N5 (REASONED). A reason fragment containing ", " is dropped.**
  - Where: `NbaInjuryReport.java:84-88, 127`.
  - `isStructural` treats any cell with ", " as a player, so such a fragment becomes a body line with a "player" and no status, and is dropped silently.
  - No real reason in the 14 reports contains ", ", so this is latent.
- **N6 (REASONED). A whole team cleared at once emits no change.**
  - Where: `InjuryReportDiff.java:51-53`.
  - If a team's only listed player is cleared by removal, the team is no longer "listed" and no change is emitted. His last status also vanishes from `latest` (see B1).
  - This is the documented rule, but the `latest` fix in B1 (last-seen per player) covers it.

## Checked and fine

- **API mirror.** `api.ts` mirrors `Change`, `Listed` and `Response` field for field. No `Map.of` with nullable values on the new path. The 502 body uses `body(...)` with a non-null message.
- **Slot URLs.** Formatting `yyyy-MM-dd_hh_mma` gives `12_15AM` and `12_00PM`, verified live: 85/85 slots resolved on 12-02.
- **403 caching.** Only settled 403s (slot + 45 min < Kalshi now) are cached. The clock is `KalshiClient.now()`, which falls back to the system clock when Kalshi is unreachable and does not throw.
- **PDF handling.** `PDDocument` is closed with try-with-resources. The executor is closed by try-with-resources, which waits for its tasks.
- **Rollover in the diff.** The 11:45 PM → 12:00 AM rollover emits no spurious "dropped off" changes, because the after-report has no night rows and so no teams are listed. Verified in the real-night run.
- **Night filter.** It separates back-to-back game dates correctly, by game date.
- **0a wording.** The before/after sign is right: report later than the event reads "after", and `Math.max(1, m)` avoids "0 min after". The 3 h / 1 h window is inclusive.
- **Night mismatch.** `official.date === night` stops a previous night's report from being applied after the night picker changes.

## Fixed (2026-12-03 fix pass)

| Finding | Change |
|---|---|
| B1 | `InjuryReportDiff.latest` builds each player's last-seen row for the night across ALL reports read, with `since` (the report where the current status began). `NbaInjuryReport.NotSubmitted(gameDate, team)` records the carried game date; `InjuryReportDiff.notSubmitted` uses the last report that still covers the night and filters to it. Tests: `InjuryReportDiffTest` (rollover report with no rows for the night), `NbaOfficialReportTest.aFinishedNightKeepsItsPlayers...` (real 12-03 10 AM PDF as the post-rollover report). `lastReportAt` stays the last report READ (not the last covering one). |
| B2 | `carryAcrossPageBreaks`: pieces above a page's first status line that do not start like a reason go to the previous page's last row; a fragment on a page with no status line goes to the last row before it; pieces sort by (page, y). Fixtures: 12-02 7:00 PM, 6:00 AM and 12-03 10:00 AM PDFs. Test asserts Simmons, Green, Isaac, Nelson exactly, plus a sweep that every reason starts with a known category. |
| B3 | `Change.firstFiling` (the team had no rows for the night in the previous report). 0c ignores it; 0a words it "Official report: Out (...), from the team's first filing at 1:15 PM." and a real change outranks a nearer first filing. 0c ties: nearest the move, then Out before Doubtful. Mirrored in `api.ts`. |
| S1 | `Change.fromReason`; `standingAt` uses it. The wrong expectation in `kalshiNight.test.ts` now reads "(Right Knee Soreness)". |
| S2 | No "Not on the NBA injury report" when the team is in `notSubmitted`, filed after the move (a `firstFiling` change later than the event), or fewer than half the attempted slots were read. `missing` (403/404) and `failed` (errors) are now separate; mirrored in `api.ts`. |
| S3 | `AdminKalshi.tsx` keeps the last good `official` on a failed refresh and shows the error line ("Showing the last read."). |
| S4 | `displayName` splits at the LAST ", " and folds ", Jr." into the surname ("Udeh, Jr., Ernest" -> "Ernest Udeh Jr."); the diff keys on `nameKey` (lowercase, no punctuation or suffix). |
| S5 | 0c also applies to a subject listed only as Available; tie-break as in B3. |
| N1 | One `Semaphore(4)` in the client shared by all requests, and a per-slot in-flight future so concurrent requests share one download. |
| N2 | An unparseable 200 for a settled slot is cached as a settled failure (counted as `failed`); an unsettled one is not. |
| N3 | `/official-report` rejects dates before 2025-10-01 or after tomorrow (Kalshi's night) with 400 `bad_date`. |
| N4 | One-line comment on the fall-back hour in `NbaOfficialReport`; behaviour unchanged. |
| H1 (live, found by the coordinator) | ESPN headline window is [event - 2 h, event + 45 min] (ARBITRARY), and when the game is known a headline later than tip + 2 h is rejected. Test uses the real "Kuzma, Ware lead Bucks to 114-103..." recap. |
| Nit | 0a text ends with a period. |

Not done: N5 (a reason fragment containing ", " is dropped; latent, none in 14 real reports), N6 (covered by the B1 last-seen `latest`).
