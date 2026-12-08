import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { KalshiNews, KalshiReport } from '../api'
import type { EventBet } from '../kalshiBets'
import { teamLogoSrc } from '../components/PlayerFace'
import { EventRow } from './AdminKalshi'

// Kalshi's team codes, 30 of them (claude/kalshi-ticket-list.md). Each was fetched from the CDN on 2026-12-07 and answered 200.
const KALSHI_TEAMS = [
  'ATL', 'BOS', 'BKN', 'CHA', 'CHI', 'CLE', 'DAL', 'DEN', 'DET', 'GSW', 'HOU', 'IND', 'LAC', 'LAL', 'MEM', 'MIA', 'MIL', 'MIN', 'NOP', 'NYK',
  'OKC', 'ORL', 'PHI', 'PHX', 'POR', 'SAC', 'SAS', 'TOR', 'UTA', 'WAS',
]

const item: KalshiNews = {
  id: 7,
  ts: '2026-12-07T01:00:00Z',
  team: 'GSW',
  player: null,
  note: 'Auto: Trey Lyles props down: 8 of 18 repriced (5 down, 0 up, 0 widened, 1 flat, 2 pulled). ESPN: Questionable (ankle)',
  source: 'auto',
  subject: 'Trey Lyles',
}
const settings = { threshold: 0.05, windowMinutes: 30, allSeries: false }
const reason = { kind: 'none' as const, text: 'No reason found yet.', tag: null, muted: true }

function Harness() {
  const [loading, setLoading] = useState(false)
  return (
    <ul>
      <EventRow
        item={item}
        entry={loading ? { report: null, error: null, loading: true, progress: { marketsDone: 3, marketsTotal: 12 } } : undefined}
        settings={settings}
        isNew={false}
        open={false}
        repeat={false}
        reason={reason}
        hot={false}
        token="t"
        bet={null}
        stake={100}
        reaction={60}
        head="h4"
        hold={undefined}
        deleteError={null}
        onHover={() => {}}
        onToggle={() => {}}
        onAnalyze={() => setLoading(true)}
        onLoadHold={() => {}}
        onDelete={() => {}}
      />
    </ul>
  )
}

describe('team logos', () => {
  it('uses the lower-case Kalshi code as the file name, for all 30 teams', () => {
    expect(KALSHI_TEAMS).toHaveLength(30)
    for (const t of KALSHI_TEAMS) expect(teamLogoSrc('nba', t)).toBe(`https://sleepercdn.com/images/team_logos/nba/${t.toLowerCase()}.png`)
  })
})

describe('EventRow', () => {
  it('reads as a not-analyzed row, and moves focus to its chevron once Analyze is pressed', async () => {
    render(<Harness />)
    expect(screen.queryByText(/No reason found/)).toBeNull()
    expect(screen.getByText(/8 of 18 lines moved · 5 down, 2 pulled, 1 flat/)).toBeTruthy()
    expect(screen.getByText('ESPN: Questionable (ankle)')).toBeTruthy()
    const chevron = document.getElementById('kx-disc-7')!
    expect(chevron.getAttribute('aria-label')).toBe('Bet for Trey Lyles, GSW, 8:00:00 PM: not analyzed')
    await userEvent.click(screen.getByRole('button', { name: /^Analyze:/ }))
    expect(screen.queryByRole('button', { name: /^Analyze:/ })).toBeNull()
    expect(screen.getByRole('progressbar')).toBeTruthy()
    expect(document.activeElement).toBe(chevron)
  })
})

describe('list styles', () => {
  it('reads the stylesheet, and turns the arrive animation off under reduced motion', async () => {
    // vitest stubs stylesheet imports, so read the file itself (no node types in this tsconfig).
    // @ts-expect-error node:fs has no types here
    const { readFileSync } = (await import('node:fs')) as { readFileSync: (p: string, enc: string) => string }
    const css = readFileSync('src/styles.css', 'utf8').split(String.fromCharCode(13)).join('')
    expect(css.length).toBeGreaterThan(10_000)
    expect(css).toContain('.kx-event.is-new { animation: kx-arrive')
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce) {\n  .kx-disclose'))
    expect(reduced.slice(0, 400)).toContain('.kx-event.is-new { animation: none; }')
  })
})

// ---- A kept report: the row follows its data ----------------------------------------------------

const line = { ticker: 'A', label: 'A', series: 'KXNBAPTS' } as EventBet['lines'][number]
const wonBet: EventBet = {
  side: 'no', skipped: null, up: 0, down: 3, lines: [line], noOffer: 0, noEntry: 0, staked: 100,
  heldPnl: 12.5, linesSettled: 1, linesScalar: 0, settledAtMs: Date.parse('2026-12-07T03:50:00Z'),
}
const keptReport = {
  news: item, threshold: 0.05, windowMinutes: 30, allSeries: false, windowClosed: true, marketsStored: 1, marketsFromNow: false,
  marketsSkippedByCap: 0, rows: [], builtAt: '2026-12-07T01:40:00Z',
  summary: { marketsChecked: 1, marketsWithQuote: 1, marketsMoved: 1, staleContracts: 0, edgeEstimate: 0, feeEstimate: 0, medianDelayHighSeconds: null },
} as unknown as KalshiReport

