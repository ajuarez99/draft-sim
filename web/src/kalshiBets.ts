import type { KalshiHoldPath, KalshiMarketRow, KalshiReport, KalshiSettlement } from './api'

/**
 * What-if bets for the Kalshi page: "if we had bet right after this news, how would we have done?" Pure math over a
 * report's rows and Kalshi's settlements, so the tests can pin it exactly.
 *
 * The bet, per news event:
 *  - Side: the way the player's markets moved after the news (most moved down -> buy NO on every line, most up -> buy
 *    YES). That stands in for reading the news yourself, so it is hindsight about the DIRECTION only, not the size.
 *  - Lines: every one of the event's markets that had a quote before the news, not only the ones that later moved
 *    (picking only those would be hindsight too).
 *  - Entry: `reaction` seconds after the news, at the price then (the worst price in that minute, from candles).
 *  - Stake: split evenly across the lines. Contracts may be fractional; real orders are whole contracts.
 *  - One ending: held until Kalshi settles the market (claude/kalshi-hold-to-settlement.md). The 30-minute sale is gone.
 *  - Fees: `feeRate` × p × (1 − p) per contract on the buy (none at settlement), rounded up to the cent.
 */

export type Side = 'yes' | 'no'

export type LineBet = {
  ticker: string
  label: string
  series: string
  /** What one contract cost: the ask for YES, 100¢ minus the bid for NO. */
  price: number
  contracts: number
  stake: number
  entryFee: number
  exact: boolean
  /** What one contract paid at settlement; null until Kalshi settles it. */
  settledAt: number | null
  /** When Kalshi settled the line (epoch ms; its close time when it sent no settlement time); null until settled. */
  settledAtMs: number | null
  /** Kalshi's result: 'yes', 'no', or 'scalar' (the player didn't play, so it settled at a "fair price"). */
  result: string | null
  heldPnl: number | null
}

export type EventBet = {
  /** null: no bet (no clear direction, or `skipped`). */
  side: Side | null
  /** Why the event got no bet although it might have had a side (no player named, same player's bet still open). */
  skipped: string | null
  /** Markets that moved up / down by their midpoint, which decided the side. */
  up: number
  down: number
  lines: LineBet[]
  /** Lines with a quote before the news but no offer to buy at the reaction time. */
  noOffer: number
  /** The reaction time hasn't come yet, or the report predates entry prices: no entry quote at all. */
  noEntry: number
  staked: number
  heldPnl: number | null
  linesSettled: number
  /** Lines that settled at a fair price because the player didn't play. */
  linesScalar: number
  /** When the last line settled (epoch ms), once every line has; null until then. The bet is settled at that moment. */
  settledAtMs: number | null
}

/**
 * Won, lost or even, decided on the cent-rounded value: lines worth +0.1, +0.2, -0.3 sum to 5.6e-17 in floats and print
 * as $0.00, so that is even, not won. The one place every count and badge asks (CR-06).
 */
export function pnlKind(pnl: number): 'won' | 'lost' | 'even' {
  const c = Math.round(pnl * 100)
  return c > 0 ? 'won' : c < 0 ? 'lost' : 'even'
}

const mid = (bid: number | null, ask: number | null) => (bid != null && ask != null ? (bid + ask) / 2 : null)

/** Kalshi-style fee for one trade: rate × p × (1 − p) per contract, rounded up to the cent. */
export function tradeFee(rate: number, price: number, contracts: number): number {
  const raw = rate * price * (1 - price) * contracts
  // The 1e-9 keeps float noise (0.1 + 0.2 style) from rounding an exact cent up to the next one.
  return Math.ceil(raw * 100 - 1e-9) / 100
}

/** The side the news pointed to, read from which way the moved markets' midpoints went. */
export function sideOf(rows: KalshiMarketRow[]): { side: Side | null; up: number; down: number } {
  let up = 0
  let down = 0
  for (const r of rows) {
    if (r.problem || r.delayHighSeconds == null) continue
    const before = mid(r.preBid, r.preAsk)
    const after = mid(r.postBid, r.postAsk)
    if (before == null || after == null || after === before) continue
    if (after > before) up++
    else down++
  }
  return { side: up > down ? 'yes' : down > up ? 'no' : null, up, down }
}

