import { pnlKind, type EventBet } from './kalshiBets'
import type {
  KalshiContext,
  KalshiContextGame,
  KalshiMarketRow,
  KalshiNews,
  KalshiOfficialChange,
  KalshiOfficialReport,
  KalshiReport,
} from './api'

/**
 * Pure helpers for the Kalshi page's night picker, timeline and "likely reason" line (claude/kalshi-stale-watch.md).
 * Kept out of the components so the rules that decide what a league-mate reads (which night an event belongs to,
 * which reason wins, which way prices moved) are unit-tested.
 */

export const ET = 'America/New_York'

/** The night an event belongs to: its Eastern date, with the day turning over at 6 AM so a 1 AM prop move is still last night's. */
export function nightKey(iso: string): string {
  return new Date(Date.parse(iso) - 6 * 3600_000).toLocaleDateString('en-CA', { timeZone: ET })
}

/** "Tue, Dec 1" from a night key. Noon UTC is the same calendar day in every zone, so formatting it in UTC cannot slip. */
export function nightLabel(key: string): string {
  return new Date(`${key}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

// ---- Names -----------------------------------------------------------------------------------

/** Lowercase, no punctuation, no Jr/Sr/II/III: "Gary Trent Jr." and "gary trent" compare equal. */
export function normName(s: string | null | undefined): string {
  if (!s) return ''
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !['jr', 'sr', 'ii', 'iii', 'iv'].includes(w))
    .join(' ')
}

export const subjectOf = (n: KalshiNews): string | null => n.subject ?? n.player ?? null

// ---- Direction of the prices -----------------------------------------------------------------

export type Direction = { down: number; up: number; widened: number; flat: number; pulled: number }
export type Verdict = 'down' | 'up' | 'widened' | 'mixed'

/**
 * Which way a moved market went, like with like (the same rule as BurstDetector.classify): pulled if a side that was
 * quoted is gone; widened if both sides were quoted before and after and the bid fell while the ask rose (market
 * makers backed off: not a price falling); otherwise the sum of (after - before) over the sides quoted in BOTH, so a side
 * that merely appeared is not a move. No side in common is flat.
 */
export function rowDirection(r: KalshiMarketRow): 'down' | 'up' | 'widened' | 'pulled' | 'flat' {
  if ((r.preBid != null && r.postBid == null) || (r.preAsk != null && r.postAsk == null) || r.pulled) return 'pulled'
  // Same rule as BurstDetector.classify (keep them in step): compare only sides quoted in both snapshots. A side moving
  // AWAY from the other (bid down, ask up) with neither moving toward it is "widened" (market makers backed off, not
  // a price shift). That was most of the real moves on 2026-12-02 (lessons #70).
  const sign = (a: number | null, b: number | null) => (a == null || b == null ? 0 : Math.sign(Math.round((b - a) * 10_000)))
  const bidShared = r.preBid != null && r.postBid != null
  const askShared = r.preAsk != null && r.postAsk != null
  if (!bidShared && !askShared) return 'flat'
  const db = sign(r.preBid, r.postBid)
  const da = sign(r.preAsk, r.postAsk)
  if (db === 0 && da === 0) return 'flat'
  if (db < 0 && da < 0) return 'down'
  if (db > 0 && da > 0) return 'up'
  if (da < 0 && db === 0) return 'down'
  if (db > 0 && da === 0) return 'up'
  if (db > 0 && da < 0) return 'flat' // narrowed from both sides
  return 'widened'
}

/** The moved rows of one player in a report. A market's label starts with the player's name. */
export function subjectRows(report: KalshiReport, subject: string): KalshiMarketRow[] {
  const s = normName(subject)
  if (!s) return []
  return report.rows.filter((r) => !r.problem && r.delayHighSeconds != null && normName(r.label).startsWith(s))
}

export function directionFromRows(rows: KalshiMarketRow[]): Direction {
  const d: Direction = { down: 0, up: 0, widened: 0, flat: 0, pulled: 0 }
  for (const r of rows) d[rowDirection(r)] += 1
  return d
}

/**
 * The auto note ends its count with "(2 down, 2 up, 3 widened, 1 flat, 0 pulled)". The first note format had
 * "(6 down, 0 up, 2 pulled)" (no widened or flat); the oldest notes have no counts at all.
 */
export function directionFromNote(note: string): Direction | null {
  const m = /\((\d+) down, (\d+) up,(?: (\d+) widened, (\d+) flat,)? (\d+) pulled\)/.exec(note)
  return m ? { down: Number(m[1]), up: Number(m[2]), widened: Number(m[3] ?? 0), flat: Number(m[4] ?? 0), pulled: Number(m[5]) } : null
}

/**
 * The facts in an auto note, for the row's second line: "Auto: Trey Lyles props down: 8 of 18 repriced (...). ESPN:
 * Questionable (ankle)" gives moved 8, of 18, espn "Questionable (ankle)". The first note format wrote "Auto: 8 of 18
 * Trey Lyles props repriced". A note someone typed gives null.
 */
export function noteFacts(note: string | null | undefined): { moved: number; of: number; espn: string | null } | null {
  if (!note) return null
  const m = /^Auto: .*?: (\d+) of (\d+) repriced/.exec(note) ?? /^Auto: (\d+) of (\d+) .+? props repriced/.exec(note)
  if (!m) return null
  // [\s\S], not `.`: an ESPN comment can carry a line break, and `.` would stop there and drop the tag (CR-08).
  const e = /\. ESPN: ([\s\S]+)$/.exec(note)
  return { moved: Number(m[1]), of: Number(m[2]), espn: e ? e[1].replace(/\s+/g, ' ').trim() : null }
}

/**
 * The largest of down+pulled (both worse for the player), up and widened; a tie for the lead is mixed. Null when none of
 * the moved markets has a direction (all flat, or none moved).
 */
export function verdict(d: Direction): Verdict | null {
  const worse = d.down + d.pulled
  const max = Math.max(worse, d.up, d.widened)
  if (max === 0) return null
  const leaders = (worse === max ? 1 : 0) + (d.up === max ? 1 : 0) + (d.widened === max ? 1 : 0)
  if (leaders > 1) return 'mixed'
  return worse === max ? 'down' : d.up === max ? 'up' : 'widened'
}

const total = (d: Direction) => d.down + d.up + d.widened + d.flat + d.pulled

/** An event's direction: from its report when analyzed (that player's rows), else from the note. */
export function eventDirection(n: KalshiNews, report: KalshiReport | null): Direction | null {
  const subject = subjectOf(n)
  if (report && subject) {
    const d = directionFromRows(subjectRows(report, subject))
    if (total(d) > 0) return d
  }
  return directionFromNote(n.note)
}

// ---- Likely reason ---------------------------------------------------------------------------

export type Reason = {
  kind: 'official' | 'injury' | 'headline' | 'after-tip' | 'price' | 'none'
  text: string
  /** The small source tag beside the line. */
  tag: string | null
  link?: string | null
  muted?: boolean
  /** His status through the night on the NBA's report, e.g. "1:00 PM Questionable → 7:00 PM Out"; absent when the report has nothing on him. */
  officialHistory?: string | null
}

export const TEAMMATE_WINDOW_MS = 10 * 60_000

export type OtherEvent = { event: KalshiNews; report: KalshiReport | null }

export function gameFor(team: string, games: KalshiContextGame[] | null | undefined): KalshiContextGame | null {
  return games?.find((g) => g.away === team || g.home === team) ?? null
}

/** How long after tip-off a game can still be on. ARBITRARY: hand-set, a normal NBA game is about 2.5 hours. */
export const GAME_LIVE_MS = 3.5 * 3600_000

/** True while the game could be live: from its scheduled tip to GAME_LIVE_MS later. A move after that is not "after tip-off". */
export function inGameWindow(ts: number, game: KalshiContextGame | null): boolean {
  if (!game) return false
  const tip = Date.parse(game.tip)
  return Number.isFinite(tip) && ts > tip && ts <= tip + GAME_LIVE_MS
}

/** An ESPN injury entry only counts when it was posted from a day before the move to six hours after it. ARBITRARY. */
export const INJURY_BEFORE_MS = 24 * 3600_000
export const INJURY_AFTER_MS = 6 * 3600_000

const clockET = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: ET })

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

/** A headline counts from this long before the move to this long after it. ARBITRARY. A +6 h window let a post-game recap explain a pre-game move. */
export const HEADLINE_BEFORE_MS = 2 * 3600_000
export const HEADLINE_AFTER_MS = 45 * 60_000
/** When the game is known, a headline later than tip-off plus this is about the game itself. ARBITRARY. */
export const HEADLINE_AFTER_TIP_MS = 2 * 3600_000

/** The official report only counts for a move from this long before it to this long after it. ARBITRARY: hand-set. */
export const OFFICIAL_BEFORE_MS = 3 * 3600_000
export const OFFICIAL_AFTER_MS = 1 * 3600_000

/** "Injury/Illness - Right Knee Soreness" reads as "Right Knee Soreness"; other prefixes ("G League - Two-Way") stay. */
const officialReasonText = (r: string | null | undefined) => {
  const t = (r ?? '').replace(/^Injury\/Illness\s*-\s*/i, '').trim()
  return t ? ` (${clip(t, 80)})` : ''
}

const minutesBetween = (a: number, b: number) => Math.round(Math.abs(a - b) / 60_000)

const sameTeam = (a: string | null | undefined, b: string | null | undefined) => !a || !b || a === b

/** The subject's changes on the report, oldest first. Matched by name, and by team when both sides have one. */
function ownChanges(official: KalshiOfficialReport, subjectNorm: string, team: string | null): KalshiOfficialChange[] {
  return official.changes
    .filter((c) => normName(c.player) === subjectNorm && sameTeam(c.team, team))
    .sort((a, b) => Date.parse(a.reportAt) - Date.parse(b.reportAt))
}

const ownListing = (official: KalshiOfficialReport, subjectNorm: string, team: string | null) =>
  official.latest.find((l) => normName(l.player) === subjectNorm && sameTeam(l.team, team))

/** True when the report loaded and read something. A failed or empty read says nothing about anyone. */
const officialLoaded = (o: KalshiOfficialReport | null | undefined): o is KalshiOfficialReport => o != null && o.reportsRead > 0

/**
 * Whether "he is on no report" can be said. Not when most slots could not be read, and not while his team had not filed
 * yet (a team's players appear all at once when it files, which can be after the move).
 */
function absenceKnown(official: KalshiOfficialReport, team: string | null, ts: number): boolean {
  const attempted = official.reportsRead + official.missing + (official.failed ?? 0)
  if (official.reportsRead * 2 < attempted) return false
  if (team && official.notSubmitted.includes(team)) return false
  if (team && official.changes.some((c) => c.team === team && c.firstFiling && Date.parse(c.reportAt) > ts)) return false
  return true
}

function onReport(official: KalshiOfficialReport, subjectNorm: string, team: string | null): boolean {
  return ownChanges(official, subjectNorm, team).length > 0 || ownListing(official, subjectNorm, team) != null
}

/** His status on the report at time `ts`, and since when; null when it can't be known (the first report read came later) or he wasn't listed. */
function standingAt(
  official: KalshiOfficialReport,
  subjectNorm: string,
  team: string | null,
  ts: number,
): { status: string; reason: string | null; since: number } | null {
  if (!official.firstReportAt) return null
  const first = Date.parse(official.firstReportAt)
  if (!Number.isFinite(first) || first > ts) return null
  const changes = ownChanges(official, subjectNorm, team)
  const before = changes.filter((c) => Date.parse(c.reportAt) <= ts)
  if (before.length > 0) {
    const c = before[before.length - 1]
    return c.to == null ? null : { status: c.to, reason: c.reason, since: Date.parse(c.reportAt) }
  }
  if (changes.length > 0) {
    // No change yet by the move: his status was what the first later change moved him from.
    const c = changes[0]
    return c.from == null ? null : { status: c.from, reason: c.fromReason, since: first }
  }
  const l = ownListing(official, subjectNorm, team)
  return l ? { status: l.status, reason: l.reason, since: Math.max(first, Date.parse(l.since) || first) } : null
}

function officialHistory(official: KalshiOfficialReport, subjectNorm: string, team: string | null): string | null {
  const changes = ownChanges(official, subjectNorm, team)
  if (changes.length === 0) {
    const l = ownListing(official, subjectNorm, team)
    if (!l || !official.firstReportAt) return null
    return `${clockET(Math.max(Date.parse(official.firstReportAt), Date.parse(l.since) || 0))} ${l.status}`
  }
  const parts: string[] = []
  if (changes[0].from != null && official.firstReportAt) parts.push(`${clockET(Date.parse(official.firstReportAt))} ${changes[0].from}`)
  for (const c of changes) parts.push(`${clockET(Date.parse(c.reportAt))} ${c.to ?? 'off the report'}`)
  return parts.join(' → ')
}

type ReasonArgs = {
  event: KalshiNews
  context: KalshiContext | null
  report: KalshiReport | null
  others: OtherEvent[]
  /** The NBA's official injury reports for this event's night; null while loading, failed or for another night. */
  official?: KalshiOfficialReport | null
}

/** One reason line per event, first match wins: the NBA's own report, ESPN injury, ESPN headline, after tip-off, price direction, nothing. */
export function reasonFor(args: ReasonArgs): Reason {
  const r = reasonCore(args)
  const o = args.official
  const subjectNorm = normName(subjectOf(args.event))
  if (!officialLoaded(o) || !subjectNorm) return r
  const team = args.event.team || null
  // The report loaded and he is on none of it: real negative evidence, so the two weakest lines (the price guess and
  // "nothing") say so. A line from a real source (ESPN, tip-off) is left alone.
  const absent = (r.kind === 'price' || r.kind === 'none') && absenceKnown(o, team, Date.parse(args.event.ts)) && !onReport(o, subjectNorm, team)
  const h = officialHistory(o, subjectNorm, team)
  return { ...r, ...(absent ? { text: `${r.text} Not on the NBA injury report.` } : {}), ...(h ? { officialHistory: h } : {}) }
}

function reasonCore(args: ReasonArgs): Reason {
  const { event, context, report, others } = args
  const official = officialLoaded(args.official) ? args.official : null
  const subject = subjectOf(event)
  const subjectNorm = normName(subject)
  const ts = Date.parse(event.ts)

  const team = event.team || null
  const dir0 = eventDirection(event, report)
  const v0 = dir0 ? verdict(dir0) : null

  if (official && subjectNorm) {
    // 0a. His own status change on the NBA's report near the move. The report time is the slot's label: it can reach the
    // site a few minutes later, so this says "in the 7:00 PM report", never "posted at 7:00".
    const near = ownChanges(official, subjectNorm, team)
      .filter((c) => {
        const at = Date.parse(c.reportAt)
        return at >= ts - OFFICIAL_BEFORE_MS && at <= ts + OFFICIAL_AFTER_MS
      })
      // A real change outranks a team's routine first filing; then the nearest to the move.
      .sort(
        (a, b) =>
          Number(a.firstFiling) - Number(b.firstFiling) || Math.abs(Date.parse(a.reportAt) - ts) - Math.abs(Date.parse(b.reportAt) - ts),
      )[0]
    if (near?.firstFiling && near.to != null) {
      // Not news: this is how his team's first report of the night listed him. Worded as a standing status.
      return {
        kind: 'official',
        text: `Official report: ${near.to}${officialReasonText(near.reason)}, from the team's first filing at ${clockET(Date.parse(near.reportAt))}.`,
        tag: 'NBA report',
      }
    }
    if (near) {
      const at = Date.parse(near.reportAt)
      let text =
        near.to == null
          ? 'Official report: Dropped off the report'
          : near.from == null
            ? `Official report: Added as ${near.to}${officialReasonText(near.reason)}`
            : `Official report: ${near.from} → ${near.to}${officialReasonText(near.reason)}`
      const m = minutesBetween(at, ts)
      const when = at > ts ? `${Math.max(1, m)} min after Kalshi moved` : m === 0 ? 'the minute Kalshi moved' : `${m} min before Kalshi moved`
      text += ` · first in the ${clockET(at)} report, ${when}.`
      return { kind: 'official', text, tag: 'NBA report' }
    }

    // 0b. No change near the move, but he was listed on the last report at or before it.
    const st = standingAt(official, subjectNorm, team, ts)
    if (st && st.status !== 'Available') {
      return {
        kind: 'official',
        text: `Official report: ${st.status}${officialReasonText(st.reason)}, listed since ${clockET(st.since)}.`,
        tag: 'NBA report',
      }
    }

    // 0c. No listing of his own (or only "Available"), his props rose or widened, and a teammate was ruled out nearby.
    if ((!st || st.status === 'Available') && (v0 === 'up' || v0 === 'widened')) {
      const mate = official.changes
        .filter((c) => {
          if (!c.team || c.team !== team || normName(c.player) === subjectNorm || c.firstFiling) return false
          if (c.to !== 'Out' && c.to !== 'Doubtful') return false
          if (c.from === 'Out' || c.from === 'Doubtful') return false
          const at = Date.parse(c.reportAt)
          return at >= ts - OFFICIAL_BEFORE_MS && at <= ts + OFFICIAL_AFTER_MS
        })
        // Nearest the move, then the worse status (Out before Doubtful).
        .sort(
          (a, b) =>
            Math.abs(Date.parse(a.reportAt) - ts) - Math.abs(Date.parse(b.reportAt) - ts) || Number(b.to === 'Out') - Number(a.to === 'Out'),
        )[0]
      if (mate) {
        const went = mate.from == null ? `was added as ${mate.to}` : `went ${mate.from} → ${mate.to}`
        return {
          kind: 'official',
          text: `Likely more minutes: ${mate.player} ${went} in the ${clockET(Date.parse(mate.reportAt))} report.`,
          tag: 'NBA report',
        }
      }
    }
  }

  if (subjectNorm) {
    // 1. ESPN's injury list is "now", not "then", so an entry counts only when its own posted time is near the move:
    // a three-week-old tag explains nothing about tonight, and an entry dated after the night is no head start.
    // An entry with no date can't be placed in time, so it is not used.
    const inj = context?.injuries?.find((i) => {
      if (normName(i.player) !== subjectNorm || !i.date) return false
      const posted = Date.parse(i.date)
      return Number.isFinite(posted) && posted >= ts - INJURY_BEFORE_MS && posted <= ts + INJURY_AFTER_MS
    })
    if (inj) {
      let text = `ESPN now: ${inj.status}${inj.comment ? ` (${clip(inj.comment, 80)})` : ''}`
      const posted = Date.parse(inj.date!)
      // The head start is only a head start when it was posted after the move on the same night.
      if (posted > ts && nightKey(inj.date!) === nightKey(event.ts)) {
        text += ` · posted ${clockET(posted)}, ${Math.max(1, Math.round((posted - ts) / 60_000))} min after Kalshi moved`
      }
      return { kind: 'injury', text, tag: 'ESPN' }
    }

    // 2. An ESPN headline naming him, published near the move.
    const last = subjectNorm.split(' ').slice(-1)[0]
    const lastRe = last ? new RegExp(`\\b${last.replace(/[^a-z0-9]/g, '')}\\s*\\(`, 'i') : null
    const hlGame = context && context.date === nightKey(event.ts) ? gameFor(event.team, context.games) : null
    const hlTip = hlGame ? Date.parse(hlGame.tip) : NaN
    const hl = context?.headlines?.find((h) => {
      if (!h.published) return false
      const p = Date.parse(h.published)
      if (!Number.isFinite(p) || p < ts - HEADLINE_BEFORE_MS || p > ts + HEADLINE_AFTER_MS) return false
      // A recap of the game he is about to play (or just played) is not why his props moved before it.
      if (Number.isFinite(hlTip) && p > hlTip + HEADLINE_AFTER_TIP_MS) return false
      const raw = `${h.headline} ${h.description ?? ''}`
      return normName(raw).includes(subjectNorm) || (lastRe != null && lastRe.test(raw))
    })
    if (hl) return { kind: 'headline', text: hl.headline, tag: 'ESPN headline', link: hl.link }
  }

  // 3. While his game could be live every prop reprices on scoring. The game is matched by team AND night, and only
  // counts from tip-off to GAME_LIVE_MS later: a 3 AM move belongs to the next night's lines, not to a game long over.
  const game = context && context.date === nightKey(event.ts) ? gameFor(event.team, context.games) : null
  if (inGameWindow(ts, game)) {
    return { kind: 'after-tip', text: 'After tip-off: game flow moves every prop, probably not news.', tag: 'after tip-off' }
  }

  // 4. Which way his prices went.
  const dir = dir0
  const v = v0
  if (dir && v) {
    const moved = dir.down + dir.up + dir.widened + dir.pulled
    if (v === 'widened') {
      return {
        kind: 'price',
        text: 'Spreads widened: market makers backed off, which usually means news is pending (like a questionable tag), not a confirmed status.',
        tag: 'guess from prices',
      }
    }
    if (v === 'down') {
      if (dir.pulled * 2 >= moved) {
        return { kind: 'price', text: `Likely ruled out: Kalshi pulled ${dir.pulled} of his props.`, tag: 'guess from prices' }
      }
      return {
        kind: 'price',
        text: `Likely out or limited: his props fell${dir.pulled > 0 ? `, ${dir.pulled} pulled` : ''}.`,
        tag: 'guess from prices',
      }
    }
    if (v === 'up') {
      const mate = others.find((o) => {
        if (o.event.id === event.id || o.event.team !== event.team) return false
        if (Math.abs(Date.parse(o.event.ts) - ts) > TEAMMATE_WINDOW_MS) return false
        const od = eventDirection(o.event, o.report)
        return od != null && verdict(od) === 'down'
      })
      const mateName = mate ? subjectOf(mate.event) : null
      return {
        kind: 'price',
        text: mateName
          ? `Likely more minutes: ${mateName} looks out.`
          : 'Likely a bigger role: his props rose, often because a teammate was ruled out.',
        tag: 'guess from prices',
      }
    }
    return { kind: 'price', text: 'No clear direction: could be a routine requote.', tag: 'guess from prices' }
  }

  // 5. Nothing. An event that was analyzed and still has no direction was read; it is not waiting to be analyzed.
  if (report) return { kind: 'none', text: 'Moves were too small or mixed to read a direction.', tag: null, muted: true }
  return { kind: 'none', text: 'No reason found yet. Analyze it to read the price direction.', tag: null, muted: true }
}

