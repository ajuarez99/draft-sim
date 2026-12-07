import { useState } from 'react'
import { describe, expect, it } from 'vitest'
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
        deleteError={null}
        onHover={() => {}}
        onToggle={() => {}}
        onAnalyze={() => setLoading(true)}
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
  soldPnl: 12.5, linesSold: 1, linesRode: 0, heldPnl: null, linesSettled: 0, linesScalar: 0,
}
const keptReport = {
  news: item, threshold: 0.05, windowMinutes: 30, allSeries: false, windowClosed: true, marketsStored: 1, marketsFromNow: false,
  marketsSkippedByCap: 0, rows: [], builtAt: '2026-12-07T01:40:00Z',
  summary: { marketsChecked: 1, marketsWithQuote: 1, marketsMoved: 1, staleContracts: 0, edgeEstimate: 0, feeEstimate: 0, medianDelayHighSeconds: null },
} as unknown as KalshiReport

function renderRow(over: Partial<Parameters<typeof EventRow>[0]> = {}) {
  const props = {
    item, entry: { report: keptReport, error: null, loading: false }, settings, isNew: false, open: false, repeat: false, reason, hot: false,
    token: 't', bet: wonBet, stake: 100, reaction: 60, head: 'h4' as const, deleteError: null,
    onHover: () => {}, onToggle: () => {}, onAnalyze: () => {}, onDelete: () => {}, ...over,
  }
  return render(<ul><EventRow {...props} /></ul>)
}

describe('EventRow with a kept report', () => {
  it('keeps Won if sold while a re-run is reading, with an extra mark, and names the bet fixedly', () => {
    renderRow({ entry: { report: keptReport, error: null, loading: true } })
    expect(screen.getByText('Won if sold')).toBeTruthy()
    expect(screen.getByText('Reading again')).toBeTruthy()
    expect(document.getElementById('kx-event-7')!.className).toContain('r-won')
    const chev = document.getElementById('kx-disc-7')!
    expect(chev.getAttribute('aria-label')).toBe('Bet for Trey Lyles, GSW, 8:00:00 PM: Won if sold, +$12.50 if sold')
    // Closed: no aria-controls pointing at nothing.
    expect(chev.getAttribute('aria-controls')).toBeNull()
  })

  it('keeps Won if sold when the re-run failed, and shows Couldn\'t read Kalshi beside it', () => {
    renderRow({ entry: { report: keptReport, error: 'Kalshi said no', loading: false } })
    expect(screen.getByText('Won if sold')).toBeTruthy()
    expect(screen.getByText("Couldn't read Kalshi")).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Try again/ })).toBeNull()
  })

  it('holds text a screen reader can use: the held line carries a title, the hero reads "after the first move" for an Auto event', () => {
    renderRow({ bet: { ...wonBet, heldPnl: 5, linesSettled: 1 } })
    expect(screen.getByText(/sold 30 min after the first move/)).toBeTruthy()
    const held = screen.getByText(/^held \+\$5\.00/)
    expect(held.getAttribute('title')).toBe(held.textContent)
  })

  it('a failed Delete shows in the opened bet as its own alert and leaves the result alone (CR-07)', () => {
    renderRow({ open: true, deleteError: 'Delete failed: 500' })
    expect(screen.getByRole('alert').textContent).toBe('Delete failed: 500')
    expect(screen.getByText('Won if sold')).toBeTruthy()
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

describe('non-bet rows recede', () => {
  it('shows a muted label and the badge, not a bold "No bet"', () => {
    const noSide: EventBet = { ...wonBet, side: null, up: 3, down: 2, lines: [], soldPnl: null, linesSold: 0 }
    renderRow({ bet: noSide })
    const label = screen.getByText('3 lines up, 2 down')
    expect(label.className).toContain('is-plain')
    expect(screen.getByText('No clear side')).toBeTruthy()
    expect(screen.queryByText('No bet')).toBeNull()
  })
  it('names the no-buyer case Nothing to buy', () => {
    renderRow({ bet: { ...wonBet, lines: [], soldPnl: null, linesSold: 0 } })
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