export function eventBet(
  report: KalshiReport,
  settlements: Record<string, KalshiSettlement>,
  opts: { stake: number; reactionSeconds: number; feeRate: number; skip?: string | null },
): EventBet {
  const read = sideOf(report.rows)
  const side = opts.skip ? null : read.side
  const { up, down } = read
  const empty: EventBet = {
    side,
    skipped: opts.skip ?? null,
    up,
    down,
    lines: [],
    noOffer: 0,
    noEntry: 0,
    staked: 0,
    heldPnl: null,
    linesSettled: 0,
    linesScalar: 0,
    settledAtMs: null,
  }
  if (!side) return empty

  // Every market with a quote before the news is a line; it then needs an offer at the reaction time.
  const quoted = report.rows.filter((r) => !r.problem && (r.preBid != null || r.preAsk != null))
  let noOffer = 0
  let noEntry = 0
  const buyable: { r: KalshiMarketRow; price: number; exact: boolean }[] = []
  for (const r of quoted) {
    const e = (r.entries ?? []).find((q) => q.afterSeconds === opts.reactionSeconds)
    if (!e) {
      noEntry++
      continue
    }
    const price = side === 'yes' ? e.ask : e.bid == null ? null : 1 - e.bid
    if (price == null || price <= 0 || price >= 1) {
      noOffer++
      continue
    }
    buyable.push({ r, price, exact: e.exact })
  }
  if (buyable.length === 0) return { ...empty, noOffer, noEntry }

  const slice = opts.stake / buyable.length
  const lines: LineBet[] = buyable.map(({ r, price, exact }) => {
    const contracts = slice / price
    const entryFee = tradeFee(opts.feeRate, price, contracts)
    const s = settlements[r.ticker]
    const yesValue = s && s.value != null ? s.value : null
    const settledAt = yesValue == null ? null : side === 'yes' ? yesValue : 1 - yesValue
    const heldPnl = settledAt == null ? null : contracts * settledAt - slice - entryFee
    const t = s && s.value != null ? (s.settledAt ?? s.closeTime) : null
    const settledAtMs = t == null ? null : Date.parse(t)
    return {
      ticker: r.ticker,
      label: r.label,
      series: r.series,
      price,
      contracts,
      stake: slice,
      entryFee,
      exact,
      settledAt,
      settledAtMs: settledAtMs == null || Number.isNaN(settledAtMs) ? null : settledAtMs,
      result: s && s.value != null ? s.result : null,
      heldPnl,
    }
  })
  const held = lines.filter((l) => l.heldPnl != null)
  return {
    side,
    skipped: null,
    up,
    down,
    lines,
    noOffer,
    noEntry,
    staked: opts.stake,
    heldPnl: held.length ? held.reduce((a, l) => a + (l.heldPnl ?? 0), 0) : null,
    linesSettled: held.length,
    linesScalar: held.filter((l) => l.result === 'scalar').length,
    settledAtMs: settledAtOf(lines),
  }
}

/** When a bet settled: the latest of its lines' settle times, and only once every line has one. */
function settledAtOf(lines: LineBet[]): number | null {
  if (lines.length === 0 || lines.some((l) => l.settledAtMs == null)) return null
  return Math.max(...lines.map((l) => l.settledAtMs as number))
}

export type NightBets = {
  /** Analyzed events, and how many of them got a bet. */
  events: number
  bets: number
  staked: number
  /** Events whose every line has settled, and their total. */
  heldEvents: number
  heldPnl: number
  heldWins: number
  /** heldWins + heldLosses + heldEven === heldEvents. A bet that returned exactly its stake plus fees is even. */
  heldLosses: number
  heldEven: number
  /** Events still waiting on Kalshi to settle at least one line. */
  heldPending: number
  /** Events skipped for no clear direction. */
  noSide: number
  /** Events skipped for another reason (see EventBet.skipped). */
  skipped: number
}

export function nightBets(bets: EventBet[]): NightBets {
  const out: NightBets = {
    events: bets.length,
    bets: 0,
    staked: 0,
    heldEvents: 0,
    heldPnl: 0,
    heldWins: 0,
    heldLosses: 0,
    heldEven: 0,
    heldPending: 0,
    noSide: 0,
    skipped: 0,
  }
  for (const b of bets) {
    if (b.skipped) {
      out.skipped++
      continue
    }
    if (!b.side) {
      out.noSide++
      continue
    }
    if (b.lines.length === 0) continue
    out.bets++
    out.staked += b.staked
    if (b.heldPnl != null && b.linesSettled === b.lines.length) {
      out.heldEvents++
      out.heldPnl += b.heldPnl
      const k = pnlKind(b.heldPnl)
      if (k === 'won') out.heldWins++
      else if (k === 'lost') out.heldLosses++
      else out.heldEven++
    } else {
      out.heldPending++
    }
  }
  return out
}

