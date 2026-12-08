import { describe, expect, it } from 'vitest'
import type { EventBet } from './kalshiBets'
import type { KalshiContext, KalshiMarketRow, KalshiNews, KalshiOfficialChange, KalshiOfficialReport, KalshiReport } from './api'
import {
  RESULT_BADGE,
  busyMark,
  dataState,
  kalshiNowMs,
  anchorOpenUntil,
  repeatAnchors,
  visibleEventIds,
  directionFromNote,
  directionFromRows,
  eventFacts,
  listCategory,
  type ListCategory,
  resultKind,
  noteFacts,
  nightKey,
  normName,
  pickTickStep,
  placeRow,
  reasonFor,
  rowDirection,
  tickLabel,
  tickTimes,
  timeDomain,
  verdict,
} from './kalshiNight'

const news = (over: Partial<KalshiNews> = {}): KalshiNews => ({
  id: 1,
  ts: '2026-12-02T00:42:10Z', // 7:42 PM ET Dec 1
  team: 'SAC',
  player: null,
  note: 'Auto: 8 of 18 Trey Lyles props repriced',
  source: 'auto',
  subject: 'Trey Lyles',
  ...over,
})

const ctx = (over: Partial<KalshiContext> = {}): KalshiContext => ({
  date: '2026-12-01',
  games: [{ eventSuffix: '26DEC01SACDEN', away: 'SAC', home: 'DEN', tip: '2026-12-02T01:00:00Z', state: 'pre' }],
  injuries: [],
  headlines: [],
  errors: { games: null, injuries: null, headlines: null },
  ...over,
})

const row = (label: string, pre: [number | null, number | null], post: [number | null, number | null], pulled = false): KalshiMarketRow => ({
  ticker: `T-${label}-${pre}-${post}`,
  series: 'KXNBAPTS',
  label,
  resolution: 'minute',
  preBid: pre[0],
  preAsk: pre[1],
  postBid: post[0],
  postAsk: post[1],
  delayLowSeconds: 60,
  delayHighSeconds: 100,
  movedInNewsMinute: false,
  pulled,
  tradedContracts: 0,
  trades: 0,
  staleContracts: 0,
  staleTrades: 0,
  staleCost: 0,
  edgeEstimate: null,
  feeEstimate: null,
  problem: null,
  entries: [],
  exitAfterSeconds: null,
  exitBid: null,
  exitAsk: null,
})

const report = (n: KalshiNews, rows: KalshiMarketRow[]): KalshiReport => ({
  news: n,
  threshold: 0.03,
  windowMinutes: 30,
  allSeries: false,
  windowClosed: true,
  marketsStored: rows.length,
  marketsFromNow: false,
  marketsSkippedByCap: 0,
  summary: { marketsChecked: rows.length, marketsWithQuote: rows.length, marketsMoved: rows.length, medianDelayHighSeconds: 100, staleContracts: 0, edgeEstimate: 0, feeEstimate: 0 },
  rows,
  builtAt: '2026-12-02T15:00:00Z',
})

describe('nightKey', () => {
  it('puts 11:30 PM and 1 AM Eastern in the same night', () => {
    const late = nightKey('2026-12-02T04:30:00Z') // 11:30 PM ET Dec 1
    const after = nightKey('2026-12-02T06:00:00Z') // 1 AM ET Dec 2
    expect(late).toBe('2026-12-01')
    expect(after).toBe(late)
  })
  it('turns over at 6 AM Eastern', () => {
    expect(nightKey('2026-12-02T10:59:00Z')).toBe('2026-12-01') // 5:59 AM
    expect(nightKey('2026-12-02T11:00:00Z')).toBe('2026-12-02') // 6:00 AM
  })
})

describe('normName', () => {
  it('drops case, punctuation and suffixes', () => {
    expect(normName('Gary Trent Jr.')).toBe('gary trent')
    expect(normName("De'Aaron Fox")).toBe(normName('de aaron fox'))
  })
})