// ---- Timeline geometry -----------------------------------------------------------------------

const MIN = 60_000

/**
 * The x domain: the events only, padded 10 min each side, at least an hour wide and centred on them. Tip-offs and "now"
 * never stretch it (a 10:30 PM tip would squash a morning's events into a sliver): a tip stays in its game's header text,
 * and the shading, tip line and "now" line are drawn only where they fall inside this domain.
 */
export function timeDomain(eventMs: number[], nowMs: number | null = null): [number, number] {
  if (eventMs.length === 0) {
    const c = nowMs ?? Date.now()
    return [c - 30 * MIN, c + 30 * MIN]
  }
  let lo = Math.min(...eventMs) - 10 * MIN
  let hi = Math.max(...eventMs) + 10 * MIN
  if (hi - lo < 60 * MIN) {
    const c = (lo + hi) / 2
    lo = c - 30 * MIN
    hi = c + 30 * MIN
  }
  return [lo, hi]
}

export const TICK_STEPS_MIN = [15, 30, 60, 120, 180]

/** The smallest step whose ticks sit at least `minPx` apart; the widest one when none does. */
export function pickTickStep(spanMs: number, plotPx: number, minPx: number): number {
  const spanMin = spanMs / MIN
  for (const s of TICK_STEPS_MIN) if ((s / spanMin) * plotPx >= minPx) return s
  return TICK_STEPS_MIN[TICK_STEPS_MIN.length - 1]
}

