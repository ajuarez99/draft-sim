import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Superlatives, { standingFigure } from './Superlatives'
import { LeagueDataVersionProvider, useBumpLeagueDataVersion } from '../leagueDataVersion'
import type { ConductList, Superlative, SuperlativesResponse } from '../api'

vi.mock('react-router-dom', () => ({
  useParams: () => ({ sleeperLeagueId: 'L1' }),
  // PlayerLink renders a router Link; this page's tests need only its href.
  Link: ({ to, children, className }: { to: string; children: React.ReactNode; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}))

const fetchSuperlatives = vi.fn()
const fetchConductList = vi.fn()
const saveConductEntry = vi.fn()
const deleteConductEntry = vi.fn()
const updateConductEntry = vi.fn()
vi.mock('../api', () => ({
  fetchSuperlatives: (...args: unknown[]) => fetchSuperlatives(...args),
  fetchConductList: (...args: unknown[]) => fetchConductList(...args),
  saveConductEntry: (...args: unknown[]) => saveConductEntry(...args),
  deleteConductEntry: (...args: unknown[]) => deleteConductEntry(...args),
  updateConductEntry: (...args: unknown[]) => updateConductEntry(...args),
}))

function conductList(over: Partial<ConductList> = {}): ConductList {
  return { season: 2026, canEdit: false, commissionerKnown: true, entries: [], candidates: [], ...over }
}

const KINDS = [
  'HIGHEST_WEEK', 'LOWEST_WEEK', 'BIGGEST_BLOWOUT', 'CLOSEST_GAME', 'CLOSE_WINS', 'CLOSE_LOSSES',
  'LUCKIEST', 'UNLUCKIEST', 'MOST_BENCH_POINTS', 'WAIVER_WIRE_WARRIOR', 'JABARI_SMITH_JR',
  'JOEL_EMBIID', 'UNETHICAL', 'TRENDING_TONY',
  'HEATER', 'ICE_COLD', 'MR_CONSISTENT', 'BOOM_OR_BUST', 'EMPTY_SEAT', 'FLEECED',
] as const

function notBuiltYet(kind: (typeof KINDS)[number]): Superlative {
  return {
    kind,
    available: false,
    reason: 'not built yet',
    early: false,
    value: null,
    unit: null,
    holders: [],
    emptyReason: null,
    detail: [],
    coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
  }
}

function baseline(): SuperlativesResponse {
  return {
    available: true,
    season: 2026,
    requestedSeason: null,
    sport: 'nfl',
    throughWeek: 6,
    weeksScored: 6,
    regularSeasonEnd: 14,
    early: false,
    earlyThresholdWeeks: 4,
    closeGameMargin: 10,
    suspensionWeeksObserved: [],
    commissionerListAvailable: false,
    superlatives: KINDS.map(notBuiltYet),
    leagueSleeperId: 'L1',
    scoreSources: [],
  }
}

function withKind(data: SuperlativesResponse, superlative: Superlative): SuperlativesResponse {
  return {
    ...data,
    superlatives: data.superlatives.map((s) => (s.kind === superlative.kind ? superlative : s)),
  }
}

describe('Superlatives', () => {
  beforeEach(() => {
    fetchSuperlatives.mockReset()
    fetchConductList.mockReset().mockResolvedValue(conductList())
    saveConductEntry.mockReset()
    deleteConductEntry.mockReset()
  })

  it('shows the payload reason when the whole page is unavailable', async () => {
    fetchSuperlatives.mockResolvedValue({
      available: false,
      reason: 'no week of this season has been scored yet',
      season: 2026,
      requestedSeason: null,
      sport: 'nfl',
      throughWeek: null,
      weeksScored: 0,
      regularSeasonEnd: null,
      early: false,
      earlyThresholdWeeks: 4,
      closeGameMargin: 10,
      suspensionWeeksObserved: [],
      commissionerListAvailable: false,
      superlatives: [],
      leagueSleeperId: 'L1',
    })
    render(<Superlatives />)

    expect(await screen.findByText(/no week of this season has been scored yet/)).toBeInTheDocument()
  })

  it('renders every kind with its own reason, never blank, when nothing is built yet', async () => {
    fetchSuperlatives.mockResolvedValue(baseline())
    render(<Superlatives />)

    expect(await screen.findByText('Highest week')).toBeInTheDocument()
    const reasons = await screen.findAllByText('not built yet')
    expect(reasons).toHaveLength(KINDS.length)
  })

  it('renders both names when two teams tie for a superlative', async () => {
    const tied: Superlative = {
      kind: 'HIGHEST_WEEK',
      available: true,
      reason: null,
      early: false,
      value: 180.5,
      unit: 'POINTS',
      holders: [
        { rosterId: 1, managerId: 10, teamName: 'Team A', username: null, avatarId: null },
        { rosterId: 2, managerId: 20, teamName: 'Team B', username: null, avatarId: null },
      ],
      emptyReason: null,
      detail: [
        { type: 'WEEK_SCORE', week: 3, rosterId: 1, points: 180.5 },
        { type: 'WEEK_SCORE', week: 4, rosterId: 2, points: 180.5 },
      ],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), tied))
    render(<Superlatives />)

    expect(await screen.findByText('Team A')).toBeInTheDocument()
    expect(screen.getByText('Team B')).toBeInTheDocument()
  })

  it('prints the payload margin on the close-wins card, not a hardcoded number', async () => {
    const closeWins: Superlative = {
      kind: 'CLOSE_WINS',
      available: true,
      reason: null,
      early: false,
      value: 3,
      unit: 'WINS',
      holders: [{ rosterId: 4, managerId: 17, teamName: 'Escape Artists', username: null, avatarId: null }],
      emptyReason: null,
      detail: [
        {
          type: 'GAME', week: 2, rosterId: 4, opponentRosterId: 9, opponentTeamName: 'Others',
          points: 118.4, opponentPoints: 112.1, margin: 6.3,
        },
      ],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    const data = withKind(baseline(), closeWins)
    data.closeGameMargin = 15
    fetchSuperlatives.mockResolvedValue(data)
    render(<Superlatives />)

    expect(await screen.findByText(/by under 15 points/)).toBeInTheDocument()
  })

  it('renders a coverage note as "N of M weeks"', async () => {
    const blowout: Superlative = {
      kind: 'BIGGEST_BLOWOUT',
      available: true,
      reason: null,
      early: false,
      value: 55.2,
      unit: 'POINTS',
      holders: [{ rosterId: 1, managerId: 10, teamName: 'Team A', username: null, avatarId: null }],
      emptyReason: null,
      detail: [
        {
          type: 'GAME', week: 2, rosterId: 1, opponentRosterId: 2, opponentTeamName: 'Team B',
          points: 150, opponentPoints: 94.8, margin: 55.2,
        },
      ],
      coverage: { weeksCovered: 5, weeksExcluded: 1, reasons: ['week 3: no pairings stored'] },
      playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), blowout))
    render(<Superlatives />)

    expect(await screen.findByText(/5 of 6 weeks/)).toBeInTheDocument()
  })

  it('shows the early caveat beside the card title when a kind is early', async () => {
    const luckiest: Superlative = {
      kind: 'LUCKIEST',
      available: true,
      reason: null,
      early: true,
      value: 2.4,
      unit: 'WINS',
      holders: [{ rosterId: 1, managerId: 10, teamName: 'Team A', username: null, avatarId: null }],
      emptyReason: null,
      detail: [],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    const data = baseline()
    data.early = true
    fetchSuperlatives.mockResolvedValue(withKind(data, luckiest))
    render(<Superlatives />)

    expect(await screen.findByText(/early — this is mostly noise/)).toBeInTheDocument()
  })

  it('renders an empty reason instead of naming a team with zero close games', async () => {
    const closeWins: Superlative = {
      kind: 'CLOSE_WINS',
      available: true,
      reason: null,
      early: false,
      value: null,
      unit: 'WINS',
      holders: [],
      emptyReason: 'no close games yet',
      detail: [],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), closeWins))
    render(<Superlatives />)

    expect(await screen.findByText('no close games yet')).toBeInTheDocument()
  })

  it('states the regular season window in the header', async () => {
    fetchSuperlatives.mockResolvedValue(baseline())
    render(<Superlatives />)

    expect(await screen.findByText(/through week 6/)).toBeInTheDocument()
    expect(screen.getByText(/Regular season/)).toBeInTheDocument()
  })

  it('says every scored week counts when there is no playoff start set', async () => {
    const data = baseline()
    data.regularSeasonEnd = null
    fetchSuperlatives.mockResolvedValue(data)
    render(<Superlatives />)

    expect(await screen.findByText(/every scored week counts/)).toBeInTheDocument()
  })

  // Spec 057: a hand-entered number is never presented as if it were measured.
  it('names the commissioner-entered weeks in words, and says nothing when every week is the feed', async () => {
    const data = baseline()
    data.scoreSources = [
      { week: 1, source: 'COMMISSIONER' }, { week: 2, source: 'COMMISSIONER' },
      { week: 3, source: 'OFFICIAL' }, { week: 4, source: 'FEED' },
    ]
    fetchSuperlatives.mockResolvedValue(data)
    const { unmount } = render(<Superlatives />)
    expect(await screen.findByText('Weeks 1–2 use scores the commissioner entered from the Sleeper app.')).toBeInTheDocument()
    expect(screen.getByText("Week 3 uses Sleeper's official totals.")).toBeInTheDocument()
    unmount()

    const feedOnly = baseline()
    feedOnly.scoreSources = [{ week: 1, source: 'FEED' }, { week: 2, source: 'FEED' }]
    fetchSuperlatives.mockResolvedValue(feedOnly)
    render(<Superlatives />)
    await screen.findByText(/through week 6/)
    expect(screen.queryByText(/commissioner entered/)).not.toBeInTheDocument()
    expect(screen.queryByText(/official totals/)).not.toBeInTheDocument()
  })

  // FR-002 (2026-09-23 live-check finding): the week must be visible on the
  // card itself, not only after expanding "Games".
  it('shows the week on the card itself, without expanding "Games"', async () => {
    const highest: Superlative = {
      kind: 'HIGHEST_WEEK',
      available: true,
      reason: null,
      early: false,
      value: 164.96,
      unit: 'POINTS',
      holders: [{ rosterId: 1, managerId: 10, teamName: 'Master Bates', username: null, avatarId: null }],
      emptyReason: null,
      detail: [{ type: 'WEEK_SCORE', week: 1, rosterId: 1, points: 164.96 }],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), highest))
    render(<Superlatives />)

    const line = await screen.findByText('164.96 points · week 1')
    expect(line.closest('details')).toBeNull()
  })

  it('names the opponent inline for a game kind, alongside the figure and week', async () => {
    const blowout: Superlative = {
      kind: 'BIGGEST_BLOWOUT',
      available: true,
      reason: null,
      early: false,
      value: 99.68,
      unit: 'POINTS',
      holders: [{ rosterId: 1, managerId: 10, teamName: 'Team A', username: null, avatarId: null }],
      emptyReason: null,
      detail: [
        {
          type: 'GAME', week: 2, rosterId: 1, opponentRosterId: 2,
          opponentTeamName: 'Dart has hit anotha Bower', points: 150, opponentPoints: 50.32, margin: 99.68,
        },
      ],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), blowout))
    render(<Superlatives />)

    const line = await screen.findByText('99.68 points over Dart has hit anotha Bower · week 2')
    expect(line.closest('details')).toBeNull()
  })

  it('gives each tied holder its own week/opponent rather than one shared figure', async () => {
    const closest: Superlative = {
      kind: 'CLOSEST_GAME',
      available: true,
      reason: null,
      early: false,
      value: 0.5,
      unit: 'POINTS',
      holders: [
        { rosterId: 1, managerId: 10, teamName: 'Team A', username: null, avatarId: null },
        { rosterId: 2, managerId: 20, teamName: 'Team B', username: null, avatarId: null },
        { rosterId: 3, managerId: 30, teamName: 'Team C', username: null, avatarId: null },
      ],
      emptyReason: null,
      detail: [
        { type: 'GAME', week: 1, rosterId: 1, opponentRosterId: 9, opponentTeamName: 'X', points: 100, opponentPoints: 99.5, margin: 0.5 },
        { type: 'GAME', week: 4, rosterId: 2, opponentRosterId: 8, opponentTeamName: 'Y', points: 88, opponentPoints: 87.5, margin: 0.5 },
        { type: 'GAME', week: 7, rosterId: 3, opponentRosterId: 7, opponentTeamName: 'Z', points: 77, opponentPoints: 76.5, margin: 0.5 },
      ],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), closest))
    render(<Superlatives />)

    expect(await screen.findByText(/week 1/)).toBeInTheDocument()
    expect(screen.getByText(/week 4/)).toBeInTheDocument()
    expect(screen.getByText(/week 7/)).toBeInTheDocument()
  })

  it('lists a close-game holder\'s weeks inline in short form', async () => {
    const closeWins: Superlative = {
      kind: 'CLOSE_WINS',
      available: true,
      reason: null,
      early: false,
      value: 3,
      unit: 'WINS',
      holders: [{ rosterId: 4, managerId: 17, teamName: 'Escape Artists', username: null, avatarId: null }],
      emptyReason: null,
      detail: [
        { type: 'GAME', week: 4, rosterId: 4, opponentRosterId: 1, opponentTeamName: 'X', points: 100, opponentPoints: 95, margin: 5 },
        { type: 'GAME', week: 9, rosterId: 4, opponentRosterId: 2, opponentTeamName: 'Y', points: 101, opponentPoints: 97, margin: 4 },
        { type: 'GAME', week: 13, rosterId: 4, opponentRosterId: 3, opponentTeamName: 'Z', points: 102, opponentPoints: 99, margin: 3 },
      ],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), closeWins))
    render(<Superlatives />)

    expect(await screen.findByText('weeks 4, 9, 13')).toBeInTheDocument()
  })

  // Text spans nodes (the payload's numeric margin is its own interpolated
  // text node), so these two assert on the value line's full textContent
  // directly rather than via a cross-node RTL text query.
  it('reads "loss" singular on the close-losses card', async () => {
    const closeLosses: Superlative = {
      kind: 'CLOSE_LOSSES',
      available: true,
      reason: null,
      early: false,
      value: 1,
      unit: 'GAMES',
      holders: [{ rosterId: 6, managerId: 60, teamName: 'Heartbreak Kid', username: null, avatarId: null }],
      emptyReason: null,
      detail: [
        { type: 'GAME', week: 2, rosterId: 6, opponentRosterId: 1, opponentTeamName: 'X', points: 95, opponentPoints: 100, margin: 5 },
      ],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), closeLosses))
    const { container } = render(<Superlatives />)

    const valueEl = await screen.findByText('1 loss')
    expect(valueEl.closest('.sl-value')?.textContent).toBe('1 loss by under 10 points')
    expect(container.querySelector('.sl-value')?.textContent).not.toContain('losses')
  })

  it('reads "losses" plural on the close-losses card for a count above one', async () => {
    const closeLosses: Superlative = {
      kind: 'CLOSE_LOSSES',
      available: true,
      reason: null,
      early: false,
      value: 3,
      unit: 'GAMES',
      holders: [{ rosterId: 6, managerId: 60, teamName: 'Heartbreak Kid', username: null, avatarId: null }],
      emptyReason: null,
      detail: [
        { type: 'GAME', week: 2, rosterId: 6, opponentRosterId: 1, opponentTeamName: 'X', points: 95, opponentPoints: 100, margin: 5 },
        { type: 'GAME', week: 5, rosterId: 6, opponentRosterId: 2, opponentTeamName: 'Y', points: 96, opponentPoints: 99, margin: 3 },
        { type: 'GAME', week: 8, rosterId: 6, opponentRosterId: 3, opponentTeamName: 'Z', points: 97, opponentPoints: 98, margin: 1 },
      ],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), closeLosses))
    render(<Superlatives />)

    const valueEl = await screen.findByText('3 losses')
    expect(valueEl.closest('.sl-value')?.textContent).toBe('3 losses by under 10 points')
  })

  // T035 (US2): the reading is the figure itself and belongs inline, next to
  // the span it covers -- not folded into the generic value line.
  it('renders the luck reading inline on the holder line', async () => {
    const luckiest: Superlative = {
      kind: 'LUCKIEST',
      available: true,
      reason: null,
      early: false,
      value: 2.4,
      unit: 'WINS',
      holders: [{ rosterId: 1, managerId: 10, teamName: 'Team A', username: null, avatarId: null }],
      emptyReason: null,
      detail: [
        {
          type: 'LUCK', rosterId: 1, actualWins: 5, expectedWins: 2.6, winsAboveExpected: 2.4,
          swingWeeks: [{ week: 3, result: 'WON', points: 88.4, weeklyRank: 9, opponent: 'Team B' }],
          fromWeek: 1, throughWeek: 6, reading: '2.40 more wins than their scores earned',
        },
      ],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), luckiest))
    render(<Superlatives />)

    expect(
      await screen.findByText('2.40 more wins than their scores earned · weeks 1–6'),
    ).toBeInTheDocument()
  })

  it('reads "week 3", not "weeks 3–3", when the span is a single week', async () => {
    const luckiest: Superlative = {
      kind: 'LUCKIEST',
      available: true,
      reason: null,
      early: true,
      value: 0.8,
      unit: 'WINS',
      holders: [{ rosterId: 1, managerId: 10, teamName: 'Team A', username: null, avatarId: null }],
      emptyReason: null,
      detail: [
        {
          type: 'LUCK', rosterId: 1, actualWins: 1, expectedWins: 0.2, winsAboveExpected: 0.8,
          swingWeeks: [], fromWeek: 3, throughWeek: 3, reading: '0.80 more wins than their scores earned',
        },
      ],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), luckiest))
    render(<Superlatives />)

    expect(
      await screen.findByText('0.80 more wins than their scores earned · week 3'),
    ).toBeInTheDocument()
  })

  it('puts swing weeks in the expandable detail, not on the card itself', async () => {
    const luckiest: Superlative = {
      kind: 'LUCKIEST',
      available: true,
      reason: null,
      early: false,
      value: 2.4,
      unit: 'WINS',
      holders: [{ rosterId: 1, managerId: 10, teamName: 'Team A', username: null, avatarId: null }],
      emptyReason: null,
      detail: [
        {
          type: 'LUCK', rosterId: 1, actualWins: 5, expectedWins: 2.6, winsAboveExpected: 2.4,
          swingWeeks: [{ week: 3, result: 'WON', points: 88.4, weeklyRank: 9, opponent: 'Team B' }],
          fromWeek: 1, throughWeek: 6, reading: '2.40 more wins than their scores earned',
        },
      ],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), luckiest))
    render(<Superlatives />)

    const figure = await screen.findByText('2.40 more wins than their scores earned · weeks 1–6')
    expect(figure.closest('details')).toBeNull()

    const swingWeek = screen.getByText(/9th that week/)
    expect(swingWeek.closest('details')).not.toBeNull()
    expect(screen.getByText('Swing weeks').tagName.toLowerCase()).toBe('summary')
  })

  it('renders the bench span and worst week inline on the holder line', async () => {
    const bench: Superlative = {
      kind: 'MOST_BENCH_POINTS',
      available: true,
      reason: null,
      early: false,
      value: 210.55,
      unit: 'POINTS',
      holders: [{ rosterId: 2, managerId: 20, teamName: 'Bench Warmers', username: null, avatarId: null }],
      emptyReason: null,
      detail: [
        {
          type: 'BENCH_TOTAL', rosterId: 2, pointsLeft: 210.55, weeksCounted: 6,
          fromWeek: 1, throughWeek: 6, biggestWeek: { week: 4, pointsLeft: 55.2 },
        },
      ],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), bench))
    render(<Superlatives />)

    expect(
      await screen.findByText('210.55 points left on the bench · weeks 1–6 · worst: week 4 (55.20)'),
    ).toBeInTheDocument()
  })

  // T040 (US3): the total line and each top pickup render inline on the
  // holder's own line, tied by the pickup row's rosterId.
  it('renders the waiver pickup total and each top pickup inline', async () => {
    const waiver: Superlative = {
      kind: 'WAIVER_WIRE_WARRIOR',
      available: true,
      reason: null,
      early: false,
      value: 88.4,
      unit: 'POINTS',
      holders: [{ rosterId: 3, managerId: 30, teamName: 'Waiver Wire Warriors', username: null, avatarId: null }],
      emptyReason: null,
      detail: [
        {
          type: 'PICKUP', rosterId: 3, playerId: 'p1', playerName: 'Some Guy', position: 'RB',
          addedWeek: 4, addType: 'WAIVER', startedWeeks: [5, 6], points: 52.1,
        },
        {
          type: 'PICKUP', rosterId: 3, playerId: 'p2', playerName: 'Another Guy', position: 'WR',
          addedWeek: 2, addType: 'FREE_AGENT', startedWeeks: [3], points: 36.3,
        },
      ],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), waiver))
    render(<Superlatives />)

    expect(
      await screen.findByText('88.40 points from waiver pickups · weeks 1–6'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Some Guy (RB) — 52.10 pts, added week 4 off waivers, started weeks 5, 6'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Another Guy (WR) — 36.30 pts, added week 2 off free agency, started week 3'),
    ).toBeInTheDocument()
  })

  it('shows the unavailable reason for waiver wire warrior like any other kind', async () => {
    const waiver: Superlative = {
      kind: 'WAIVER_WIRE_WARRIOR',
      available: false,
      reason: "Transactions for this season haven't loaded yet.",
      early: false,
      value: null,
      unit: null,
      holders: [],
      emptyReason: null,
      detail: [],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), waiver))
    render(<Superlatives />)

    expect(
      await screen.findByText(/Transactions for this season haven't loaded yet/),
    ).toBeInTheDocument()
  })

  // T080 (US7): JABARI_SMITH_JR is player-headed -- `holders` stays `[]` and
  // `playerHolders` carries the tied winners, each with its own add list.
  it('renders two tied players for the Jabari Smith Jr. Award, each with its own adds', async () => {
    const jabari: Superlative = {
      kind: 'JABARI_SMITH_JR',
      available: true,
      reason: null,
      early: false,
      value: 14,
      unit: 'ADDS',
      holders: [],
      emptyReason: null,
      detail: [
        {
          type: 'ADD', playerId: 'p1', week: 1, rosterId: 2, teamName: 'Team A', avatarId: null,
          addType: 'WAIVER', faabBid: 12,
        },
        {
          type: 'ADD', playerId: 'p1', week: 3, rosterId: 5, teamName: 'Team B', avatarId: null,
          addType: 'FREE_AGENT', faabBid: null,
        },
        {
          type: 'ADD', playerId: 'p2', week: 2, rosterId: 4, teamName: 'Team C', avatarId: null,
          addType: 'WAIVER', faabBid: 0,
        },
      ],
      coverage: null,
      playerHolders: [
        { playerId: 'p1', playerName: 'Jake LaRavia', position: 'PF', team: 'MEM', adds: 14, distinctTeams: 8 },
        { playerId: 'p2', playerName: 'Brice Sensabaugh', position: 'SF', team: 'UTA', adds: 14, distinctTeams: 8 },
      ],
      standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), jabari))
    render(<Superlatives />)

    expect(await screen.findByText('The Jabari Smith Jr. Award')).toBeInTheDocument()
    expect(screen.getByText('Jake LaRavia (PF)')).toBeInTheDocument()
    expect(screen.getByText('Brice Sensabaugh (SF)')).toBeInTheDocument()
    expect(screen.getByText('MEM · 14 adds by 8 teams')).toBeInTheDocument()
    expect(screen.getByText('UTA · 14 adds by 8 teams')).toBeInTheDocument()

    // Each player's own adds render, not interleaved with the other's.
    expect(screen.getByText('Team A')).toBeInTheDocument()
    expect(screen.getByText('Team B')).toBeInTheDocument()
    expect(screen.getByText('Team C')).toBeInTheDocument()
  })

  it('renders "Waiver ($N)" for a bid, "Waiver" for a null bid, and "Free agent" for FA -- $0 is a real bid', async () => {
    const jabari: Superlative = {
      kind: 'JABARI_SMITH_JR',
      available: true,
      reason: null,
      early: false,
      value: 3,
      unit: 'ADDS',
      holders: [],
      emptyReason: null,
      detail: [
        {
          type: 'ADD', playerId: 'p1', week: 1, rosterId: 2, teamName: 'Team A', avatarId: null,
          addType: 'WAIVER', faabBid: 12,
        },
        {
          type: 'ADD', playerId: 'p1', week: 2, rosterId: 3, teamName: 'Team B', avatarId: null,
          addType: 'WAIVER', faabBid: null,
        },
        {
          type: 'ADD', playerId: 'p1', week: 3, rosterId: 4, teamName: 'Team C', avatarId: null,
          addType: 'WAIVER', faabBid: 0,
        },
        {
          type: 'ADD', playerId: 'p1', week: 4, rosterId: 5, teamName: 'Team D', avatarId: null,
          addType: 'FREE_AGENT', faabBid: null,
        },
      ],
      coverage: null,
      playerHolders: [
        { playerId: 'p1', playerName: 'Some Guy', position: 'C', team: null, adds: 4, distinctTeams: 4 },
      ],
      standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), jabari))
    render(<Superlatives />)

    expect(await screen.findByText('Some Guy (C)')).toBeInTheDocument()
    // No real-life team: the team is left out, not shown as "Free agent",
    // which the rows below already use for the FA add type.
    expect(screen.getByText('4 adds by 4 teams')).toBeInTheDocument()
    expect(screen.getByText('Waiver ($12)')).toBeInTheDocument()
    expect(screen.getByText('Waiver')).toBeInTheDocument()
    expect(screen.getByText('Waiver ($0)')).toBeInTheDocument()
    expect(screen.getByText('Free agent')).toBeInTheDocument()
  })

  it('shows the emptyReason for the Jabari Smith Jr. Award when nobody has been added', async () => {
    const jabari: Superlative = {
      kind: 'JABARI_SMITH_JR',
      available: true,
      reason: null,
      early: false,
      value: null,
      unit: 'ADDS',
      holders: [],
      emptyReason: "nobody's been picked up yet",
      detail: [],
      coverage: null,
      playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), jabari))
    render(<Superlatives />)

    expect(await screen.findByText("nobody's been picked up yet")).toBeInTheDocument()
  })

  // T079 fix: `holders` alone used to decide "empty". A kind with playerHolders
  // non-empty but holders == [] (true for every JABARI_SMITH_JR result) must
  // never render the empty state.
  it('does not render the empty state when playerHolders is non-empty but holders is empty', async () => {
    const jabari: Superlative = {
      kind: 'JABARI_SMITH_JR',
      available: true,
      reason: null,
      early: false,
      value: 1,
      unit: 'ADDS',
      holders: [],
      emptyReason: "nobody's been picked up yet",
      detail: [
        {
          type: 'ADD', playerId: 'p1', week: 1, rosterId: 2, teamName: 'Team A', avatarId: null,
          addType: 'WAIVER', faabBid: null,
        },
      ],
      coverage: null,
      playerHolders: [
        { playerId: 'p1', playerName: 'Some Guy', position: 'C', team: 'BOS', adds: 1, distinctTeams: 1 },
      ],
      standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), jabari))
    render(<Superlatives />)

    expect(await screen.findByText('Some Guy (C)')).toBeInTheDocument()
    expect(screen.queryByText("nobody's been picked up yet")).not.toBeInTheDocument()
  })

  // T049 (US4): the "cause unknown" line is unconditional -- present even
  // before any holder is checked -- and "estimated" is said on the total
  // and on every player line, never left to be assumed once.
  it('shows "cause unknown" and marks the Embiid costs estimated', async () => {
    const embiid: Superlative = {
      kind: 'JOEL_EMBIID',
      available: true,
      reason: null,
      early: false,
      value: 62.4,
      unit: 'POINTS',
      holders: [{ rosterId: 5, managerId: 50, teamName: 'Process Trusters', username: null, avatarId: null }],
      emptyReason: null,
      detail: [
        {
          type: 'ABSENCE', rosterId: 5, playerId: 'e1', playerName: 'The Process', position: 'C',
          weeksMissed: 6, gamesMissed: 8, pointsPerGame: 10.4, estimatedPointsLost: 62.4, estimated: true,
        },
      ],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), embiid))
    render(<Superlatives />)

    expect(await screen.findByText(/^Weeks missed, cause unknown\./)).toBeInTheDocument()
    // The total is the row's headline figure (stat column) and still says "estimated".
    expect(screen.getByText('62.40 estimated points lost')).toHaveClass('sl-stat')
    expect(
      screen.getByText('The Process (C) — 6 weeks missed · 10.40 pts/game · 62.40 pts lost (sat 8 games, estimated)'),
    ).toBeInTheDocument()
  })

  it('shows the "cause unknown" line even when nobody qualifies for the Embiid award', async () => {
    const embiid: Superlative = {
      kind: 'JOEL_EMBIID',
      available: true,
      reason: null,
      early: false,
      value: null,
      unit: 'POINTS',
      holders: [],
      emptyReason: "nobody's been bitten yet",
      detail: [],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), embiid))
    render(<Superlatives />)

    expect(await screen.findByText(/^Weeks missed, cause unknown\./)).toBeInTheDocument()
    expect(screen.getByText("nobody's been bitten yet")).toBeInTheDocument()
  })

  // T060 (US6): the tracking-began line, from the payload's own
  // suspensionWeeksObserved, not a hardcoded week.
  it('shows when suspension tracking began, from the payload', async () => {
    const data = baseline()
    data.suspensionWeeksObserved = [3, 4, 6]
    fetchSuperlatives.mockResolvedValue(data)
    render(<Superlatives />)

    expect(await screen.findByText('tracking began week 3')).toBeInTheDocument()
  })

  // The backend now lists only SCORED weeks in suspensionWeeksObserved, so
  // an empty list is the ordinary early-season case, not an error (2026-09-23).
  it('says tracking has not covered a scored week yet when suspensionWeeksObserved is empty', async () => {
    fetchSuperlatives.mockResolvedValue(baseline())
    render(<Superlatives />)

    expect(
      await screen.findByText("suspension tracking hasn't covered a scored week yet"),
    ).toBeInTheDocument()
  })

  // Live-check finding (2026-09-23): when nobody qualifies, the backend's own
  // emptyReason already says the tracking-empty sentence ("...and the
  // commissioner's list is empty"), so the separate fallback tracking line
  // must not repeat it -- the sentence should appear exactly once on the card.
  it('does not repeat the tracking sentence when the backend\'s emptyReason already says it', async () => {
    const unethical: Superlative = {
      kind: 'UNETHICAL',
      available: true,
      reason: null,
      early: false,
      value: null,
      unit: null,
      holders: [],
      emptyReason: "suspension tracking hasn't covered a scored week yet, and the commissioner's list is empty",
      detail: [],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), unethical))
    render(<Superlatives />)

    const matches = await screen.findAllByText(/suspension tracking hasn't covered a scored week yet/)
    expect(matches).toHaveLength(1)
    expect(matches[0]).toHaveTextContent(
      "suspension tracking hasn't covered a scored week yet, and the commissioner's list is empty",
    )
  })

  it('still shows "tracking began week N" beside an emptyReason, since it adds information', async () => {
    const unethical: Superlative = {
      kind: 'UNETHICAL',
      available: true,
      reason: null,
      early: false,
      value: null,
      unit: null,
      holders: [],
      emptyReason: 'no suspensions or commissioner entries yet',
      detail: [],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    const data = baseline()
    data.suspensionWeeksObserved = [3, 4, 6]
    fetchSuperlatives.mockResolvedValue(withKind(data, unethical))
    render(<Superlatives />)

    expect(await screen.findByText('tracking began week 3')).toBeInTheDocument()
    expect(screen.getByText('no suspensions or commissioner entries yet')).toBeInTheDocument()
  })

  // FR-002 (2026-09-23 live-check finding): the weeks a CONDUCT row counted
  // for print on BOTH sources, not just SUSPENDED, and consecutive weeks
  // compress into a range rather than a raw comma list.
  it('renders Unethical Award rows with weeks on both sources, compressing a consecutive run', async () => {
    const unethical: Superlative = {
      kind: 'UNETHICAL',
      available: true,
      reason: null,
      early: false,
      value: 2,
      unit: 'GAMES',
      holders: [{ rosterId: 7, managerId: 70, teamName: 'Bad Actors', username: null, avatarId: null }],
      emptyReason: null,
      detail: [
        {
          type: 'CONDUCT', rosterId: 7, playerId: 'p9', playerName: 'Suspended Guy',
          source: 'SUSPENDED', weeks: [3, 4, 5], reason: null,
        },
        {
          type: 'CONDUCT', rosterId: 7, playerId: 'p10', playerName: 'Tyler Loop',
          source: 'COMMISSIONER', weeks: [2], reason: 'traded away his own starters, twice',
        },
        {
          type: 'CONDUCT', rosterId: 7, playerId: 'p11', playerName: 'Scattered Guy',
          source: 'SUSPENDED', weeks: [3, 7, 9], reason: null,
        },
      ],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), unethical))
    render(<Superlatives />)

    expect(await screen.findByText('Suspended Guy — Suspended · weeks 3–5')).toBeInTheDocument()
    expect(
      screen.getByText("Tyler Loop — Commissioner's call: traded away his own starters, twice · week 2"),
    ).toBeInTheDocument()
    expect(screen.getByText('Scattered Guy — Suspended · weeks 3, 7, 9')).toBeInTheDocument()
  })

  // ---- the commissioner's list, opened in place from the Unethical card (spec 040 US2) ----------

  const A_PLAYER = {
    id: 1, playerId: '4034', playerName: 'A Player', position: 'RB', proTeam: 'KC', reason: 'reasons',
    appliesFromWeek: 3, appliesThroughWeek: null, addedBy: 'Commish', createdAt: '2026-10-14T19:02:11Z',
  }
  const A_PLAYER_CANDIDATE = {
    playerId: '4034', playerName: 'A Player', position: 'RB', proTeam: 'KC', fantasyTeam: null,
  }
  const B_PLAYER_CANDIDATE = {
    playerId: '4035', playerName: 'B Player', position: 'WR', proTeam: 'DAL', fantasyTeam: null,
  }

  async function openConductList(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: /^Commissioner's list/ }))
  }

  const emptyUnethical: Superlative = {
    kind: 'UNETHICAL', available: true, reason: null, early: false, value: null, unit: null,
    holders: [], emptyReason: 'nobody has been named yet', detail: [], coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
  }

  it("hides add/edit/remove controls on the commissioner's list when canEdit is false", async () => {
    fetchConductList.mockResolvedValue(conductList({ canEdit: false, entries: [A_PLAYER] }))
    fetchSuperlatives.mockResolvedValue(baseline())
    const user = userEvent.setup()
    render(<Superlatives />)

    await openConductList(user)
    expect(await screen.findByText('A Player')).toBeInTheDocument()
    expect(screen.queryByText('Add to the list')).not.toBeInTheDocument()
    expect(screen.queryByText('Edit')).not.toBeInTheDocument()
    expect(screen.queryByText('Remove')).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it("shows add/edit/remove controls on the commissioner's list when canEdit is true", async () => {
    fetchConductList.mockResolvedValue(conductList({ canEdit: true, entries: [A_PLAYER] }))
    fetchSuperlatives.mockResolvedValue(baseline())
    const user = userEvent.setup()
    render(<Superlatives />)

    await openConductList(user)
    expect(await screen.findByText('Add to the list')).toBeInTheDocument()
    expect(screen.getByText('Edit')).toBeInTheDocument()
    expect(screen.getByText('Remove')).toBeInTheDocument()
  })

  // F5: canEdit and commissionerKnown come from the conduct-list response alone, never from the
  // award payload's commissionerListAvailable (which is false here and must not matter).
  it('takes canEdit from the conduct-list response, not from commissionerListAvailable', async () => {
    fetchConductList.mockResolvedValue(conductList({ canEdit: true }))
    fetchSuperlatives.mockResolvedValue({ ...baseline(), commissionerListAvailable: false })
    const user = userEvent.setup()
    render(<Superlatives />)

    await openConductList(user)
    expect(await screen.findByText('Add to the list')).toBeInTheDocument()
  })

  it('shows the no-commissioner note instead of controls when the list says no commissioner is known', async () => {
    fetchConductList.mockResolvedValue(conductList({ canEdit: false, commissionerKnown: false }))
    fetchSuperlatives.mockResolvedValue(baseline())
    const user = userEvent.setup()
    render(<Superlatives />)

    await openConductList(user)
    expect(
      await screen.findByText("No commissioner is known for this league, so the list can't be edited."),
    ).toBeInTheDocument()
    expect(screen.queryByText('Add to the list')).not.toBeInTheDocument()
  })

  it('renders a reason containing a tag as literal text, never as markup', async () => {
    fetchConductList.mockResolvedValue(
      conductList({ entries: [{ ...A_PLAYER, id: 2, playerId: '9999', playerName: 'Sneaky Guy', reason: '<b>bold move</b>', addedBy: null }] }),
    )
    fetchSuperlatives.mockResolvedValue(baseline())
    const user = userEvent.setup()
    const { container } = render(<Superlatives />)

    await openConductList(user)
    const reasonEl = await screen.findByText('<b>bold move</b>')
    expect(reasonEl.tagName.toLowerCase()).not.toBe('b')
    expect(container.querySelector('b')).toBeNull()
  })

  // Live-check finding (2026-09-23): saving used to refetch only the conduct list, so the UNETHICAL
  // card above kept showing its stale emptyReason until a full page reload.
  it('refetches the superlatives payload after saving a commissioner entry', async () => {
    const filledUnethical: Superlative = {
      kind: 'UNETHICAL', available: true, reason: null, early: false, value: 1, unit: 'GAMES',
      holders: [{ rosterId: 9, managerId: 90, teamName: 'Team X', username: null, avatarId: null }],
      emptyReason: null,
      detail: [
        {
          type: 'CONDUCT', rosterId: 9, playerId: '4034', playerName: 'A Player',
          source: 'COMMISSIONER', weeks: [2], reason: 'reasons',
        },
      ],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    fetchSuperlatives
      .mockResolvedValueOnce(withKind(baseline(), emptyUnethical))
      .mockResolvedValueOnce(withKind(baseline(), filledUnethical))
    fetchConductList.mockResolvedValue(conductList({ canEdit: true, candidates: [A_PLAYER_CANDIDATE] }))
    saveConductEntry.mockResolvedValue(A_PLAYER)

    const user = userEvent.setup()
    render(<Superlatives />)

    expect(await screen.findByText('nobody has been named yet')).toBeInTheDocument()

    await openConductList(user)
    await user.click(await screen.findByRole('button', { name: 'Add to the list' }))
    await user.type(screen.getByRole('combobox', { name: 'Player' }), 'a pla')
    await user.click(screen.getByRole('option', { name: /A Player/ }))
    await user.type(screen.getByLabelText('Reason'), 'reasons')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText("A Player — Commissioner's call: reasons · week 2")).toBeInTheDocument()
    expect(fetchSuperlatives).toHaveBeenCalledTimes(2)
    expect(saveConductEntry).toHaveBeenCalledWith('L1', {
      playerId: '4034', reason: 'reasons', appliesFromWeek: 1, appliesThroughWeek: null,
    })
  })

  it('refetches the superlatives payload after removing a commissioner entry, only after a Yes', async () => {
    fetchSuperlatives
      .mockResolvedValueOnce(withKind(baseline(), { ...emptyUnethical, emptyReason: 'still on the list' }))
      .mockResolvedValueOnce(withKind(baseline(), emptyUnethical))
    fetchConductList.mockResolvedValue(conductList({ canEdit: true, entries: [{ ...A_PLAYER, id: 5 }] }))
    deleteConductEntry.mockResolvedValue(undefined)

    const user = userEvent.setup()
    render(<Superlatives />)

    expect(await screen.findByText('still on the list')).toBeInTheDocument()
    await openConductList(user)
    await user.click(await screen.findByRole('button', { name: 'Remove A Player' }))

    // The inline confirm: nothing is deleted yet, and No backs out.
    expect(deleteConductEntry).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'No' }))
    expect(deleteConductEntry).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Remove A Player' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Remove A Player' }))
    await user.click(screen.getByRole('button', { name: 'Yes' }))

    await waitFor(() => expect(screen.getByText('nobody has been named yet')).toBeInTheDocument())
    expect(deleteConductEntry).toHaveBeenCalledWith('L1', 5)
    expect(fetchSuperlatives).toHaveBeenCalledTimes(2)
  })

  // Accessibility (2026-09-23): getByLabelText fails exactly the way an accessibility tree does when a
  // <label> isn't associated with its input.
  it('makes every form control findable by its label text', async () => {
    fetchConductList.mockResolvedValue(conductList({ canEdit: true, candidates: [A_PLAYER_CANDIDATE] }))
    fetchSuperlatives.mockResolvedValue(baseline())

    const user = userEvent.setup()
    render(<Superlatives />)

    await openConductList(user)
    await user.click(await screen.findByRole('button', { name: 'Add to the list' }))

    expect(screen.getByRole('combobox', { name: 'Player' })).toBeInTheDocument()
    expect(screen.getByLabelText('Reason')).toBeInTheDocument()
    expect(screen.getByLabelText('Applies from week')).toBeInTheDocument()
    expect(screen.getByLabelText('Through week (optional)')).toBeInTheDocument()
  })

  // Spec 040 plan-review F5. This REVERSES the 2026-09-23 code-review fix that asserted the list was
  // fetched/saved/deleted against the payload's leagueSleeperId and "not the URL id". The list now
  // addresses the URL's own league row ('L1' here, per the react-router mock) so a commissioner can
  // prepare a new season before its first scored week, and it names the season it edits instead.
  it("addresses the conduct list by the URL's league id and names its own season when it differs", async () => {
    const data = { ...baseline(), leagueSleeperId: 'L1_2025', season: 2025, requestedSeason: 2026 }
    fetchSuperlatives.mockResolvedValue(data)
    fetchConductList.mockResolvedValue(
      conductList({
        season: 2026, canEdit: true,
        entries: [{ ...A_PLAYER, id: 3 }],
        candidates: [A_PLAYER_CANDIDATE, B_PLAYER_CANDIDATE],
      }),
    )
    saveConductEntry.mockResolvedValue({ ...A_PLAYER, id: 4, playerId: '4035', playerName: 'B Player' })
    deleteConductEntry.mockResolvedValue(undefined)

    const user = userEvent.setup()
    render(<Superlatives />)

    await waitFor(() => expect(fetchConductList).toHaveBeenCalledWith('L1'))
    expect(fetchConductList).not.toHaveBeenCalledWith('L1_2025')

    await openConductList(user)
    expect(await screen.findByRole('heading', { name: "Commissioner's list · 2026" })).toBeInTheDocument()
    expect(
      screen.getByText('The awards above show 2025. This 2026 list starts counting once 2026 has a scored week.'),
    ).toBeInTheDocument()

    await user.click(await screen.findByRole('button', { name: 'Add to the list' }))
    await user.type(screen.getByRole('combobox', { name: 'Player' }), 'b pl')
    await user.click(screen.getByRole('option', { name: /B Player/ }))
    await user.type(screen.getByLabelText('Reason'), 'more reasons')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(saveConductEntry).toHaveBeenCalledWith('L1', expect.objectContaining({ playerId: '4035' })),
    )

    await user.click(await screen.findByRole('button', { name: 'Remove A Player' }))
    await user.click(screen.getByRole('button', { name: 'Yes' }))
    await waitFor(() => expect(deleteConductEntry).toHaveBeenCalledWith('L1', 3))

    // The cards show 2025 and this edit was to 2026, so the cards cannot have changed: no refetch.
    expect(fetchSuperlatives).toHaveBeenCalledTimes(1)
  })

  it('shows no season note when the list is for the season the cards show', async () => {
    fetchSuperlatives.mockResolvedValue(baseline())
    const user = userEvent.setup()
    render(<Superlatives />)

    await openConductList(user)
    expect(await screen.findByRole('heading', { name: "Commissioner's list · 2026" })).toBeInTheDocument()
    expect(screen.queryByText(/The awards above show/)).not.toBeInTheDocument()
  })

  // F3: the card is a clickable <article>; the panel and its button live inside it.
  it('keeps clicks and keystrokes inside the panel from reaching the card', async () => {
    const openable: Superlative = {
      ...emptyUnethical,
      value: 2, unit: 'GAMES', emptyReason: null,
      holders: [{ rosterId: 9, managerId: 90, teamName: 'Team X', username: null, avatarId: null }],
      standings: [{ rank: 1, team: { rosterId: 9, managerId: 90, teamName: 'Team X', username: null, avatarId: null }, value: 2, note: null, hasValue: true, missingReason: null }],
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), openable))
    fetchConductList.mockResolvedValue(conductList({ canEdit: true, entries: [A_PLAYER], candidates: [A_PLAYER_CANDIDATE] }))
    const onKeyDown = vi.fn()
    const user = userEvent.setup()
    render(
      <div onKeyDown={onKeyDown}>
        <Superlatives />
      </div>,
    )

    const card = (await screen.findByText('The Unethical Award')).closest('article') as HTMLElement
    const seeAll = within(card).getByRole('button', { name: 'See all' })
    expect(seeAll).toHaveAttribute('aria-expanded', 'false')

    await openConductList(user)
    // opening the list (its own button stops propagation) did not open the standings
    expect(seeAll).toHaveAttribute('aria-expanded', 'false')

    await user.click(await within(card).findByRole('heading', { name: /Commissioner's list/ }))
    await user.click(within(card).getByText('A Player'))
    await user.click(within(card).getByRole('button', { name: 'Add to the list' }))
    await user.type(within(card).getByRole('combobox', { name: 'Player' }), 'a')
    await user.keyboard('{Enter}')

    expect(seeAll).toHaveAttribute('aria-expanded', 'false')
    expect(within(card).queryByRole('region', { name: /full standings/ })).not.toBeInTheDocument()
    expect(onKeyDown).not.toHaveBeenCalled()
  })

  // F3: the button must exist whatever the award's own state.
  it('offers the commissioner\'s list on an empty Unethical card', async () => {
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), emptyUnethical))
    fetchConductList.mockResolvedValue(conductList({ entries: [A_PLAYER, { ...A_PLAYER, id: 2, playerId: '1' }] }))
    render(<Superlatives />)

    expect(await screen.findByRole('button', { name: "Commissioner's list · 2" })).toBeInTheDocument()
  })

  it('offers the commissioner\'s list on a card that is not available yet', async () => {
    fetchSuperlatives.mockResolvedValue(baseline()) // every kind notBuiltYet
    render(<Superlatives />)

    expect(await screen.findByRole('button', { name: "Commissioner's list · 0" })).toBeInTheDocument()
  })

  // F4a: no scored week means no cards at all, but the commissioner still needs the list.
  it('offers the commissioner\'s list when the whole page is unavailable, addressed by the URL id', async () => {
    fetchSuperlatives.mockResolvedValue({
      ...baseline(), available: false, reason: 'no week of this season has been scored yet',
      throughWeek: null, weeksScored: 0, regularSeasonEnd: null, superlatives: [],
    })
    fetchConductList.mockResolvedValue(conductList({ canEdit: true, season: 2026, candidates: [A_PLAYER_CANDIDATE] }))
    const user = userEvent.setup()
    render(<Superlatives />)

    await openConductList(user)
    expect(fetchConductList).toHaveBeenCalledWith('L1')
    expect(await screen.findByRole('button', { name: 'Add to the list' })).toBeInTheDocument()
  })

  it('puts the button on the Unethical card only', async () => {
    fetchSuperlatives.mockResolvedValue(baseline())
    render(<Superlatives />)

    await screen.findByRole('button', { name: /^Commissioner's list/ })
    expect(screen.getAllByRole('button', { name: /^Commissioner's list/ })).toHaveLength(1)
    const card = screen.getByText('The Unethical Award').closest('article') as HTMLElement
    expect(within(card).getByRole('button', { name: /^Commissioner's list/ })).toBeInTheDocument()
  })

  it('L3: the trigger only points aria-controls at the panel once the panel exists', async () => {
    fetchSuperlatives.mockResolvedValue(baseline())
    fetchConductList.mockResolvedValue(conductList({ canEdit: true }))
    const user = userEvent.setup()
    render(<Superlatives />)

    const button = await screen.findByRole('button', { name: /^Commissioner's list/ })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).not.toHaveAttribute('aria-controls')

    await user.click(button)
    const id = button.getAttribute('aria-controls')
    expect(id).toBeTruthy()
    expect(document.getElementById(id as string)).not.toBeNull()
  })

  it('edits an entry in place with a PUT, then refetches the cards', async () => {
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), emptyUnethical))
    fetchConductList.mockResolvedValue(conductList({ canEdit: true, entries: [{ ...A_PLAYER, id: 7, appliesThroughWeek: 5 }] }))
    updateConductEntry.mockResolvedValue({ ...A_PLAYER, id: 7 })
    const user = userEvent.setup()
    render(<Superlatives />)

    await openConductList(user)
    expect(await screen.findByText('wk 3–5')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Edit A Player' }))
    const reason = screen.getByLabelText('Reason')
    expect(reason).toHaveValue('reasons')
    await user.clear(reason)
    await user.type(reason, 'new reason')
    const through = screen.getByLabelText('Through week (optional)')
    expect(through).toHaveValue(5)
    await user.clear(through)
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(updateConductEntry).toHaveBeenCalledWith('L1', 7, {
        reason: 'new reason', appliesFromWeek: 3, appliesThroughWeek: null,
      }),
    )
    expect(saveConductEntry).not.toHaveBeenCalled()
    await waitFor(() => expect(fetchSuperlatives).toHaveBeenCalledTimes(2))
  })

  it('shows the server message inline when a save is refused', async () => {
    fetchSuperlatives.mockResolvedValue(baseline())
    fetchConductList.mockResolvedValue(conductList({ canEdit: true, entries: [A_PLAYER] }))
    updateConductEntry.mockRejectedValue(new Error('appliesThroughWeek must be >= appliesFromWeek'))
    const user = userEvent.setup()
    render(<Superlatives />)

    await openConductList(user)
    await user.click(await screen.findByRole('button', { name: 'Edit A Player' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('appliesThroughWeek must be >= appliesFromWeek')).toBeInTheDocument()
  })

  // specs/009-auto-data-refresh T027/T028: the rail bumps a league's data
  // version when its background refresh finishes, and the page refetches.
  it('refetches when the rail bumps its league data version, and not for another league', async () => {
    function Bumper() {
      const bump = useBumpLeagueDataVersion()
      return (
        <>
          <button onClick={() => bump('L1')}>bump L1</button>
          <button onClick={() => bump('OTHER')}>bump other</button>
        </>
      )
    }
    fetchSuperlatives.mockResolvedValue(baseline())
    render(
      <LeagueDataVersionProvider>
        <Bumper />
        <Superlatives />
      </LeagueDataVersionProvider>,
    )
    await screen.findByText('Highest week')
    expect(fetchSuperlatives).toHaveBeenCalledTimes(1)

    await userEvent.click(screen.getByText('bump other'))
    expect(fetchSuperlatives).toHaveBeenCalledTimes(1)

    await userEvent.click(screen.getByText('bump L1'))
    await waitFor(() => expect(fetchSuperlatives).toHaveBeenCalledTimes(2))
    expect(fetchSuperlatives).toHaveBeenLastCalledWith('L1')
  })

  // specs/010-superlatives-full-standings T021/T026: the "See all" standings. Since
  // spec 013 US9 they expand in place under the award's row (a labelled region).
  describe('full standings (in place)', () => {
    const panel = () => screen.getByRole('region', { name: /full standings/ })
    const holder = (id: number, name: string) => ({
      rosterId: id, managerId: id * 10, teamName: name, username: null, avatarId: null,
    })
    const row = (
      rank: number | null, id: number, name: string, value: number | null, note: string | null = null,
      missingReason: string | null = null,
    ) => ({ rank, team: holder(id, name), value, note, hasValue: value != null, missingReason })

    function highestWeek(over: Partial<Superlative> = {}): Superlative {
      return {
        kind: 'HIGHEST_WEEK',
        available: true,
        reason: null,
        early: false,
        value: 180.5,
        unit: 'POINTS',
        holders: [holder(1, 'Team A')],
        emptyReason: null,
        detail: [{ type: 'WEEK_SCORE', week: 3, rosterId: 1, points: 180.5 }],
        coverage: null,
        playerHolders: [],
        standings: [
          row(1, 1, 'Team A', 180.5, 'week 3'),
          row(2, 2, 'Team B', 150.25, 'week 5'),
          row(3, 3, 'Team C', 120, 'week 1'),
        ],
        playerStandings: [], playerContributions: [], trendingCoverage: null,
        ...over,
      }
    }

    it('opens from the See all button with every row in payload order', async () => {
      fetchSuperlatives.mockResolvedValue(withKind(baseline(), highestWeek()))
      render(<Superlatives />)

      await userEvent.click(await screen.findByRole('button', { name: 'See all' }))
      const dialog = panel()
      const items = within(dialog).getAllByRole('listitem')
      expect(items).toHaveLength(3)
      expect(items[0]).toHaveTextContent('Team A')
      expect(items[0]).toHaveTextContent('180.50 points')
      expect(items[1]).toHaveTextContent('Team B')
      expect(items[2]).toHaveTextContent('Team C')
      expect(items[0]).toHaveTextContent('week 3')
    })

    it('expands in place, with no dialog, and Hide collapses it again', async () => {
      fetchSuperlatives.mockResolvedValue(withKind(baseline(), highestWeek()))
      render(<Superlatives />)

      const button = await screen.findByRole('button', { name: 'See all' })
      expect(button).toHaveAttribute('aria-expanded', 'false')
      await userEvent.click(button)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      // The standings sit inside the same row (article) as the award they belong to.
      expect(panel().closest('article')).toContainElement(button)
      expect(screen.getByRole('button', { name: 'Hide' })).toHaveAttribute('aria-expanded', 'true')

      // A click inside the panel neither collapses nor re-opens anything.
      await userEvent.click(panel())
      expect(panel()).toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: 'Hide' }))
      expect(screen.queryByRole('region', { name: /full standings/ })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'See all' })).toHaveAttribute('aria-expanded', 'false')
    })

    it('does not open from the Games summary', async () => {
      fetchSuperlatives.mockResolvedValue(withKind(baseline(), highestWeek()))
      render(<Superlatives />)

      await userEvent.click(await screen.findByText('Games'))
      expect(screen.queryByRole('region', { name: /full standings/ })).not.toBeInTheDocument()
    })

    it('opens from a click on the card body (mouse path)', async () => {
      fetchSuperlatives.mockResolvedValue(withKind(baseline(), highestWeek()))
      render(<Superlatives />)

      await userEvent.click(await screen.findByText('Highest week'))
      expect(panel()).toBeInTheDocument()
    })

    it('does not open from a card click while text is selected (B3)', async () => {
      fetchSuperlatives.mockResolvedValue(withKind(baseline(), highestWeek()))
      render(<Superlatives />)

      const title = await screen.findByText('Highest week')
      const spy = vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'Team A' } as unknown as Selection)
      try {
        await userEvent.click(title)
        expect(screen.queryByRole('region', { name: /full standings/ })).not.toBeInTheDocument()
      } finally {
        spy.mockRestore()
      }
    })

    it('stays open when a press starts inside the panel and is released elsewhere (B3)', async () => {
      fetchSuperlatives.mockResolvedValue(withKind(baseline(), highestWeek()))
      render(<Superlatives />)

      await userEvent.click(await screen.findByRole('button', { name: 'See all' }))
      const dialog = panel()
      const backdrop = dialog.parentElement as HTMLElement
      fireEvent.mouseDown(dialog)
      fireEvent.mouseUp(backdrop)
      fireEvent.click(backdrop)
      expect(panel()).toBeInTheDocument()
    })

    it('labels UNETHICAL as player-weeks and JOEL_EMBIID as estimated (B1, B4)', () => {
      expect(standingFigure('UNETHICAL', 'GAMES', 1)).toBe('1 player-week')
      expect(standingFigure('UNETHICAL', 'GAMES', 3)).toBe('3 player-weeks')
      expect(standingFigure('JOEL_EMBIID', 'POINTS', 12.4)).toBe('12.40 estimated points lost')
    })

    it('has no See all on unavailable or empty cards', async () => {
      const empty = highestWeek({ holders: [], value: null, emptyReason: 'nothing yet', detail: [], standings: [] })
      fetchSuperlatives.mockResolvedValue(withKind(baseline(), empty))
      render(<Superlatives />)

      await screen.findByText('nothing yet')
      // Every other kind is "not built yet" (unavailable), the one above is empty.
      expect(screen.queryByRole('button', { name: 'See all' })).not.toBeInTheDocument()
    })

    it('shows a dash and the reason for a row with no value', async () => {
      const s = highestWeek({
        standings: [
          row(1, 1, 'Team A', 180.5),
          row(null, 4, 'Roster 4', null, null, 'no scored weeks'),
        ],
      })
      fetchSuperlatives.mockResolvedValue(withKind(baseline(), s))
      render(<Superlatives />)

      await userEvent.click(await screen.findByRole('button', { name: 'See all' }))
      const items = within(panel()).getAllByRole('listitem')
      expect(items[1]).toHaveTextContent('—')
      expect(items[1]).toHaveTextContent('Roster 4')
      expect(items[1]).toHaveTextContent('no scored weeks')
    })

    it('renders a low-to-high kind in the order given, never re-sorted', async () => {
      const lowest = highestWeek({
        kind: 'LOWEST_WEEK',
        standings: [row(1, 3, 'Team C', 60), row(2, 2, 'Team B', 90), row(3, 1, 'Team A', 120)],
      })
      fetchSuperlatives.mockResolvedValue(withKind(baseline(), lowest))
      render(<Superlatives />)

      await userEvent.click(await screen.findByRole('button', { name: 'See all' }))
      const items = within(panel()).getAllByRole('listitem')
      expect(items.map((li) => li.textContent)).toEqual([
        expect.stringContaining('Team C'),
        expect.stringContaining('Team B'),
        expect.stringContaining('Team A'),
      ])
    })

    it('signs luck figures and formats close-game counts like the card', async () => {
      const unluckiest = highestWeek({
        kind: 'UNLUCKIEST',
        unit: 'WINS',
        standings: [row(1, 1, 'Team A', -1.3, '3 actual vs 4.30 expected'), row(2, 2, 'Team B', 0.5)],
      })
      fetchSuperlatives.mockResolvedValue(withKind(baseline(), unluckiest))
      render(<Superlatives />)

      await userEvent.click(await screen.findByRole('button', { name: 'See all' }))
      const items = within(panel()).getAllByRole('listitem')
      expect(items[0]).toHaveTextContent('−1.30 wins vs expected')
      expect(items[1]).toHaveTextContent('+0.50 wins vs expected')
    })

    it('formats CLOSE_WINS figures with formatCloseGameCount', async () => {
      const closeWins = highestWeek({
        kind: 'CLOSE_WINS',
        unit: 'WINS',
        standings: [row(1, 1, 'Team A', 2), row(2, 2, 'Team B', 1)],
      })
      fetchSuperlatives.mockResolvedValue(withKind(baseline(), closeWins))
      render(<Superlatives />)

      await userEvent.click(await screen.findByRole('button', { name: 'See all' }))
      const items = within(panel()).getAllByRole('listitem')
      expect(items[0]).toHaveTextContent('2 wins')
      expect(items[1]).toHaveTextContent('1 win')
      expect(standingFigure('CLOSE_LOSSES', 'GAMES', 1)).toBe('1 loss')
    })

    it('opens the Jabari card on its player standings, in order, with the players subtitle', async () => {
      const jabari: Superlative = {
        kind: 'JABARI_SMITH_JR',
        available: true,
        reason: null,
        early: false,
        value: 14,
        unit: 'ADDS',
        holders: [],
        emptyReason: null,
        detail: [],
        coverage: null,
        playerHolders: [
          { playerId: 'p1', playerName: 'Jake LaRavia', position: 'PF', team: 'MEM', adds: 14, distinctTeams: 8 },
        ],
        standings: [],
        playerStandings: [
          { rank: 1, playerId: 'p1', playerName: 'Jake LaRavia', position: 'PF', team: 'MEM', adds: 14, distinctTeams: 8 },
          { rank: 2, playerId: 'p2', playerName: 'Some Guy', position: null, team: null, adds: 1, distinctTeams: 1 },
        ],
        playerContributions: [], trendingCoverage: null,
      }
      fetchSuperlatives.mockResolvedValue(withKind(baseline(), jabari))
      render(<Superlatives />)

      await userEvent.click(await screen.findByRole('button', { name: 'See all' }))
      const dialog = panel()
      expect(within(dialog).getByText('This award ranks players, not teams.')).toBeInTheDocument()
      const items = within(dialog).getAllByRole('listitem')
      expect(items).toHaveLength(2)
      expect(items[0]).toHaveTextContent('Jake LaRavia (PF)')
      expect(items[0]).toHaveTextContent('14 adds by 8 teams')
      expect(items[1]).toHaveTextContent('Some Guy')
      expect(items[1]).toHaveTextContent('1 add by 1 team')
    })

    // T031 live finding: 41-way tie on NFL 2025.
    function jabariWith(playerStandings: Superlative['playerStandings']): Superlative {
      return {
        kind: 'JABARI_SMITH_JR', available: true, reason: null, early: false, value: 3, unit: 'ADDS',
        holders: [], emptyReason: null, detail: [], coverage: null, playerHolders: playerStandings.filter((p) => p.rank === 1).slice(0, 1), standings: [],
        playerStandings,
        playerContributions: [], trendingCoverage: null,
      }
    }
    function players(n: number, rank: number, adds: number, prefix: string) {
      return Array.from({ length: n }, (_, i) => ({
        rank, playerId: `${prefix}${i}`, playerName: `${prefix} ${i}`, position: 'WR', team: 'KC', adds, distinctTeams: adds,
      }))
    }

    it('collapses a large tied tail behind a summary and expands to all rows', async () => {
      fetchSuperlatives.mockResolvedValue(
        withKind(baseline(), jabariWith([...players(6, 1, 3, 'Top'), ...players(41, 7, 2, 'Tail')])),
      )
      render(<Superlatives />)
      await userEvent.click(await screen.findByRole('button', { name: 'See all' }))
      const dialog = panel()
      const lists = within(dialog).getAllByRole('list')
      expect(within(lists[0]).getAllByRole('listitem')).toHaveLength(6)
      // Spec 040 F6: the backend no longer caps the list, so a folded group no longer claims one add count.
      const summary = within(dialog).getByText(/41 more players/)
      expect(summary).toBeInTheDocument()
      const details = summary.closest('details') as HTMLDetailsElement
      expect(details.open).toBe(false)
      await userEvent.click(summary)
      expect(details.open).toBe(true)
      expect(panel()).toBeInTheDocument() // did not collapse the row
      expect(within(dialog).getAllByRole('listitem')).toHaveLength(47)
    })

    it('collapses a first group over 10 as tied for the lead, with one click to see them', async () => {
      fetchSuperlatives.mockResolvedValue(withKind(baseline(), jabariWith(players(12, 1, 3, 'Tie'))))
      render(<Superlatives />)
      await userEvent.click(await screen.findByRole('button', { name: 'See all' }))
      const dialog = panel()
      const summary = within(dialog).getByText(/12 players tied with 3 adds each/)
      await userEvent.click(summary)
      expect(within(dialog).getAllByRole('listitem')).toHaveLength(12)
    })
  })
})

