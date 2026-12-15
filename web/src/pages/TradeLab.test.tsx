import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TradeLab, { bottomLine, lockText, missingPickupText } from './TradeLab'
import type { TradeLabCell, TradeLabResult, TradeLabRosters, TradeLabWeek } from '../api'

vi.mock('react-router-dom', () => ({
  useParams: () => ({ sleeperLeagueId: 'L1' }),
}))

const getTradeLabRosters = vi.fn()
const getTradeLab = vi.fn()
vi.mock('../api', () => ({
  getTradeLabRosters: (...a: unknown[]) => getTradeLabRosters(...a),
  getTradeLab: (...a: unknown[]) => getTradeLab(...a),
}))

const rosters = (over: Partial<TradeLabRosters> = {}): TradeLabRosters => ({
  available: true,
  reason: null,
  season: 2026,
  sport: 'nba',
  myRosterId: 4,
  rostersAsOf: '2026-12-14T18:30:00Z',
  teams: [
    {
      rosterId: 4,
      teamName: 'Popsharky',
      avatarId: null,
      players: [{ playerId: 'p1', name: 'Shai Gilgeous-Alexander', position: 'PG', team: 'OKC' }],
    },
    {
      rosterId: 7,
      teamName: 'Hoop Dreams',
      avatarId: null,
      players: [
        { playerId: 'p2', name: 'Joel Embiid', position: 'C', team: 'PHI' },
        { playerId: 'p3', name: 'Davion Mitchell', position: 'PG', team: 'MIA' },
      ],
    },
  ],
  ...over,
})

const cell = (playerId: string, points: number, over: Partial<TradeLabCell> = {}): TradeLabCell => ({
  playerId,
  points,
  heldPoints: null,
  flags: [],
  heldBy: null,
  gamesPlayed: null,
  lock: null,
  ...over,
})

const score = (rosterId: number, teamName: string) =>
  ({ rosterId, teamName, feedTotal: 100, officialTotal: null, scoreSource: 'FEED' }) as const

const week = (n: number, over: Partial<TradeLabWeek> = {}): TradeLabWeek => ({
  week: n,
  status: 'COUNTED',
  missingReason: null,
  give: [cell('p1', 52.5)],
  get: [cell('p2', 30), cell('p3', 21)],
  pickups: [],
  missingPickups: 0,
  pickupsMade: 0,
  pickupsVisible: 0,
  giveTotal: 52.5,
  getTotal: 51,
  net: -1.5,
  running: -1.5,
  lockData: 'AVAILABLE',
  lockDataReason: null,
  mine: score(4, 'Popsharky'),
  partner: score(7, 'Hoop Dreams'),
  scoreMismatch: false,
  ...over,
})

const result = (over: Partial<TradeLabResult> = {}): TradeLabResult => ({
  available: true,
  season: 2026,
  sport: 'nba',
  lockInLeague: false,
  throughWeek: 2,
  weeksCounted: 2,
  weeksSkipped: [],
  spotsLost: 0,
  give: [{ playerId: 'p1', name: 'Shai Gilgeous-Alexander' }],
  get: [
    { playerId: 'p2', name: 'Joel Embiid' },
    { playerId: 'p3', name: 'Davion Mitchell' },
  ],
  weeks: [week(1), week(2, { running: -3 })],
  total: -3,
  direction: 'TO_MAKE_UP',
  getTotalCounted: 102,
  getPointsWhileNotStarted: 0,
  caveats: ['Adds up credited points; does not re-pick your lineup.'],
  ...over,
})