/** Milliseconds Eastern wall-clock time is ahead of UTC at `ms` (negative). */
export function etOffsetMs(ms: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ET,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(ms))
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(ms / 1000) * 1000
}

/** Tick instants inside [lo, hi] that fall on a multiple of `stepMin` of Eastern wall-clock time. */
export function tickTimes(lo: number, hi: number, stepMin: number): number[] {
  const off = etOffsetMs(lo)
  const step = stepMin * MIN
  const out: number[] = []
  for (let w = Math.ceil((lo + off) / step) * step; w - off <= hi; w += step) out.push(w - off)
  return out
}

/** "7 PM", "7:30 PM". */
export function tickLabel(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: ET }).replace(':00', '')
}

export type Footprint = { x: number; labelW: number }
export type Placed = { sub: number; label: boolean }

export const DOT_W = 10
export const LABEL_GAP = 4

/** Label width: about 6.5 px a character plus padding. */
export const labelWidth = (text: string) => Math.ceil(text.length * 6.5 + 6)

/**
 * Greedy left-to-right placement into up to `maxSub` sub-rows. An item takes the first sub-row where its footprint
 * (dot + gap + label) clears the last one; when none does it goes to the sub-row whose last item ends furthest left
 * and drops its label. `items` must be sorted by x.
 */