describe('direction', () => {
  it('prices falling is down, rising is up, a side gone is pulled', () => {
    expect(rowDirection(row('A', [0.5, 0.54], [0.4, 0.44]))).toBe('down')
    expect(rowDirection(row('A', [0.4, 0.44], [0.5, 0.54]))).toBe('up')
    expect(rowDirection(row('A', [0.4, 0.44], [null, 0.44]))).toBe('pulled')
  })
  it('reads the count out of both note formats, and only the new one has it', () => {
    expect(directionFromNote('Auto: Trey Lyles props widened: 8 of 18 repriced (2 down, 2 up, 3 widened, 1 flat, 0 pulled)')).toEqual({ down: 2, up: 2, widened: 3, flat: 1, pulled: 0 })
    // the format before widened and flat existed is still stored in the database
    expect(directionFromNote('Auto: Trey Lyles props down: 8 of 18 repriced (6 down, 0 up, 2 pulled). ESPN: Questionable (ankle)')).toEqual({ down: 6, up: 0, widened: 0, flat: 0, pulled: 2 })
    expect(directionFromNote('Auto: 8 of 18 Trey Lyles props repriced')).toBeNull()
  })
  it('noteFacts reads moved, of and the ESPN suffix from both formats, and nothing from a typed note', () => {
    expect(noteFacts('Auto: Trey Lyles props down: 8 of 18 repriced (5 down, 0 up, 0 widened, 1 flat, 2 pulled). ESPN: Questionable (ankle)')).toEqual({ moved: 8, of: 18, espn: 'Questionable (ankle)' })
    expect(noteFacts('Auto: 8 of 18 Trey Lyles props repriced')).toEqual({ moved: 8, of: 18, espn: null })
    expect(noteFacts('Auto: Trey Lyles props widened: 8 of 18 repriced (2 down, 2 up, 3 widened, 1 flat, 0 pulled)')).toEqual({ moved: 8, of: 18, espn: null })
    expect(noteFacts('Gobert hurt, saw it on Twitter')).toBeNull()
    expect(noteFacts('')).toBeNull()
    // A line break in ESPN's comment must not drop the tag (CR-08).
    expect(noteFacts('Auto: Trey Lyles props down: 8 of 18 repriced (5 down, 0 up, 0 widened, 1 flat, 2 pulled). ESPN: Out (Lyles will miss.\nHe is out.)')).toEqual({
      moved: 8,
      of: 18,
      espn: 'Out (Lyles will miss. He is out.)',
    })
    expect(noteFacts(null)).toBeNull()
  })
  const D = (down: number, up: number, widened: number, pulled: number, flat = 0) => ({ down, up, widened, flat, pulled })
  it('weighs pulled with down against up, and widened as its own direction', () => {
    expect(verdict(D(1, 2, 0, 2))).toBe('down')
    expect(verdict(D(0, 3, 0, 1))).toBe('up')
    expect(verdict(D(2, 3, 0, 1))).toBe('mixed')
    expect(verdict(D(0, 0, 0, 0))).toBeNull()
    expect(verdict(D(0, 0, 0, 0, 4))).toBeNull() // all flat: nothing to read
    // the real pattern: most markets widened, a few each way. Widened is the largest group, so it wins.
    expect(verdict(D(2, 2, 3, 0, 1))).toBe('widened')
    expect(verdict(D(2, 1, 1, 2))).toBe('down')
    expect(verdict(D(2, 0, 2, 0))).toBe('mixed')
  })
  it('a bid falling while the ask rises is widened, not down or up', () => {
    expect(rowDirection(row('A', [0.5, 0.52], [0.44, 0.58]))).toBe('widened') // the midpoint is unchanged
    expect(rowDirection(row('A', [0.5, 0.52], [0.3, 0.53]))).toBe('widened') // the midpoint fell, still widened
    expect(rowDirection(row('A', [0.5, 0.52], [0.4, 0.45]))).toBe('down') // the ask fell too
    expect(rowDirection(row('A', [0.4, 0.6], [0.45, 0.55]))).toBe('flat') // narrowed: the sides cancel
  })
  it('one side moving away with the other unchanged is widened; one side moving toward it is a direction', () => {
    expect(rowDirection(row('A', [0.08, 0.1], [0.08, 0.14]))).toBe('widened') // ask up only
    expect(rowDirection(row('A', [0.16, 0.2], [0.14, 0.2]))).toBe('widened') // bid down only
    expect(rowDirection(row('A', [0.74, 0.76], [0.74, 0.72]))).toBe('down') // ask down only: a cheaper price
    expect(rowDirection(row('A', [0.79, 0.93], [0.83, 0.93]))).toBe('up') // bid up only
  })
  it("Trey Lyles' real quotes on 2026-12-02 read as widened, not as his props falling", () => {
    // pre -> post bid/ask of his 18 moved markets, copied from the live report (news id 4, local DB)
    const live: Array<[[number | null, number], [number, number]]> = [
      [[0.73, 0.75], [0.65, 0.76]], [[0.32, 0.35], [0.31, 0.35]], [[0.75, 0.82], [0.69, 0.86]], [[0.46, 0.48], [0.46, 0.49]],
      [[0.79, 0.93], [0.83, 0.93]], [[0.43, 0.47], [0.43, 0.48]], [[0.4, 0.47], [0.35, 0.52]], [[0.16, 0.23], [0.12, 0.53]],
      [[0.16, 0.2], [0.14, 0.2]], [[0.65, 0.69], [0.63, 0.7]], [[0.08, 0.1], [0.08, 0.14]], [[0.05, 0.1], [0.05, 0.3]],
      [[0.01, 0.04], [0.01, 0.24]], [[null, 0.75], [0.01, 0.68]], [[0.12, 0.15], [0.11, 0.16]], [[0.74, 0.76], [0.72, 0.75]],
      [[0.09, 0.11], [0.06, 0.11]], [[0.38, 0.39], [0.31, 0.38]],
    ]
    const d = directionFromRows(live.map(([pre, post], i) => row(`Trey Lyles: ${i}+`, pre, post)))
    expect(d).toEqual({ down: 3, up: 1, widened: 14, flat: 0, pulled: 0 })
    expect(verdict(d)).toBe('widened')
  })
  it('compares only the sides quoted both times, so a side appearing is not a move', () => {
    expect(rowDirection(row('A', [null, 0.1], [0.04, 0.1]))).toBe('flat') // a bid appeared under an unchanged ask
    expect(rowDirection(row('A', [0.3, null], [0.3, 0.4]))).toBe('flat') // an ask appeared over an unchanged bid
    // the only compared side is the ask, and it moved away (up) with nothing moving toward it: widened, not a rise
    expect(rowDirection(row('A', [null, 0.3], [0.1, 0.34]))).toBe('widened')
    expect(rowDirection(row('A', [null, null], [0.1, 0.34]))).toBe('flat') // nothing in common
    expect(rowDirection(row('A', [null, 0.3], [null, 0.2]))).toBe('down') // one side quoted throughout still reads
  })
})

