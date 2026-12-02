import type { KalshiContext, KalshiContextGame, KalshiMarketRow, KalshiNews, KalshiReport } from './api'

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
  kind: 'injury' | 'headline' | 'after-tip' | 'price' | 'none'
  text: string
  /** The small source tag beside the line. */
  tag: string | null
  link?: string | null
  muted?: boolean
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

/** One reason line per event, first match wins: ESPN injury, ESPN headline, after tip-off, price direction, nothing. */
export function reasonFor(args: {
  event: KalshiNews
  context: KalshiContext | null
  report: KalshiReport | null
  others: OtherEvent[]
}): Reason {
  const { event, context, report, others } = args
  const subject = subjectOf(event)
  const subjectNorm = normName(subject)
  const ts = Date.parse(event.ts)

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
    const hl = context?.headlines?.find((h) => {
      if (!h.published) return false
      const p = Date.parse(h.published)
      if (!Number.isFinite(p) || p < ts - 2 * 3600_000 || p > ts + 6 * 3600_000) return false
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
  const dir = eventDirection(event, report)
  const v = dir ? verdict(dir) : null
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

export type Fact = { k: string; v: string; neg?: boolean }

/** The label: value lines shown for a mark (tooltip and touch strip). */
export function eventFacts(n: KalshiNews, v: EventView | undefined, reason: Reason, game: KalshiContextGame | null): Fact[] {
  const facts: Fact[] = [{ k: 'Event', v: `${subjectOf(n) ?? 'Team news'} · ${n.team} · ${clock(n.ts)}` }]
  facts.push({ k: 'Likely reason', v: reason.tag ? `${reason.text} (${reason.tag})` : reason.text })
  const r = v?.report
  if (r) {
    const s = r.summary
    facts.push({ k: 'Moved', v: `${s.marketsMoved} of ${s.marketsWithQuote} quoted markets` })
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
