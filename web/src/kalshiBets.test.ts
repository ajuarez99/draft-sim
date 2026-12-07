import { describe, expect, it } from 'vitest'
import type { KalshiMarketRow, KalshiReport, KalshiSettlement } from './api'
import { eventBet, nightBets, pnlKind, sideOf, tradeFee } from './kalshiBets'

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
  it('a NO bought at the stale bid and sold after the drop makes money', () => {
    // NO costs 1 - 0.50 = 0.50 at the stale quote; after the drop it sells for 1 - 0.22 = 0.78.
    const b = eventBet(report([fell('A')]), {}, opts)
    expect(b.side).toBe('no')
    expect(b.lines[0].price).toBeCloseTo(0.5)
    expect(b.lines[0].contracts).toBeCloseTo(200)
    expect(b.soldPnl).toBeCloseTo(200 * 0.78 - 100)
  })

  it('reacting after the market already moved earns less than reacting before it', () => {
    const early = eventBet(report([fell('A')]), {}, opts).soldPnl ?? 0
    const late = eventBet(report([fell('A', { bid: 0.2, ask: 0.22 })]), {}, opts).soldPnl ?? 0
    expect(early).toBeGreaterThan(late)
    // Late, you pay 80¢ for a NO that sells for 78¢: a small loss.
    expect(late).toBeLessThan(0)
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
      A: { ticker: 'A', status: 'finalized', result: 'no', value: 0 },
      B: { ticker: 'B', status: 'finalized', result: 'scalar', value: 0.48 },
    }
    const b = eventBet(report([fell('A'), fell('B')]), s, opts)
    // A: NO pays 1.00 on 100 contracts for a $50 slice; B: NO pays 0.52.
    expect(b.lines[0].heldPnl).toBeCloseTo(100 * 1 - 50)
    expect(b.lines[1].heldPnl).toBeCloseTo(100 * 0.52 - 50)
    expect(b.linesScalar).toBe(1)
  })

  it('takes a fee off each trade, so the same bet nets less with fees', () => {
    const free = eventBet(report([fell('A')]), {}, opts).soldPnl ?? 0
    const fees = eventBet(report([fell('A')]), {}, { ...opts, feeRate: 0.07 }).soldPnl ?? 0
    expect(fees).toBeLessThan(free)
    // 0.07 × 0.5 × 0.5 × 200 = 3.50 in, 0.07 × 0.78 × 0.22 × 200 = 2.4024 -> 2.41 out.
    expect(free - fees).toBeCloseTo(3.5 + 2.41)
  })
})

describe('tradeFee', () => {
  it('rounds up to the cent but not an exact cent', () => {
    expect(tradeFee(0.07, 0.5, 100)).toBe(1.75)
    expect(tradeFee(0.07, 0.5, 1)).toBe(0.02)
  })
})

describe('nightBets', () => {
  it('counts only fully sold and fully settled events in the totals', () => {
    const settled: Record<string, KalshiSettlement> = { A: { ticker: 'A', status: 'finalized', result: 'no', value: 0 } }
    const one = eventBet(report([fell('A')]), settled, opts)
    const two = eventBet(report([fell('B')]), {}, opts)
    const none = eventBet(report([row({ ticker: 'C' })]), {}, opts)
    const n = nightBets([one, two, none])
    expect(n.bets).toBe(2)
    expect(n.noSide).toBe(1)
    expect(n.soldEvents).toBe(2)
    expect(n.heldEvents).toBe(1)
    expect(n.heldPending).toBe(1)
    expect(n.heldWins).toBe(1)
  })
})

describe('nightBets record', () => {
  it('won + lost + even equals soldEvents', () => {
    const win = eventBet(report([fell('A')]), {}, opts)
    // NO bought at 0.50, and the line later quoted 0.40 / 0.42: sells for 0.58 -> a gain of 16. Make a loss instead.
    const loss = eventBet(report([{ ...fell('B'), exitBid: 0.7, exitAsk: 0.72 }]), {}, opts)
    const even = eventBet(report([{ ...fell('C'), exitBid: 0.48, exitAsk: 0.5 }]), {}, opts)
    const open = eventBet(report([{ ...fell('D'), exitAfterSeconds: null }]), {}, opts)
    const n = nightBets([win, loss, even, open])
    expect(win.soldPnl).toBeGreaterThan(0)
    expect(loss.soldPnl).toBeLessThan(0)
    expect(even.soldPnl).toBe(0)
    expect(n.soldWins).toBe(1)
    expect(n.soldLosses).toBe(1)
    expect(n.soldEven).toBe(1)
    expect(n.soldWins + n.soldLosses + n.soldEven).toBe(n.soldEvents)
    expect(n.bets - n.soldEvents).toBe(1)
  })
})

describe('selling at the window end', () => {
  it('a line with nothing to sell into rides to settlement instead of dropping out', () => {
    const settled: Record<string, KalshiSettlement> = { A: { ticker: 'A', status: 'finalized', result: 'no', value: 0 } }
    const unsellable = { ...fell('A'), exitAsk: null }
    const b = eventBet(report([unsellable]), settled, opts)
    expect(b.lines[0].soldPnl).toBeNull()
    expect(b.lines[0].rode).toBe(true)
    expect(b.soldPnl).toBeCloseTo(200 * 1 - 100)
    expect(nightBets([b]).soldEvents).toBe(1)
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
    const b = { ...eventBet(report([fell('A')]), {}, opts), soldPnl: dust, linesSold: 1 }
    const n = nightBets([b])
    expect(n.soldEven).toBe(1)
    expect(n.soldWins).toBe(0)
  })
})
