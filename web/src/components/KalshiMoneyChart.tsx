import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { ET, clockShort, money } from '../kalshiNight'
import type { MoneyGap, MoneyPoint } from '../kalshiBets'
import { niceTicks } from './StatScatter'

/**
 * Profit or loss over time, one series (claude/kalshi-hold-to-settlement.md). Used for a held bet's value from the buy to
 * Kalshi's settlement (a line, minute by minute) and for the night's running total (a step at each bet's settle time).
 *
 * One series, so no legend: the title names it. The area between the line and $0 is tinted --up above and --down below;
 * the line itself is the data colour. Text is in text tokens. The hit area for the crosshair is the whole plot width, not
 * the dots. Nothing animates, so there is nothing to switch off under prefers-reduced-motion. The same numbers are in a
 * table the page puts next to the chart.
 *
 * Input: a mouse hovers; a touch keeps its tooltip after the finger lifts and clears on a tap elsewhere or Escape; the
 * keyboard focuses the chart and steps the crosshair with the arrow keys (Escape clears), and each dot is its own button.
 */

const FALLBACK_W = 560
const MIN_W = 260
const MAX_W = 900
// The end value is in the title row, so the right margin only has to keep the last tick label inside the box.
const M = { top: 22, right: 16, bottom: 30, left: 48 }
/** How near (px) the pointer must be to a mark or dot to pick it over the nearest point. ARBITRARY: a fingertip. */
const SNAP_PX = 14

export type ChartMark = { t: number; v: number; text: string }
export type ChartDot = { t: number; v: number; text: string; id: number | null }

/** "+$20", "−$5", "$0": a signed axis label, cents only when the step is under a dollar. */
export function axisMoney(v: number, step: number): string {
  if (v === 0) return '$0'
  const abs = Math.abs(v)
  const body = step < 1 ? abs.toFixed(2) : abs.toLocaleString('en-US', { maximumFractionDigits: 0 })
  return `${v < 0 ? '−' : '+'}$${body}`
}

export const signedMoney = (v: number) => (Math.round(v * 100) > 0 ? `+${money(v)}` : money(v))

const MIN = 60_000
const HOUR = 3_600_000

/** Whole ET hours inside [t0, t1], thinned to at most `max`; falls back to 5/10/15-minute ticks for a span under two hours. ET is a whole-hour offset from UTC, so a UTC hour is an ET hour. */
export function clockTicks(t0: number, t1: number, max: number): number[] {
  for (const step of [5 * MIN, 10 * MIN, HOUR / 4, HOUR / 2, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR]) {
    const out: number[] = []
    for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) out.push(t)
    if (out.length <= max && (out.length >= 2 || step >= 6 * HOUR)) return out
  }
  return []
}

const tickLabel = (t: number) =>
  t % HOUR === 0
    ? new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', timeZone: ET })
    : clockShort(new Date(t).toISOString())

