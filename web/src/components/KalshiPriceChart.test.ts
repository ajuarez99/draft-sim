import { describe, expect, it } from 'vitest'
import type { KalshiPricePoint } from '../api'
import { chartPoints, sideLabels } from './KalshiPriceChart'

const pt = (t: number, bid: number | null, ask: number | null): KalshiPricePoint => ({ t, bid, ask, bidLow: null, bidHigh: null, askLow: null, askHigh: null })

describe('chartPoints', () => {
  it('starts from the server\'s carried quote at -10 min, not the quote at the news', () => {
    // 40/45 held at -10 min and changed to 38/42 at -5 min; the quote at the news (0) is 38/42.
    const pts = chartPoints({ points: [pt(-600, 0.4, 0.45), pt(-300, 0.38, 0.42)], fromT: -600, preBid: 0.38, preAsk: 0.42 })
    expect(pts[0]).toEqual({ t: -600, bid: 0.4, ask: 0.45 }) // the old price was 45 cents, not 42
    expect(pts[1]).toEqual({ t: -300, bid: 0.38, ask: 0.42 })
    expect(pts).toHaveLength(2)
  })

  it('when nothing changed before the news, the quote at the news holds from the start', () => {
    const pts = chartPoints({ points: [pt(60, 0.3, 0.34)], fromT: -600, preBid: 0.4, preAsk: 0.44 })
    expect(pts[0]).toEqual({ t: -600, bid: 0.4, ask: 0.44 })
    expect(pts[1].t).toBe(60)
    expect(chartPoints({ points: [], fromT: -600, preBid: 0.4, preAsk: 0.44 })).toEqual([{ t: -600, bid: 0.4, ask: 0.44 }])
  })

  it('does not invent a quote before the first known one', () => {
    // The first change was 3 minutes before the news and nothing earlier is known: draw from it.
    const pts = chartPoints({ points: [pt(-180, 0.4, 0.44)], fromT: -600, preBid: 0.4, preAsk: 0.44 })
    expect(pts).toEqual([{ t: -180, bid: 0.4, ask: 0.44 }])
  })
})

describe('sideLabels', () => {
  it('says pulled only for a side that was quoted, and no bid/no ask for one that never was', () => {
    const labels = sideLabels({ points: [pt(60, null, 0.3), pt(120, 0.2, 0.3), pt(180, null, null)], preBid: null, preAsk: 0.3 })
    expect(labels[0]).toEqual({ bid: 'no bid', ask: '30¢' })
    expect(labels[1]).toEqual({ bid: '20¢', ask: '30¢' })
    expect(labels[2]).toEqual({ bid: 'pulled', ask: 'pulled' })
  })
})
