import { describe, expect, it } from 'vitest'
import type { KalshiHoldPath, KalshiMarketRow, KalshiReport, KalshiSettlement } from './api'
import { eventBet, heldHero, holdCurve, nightBets, pnlKind, runningTotal, sideOf, tickersToSettle, tradeFee } from './kalshiBets'

function row(p: Partial<KalshiMarketRow> & { ticker: string }): KalshiMarketRow {
  return {
    series: 'KXNBAPTS',
    label: p.ticker,
    resolution: 'minute',
    preBid: 0.5,
    preAsk: 0.52,
    postBid: 0.5,
    postAsk: 0.52,
    delayLowSeconds: null,
    delayHighSeconds: null,
    movedInNewsMinute: false,
    pulled: false,
    tradedContracts: 0,
    trades: 0,
    staleContracts: null,
    staleTrades: 0,
    staleCost: null,
    edgeEstimate: null,
    feeEstimate: null,
    problem: null,
    entries: [],
    exitAfterSeconds: 1800,
    exitBid: 0.5,
    exitAsk: 0.52,
    ...p,
  }
}

/** A finalized settlement; `at` is when Kalshi settled it (ISO). */
const settle = (ticker: string, result: string, value: number, at: string | null = '2026-12-01T03:00:00Z'): KalshiSettlement => ({
  ticker,
  status: 'finalized',
  result,
  value,
  settledAt: at,
  closeTime: at,
})

const report = (rows: KalshiMarketRow[]) => ({ rows }) as unknown as KalshiReport
const opts = { stake: 100, reactionSeconds: 60, feeRate: 0 }

/** A line whose price fell from 50/52 to 20/22 after the news. */
const fell = (ticker: string, entry = { bid: 0.5, ask: 0.52 }) =>
  row({
    ticker,
    delayLowSeconds: 60,
    delayHighSeconds: 120,
    postBid: 0.2,
    postAsk: 0.22,
    entries: [{ afterSeconds: 60, ...entry, exact: false }],
    exitBid: 0.2,
    exitAsk: 0.22,
  })

describe('sideOf', () => {
  it('buys NO when the moved markets went down, YES when up, nothing on a tie', () => {
    expect(sideOf([fell('A'), fell('B')]).side).toBe('no')
    expect(sideOf([row({ ticker: 'A', delayHighSeconds: 60, postBid: 0.7, postAsk: 0.72 })]).side).toBe('yes')
    expect(sideOf([fell('A'), row({ ticker: 'B', delayHighSeconds: 60, postBid: 0.7, postAsk: 0.72 })]).side).toBeNull()
  })

  it('ignores markets that never moved, even if their quote drifted', () => {
    expect(sideOf([row({ ticker: 'A', postBid: 0.1, postAsk: 0.12 })]).side).toBeNull()
  })
})

