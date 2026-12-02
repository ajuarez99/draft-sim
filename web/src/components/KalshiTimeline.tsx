import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { KalshiContext, KalshiContextGame, KalshiNews } from '../api'
import {
  GAME_LIVE_MS,
  clockShort,
  eventFacts,
  gameFor,
  labelWidth,
  markState,
  nightLabel,
  pickTickStep,
  placeRow,
  qty,
  subjectOf,
  tickLabel,
  tickTimes,
  timeDomain,
  type EventView,
  type Reason,
} from '../kalshiNight'

/**
 * The night's logged news on a time axis (claude/kalshi-stale-watch.md, F2): one lane per team, grouped under the
 * game, so the order of events and where tip-off sits are visible at a glance. Plain SVG whose viewBox is the measured
 * width (the StatScatter pattern). Shape, not colour, carries the state of a mark. The list under it is the table
 * equivalent of this chart: every mark here is a row there, with the same numbers.
 */

const FALLBACK_W = 640
const MIN_W = 260
const MAX_W = 1200
const SUB_H = 18
const ROW_PAD = 4
const HEAD_H = 20
const AXIS_H = 24
const R = 5
const HIT_R = 12
const TIP_W = 240

type Group = {
  key: string
  title: string
  game: KalshiContextGame | null
  teams: { team: string; events: KalshiNews[] }[]
}

type Mark = {
  n: KalshiNews
  x: number
  y: number
  state: ReturnType<typeof markState>
  label: string | null
  rowIdx: number
}

/** Games by tip then first event; teams with no game last; one "unknown" group when tip-offs could not be loaded. */
export function buildGroups(events: KalshiNews[], games: KalshiContextGame[] | null): Group[] {
  const byTime = [...events].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
  const map = new Map<string, Group>()
  for (const n of byTime) {
    const g = games ? gameFor(n.team, games) : null
    const key = games == null ? 'unknown' : g ? g.eventSuffix : 'none'
    let grp = map.get(key)
    if (!grp) {
      grp = {
        key,
        title: key === 'unknown' ? 'Games unknown' : key === 'none' ? 'No game found' : `${g!.away} @ ${g!.home} · tip ${clockShort(g!.tip)}`,
        game: g,
        teams: [],
      }
      map.set(key, grp)
    }
    let t = grp.teams.find((x) => x.team === n.team)
    if (!t) {
      t = { team: n.team, events: [] }
      grp.teams.push(t)
    }
    t.events.push(n)
  }
  const rank = (g: Group) => (g.key === 'none' ? 2 : g.key === 'unknown' ? 1 : 0)
  return [...map.values()].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.game && b.game ? Date.parse(a.game.tip) - Date.parse(b.game.tip) : 0) ||
      Date.parse(a.teams[0].events[0].ts) - Date.parse(b.teams[0].events[0].ts),
  )
}