export function placeRow(items: Footprint[], maxSub = 4, pad = 2): Placed[] {
  const ends: number[] = []
  return items.map((it) => {
    const left = it.x - DOT_W / 2
    const full = it.x + DOT_W / 2 + (it.labelW > 0 ? LABEL_GAP + it.labelW : 0)
    for (let s = 0; s < maxSub; s++) {
      if (ends[s] === undefined || ends[s] + pad <= left) {
        ends[s] = full
        return { sub: s, label: it.labelW > 0 }
      }
    }
    let best = 0
    for (let s = 1; s < maxSub; s++) if (ends[s] < ends[best]) best = s
    ends[best] = Math.max(ends[best], it.x + DOT_W / 2)
    return { sub: best, label: false }
  })
}

// ---- Display helpers shared by the page, the timeline and the price chart ---------------------

export const cents = (v: number | null | undefined) => (v == null ? '–' : `${Math.round(v * 100)}¢`)
export const qty = (v: number | null | undefined) =>
  v == null ? '–' : v.toLocaleString('en-US', { maximumFractionDigits: v < 10 ? 2 : 0 })
export const money = (v: number | null | undefined) =>
  v == null ? '–' : `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const clock = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: ET }) : '–'
export const clockShort = (iso: string): string =>
  new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: ET })

/** What one timeline mark needs to know about its event's report. */
export type EventView = {
  report: KalshiReport | null
  loading: boolean
  error: string | null
  /** The report ran with the settings now shown. */
  current: boolean
}

export type MarkState = 'error' | 'analyzing' | 'older' | 'window-open' | 'analyzed' | 'none'

export function markState(v: EventView | undefined): MarkState {
  if (!v) return 'none'
  if (v.error) return 'error'
  if (v.loading) return 'analyzing'
  if (!v.report) return 'none'
  if (!v.current) return 'older'
  return v.report.windowClosed ? 'analyzed' : 'window-open'
}

/**
 * The state by the DATA: what a kept report says, ignoring a re-run in flight or a failed re-run. The row's bucket and
 * result follow this; "Reading" and "Couldn't read Kalshi" are extra marks beside it (CR-01). With no report at all it is
 * markState itself.
 */
export function dataState(v: EventView | undefined): MarkState {
  if (v?.report) return markState({ ...v, loading: false, error: null })
  return markState(v)
}

/** The in-flight or failed re-run on an event that still has its report; null when there is nothing extra to show. */
export function busyMark(v: EventView | undefined): 'analyzing' | 'error' | null {
  if (!v?.report) return null
  return v.error ? 'error' : v.loading ? 'analyzing' : null
}

export type Fact = { k: string; v: string; neg?: boolean }

/** The label: value lines shown for a mark (tooltip and touch strip). */
export function eventFacts(n: KalshiNews, v: EventView | undefined, reason: Reason, game: KalshiContextGame | null): Fact[] {
  const facts: Fact[] = [{ k: 'Event', v: `${subjectOf(n) ?? 'Team news'} · ${n.team} · ${clock(n.ts)}` }]
  facts.push({ k: 'Likely reason', v: reason.tag ? `${reason.text} (${reason.tag})` : reason.text })
  if (reason.officialHistory) facts.push({ k: 'NBA report', v: reason.officialHistory })
  const r = v?.report
  if (r) {
    const s = r.summary
    facts.push({ k: 'Moved', v: `${s.marketsMoved} of ${s.marketsWithQuote} lines moved` })
    const firstMoved = r.rows.find((x) => !x.problem && x.delayHighSeconds != null)
    facts.push({
      k: 'Old quote held',
      v:
        s.medianDelayHighSeconds == null
          ? 'no move in window'
          : `median ≤ ${s.medianDelayHighSeconds} s${firstMoved ? ` (${firstMoved.resolution === 'seconds' ? 'from the poller' : 'from 1-minute candles'})` : ''}`,
    })
    facts.push({ k: 'Filled at the old price', v: `${qty(s.staleContracts)} contracts` })
    const net = s.edgeEstimate - s.feeEstimate
    facts.push({ k: 'After fees (estimate)', v: money(net), neg: net < 0 })
    if (!r.windowClosed) facts.push({ k: 'Note', v: 'The window is still open, so this can still change.' })
    if (v && !v.current) facts.push({ k: 'Note', v: 'Ran with older settings. Run again for the current ones.' })
  } else if (v?.loading) {
    facts.push({ k: 'Note', v: 'Reading Kalshi…' })
  } else if (v?.error) {
    facts.push({ k: 'Note', v: `Couldn't read it: ${v.error}` })
  } else {
    facts.push({ k: 'Note', v: 'Not analyzed yet.' })
  }
  if (inGameWindow(Date.parse(n.ts), game)) facts.push({ k: 'Note', v: 'Logged after tip-off.' })
  return facts
}