describe('eventBet', () => {
  it('a NO bought at the stale bid and held to a settled NO pays $1 a contract', () => {
    // NO costs 1 - 0.50 = 0.50 at the stale quote; 200 contracts for $100; the line settles NO and pays $1.
    const b = eventBet(report([fell('A')]), { A: settle('A', 'no', 0) }, opts)
    expect(b.side).toBe('no')
    expect(b.lines[0].price).toBeCloseTo(0.5)
    expect(b.lines[0].contracts).toBeCloseTo(200)
    expect(b.heldPnl).toBeCloseTo(200 - 100)
  })

  it('has no ending at all until Kalshi settles it, and nothing about a sale', () => {
    const b = eventBet(report([fell('A')]), {}, opts)
    expect(b.heldPnl).toBeNull()
    expect(b.linesSettled).toBe(0)
    expect(b.settledAtMs).toBeNull()
    expect(Object.keys(b)).not.toContain('soldPnl')
    expect(Object.keys(b.lines[0])).not.toContain('soldPnl')
  })

  it('reacting after the market already moved earns less than reacting before it', () => {
    // Both settle NO ($1): the earlier buy paid 50¢, the later one 80¢, so it keeps less of each dollar.
    const s = { A: settle('A', 'no', 0) }
    const early = eventBet(report([fell('A')]), s, opts).heldPnl ?? 0
    const late = eventBet(report([fell('A', { bid: 0.2, ask: 0.22 })]), s, opts).heldPnl ?? 0
    expect(early).toBeGreaterThan(late)
    expect(late).toBeGreaterThan(0)
  })

  it('bets every quoted line, not only the ones that moved', () => {
    const still = row({ ticker: 'B', entries: [{ afterSeconds: 60, bid: 0.5, ask: 0.52, exact: false }] })
    const b = eventBet(report([fell('A'), still]), {}, opts)
    expect(b.lines.map((l) => l.ticker)).toEqual(['A', 'B'])
    expect(b.lines[0].stake).toBeCloseTo(50)
  })

  it('skips a line with nothing to buy at the reaction time, and one without an entry for that time', () => {
    const noBid = fell('B', { bid: null as unknown as number, ask: 0.52 })
    const noEntry = row({ ticker: 'C', entries: [] })
    const b = eventBet(report([fell('A'), noBid, noEntry]), {}, opts)
    expect(b.lines.map((l) => l.ticker)).toEqual(['A'])
    expect(b.noOffer).toBe(1)
    expect(b.noEntry).toBe(1)
  })

  it('holding to settlement pays the settled value; a fair-price settle is flagged', () => {
    const s: Record<string, KalshiSettlement> = {
      A: settle('A', 'no', 0),
      B: settle('B', 'scalar', 0.48),
    }
    const b = eventBet(report([fell('A'), fell('B')]), s, opts)
    // A: NO pays 1.00 on 100 contracts for a $50 slice; B: NO pays 0.52.
    expect(b.lines[0].heldPnl).toBeCloseTo(100 * 1 - 50)
    expect(b.lines[1].heldPnl).toBeCloseTo(100 * 0.52 - 50)
    expect(b.linesScalar).toBe(1)
  })

  it('the bet settles when its LAST line does; one early YES line does not settle it', () => {
    const s = { A: settle('A', 'no', 0, '2026-12-01T01:00:00Z'), B: settle('B', 'no', 0, '2026-12-01T03:30:00Z') }
    const both = eventBet(report([fell('A'), fell('B')]), s, opts)
    expect(both.settledAtMs).toBe(Date.parse('2026-12-01T03:30:00Z'))
    const half = eventBet(report([fell('A'), fell('B')]), { A: s.A }, opts)
    expect(half.linesSettled).toBe(1)
    expect(half.settledAtMs).toBeNull()
  })

  it('falls back to the close time when Kalshi sent no settlement time', () => {
    const s = { A: { ...settle('A', 'no', 0, null), closeTime: '2026-12-01T02:00:00Z' } }
    expect(eventBet(report([fell('A')]), s, opts).settledAtMs).toBe(Date.parse('2026-12-01T02:00:00Z'))
  })

  it('takes the buying fee off, so the same bet nets less with a fee and nothing at settlement', () => {
    const s = { A: settle('A', 'no', 0) }
    const free = eventBet(report([fell('A')]), s, opts).heldPnl ?? 0
    const fees = eventBet(report([fell('A')]), s, { ...opts, feeRate: 0.07 }).heldPnl ?? 0
    // 0.07 × 0.5 × 0.5 × 200 = 3.50 on the buy; nothing for a sale that never happens.
    expect(free - fees).toBeCloseTo(3.5)
  })
})

describe('tradeFee', () => {
  it('rounds up to the cent but not an exact cent', () => {
    expect(tradeFee(0.07, 0.5, 100)).toBe(1.75)
    expect(tradeFee(0.07, 0.5, 1)).toBe(0.02)
  })
})