export default function KalshiTimeline({
  night,
  events,
  context,
  contextError,
  views,
  reasons,
  open,
  hoverRowId,
  onHoverMark,
  onOpen,
  onAnalyze,
  nowMs,
}: {
  night: string
  events: KalshiNews[]
  context: KalshiContext | null
  /** Set when the games list could not be loaded (the request failed, or ESPN's scoreboard did). */
  contextError: string | null
  views: Record<number, EventView>
  reasons: Record<number, Reason>
  open: Set<number>
  /** The list row the pointer is over: its dot gets a ring. */
  hoverRowId: number | null
  /** The dot the pointer is over: its list row gets `.is-hot`. */
  onHoverMark: (id: number | null) => void
  onOpen: (id: number) => void
  onAnalyze: (id: number) => void
  /** Kalshi's "now" in ms, only on tonight and only when the server's offset is known; null otherwise. */
  nowMs: number | null
}) {
  const box = useRef<HTMLDivElement>(null)
  const markRefs = useRef<Map<number, SVGGElement>>(new Map())
  const pointerType = useRef('mouse')
  const [w, setW] = useState(FALLBACK_W)
  const [hover, setHover] = useState<number | null>(null)
  const [sel, setSel] = useState<number | null>(null)
  const [focusId, setFocusId] = useState<number | null>(null)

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

  const phone = w < 560
  const gutter = phone ? 40 : 56
  const left = gutter
  const right = w - 12
  const games = context?.games ?? null

  const layout = useMemo(() => {
    const groups = buildGroups(events, games)
    // Events only: a tip-off or "now" far from the events must not squash them (see timeDomain).
    const [lo, hi] = timeDomain(events.map((e) => Date.parse(e.ts)))
    const sx = (ms: number) => left + ((ms - lo) / (hi - lo)) * (right - left)
    const marks: Mark[] = []
    const rows: { y: number; h: number; team: string; group: Group; ids: number[] }[] = []
    const heads: { y: number; group: Group }[] = []
    let y = 4
    for (const g of groups) {
      heads.push({ y, group: g })
      y += HEAD_H
      for (const t of g.teams) {
        const items = t.events.map((n) => {
          const v = views[n.id]
          const st = markState(v)
          const label = st === 'analyzed' || st === 'window-open' ? qty(v!.report!.summary.staleContracts) : null
          return { n, st, label, x: sx(Date.parse(n.ts)) }
        })
        const placed = placeRow(items.map((i) => ({ x: i.x, labelW: i.label ? labelWidth(i.label) : 0 })))
        const subs = Math.min(4, Math.max(1, ...placed.map((p) => p.sub + 1)))
        const h = subs * SUB_H + ROW_PAD * 2
        const rowIdx = rows.length
        items.forEach((i, k) => {
          marks.push({
            n: i.n,
            x: i.x,
            y: y + ROW_PAD + placed[k].sub * SUB_H + SUB_H / 2,
            state: i.st,
            label: placed[k].label ? i.label : null,
            rowIdx,
          })
        })
        rows.push({ y, h, team: t.team, group: g, ids: t.events.map((e) => e.id) })
        y += h
      }
    }
    return { groups, heads, rows, marks, lo, hi, sx, bodyH: y }
  }, [events, games, views, left, right])

  const { rows, heads, marks, lo, hi, sx, bodyH } = layout
  const h = bodyH + AXIS_H
  const step = pickTickStep(hi - lo, right - left, phone ? 56 : 64)
  const ticks = tickTimes(lo, hi, step)
  const byId = useMemo(() => new Map(marks.map((m) => [m.n.id, m])), [marks])
  const ordered = useMemo(() => [...marks].sort((a, b) => Date.parse(a.n.ts) - Date.parse(b.n.ts)), [marks])
  const tabId = focusId != null && byId.has(focusId) ? focusId : ordered[0]?.n.id

  // A mark that is gone (a delete, a night change) can no longer be hovered or selected.
  useEffect(() => {
    setHover((h) => (h != null && byId.has(h) ? h : null))
    setSel((s) => (s != null && byId.has(s) ? s : null))
  }, [byId])

  const gameOf = (n: KalshiNews) => gameFor(n.team, games)
  const shown = sel ?? hover ?? hoverRowId
  const shownMark = shown != null ? byId.get(shown) : undefined

  function focusMark(id: number) {
    setFocusId(id)
    markRefs.current.get(id)?.focus()
  }

  function onKey(e: KeyboardEvent<SVGSVGElement>) {
    if (e.key === 'Escape') {
      setHover(null)
      setSel(null)
      return
    }
    const cur = tabId != null ? byId.get(tabId) : undefined
    if (!cur) return
    const i = ordered.indexOf(cur)
    let next: Mark | undefined
    if (e.key === 'ArrowRight') next = ordered[Math.min(ordered.length - 1, i + 1)]
    else if (e.key === 'ArrowLeft') next = ordered[Math.max(0, i - 1)]
    else if (e.key === 'Home') next = ordered[0]
    else if (e.key === 'End') next = ordered[ordered.length - 1]
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const dir = e.key === 'ArrowUp' ? -1 : 1
      const t = Date.parse(cur.n.ts)
      for (let r = cur.rowIdx + dir; r >= 0 && r < rows.length && !next; r += dir) {
        const cand = marks.filter((m) => m.rowIdx === r)
        if (cand.length) next = cand.reduce((a, b) => (Math.abs(Date.parse(b.n.ts) - t) < Math.abs(Date.parse(a.n.ts) - t) ? b : a))
      }
    } else return
    e.preventDefault()
    if (next) focusMark(next.n.id)
  }

  // Only reports that ran with the settings now shown; the others are counted apart so "N analyzed" is one thing.
  const analyzed = events.filter((n) => views[n.id]?.report && views[n.id].current).length
  const older = events.filter((n) => views[n.id]?.report && !views[n.id].current).length
  const first = ordered[0]?.n
  const last = ordered[ordered.length - 1]?.n
  const tip = shownMark
    ? (() => {
        const width = Math.min(TIP_W, w - 8)
        return { left: Math.min(w - width / 2 - 4, Math.max(width / 2 + 4, shownMark.x)), top: shownMark.y, below: shownMark.y < 120, width }
      })()
    : null
  const nowX = nowMs != null && nowMs >= lo && nowMs <= hi ? sx(nowMs) : null

  return (
    <figure className="kx-tl">
      <div className="kx-tl-box sc-scatter-box" ref={box}>
        <svg
          viewBox={`0 0 ${w} ${h}`}
          width={w}
          height={h}
          role="group"
          aria-label={`Timeline of ${events.length} events on ${nightLabel(night)}. The list below has the same events as rows.`}
          onKeyDown={onKey}
          onClick={(e) => {
            if (e.target === e.currentTarget) setSel(null)
          }}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line className="sc-grid" x1={sx(t)} x2={sx(t)} y1={4} y2={bodyH} />
              <text className="sc-tick" x={sx(t)} y={bodyH + 16} textAnchor="middle">{tickLabel(t)}</text>
            </g>
          ))}
          <line className="sc-axis" x1={left} x2={right} y1={bodyH} y2={bodyH} />

          {heads.map(({ y, group }) => {
            // The game's live stretch, clipped to what is on screen. Outside the domain nothing is drawn (the tip time
            // is still in the group title), so a tip-off hours from the events never drags the axis or the shading.
            const tipMs = group.game ? Date.parse(group.game.tip) : null
            const liveLo = tipMs != null ? Math.max(tipMs, lo) : null
            const liveHi = tipMs != null ? Math.min(tipMs + GAME_LIVE_MS, hi) : null
            const shaded = liveLo != null && liveHi != null && liveHi > liveLo
            const sx0 = shaded ? sx(liveLo) : null
            const sx1 = shaded ? sx(liveHi) : null
            const tipInside = tipMs != null && tipMs >= lo && tipMs <= hi
            const groupRows = rows.filter((r) => r.group === group)
            const bottom = groupRows.length ? groupRows[groupRows.length - 1].y + groupRows[groupRows.length - 1].h : y + HEAD_H
            return (
              <g key={group.key}>
                <text className="kx-tl-head" x={4} y={y + 14}>{group.title}</text>
                {sx0 != null && sx1 != null && (
                  <>
                    {groupRows.map((r) => (
                      <rect key={r.team} className="kx-tl-live" x={sx0} y={r.y} width={Math.max(0, sx1 - sx0)} height={r.h} />
                    ))}
                    {tipInside && <line className="kx-tl-tipline" x1={sx0} x2={sx0} y1={y + 2} y2={bottom} />}
                    {sx1 - sx0 > 48 && <text className="kx-tl-tiptext" x={Math.min(sx0 + 4, sx1 - 44)} y={y + 14}>in game</text>}
                  </>
                )}
              </g>
            )
          })}

          {rows.map((r) => (
            <g key={`${r.group.key}-${r.team}`}>
              <line className="kx-tl-sep" x1={0} x2={w} y1={r.y} y2={r.y} />
              <text className="kx-tl-team" x={4} y={r.y + r.h / 2 + 4}>{r.team}</text>
            </g>
          ))}

          {nowX != null && (
            <g>
              <line className="kx-tl-now" x1={nowX} x2={nowX} y1={4} y2={bodyH} />
              <text className="kx-tl-nowtext" x={Math.min(nowX + 3, right - 24)} y={bodyH - 3}>now</text>
            </g>
          )}

          {marks.map((m) => {
            const n = m.n
            const reason = reasons[n.id]
            const v = views[n.id]
            const stale = v?.report?.summary.staleContracts ?? 0
            const isOpen = open.has(n.id)
            const ringed = isOpen || hoverRowId === n.id
            const aria = `${subjectOf(n) ?? 'Team news'}, ${n.team}, ${clockShort(n.ts)}. ${reason?.text ?? ''} ${
              v?.report ? `${qty(stale)} contracts filled at the old price. ` : ''
            }Open in list.`
            return (
              <g
                key={n.id}
                ref={(el) => {
                  if (el) markRefs.current.set(n.id, el)
                  else markRefs.current.delete(n.id)
                }}
                className={`kx-tl-mark is-${m.state}${ringed ? ' is-ringed' : ''}`}
                role="button"
                tabIndex={n.id === tabId ? 0 : -1}
                aria-label={aria}
                onPointerDown={(e) => {
                  pointerType.current = e.pointerType
                }}
                onPointerEnter={(e) => {
                  if (e.pointerType !== 'mouse') return
                  setHover(n.id)
                  onHoverMark(n.id)
                }}
                onPointerLeave={(e) => {
                  if (e.pointerType !== 'mouse') return
                  setHover((x) => (x === n.id ? null : x))
                  onHoverMark(null)
                }}
                onFocus={() => {
                  setFocusId(n.id)
                  setHover(n.id)
                }}
                onBlur={() => setHover((x) => (x === n.id ? null : x))}
                onClick={() => {
                  if (pointerType.current === 'touch' || pointerType.current === 'pen') setSel((s) => (s === n.id ? null : n.id))
                  else onOpen(n.id)
                  pointerType.current = 'mouse'
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onOpen(n.id)
                  }
                }}
              >
                <circle className="kx-tl-hit" cx={m.x} cy={m.y} r={HIT_R} />
                <circle className="kx-tl-focus" cx={m.x} cy={m.y} r={R + 8} />
                {ringed && <circle className="kx-tl-open" cx={m.x} cy={m.y} r={R + 6} />}
                {m.state === 'window-open' && <circle className="kx-tl-winring" cx={m.x} cy={m.y} r={R + 3} />}
                <circle className="kx-tl-dot" cx={m.x} cy={m.y} r={R} />
                {m.state === 'error' && (
                  <path className="kx-tl-x" d={`M${m.x - 2.5} ${m.y - 2.5}L${m.x + 2.5} ${m.y + 2.5}M${m.x + 2.5} ${m.y - 2.5}L${m.x - 2.5} ${m.y + 2.5}`} />
                )}
                {m.label != null && (
                  <text className={`kx-tl-qty${stale > 0 ? ' is-pos' : ''}`} x={m.x + R + 4} y={m.y + 4}>{m.label}</text>
                )}
              </g>
            )
          })}
        </svg>
        {tip && shownMark && (
          <div
            className="sc-tip kx-tl-tip"
            role="status"
            style={{ left: tip.left, top: tip.top, width: tip.width, transform: tip.below ? 'translate(-50%, 14px)' : 'translate(-50%, calc(-100% - 12px))' }}
          >
            {eventFacts(shownMark.n, views[shownMark.n.id], reasons[shownMark.n.id], gameOf(shownMark.n)).map((f, i) => (
              <span key={i} className={f.neg ? 'kx-neg' : undefined}>
                <strong className="kx-tl-k">{f.k}: </strong>
                {f.v}
              </span>
            ))}
          </div>
        )}
      </div>

      {sel != null && byId.get(sel) && (
        <div className="kx-tl-strip" role="status">
          {eventFacts(byId.get(sel)!.n, views[sel], reasons[sel], gameOf(byId.get(sel)!.n)).map((f, i) => (
            <span key={i} className={f.neg ? 'kx-neg' : undefined}>
              <strong className="kx-tl-k">{f.k}: </strong>
              {f.v}
            </span>
          ))}
          <span className="kx-tl-strip-actions">
            <button type="button" className="chip" onClick={() => onOpen(sel)}>Open in list</button>
            {!views[sel]?.report && !views[sel]?.loading && (
              <button type="button" className="action-button" onClick={() => onAnalyze(sel)}>Analyze</button>
            )}
          </span>
        </div>
      )}

      <ul className="kx-tl-legend small" aria-label="Legend">
        <li><span className="kx-tl-glyph">●</span> analyzed</li>
        <li><span className="kx-tl-glyph">○</span> not analyzed</li>
        <li><span className="kx-tl-glyph">◌</span> window still open</li>
        <li><span className="kx-tl-glyph">⊗</span> couldn&rsquo;t read</li>
        <li className="muted">Number beside a dot: contracts filled at the old price</li>
      </ul>
      <figcaption className="muted small kx-tl-cap">
        {first && last
          ? `${nightLabel(night)}: ${events.length} ${events.length === 1 ? 'event' : 'events'} from ${clockShort(first.ts)} to ${clockShort(last.ts)} Eastern, ${analyzed} analyzed${older > 0 ? ` (${older} more with older settings)` : ''}. `
          : ''}
        Shaded from scheduled tip-off for about three and a half hours. Auto events are timed at the first price move.
        {games == null && ` Couldn't load tip-off times${contextError ? `: ${contextError}` : ''}. Events are grouped by team.`}
      </figcaption>
    </figure>
  )
}

