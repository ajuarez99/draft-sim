import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { getKalshiPrices, type KalshiMarketRow, type KalshiPriceSeries, type KalshiReport } from '../api'
import { cents, clock, qty } from '../kalshiNight'
import { niceTicks } from './StatScatter'

/**
 * One market's bid and ask around a news time (claude/kalshi-stale-watch.md, F4): the quote band, how long the old quote
 * held, and the trades that filled at it. Plain SVG like StatScatter. The band steps (a quote holds until the next
 * change); a missing candle is no change. The same numbers are in the table under the chart.
 */

const FALLBACK_W = 560
const MIN_W = 260
const MAX_W = 900
const M = { top: 22, right: 56, bottom: 30, left: 40 }

const SERIES_NAME: Record<string, string> = {
  KXNBAPTS: 'Points',
  KXNBAREB: 'Rebounds',
  KXNBAAST: 'Assists',
  KXNBA3PT: 'Threes',
  KXNBAPRA: 'Pts+Reb+Ast',
  KXNBASTL: 'Steals',
  KXNBABLK: 'Blocks',
}
const seriesName = (s: string) => SERIES_NAME[s] ?? s

/** The market to show first: most contracts filled at the old price, ties by the shortest hold. */
export function defaultMarket(rows: KalshiMarketRow[]): string | null {
  let best: KalshiMarketRow | null = null
  for (const r of rows) {
    if (!best) best = r
    else {
      const a = r.staleContracts ?? 0
      const b = best.staleContracts ?? 0
      if (a > b || (a === b && (r.delayHighSeconds ?? Infinity) < (best.delayHighSeconds ?? Infinity))) best = r
    }
  }
  return best?.ticker ?? null
}

const relLabel = (min: number) => (min === 0 ? 'news' : min < 0 ? `−${Math.abs(min)} min` : `+${min} min`)

function relClock(t: number) {
  const a = Math.abs(Math.round(t))
  return `${t < 0 ? '−' : '+'}${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}`
}

type Pt = { t: number; bid: number | null; ask: number | null }

/**
 * The quote steps the line is drawn from. The server's points already start with the quote in effect at `fromT` (a
 * carried lead point), so they are used as they come: starting from the quote at the news instead would draw a price
 * that did not hold in the first stretch. Only when nothing changed before the news (no point at or before it) is the
 * pre-news quote known to hold from `fromT`, so it is prepended then.
 */
export function chartPoints(s: Pick<KalshiPriceSeries, 'points' | 'fromT' | 'preBid' | 'preAsk'>): Pt[] {
  const pts: Pt[] = [...s.points].sort((a, b) => a.t - b.t).map((p) => ({ t: p.t, bid: p.bid, ask: p.ask }))
  if (pts.length === 0 || pts[0].t > 0) pts.unshift({ t: s.fromT, bid: s.preBid, ask: s.preAsk })
  return pts
}

/** "pulled" only for a side that had a price earlier in the series; a side never quoted is "no bid" / "no ask". */
export function sideLabels(s: Pick<KalshiPriceSeries, 'points' | 'preBid' | 'preAsk'>): { bid: string; ask: string }[] {
  let hadBid = s.preBid != null
  let hadAsk = s.preAsk != null
  return [...s.points]
    .sort((a, b) => a.t - b.t)
    .map((p) => {
      const out = {
        bid: p.bid != null ? cents(p.bid) : hadBid ? 'pulled' : 'no bid',
        ask: p.ask != null ? cents(p.ask) : hadAsk ? 'pulled' : 'no ask',
      }
      if (p.bid != null) hadBid = true
      if (p.ask != null) hadAsk = true
      return out
    })
}