describe('reasonFor: first match wins', () => {
  const lyles = news()
  const injury = { player: 'Trey Lyles', team: 'SAC', status: 'Out', comment: 'calf', date: '2026-12-02T00:30:00Z' } // 12 min before the move
  const headline = { headline: 'Kings rule out Trey Lyles', description: null, published: '2026-12-02T00:51:00Z', link: 'https://espn.example/x' }
  const fell = report(lyles, [row('Trey Lyles: 20+', [0.5, 0.54], [0.3, 0.34]), row('Trey Lyles: 10+', [0.5, 0.54], [0.3, 0.34])])

  it('ESPN injury beats a headline, the game clock and the prices', () => {
    const r = reasonFor({ event: lyles, context: ctx({ injuries: [injury], headlines: [headline] }), report: fell, others: [] })
    expect(r.kind).toBe('injury')
    expect(r.text).toBe('ESPN now: Out (calf)')
  })

  it('says how late ESPN was when the injury was posted after the move on the same night', () => {
    const r = reasonFor({ event: lyles, context: ctx({ injuries: [{ ...injury, date: '2026-12-02T00:48:00Z' }] }), report: null, others: [] })
    expect(r.text).toContain('6 min after Kalshi moved')
  })

  it('an injury dated days after a past night gives no head start and is not used at all', () => {
    // The move was Nov 27 at 7:30 PM ET; ESPN's entry is from today (Dec 2): ~5 days later, far outside the window.
    const old = news({ ts: '2026-11-28T00:30:00Z' })
    const r = reasonFor({
      event: old,
      context: ctx({ date: '2026-11-27', games: [], injuries: [{ ...injury, date: '2026-12-02T15:51:00Z' }] }),
      report: report(old, [row('Trey Lyles: 20+', [0.5, 0.54], [0.3, 0.34]), row('Trey Lyles: 10+', [0.5, 0.54], [0.3, 0.34])]),
      others: [],
    })
    expect(r.text).not.toMatch(/min after/)
    expect(r.kind).toBe('price')
  })

  it('a weeks-old injury tag does not beat a clear price direction, but an in-range one does', () => {
    const rose = news({ subject: 'Trey Lyles' })
    const rows = [row('Trey Lyles: 20+', [0.3, 0.34], [0.5, 0.54]), row('Trey Lyles: 10+', [0.3, 0.34], [0.5, 0.54])]
    const stale = { ...injury, status: 'Day-To-Day', comment: 'toe', date: '2026-11-10T12:00:00Z' }
    expect(reasonFor({ event: rose, context: ctx({ injuries: [stale] }), report: report(rose, rows), others: [] }).text).toMatch(/^Likely a bigger role/)
    const fresh = reasonFor({ event: rose, context: ctx({ injuries: [injury] }), report: report(rose, rows), others: [] })
    expect(fresh.kind).toBe('injury')
    // an entry with no date can't be placed in time, so it is not used either
    expect(reasonFor({ event: rose, context: ctx({ injuries: [{ ...injury, date: null }] }), report: report(rose, rows), others: [] }).kind).toBe('price')
    // posted too long after the move to be what it reacted to
    expect(reasonFor({ event: rose, context: ctx({ injuries: [{ ...injury, date: '2026-12-02T08:00:00Z' }] }), report: report(rose, rows), others: [] }).kind).toBe('price')
  })

  it('a move in the small hours is not blamed on the evening game that is already over', () => {
    // 3 AM ET Dec 2 is still the night of Dec 1, and MIN @ POR tipped at 04:00Z (11 PM ET), 4 hours earlier.
    const late = news({ id: 3, team: 'MIN', subject: 'Rudy Gobert', ts: '2026-12-02T08:00:00Z', note: 'Auto: Rudy Gobert props down: 9 of 18 repriced (7 down, 0 up, 0 widened, 0 flat, 2 pulled)' })
    const c = ctx({ games: [{ eventSuffix: 'G', away: 'MIN', home: 'POR', tip: '2026-12-02T04:00:00Z', state: 'post' }] })
    const r = reasonFor({ event: late, context: c, report: null, others: [] })
    expect(r.kind).toBe('price')
    expect(r.text).toMatch(/^Likely (out|ruled out)/)
    // inside the live window it is still game flow
    const live = reasonFor({ event: { ...late, ts: '2026-12-02T05:30:00Z' }, context: c, report: null, others: [] })
    expect(live.kind).toBe('after-tip')
    // a context for another night never supplies a game
    expect(reasonFor({ event: { ...late, ts: '2026-12-02T05:30:00Z' }, context: { ...c, date: '2026-12-02' }, report: null, others: [] }).kind).toBe('price')
  })

  it('widened spreads read as news pending, not as out or a bigger role', () => {
    const rows = [
      row('Trey Lyles: 20+', [0.5, 0.52], [0.44, 0.58]),
      row('Trey Lyles: 10+', [0.5, 0.52], [0.44, 0.58]),
      row('Trey Lyles: 5+', [0.5, 0.52], [0.44, 0.58]),
      row('Trey Lyles: 3+', [0.5, 0.54], [0.4, 0.44]),
      row('Trey Lyles: 2+', [0.3, 0.34], [0.5, 0.54]),
    ]
    const r = reasonFor({ event: lyles, context: ctx(), report: report(lyles, rows), others: [] })
    expect(r.text).toBe('Spreads widened: market makers backed off, which usually means news is pending (like a questionable tag), not a confirmed status.')
    expect(r.tag).toBe('guess from prices')
    // from the note alone
    const n = news({ note: 'Auto: Trey Lyles props widened: 8 of 18 repriced (2 down, 2 up, 3 widened, 1 flat, 0 pulled)' })
    expect(reasonFor({ event: n, context: ctx(), report: null, others: [] }).text).toMatch(/^Spreads widened/)
    // down is still down when it is the largest group
    const down = news({ note: 'Auto: Trey Lyles props down: 8 of 18 repriced (5 down, 0 up, 2 widened, 1 flat, 0 pulled)' })
    expect(reasonFor({ event: down, context: ctx(), report: null, others: [] }).text).toMatch(/^Likely out or limited/)
  })

  it('an analyzed event with no readable direction says so instead of asking to analyze it', () => {
    const rows = [row('Trey Lyles: 20+', [0.4, 0.6], [0.45, 0.55])] // narrowed: flat
    const r = reasonFor({ event: lyles, context: ctx(), report: report(lyles, rows), others: [] })
    expect(r.kind).toBe('none')
    expect(r.text).toBe('Moves were too small or mixed to read a direction.')
    expect(reasonFor({ event: lyles, context: ctx(), report: null, others: [] }).text).toMatch(/Analyze it/)
  })

  it('a headline beats after-tip and prices, and needs the full name or "Lastname ("', () => {
    const late = news({ ts: '2026-12-02T01:20:00Z' }) // after the 01:00 tip
    const r = reasonFor({ event: late, context: ctx({ headlines: [{ ...headline, published: '2026-12-02T01:25:00Z' }] }), report: fell, others: [] })
    expect(r.kind).toBe('headline')
    expect(r.link).toBe('https://espn.example/x')
    const other = reasonFor({ event: lyles, context: ctx({ headlines: [{ ...headline, headline: 'Kings win', description: 'Domantas Sabonis had 20' }] }), report: null, others: [] })
    expect(other.kind).not.toBe('headline')
    const last = reasonFor({ event: lyles, context: ctx({ headlines: [{ ...headline, headline: 'Lyles (calf) listed out', description: null }] }), report: null, others: [] })
    expect(last.kind).toBe('headline')
  })

  it('ignores a headline published long before the move', () => {
    const r = reasonFor({ event: lyles, context: ctx({ headlines: [{ ...headline, published: '2026-12-01T12:00:00Z' }] }), report: null, others: [] })
    expect(r.kind).not.toBe('headline')
  })

  it('after tip-off beats the price direction', () => {
    const late = news({ ts: '2026-12-02T01:20:00Z' })
    const r = reasonFor({ event: late, context: ctx(), report: fell, others: [] })
    expect(r.kind).toBe('after-tip')
  })

  it('falling props read as out or limited, with the pulled count', () => {
    const rows = [row('Trey Lyles: 20+', [0.5, 0.54], [0.3, 0.34]), row('Trey Lyles: 10+', [0.5, 0.54], [0.3, 0.34]), row('Trey Lyles: 5+', [0.5, 0.54], [null, 0.4])]
    const r = reasonFor({ event: lyles, context: ctx(), report: report(lyles, rows), others: [] })
    expect(r.text).toBe('Likely out or limited: his props fell, 1 pulled.')
  })

  it('half or more pulled reads as ruled out', () => {
    const rows = [row('Trey Lyles: 20+', [0.5, 0.54], [null, null], true), row('Trey Lyles: 10+', [0.5, 0.54], [0.3, 0.34])]
    const r = reasonFor({ event: lyles, context: ctx(), report: report(lyles, rows), others: [] })
    expect(r.text).toBe('Likely ruled out: Kalshi pulled 1 of his props.')
  })

  it('rising props read as a bigger role, or as more minutes when a teammate fell nearby', () => {
    const rose = news({ id: 2, subject: 'Keegan Murray', ts: '2026-12-02T00:40:00Z' })
    const rows = [row('Keegan Murray: 20+', [0.3, 0.34], [0.5, 0.54]), row('Keegan Murray: 10+', [0.3, 0.34], [0.5, 0.54])]
    const alone = reasonFor({ event: rose, context: ctx(), report: report(rose, rows), others: [] })
    expect(alone.text).toMatch(/^Likely a bigger role/)
    const withMate = reasonFor({ event: rose, context: ctx(), report: report(rose, rows), others: [{ event: lyles, report: fell }] })
    expect(withMate.text).toBe('Likely more minutes: Trey Lyles looks out.')
    const farOff = reasonFor({ event: rose, context: ctx(), report: report(rose, rows), others: [{ event: { ...lyles, ts: '2026-12-02T00:10:00Z' }, report: fell }] })
    expect(farOff.text).toMatch(/^Likely a bigger role/)
    const otherTeam = reasonFor({ event: rose, context: ctx(), report: report(rose, rows), others: [{ event: { ...lyles, team: 'DEN' }, report: fell }] })
    expect(otherTeam.text).toMatch(/^Likely a bigger role/)
  })

  it('a split is no clear direction', () => {
    const rows = [row('Trey Lyles: 20+', [0.5, 0.54], [0.3, 0.34]), row('Trey Lyles: 10+', [0.3, 0.34], [0.5, 0.54])]
    expect(reasonFor({ event: lyles, context: ctx(), report: report(lyles, rows), others: [] }).text).toMatch(/^No clear direction/)
  })

  it('uses the new note when there is no report', () => {
    const n = news({ note: 'Auto: Trey Lyles props down: 8 of 18 repriced (6 down, 0 up, 2 pulled).' })
    expect(reasonFor({ event: n, context: ctx(), report: null, others: [] }).kind).toBe('price')
  })

  it('falls back to the muted "no reason" line', () => {
    const r = reasonFor({ event: lyles, context: null, report: null, others: [] })
    expect(r.kind).toBe('none')
    expect(r.muted).toBe(true)
  })
})