describe('nightBets', () => {
  it('counts only fully settled events in the totals', () => {
    const settled: Record<string, KalshiSettlement> = { A: settle('A', 'no', 0) }
    const one = eventBet(report([fell('A')]), settled, opts)
    const two = eventBet(report([fell('B')]), {}, opts)
    const none = eventBet(report([row({ ticker: 'C' })]), {}, opts)
    const n = nightBets([one, two, none])
    expect(n.bets).toBe(2)
    expect(n.noSide).toBe(1)
    expect(n.heldEvents).toBe(1)
    expect(n.heldPending).toBe(1)
    expect(n.heldWins).toBe(1)
  })

  it('won + lost + even equals the settled bets, and waiting is the rest', () => {
    const win = eventBet(report([fell('A')]), { A: settle('A', 'no', 0) }, opts)
    const loss = eventBet(report([fell('B')]), { B: settle('B', 'yes', 1) }, opts)
    // Settles at 0.5 for a NO bought at 0.5: returns exactly the stake.
    const even = eventBet(report([fell('C')]), { C: settle('C', 'scalar', 0.5) }, opts)
    const waiting = eventBet(report([fell('D')]), {}, opts)
    const n = nightBets([win, loss, even, waiting])
    expect(win.heldPnl).toBeGreaterThan(0)
    expect(loss.heldPnl).toBeLessThan(0)
    expect(even.heldPnl).toBeCloseTo(0)
    expect(n.heldWins).toBe(1)
    expect(n.heldLosses).toBe(1)
    expect(n.heldEven).toBe(1)
    expect(n.heldWins + n.heldLosses + n.heldEven).toBe(n.heldEvents)
    expect(n.heldPending).toBe(1)
    expect(n.heldEvents + n.heldPending).toBe(n.bets)
  })
})

describe('skipped events', () => {
  it('a skipped event takes no side and counts apart from no-clear-side', () => {
    const b = eventBet(report([fell('A')]), {}, { ...opts, skip: 'no player named' })
    expect(b.side).toBeNull()
    expect(b.lines).toEqual([])
    const n = nightBets([b, eventBet(report([row({ ticker: 'C' })]), {}, opts)])
    expect(n.skipped).toBe(1)
    expect(n.noSide).toBe(1)
    expect(n.bets).toBe(0)
  })
})

describe('won / lost / even on cents', () => {
  it('lines that cancel to float dust are even, not won (CR-06)', () => {
    const dust = 0.1 + 0.2 - 0.3
    expect(dust).toBeGreaterThan(0)
    expect(pnlKind(dust)).toBe('even')
    expect(pnlKind(0.004)).toBe('even')
    expect(pnlKind(-0.004)).toBe('even')
    expect(pnlKind(0.01)).toBe('won')
    expect(pnlKind(-0.01)).toBe('lost')
    const b = { ...eventBet(report([fell('A')]), { A: settle('A', 'no', 0) }, opts), heldPnl: dust, linesSettled: 1 }
    const n = nightBets([b])
    expect(n.heldEven).toBe(1)
    expect(n.heldWins).toBe(0)
  })
})


// ---- Money over time -----------------------------------------------------------------------------------------------

const T0 = Date.parse('2026-12-01T01:00:00Z')
const sec = (ms: number) => ms / 1000
type Pts = KalshiHoldPath['lines'][number]['points']
const hold = (lines: (Partial<KalshiHoldPath['lines'][number]> & { ticker: string; points: Pts })[]): KalshiHoldPath => ({
  newsAt: new Date(T0 - 60_000).toISOString(),
  lines: lines.map((l) => ({ series: 'KXNBAPTS', label: l.ticker, settledAt: null, closeTime: null, result: null, value: null, finalized: false, ...l })),
})

/** A NO bet on two lines bought at T0 for 50¢ each ($50 a line, 100 contracts), no fee. */
function twoLineBet(settled: Record<string, KalshiSettlement>) {
  return eventBet(report([fell('A'), fell('B')]), settled, opts)
}