export default function KalshiPriceChart({
  token,
  newsId,
  report,
  rows,
  selected,
  onSelect,
}: {
  token: string
  newsId: number
  report: KalshiReport
  /** The report's moved rows. */
  rows: KalshiMarketRow[]
  selected: string | null
  onSelect: (ticker: string) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const cache = useRef<Map<string, KalshiPriceSeries>>(new Map())
  const patternId = useId().replace(/:/g, '')
  const [w, setW] = useState(FALLBACK_W)
  const [state, setState] = useState<{ key: string; data: KalshiPriceSeries | null; error: string | null; loading: boolean }>({
    key: '',
    data: null,
    error: null,
    loading: false,
  })
  const [retry, setRetry] = useState(0)
  const [tipTrade, setTipTrade] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => {
      const cw = el.clientWidth
      if (cw > 0) setW(Math.min(MAX_W, Math.max(MIN_W, cw)))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const key = selected ? `${newsId}|${selected}|${report.threshold}|${report.windowMinutes}` : ''
  useEffect(() => {
    if (!selected) return
    const hit = cache.current.get(key)
    if (hit) {
      setState({ key, data: hit, error: null, loading: false })
      return
    }
    const ctl = new AbortController()
    setState({ key, data: null, error: null, loading: true })
    getKalshiPrices(token, newsId, selected, report.threshold, report.windowMinutes, ctl.signal)
      .then((data) => {
        // A series for a still-open window changes, so only a closed one is kept.
        if (data.windowClosed) cache.current.set(key, data)
        setState({ key, data, error: null, loading: false })
      })
      .catch((e) => {
        if (ctl.signal.aborted) return
        setState({ key, data: null, error: e instanceof Error ? e.message : 'Something went wrong.', loading: false })
      })
    return () => ctl.abort()
  }, [key, selected, token, newsId, report.threshold, report.windowMinutes, retry])

  const row = rows.find((r) => r.ticker === selected) ?? null
  const groups = new Map<string, KalshiMarketRow[]>()
  for (const r of rows) groups.set(r.series, [...(groups.get(r.series) ?? []), r])

  const s = state.key === key ? state.data : null
  const labels = s ? sideLabels(s) : []
  const auto = report.news.source === 'auto'
  const h = w < 560 ? 180 : 220
  const iw = w - M.left - M.right
  const ih = h - M.top - M.bottom

  return (
    <section className="kx-pc" aria-label="Price chart">
      <label className="kx-field kx-pc-pick">
        Market
        <select value={selected ?? ''} onChange={(e) => onSelect(e.target.value)}>
          {[...groups.entries()].map(([series, list]) => (
            <optgroup key={series} label={seriesName(series)}>
              {list.map((r) => (
                <option key={r.ticker} value={r.ticker}>{`${r.label} · ${seriesName(r.series)}`}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>

      <div className="kx-pc-box sc-scatter-box" ref={box} style={{ minHeight: h }}>
        {state.loading && state.key === key && <p className="muted small kx-pc-state" style={{ height: h }}>Reading prices…</p>}
        {state.error && state.key === key && (
          <div className="kx-pc-state" style={{ minHeight: h }}>
            <div className="error">{state.error}</div>
            <button type="button" className="action-button" onClick={() => setRetry((n) => n + 1)}>Try again</button>
          </div>
        )}
        {s && s.points.length === 0 && s.trades.length === 0 && (
          <p className="muted small kx-pc-state" style={{ height: h }}>No price changes from 10 min before the news to the end of the window.</p>
        )}
        {s && (s.points.length > 0 || s.trades.length > 0) && (
          <Chart s={s} auto={auto} w={w} h={h} iw={iw} ih={ih} patternId={patternId} tip={tipTrade} setTip={setTipTrade} />
        )}
      </div>

      {s && (s.points.length > 0 || s.trades.length > 0) && (
        <>
          <p className="muted small kx-pc-cap">
            {`${s.label}: bid/ask from 10 min before the news to ${clock(new Date(Date.parse(s.newsAt) + s.toT * 1000).toISOString())}. `}
            {s.delayHighSeconds == null
              ? 'No move in the window. '
              : `Old quote held ${s.resolution === 'seconds' ? `${s.delayHighSeconds} s` : `≤ ${s.delayHighSeconds} s`} (${s.resolution === 'seconds' ? 'from the poller' : '1-minute candles'}). `}
            {row ? `${qty(row.staleContracts)} contracts filled at the old price.` : ''}
            {s.resolution === 'minute' && ' Thin bars: the price range inside that minute.'}
            {s.tradesTruncated && ' Showing the first 300 trades.'}
            {!s.windowClosed && ' The window is still open, so this can still change.'}
          </p>
          <details className="kx-pc-table">
            <summary className="small">Show these prices as a table</summary>
            <div className="kx-scroll">
              <table className="us-table kx-table">
                <caption className="visually-hidden">Quote changes</caption>
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    <th scope="col">Bid</th>
                    <th scope="col">Ask</th>
                    {s.resolution === 'minute' && <th scope="col">Bid range</th>}
                    {s.resolution === 'minute' && <th scope="col">Ask range</th>}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row" className="mono">before the news</th>
                    <td className="mono">{cents(s.preBid)}</td>
                    <td className="mono">{cents(s.preAsk)}</td>
                    {s.resolution === 'minute' && <td />}
                    {s.resolution === 'minute' && <td />}
                  </tr>
                  {[...s.points].sort((a, b) => a.t - b.t).map((p, i) => (
                    <tr key={p.t}>
                      <th scope="row" className="mono">{`${relClock(p.t)} · ${clock(new Date(Date.parse(s.newsAt) + p.t * 1000).toISOString())}`}</th>
                      <td className="mono">{labels[i].bid}</td>
                      <td className="mono">{labels[i].ask}</td>
                      {s.resolution === 'minute' && <td className="mono">{p.bidLow != null && p.bidHigh != null ? `${cents(p.bidLow)}–${cents(p.bidHigh)}` : '–'}</td>}
                      {s.resolution === 'minute' && <td className="mono">{p.askLow != null && p.askHigh != null ? `${cents(p.askLow)}–${cents(p.askHigh)}` : '–'}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {s.trades.length > 0 && (
              <div className="kx-scroll">
                <table className="us-table kx-table">
                  <caption className="visually-hidden">Trades</caption>
                  <thead>
                    <tr>
                      <th scope="col">Time</th>
                      <th scope="col">Contracts</th>
                      <th scope="col">YES price</th>
                      <th scope="col">Taker</th>
                      <th scope="col">At the old price</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.trades.map((t, i) => (
                      <tr key={i}>
                        <th scope="row" className="mono">{relClock(t.t)}</th>
                        <td className="mono">{qty(t.count)}</td>
                        <td className="mono">{cents(t.yesPrice)}</td>
                        <td>{t.takerSide}</td>
                        <td>{t.atOldPrice ? 'yes' : 'no'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </details>
        </>
      )}
    </section>
  )
}

function Chart({
  s,
  auto,
  w,
  h,
  iw,
  ih,
  patternId,
  tip,
  setTip,
}: {
  s: KalshiPriceSeries
  /** An automatic event is timed at the first price move, so "moved in the news minute" is expected, not a warning. */
  auto: boolean
  w: number
  h: number
  iw: number
  ih: number
  patternId: string
  tip: number | null
  setTip: (i: number | null) => void
}) {
  const span = Math.max(1, s.toT - s.fromT)
  const x = (t: number) => M.left + ((t - s.fromT) / span) * iw

  // Each point's quote holds until the next one (step-after); the first is the carried quote at the start.
  const pts = chartPoints(s)
  // A trade with no price can't be placed on the price axis.
  const priced = s.trades.flatMap((t, i) => (t.yesPrice == null ? [] : [{ t, i, price: t.yesPrice }]))
  const end = (i: number) => (i + 1 < pts.length ? pts[i + 1].t : s.toT)

  const vals: number[] = []
  for (const p of pts) for (const v of [p.bid, p.ask]) if (v != null) vals.push(v * 100)
  for (const p of s.points) for (const v of [p.bidLow, p.bidHigh, p.askLow, p.askHigh]) if (v != null) vals.push(v * 100)
  for (const p of priced) vals.push(p.price * 100)
  let lo = Math.max(0, Math.floor(Math.min(...(vals.length ? vals : [40])) - 3))
  let hi = Math.min(100, Math.ceil(Math.max(...(vals.length ? vals : [60])) + 3))
  if (hi - lo < 8) {
    lo = Math.max(0, lo - 4)
    hi = Math.min(100, hi + 4)
  }
  const y = (c: number) => M.top + ih - ((c - lo) / (hi - lo)) * ih
  const yt = niceTicks(lo, hi, 5)
  const xt = niceTicks(s.fromT / 60, s.toT / 60, w < 400 ? 4 : 6)

  const side = (get: (p: Pt) => number | null) => {
    let solid = ''
    let dashed = ''
    let prev = null as number | null
    let lastKnown = null as number | null
    pts.forEach((p, i) => {
      const v = get(p)
      const x0 = x(p.t)
      const x1 = x(end(i))
      if (v == null) {
        prev = null
        if (lastKnown != null) dashed += `M${x0} ${y(lastKnown * 100)}H${x1}`
        return
      }
      const yy = y(v * 100)
      solid += prev == null ? `M${x0} ${yy}` : `V${yy}`
      solid += `H${x1}`
      prev = yy
      lastKnown = v
    })
    return { solid, dashed, last: lastKnown, ended: get(pts[pts.length - 1]) }
  }
  const bid = side((p) => p.bid)
  const ask = side((p) => p.ask)

  // The band: every stretch where both sides are quoted, as one polygon per run.
  const bands: string[] = []
  let top: [number, number][] = []
  let bottom: [number, number][] = []
  const flush = () => {
    if (top.length) bands.push([...top, ...bottom.reverse()].map(([a, b]) => `${a},${b}`).join(' '))
    top = []
    bottom = []
  }
  pts.forEach((p, i) => {
    if (p.bid == null || p.ask == null) return flush()
    const x0 = x(p.t)
    const x1 = x(end(i))
    top.push([x0, y(p.ask * 100)], [x1, y(p.ask * 100)])
    bottom.push([x0, y(p.bid * 100)], [x1, y(p.bid * 100)])
    const next = pts[i + 1]
    if (!next || next.bid == null || next.ask == null) flush()
  })
  flush()

  // How long the old quote held.
  const dl = s.delayLowSeconds
  const dh = s.delayHighSeconds
  const x0n = x(0)
  const spans: { x0: number; x1: number; hatched: boolean; label: string | null; warn?: boolean }[] = []
  if (dh != null) {
    // For a manual event the news time is a guess at when it was posted, so a move in that minute may predate it. An
    // automatic event is timed AT the first price move, so its first markets always move in the news minute.
    if (s.movedInNewsMinute && auto) spans.push({ x0: x0n, x1: x(dh), hatched: true, label: 'moved in this minute' })
    else if (s.movedInNewsMinute) spans.push({ x0: x0n, x1: x(dh), hatched: true, label: 'moved in the news minute; may be before the news', warn: true })
    else if (s.resolution === 'seconds' || dl == null) spans.push({ x0: x0n, x1: x(dh), hatched: false, label: 'old quote held' })
    else {
      spans.push({ x0: x0n, x1: x(dl), hatched: false, label: 'old quote held' })
      spans.push({ x0: x(dl), x1: x(dh), hatched: true, label: 'moved in this minute' })
    }
  }

  const askEnd = ask.ended == null ? 'ask pulled' : `ask ${cents(ask.ended)}`
  const bidEnd = bid.ended == null ? 'bid pulled' : `bid ${cents(bid.ended)}`
  const askY0 = y((ask.ended ?? ask.last ?? 0) * 100)
  const bidY0 = y((bid.ended ?? bid.last ?? 0) * 100)
  const close = Math.abs(askY0 - bidY0) < 12
  const askY = close ? Math.min(askY0, bidY0) - 6 : askY0
  const bidY = close ? Math.max(askY0, bidY0) + 6 : bidY0
  const labelX = w - M.right + 4
  const newsX = x(0)
  const trade = tip != null && s.trades[tip]?.yesPrice != null ? s.trades[tip] : null
  const tipLeft = trade ? Math.min(w - 110, Math.max(110, x(trade.t))) : 0

  return (
    <>
      <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} role="img" aria-label={`${s.label}: bid and ask around the news, with trades. The table below has the same numbers.`}>
        <defs>
          <pattern id={patternId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" className="kx-pc-hatch" />
          </pattern>
        </defs>
        {yt.map((v) => (
          <g key={`y${v}`}>
            <line className="sc-grid" x1={M.left} x2={w - M.right} y1={y(v)} y2={y(v)} />
            <text className="sc-tick" x={M.left - 6} y={y(v)} textAnchor="end" dominantBaseline="middle">{`${v}¢`}</text>
          </g>
        ))}
        {xt.map((v) => (
          <text key={`x${v}`} className="sc-tick" x={x(v * 60)} y={M.top + ih + 16} textAnchor="middle">{relLabel(v)}</text>
        ))}
        <line className="sc-axis" x1={M.left} x2={w - M.right} y1={M.top + ih} y2={M.top + ih} />

        {spans.map((sp, i) => (
          <g key={i}>
            <rect x={sp.x0} y={M.top} width={Math.max(0, sp.x1 - sp.x0)} height={ih} className={sp.hatched ? 'kx-pc-hatched' : 'kx-pc-held'} fill={sp.hatched ? `url(#${patternId})` : undefined} />
            {sp.label && sp.x1 - sp.x0 > (sp.warn ? 200 : 70) && (
              <text className={`kx-pc-spanlabel${sp.warn ? ' is-warn' : ''}`} x={sp.x0 + 4} y={M.top + 12}>{sp.label}</text>
            )}
          </g>
        ))}

        {bands.map((pts2, i) => (
          <polygon key={i} className="kx-pc-band" points={pts2} />
        ))}
        {s.resolution === 'minute' &&
          s.points.map((p) => (
            <g key={p.t}>
              {p.bidLow != null && p.bidHigh != null && p.bidLow !== p.bidHigh && <line className="kx-pc-range" x1={x(p.t - 30)} x2={x(p.t - 30)} y1={y(p.bidLow * 100)} y2={y(p.bidHigh * 100)} />}
              {p.askLow != null && p.askHigh != null && p.askLow !== p.askHigh && <line className="kx-pc-range" x1={x(p.t - 30)} x2={x(p.t - 30)} y1={y(p.askLow * 100)} y2={y(p.askHigh * 100)} />}
            </g>
          ))}
        <path className="kx-pc-edge" d={ask.solid} />
        <path className="kx-pc-edge" d={bid.solid} />
        {ask.dashed && <path className="kx-pc-edge is-dashed" d={ask.dashed} />}
        {bid.dashed && <path className="kx-pc-edge is-dashed" d={bid.dashed} />}

        {s.fromT < 0 && s.toT > 0 && (
          <g>
            <line className="kx-pc-news" x1={newsX} x2={newsX} y1={M.top - 4} y2={M.top + ih} />
            <text className="kx-pc-newstext" x={newsX} y={M.top - 8} textAnchor={newsX > w - 140 ? 'end' : 'start'}>{`news ${clock(s.newsAt)}`}</text>
          </g>
        )}

        {priced.map(({ t, i, price }) => (
          <g key={i} onPointerEnter={() => setTip(i)} onPointerLeave={() => setTip(null)}>
            <circle className="kx-pc-hit" cx={x(t.t)} cy={y(price * 100)} r={8} />
            <circle className={t.atOldPrice ? 'kx-pc-trade is-old' : 'kx-pc-trade'} cx={x(t.t)} cy={y(price * 100)} r={t.atOldPrice ? 3.5 : 3} />
          </g>
        ))}

        <text className="kx-pc-end" x={labelX} y={askY} dominantBaseline="middle">{askEnd}</text>
        <text className="kx-pc-end" x={labelX} y={bidY} dominantBaseline="middle">{bidEnd}</text>
      </svg>
      {trade && (
        <div className="sc-tip kx-pc-tip" role="status" style={{ left: tipLeft, top: y((trade.yesPrice ?? 0) * 100), transform: 'translate(-50%, calc(-100% - 10px))', width: 220 }}>
          {`${qty(trade.count)} contracts · YES ${trade.takerSide === 'no' ? 'sold' : 'bought'} at ${cents(trade.yesPrice)} · ${relClock(Math.abs(trade.t)).slice(1)} ${trade.t < 0 ? 'before' : 'after'} the news${trade.atOldPrice ? ' · at the old price' : ''}`}
        </div>
      )}
    </>
  )
}