describe('time axis', () => {
  it('picks the smallest step that keeps ticks apart, and the widest when none does', () => {
    expect(pickTickStep(60 * 60_000, 600, 64)).toBe(15) // 150 px per 15 min
    expect(pickTickStep(4 * 3600_000, 600, 64)).toBe(30) // 15 min is 37 px, 30 min is 75 px
    expect(pickTickStep(12 * 3600_000, 300, 64)).toBe(180)
  })
  it('aligns ticks to Eastern wall-clock time and labels them', () => {
    const lo = Date.parse('2026-12-02T00:12:00Z') // 7:12 PM ET
    const ticks = tickTimes(lo, lo + 60 * 60_000, 30)
    expect(ticks.map(tickLabel)).toEqual(['7:30 PM', '8 PM'])
  })
  it('keeps at least an hour, centred on the events', () => {
    const t = Date.parse('2026-12-02T00:00:00Z')
    const [lo, hi] = timeDomain([t])
    expect(hi - lo).toBe(60 * 60_000)
    expect((lo + hi) / 2).toBe(t) // padding is symmetric, so the middle is the event
  })
  it('is the events only: a tip-off or "now" hours later does not stretch it', () => {
    // Morning events (9:00 to 9:40 AM ET) on a night whose game tips at 10:30 PM ET.
    const first = Date.parse('2026-12-02T14:00:00Z')
    const last = Date.parse('2026-12-02T14:40:00Z')
    const [lo, hi] = timeDomain([first, last])
    expect(lo).toBe(first - 10 * 60_000)
    expect(hi).toBe(last + 10 * 60_000) // not the 10:30 PM tip (03:30Z) or an evening "now"
    expect(hi - lo).toBe(60 * 60_000)
  })
})