describe('holdCurve', () => {
  it('ends exactly at the bet\'s held result, at the last line\'s settle time', () => {
    const s = { A: settle('A', 'no', 0, '2026-12-01T01:03:00Z'), B: settle('B', 'yes', 1, '2026-12-01T01:10:00Z') }
    const bet = twoLineBet(s)
    const path = hold([
      { ticker: 'A', points: [[sec(T0), 0.5, 0.52], [sec(T0 + 120_000), 0.2, 0.22]] },
      { ticker: 'B', points: [[sec(T0), 0.5, 0.52], [sec(T0 + 300_000), 0.7, 0.72]] },
    ])
    const c = holdCurve(bet, path, T0)
    const last = c.points[c.points.length - 1]
    expect(c.settled).toBe(true)
    expect(last.t).toBe(Date.parse('2026-12-01T01:10:00Z'))
    expect(last.v).toBeCloseTo(bet.heldPnl as number)
    // A paid $1 a contract (+50), B paid nothing for a NO (-50).
    expect(last.v).toBeCloseTo(0)
  })

  it('marks an open NO line to 100¢ minus the ask, and a YES line to the bid', () => {
    // After the drop A's ask is 22¢, so each of A's 100 NO contracts sells for 78¢: 78 - 50 = +28.
    const bet = eventBet(report([fell('A')]), {}, { ...opts, reactionSeconds: 60 })
    const c = holdCurve(bet, hold([{ ticker: 'A', points: [[sec(T0), 0.5, 0.52], [sec(T0 + 120_000), 0.2, 0.22]] }]), T0)
    expect(c.settled).toBe(false)
    expect(c.points[0].v).toBeCloseTo(200 * 0.48 - 100)
    expect(c.points[c.points.length - 1].v).toBeCloseTo(200 * 0.78 - 100)
    const up = eventBet(report([row({ ticker: 'U', delayHighSeconds: 60, postBid: 0.7, postAsk: 0.72, entries: [{ afterSeconds: 60, bid: 0.5, ask: 0.52, exact: false }] })]), {}, opts)
    const cu = holdCurve(up, hold([{ ticker: 'U', points: [[sec(T0), 0.5, 0.52], [sec(T0 + 60_000), 0.7, 0.72]] }]), T0)
    // YES bought at 52¢: 100/0.52 contracts; at the end the bid is 70¢.
    expect(cu.points[cu.points.length - 1].v).toBeCloseTo((100 / 0.52) * 0.7 - 100)
  })

  it('an early-settling YES line jumps to its $1 payout at its own settle time', () => {
    const up = (t: string) =>
      row({ ticker: t, delayHighSeconds: 60, postBid: 0.7, postAsk: 0.72, entries: [{ afterSeconds: 60, bid: 0.5, ask: 0.52, exact: false }] })
    const s = { U: settle('U', 'yes', 1, '2026-12-01T01:05:00Z') }
    const bet = eventBet(report([up('U')]), s, opts)
    const c = holdCurve(bet, hold([{ ticker: 'U', points: [[sec(T0), 0.5, 0.52], [sec(T0 + 60_000), 0.6, 0.62]] }]), T0)
    const at = (m: number) => c.points.find((p) => p.t === T0 + m * 60_000)!.v
    const contracts = 100 / 0.52
    expect(at(4)).toBeCloseTo(contracts * 0.6 - 100)
    expect(at(5)).toBeCloseTo(contracts * 1 - 100)
    expect(c.settles).toHaveLength(1)
    expect(c.settles[0].t).toBe(T0 + 5 * 60_000)
  })

  it('a scalar settle ends the curve at the fair price', () => {
    const bet = eventBet(report([fell('A')]), { A: settle('A', 'scalar', 0.48, '2026-12-01T01:30:00Z') }, opts)
    const c = holdCurve(bet, hold([{ ticker: 'A', points: [[sec(T0), 0.5, 0.52]] }]), T0)
    expect(c.points[c.points.length - 1].v).toBeCloseTo(200 * 0.52 - 100)
    expect(c.points[c.points.length - 1].v).toBeCloseTo(bet.heldPnl as number)
  })

  it('counts the cost before any price is known, then marks to the price until the next point', () => {
    const bet = eventBet(report([fell('A')]), { A: settle('A', 'no', 0, '2026-12-01T01:05:00Z') }, opts)
    // The first price arrives two minutes in. The backend carries an omitted side forward, so the web does not.
    const c = holdCurve(bet, hold([{ ticker: 'A', points: [[sec(T0 + 120_000), 0.4, 0.42], [sec(T0 + 180_000), 0.2, 0.42]] }]), T0)
    const at = (m: number) => c.points.find((p) => p.t === T0 + m * 60_000)!.v
    expect(at(0)).toBeCloseTo(0)
    expect(at(1)).toBeCloseTo(0)
    expect(at(2)).toBeCloseTo(200 * 0.58 - 100)
    expect(at(3)).toBeCloseTo(200 * 0.58 - 100)
    expect(at(4)).toBeCloseTo(200 * 0.58 - 100)
    expect(c.points[c.points.length - 1].v).toBeCloseTo(bet.heldPnl as number)
  })

  it('does not mark a pulled quote to the stale pre-pull price: that minute is left out (CR-03)', () => {
    // A NO line sells at 100¢ minus the ask. The ask was 52¢, is pulled at minute 2 (null after a number), back at 40¢.
    const bet = eventBet(report([fell('A')]), { A: settle('A', 'no', 0, '2026-12-01T01:06:00Z') }, opts)
    const c = holdCurve(
      bet,
      hold([{ ticker: 'A', points: [[sec(T0), 0.5, 0.52], [sec(T0 + 120_000), 0.2, null], [sec(T0 + 240_000), 0.2, 0.4]] }]),
      T0,
    )
    const ts = c.points.map((p) => (p.t - T0) / 60_000)
    expect(ts).toEqual([0, 1, 4, 5, 6])
    expect(c.pulledMinutes).toBe(2)
    // The run is one gap, from the last drawn minute to the next one.
    expect(c.gaps).toEqual([{ from: T0 + 60_000, to: T0 + 4 * 60_000, minutes: 2 }])
    // The pre-pull 52¢ would have read 200 x 0.48 - 100; no drawn minute is marked to anything from minute 2 or 3.
    expect(c.points.find((p) => p.t === T0 + 4 * 60_000)!.v).toBeCloseTo(200 * 0.6 - 100)
    expect(c.points[c.points.length - 1].v).toBeCloseTo(bet.heldPnl as number)
  })

  describe('pulled lines are weighed by stake', () => {
    const four = () => eventBet(report([fell('A'), fell('B'), fell('C'), fell('D')]), {}, opts)
    const live: Pts = [[sec(T0), 0.5, 0.52], [sec(T0 + 180_000), 0.2, 0.22]]
    const pulledPts: Pts = [[sec(T0), 0.5, 0.52], [sec(T0 + 120_000), 0.2, null], [sec(T0 + 240_000), 0.2, 0.4]]
    const path = (pulled: string[]) => hold(['A', 'B', 'C', 'D'].map((t) => ({ ticker: t, points: pulled.includes(t) ? pulledPts : live })))

    it('fewer than half the stake pulled: the minute draws, the pulled line at its last real quote, and says so', () => {
      const c = holdCurve(four(), path(['A']), T0)
      expect(c.pulledMinutes).toBe(0)
      expect(c.gaps).toEqual([])
      const p2 = c.points.find((p) => p.t === T0 + 2 * 60_000)!
      // A is held at its last real ask (52c), which is what every line still reads at minute 1 and 2.
      expect(p2.v).toBeCloseTo(c.points.find((p) => p.t === T0 + 60_000)!.v)
      expect(p2.stale).toEqual({ pulled: 1, of: 4 })
      expect(c.points[0].stale).toBeUndefined()
    })

    it('exactly half pulled still draws; more than half drops the minute and records the gap', () => {
      const half = holdCurve(four(), path(['A', 'B']), T0)
      expect(half.pulledMinutes).toBe(0)
      expect(half.points.find((p) => p.t === T0 + 2 * 60_000)!.stale).toEqual({ pulled: 2, of: 4 })
      const most = holdCurve(four(), path(['A', 'B', 'C']), T0)
      expect(most.pulledMinutes).toBe(2)
      expect(most.points.map((p) => (p.t - T0) / 60_000)).toEqual([0, 1, 4])
      expect(most.gaps).toEqual([{ from: T0 + 60_000, to: T0 + 4 * 60_000, minutes: 2 }])
    })
  })

  it('a side that was never quoted is "no price yet" (cost), not a pull', () => {
    const bet = eventBet(report([fell('A')]), { A: settle('A', 'no', 0, '2026-12-01T01:03:00Z') }, opts)
    const c = holdCurve(bet, hold([{ ticker: 'A', points: [[sec(T0), 0.2, null], [sec(T0 + 120_000), 0.2, 0.3]] }]), T0)
    expect(c.pulledMinutes).toBe(0)
    expect(c.points[0].v).toBeCloseTo(0)
  })

  it('the paths own settlement ends the curve at the payout even when the settlements state has none (CR-04)', () => {
    const bet = eventBet(report([fell('A')]), {}, opts)
    expect(bet.heldPnl).toBeNull()
    const path = hold([{ ticker: 'A', points: [[sec(T0), 0.5, 0.52], [sec(T0 + 60_000), 0.4, 0.42]], value: 0, result: 'no', settledAt: '2026-12-01T01:04:00Z' }])
    const c = holdCurve(bet, path, T0)
    expect(c.settled).toBe(true)
    expect(c.points[c.points.length - 1].t).toBe(Date.parse('2026-12-01T01:04:00Z'))
    // A NO bet on a line that paid YES-value 0: each of the 200 contracts pays $1.
    expect(c.points[c.points.length - 1].v).toBeCloseTo(200 - 100)
    expect(c.settles[0].result).toBe('no')
  })

  it('a bet whose every line settled before the buy is two points at the result, not an empty curve (CR-07)', () => {
    const bet = eventBet(report([fell('A')]), { A: settle('A', 'no', 0, '2026-12-01T00:59:00Z') }, opts)
    const c = holdCurve(bet, hold([{ ticker: 'A', points: [] }]), T0)
    expect(c.settledBeforeBuy).toBe(true)
    expect(c.points).toHaveLength(2)
    expect(c.points[0].v).toBeCloseTo(bet.heldPnl as number)
    expect(c.points[1].v).toBeCloseTo(bet.heldPnl as number)
  })

  it('a line that settled before the buy takes its payout from the start and has no mark left of the plot (CR-07)', () => {
    const s = { A: settle('A', 'no', 0, '2026-12-01T00:59:00Z'), B: settle('B', 'no', 0, '2026-12-01T01:05:00Z') }
    const bet = twoLineBet(s)
    const c = holdCurve(bet, hold([{ ticker: 'A', points: [] }, { ticker: 'B', points: [[sec(T0), 0.5, 0.52]] }]), T0)
    expect(c.settles.map((m) => m.ticker)).toEqual(['B'])
    expect(c.settles.every((m) => m.t >= T0)).toBe(true)
    // A already paid +$50 at the start; B is marked to 48¢ a contract (100 x 0.48 - 50 = -2).
    expect(c.points[0].v).toBeCloseTo(48)
    expect(c.points[c.points.length - 1].v).toBeCloseTo(bet.heldPnl as number)
  })

  it('a line with no prices at all counts its cost, so it adds nothing, and is reported', () => {
    const bet = twoLineBet({ A: settle('A', 'no', 0, '2026-12-01T01:05:00Z'), B: settle('B', 'no', 0, '2026-12-01T01:05:00Z') })
    const c = holdCurve(bet, hold([{ ticker: 'A', points: [[sec(T0), 0.5, 0.52]] }]), T0)
    expect(c.linesWithoutPrices).toBe(1)
    expect(c.points[0].v).toBeLessThan(0)
    expect(c.points[c.points.length - 1].v).toBeCloseTo(bet.heldPnl as number)
  })
})