/** Picks Hoop Dreams, one player each side, and runs the check. */
async function runCheck(r: TradeLabResult) {
  getTradeLabRosters.mockResolvedValue(rosters())
  getTradeLab.mockResolvedValue(r)
  render(<TradeLab />)
  const select = await screen.findByLabelText('Trade with')
  fireEvent.change(select, { target: { value: '7' } })
  fireEvent.click(screen.getByRole('button', { name: /Shai Gilgeous-Alexander/ }))
  fireEvent.click(screen.getByRole('button', { name: /Joel Embiid/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Check this trade' }))
  await screen.findByTestId('tl-bottom-line')
}

describe('TradeLab', () => {
  beforeEach(() => {
    getTradeLabRosters.mockReset()
    getTradeLab.mockReset()
  })

  it('states why the lab is unavailable and offers no picker', async () => {
    getTradeLabRosters.mockResolvedValue(
      rosters({ available: false, reason: 'Trade lab is Sleeper-only for now.', teams: [], myRosterId: null }),
    )
    render(<TradeLab />)
    expect(await screen.findByText('Trade lab is Sleeper-only for now.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Trade with')).toBeNull()
  })

  it('keeps the check button off until a partner and a player on each side are chosen', async () => {
    getTradeLabRosters.mockResolvedValue(rosters())
    render(<TradeLab />)
    const go = await screen.findByRole('button', { name: 'Check this trade' })
    expect(go).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Trade with'), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: /Shai Gilgeous-Alexander/ }))
    expect(go).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /Joel Embiid/ }))
    expect(go).toBeEnabled()
    expect(screen.getByText(/Rosters as of Dec 14/)).toBeInTheDocument()
  })

  it('sends the chosen partner, give and get to the API', async () => {
    await runCheck(result())
    expect(getTradeLab).toHaveBeenCalledWith('L1', { partner: 7, give: ['p1'], get: ['p2'] })
  })

  it('renders each week and the running total, and the caveat from the response', async () => {
    await runCheck(result())
    expect(screen.getByText('Week 1')).toBeInTheDocument()
    expect(screen.getByText('Week 2')).toBeInTheDocument()
    expect(screen.getByText('Adds up credited points; does not re-pick your lineup.')).toBeInTheDocument()
    const row = screen.getByText('Week 2').closest('tr')!
    expect(within(row).getByText('−3.0')).toBeInTheDocument() // Running
    expect(screen.getByText('over 2 weeks (through week 2)')).toBeInTheDocument()
  })

  it.each([
    ['GAINED', 12.5, '+12.5 gained so far'],
    ['TO_MAKE_UP', -12.5, '12.5 to make up so far'],
    ['EVEN', 0, 'Even so far'],
  ] as const)('words the bottom line for %s', (direction, total, line) => {
    expect(bottomLine(total, direction)).toBe(line)
  })

  it('shows the bottom line on the page', async () => {
    await runCheck(result({ total: 4, direction: 'GAINED' }))
    expect(screen.getByTestId('tl-bottom-line')).toHaveTextContent('+4.0 gained so far')
  })

  it('says a MISSING week was not counted, and why', async () => {
    await runCheck(
      result({
        weeks: [
          week(1),
          week(2, {
            status: 'MISSING',
            missingReason: 'Hoop Dreams has no stored scores for week 2',
            giveTotal: null,
            getTotal: null,
            net: null,
            running: null,
            give: [],
            get: [],
            mine: null,
            partner: null,
          }),
        ],
        weeksSkipped: [2],
        weeksCounted: 1,
        throughWeek: 1,
      }),
    )
    expect(screen.getByText(/Not counted: Hoop Dreams has no stored scores for week 2/)).toBeInTheDocument()
    expect(screen.getByText(/left out/)).toBeInTheDocument()
  })

  it('names a roster-spot pickup in the give cell with made and visible counts', async () => {
    await runCheck(
      result({
        spotsLost: 1,
        weeks: [
          week(1, {
            pickups: [{ playerId: 'p9', name: 'Some Streamer', points: 18.5, lock: null }],
            pickupsMade: 3,
            pickupsVisible: 1,
            giveTotal: 71,
          }),
        ],
        weeksCounted: 1,
        throughWeek: 1,
      }),
    )
    expect(screen.getByText('+ Some Streamer')).toBeInTheDocument()
    expect(screen.getByText('18.5')).toBeInTheDocument()
    expect(screen.getByText('3 pickups made, 1 visible')).toBeInTheDocument()
  })

  it('prints a provable lock next to the pickup it belongs to, and nothing on an unlocked pickup', async () => {
    await runCheck(
      result({
        lockInLeague: true,
        spotsLost: 2,
        weeks: [
          week(1, {
            pickups: [
              { playerId: 'p9', name: 'Locked Streamer', points: 7, lock: { gameDate: '2026-12-02', lastGamePoints: 23 } },
              { playerId: 'p8', name: 'Open Streamer', points: 9, lock: null },
            ],
          }),
        ],
        weeksCounted: 1,
        throughWeek: 1,
      }),
    )
    const locked = screen.getByText('+ Locked Streamer').closest('li')!
    expect(within(locked).getByText('locked Wed 12/2 · last game 23.0')).toBeInTheDocument()
    expect(within(locked).getByText('roster-spot pickup')).toBeInTheDocument()
    const open = screen.getByText('+ Open Streamer').closest('li')!
    expect(open.querySelector('.tl-lock')).toBeNull()
    expect(within(open).getByText('roster-spot pickup')).toBeInTheDocument()
  })

  it('tags flags in words, not only colour, and prints a provable lock', async () => {
    await runCheck(
      result({
        lockInLeague: true,
        weeks: [
          week(1, {
            give: [cell('p1', 52.5, { lock: { gameDate: '2026-12-02', lastGamePoints: 38.5 } })],
            get: [
              cell('p2', 0, { flags: ['BENCHED'] }),
              cell('p3', 0, { flags: ['ALREADY_YOURS'], heldPoints: 24 }),
            ],
          }),
        ],
        weeksCounted: 1,
        throughWeek: 1,
      }),
    )
    expect(screen.getByText('not started (bench or IR)')).toBeInTheDocument()
    expect(screen.getByText('already on your team, not counted (credit 24.0)')).toBeInTheDocument()
    expect(screen.getByText('locked Wed 12/2 · last game 38.5')).toBeInTheDocument()
  })

  it('says when a lock-in week has no lock data', async () => {
    await runCheck(
      result({
        lockInLeague: true,
        weeks: [week(1, { lockData: 'NONE', lockDataReason: 'week not computed' })],
        weeksCounted: 1,
        throughWeek: 1,
      }),
    )
    expect(screen.getByText('week not computed')).toBeInTheDocument()
  })

  it('shows both totals when the feed and the official score disagree', async () => {
    await runCheck(
      result({
        weeks: [
          week(1, {
            scoreMismatch: true,
            mine: { rosterId: 4, teamName: 'Popsharky', feedTotal: 142.5, officialTotal: 140, scoreSource: 'COMMISSIONER' },
          }),
        ],
        weeksCounted: 1,
        throughWeek: 1,
      }),
    )
    const note = screen.getByText(/Sleeper’s feed adds to/).closest('td')!
    expect(note).toHaveTextContent('Popsharky')
    expect(note).toHaveTextContent('142.5')
    expect(note).toHaveTextContent('140.0')
    expect(note).toHaveTextContent('commissioner’s override')
  })

  it('reports how much of the get side came from weeks a player was not started', async () => {
    await runCheck(result({ total: -32.5, getTotalCounted: 120, getPointsWhileNotStarted: 44.5 }))
    const line = screen.getByText(/came from weeks that player wasn’t started/)
    // Worded against the get side, so it can't be read as a part of the 32.5 deficit above it (CR-02).
    expect(line).toHaveTextContent('Of the 120.0 points you’d get, 44.5 came from weeks that player wasn’t started by his manager.')
    expect(line.textContent).not.toMatch(/^Of which/)
  })

  it('says nothing to compare, not an even trade, when no week was counted', async () => {
    expect(bottomLine(null, null)).toBe('Nothing to compare yet')
    await runCheck(
      result({
        total: null,
        direction: null,
        weeksCounted: 0,
        weeksSkipped: [1, 2],
        throughWeek: 0,
        getTotalCounted: 0,
        weeks: [week(1, { status: 'MISSING', missingReason: 'x' }), week(2, { status: 'MISSING', missingReason: 'x' })],
      }),
    )
    expect(screen.getByTestId('tl-bottom-line')).toHaveTextContent('Nothing to compare yet')
    expect(screen.queryByText(/Even so far/)).toBeNull()
    expect(screen.getByText('Every final week is missing a team’s scores.')).toBeInTheDocument()
  })

  it('words a missing pickup by its cause, from the numbers shown beside it', () => {
    expect(missingPickupText({ missingPickups: 1, pickupsMade: 0, pickupsVisible: 0 })).toBe(
      '1 roster spot: no pickup made this week',
    )
    expect(missingPickupText({ missingPickups: 1, pickupsMade: 4, pickupsVisible: 2 })).toBe(
      '1 roster spot: no started pickup in the stored breakdown (4 made, 2 visible)',
    )
    expect(missingPickupText({ missingPickups: 2, pickupsMade: 0, pickupsVisible: 0 })).toMatch(/^2 roster spots/)
  })

  it('shows the missing-pickup wording that matches the week on the page', async () => {
    await runCheck(
      result({
        spotsLost: 1,
        weeks: [week(1, { missingPickups: 1, pickupsMade: 0, pickupsVisible: 0 }), week(2, { missingPickups: 1, pickupsMade: 4, pickupsVisible: 2 })],
      }),
    )
    expect(screen.getByText('1 roster spot: no pickup made this week')).toBeInTheDocument()
    expect(screen.getByText('1 roster spot: no started pickup in the stored breakdown (4 made, 2 visible)')).toBeInTheDocument()
  })

  it('does not show an answer for the old selection after the picks change mid-request', async () => {
    getTradeLabRosters.mockResolvedValue(rosters())
    let resolveFirst: (r: TradeLabResult) => void = () => {}
    getTradeLab.mockReturnValueOnce(new Promise<TradeLabResult>((res) => { resolveFirst = res }))
    render(<TradeLab />)
    fireEvent.change(await screen.findByLabelText('Trade with'), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: /Shai Gilgeous-Alexander/ }))
    fireEvent.click(screen.getByRole('button', { name: /Joel Embiid/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Check this trade' }))
    // Still in flight: swap Embiid for Mitchell.
    fireEvent.click(screen.getByRole('button', { name: /Joel Embiid/ }))
    fireEvent.click(screen.getByRole('button', { name: /Davion Mitchell/ }))
    resolveFirst(result({ total: 99, direction: 'GAINED' }))
    await Promise.resolve()
    await Promise.resolve()
    expect(screen.queryByTestId('tl-bottom-line')).toBeNull()
    // The late answer did not leave the button stuck either: the new selection can be checked.
    expect(screen.getByRole('button', { name: 'Check this trade' })).toBeEnabled()
  })

  it('prints a lock with no stored game date without crashing', () => {
    expect(lockText({ gameDate: null, lastGamePoints: 12 })).toBe('locked an earlier game · last game 12.0')
  })

  it('shows the reason when the trade check itself answers unavailable', async () => {
    getTradeLabRosters.mockResolvedValue(rosters())
    getTradeLab.mockResolvedValue({ available: false, reason: 'Nothing to compare until a week is final.' })
    render(<TradeLab />)
    fireEvent.change(await screen.findByLabelText('Trade with'), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: /Shai Gilgeous-Alexander/ }))
    fireEvent.click(screen.getByRole('button', { name: /Joel Embiid/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Check this trade' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing to compare until a week is final.')
  })

  it('shows the server’s refusal for a bad proposal', async () => {
    getTradeLabRosters.mockResolvedValue(rosters())
    getTradeLab.mockRejectedValue(new Error('give must be on your roster'))
    render(<TradeLab />)
    fireEvent.change(await screen.findByLabelText('Trade with'), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: /Shai Gilgeous-Alexander/ }))
    fireEvent.click(screen.getByRole('button', { name: /Joel Embiid/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Check this trade' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('give must be on your roster')
    await waitFor(() => expect(screen.queryByTestId('tl-bottom-line')).toBeNull())
  })

  it('formats a lock as weekday, date and last-game points', () => {
    expect(lockText({ gameDate: '2026-12-02', lastGamePoints: 38.5 })).toBe('locked Wed 12/2 · last game 38.5')
  })
})