describe('placeRow', () => {
  it('stacks colliding marks in separate sub-rows and keeps clear ones together', () => {
    const p = placeRow([
      { x: 100, labelW: 30 },
      { x: 110, labelW: 30 },
      { x: 400, labelW: 30 },
    ])
    expect(p.map((x) => x.sub)).toEqual([0, 1, 0])
    expect(p.every((x) => x.label)).toBe(true)
  })
  it('drops the label when every sub-row is taken', () => {
    const items = Array.from({ length: 6 }, (_, i) => ({ x: 100 + i, labelW: 30 }))
    const p = placeRow(items, 4)
    expect(p.slice(0, 4).map((x) => x.sub)).toEqual([0, 1, 2, 3])
    expect(p[4].label).toBe(false)
    expect(p[4].sub).toBeLessThan(4)
  })
})

// ---- The NBA's official injury report as a reason source ---------------------------------------

const at = (hhmm: string) => `2026-12-02T${hhmm}:00Z`
const official = (over: Partial<KalshiOfficialReport> = {}): KalshiOfficialReport => ({
  date: '2026-12-01',
  changes: [],
  latest: [],
  reportsRead: 40,
  firstReportAt: at('11:00'), // 6:00 AM ET Dec 2 is 11:00Z; the helper's date only matters relatively
  lastReportAt: at('00:30'),
  missing: 0,
  failed: 0,
  notSubmitted: [],
  ...over,
})