/**
 * The night's lead number, its tone and its label, from one source so they cannot disagree. "–" and $0 are not wins, so
 * the tone is `null` until something has settled and then follows the cent-rounded kind; with bets still waiting the
 * label says how many of the night's bets the number covers.
 */
export function heldHero(n: NightBets): { settled: boolean; tone: 'won' | 'lost' | null; label: string } {
  const k = pnlKind(n.heldPnl)
  return {
    settled: n.heldEvents > 0,
    tone: n.heldEvents > 0 && k !== 'even' ? k : null,
    label: n.heldPending > 0 ? `held, ${n.heldEvents} of ${n.bets} bets settled` : 'held until Kalshi settled',
  }
}

/**
 * The lines to ask Kalshi about: every analysed row with a quote that is not already finalized. Not gated on the report's
 * window: a held bet needs the entry prices and the settlement, not the window's end (CR-01).
 */
export function tickersToSettle(reports: (KalshiReport | null | undefined)[], settlements: Record<string, KalshiSettlement>): string[] {
  const out = new Set<string>()
  for (const r of reports) {
    if (!r) continue
    for (const x of r.rows) if (!x.problem && (x.preBid != null || x.preAsk != null)) out.add(x.ticker)
  }
  return [...out].filter((t) => settlements[t]?.status !== 'finalized').sort()
}

export const REACTIONS = [30, 60, 120, 300] as const

export const reactionText = (s: number) => (s < 60 ? `${s} seconds` : s === 60 ? '1 minute' : `${s / 60} minutes`)

// ---- Money over time (claude/kalshi-hold-to-settlement.md) ----------------------------------------------------------

/** One point of a profit-or-loss curve: epoch ms, and dollars after all fees paid so far. */
export type MoneyPoint = {
  t: number
  v: number
  /** Some lines had no quote this minute and are valued at their last real quote (fewer than half the stake). */
  stale?: { pulled: number; of: number }
}

/** A run of minutes left out of the curve (no quote to sell into): the line breaks between `from` and `to`, both drawn points. */
export type MoneyGap = { from: number; to: number; minutes: number }

export type HoldCurve = {
  points: MoneyPoint[]
  /** Where each line settled, for the marks on the curve. `v` is the curve's value then (the last drawn point at or before it). */
  settles: { t: number; v: number; ticker: string; label: string; result: string | null; payout: number; settledLines: number }[]
  /** Every line has settled, so the last point is the bet's held result. */
  settled: boolean
  /** Lines that had settled before the buy (they have no mark on the curve). */
  settledAtBuy: number
  /** Every line had already settled before the buy (news logged late): two points at the held result, no ride. */
  settledBeforeBuy: boolean
  /** Lines the path had no prices for at all: they count their entry cost (contribution 0) until they settle. */
  linesWithoutPrices: number
  /** Minutes left out because a line was pulled (no quote after having had one): there was nothing to sell into. */
  pulledMinutes: number
  /** The runs of left-out minutes, for breaking the line and shading the gap. */
  gaps: MoneyGap[]
}

/**
 * What the held bet was worth at each minute, from the buy until Kalshi settled it: each line is marked to what it would
 * sell for (YES: the bid; NO: 100¢ minus the ask), and once a line has settled, to its payout. Entry fees are paid, no
 * exit fee: the curve is "what it is worth now", not a sale.
 *
 * Prices: the path's null side means "no real quote then". Before a line's first quote it counts its entry cost (adds
 * nothing). After one, a null is a PULLED quote (the market makers left, as they do in the news minute): the line has no
 * sell price. A minute is left out (a gap in the line) only when pulled lines make up MORE THAN HALF the stake; with
 * fewer, each pulled line is valued at its last real quote and the point says so (`stale`). Amended after live check
 * 2026-12-08: one pulled line out of ~19 used to drop the whole minute. The buy minute always
 * draws, counting a pulled line at cost. A line stops at its own settle time (a prop closes the moment the player reaches
 * the line); the path's own `value` and `settledAt` (read with the prices) win over the settlements state, which a 30 s
 * poll fills (CR-04). The last point of a settled bet equals `bet.heldPnl`.
 */