describe('Superlatives eyebrow names the season shown', () => {
  it('reads League · <season> from the payload', async () => {
    fetchSuperlatives.mockResolvedValue({ ...baseline(), season: 2025 })
    render(<Superlatives />)
    expect(await screen.findByText('League · 2025')).toBeInTheDocument()
  })

  it('uses the resolved season, not the requested one, when the server fell back', async () => {
    fetchSuperlatives.mockResolvedValue({ ...baseline(), season: 2025, requestedSeason: 2026 })
    render(<Superlatives />)
    expect(await screen.findByText('League · 2025')).toBeInTheDocument()
    expect(screen.queryByText('League · 2026')).not.toBeInTheDocument()
  })

  it('is plain League while there is no payload yet', () => {
    fetchSuperlatives.mockReturnValue(new Promise(() => {}))
    render(<Superlatives />)
    expect(screen.getByText('League')).toBeInTheDocument()
  })
})

// spec 013 US9 (T086/T087): the trophy list. One row per award, in payload order,
// each with a trophy mark; the headline figure sits in its own column in tabular numbers.
describe('Superlatives trophy list', () => {
  it('renders one row per award, each with a trophy, and keeps the early badge and empty-award message', async () => {
    const early: Superlative = {
      kind: 'HIGHEST_WEEK', available: true, reason: null, early: true, value: 180.5, unit: 'POINTS',
      holders: [{ rosterId: 1, managerId: 10, teamName: 'Team A', username: null, avatarId: null }],
      emptyReason: null, detail: [{ type: 'WEEK_SCORE', week: 3, rosterId: 1, points: 180.5 }],
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
    const empty: Superlative = { ...notBuiltYet('LOWEST_WEEK'), available: true, reason: null, emptyReason: 'nobody yet' }
    fetchSuperlatives.mockResolvedValue(withKind(withKind(baseline(), early), empty))
    const { container } = render(<Superlatives />)

    await screen.findByText('Team A')
    expect(container.querySelectorAll('article.sl-row')).toHaveLength(KINDS.length)
    expect(container.querySelectorAll('article.sl-row .sl-trophy')).toHaveLength(KINDS.length)
    expect(screen.getByText('early — this is mostly noise')).toBeInTheDocument()
    expect(screen.getByText('nobody yet')).toBeInTheDocument()
    // The headline figure is its own element.
    expect(container.querySelector('.sl-row-stat .sl-stat')?.textContent).toBe('180.50 points')
  })
})

// specs/022 T033: every place this page names a player opens his page on basketball, and none does on football.
describe('Superlatives player links', () => {
  beforeEach(() => {
    fetchSuperlatives.mockReset()
    fetchConductList.mockReset().mockResolvedValue(conductList())
  })

  const waiver: Superlative = {
    kind: 'WAIVER_WIRE_WARRIOR', available: true, reason: null, early: false, value: 88.4, unit: 'POINTS',
    holders: [{ rosterId: 3, managerId: 30, teamName: 'Waiver Wire Warriors', username: null, avatarId: null }],
    emptyReason: null,
    detail: [
      { type: 'PICKUP', rosterId: 3, playerId: 'p1', playerName: 'Some Guy', position: 'RB', addedWeek: 4, addType: 'WAIVER', startedWeeks: [5, 6], points: 52.1 },
    ],
    coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
  }
  const jabari: Superlative = {
    kind: 'JABARI_SMITH_JR', available: true, reason: null, early: false, value: 14, unit: 'ADDS',
    holders: [], emptyReason: null, detail: [], coverage: null,
    playerHolders: [{ playerId: 'p9', playerName: 'Jake LaRavia', position: 'PF', team: 'MEM', adds: 14, distinctTeams: 8 }],
    standings: [],
    playerStandings: [{ rank: 1, playerId: 'p9', playerName: 'Jake LaRavia', position: 'PF', team: 'MEM', adds: 14, distinctTeams: 8 }],
    playerContributions: [], trendingCoverage: null,
  }
  const embiid: Superlative = {
    kind: 'JOEL_EMBIID', available: true, reason: null, early: false, value: 10, unit: 'POINTS',
    holders: [{ rosterId: 3, managerId: 30, teamName: 'Waiver Wire Warriors', username: null, avatarId: null }],
    emptyReason: null,
    detail: [
      { type: 'ABSENCE', rosterId: 3, playerId: 'p5', playerName: 'Big Man', position: 'C', weeksMissed: 3, gamesMissed: 7, pointsPerGame: 1.5, estimatedPointsLost: 10, estimated: true },
    ],
    coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
  }

  function payload(sport: 'nba' | 'nfl'): SuperlativesResponse {
    let d = withKind(baseline(), waiver)
    d = withKind(d, jabari)
    d = withKind(d, embiid)
    return { ...d, sport }
  }

  it('links pickups, absences and the Jabari holder and standings on basketball', async () => {
    fetchSuperlatives.mockResolvedValue(payload('nba'))
    render(<Superlatives />)

    expect(await screen.findByRole('link', { name: 'Some Guy' })).toHaveAttribute('href', '/leagues/L1/players/p1')
    expect(screen.getByRole('link', { name: 'Big Man' })).toHaveAttribute('href', '/leagues/L1/players/p5')
    expect(screen.getByRole('link', { name: 'Jake LaRavia' })).toHaveAttribute('href', '/leagues/L1/players/p9')

    // the standings row inside the opened Jabari card
    const jabariCard = screen.getByText('The Jabari Smith Jr. Award').closest('article') as HTMLElement
    await userEvent.click(within(jabariCard).getByRole('button', { name: 'See all' }))
    const panel = within(jabariCard).getByRole('region')
    expect(within(panel).getByRole('link', { name: 'Jake LaRavia' })).toHaveAttribute('href', '/leagues/L1/players/p9')
  })

  it('links the conduct list entries on basketball', async () => {
    fetchSuperlatives.mockResolvedValue({ ...payload('nba'), commissionerListAvailable: true })
    fetchConductList.mockResolvedValue(
      conductList({
        entries: [{ id: 1, playerId: 'p7', playerName: 'Flagged Guy', reason: 'r', appliesFromWeek: 2, appliesThroughWeek: null, position: null, proTeam: null, addedBy: null, createdAt: '2026-01-01T00:00:00Z' }],
      }),
    )
    const user = userEvent.setup()
    render(<Superlatives />)

    await user.click(await screen.findByRole('button', { name: /^Commissioner's list/ }))
    expect(await screen.findByRole('link', { name: 'Flagged Guy' })).toHaveAttribute('href', '/leagues/L1/players/p7')
  })

  it('links nothing on football', async () => {
    fetchSuperlatives.mockResolvedValue({ ...payload('nfl'), commissionerListAvailable: true })
    fetchConductList.mockResolvedValue(
      conductList({
        entries: [{ id: 1, playerId: 'p7', playerName: 'Flagged Guy', reason: 'r', appliesFromWeek: 2, appliesThroughWeek: null, position: null, proTeam: null, addedBy: null, createdAt: '2026-01-01T00:00:00Z' }],
      }),
    )
    const user = userEvent.setup()
    render(<Superlatives />)

    await user.click(await screen.findByRole('button', { name: /^Commissioner's list/ }))
    expect(await screen.findByText('Flagged Guy')).toBeInTheDocument()
    expect(screen.getByText(/Some Guy/)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  // ---- spec 051: The Trending Tony ----------------------------------------------------------------

  it('The Trending Tony renders last, titled, with its share worded "60% of pickups trending" (spec 058)', async () => {
    const tony: Superlative = {
      kind: 'TRENDING_TONY', available: true, reason: null, early: false, value: 60, unit: 'PERCENT',
      holders: [{ rosterId: 3, managerId: 30, teamName: 'Chasers', username: null, avatarId: null }],
      emptyReason: null, detail: [], coverage: null, playerHolders: [], standings: [], playerStandings: [],
      playerContributions: [],
      trendingCoverage: { judgingSinceAt: '2026-10-14T09:00:00Z', judged: 6, notJudged: 1, totalPickups: 7 },
    }
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), tony))
    render(<Superlatives />)
    expect(await screen.findByText('The Trending Tony')).toBeInTheDocument()
    expect(screen.getByText('60% of pickups trending')).toBeInTheDocument()
    const titles = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)
    // Spec 080: the six new kinds follow The Trending Tony, in contract order.
    const tonyAt = titles.indexOf('The Trending Tony')
    expect(titles.slice(tonyAt)).toEqual([
      'The Trending Tony', 'Heater', 'Ice Cold', 'Mr. Consistent', 'Boom or Bust', 'Empty Seat', 'Fleeced',
    ])
  })

  // ---- spec 080: six more awards -----------------------------------------------------------------

  const t3 = { rosterId: 3, managerId: 30, teamName: 'Gamma', username: null, avatarId: null }
  function newKind(kind: Superlative['kind'], unit: Superlative['unit'], value: number, detail: Superlative['detail']): Superlative {
    return {
      kind, available: true, reason: null, early: false, value, unit, holders: [t3], emptyReason: null, detail,
      coverage: null, playerHolders: [], standings: [], playerStandings: [], playerContributions: [], trendingCoverage: null,
    }
  }
  const streak = (over: Record<string, unknown>) => newKind('HEATER', 'STREAK', 6, [
    { type: 'STREAK', rosterId: 3, runType: 'WIN', length: 6, fromWeek: 3, throughWeek: 8, active: false, throughWeekFinal: true, ...over } as never,
  ])

  it('Heater: "6 games straight" once, the weeks on the holder line', async () => {
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), streak({})))
    render(<Superlatives />)
    expect(await screen.findByText('6 games straight')).toBeInTheDocument()
    expect(screen.getByText('weeks 3–8')).toBeInTheDocument()
  })

  it('Heater: "still going" only when active and final; "in progress" when the week is not final', async () => {
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), streak({ active: true })))
    const { unmount } = render(<Superlatives />)
    expect(await screen.findByText('weeks 3–8 · still going')).toBeInTheDocument()
    unmount()
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), streak({ active: true, throughWeekFinal: false })))
    render(<Superlatives />)
    expect(await screen.findByText('weeks 3–8 · through week 8, in progress')).toBeInTheDocument()
    expect(screen.queryByText(/still going/)).not.toBeInTheDocument()
  })

  it('Mr. Consistent: the figure says what it is compared with and the holder line labels each number', async () => {
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), newKind('MR_CONSISTENT', 'SPREAD_PCT', 12.1, [
      { type: 'SPREAD', rosterId: 3, weeks: 13, mean: 118.42, sd: 21.6, cvPct: 12.1, rawCvPct: 18.2 } as never,
    ])))
    render(<Superlatives />)
    expect(await screen.findByText('±12.1% week to week, vs. the league average')).toBeInTheDocument()
    expect(screen.getByText('average 118.4 pts a week over 13 weeks · own week-to-week spread ±21.6 pts (±18.2% of own average)')).toBeInTheDocument()
  })

  it('Empty Seat: singular and plural figure, weeks, and a reason breakdown that skips zeros', async () => {
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), newKind('EMPTY_SEAT', 'SLOTS', 7, [
      { type: 'DEAD_SLOTS', rosterId: 3, slots: 7, weeksWithDeadSlot: 4, byReason: { EMPTY: 0, DID_NOT_PLAY: 5, NO_GAME: 2 }, unjudged: 1 } as never,
    ])))
    const { unmount } = render(<Superlatives />)
    expect(await screen.findByText('7 dead slots')).toBeInTheDocument()
    expect(screen.getByText("in 4 weeks · 5 didn't play, 2 had no game · 1 slot couldn't be checked")).toBeInTheDocument()
    unmount()
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), newKind('EMPTY_SEAT', 'SLOTS', 1, [
      { type: 'DEAD_SLOTS', rosterId: 3, slots: 1, weeksWithDeadSlot: 1, byReason: { EMPTY: 1 }, unjudged: 0 } as never,
    ])))
    render(<Superlatives />)
    expect(await screen.findByText('1 dead slot')).toBeInTheDocument()
    expect(screen.getByText('in 1 week · 1 left empty')).toBeInTheDocument()
  })

  it('Fleeced: a real minus sign, never a hyphen', async () => {
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), newKind('FLEECED', 'POINTS', -84.2, [
      { type: 'TRADE_BALANCE', rosterId: 3, balance: -84.2, tradesCounted: 3, notCounted: [{ txId: 'x', week: 14, why: 'after the regular season' }] } as never,
    ])))
    render(<Superlatives />)
    expect(await screen.findByText('−84.20 net points on trades')).toBeInTheDocument()
    expect(screen.getByText('3 trades counted · 1 not counted')).toBeInTheDocument()
  })

  const stRow = (rank: number, id: number, name: string, value: number, note: string | null) => ({
    rank, team: { rosterId: id, managerId: id * 10, teamName: name, username: null, avatarId: null },
    value, note, hasValue: true, missingReason: null,
  })

  it('V-03: a new kind with no holders but standings still shows See all; an older kind keeps spec 010 rule', async () => {
    const empty = (kind: Superlative['kind'], unit: Superlative['unit']): Superlative => ({
      ...newKind(kind, unit, 0, []), holders: [], emptyReason: 'no team has 2 dead slots yet (a hand-set floor)',
      standings: [stRow(1, 3, 'Team C', 1, 'wk 4')],
    })
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), empty('EMPTY_SEAT', 'SLOTS')))
    const { unmount } = render(<Superlatives />)
    expect(await screen.findByText('no team has 2 dead slots yet (a hand-set floor)')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'See all' }).length).toBeGreaterThan(0)
    unmount()
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), empty('HIGHEST_WEEK', 'POINTS')))
    render(<Superlatives />)
    expect(await screen.findByText('no team has 2 dead slots yet (a hand-set floor)')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'See all' })).not.toBeInTheDocument()
  })

  it('V-02: a spread standings row prints the sentence once as the note and only the percent as the figure', async () => {
    const sentence = '±4.4% week to week, vs. the league average'
    fetchSuperlatives.mockResolvedValue(withKind(baseline(), {
      ...newKind('MR_CONSISTENT', 'SPREAD_PCT', 4.4, [
        { type: 'SPREAD', rosterId: 3, weeks: 8, mean: 205.5, sd: 9, cvPct: 4.4, rawCvPct: 4.4 } as never,
      ]),
      standings: [stRow(1, 3, 'Team C', 4.4, sentence)],
    }))
    render(<Superlatives />)
    await userEvent.click(await screen.findByRole('button', { name: 'See all' }))
    const dialog = screen.getByRole('region', { name: /full standings/ })
    expect(within(dialog).getAllByText(sentence)).toHaveLength(1)
    expect(within(dialog).getByText('±4.4%')).toBeInTheDocument()
  })

  it('standingFigure signs FLEECED both ways and leaves zero unsigned', () => {
    expect(standingFigure('FLEECED', 'POINTS', -84.2)).toBe('−84.20 net points on trades')
    expect(standingFigure('FLEECED', 'POINTS', 12.3)).toBe('+12.30 net points on trades')
    expect(standingFigure('FLEECED', 'POINTS', 0)).toBe('0.00 net points on trades')
  })

  it('How this works explains the platform-wide list, the top-15 rule, the judging window and the credit', async () => {
    fetchSuperlatives.mockResolvedValue(baseline())
    render(<Superlatives />)
    await screen.findByText('The Trending Tony')
    expect(screen.getByText(/platform-wide/)).toBeInTheDocument()
    expect(screen.getByText(/top 15/)).toBeInTheDocument()
    expect(screen.getByText(/within a day/)).toBeInTheDocument()
    expect(screen.getByText(/not the same as "not trending"/)).toBeInTheDocument()
    expect(screen.getByText(/can never be judged/)).toBeInTheDocument()
    expect(screen.getByText(/Waiver claims are timed when they process/)).toBeInTheDocument()
    expect(screen.getByText(/Trending data from Sleeper\./)).toBeInTheDocument()
  })
})