describe('reasonFor: the NBA report', () => {
  // The event is 7:42 PM ET Dec 1 = 2026-12-02T00:42:10Z; reports are 15-minute slots around it.
  const ev = news({ subject: 'Scottie Barnes', team: 'TOR', note: 'Auto: 4 of 8 Scottie Barnes props repriced (4 down, 0 up, 0 widened, 0 flat, 0 pulled)' })
  const change = (over: Partial<KalshiOfficialChange> = {}): KalshiOfficialChange => ({
    player: 'Scottie Barnes',
    team: 'TOR',
    matchup: 'TOR@SAS',
    from: 'Questionable',
    to: 'Out',
    reason: 'Injury/Illness - Right Elbow Contusion',
    fromReason: 'Injury/Illness - Right Knee Soreness',
    firstFiling: false,
    reportAt: '2026-12-02T00:45:00Z', // 7:45 PM ET
    ...over,
  })
  const early = { firstReportAt: '2026-12-01T11:00:00Z' } // 6:00 AM ET the same night

  it('an official change beats an ESPN injury, and says how long after Kalshi moved it first appeared', () => {
    const injuries = [{ player: 'Scottie Barnes', team: 'TOR', status: 'Out', comment: 'elbow', date: '2026-12-02T00:50:00Z' }]
    const r = reasonFor({ event: ev, context: ctx({ injuries }), report: null, others: [], official: official({ ...early, changes: [change()] }) })
    expect(r.kind).toBe('official')
    expect(r.tag).toBe('NBA report')
    expect(r.text).toBe('Official report: Questionable → Out (Right Elbow Contusion) · first in the 7:45 PM report, 3 min after Kalshi moved.')
  })

  it('a change before the move says so', () => {
    const r = reasonFor({
      event: ev,
      context: null,
      report: null,
      others: [],
      official: official({ ...early, changes: [change({ reportAt: '2026-12-02T00:30:00Z' })] }),
    })
    expect(r.text).toMatch(/first in the 7:30 PM report, 12 min before Kalshi moved\.$/)
  })

  it('first listing and dropping off read as such', () => {
    const added = reasonFor({ event: ev, context: null, report: null, others: [], official: official({ ...early, changes: [change({ from: null })] }) })
    expect(added.text).toMatch(/^Official report: Added as Out \(Right Elbow Contusion\)/)
    const dropped = reasonFor({ event: ev, context: null, report: null, others: [], official: official({ ...early, changes: [change({ to: null })] }) })
    expect(dropped.text).toMatch(/^Official report: Dropped off the report/)
  })

  it('a change outside the window does not count: three hours before is the edge, after an hour is too late', () => {
    const tooLate = change({ reportAt: '2026-12-02T01:50:00Z' }) // 68 min after
    const tooEarly = change({ reportAt: '2026-12-01T21:30:00Z' }) // 3 h 12 min before
    const r1 = reasonFor({ event: ev, context: null, report: null, others: [], official: official({ ...early, changes: [tooLate] }) })
    // Not a change near the move, and it moved him to Out only AFTER it: before it he was Questionable, so that is his standing.
    // His reason then was the knee, not the elbow he was moved to Out for.
    expect(r1.text).toMatch(/^Official report: Questionable \(Right Knee Soreness\), listed since 6:00 AM\.$/)
    const r2 = reasonFor({ event: ev, context: null, report: null, others: [], official: official({ ...early, changes: [tooEarly] }) })
    expect(r2.text).toMatch(/^Official report: Out \(Right Elbow Contusion\), listed since 4:30 PM\.$/)
  })

  it('a standing status beats a price guess; Available is not a reason', () => {
    const listed = { player: 'Scottie Barnes', team: 'TOR', matchup: 'TOR@SAS', status: 'Questionable', reason: 'Injury/Illness - Right Knee Soreness', since: '2026-12-01T11:00:00Z' }
    const r = reasonFor({ event: ev, context: null, report: null, others: [], official: official({ ...early, latest: [listed] }) })
    expect(r.kind).toBe('official')
    expect(r.text).toBe('Official report: Questionable (Right Knee Soreness), listed since 6:00 AM.')
    const avail = reasonFor({
      event: ev,
      context: null,
      report: null,
      others: [],
      official: official({ ...early, latest: [{ ...listed, status: 'Available' }] }),
    })
    expect(avail.kind).not.toBe('official')
    expect(avail.text).not.toMatch(/Not on the NBA injury report/)
  })

  it("a teammate's Out explains an up move, and only an up or widened one", () => {
    const sub = news({ id: 5, subject: 'Immanuel Quickley', team: 'TOR', note: 'Auto: 6 of 8 Immanuel Quickley props repriced (0 down, 6 up, 0 widened, 0 flat, 0 pulled)' })
    const mate = change({ player: 'Scottie Barnes' })
    const up = reasonFor({ event: sub, context: null, report: null, others: [], official: official({ ...early, changes: [mate] }) })
    expect(up.kind).toBe('official')
    expect(up.text).toBe('Likely more minutes: Scottie Barnes went Questionable → Out in the 7:45 PM report.')
    const down = news({ id: 6, subject: 'Immanuel Quickley', team: 'TOR', note: 'Auto: 6 of 8 Immanuel Quickley props repriced (6 down, 0 up, 0 widened, 0 flat, 0 pulled)' })
    const r = reasonFor({ event: down, context: null, report: null, others: [], official: official({ ...early, changes: [mate] }) })
    expect(r.kind).toBe('price')
    // A teammate on another team does not count.
    const other = reasonFor({ event: sub, context: null, report: null, others: [], official: official({ ...early, changes: [{ ...mate, team: 'SAS' }] }) })
    expect(other.kind).toBe('price')
  })

  it('"Not on the NBA injury report" is appended only when the report loaded, and only to the weak lines', () => {
    const quiet = official({ ...early })
    const r = reasonFor({ event: ev, context: null, report: null, others: [], official: quiet })
    expect(r.text).toMatch(/Not on the NBA injury report\.$/)
    // Report not loaded (null), failed to read anything (reportsRead 0): no claim.
    expect(reasonFor({ event: ev, context: null, report: null, others: [], official: null }).text).not.toMatch(/Not on the NBA/)
    expect(reasonFor({ event: ev, context: null, report: null, others: [], official: official({ reportsRead: 0 }) }).text).not.toMatch(/Not on the NBA/)
    // A price guess gets it too.
    const priced = reasonFor({ event: ev, context: null, report: null, others: [], official: quiet })
    expect(priced.kind).toBe('price')
    // An ESPN line is a real source and is left alone.
    const injuries = [{ player: 'Scottie Barnes', team: 'TOR', status: 'Out', comment: null, date: '2026-12-02T00:50:00Z' }]
    const espn = reasonFor({ event: ev, context: ctx({ injuries }), report: null, others: [], official: quiet })
    expect(espn.kind).toBe('injury')
    expect(espn.text).not.toMatch(/Not on the NBA/)
  })

  it("the facts carry his status history through the night", () => {
    const r = reasonFor({
      event: ev,
      context: null,
      report: null,
      others: [],
      official: official({ ...early, changes: [change({ reportAt: '2026-12-02T00:45:00Z' })] }),
    })
    expect(r.officialHistory).toBe('6:00 AM Questionable → 7:45 PM Out')
    const facts = eventFacts(ev, undefined, r, null)
    expect(facts.find((f) => f.k === 'NBA report')?.v).toBe('6:00 AM Questionable → 7:45 PM Out')
  })

  // ---- Fix pass after the code review ----

  it("a team's first filing is a standing status, not news, and never explains a teammate's move", () => {
    const first = change({ from: null, firstFiling: true, fromReason: null, reportAt: '2026-12-02T00:30:00Z' })
    const r = reasonFor({ event: ev, context: null, report: null, others: [], official: official({ ...early, changes: [first] }) })
    expect(r.kind).toBe('official')
    expect(r.text).toBe("Official report: Out (Right Elbow Contusion), from the team's first filing at 7:30 PM.")
    const sub = news({ id: 5, subject: 'Immanuel Quickley', team: 'TOR', note: 'Auto: 6 of 8 Immanuel Quickley props repriced (0 down, 6 up, 0 widened, 0 flat, 0 pulled)' })
    const m = reasonFor({ event: sub, context: null, report: null, others: [], official: official({ ...early, changes: [first] }) })
    expect(m.kind).toBe('price')
  })

  it('a real change near the move outranks a first filing that is nearer', () => {
    const real = change({ player: 'Scottie Barnes', reportAt: '2026-12-02T00:15:00Z' }) // 27 min before
    const first = change({ player: 'Scottie Barnes', from: null, firstFiling: true, reportAt: '2026-12-02T00:40:00Z' })
    const r = reasonFor({ event: ev, context: null, report: null, others: [], official: official({ ...early, changes: [first, real] }) })
    expect(r.text).toMatch(/Questionable → Out/)
  })

  it('among several teammates ruled out, the nearest to the move wins, then Out before Doubtful', () => {
    const sub = news({ id: 5, subject: 'Immanuel Quickley', team: 'TOR', note: 'Auto: 6 of 8 Immanuel Quickley props repriced (0 down, 6 up, 0 widened, 0 flat, 0 pulled)' })
    const far = change({ player: 'Aaa Far', reportAt: '2026-12-02T00:15:00Z' })
    const nearDoubtful = change({ player: 'Bbb Doubtful', to: 'Doubtful', reportAt: '2026-12-02T00:45:00Z' })
    const nearOut = change({ player: 'Zzz Out', reportAt: '2026-12-02T00:45:00Z' })
    const r = reasonFor({ event: sub, context: null, report: null, others: [], official: official({ ...early, changes: [far, nearDoubtful, nearOut] }) })
    expect(r.text).toMatch(/^Likely more minutes: Zzz Out went Questionable → Out/)
  })

  it('a teammate ruled out explains the move of a subject listed only as Available', () => {
    const sub = news({ id: 5, subject: 'Immanuel Quickley', team: 'TOR', note: 'Auto: 6 of 8 Immanuel Quickley props repriced (0 down, 6 up, 0 widened, 0 flat, 0 pulled)' })
    const listed = { player: 'Immanuel Quickley', team: 'TOR', matchup: 'TOR@SAS', status: 'Available', reason: null, since: '2026-12-01T11:00:00Z' }
    const r = reasonFor({ event: sub, context: null, report: null, others: [], official: official({ ...early, latest: [listed], changes: [change()] }) })
    expect(r.kind).toBe('official')
    expect(r.text).toMatch(/^Likely more minutes: Scottie Barnes/)
  })

  it('no "Not on the NBA injury report" while his team had not filed, or when most slots could not be read', () => {
    const quiet = { ...early }
    expect(reasonFor({ event: ev, context: null, report: null, others: [], official: official({ ...quiet, notSubmitted: ['TOR'] }) }).text).not.toMatch(/Not on the NBA/)
    // TOR filed (at 7:45 PM) after this event, which is where the whole roster appeared.
    const filedLater = change({ player: 'Someone Else', from: null, firstFiling: true, reportAt: '2026-12-02T00:45:00Z' })
    expect(reasonFor({ event: ev, context: null, report: null, others: [], official: official({ ...quiet, changes: [filedLater] }) }).text).not.toMatch(/Not on the NBA/)
    expect(reasonFor({ event: ev, context: null, report: null, others: [], official: official({ ...quiet, reportsRead: 3, failed: 40 }) }).text).not.toMatch(/Not on the NBA/)
    // Every report read is the claim's basis: all good, team filed: the claim stands.
    expect(reasonFor({ event: ev, context: null, report: null, others: [], official: official({ ...quiet }) }).text).toMatch(/Not on the NBA injury report\.$/)
  })

  it('a post-game recap does not explain a pre-game move; a headline just after the move still does', () => {
    const pre = news({ id: 9, ts: '2026-12-02T00:58:00Z', team: 'NYK', subject: 'Karl-Anthony Towns', note: 'Auto: Karl-Anthony Towns props down: 5 of 8 repriced (5 down, 0 up, 0 widened, 0 flat, 0 pulled)' })
    const game = { eventSuffix: '26DEC01MILNYK', away: 'MIL', home: 'NYK', tip: '2026-12-02T01:00:00Z', state: 'in' as const }
    const recap = {
      headline: 'Kuzma, Ware lead Bucks to 114-103 victory over Towns-less Knicks',
      description: 'Karl-Anthony Towns sat out.',
      published: '2026-12-02T03:40:00Z',
      link: null,
    }
    const r = reasonFor({ event: pre, context: ctx({ date: '2026-12-01', games: [game], headlines: [recap] }), report: null, others: [] })
    expect(r.kind).not.toBe('headline')
    const fresh = { ...recap, headline: 'Towns (knee) out tonight', published: '2026-12-02T01:20:00Z' }
    // 22 min after the move but still inside the game window and the 45 min bound.
    const ok = reasonFor({ event: pre, context: ctx({ date: '2026-12-01', games: [game], headlines: [fresh] }), report: null, others: [] })
    expect(ok.kind).toBe('headline')
    // Beyond 45 min after the move, even when no game is known, it is not used.
    const late = reasonFor({ event: pre, context: ctx({ date: '2026-12-01', games: [], headlines: [{ ...fresh, published: '2026-12-02T02:00:00Z' }] }), report: null, others: [] })
    expect(late.kind).not.toBe('headline')
  })
})