export function holdCurve(bet: EventBet, path: KalshiHoldPath, entryAtMs: number): HoldCurve {
  const byTicker = new Map(path.lines.map((l) => [l.ticker, l]))
  type Prices = { ts: number[]; bid: (number | null)[]; ask: (number | null)[]; bidSeen: boolean[]; askSeen: boolean[] }
  const prices = new Map<string, Prices>()
  let withoutPrices = 0
  for (const l of bet.lines) {
    const src = byTicker.get(l.ticker)
    const p: Prices = { ts: [], bid: [], ask: [], bidSeen: [], askSeen: [] }
    let bs = false
    let as = false
    for (const [t, b, a] of src?.points ?? []) {
      // "Seen" is whether this side had a real quote before this minute: a null after one is a pull, not "not yet".
      p.bidSeen.push(bs)
      p.askSeen.push(as)
      bs = bs || b != null
      as = as || a != null
      p.ts.push(t * 1000)
      p.bid.push(b)
      p.ask.push(a)
    }
    prices.set(l.ticker, p)
    if (!bs && !as) withoutPrices++
  }

  // Each line's settlement: the path's own when it has one, else the bet's (from the settlements state).
  const eff = new Map<string, { at: number; payout: number }>()
  for (const l of bet.lines) {
    const src = byTicker.get(l.ticker)
    const ts = src && src.value != null ? Date.parse(src.settledAt ?? src.closeTime ?? '') : NaN
    if (src && src.value != null && !Number.isNaN(ts)) {
      eff.set(l.ticker, { at: ts, payout: bet.side === 'yes' ? src.value : 1 - src.value })
    } else if (l.settledAtMs != null && l.settledAt != null) {
      eff.set(l.ticker, { at: l.settledAtMs, payout: l.settledAt })
    }
  }
  const settledMs = [...eff.values()].map((e) => e.at)
  const settled = bet.lines.length > 0 && eff.size === bet.lines.length
  const cost = bet.lines.reduce((a, l) => a + l.stake + l.entryFee, 0)
  const settledAtBuy = [...eff.values()].filter((e) => e.at < entryAtMs).length
  const none = { points: [], settles: [], settled, settledAtBuy, settledBeforeBuy: false, linesWithoutPrices: withoutPrices, pulledMinutes: 0, gaps: [] as MoneyGap[] }
  if (bet.lines.length === 0) return none

  // An unsettled bet is drawn as far as the prices go.
  const lastPrice = Math.max(entryAtMs, ...[...prices.values()].map((p) => p.ts[p.ts.length - 1] ?? 0))
  const end = settled ? Math.max(...settledMs) : lastPrice
  if (end < entryAtMs) {
    // Every line settled before the buy: nothing to ride. Two points at the result, so the chart has a span.
    const v = bet.lines.reduce((a, l) => a + l.contracts * (eff.get(l.ticker)?.payout ?? 0), 0) - cost
    return {
      ...none,
      points: [
        { t: entryAtMs, v },
        { t: entryAtMs + 60_000, v },
      ],
      settledBeforeBuy: true,
    }
  }

  const times = new Set<number>([entryAtMs, end])
  for (let t = entryAtMs + 60_000; t < end; t += 60_000) times.add(t)
  for (const m of settledMs) if (m >= entryAtMs && m <= end) times.add(m)
  const grid = [...times].sort((a, b) => a - b)

  /** A line's value at t. `pulled` when it has no sell price then: `v` is then its last real quote's value (or cost if none). */
  const lineValue = (l: LineBet, t: number): { v: number; pulled: boolean } => {
    const e = eff.get(l.ticker)
    if (e && t >= e.at) return { v: l.contracts * e.payout, pulled: false }
    const p = prices.get(l.ticker)!
    // The last price at or before t.
    let lo = 0
    let hi = p.ts.length - 1
    let at = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (p.ts[mid] <= t) {
        at = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    const cost1 = l.stake + l.entryFee
    if (at < 0) return { v: cost1, pulled: false }
    const yes = bet.side === 'yes'
    const q = yes ? p.bid : p.ask
    const price = q[at]
    if (price != null) return { v: l.contracts * (yes ? price : 1 - price), pulled: false }
    if (!(yes ? p.bidSeen[at] : p.askSeen[at])) return { v: cost1, pulled: false }
    for (let j = at - 1; j >= 0; j--) {
      const last = q[j]
      if (last != null) return { v: l.contracts * (yes ? last : 1 - last), pulled: true }
    }
    return { v: cost1, pulled: true }
  }
  const points: MoneyPoint[] = []
  const gaps: MoneyGap[] = []
  let pulledMinutes = 0
  let run: { from: number; minutes: number } | null = null
  for (const t of grid) {
    let sum = 0
    let pulledLines = 0
    let pulledStake = 0
    for (const l of bet.lines) {
      const { v, pulled } = lineValue(l, t)
      sum += v
      // At the buy, a pulled line counts at cost: it is not a stale reading.
      if (pulled && t !== entryAtMs) {
        pulledLines++
        pulledStake += l.stake + l.entryFee
      }
    }
    if (pulledStake * 2 > cost) {
      // More than half the stake had nothing to sell into: no honest value for this minute.
      pulledMinutes++
      if (run) run.minutes++
      else run = { from: points[points.length - 1].t, minutes: 1 }
      continue
    }
    if (run) {
      gaps.push({ from: run.from, to: t, minutes: run.minutes })
      run = null
    }
    points.push(pulledLines > 0 ? { t, v: sum - cost, stale: { pulled: pulledLines, of: bet.lines.length } } : { t, v: sum - cost })
  }
  // A run still open at the end (an unsettled bet whose last minutes were pulled) reaches to the last minute read.
  if (run) gaps.push({ from: run.from, to: grid[grid.length - 1], minutes: run.minutes })
  const valueAt = (t: number) => {
    let v = points[0]?.v ?? 0
    for (const p of points) if (p.t <= t) v = p.v
    return v
  }
  const settles = bet.lines
    .filter((l) => eff.has(l.ticker))
    .sort((a, b) => (eff.get(a.ticker)!.at - eff.get(b.ticker)!.at) || a.ticker.localeCompare(b.ticker))
    .map((l, i) => ({ l, i, e: eff.get(l.ticker)! }))
    // A line that settled before the buy has no mark on a curve that starts at the buy.
    .filter(({ e }) => e.at >= entryAtMs)
    .map(({ l, i, e }) => ({
      t: e.at,
      v: valueAt(e.at),
      ticker: l.ticker,
      label: l.label,
      result: l.result ?? byTicker.get(l.ticker)?.result ?? null,
      payout: e.payout,
      settledLines: i + 1,
    }))
  return { points, settles, settled, settledAtBuy, settledBeforeBuy: false, linesWithoutPrices: withoutPrices, pulledMinutes, gaps }
}

export type RunningStep = { t: number; total: number; id: number | null; pnl: number; label: string }

/**
 * The night's running total of held results: $0 at the first buy, then a step at each bet's settle time, in time order.
 * Only settled bets are on it. `left` counts the bets still waiting; `settledNoTime` the settled ones whose settle time
 * Kalshi never sent (in the night's total, but with no place on a time axis), so
 * `steps - 1 + left + settledNoTime === night bets` (CR-06). `bets` carries each bet's own id, buy time and a tooltip label.
 */
export function runningTotal(bets: { id: number; label: string; buyAtMs: number; bet: EventBet }[]): {
  steps: RunningStep[]
  left: number
  settledNoTime: number
} {
  const real = bets.filter((b) => b.bet.side && !b.bet.skipped && b.bet.lines.length > 0)
  const settled = real.filter((b) => b.bet.heldPnl != null && b.bet.linesSettled === b.bet.lines.length)
  const done = settled
    .filter((b) => b.bet.settledAtMs != null)
    .sort((a, b) => (a.bet.settledAtMs as number) - (b.bet.settledAtMs as number) || a.id - b.id)
  const left = real.length - settled.length
  const settledNoTime = settled.length - done.length
  if (done.length === 0) return { steps: [], left, settledNoTime }
  const first = Math.min(...real.map((b) => b.buyAtMs))
  const steps: RunningStep[] = [{ t: first, total: 0, id: null, pnl: 0, label: '' }]
  let total = 0
  for (const b of done) {
    total += b.bet.heldPnl as number
    steps.push({ t: b.bet.settledAtMs as number, total, id: b.id, pnl: b.bet.heldPnl as number, label: b.label })
  }
  return { steps, left, settledNoTime }
}