describe('runningTotal', () => {
  const settledBet = (ticker: string, value: number, at: string) =>
    eventBet(report([fell(ticker)]), { [ticker]: settle(ticker, value === 0 ? 'no' : 'yes', value, at) }, opts)
  const input = (id: number, bet: ReturnType<typeof eventBet>, buyAtMs = T0) => ({ id, label: `P${id}`, buyAtMs, bet })

  it('steps at each bet\'s settle time in time order, starting at $0 at the first buy', () => {
    const late = settledBet('A', 0, '2026-12-01T05:00:00Z') // wins +100
    const early = settledBet('B', 1, '2026-12-01T03:00:00Z') // loses -100
    const win2 = settledBet('C', 0, '2026-12-01T04:00:00Z') // wins +100
    const r = runningTotal([input(1, late), input(2, early, T0 + 60_000), input(3, win2)])
    expect(r.steps.map((s) => s.id)).toEqual([null, 2, 3, 1])
    expect(r.steps.map((s) => Math.round(s.total))).toEqual([0, -100, 0, 100])
    expect(r.steps[0].t).toBe(T0)
    expect(r.left).toBe(0)
  })

  it('its last total equals the night\'s held total, and an unsettled bet is counted as left out', () => {
    const a = settledBet('A', 0, '2026-12-01T03:00:00Z')
    const b = settledBet('B', 1, '2026-12-01T04:00:00Z')
    const waiting = eventBet(report([fell('W')]), {}, opts)
    const r = runningTotal([input(1, a), input(2, b), input(3, waiting)])
    const night = nightBets([a, b, waiting])
    expect(r.steps[r.steps.length - 1].total).toBeCloseTo(night.heldPnl)
    expect(r.left).toBe(1)
    expect(r.steps.length - 1 + r.left).toBe(night.bets)
  })

  it('a settled bet with no settle time is counted apart from the ones still waiting (CR-06)', () => {
    const a = settledBet('A', 0, '2026-12-01T03:00:00Z')
    const noTime = eventBet(report([fell('N')]), { N: { ...settle('N', 'yes', 1), settledAt: null, closeTime: null } }, opts)
    expect(noTime.heldPnl).not.toBeNull()
    expect(noTime.settledAtMs).toBeNull()
    const waiting = eventBet(report([fell('W')]), {}, opts)
    const r = runningTotal([input(1, a), input(2, noTime), input(3, waiting)])
    expect(r.left).toBe(1)
    expect(r.settledNoTime).toBe(1)
    expect(r.steps.length - 1 + r.left + r.settledNoTime).toBe(nightBets([a, noTime, waiting]).bets)
  })

  it('has no steps until something has settled', () => {
    const r = runningTotal([input(1, eventBet(report([fell('A')]), {}, opts))])
    expect(r.steps).toEqual([])
    expect(r.left).toBe(1)
  })
})