describe('result of a row', () => {
  const line = { ticker: 'A' } as EventBet['lines'][number]
  const bet = (p: Partial<EventBet>): EventBet => ({
    side: 'no', skipped: null, up: 0, down: 3, lines: [line, line], noOffer: 0, noEntry: 0, staked: 100,
    heldPnl: 5, linesSettled: 2, linesScalar: 0, settledAtMs: 1, ...p,
  })
  it('follows the bet held to settlement: won, lost, even; waiting until every line has settled', () => {
    expect(resultKind('analyzed', bet({ heldPnl: 12.4 }))).toBe('won')
    expect(resultKind('analyzed', bet({ heldPnl: -8.2 }))).toBe('lost')
    expect(resultKind('analyzed', bet({ heldPnl: 0 }))).toBe('even')
    expect(resultKind('analyzed', bet({ heldPnl: 3, linesSettled: 1 }))).toBe('waiting')
    expect(resultKind('analyzed', bet({ heldPnl: null, linesSettled: 0 }))).toBe('waiting')
    expect(resultKind('older', bet({ heldPnl: 12.4 }))).toBe('won')
  })
  it('labels the badges Won, Lost, Even and Waiting, never "if sold"', () => {
    expect([RESULT_BADGE.won, RESULT_BADGE.lost, RESULT_BADGE.even, RESULT_BADGE.waiting]).toEqual(['Won', 'Lost', 'Even', 'Waiting'])
  })
  it('keeps skipped, no clear side and nothing-to-buy apart, and unanalyzed states by state', () => {
    expect(resultKind('analyzed', bet({ side: null, skipped: 'no player named', lines: [] }))).toBe('skipped')
    expect(resultKind('analyzed', bet({ side: null, lines: [] }))).toBe('noside')
    expect(resultKind('analyzed', bet({ lines: [] }))).toBe('nobuy')
    expect(resultKind('none', null)).toBe('todo')
    expect(resultKind('analyzing', null)).toBe('analyzing')
    expect(resultKind('error', null)).toBe('error')
  })
  it('puts every event in exactly one filter bucket', () => {
    expect(listCategory('none', null)).toBe('todo')
    expect(listCategory('error', null)).toBe('todo')
    expect(listCategory('analyzing', null)).toBe('todo')
    expect(listCategory('analyzed', bet({}))).toBe('bet')
    expect(listCategory('window-open', bet({}))).toBe('bet')
    expect(listCategory('analyzed', bet({ lines: [] }))).toBe('nobet')
    expect(listCategory('analyzed', bet({ side: null, lines: [] }))).toBe('nobet')
    expect(listCategory('analyzed', bet({ side: null, skipped: 'x', lines: [] }))).toBe('nobet')
  })
})