export default function KalshiMoneyChart({
  title,
  points,
  step = false,
  marks = [],
  dots = [],
  startText,
  from,
  gaps = [],
  endWord = 'Ends at',
  tip,
  ariaLabel,
  onDot,
}: {
  /** Names the one series; also what the chart is called to a screen reader. */
  title: string
  points: MoneyPoint[]
  /** A step line (the value holds until the next point) instead of a line between points. */
  step?: boolean
  /** Small ticks on the line with their own tooltip (a line settling). */
  marks?: ChartMark[]
  /** Dots of 10 px at each step; a click on one calls onDot with its id. */
  dots?: ChartDot[]
  /** The word by the first point ("bought"). */
  startText?: string
  /** Start the x-axis here instead of at the first point (the running total starts a little before the first settle). */
  from?: number
  /** Runs of minutes with no value: the line and tint break there, and a run of 2+ minutes is shaded and says why on hover. */
  gaps?: MoneyGap[]
  /** The words before the end value in the title row ("Ends at", "Now"). */
  endWord?: string
  /** The tooltip for the nearest point. */
  tip: (p: MoneyPoint, i: number) => string
  ariaLabel: string
  onDot?: (id: number) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const uid = useId().replace(/:/g, '')
  const [w, setW] = useState(FALLBACK_W)
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null)
  /** Which point the keyboard crosshair is on. */
  const cur = useRef(-1)
  /** How much CSS scales the SVG down by, when the box is narrower than the SVG's minimum width. */
  const [scale, setScale] = useState(1)

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => {
      const cw = el.clientWidth
      if (cw > 0) {
        const nw = Math.min(MAX_W, Math.max(MIN_W, cw))
        setW(nw)
        setScale(cw < nw ? cw / nw : 1)
      }
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const h = w < 560 ? 190 : 230
  const iw = w - M.left - M.right
  const ih = h - M.top - M.bottom

  const t0 = from ?? (points.length ? points[0].t : 0)
  const t1raw = points.length ? points[points.length - 1].t : 1
  const t1 = t1raw > t0 ? t1raw : t0 + 60_000
  const x = (t: number) => M.left + ((t - t0) / (t1 - t0)) * iw

  const vals = [0, ...points.map((p) => p.v), ...marks.map((m) => m.v), ...dots.map((d) => d.v)]
  let lo = Math.min(...vals)
  let hi = Math.max(...vals)
  if (hi - lo < 1) {
    lo -= 0.5
    hi += 0.5
  }
  const pad = (hi - lo) * 0.1
  lo -= pad
  hi += pad
  const yt = niceTicks(lo, hi, 5)
  const stepV = yt.length > 1 ? Math.abs(yt[1] - yt[0]) : 1
  const y = (v: number) => M.top + ih - ((v - lo) / (hi - lo)) * ih
  const y0 = y(0)
  const xt = clockTicks(t0, t1, w < 400 ? 3 : 6)

  // One subpath per run of points; a gap starting at a point ends its run.
  const breakAfter = new Set(gaps.map((g) => g.from))
  const runs: MoneyPoint[][] = []
  for (const p of points) {
    if (!runs.length) runs.push([])
    runs[runs.length - 1].push(p)
    if (breakAfter.has(p.t)) runs.push([])
  }
  let line = ''
  let area = ''
  for (const r of runs) {
    if (!r.length) continue
    let seg = ''
    r.forEach((p, i) => {
      const px = x(p.t)
      if (i === 0) seg += `M${px} ${y(p.v)}`
      else if (step) seg += `H${px}V${y(p.v)}`
      else seg += `L${px} ${y(p.v)}`
    })
    // A run of one minute still shows: a zero-length segment draws a round cap.
    if (r.length === 1) seg += 'h0'
    line += seg
    area += `${seg}V${y0}H${x(r[0].t)}Z`
  }
  const lastP = points[points.length - 1]
  const bands = gaps.filter((g) => g.minutes >= 2)

  // A tooltip left up by a touch goes on a tap anywhere else, or Escape.
  useEffect(() => {
    if (!hover) return
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setHover(null)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHover(null)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only whether a tooltip is up matters
  }, [hover !== null])

  const showPoint = (i: number) => {
    cur.current = i
    setHover({ x: x(points[i].t), y: y(points[i].v), text: tip(points[i], i) })
  }

  function pick(clientX: number, rect: DOMRect) {
    if (!points.length) return
    // The rect is the plot area, in SVG units; the SVG may be scaled to fit.
    const scale = rect.width / iw
    const px = (clientX - rect.left) / scale + M.left
    const near = (cands: { t: number; v: number; text: string }[]) => {
      let best: { t: number; v: number; text: string } | null = null
      let d = SNAP_PX
      for (const c of cands) {
        const dd = Math.abs(x(c.t) - px)
        if (dd <= d) {
          best = c
          d = dd
        }
      }
      return best
    }
    const hit = near(dots) ?? near(marks)
    if (hit) return setHover({ x: x(hit.t), y: y(hit.v), text: hit.text })
    const inGap = bands.find((g) => px > x(g.from) && px < x(g.to))
    if (inGap) {
      cur.current = -1
      const tg = t0 + ((px - M.left) / iw) * (t1 - t0)
      return setHover({ x: px, y: y0, text: `${clockShort(new Date(tg).toISOString())} · no quote to sell into` })
    }
    let bi = 0
    if (step) {
      // A step line holds its value until the next step: the point under the pointer is the last one at or before it.
      points.forEach((p, i) => {
        if (x(p.t) <= px) bi = i
      })
    } else {
      let bd = Infinity
      points.forEach((p, i) => {
        const dd = Math.abs(x(p.t) - px)
        if (dd < bd) {
          bd = dd
          bi = i
        }
      })
    }
    showPoint(bi)
  }

  function keys(e: ReactKeyboardEvent) {
    if (e.key === 'Escape') return setHover(null)
    if (!points.length) return
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      return showPoint(e.key === 'Home' ? 0 : points.length - 1)
    }
    if (!d) return
    e.preventDefault()
    showPoint(Math.min(points.length - 1, Math.max(0, (cur.current < 0 ? (d > 0 ? -1 : points.length) : cur.current) + d)))
  }

  function click(clientX: number, rect: DOMRect) {
    if (!onDot || !dots.length) return
    const px = (clientX - rect.left) / (rect.width / iw) + M.left
    let best: ChartDot | null = null
    let d = SNAP_PX
    for (const c of dots) {
      const dd = Math.abs(x(c.t) - px)
      if (dd <= d && c.id != null) {
        best = c
        d = dd
      }
    }
    if (best?.id != null) onDot(best.id)
  }

  // Near the point: above it when there is room, else below. Half the tooltip's max width keeps it inside the box.
  const above = hover ? hover.y - M.top > 56 : true
  const tipLeft = hover ? Math.min(w - 110, Math.max(110, hover.x)) * scale : 0
  const tipTop = hover ? (above ? hover.y - 10 : hover.y + 14) * scale : 0

  return (
    <figure className="kx-mc">
      <figcaption className="kx-mc-title">
        <span>{title}</span>
        {lastP && (
          <span className="kx-mc-titleval">
            {`${endWord} `}
            <span className="kx-mc-end">{signedMoney(lastP.v)}</span>
          </span>
        )}
      </figcaption>
      <div className="kx-mc-box" ref={box} style={{ minHeight: h }}>
        <svg
          viewBox={`0 0 ${w} ${h}`}
          width={w}
          height={h}
          // A group, not an img: an img's children are presentational, and the dots are buttons.
          role="group"
          aria-roledescription="chart"
          aria-label={ariaLabel}
          tabIndex={0}
          onKeyDown={keys}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHover(null)
          }}
        >
          <defs>
            <clipPath id={`${uid}a`}>
              <rect x={M.left} y={0} width={iw} height={Math.max(0, y0)} />
            </clipPath>
            <clipPath id={`${uid}b`}>
              <rect x={M.left} y={y0} width={iw} height={Math.max(0, h - y0)} />
            </clipPath>
            <pattern id={`${uid}h`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line className="kx-mc-hatch" x1="0" y1="0" x2="0" y2="6" />
            </pattern>
          </defs>
          {yt.map((v) => (
            <g key={`y${v}`}>
              <line className="sc-grid" x1={M.left} x2={w - M.right} y1={y(v)} y2={y(v)} />
              <text className="sc-tick" x={M.left - 6} y={y(v)} textAnchor="end" dominantBaseline="middle">
                {axisMoney(v, stepV)}
              </text>
            </g>
          ))}
          {xt.map((t) => (
            <text key={`x${t}`} className="sc-tick" x={x(t)} y={M.top + ih + 18} textAnchor="middle">
              {tickLabel(t)}
            </text>
          ))}
          <line className="kx-mc-zero" x1={M.left} x2={w - M.right} y1={y0} y2={y0} />

          {area && (
            <>
              <path className="kx-mc-fill is-up" d={area} clipPath={`url(#${uid}a)`} />
              <path className="kx-mc-fill is-down" d={area} clipPath={`url(#${uid}b)`} />
            </>
          )}
          {line && <path className="kx-mc-line" d={line} />}
          {bands.map((g, i) => (
            <rect key={`g${i}`} className="kx-mc-gap" x={x(g.from)} y={M.top} width={Math.max(0, x(g.to) - x(g.from))} height={ih} fill={`url(#${uid}h)`} pointerEvents="none" />
          ))}

          {marks.map((m, i) => (
            <line key={`m${i}`} className="kx-mc-mark" x1={x(m.t)} x2={x(m.t)} y1={y(m.v) - 5} y2={y(m.v) + 5} />
          ))}
          {points.length > 0 && startText && from == null && (
            <g>
              <circle className="kx-mc-start" cx={x(points[0].t)} cy={y(points[0].v)} r={5} />
              {/* On a phone the word would sit on the y-axis labels: keep the ring, and the tooltip says it. */}
              {w >= 420 && (
                <text className="kx-mc-note" x={x(points[0].t) + 9} y={Math.max(M.top - 6, y(points[0].v) - 12)}>
                  {startText}
                </text>
              )}
            </g>
          )}

          {hover && (
            <g pointerEvents="none">
              <line className="kx-mc-cross" x1={hover.x} x2={hover.x} y1={M.top} y2={M.top + ih} />
              <circle className="kx-mc-hoverdot" cx={hover.x} cy={hover.y} r={4} />
            </g>
          )}
          {/* The hit area is the whole plot, not the dots. */}
          <rect
            className="kx-mc-hit"
            x={M.left}
            y={M.top}
            width={iw}
            height={ih}
            onPointerMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
            onPointerDown={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
            // A finger lifting is not leaving: its tooltip stays until a tap elsewhere or Escape.
            onPointerLeave={(e) => {
              if (e.pointerType !== 'touch') setHover(null)
            }}
            onClick={(e) => click(e.clientX, e.currentTarget.getBoundingClientRect())}
            style={{ cursor: onDot && dots.length ? 'pointer' : 'crosshair' }}
          />
          {/* Dots after the hit area: each is its own focusable button, but the pointer goes to the hit area, which picks the nearest. */}
          {dots.map((d, i) => (
            <circle
              key={`d${i}`}
              className="kx-mc-dot"
              // The hit area picks the nearest dot, so dots a few px apart stay individually reachable; this one stays a keyboard stop.
              pointerEvents="none"
              cx={x(d.t)}
              cy={y(d.v)}
              r={5}
              role={onDot && d.id != null ? 'button' : undefined}
              tabIndex={onDot && d.id != null ? 0 : undefined}
              aria-label={onDot && d.id != null ? d.text : undefined}
              onFocus={() => setHover({ x: x(d.t), y: y(d.v), text: d.text })}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && onDot && d.id != null) {
                  e.preventDefault()
                  e.stopPropagation()
                  onDot(d.id)
                }
              }}
            />
          ))}
        </svg>
        {hover && (
          <div
            className="sc-tip kx-mc-tip"
            style={{ left: tipLeft, top: tipTop, transform: `translate(-50%, ${above ? '-100%' : '0'})`, width: 'max-content', maxWidth: 220 }}
          >
            {hover.text}
          </div>
        )}
      </div>
    </figure>
  )
}
