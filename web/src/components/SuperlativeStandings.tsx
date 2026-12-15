import { useId, useState } from 'react'
import Avatar from './Avatar'
import PersonName from './PersonName'
import PlayerLink from './PlayerLink'
import type {
  Sport,
  Superlative,
  SuperlativePlayerContribution,
  SuperlativePlayerStanding,
  SuperlativeStanding,
} from '../api'

const MAX_PLAYER_ROWS = 10

/** Whole rank groups while the cumulative count stays <= 10; the first group that would overflow, and all after it, are collapsed. */
function splitPlayerGroups(rows: SuperlativePlayerStanding[]) {
  const groups: SuperlativePlayerStanding[][] = []
  for (const p of rows) {
    const last = groups[groups.length - 1]
    if (last && last[0].rank === p.rank) last.push(p)
    else groups.push([p])
  }
  const shown: SuperlativePlayerStanding[] = []
  let i = 0
  for (; i < groups.length; i++) {
    if (shown.length + groups[i].length > MAX_PLAYER_ROWS) break
    shown.push(...groups[i])
  }
  return { shownPlayers: shown, collapsedGroups: groups.slice(i) }
}

type View = 'teams' | 'players'

/** Spec 040 F12: Embiid and Waiver are about the players, so they open there; Unethical is about whose team, so Teams. */
const DEFAULT_PLAYERS_VIEW = new Set<Superlative['kind']>(['JOEL_EMBIID', 'WAIVER_WIRE_WARRIOR'])

type Props = {
  s: Superlative
  title: string
  hue: number
  /** Where a player's name links: the league season the card resolved to. */
  leagueId: string
  sport: Sport
  /** Built by the card from `standingFigure`, so this list and the card can't disagree on a figure (amendment 10). */
  figure: (v: number) => string
  /** Spec 051 F6: the Players view's figure when it isn't the same unit as the Teams view's (TRENDING_TONY: a rank, not a count). Defaults to `figure`. */
  contributionFigure?: (v: number) => string
}

/**
 * specs/010-superlatives-full-standings: every roster's place for one award,
 * not just the winner(s). Since spec 013 US9 it expands IN PLACE under the
 * award's row (it used to be a modal); the content and every rule below are
 * unchanged.
 *
 * Renders `s.standings` in payload order and never re-sorts: the backend owns
 * the ranking direction (LOWEST_WEEK and UNLUCKIEST run low to high) and its
 * tie ranks (1, 1, 3), and a client-side sort would quietly disagree with both.
 * A row with no value says why (`missingReason`) instead of showing a 0 that
 * would read as a measured result.
 */
