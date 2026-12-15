import { describe, expect, it } from 'vitest'
// The route table as source text. Vite's `?raw` rather than node:fs so this
// suite needs no @types/node and stays in the same module world as the app.
import appSource from './App.tsx?raw'
import {
  DESTINATION_GROUPS,
  LEAGUE_DESTINATIONS,
  auctionAdpRoute,
  railKeyFor,
  destinationFromPath,
  destinationsFor,
  labelOf,
  leagueIdFromPath,
  playerIdFromPath,
  comparePagesFor,
  playerPagesFor,
  LEAGUE_TABS,
  subTabsFor,
  tabFromPath,
  tabsFor,
  type LeagueContext,
  type LeagueTab,
} from './destinations'
import type { DraftSummary, Sport } from './api'

/*
 * The invariants in specs/003-easier-navigation/contracts/destinations.md.
 *
 * The one that earns its keep is "every league-scoped route in App.tsx has a
 * row here" -- it reads App.tsx rather than a list copied into this file,
 * because a copied list is the third source of truth this whole module exists
 * to delete. Adding a league route without a destination row fails here.
 */

function draft(over: Partial<DraftSummary> = {}): DraftSummary {
  return {
    platform: 'SLEEPER', draftType: 'snake',
    id: 1,
    sleeperDraftId: 'd100',
    leagueId: 1,
    leagueName: 'Test League',
    season: 2026,
    teams: 12,
    rounds: 15,
    status: 'complete',
    startTime: null,
    sleeperLeagueId: 'L100',
    previousLeagueId: null,
    sport: 'nfl',
    ...over,
  }
}

function ctx(over: Partial<DraftSummary> = {}): LeagueContext {
  const d = draft(over)
  return { lineage: { current: d, seasons: [d] }, season: d }
}

