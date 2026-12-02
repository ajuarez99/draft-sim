import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { KalshiNews } from '../api'
import KalshiTimeline, { buildGroups } from './KalshiTimeline'

const ev = (id: number, team: string, ts: string, subject: string): KalshiNews => ({ id, ts, team, player: null, note: `Auto: ${subject}`, source: 'auto', subject })
const games = [{ eventSuffix: 'G1', away: 'SAC', home: 'DEN', tip: '2026-12-02T01:00:00Z', state: 'pre' as const }]

describe('buildGroups', () => {
  it('puts teams with no game last, and everything in one group when tip-offs are unknown', () => {
    const events = [ev(1, 'XXX', '2026-12-02T00:10:00Z', 'A B'), ev(2, 'SAC', '2026-12-02T00:20:00Z', 'C D')]
    expect(buildGroups(events, games).map((g) => g.key)).toEqual(['G1', 'none'])
    expect(buildGroups(events, null).map((g) => g.title)).toEqual(['Games unknown'])
  })
})

describe('KalshiTimeline', () => {
  it('draws one keyboard-reachable mark per event and opens the row on click', () => {
    const onOpen = vi.fn()
    const events = [ev(1, 'SAC', '2026-12-02T00:20:00Z', 'Trey Lyles'), ev(2, 'DEN', '2026-12-02T00:25:00Z', 'Nikola Jokic')]
    const reason = { kind: 'none' as const, text: 'No reason found yet.', tag: null, muted: true }
    render(
      <KalshiTimeline
        night="2026-12-01"
        events={events}
        context={{ date: '2026-12-01', games, injuries: [], headlines: [], errors: { games: null, injuries: null, headlines: null } }}
        contextError={null}
        views={{}}
        reasons={{ 1: reason, 2: reason }}
        open={new Set()}
        hoverRowId={null}
        onHoverMark={() => {}}
        onOpen={onOpen}
        onAnalyze={() => {}}
        nowMs={null}
      />,
    )
    const marks = screen.getAllByRole('button')
    expect(marks).toHaveLength(2)
    expect(marks.filter((m) => m.getAttribute('tabindex') === '0')).toHaveLength(1)
    expect(marks[0].getAttribute('aria-label')).toContain('Trey Lyles, SAC')
    fireEvent.click(marks[0])
    expect(onOpen).toHaveBeenCalledWith(1)
    expect(screen.getByText(/SAC @ DEN · tip/)).toBeTruthy()
  })

  it('does not stretch the axis to a tip-off hours from the events, and draws no shading for it', () => {
    // 9 AM ET events on a night whose game tips at 10:30 PM ET (03:30Z): the tip stays in the title only.
    const morning = [ev(1, 'SAC', '2026-12-02T14:00:00Z', 'Trey Lyles'), ev(2, 'SAC', '2026-12-02T14:30:00Z', 'Keegan Murray')]
    const late = [{ eventSuffix: 'G1', away: 'SAC', home: 'DEN', tip: '2026-12-03T03:30:00Z', state: 'pre' as const }]
    const reason = { kind: 'none' as const, text: 'No reason found yet.', tag: null, muted: true }
    const { container } = render(
      <KalshiTimeline
        night="2026-12-02"
        events={morning}
        context={{ date: '2026-12-02', games: late, injuries: [], headlines: [], errors: { games: null, injuries: null, headlines: null } }}
        contextError={null}
        views={{}}
        reasons={{ 1: reason, 2: reason }}
        open={new Set()}
        hoverRowId={null}
        onHoverMark={() => {}}
        onOpen={() => {}}
        onAnalyze={() => {}}
        nowMs={Date.parse('2026-12-03T02:00:00Z')}
      />,
    )
    expect(screen.getByText(/SAC @ DEN · tip 10:30 PM/)).toBeTruthy()
    expect(container.querySelectorAll('.kx-tl-live')).toHaveLength(0)
    expect(container.querySelectorAll('.kx-tl-tipline')).toHaveLength(0)
    expect(container.querySelectorAll('.kx-tl-now')).toHaveLength(0)
    // both dots sit inside the plot instead of being squashed against its left edge
    const xs = [...container.querySelectorAll('.kx-tl-dot')].map((c) => Number(c.getAttribute('cx')))
    expect(xs[1] - xs[0]).toBeGreaterThan(100)
  })

  it('shades the live stretch of a game whose tip is inside the span of the events', () => {
    const events = [ev(1, 'SAC', '2026-12-02T00:20:00Z', 'Trey Lyles'), ev(2, 'SAC', '2026-12-02T01:30:00Z', 'Keegan Murray')]
    const reason = { kind: 'none' as const, text: 'x', tag: null, muted: true }
    const { container } = render(
      <KalshiTimeline
        night="2026-12-01"
        events={events}
        context={{ date: '2026-12-01', games, injuries: [], headlines: [], errors: { games: null, injuries: null, headlines: null } }}
        contextError={null}
        views={{}}
        reasons={{ 1: reason, 2: reason }}
        open={new Set()}
        hoverRowId={null}
        onHoverMark={() => {}}
        onOpen={() => {}}
        onAnalyze={() => {}}
        nowMs={null}
      />,
    )
    expect(container.querySelectorAll('.kx-tl-live').length).toBeGreaterThan(0)
    expect(container.querySelectorAll('.kx-tl-tipline')).toHaveLength(1)
  })
})