// ---- The list as a bet history: one result per row ----------------------------------------------

/**
 * What a row's result slot says (claude/kalshi-ticket-list.md). 'waiting' is a bet Kalshi has not settled in full yet. The
 * Won/Lost/Even badge follows the bet HELD to settlement (claude/kalshi-hold-to-settlement.md), like the bet panel's lead
 * number.
 */
export type ResultKind = 'todo' | 'analyzing' | 'error' | 'waiting' | 'won' | 'lost' | 'even' | 'skipped' | 'noside' | 'nobuy'

export function resultKind(state: MarkState, bet: EventBet | null): ResultKind {
  if (state === 'none') return 'todo'
  // Only an event with no bet to show is "reading" or "couldn't read"; one with a kept bet keeps its result.
  if (state === 'analyzing' && !bet) return 'analyzing'
  if (state === 'error' && !bet) return 'error'
  if (!bet || (!bet.side && !bet.skipped)) return 'noside'
  if (bet.skipped) return 'skipped'
  if (!bet.side) return 'noside'
  if (bet.lines.length === 0) return 'nobuy'
  if (bet.heldPnl == null || bet.linesSettled < bet.lines.length) return 'waiting'
  // The cent-rounded rule nightBets counts won / lost / even with.
  return pnlKind(bet.heldPnl)
}