function renderRow(over: Partial<Parameters<typeof EventRow>[0]> = {}) {
  const props = {
    item, entry: { report: keptReport, error: null, loading: false }, settings, isNew: false, open: false, repeat: false, reason, hot: false,
    token: 't', bet: wonBet, stake: 100, reaction: 60, head: 'h4' as const, hold: undefined, deleteError: null,
    onHover: () => {}, onToggle: () => {}, onAnalyze: () => {}, onLoadHold: () => {}, onDelete: () => {}, ...over,
  }
  return render(<ul><EventRow {...props} /></ul>)
}

describe('EventRow with a kept report', () => {
  it('keeps Won while a re-run is reading, with an extra mark, and names the bet fixedly', () => {
    renderRow({ entry: { report: keptReport, error: null, loading: true } })
    expect(screen.getByText('Won')).toBeTruthy()
    expect(screen.getByText('Reading again')).toBeTruthy()
    expect(document.getElementById('kx-event-7')!.className).toContain('r-won')
    const chev = document.getElementById('kx-disc-7')!
    expect(chev.getAttribute('aria-label')).toBe('Bet for Trey Lyles, GSW, 8:00:00 PM: Won, +$12.50 held')
    // Closed: no aria-controls pointing at nothing.
    expect(chev.getAttribute('aria-controls')).toBeNull()
  })

  it('keeps Won when the re-run failed, and shows Couldn\'t read Kalshi beside it', () => {
    renderRow({ entry: { report: keptReport, error: 'Kalshi said no', loading: false } })
    expect(screen.getByText('Won')).toBeTruthy()
    expect(screen.getByText("Couldn't read Kalshi")).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Try again/ })).toBeNull()
  })

  it('reads "held until Kalshi settled" for a settled bet, and Waiting with how far along for one that is not', () => {
    const { unmount } = renderRow()
    expect(screen.getByText('held until Kalshi settled')).toBeTruthy()
    expect(screen.getByText('+$12.50')).toBeTruthy()
    unmount()
    const waiting: EventBet = { ...wonBet, lines: [line, line], heldPnl: 4, linesSettled: 1, settledAtMs: null }
    renderRow({ bet: waiting })
    expect(screen.getByText('Waiting').getAttribute('title')).toBe("Kalshi hasn't settled every line yet")
    // The reason is text a screen reader and a phone get, not only a hover title.
    expect(screen.getByText(": Kalshi hasn't settled every line yet").className).toContain('visually-hidden')
    expect(screen.getByText('1 of 2 lines settled')).toBeTruthy()
    expect(screen.queryByText(/sold/i)).toBeNull()
  })

  it('a failed Delete shows in the opened bet as its own alert and leaves the result alone (CR-07)', () => {
    renderRow({ open: true, deleteError: 'Delete failed: 500' })
    expect(screen.getByRole('alert').textContent).toBe('Delete failed: 500')
    expect(screen.getByText('Won')).toBeTruthy()
    expect(screen.queryByText("Couldn't read Kalshi")).toBeNull()
    expect(document.getElementById('kx-disc-7')!.getAttribute('aria-controls')).toBe('kx-report-7')
  })

  it('the opened bet\'s footer buttons and Delete name the event', () => {
    renderRow({ open: true })
    expect(screen.getByRole('button', { name: 'Run again: Trey Lyles, GSW, 8:00:00 PM' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Delete news: Trey Lyles, GSW, 8:00:00 PM' })).toBeTruthy()
  })

  it('opened-bet section heads take the level they are given: h4 under a game, h3 in Newest first', () => {
    const { unmount } = renderRow({ open: true, head: 'h4' })
    expect(screen.getByRole('heading', { name: 'How the prices moved' }).tagName).toBe('H4')
    unmount()
    renderRow({ open: true, head: 'h3' })
    expect(screen.getByRole('heading', { name: 'How the prices moved' }).tagName).toBe('H3')
  })

  it('an old-settings bet says what it ran with as visible text, and the pill is neutral', () => {
    renderRow({ open: true, settings: { ...settings, threshold: 0.1, windowMinutes: 10 } })
    expect(screen.getByText('Ran with a 5¢ move threshold and a 30 min window, points only. Run again to use the current settings.')).toBeTruthy()
    expect(screen.getByText('Old settings').className).toBe('kx-pill')
  })
})

describe('the opened bet as a graph', () => {
  const T0 = Date.parse(item.ts) + 60_000
  const full = {
    ticker: 'A', label: 'Trey Lyles: 10+', series: 'KXNBAPTS', price: 0.5, contracts: 200, stake: 100, entryFee: 0, exact: true,
    settledAt: 1, settledAtMs: T0 + 10 * 60_000, result: 'no', heldPnl: 100,
  } as EventBet['lines'][number]
  const bet: EventBet = { ...wonBet, lines: [full], heldPnl: 100, linesSettled: 1, settledAtMs: full.settledAtMs }
  const path = {
    newsAt: item.ts,
    lines: [{ ticker: 'A', series: 'KXNBAPTS', label: 'Trey Lyles: 10+', settledAt: null, closeTime: null, result: 'no', value: 0, finalized: true, points: [[T0 / 1000, 0.5, 0.52] as [number, number, number], [(T0 + 300_000) / 1000, 0.2, 0.22] as [number, number, number]] }],
  }

  it('asks for the prices the first time it is opened, and shows a loading line meanwhile', () => {
    const load = vi.fn()
    renderRow({ open: true, bet, onLoadHold: load })
    expect(load).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Reading the prices until settlement…')).toBeTruthy()
  })

  it('draws the graph ending at the held result, with the line table folded away and no sold column', () => {
    const load = vi.fn()
    renderRow({ open: true, bet, hold: { path, loading: false, error: null, final: true }, onLoadHold: load })
    expect(load).not.toHaveBeenCalled()
    expect(screen.getByText('Profit or loss if held, by time')).toBeTruthy()
    const img = screen.getByRole('group', { name: /Ends at \+\$100\.00\. The lines are listed below\./ })
    expect(img).toBeTruthy()
    const details = screen.getByText('Show the 1 line').closest('details')!
    expect(details.hasAttribute('open')).toBe(false)
    expect(screen.queryByText(/Sold \d+ min after/)).toBeNull()
  })

  it('a part-settled bet says "So far" in muted text on the slip and the table footer: no win or loss colour', () => {
    const partial: EventBet = { ...wonBet, lines: [full, full], heldPnl: 40, linesSettled: 1, settledAtMs: null }
    renderRow({ open: true, bet: partial, hold: { path: null, loading: true, error: null, final: false } })
    const els = screen.getAllByText('So far, 1 of 2 lines settled: +$40.00')
    expect(els.length).toBeGreaterThanOrEqual(1)
    for (const el of els) {
      expect(el.className).toBe('muted')
      expect(el.className).not.toMatch(/kx-pos|kx-neg/)
    }
  })

  it('the chart explains itself in one plain caption', () => {
    renderRow({ open: true, bet, hold: { path, loading: false, error: null, final: true }, onLoadHold: vi.fn() })
    expect(screen.getByText(/Each minute shows what you'd have made or lost if you sold then, after the buying fee\. It ends at Kalshi's payout\./)).toBeTruthy()
    expect(screen.queryByText(/worth/)).toBeNull()
  })

  it('offers a retry when the prices could not be read', async () => {
    const load = vi.fn()
    renderRow({ open: true, bet, hold: { path: null, loading: false, error: 'Kalshi said no', final: false }, onLoadHold: load })
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(load).toHaveBeenCalled()
  })
})

describe('non-bet rows recede', () => {
  it('shows a muted label and the badge, not a bold "No bet"', () => {
    const noSide: EventBet = { ...wonBet, side: null, up: 3, down: 2, lines: [] }
    renderRow({ bet: noSide })
    const label = screen.getByText('3 lines up, 2 down')
    expect(label.className).toContain('is-plain')
    expect(screen.getByText('No clear side')).toBeTruthy()
    expect(screen.queryByText('No bet')).toBeNull()
  })
  it('names the no-buyer case Nothing to buy', () => {
    renderRow({ bet: { ...wonBet, lines: [] } })
    expect(screen.getByText('Nothing to buy')).toBeTruthy()
    expect(screen.getByText('nothing to buy then').className).toContain('is-plain')
  })
})

describe('list styles guard', () => {
  it('has the layout, hover, phone and reduced-motion rules the fix pass added', async () => {
    // @ts-expect-error node:fs has no types here
    const { readFileSync } = (await import('node:fs')) as { readFileSync: (p: string, enc: string) => string }
    const css = readFileSync('src/styles.css', 'utf8').split(String.fromCharCode(13)).join('')
    expect(css.length).toBeGreaterThan(10_000)
    expect(css).toContain('@media (max-width: 1399px) {\n  .kx-event.r-todo.no-reason')
    expect(css).toContain('.kx-event.r-todo.no-reason .kx-event-row { grid-template-areas: "time who who result disc"; }')
    expect(css).toContain('.kx-event.r-won:hover { background: color-mix(in oklab, var(--up) 12%, var(--raised)); }')
    expect(css).toContain('.kx-event.r-lost:hover { background: color-mix(in oklab, var(--down) 12%, var(--raised)); }')
    expect(css).toContain('.kx-hero-l.is-plain { font-size: 14px; font-weight: 400; }')
    expect(css).toContain('.kx-result > .action-button, .kx-ticket-actions .action-button { min-height: 44px; }')
    expect(css).toContain('.kx-disclose { width: 44px; height: 44px; }')
    expect(css).not.toContain('.kx-result.is-stale')
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce) {\n  .kx-disclose'))
    expect(reduced.slice(0, 600)).toContain('.progress-bar { transition: none; }')
    expect(reduced.slice(0, 600)).toContain('.action-button:hover:not(:disabled) { transform: none; }')
  })
})