describe('tickersToSettle (CR-01)', () => {
  it('asks about a report built while its window was open, skips finalized lines and unread rows, once each, sorted', () => {
    const open = { ...report([row({ ticker: 'B' }), row({ ticker: 'A' }), row({ ticker: 'P', problem: 'no candles' }), row({ ticker: 'Q', preBid: null, preAsk: null })]), windowClosed: false } as KalshiReport
    const other = report([row({ ticker: 'A' }), row({ ticker: 'DONE' })])
    const done = { DONE: settle('DONE', 'no', 0) }
    expect(tickersToSettle([open, other, null, undefined], done)).toEqual(['A', 'B'])
  })
})

describe('heldHero: the lead number, tone and label (design review)', () => {
  const night = (o: Partial<ReturnType<typeof nightBets>>) => ({ ...nightBets([]), ...o })
  it('nothing settled yet: "–", no tone, and the label says none of the bets are in', () => {
    const h = heldHero(night({ bets: 12, heldPending: 12 }))
    expect(h.settled).toBe(false)
    expect(h.tone).toBeNull()
    expect(h.label).toBe('held, 0 of 12 bets settled')
  })
  it('a settled $0 is not a win; a cent-rounded win or loss is toned', () => {
    expect(heldHero(night({ bets: 2, heldEvents: 2, heldPnl: 0.004 })).tone).toBeNull()
    expect(heldHero(night({ bets: 2, heldEvents: 2, heldPnl: 5 })).tone).toBe('won')
    expect(heldHero(night({ bets: 2, heldEvents: 2, heldPnl: -5 })).tone).toBe('lost')
  })
  it('the label counts the same bets as the pill: 7 of 12 settled with 5 waiting', () => {
    const h = heldHero(night({ bets: 12, heldEvents: 7, heldPending: 5, heldPnl: -84.2 }))
    expect(h.label).toBe('held, 7 of 12 bets settled')
    expect(heldHero(night({ bets: 12, heldEvents: 12, heldPnl: -84.2 })).label).toBe('held until Kalshi settled')
  })
})