export default function SuperlativeStandings({ s, title, hue, leagueId, sport, figure, contributionFigure = figure }: Props) {
  const titleId = useId()
  const isPlayers = s.kind === 'JABARI_SMITH_JR'
  // Spec 080 F17: FLEECED's rows are trades, so only the team drilldown makes sense; no Players view.
  const hasContributions = s.playerContributions.length > 0 && s.kind !== 'FLEECED'
  const [view, setView] = useState<View>(DEFAULT_PLAYERS_VIEW.has(s.kind) ? 'players' : 'teams')
  const showPlayersView = hasContributions && view === 'players'
  // Spec 058: the Teams-view row whose own players are open (one at a time); null = none.
  const [openTeam, setOpenTeam] = useState<number | null>(null)

  // T031 live finding: 41-way tie on NFL 2025. The backend sends everyone tied with the
  // 10th (correct), but 41 identical rows are noise. Group by rank in payload order (never
  // re-sorted), show whole groups while the running count stays <= 10, and fold the rest
  // (and every later group) behind a "Show all". Clicks stay inside this panel (it stops
  // propagation), so the <details> can't toggle the row that contains it.
  const { shownPlayers, collapsedGroups } = splitPlayerGroups(isPlayers ? s.playerStandings : [])
  const firstGroupCollapsed = shownPlayers.length === 0 && collapsedGroups.length > 0
  const collapsedCount = collapsedGroups.reduce((n, g) => n + g.length, 0)
  const collapsedAdds = collapsedGroups[0]?.[0]?.adds ?? 0
  const firstGroupSize = collapsedGroups[0]?.length ?? 0
  const laterCollapsed = collapsedCount - firstGroupSize
  // The backend no longer caps this list (spec 040 F6), so the folded groups can hold different add counts: say
  // how many players there are, and name the add count only for the one tied group it is true of.
  const collapsedSummary = firstGroupCollapsed
    ? `${firstGroupSize} ${firstGroupSize === 1 ? 'player' : 'players'} tied with ${collapsedAdds} ${collapsedAdds === 1 ? 'add' : 'adds'} each${
        laterCollapsed > 0 ? `, then ${laterCollapsed} more ${laterCollapsed === 1 ? 'player' : 'players'}` : ''}`
    : `${collapsedCount} more ${collapsedCount === 1 ? 'player' : 'players'}`

  function playerRow(p: SuperlativePlayerStanding) {
    return (
      <li className={`sl-standing sl-player-standing${p.rank === 1 ? ' sl-standing-top' : ''}`} key={p.playerId}>
        <span className="sl-standing-rank">{p.rank}</span>
        <span className="sl-standing-who">
          <span className="sl-standing-name">
            <PlayerLink sleeperLeagueId={leagueId} sleeperPlayerId={p.playerId} sport={sport}>
              {p.playerName}
            </PlayerLink>
            {p.position ? ` (${p.position})` : ''}
          </span>
          {p.team && <span className="muted small sl-standing-note">{p.team}</span>}
        </span>
        <span className="sl-standing-figure">
          {p.adds} {p.adds === 1 ? 'add' : 'adds'} by {p.distinctTeams} {p.distinctTeams === 1 ? 'team' : 'teams'}
        </span>
      </li>
    )
  }

  function contributionRow(c: SuperlativePlayerContribution, i: number) {
    return (
      <li className={`sl-standing sl-player-standing${c.rank === 1 ? ' sl-standing-top' : ''}`} key={`${c.team.rosterId}:${c.playerId}:${i}`}>
        <span className="sl-standing-rank">{c.rank}</span>
        <span className="sl-standing-who">
          <span className="sl-standing-name">
            {c.playerId == null ? c.playerName : (
              <PlayerLink sleeperLeagueId={leagueId} sleeperPlayerId={c.playerId} sport={sport}>
                {c.playerName}
              </PlayerLink>
            )}
            {c.position ? ` (${c.position})` : ''}
          </span>
          <span className="sl-contribution-team muted small">
            <Avatar
              avatarId={c.team.avatarId}
              seed={String(c.team.managerId ?? c.team.rosterId)}
              label={c.team.teamName}
              hue={hue}
              className="sl-avatar"
            />
            <span>{c.team.teamName}</span>
          </span>
          {c.note && <span className="muted small sl-standing-note">{c.note}</span>}
        </span>
        <span className="sl-standing-figure">{contributionFigure(c.value)}</span>
      </li>
    )
  }

  /** Spec 058: one team's own player rows, in payload order (the backend's ranking), for its expandable Teams row. */
  function teamContributions(rosterId: number) {
    return s.playerContributions.filter((c) => c.team.rosterId === rosterId)
  }

  /** Spec 080 (FLEECED): trades left out of a holder's balance, with why. Only holders carry the detail row. */
  function notCountedFor(rosterId: number) {
    if (s.kind !== 'FLEECED') return []
    return s.detail.flatMap((d) => (d.type === 'TRADE_BALANCE' && d.rosterId === rosterId ? d.notCounted : []))
  }

  function teamRowBody(r: SuperlativeStanding) {
    return (
      <>
        <span className="sl-standing-rank">{r.rank ?? '—'}</span>
        <span className="sl-standing-who">
          <span className="sl-standing-name">
            <Avatar
              avatarId={r.team.avatarId}
              seed={String(r.team.managerId ?? r.team.rosterId)}
              label={r.team.teamName}
              hue={hue}
              className="sl-avatar"
            />
            <PersonName teamName={r.team.teamName} username={r.team.username} />
          </span>
          {r.note && <span className="muted small sl-standing-note">{r.note}</span>}
        </span>
        {r.hasValue && r.value != null ? (
          <span className="sl-standing-figure">{figure(r.value)}</span>
        ) : (
          <span className="sl-standing-figure muted small">{r.missingReason}</span>
        )}
      </>
    )
  }

  function teamRow(r: SuperlativeStanding) {
    const rowClass = `sl-standing${r.rank === 1 ? ' sl-standing-top' : ''}${r.hasValue ? '' : ' sl-standing-missing'}`
    const own = teamContributions(r.team.rosterId)
    // A team with nothing behind its figure (no player rows, no left-out trades) has nothing to open.
    if (own.length === 0 && notCountedFor(r.team.rosterId).length === 0) {
      return (
        <li className={rowClass} key={r.team.rosterId}>
          {teamRowBody(r)}
        </li>
      )
    }
    const isOpen = openTeam === r.team.rosterId
    const listId = `${titleId}-team-${r.team.rosterId}`
    return (
      <li className="sl-team-row" key={r.team.rosterId}>
        <button
          type="button"
          className={`${rowClass} sl-standing-btn${isOpen ? ' open' : ''}`}
          aria-expanded={isOpen}
          aria-controls={listId}
          onClick={() => setOpenTeam(isOpen ? null : r.team.rosterId)}
        >
          {teamRowBody(r)}
        </button>
        {isOpen && (
          <ul className="sl-team-players" id={listId} aria-label={`${r.team.teamName}: players`}>
            {own.map((c, i) => (
              <li className="sl-team-player" key={`${c.playerId}:${i}`}>
                <span className="sl-standing-who">
                  {/* Inline, not the flex .sl-standing-name: a wrapped long name must keep "(SG)" beside it. */}
                  <span className="sl-team-player-name">
                    {c.playerId == null ? c.playerName : (
                      <PlayerLink sleeperLeagueId={leagueId} sleeperPlayerId={c.playerId} sport={sport}>
                        {c.playerName}
                      </PlayerLink>
                    )}
                    {c.position ? ` (${c.position})` : ''}
                  </span>
                  {c.note && <span className="muted small">{c.note}</span>}
                </span>
                <span className="sl-standing-figure">{contributionFigure(c.value)}</span>
              </li>
            ))}
            {notCountedFor(r.team.rosterId).map((n) => (
              <li className="sl-team-player" key={`nc:${n.txId}`}>
                <span className="sl-standing-who">
                  <span className="muted small">{`Not counted (week ${n.week}): ${n.why}`}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </li>
    )
  }

  return (
    // role=region labelled by the award: the in-place successor of the modal's
    // role=dialog. stopPropagation: this renders inside the row's <article>,
    // whose own click handler opens it, and a click in here must not re-fire it.
    <div
      className="sl-standings-panel"
      role="region"
      aria-labelledby={titleId}
      style={{ ['--sl-hue' as string]: hue }}
      onClick={(e) => e.stopPropagation()}
    >
      <h5 id={titleId} className="sl-standings-title">{title}: full standings</h5>
      {isPlayers && <p className="muted small sl-standings-sub">This award ranks players, not teams.</p>}

      {hasContributions && (
        <div className="segmented sm sl-view-toggle" role="group" aria-label={`${title}: view`}>
          <button
            type="button"
            className={`segment${view === 'teams' ? ' on' : ''}`}
            aria-pressed={view === 'teams'}
            onClick={() => setView('teams')}
          >
            Teams
          </button>
          <button
            type="button"
            className={`segment${view === 'players' ? ' on' : ''}`}
            aria-pressed={view === 'players'}
            onClick={() => setView('players')}
          >
            Players
          </button>
        </div>
      )}

      <ol className="sl-standings">
        {showPlayersView
          ? s.playerContributions.map(contributionRow)
          : isPlayers
          ? shownPlayers.map(playerRow)
          : s.standings.map(teamRow)}
      </ol>
      {isPlayers && collapsedGroups.length > 0 && (
        <details className="sl-standings-more">
          <summary className="muted small">
            {/* Spelled out: a bare "7" beside "41 more" read as 741 (T031). */}
            Rank {collapsedGroups[0][0].rank} ·{' '}
            {collapsedSummary}
            <span className="sl-standings-more-hint"> — Show all</span>
          </summary>
          <ol className="sl-standings">{collapsedGroups.flat().map(playerRow)}</ol>
        </details>
      )}
    </div>
  )
}
