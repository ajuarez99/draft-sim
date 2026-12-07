import type { KalshiMarketRow, KalshiReport, KalshiSettlement } from './api'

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
 *  - Two endings: sold at the window's end into the bid, or held until Kalshi settled the market. A line with nothing
 *    to sell into at the window's end rides to settlement in the first ending too.
 *  - Fees: `feeRate` × p × (1 − p) per contract on each trade (none at settlement), rounded up to the cent per trade.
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
  /** Price one contract sold for at the window's end; null when nothing to sell into (or the window is still open). */
  soldAt: number | null
  /** Profit after both fees, or null when it couldn't be sold. */
  soldPnl: number | null
  /** What one contract paid at settlement; null until Kalshi settles it. */
  settledAt: number | null
  /** Kalshi's result: 'yes', 'no', or 'scalar' (the player didn't play, so it settled at a "fair price"). */
  result: string | null
  heldPnl: number | null
  /**
   * The "sell after the window" ending as a person would live it: the sale, or, when there was nothing to sell into at
   * the window's end, the line rides to settlement (`rode`). Null until one of the two is known.
   */
  exitPnl: number | null
  rode: boolean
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
  /** The sell-at-the-window's-end ending: sales, plus unsellable lines riding to settlement. Null when no line is known. */
  soldPnl: number | null
  /** Lines with a known sell-ending (sold, or rode and settled). */
  linesSold: number
  /** Lines that couldn't be sold at the window's end and rode to settlement instead. */
  linesRode: number
  heldPnl: number | null
  linesSettled: number
  /** Lines that settled at a fair price because the player didn't play. */
  linesScalar: number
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
    soldPnl: null,
    linesSold: 0,
    linesRode: 0,
    heldPnl: null,
    linesSettled: 0,
    linesScalar: 0,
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
    const exitPrice = r.exitAfterSeconds == null ? null : side === 'yes' ? r.exitBid : r.exitAsk == null ? null : 1 - r.exitAsk
    const soldAt = exitPrice != null && exitPrice > 0 ? exitPrice : null
    const soldPnl = soldAt == null ? null : contracts * soldAt - tradeFee(opts.feeRate, soldAt, contracts) - slice - entryFee
    const s = settlements[r.ticker]
    const yesValue = s && s.value != null ? s.value : null
    const settledAt = yesValue == null ? null : side === 'yes' ? yesValue : 1 - yesValue
    const heldPnl = settledAt == null ? null : contracts * settledAt - slice - entryFee
    // Nothing to sell into once the window closed: you'd keep the contracts, so the line ends at settlement.
    const rode = soldPnl == null && r.exitAfterSeconds != null
    const exitPnl = soldPnl ?? (rode ? heldPnl : null)
    return {
      ticker: r.ticker,
      label: r.label,
      series: r.series,
      price,
      contracts,
      stake: slice,
      entryFee,
      exact,
      soldAt,
      soldPnl,
      settledAt,
      result: s && s.value != null ? s.result : null,
      heldPnl,
      exitPnl,
      rode,
    }
  })
  const sold = lines.filter((l) => l.exitPnl != null)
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
    soldPnl: sold.length ? sold.reduce((a, l) => a + (l.exitPnl ?? 0), 0) : null,
    linesSold: sold.length,
    linesRode: lines.filter((l) => l.rode).length,
    heldPnl: held.length ? held.reduce((a, l) => a + (l.heldPnl ?? 0), 0) : null,
    linesSettled: held.length,
    linesScalar: held.filter((l) => l.result === 'scalar').length,
  }
}

export type NightBets = {
  /** Analyzed events, and how many of them got a bet. */
  events: number
  bets: number
  staked: number
  /** Events whose every line has a known sell-ending (sold, or rode to settlement), and their total. Partial events are left out so the total is like for like. */
  soldEvents: number
  soldPnl: number
  soldWins: number
  /** soldWins + soldLosses + soldEven === soldEvents. A sale that returned exactly the stake is even. */
  soldLosses: number
  soldEven: number
  /** Events whose every line has settled, and their total. */
  heldEvents: number
  heldPnl: number
  heldWins: number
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
    soldEvents: 0,
    soldPnl: 0,
    soldWins: 0,
    soldLosses: 0,
    soldEven: 0,
    heldEvents: 0,
    heldPnl: 0,
    heldWins: 0,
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
    if (b.soldPnl != null && b.linesSold === b.lines.length) {
      out.soldEvents++
      out.soldPnl += b.soldPnl
      const k = pnlKind(b.soldPnl)
      if (k === 'won') out.soldWins++
      else if (k === 'lost') out.soldLosses++
      else out.soldEven++
    }
    if (b.heldPnl != null && b.linesSettled === b.lines.length) {
      out.heldEvents++
      out.heldPnl += b.heldPnl
      if (pnlKind(b.heldPnl) === 'won') out.heldWins++
    } else {
      out.heldPending++
    }
  }
  return out
}

export const REACTIONS = [30, 60, 120, 300] as const

export const reactionText = (s: number) => (s < 60 ? `${s} seconds` : s === 60 ? '1 minute' : `${s / 60} minutes`)