describe('the row follows its data, not an in-flight state (CR-01)', () => {
  const line = { ticker: 'A' } as EventBet['lines'][number]
  const won: EventBet = {
    side: 'no', skipped: null, up: 0, down: 3, lines: [line, line], noOffer: 0, noEntry: 0, staked: 100,
    heldPnl: 12, linesSettled: 2, linesScalar: 0, settledAtMs: 1,
  }
  const kept = { windowClosed: true } as unknown as KalshiReport
  const view = (over: Partial<{ loading: boolean; error: string | null; report: KalshiReport | null }>) => ({
    report: kept, loading: false, error: null as string | null, current: true, ...over,
  })

  it('a kept report that is re-analyzing stays a won bet in the Bets bucket, with a Reading extra', () => {
    const v = view({ loading: true })
    expect(resultKind(dataState(v), won)).toBe('won')
    expect(listCategory(dataState(v), won)).toBe('bet')
    expect(busyMark(v)).toBe('analyzing')
  })
  it('a kept report whose re-run failed stays a won bet, with a Couldn\'t read extra', () => {
    const v = view({ error: 'Kalshi said no' })
    expect(resultKind(dataState(v), won)).toBe('won')
    expect(listCategory(dataState(v), won)).toBe('bet')
    expect(busyMark(v)).toBe('error')
  })
  it('only an event with no report is to do, reading or errored', () => {
    expect(listCategory(dataState(view({ report: null, loading: true })), null)).toBe('todo')
    expect(resultKind(dataState(view({ report: null, loading: true })), null)).toBe('analyzing')
    expect(resultKind(dataState(view({ report: null, error: 'x' })), null)).toBe('error')
    expect(busyMark(view({ report: null, loading: true }))).toBeNull()
  })
  it('the same answer even when a caller hands resultKind the in-flight state with a kept bet', () => {
    expect(resultKind('analyzing', won)).toBe('won')
    expect(listCategory('error', won)).toBe('bet')
  })
  it('lines that cancel to float dust read Even, matching the night record', () => {
    expect(resultKind('analyzed', { ...won, heldPnl: 0.1 + 0.2 - 0.3 })).toBe('even')
  })
})

describe('the page keeps the row you are working on', () => {
  it('a pinned row stays listed under a filter it no longer matches; others still filter out (CR-02)', () => {
    const cats = { 1: 'todo', 2: 'bet', 3: 'bet' } as Record<number, ListCategory>
    expect(visibleEventIds([1, 2, 3], cats, 'todo', new Set())).toEqual([1])
    // Row 1 was analyzed under the To do filter and is now a bet.
    const after = { 1: 'bet', 2: 'bet', 3: 'bet' } as Record<number, ListCategory>
    expect(visibleEventIds([1, 2, 3], after, 'todo', new Set())).toEqual([])
    expect(visibleEventIds([1, 2, 3], after, 'todo', new Set([1]))).toEqual([1])
    expect(visibleEventIds([1, 2, 3], after, 'all', new Set())).toEqual([1, 2, 3])
  })
})

describe('repeat bursts: one map for the nesting and the skip, open until the anchor bet settles (CR-02)', () => {
  const T = Date.parse('2026-12-02T00:00:00Z')
  const at = (id: number, min: number, subject: string | null = 'Trey Lyles') =>
    news({ id, ts: new Date(T + min * 60_000).toISOString(), subject })
  const events = [at(1, 0), at(2, 25), at(3, 50)]
  const windowOf = (min: number) => (a: KalshiNews) => Date.parse(a.ts) + min * 60_000

  it('while the anchor bet holds, 25 AND 50 min are repeats of it, however short the report window', () => {
    const m = repeatAnchors(events, () => Infinity)
    expect(m.get(2)).toBe(1)
    expect(m.get(3)).toBe(1)
    expect(m.has(1)).toBe(false)
  })
  it('once the anchor settled, the next event for the player is an anchor of its own', () => {
    // Settled 40 minutes in: 25 repeats it, 50 buys again.
    const m = repeatAnchors(events, (a) => (a.id === 1 ? T + 40 * 60_000 : T + 99 * 3600_000))
    expect(m.get(2)).toBe(1)
    expect(m.has(3)).toBe(false)
  })
  it('the input is the night, so the answer does not depend on what a filter shows', () => {
    expect([...repeatAnchors(events, windowOf(30))]).toEqual([...repeatAnchors([...events].reverse(), windowOf(30))])
  })
  it('never joins different players, or an event with no player', () => {
    const m = repeatAnchors([at(1, 0, 'A'), at(2, 5, 'B'), at(3, 6, null), at(4, 7, null)], () => Infinity)
    expect(m.size).toBe(0)
  })

  const settledBet = (settledAtMs: number | null, settledLines: number, lines: number) =>
    ({ side: 'no', skipped: null, lines: Array.from({ length: lines }), linesSettled: settledLines, settledAtMs }) as unknown as EventBet
  it('an anchor holds until its bet settles: unsettled is open for good, settled is its settle time', () => {
    const a = at(1, 0)
    expect(anchorOpenUntil(a, settledBet(null, 1, 3), 30)).toBe(Infinity)
    expect(anchorOpenUntil(a, settledBet(T + 3 * 3600_000, 3, 3), 30)).toBe(T + 3 * 3600_000)
    // Settled but Kalshi sent no time: the report window, rather than holding for ever.
    expect(anchorOpenUntil(a, settledBet(null, 3, 3), 30)).toBe(T + 30 * 60_000)
  })
  it('an anchor with no bet holds nothing, so only the report window keeps its burst together', () => {
    const a = at(1, 0)
    expect(anchorOpenUntil(a, null, 30)).toBe(T + 30 * 60_000)
    expect(anchorOpenUntil(a, { side: null, skipped: null, lines: [] } as unknown as EventBet, 30)).toBe(T + 30 * 60_000)
  })
  it('a later item 50 min on is one bet, not two: the night counts the first bet once', () => {
    // The anchor's bet is still held at 50 min, so the second item is a repeat and the page gives it no bet.
    const m = repeatAnchors(events, (a) => anchorOpenUntil(a, settledBet(null, 0, 2), 30))
    expect(m.get(3)).toBe(1)
    const counted = events.filter((e) => !m.has(e.id)).length
    expect(counted).toBe(1)
  })
})

describe('the clock the page and its alert share (CR-10)', () => {
  it('adds the Kalshi offset to the machine clock, and none when it is unknown', () => {
    expect(kalshiNowMs(-5940, 10_000_000)).toBe(10_000_000 - 5_940_000)
    expect(kalshiNowMs(null, 10_000_000)).toBe(10_000_000)
    expect(kalshiNowMs(undefined, 10_000_000)).toBe(10_000_000)
  })
})