export const RESULT_BADGE: Record<ResultKind, string | null> = {
  todo: null,
  // No badge while the progress bar shows.
  analyzing: null,
  error: "Couldn't read Kalshi",
  waiting: 'Waiting',
  won: 'Won',
  lost: 'Lost',
  even: 'Even',
  skipped: 'Skipped',
  noside: 'No clear side',
  nobuy: 'Nothing to buy',
}

/** The filter strip's three buckets. One function, so a count and the rows it counts cannot disagree. */
export type ListCategory = 'todo' | 'bet' | 'nobet'

export function listCategory(state: MarkState, bet: EventBet | null): ListCategory {
  // The bucket follows the data (CR-01): only an event with no report at all is "to do".
  if (state === 'none') return 'todo'
  if (!bet && (state === 'error' || state === 'analyzing')) return 'todo'
  return bet && bet.side && !bet.skipped && bet.lines.length > 0 ? 'bet' : 'nobet'
}

/**
 * Which events are repeat bursts, and of which event. One rule for the nesting and the skip: an event is a repeat when the
 * same player already has an earlier ANCHOR on this night whose bet is still held when the event arrives (`openUntilMs`
 * says until when). Held to settlement (claude/kalshi-hold-to-settlement.md) that is until the anchor's bet settles, not
 * the report window: a second item about the same player while the first bet still holds would buy the same lines again
 * and count one outcome twice. Anchored, not chained: once an anchor's bet has settled, the next event for that player is
 * an anchor of its own. Pass every event of the night, not the filtered rows. Returns repeat id -> anchor id.
 */