describe('the destination table', () => {
  it('has unique keys', () => {
    const keys = LEAGUE_DESTINATIONS.map((d) => d.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  // Invariant 3. Typed as required, so this guards the other half: a row that
  // is present but empty offers the page to nobody, which fails silently.
  it('gives every destination a non-empty sports list', () => {
    for (const d of LEAGUE_DESTINATIONS) {
      expect(d.sports.length, `${d.key} has no sports`).toBeGreaterThan(0)
    }
  })

  // Invariant 1. This is the test that would have caught the Analysis bug on
  // the day it shipped: Analysis had an href and no matcher, so a URL the rail
  // itself produced was unrecognisable to the rail.
  it('recognises every URL it can build', () => {
    for (const d of LEAGUE_DESTINATIONS) {
      if (d.isAction) continue
      expect(d.match, `${d.key} has no match`).not.toBeNull()
      // playerId: only the player page reads it, and it has no URL without one.
      const href = d.href({ ...ctx({ status: d.key === 'live' ? 'drafting' : 'complete' }), playerId: 'P1' })
      expect(destinationFromPath(href), `${d.key} built ${href}, which no row matches`).toBe(d.key)
    }
  })

  it('pairs match with idKind and href in both directions', () => {
    for (const d of LEAGUE_DESTINATIONS) {
      if (d.isAction) {
        expect(d.match).toBeNull()
        expect(d.idKind).toBeNull()
      } else {
        expect(d.match).not.toBeNull()
        expect(d.idKind).not.toBeNull()
      }
    }
  })

  it('captures the right id kind from a built URL', () => {
    const c = ctx({ sleeperDraftId: 'D7', sleeperLeagueId: 'L7', status: 'complete' })
    expect(leagueIdFromPath('/drafts/D7/board')).toEqual({ idKind: 'draft', id: 'D7' })
    expect(leagueIdFromPath('/leagues/L7/history')).toEqual({ idKind: 'league', id: 'L7' })
    expect(leagueIdFromPath('/leagues/L7/analysis')).toEqual({ idKind: 'league', id: 'L7' })
    expect(leagueIdFromPath(c.lineage.current.sleeperLeagueId)).toBeNull()
  })

  it('matches no id outside a league', () => {
    for (const p of ['/', '/managers', '/managers/12/history', '/mock/4', '/mock/new', '/nope']) {
      expect(destinationFromPath(p), p).toBeNull()
      expect(leagueIdFromPath(p), p).toBeNull()
    }
  })

  it('keeps the bare draft route and its /board form the same destination', () => {
    expect(destinationFromPath('/drafts/D7')).toBe('board')
    expect(destinationFromPath('/drafts/D7/board')).toBe('board')
    expect(destinationFromPath('/drafts/D7/live')).toBe('live')
  })

  // The path is the old dev-only verify harness's (removed in spec 021). It still
  // stands in for any deeper path under a league page, so the case stays.
  it('treats a deeper path under a league page as inside the league', () => {
    expect(destinationFromPath('/leagues/L7/power/verify')).toBe('power')
    expect(leagueIdFromPath('/leagues/L7/power/verify')).toEqual({ idKind: 'league', id: 'L7' })
  })
})

describe('destinationsFor', () => {
  // Spec 030 reversed the earlier football-only gate: basketball projections exist now.
  it('offers Analysis to both sports', () => {
    expect(destinationsFor(ctx({ sport: 'nba' })).map((d) => d.key)).toContain('analysis')
    expect(destinationsFor(ctx({ sport: 'nfl' })).map((d) => d.key)).toContain('analysis')
  })

  // Invariant 5.
  it('offers Follow live only while a draft is pre_draft or drafting', () => {
    for (const status of ['pre_draft', 'drafting']) {
      expect(destinationsFor(ctx({ status })).map((d) => d.key), status).toContain('live')
    }
    for (const status of ['complete', 'unknown', null]) {
      expect(destinationsFor(ctx({ status })).map((d) => d.key), String(status)).not.toContain('live')
    }
  })

  it('labels the board by what the season is doing', () => {
    const board = LEAGUE_DESTINATIONS.find((d) => d.key === 'board')!
    expect(labelOf(board, draft({ status: 'pre_draft' }))).toBe('Draft room')
    expect(labelOf(board, draft({ status: 'drafting' }))).toBe('Draft room')
    expect(labelOf(board, draft({ status: 'complete' }))).toBe('Draft board')
    expect(labelOf(board, draft({ status: null }))).toBe('Mock draft')
  })

  // specs/011: History is chain-wide and lives on the newest season; the board
  // and every one-season page follow the season being viewed.
  it('points History at the chain and season-scoped rows at the viewed season', () => {
    const older = draft({ sleeperDraftId: 'D_OLD', sleeperLeagueId: 'L_OLD', season: 2025 })
    const current = draft({ sleeperDraftId: 'D_NEW', sleeperLeagueId: 'L_NEW', season: 2026 })
    const viewingOlder: LeagueContext = {
      lineage: { current, seasons: [current, older] },
      season: older,
    }
    const hrefOf = (key: string) => LEAGUE_DESTINATIONS.find((d) => d.key === key)!.href(viewingOlder)
    // History walks the whole chain itself, so it lives on the league.
    expect(hrefOf('history')).toBe('/leagues/L_NEW/history')
    // The board is the one thing each season genuinely has its own of.
    expect(hrefOf('board')).toBe('/drafts/D_OLD/board')
    const oneSeason: Array<[string, string]> = [
      ['analysis', 'analysis'],
      ['rosterManagement', 'roster-management'],
      ['expectedWins', 'expected-wins'],
      ['forecast', 'forecast'],
      ['weeklyReport', 'weekly-report'],
      ['superlatives', 'superlatives'],
      ['weeklyPot', 'weekly-pot'],
    ]
    for (const [key, path] of oneSeason) {
      expect(hrefOf(key), key).toBe(`/leagues/L_OLD/${path}`)
    }
  })

  // Spec 081: the trade lab checks a trade you could still make, so it lives on the newest season even when
  // an older one is being viewed, and sits right after Bench points in the Season tab.
  it('points the trade lab at the chain head, not the viewed season', () => {
    const older = draft({ sleeperDraftId: 'D_OLD', sleeperLeagueId: 'L_OLD', season: 2025 })
    const current = draft({ sleeperDraftId: 'D_NEW', sleeperLeagueId: 'L_NEW', season: 2026 })
    const row = LEAGUE_DESTINATIONS.find((d) => d.key === 'tradeLab')!
    expect(row.href({ lineage: { current, seasons: [current, older] }, season: older })).toBe('/leagues/L_NEW/trade-lab')
    const keys = LEAGUE_DESTINATIONS.filter((d) => d.tab === 'season').map((d) => d.key)
    expect(keys.indexOf('tradeLab')).toBe(keys.indexOf('rosterManagement') + 1)
    expect(destinationFromPath('/leagues/L1/trade-lab')).toBe('tradeLab')
  })

  // The rule as an iteration rather than a list, so a new league page added to
  // the table defaults to "one season" and has to opt out by name.
  it('every /leagues/ row except the chain-wide ones uses the viewed season', () => {
    const older = draft({ sleeperDraftId: 'D_OLD', sleeperLeagueId: 'L_OLD', season: 2025 })
    const current = draft({ sleeperDraftId: 'D_NEW', sleeperLeagueId: 'L_NEW', season: 2026 })
    const ctxOlder: LeagueContext = { lineage: { current, seasons: [current, older] }, season: older }
    // `tradeLab` is the chain head by design (spec 081): you can only still make a trade this season.
    // `power` is chain-wide for now; whether it should follow the season is
    // pending decision T019 (specs/011). Remove it from this set if that lands.
    const chainWide = new Set(['home', 'history', 'power', 'tradeLab'])
    let checked = 0
    for (const d of LEAGUE_DESTINATIONS) {
      if (d.isAction) continue
      const href = d.href(ctxOlder)
      if (!href.startsWith('/leagues/')) continue
      checked++
      const expected = chainWide.has(d.key) ? 'L_NEW' : ctxOlder.season.sleeperLeagueId
      expect(href.split('/')[2], d.key).toBe(expected)
    }
    expect(checked).toBeGreaterThan(6)
  })
})

describe('coverage of App.tsx', () => {
  /** Every `path="..."` React Router is given, read from the source so a new
   *  route cannot pass this suite by being absent from a copied list. */
  function routePathsInApp(): string[] {
    return [...appSource.matchAll(/path="([^"]+)"/g)].map((m) => m[1])
  }

  /** Substitutes a sample value for every `:param` segment. */
  function concrete(path: string): string {
    return path.replace(/:[A-Za-z]+/g, 'X1')
  }

  it('finds the route table', () => {
    expect(routePathsInApp().length).toBeGreaterThan(5)
  })

  // Invariant 2. A league-scoped route is one under /leagues or /drafts; those
  // are the two URL shapes that carry a league. If App.tsx grows another one
  // and destinations.ts does not, this fails.
  it('has a destination row for every league-scoped route', () => {
    const leagueScoped = routePathsInApp().filter(
      (p) => p.startsWith('/leagues/') || p.startsWith('/drafts/'),
    )
    expect(leagueScoped.length).toBeGreaterThan(0)
    for (const p of leagueScoped) {
      const path = concrete(p)
      expect(
        destinationFromPath(path),
        `${p} is league-scoped in App.tsx but no row in destinations.ts matches it`,
      ).not.toBeNull()
    }
  })

  it('does not claim routes that belong to no league', () => {
    const globalRoutes = routePathsInApp().filter(
      (p) => !p.startsWith('/leagues/') && !p.startsWith('/drafts/') && p !== '*',
    )
    for (const p of globalRoutes) {
      expect(destinationFromPath(concrete(p)), p).toBeNull()
    }
  })
})

describe('sports', () => {
  it('covers every sport the app knows', () => {
    const sports: Sport[] = ['nfl', 'nba']
    for (const s of sports) {
      expect(destinationsFor(ctx({ sport: s })).length, s).toBeGreaterThan(0)
    }
  })

  // specs/008-season-superlatives T016: both sports, same reasoning as
  // Expected wins and Weekly report -- nothing about superlatives is a
  // projection.
  it('offers Superlatives to both sports', () => {
    expect(destinationsFor(ctx({ sport: 'nfl' })).map((d) => d.key)).toContain('superlatives')
    expect(destinationsFor(ctx({ sport: 'nba' })).map((d) => d.key)).toContain('superlatives')
  })
})

describe('groups (specs/013 US3)', () => {
  it('puts every row in a known group', () => {
    const known = new Set(DESTINATION_GROUPS.map((g) => g.key))
    for (const d of LEAGUE_DESTINATIONS) expect(known.has(d.group), d.key).toBe(true)
  })

  it('keeps every group non-empty for a football league', () => {
    const rows = destinationsFor(ctx({ sport: 'nfl' }))
    for (const g of DESTINATION_GROUPS) {
      expect(rows.filter((d) => d.group === g.key).length, g.key).toBeGreaterThan(0)
    }
  })

  it('keeps every group non-empty for a basketball league', () => {
    const rows = destinationsFor(ctx({ sport: 'nba' }))
    for (const g of DESTINATION_GROUPS) {
      expect(rows.filter((d) => d.group === g.key).length, g.key).toBeGreaterThan(0)
    }
  })

  it('only gives a heading to groups with more than the home row', () => {
    expect(DESTINATION_GROUPS.filter((g) => g.heading === null).map((g) => g.key)).toEqual(['home'])
  })

  it('never lets a former label equal the label', () => {
    for (const d of LEAGUE_DESTINATIONS) {
      if (d.formerLabel === undefined) continue
      expect(d.formerLabel, d.key).not.toBe(labelOf(d, draft()))
    }
  })

  it('offers League home to both sports', () => {
    for (const sport of ['nfl', 'nba'] as Sport[]) {
      expect(destinationsFor(ctx({ sport })).map((d) => d.key)).toContain('home')
    }
    expect(destinationFromPath('/leagues/L7')).toBe('home')
    expect(leagueIdFromPath('/leagues/L7')).toEqual({ idKind: 'league', id: 'L7' })
  })
})

// specs/017-nba-schedule-grid T023: a basketball tool, season-scoped.
describe('schedule grid destination', () => {
  it('is offered to basketball and not football', () => {
    expect(destinationsFor(ctx({ sport: 'nba' })).map((d) => d.key)).toContain('schedule')
    expect(destinationsFor(ctx({ sport: 'nfl' })).map((d) => d.key)).not.toContain('schedule')
  })

  it('is recognised from its own path', () => {
    expect(destinationFromPath('/leagues/x/schedule')).toBe('schedule')
    expect(leagueIdFromPath('/leagues/x/schedule')).toEqual({ idKind: 'league', id: 'x' })
  })
})

// specs/046-adp-compare-auction-board T027: a basketball page, season-scoped, in the Draft group.
describe('adp destination', () => {
  const row = () => LEAGUE_DESTINATIONS.find((d) => d.key === 'adp')!

  it('is offered to basketball and not football, and sits in the rail under Draft', () => {
    expect(destinationsFor(ctx({ sport: 'nba' })).map((d) => d.key)).toContain('adp')
    expect(destinationsFor(ctx({ sport: 'nfl' })).map((d) => d.key)).not.toContain('adp')
    expect(row().inNav).toBe(true)
    expect(row().group).toBe('draft')
    expect(labelOf(row(), draft())).toBe('ADP & prices')
  })

  it('is offered whatever the draft is doing: it is not a draft-status page', () => {
    for (const status of ['pre_draft', 'drafting', 'complete', null]) {
      expect(destinationsFor(ctx({ sport: 'nba', status })).map((d) => d.key), String(status)).toContain('adp')
    }
  })

  it('is recognised from its own path and carries the league id', () => {
    expect(destinationFromPath('/leagues/x/adp')).toBe('adp')
    expect(destinationFromPath('/leagues/x/adp/')).toBe('adp')
    expect(leagueIdFromPath('/leagues/x/adp')).toEqual({ idKind: 'league', id: 'x' })
  })

  it('follows the season being viewed, like every one-season page', () => {
    const older = draft({ sleeperLeagueId: 'L_OLD', season: 2025 })
    const current = draft({ sleeperLeagueId: 'L_NEW', season: 2026 })
    expect(row().href({ lineage: { current, seasons: [current, older] }, season: older })).toBe('/leagues/L_OLD/adp')
  })

  it('has no platform gate in App.tsx: the ADP sources are sport-wide', () => {
    const line = appSource.split(/\r?\n/).find((l) => l.includes('/leagues/:sleeperLeagueId/adp"'))
    expect(line, 'the adp route is missing from App.tsx').toBeDefined()
    expect(line).not.toContain('gate=')
  })
})

// specs/019-minutes-streaming T016: a basketball tool, season-scoped.
describe('trends destination', () => {
  it('is offered to basketball and not football', () => {
    expect(destinationsFor(ctx({ sport: 'nba' })).map((d) => d.key)).toContain('trends')
    expect(destinationsFor(ctx({ sport: 'nfl' })).map((d) => d.key)).not.toContain('trends')
  })

  it('is recognised from its own path', () => {
    expect(destinationFromPath('/leagues/x/trends')).toBe('trends')
  })
})

// specs/022-player-stat-analysis T055: the stats leaderboard, a basketball rail page, season-scoped.
describe('stats destination', () => {
  const row = () => LEAGUE_DESTINATIONS.find((d) => d.key === 'stats')!

  it('is offered to basketball and not football, and sits in the rail', () => {
    expect(destinationsFor(ctx({ sport: 'nba' })).map((d) => d.key)).toContain('stats')
    expect(destinationsFor(ctx({ sport: 'nfl' })).map((d) => d.key)).not.toContain('stats')
    expect(row().inNav).toBe(true)
  })

  it('is recognised from its own path and carries the league id', () => {
    expect(destinationFromPath('/leagues/x/stats')).toBe('stats')
    expect(destinationFromPath('/leagues/x/stats/')).toBe('stats')
    // specs/032 R12: the stat calculator lives under Player stats.
    expect(destinationFromPath('/leagues/X/stats/calculator')).toBe('stats')
    expect(leagueIdFromPath('/leagues/X/stats/calculator')).toEqual({ idKind: 'league', id: 'X' })
    expect(leagueIdFromPath('/leagues/x/stats')).toEqual({ idKind: 'league', id: 'x' })
  })

  it('links the season being viewed, not the newest', () => {
    const older = draft({ sleeperLeagueId: 'L_OLD', season: 2025 })
    const current = draft({ sleeperLeagueId: 'L_NEW', season: 2026 })
    expect(row().href({ lineage: { current, seasons: [current, older] }, season: older })).toBe('/leagues/L_OLD/stats')
  })
})

// specs/022-player-stat-analysis T027: the player page is reached from a name,
// never from the rail, and its sport gate is the only one PlayerLink consults.
describe('players destination', () => {
  const row = () => LEAGUE_DESTINATIONS.find((d) => d.key === 'players')!

  it('is hidden from the rail: one of the two rows with inNav false (the other is compare, spec 049)', () => {
    expect(row().inNav).toBe(false)
    expect(LEAGUE_DESTINATIONS.filter((d) => !d.inNav).map((d) => d.key)).toEqual(['players', 'compare'])
  })

  it('is matched on its route and carries the league id', () => {
    expect(destinationFromPath('/leagues/L7/players/1350')).toBe('players')
    expect(destinationFromPath('/leagues/L7/players/1350/')).toBe('players')
    expect(leagueIdFromPath('/leagues/L7/players/1350')).toEqual({ idKind: 'league', id: 'L7' })
    expect(destinationFromPath('/leagues/L7/players')).toBeNull()
  })

  it('builds a one-season URL from the context player id, and falls back to league home without one', () => {
    const older = draft({ sleeperLeagueId: 'L_OLD', season: 2025 })
    const current = draft({ sleeperLeagueId: 'L_NEW', season: 2026 })
    const c: LeagueContext = { lineage: { current, seasons: [current, older] }, season: older }
    expect(row().href({ ...c, playerId: '1350' })).toBe('/leagues/L_OLD/players/1350')
    expect(row().href(c)).toBe('/leagues/L_OLD')
  })

  it('reads the player id back off a pathname', () => {
    expect(playerIdFromPath('/leagues/L7/players/1350')).toBe('1350')
    expect(playerIdFromPath('/leagues/L7/trends')).toBeNull()
  })

  it('derives playerPagesFor from the row: basketball yes, football no', () => {
    expect(playerPagesFor('nba')).toBe(true)
    expect(playerPagesFor('nfl')).toBe(false)
  })
})

// specs/049-player-compare: reached from a player page's Compare link, basketball only.
describe('compare destination', () => {
  const row = () => LEAGUE_DESTINATIONS.find((d) => d.key === 'compare')!

  it('is hidden from the rail and basketball only', () => {
    expect(row().inNav).toBe(false)
    expect(row().sports).toEqual(['nba'])
  })

  it('is matched on its route and carries the league id', () => {
    expect(destinationFromPath('/leagues/L7/compare')).toBe('compare')
    expect(destinationFromPath('/leagues/L7/compare/')).toBe('compare')
    expect(leagueIdFromPath('/leagues/L7/compare')).toEqual({ idKind: 'league', id: 'L7' })
  })

  it('derives comparePagesFor from the row: basketball yes, football no', () => {
    expect(comparePagesFor('nba')).toBe(true)
    expect(comparePagesFor('nfl')).toBe(false)
  })
})

// specs/034-rivalry-schedule-grid: both sports, season-scoped.
describe('rivalries destination', () => {
  it('is offered to both sports', () => {
    expect(destinationsFor(ctx({ sport: 'nba' })).map((d) => d.key)).toContain('rivalries')
    expect(destinationsFor(ctx({ sport: 'nfl' })).map((d) => d.key)).toContain('rivalries')
  })

  it('maps its path and builds the season being viewed', () => {
    expect(destinationFromPath('/leagues/x/rivalries')).toBe('rivalries')
    expect(leagueIdFromPath('/leagues/x/rivalries')).toEqual({ idKind: 'league', id: 'x' })
    const d = LEAGUE_DESTINATIONS.find((r) => r.key === 'rivalries')!
    expect(d.href(ctx())).toBe('/leagues/L100/rivalries')
  })
})

// specs/046 FR-015: an auction goes to the ADP page; a snake draft is exactly as it was.
describe('auction routing (spec 046 FR-015)', () => {
  const nbaAuction = { sport: 'nba' as Sport, draftType: 'auction', status: 'drafting' }
  const board = () => LEAGUE_DESTINATIONS.find((r) => r.key === 'board')!
  const live = () => LEAGUE_DESTINATIONS.find((r) => r.key === 'live')!

  it('sends an NBA auction\'s Draft room and Follow live to the league ADP page', () => {
    expect(board().href(ctx(nbaAuction))).toBe('/leagues/L100/adp')
    expect(live().href(ctx(nbaAuction))).toBe('/leagues/L100/adp')
    expect(board().href(ctx({ ...nbaAuction, status: 'complete' }))).toBe('/leagues/L100/adp')
  })

  it('names the auction board for what it is', () => {
    expect(labelOf(board(), draft(nbaAuction))).toBe('Auction board')
    expect(labelOf(board(), draft({ ...nbaAuction, status: 'complete' }))).toBe('Auction board')
  })

  it('offers no "Mock it" for an auction league, and still offers it for a snake league', () => {
    expect(destinationsFor(ctx(nbaAuction)).map((d) => d.key)).not.toContain('mock')
    expect(destinationsFor(ctx({ sport: 'nba', draftType: 'snake' })).map((d) => d.key)).toContain('mock')
    expect(destinationsFor(ctx({ sport: 'nfl', draftType: 'snake' })).map((d) => d.key)).toContain('mock')
  })

  it('leaves a snake draft\'s routes and labels exactly as they were', () => {
    expect(board().href(ctx({ sport: 'nba', draftType: 'snake', status: 'complete' }))).toBe('/drafts/d100/board')
    expect(board().href(ctx({ sport: 'nba', draftType: 'snake', status: 'drafting' }))).toBe('/drafts/d100')
    expect(live().href(ctx({ sport: 'nba', draftType: 'snake', status: 'drafting' }))).toBe('/drafts/d100/live')
    expect(labelOf(board(), draft({ status: 'drafting' }))).toBe('Draft room')
    expect(labelOf(board(), draft({ status: 'complete' }))).toBe('Draft board')
  })

  // Spec 046 C9: board, live and adp all resolve to the ADP page for an auction; the rail must show it once.
  it('shows ONE rail row to the ADP page for an auction league, and it is the Auction board row', () => {
    const offered = destinationsFor(ctx(nbaAuction))
    const toAdp = offered.filter((d) => d.href(ctx(nbaAuction)) === '/leagues/L100/adp')
    expect(toAdp.map((d) => d.key)).toEqual(['board'])
    expect(labelOf(toAdp[0], draft(nbaAuction))).toBe('Auction board')
    expect(offered.map((d) => d.key)).not.toContain('live')
    expect(offered.map((d) => d.key)).not.toContain('adp')
  })

  it('still offers a snake NBA league both its live row and its ADP row', () => {
    const keys = destinationsFor(ctx({ sport: 'nba', draftType: 'snake', status: 'drafting' })).map((d) => d.key)
    expect(keys).toContain('live')
    expect(keys).toContain('adp')
  })

  it('lights the board row on the ADP page when the league offers no adp row of its own', () => {
    const auction = destinationsFor(ctx(nbaAuction))
    expect(railKeyFor('adp', auction)).toBe('board')
    const snake = destinationsFor(ctx({ sport: 'nba', draftType: 'snake' }))
    expect(railKeyFor('adp', snake)).toBe('adp')
    expect(railKeyFor('power', auction)).toBe('power')
    expect(railKeyFor(null, auction)).toBeNull()
  })

  it('keeps a football auction on the old routes: the ADP page is basketball-only', () => {
    expect(auctionAdpRoute('auction', 'nfl', 'L100')).toBeNull()
    expect(board().href(ctx({ sport: 'nfl', draftType: 'auction', status: 'drafting' }))).toBe('/drafts/d100')
    expect(destinationsFor(ctx({ sport: 'nfl', draftType: 'auction' })).map((d) => d.key)).toContain('mock')
  })

  it('answers null for anything that is not a known auction', () => {
    expect(auctionAdpRoute('snake', 'nba', 'L1')).toBeNull()
    expect(auctionAdpRoute('linear', 'nba', 'L1')).toBeNull()
    expect(auctionAdpRoute(null, 'nba', 'L1')).toBeNull()
    expect(auctionAdpRoute(undefined, 'nba', 'L1')).toBeNull()
    expect(auctionAdpRoute('auction', 'nba', null)).toBeNull()
    expect(auctionAdpRoute('auction', 'nba', 'L1')).toBe('/leagues/L1/adp')
  })
})

// ---- Tabs (claude/site-redesign.md Phase 2) -------------------------------------------------

describe('league tabs', () => {
  const nameOf = (t: LeagueTab) => LEAGUE_TABS.find((x) => x.key === t)?.label

  it('names the tabs in order, with Season (not Standings) for the third', () => {
    expect(LEAGUE_TABS.map((t) => t.label)).toEqual(['Home', 'Matchups', 'Season', 'Players', 'Draft', 'History'])
  })

  it('gives every row a tab that is one of the six', () => {
    const known = new Set(LEAGUE_TABS.map((t) => t.key))
    for (const d of LEAGUE_DESTINATIONS) expect(known.has(d.tab), d.key).toBe(true)
  })

  it('still carries `group` on every row: the public landing page reads it', () => {
    const known = new Set(DESTINATION_GROUPS.map((g) => g.key))
    for (const d of LEAGUE_DESTINATIONS) expect(known.has(d.group), d.key).toBe(true)
  })

  it('files each row under the tab the plan names, in the plan order', () => {
    const rows = (tab: LeagueTab) => LEAGUE_DESTINATIONS.filter((d) => d.tab === tab).map((d) => d.key)
    expect(rows('home')).toEqual(['home'])
    expect(rows('matchups')).toEqual(['weeklyReport', 'schedule', 'weeklyPot'])
    expect(rows('season')).toEqual(['power', 'forecast', 'analysis', 'expectedWins', 'rosterManagement', 'tradeLab', 'superlatives'])
    expect(rows('players')).toEqual(['stats', 'trends', 'players', 'compare'])
    expect(rows('draft')).toEqual(['board', 'live', 'adp', 'mock'])
    expect(rows('history')).toEqual(['history', 'rivalries'])
  })

  it('keeps every league route in App.tsx reachable from some tab', () => {
    const paths = [...appSource.matchAll(/path="([^"]+)"/g)]
      .map((m) => m[1])
      .filter((p) => p.startsWith('/leagues/') || p.startsWith('/drafts/'))
    expect(paths.length).toBeGreaterThan(10)
    for (const p of paths) {
      const concrete = p.replace(/:[A-Za-z]+/g, 'x')
      expect(destinationFromPath(concrete), `${p} has no row`).not.toBeNull()
      expect(tabFromPath(concrete), `${p} lights no tab`).not.toBeNull()
    }
  })

  // The tab's link is its first offered, navigable row: a tab is a link to its first page.
  it.each([
    ['nfl', 'complete'],
    ['nfl', 'pre_draft'],
    ['nfl', 'drafting'],
    ['nba', 'complete'],
    ['nba', 'pre_draft'],
    ['nba', 'drafting'],
  ] as [Sport, string][])('links each %s/%s tab to its first offered non-action row', (sport, status) => {
    const c = ctx({ sport, status })
    const tabs = tabsFor(c)
    expect(tabs.length).toBeGreaterThan(0)
    for (const t of tabs) {
      const first = subTabsFor(c, t.tab).find((d) => !d.isAction)!
      expect(t.href, `${sport}/${status}/${t.tab}`).toBe(first.href(c))
      expect(t.label).toBe(nameOf(t.tab))
    }
  })

  it('links the tabs to the pages the plan expects', () => {
    const nfl = Object.fromEntries(tabsFor(ctx({ sport: 'nfl' })).map((t) => [t.tab, t.href]))
    expect(nfl).toEqual({
      home: '/leagues/L100',
      matchups: '/leagues/L100/weekly-report',
      season: '/leagues/L100/power',
      draft: '/drafts/d100/board',
      history: '/leagues/L100/history',
    })
    const nba = Object.fromEntries(tabsFor(ctx({ sport: 'nba' })).map((t) => [t.tab, t.href]))
    expect(nba.players).toBe('/leagues/L100/stats')
  })

  it('offers football no Players tab, and basketball one', () => {
    expect(tabsFor(ctx({ sport: 'nfl' })).map((t) => t.tab)).toEqual(['home', 'matchups', 'season', 'draft', 'history'])
    expect(tabsFor(ctx({ sport: 'nba' })).map((t) => t.tab)).toEqual(['home', 'matchups', 'season', 'players', 'draft', 'history'])
  })

  it('points the Draft tab at the ADP page for an NBA auction league, and drops mock, live and adp', () => {
    const c = ctx({ sport: 'nba', draftType: 'auction', status: 'drafting' })
    expect(tabsFor(c).find((t) => t.tab === 'draft')!.href).toBe('/leagues/L100/adp')
    expect(subTabsFor(c, 'draft').map((d) => d.key)).toEqual(['board'])
  })

  it('lists live only before and during a draft, and mock as an action at the end of Draft', () => {
    const keys = (status: string) => subTabsFor(ctx({ sport: 'nfl', status }), 'draft').map((d) => d.key)
    expect(keys('pre_draft')).toEqual(['board', 'live', 'mock'])
    expect(keys('drafting')).toEqual(['board', 'live', 'mock'])
    expect(keys('complete')).toEqual(['board', 'mock'])
    expect(subTabsFor(ctx({ sport: 'nfl' }), 'draft').filter((d) => d.isAction).map((d) => d.key)).toEqual(['mock'])
  })

  it('never lists a row that is reached only from a link (the player page, compare)', () => {
    const all = LEAGUE_TABS.flatMap((t) => subTabsFor(ctx({ sport: 'nba' }), t.key).map((d) => d.key))
    expect(all).not.toContain('players')
    expect(all).not.toContain('compare')
  })

  it('lights Players on the player page and on compare, and Draft on the board and the live room', () => {
    expect(tabFromPath('/leagues/L1/players/1350')).toBe('players')
    expect(tabFromPath('/leagues/L1/compare')).toBe('players')
    expect(tabFromPath('/leagues/L1/stats/calculator')).toBe('players')
    expect(tabFromPath('/drafts/D1')).toBe('draft')
    expect(tabFromPath('/drafts/D1/live')).toBe('draft')
    expect(tabFromPath('/leagues/L1/superlatives')).toBe('season')
    expect(tabFromPath('/leagues/L1/weekly-pot')).toBe('matchups')
    expect(tabFromPath('/leagues/L1')).toBe('home')
  })

  it('lights nothing on a page that is no league destination', () => {
    for (const p of ['/', '/managers', '/managers/12/history', '/mock/4', '/nope']) expect(tabFromPath(p), p).toBeNull()
  })

  it("lights Draft on an auction league's ADP page through railKeyFor", () => {
    const auction = destinationsFor(ctx({ sport: 'nba', draftType: 'auction', status: 'drafting' }))
    expect(tabFromPath('/leagues/L100/adp', auction)).toBe('draft')
  })
})

describe('no glyph characters stand in for icons', () => {
  // The old set: the 20 destination glyphs plus the ones the rail and its league section drew.
  const GLYPHS = '⌂◨▤↕◉⇄▲◫◑◱◔◈◎▥▦≈▶◷⚔◆●↺⌕⏻«»▾▸'.split('')

  it.each(['destinations.ts', 'components/TopBar.tsx', 'components/LeagueHeader.tsx', 'components/BottomBar.tsx', 'components/NavSheet.tsx'])(
    '%s contains none of them',
    async (file) => {
      // @ts-ignore -- test-only Node import; the app has no @types/node
      const fs = await import('node:fs')
      const text: string = fs.readFileSync(`src/${file}`, 'utf8') // vitest runs with cwd = web/
      expect(text.length, `${file} read as empty`).toBeGreaterThan(500)
      const found = GLYPHS.filter((g) => text.includes(g))
      expect(found, `${file} contains ${found.join(' ')}`).toEqual([])
    },
  )
})