export function repeatAnchors(events: KalshiNews[], openUntilMs: (anchor: KalshiNews) => number): Map<number, number> {
  const sorted = [...events].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts) || a.id - b.id)
  const anchors: KalshiNews[] = []
  const out = new Map<number, number>()
  for (const n of sorted) {
    const who = subjectOf(n)
    const first = who ? anchors.find((o) => subjectOf(o) === who && Date.parse(n.ts) < openUntilMs(o)) : undefined
    if (first) out.set(n.id, first.id)
    else anchors.push(n)
  }
  return out
}

/**
 * Until when an anchor's bet holds (epoch ms). A bet with lines holds until it settles: Infinity while any line is
 * unsettled, its settle time once every line has one, and the report window for a settled bet whose settle time Kalshi
 * never sent. An anchor with no bet (no report yet, no side, nothing to buy) holds nothing: the report window,
 * as before, keeps a burst of news about one player together.
 */
export function anchorOpenUntil(anchor: KalshiNews, bet: EventBet | null, windowMinutes: number): number {
  const windowEnd = Date.parse(anchor.ts) + windowMinutes * 60_000
  if (!bet || !bet.side || bet.skipped || bet.lines.length === 0) return windowEnd
  if (bet.settledAtMs != null) return bet.settledAtMs
  if (bet.linesSettled === bet.lines.length) return windowEnd
  return Infinity
}

/**
 * The ids the list shows: the filter's bucket plus any row the user acted on while the filter was on (`pinned`), so
 * Analyze or Run again does not take the row, its bet and the keyboard focus away from under them (CR-02).
 */
export function visibleEventIds(
  ids: number[],
  categories: Record<number, ListCategory>,
  filter: 'all' | ListCategory,
  pinned: ReadonlySet<number>,
): number[] {
  return ids.filter((id) => filter === 'all' || categories[id] === filter || pinned.has(id))
}

/** Now by Kalshi's clock: the machine clock has been 99 minutes off before. One place, so the page and its alert agree (CR-10). */
export function kalshiNowMs(offsetSeconds: number | null | undefined, machineNowMs: number = Date.now()): number {
  return machineNowMs + (offsetSeconds ?? 0) * 1000
}
