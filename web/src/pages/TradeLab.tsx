import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import PageHeader from '../components/PageHeader'
import Avatar from '../components/Avatar'
import NotFound from '../components/NotFound'
import HowThisWorks from '../components/HowThisWorks'
import {
  deleteTradeLabLock,
  getTradeLab,
  getTradeLabRosters,
  putTradeLabLock,
  type TradeLabCell,
  type TradeLabEnteredElsewhere,
  type TradeLabEnteredIgnored,
  type TradeLabGame,
  type TradeLabFlag,
  type TradeLabResult,
  type TradeLabRosters,
  type TradeLabScore,
  type TradeLabTeam,
  type TradeLabWeek,
} from '../api'
import { useFailure } from '../useFailure'

/**
 * Spec 081: a trade, checked against what the players actually scored, week by week. It adds up the credited
 * points Sleeper stored for each player on whichever team held him that week. It does not re-pick a lineup and
 * it is not a projection: every number is something that already happened, and every number that may not carry
 * over to the trade is tagged in words beside it.
 */

const FLAG_TEXT: Record<TradeLabFlag, string> = {
  BENCHED: 'not started (bench or IR)',
  OTHER_TEAM: 'on another team',
  FREE_AGENT: 'on no team',
  ALREADY_YOURS: 'already on your team, not counted',
  ALREADY_THEIRS: 'already on theirs, not counted',
  DIDNT_PLAY: 'didn’t play',
  SAT_CREDITED_GAME: 'played, credited 0',
  BYE: 'bye week',
}

const SOURCE_WORDS = { FEED: 'Sleeper feed', OFFICIAL: 'official', COMMISSIONER: 'commissioner’s override' } as const

/** Up to two decimals, at least one: 38.5, 52.25, 0.0. */
const num = (n: number): string => n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 })
const signed = (n: number): string => (n > 0 ? '+' : n < 0 ? '−' : '') + num(Math.abs(n))

/** "Tue 12/2" from an ISO date, read as a calendar date (no time zone shift). */
function shortDay(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return iso
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
  return `${wd} ${m}/${d}`
}

export const lockText = (lock: NonNullable<TradeLabCell['lock']>): string =>
  lock.gameDate
    ? `locked ${shortDay(lock.gameDate)} · last game ${num(lock.lastGamePoints)}`
    : `locked an earlier game · last game ${num(lock.lastGamePoints)}`

function asOfText(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

/** Option text for one game in the Fix lock select: "Sun 11/23 · 25.0", the last one labelled as the default. */
export function gameOptionText(g: TradeLabGame, isLast: boolean): string {
  return `${shortDay(g.date)} · ${num(g.points)}${isLast ? ' (last game, no lock)' : ''}`
}

/**
 * Which game the select starts on: the entered one; else the game whose points the row shows (the feed's
 * credit usually IS one game); else the last game.
 */
function startingGame(games: TradeLabGame[], points: number, entered: boolean, lockDate: string | null): string {
  if (entered && lockDate) return lockDate
  if (entered) return games[games.length - 1].date
  const hit = games.find((g) => Math.abs(g.points - points) < 0.005)
  return (hit ?? games[games.length - 1]).date
}

export function bottomLine(total: number | null, direction: TradeLabResult['direction']): string {
  if (total == null || direction == null) return 'Nothing to compare yet'
  if (direction === 'EVEN') return 'Even so far'
  if (direction === 'GAINED') return `${signed(Math.abs(total))} gained so far`
  return `${num(Math.abs(total))} to make up so far`
}

export default function TradeLab() {
  const { sleeperLeagueId } = useParams<{ sleeperLeagueId: string }>()
  const leagueId = sleeperLeagueId ?? ''
  const [rosters, setRosters] = useState<TradeLabRosters | null>(null)
  const { error, notFound, setError, fail } = useFailure()

  useEffect(() => {
    if (!leagueId) return
    let cancelled = false
    setRosters(null)
    setError(null)
    getTradeLabRosters(leagueId)
      .then((r) => {
        if (!cancelled) setRosters(r)
      })
      .catch((e) => {
        if (!cancelled) fail(e)
      })
    return () => {
      cancelled = true
    }
  }, [leagueId, setError, fail])

  if (notFound) return <NotFound what="league" />

  const usable = rosters?.available && rosters.myRosterId != null
  return (
    <div className="content scrolls tl-page trade-lab">
      {/* `scrolls`: on a phone the pane must grow to its content, or the action button and the end of the
          result sit under the fixed bottom bar (verification V-01; styles.css `.app-main:has(> .content.scrolls)`). */}
      <PageHeader
        eyebrow={rosters?.season ? `League · ${rosters.season}` : 'League'}
        title="Trade lab"
        sub="What a trade would have scored for you so far, week by week."
      />
      {error && <p className="tl-error" role="alert">{error}</p>}
      {!rosters && !error && <p className="muted">Loading…</p>}
      {rosters && !usable && (
        <section className="panel tl-off">
          <p>{rosters.reason ?? 'The trade lab is not available for this league right now.'}</p>
        </section>
      )}
      {rosters && usable && <Lab leagueId={leagueId} rosters={rosters} />}
    </div>
  )
}

function Lab({ leagueId, rosters }: { leagueId: string; rosters: TradeLabRosters }) {
  const mine = rosters.teams.find((t) => t.rosterId === rosters.myRosterId) ?? null
  const others = rosters.teams.filter((t) => t.rosterId !== rosters.myRosterId)
  const [partnerId, setPartnerId] = useState<number | null>(null)
  const [give, setGive] = useState<string[]>([])
  const [get, setGet] = useState<string[]>([])
  const [result, setResult] = useState<TradeLabResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const partner = others.find((t) => t.rosterId === partnerId) ?? null
  // A click-started fetch needs the guard an effect's `cancelled` flag gives: an answer for a trade that is
  // no longer the one selected (or arriving after the page is gone) must not be shown. Every selection change
  // and unmount bumps this; a response only lands if the number it started with is still current.
  const seq = useRef(0)
  // `epoch` counts selection changes (and unmount) only; `resultEpoch` is the epoch the result on screen was
  // asked under. A lock save that finishes after the selection changed belongs to a result that is gone, and
  // re-running its trade would take a fresh `seq` and show the OLD trade under the new picker (081 CR-01).
  const epoch = useRef(0)
  const resultEpoch = useRef(-1)
  useEffect(() => () => {
    seq.current += 1
    epoch.current += 1
  }, [])

  const clear = () => {
    seq.current += 1
    epoch.current += 1
    setBusy(false)
    setResult(null)
    setProblem(null)
  }
  const toggle = (list: string[], set: (v: string[]) => void, id: string) => {
    set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id])
    clear()
  }
  const ready = partner != null && give.length > 0 && get.length > 0 && !busy

  function run() {
    if (!partner || give.length === 0 || get.length === 0) return
    const mine = ++seq.current
    const askedAt = epoch.current
    setBusy(true)
    setProblem(null)
    getTradeLab(leagueId, { partner: partner.rosterId, give, get })
      .then((r) => {
        if (mine !== seq.current) return
        if (r.available) {
          resultEpoch.current = askedAt
          setResult(r)
        } else {
          setResult(null)
          setProblem(r.reason)
        }
      })
      .catch((e) => {
        if (mine !== seq.current) return
        setResult(null)
        setProblem(e instanceof Error ? e.message : String(e))
      })
      .finally(() => {
        if (mine === seq.current) setBusy(false)
      })
  }

  // What a lock save or clear calls when it finishes: refresh only the result it belongs to.
  const refreshAfterLockChange = () => {
    if (resultEpoch.current !== epoch.current) return
    run()
  }

  const asOf = asOfText(rosters.rostersAsOf)
  return (
    <>
      <section className="section tl-picker" aria-label="Propose a trade">
        <div className="tl-sides" aria-hidden="true">
          <TeamTag team={mine} isMe />
          <span className="tl-swap">for</span>
          <TeamTag team={partner} />
        </div>
        <label className="tl-partner">
          <span className="muted small">Trade with</span>
          <select
            value={partnerId ?? ''}
            onChange={(e) => {
              setPartnerId(e.target.value === '' ? null : Number(e.target.value))
              setGet([])
              clear()
            }}
          >
            <option value="">Choose a team</option>
            {others.map((t) => (
              <option key={t.rosterId} value={t.rosterId}>
                {t.teamName}
              </option>
            ))}
          </select>
        </label>
        <PlayerChips
          legend="You give"
          team={mine}
          chosen={give}
          onToggle={(id) => toggle(give, setGive, id)}
          empty="Choose a team above."
        />
        <PlayerChips
          legend="You get"
          team={partner}
          chosen={get}
          onToggle={(id) => toggle(get, setGet, id)}
          empty="Choose a team to trade with first."
        />
        <div className="tl-actions">
          <button type="button" className="tl-go" disabled={!ready} onClick={run}>
            {busy ? 'Checking…' : 'Check this trade'}
          </button>
          {asOf && <span className="muted small">Rosters as of {asOf}.</span>}
        </div>
        {problem && <p className="tl-error" role="alert">{problem}</p>}
      </section>
      {result && <Report r={result} leagueId={leagueId} onLockChanged={refreshAfterLockChange} />}
    </>
  )
}

function TeamTag({ team, isMe }: { team: TradeLabTeam | null; isMe?: boolean }) {
  if (!team) return <span className="tl-team tl-team-empty muted">No team chosen</span>
  return (
    <span className={`tl-team${isMe ? ' tl-team-me' : ''}`}>
      <Avatar avatarId={team.avatarId} seed={String(team.rosterId)} label={team.teamName} isMe={isMe} />
      <span className="tl-team-name" title={team.teamName}>{team.teamName}</span>
    </span>
  )
}

function PlayerChips({
  legend, team, chosen, onToggle, empty,
}: {
  legend: string
  team: TradeLabTeam | null
  chosen: string[]
  onToggle: (id: string) => void
  empty: string
}) {
  return (
    <fieldset className="tl-chips">
      <legend className="section-title">{legend}{chosen.length > 0 ? ` (${chosen.length})` : ''}</legend>
      {!team ? (
        <p className="muted small">{empty}</p>
      ) : (
        <div className="tl-chip-list">
          {team.players.map((p) => {
            const on = chosen.includes(p.playerId)
            return (
              <button
                key={p.playerId}
                type="button"
                className={`chip${on ? ' on' : ''}`}
                aria-pressed={on}
                onClick={() => onToggle(p.playerId)}
              >
                {p.name}
                {p.position ? <span className="tl-chip-pos"> {p.position}</span> : null}
              </button>
            )
          })}
        </div>
      )}
    </fieldset>
  )
}

function Report({ r, leagueId, onLockChanged }: { r: TradeLabResult; leagueId: string; onLockChanged: () => void }) {
  const names = useMemo(() => {
    const m = new Map<string, string>()
    for (const p of [...r.give, ...r.get]) m.set(p.playerId, p.name)
    return m
  }, [r.give, r.get])
  const nameOf = (id: string) => names.get(id) ?? `Player ${id}`
  const dir = r.direction === 'GAINED' ? 'tl-up' : r.direction === 'TO_MAKE_UP' ? 'tl-down' : ''
  const skipped = r.weeksSkipped.length
  return (
    <section className="section tl-report" aria-label="Result">
      <div className={`panel tl-bottom ${dir}`}>
        <p className="tl-bottom-line cond" data-testid="tl-bottom-line">{bottomLine(r.total, r.direction)}</p>
        <p className="tl-bottom-sub">
          {r.weeksCounted === 0
            ? skipped > 0
              ? 'Every final week is missing a team’s scores.'
              : 'No final week to count yet.'
            : `over ${r.weeksCounted} ${r.weeksCounted === 1 ? 'week' : 'weeks'} (through week ${r.throughWeek})`}
        </p>
        {r.getPointsWhileNotStarted > 0 && (
          <p className="small muted">
            Of the {num(r.getTotalCounted)} points you’d get, {num(r.getPointsWhileNotStarted)} came from weeks that
            player wasn’t started by his manager.
          </p>
        )}
        {skipped > 0 && (
          <p className="small muted">
            {skipped === 1 ? 'Week' : 'Weeks'} {r.weeksSkipped.join(', ')} left out: not every team’s scores were stored.
          </p>
        )}
      </div>

      <ul className="tl-caveats small muted">
        {r.caveats.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>

      <div className="tl-wrap">
        <table className="tl-table">
          <thead>
            <tr>
              <th scope="col">Week</th>
              <th scope="col">You give</th>
              <th scope="col">You get</th>
              <th scope="col" className="tl-num">Net</th>
              <th scope="col" className="tl-num">Running</th>
            </tr>
          </thead>
          <tbody>
            {r.weeks.map((w) => (
              <WeekRow key={w.week} w={w} r={r} nameOf={nameOf} leagueId={leagueId} onLockChanged={onLockChanged} />
            ))}
          </tbody>
        </table>
      </div>

      <HowThisWorks>
        <p>
          Each player’s number is the points Sleeper credited to him in that week’s final breakdown, on whichever
          team held him. Net is what you’d get minus what you’d give. {r.spotsLost > 0
            ? `You'd take on ${r.spotsLost} more ${r.spotsLost === 1 ? 'player' : 'players'} than you send, so the lowest-credited stored pickup${r.spotsLost === 1 ? '' : 's'} you started that week ${r.spotsLost === 1 ? 'is' : 'are'} added to the give side.`
            : ''}
        </p>
      </HowThisWorks>
    </section>
  )
}

/**
 * Why a roster spot has no pickup to count, from the same numbers the row shows: none made at all, or some
 * made that were not started in the stored breakdown (benched, expired after six weeks, or never stored).
 */
export function missingPickupText(w: Pick<TradeLabWeek, 'missingPickups' | 'pickupsMade' | 'pickupsVisible'>): string {
  const n = w.missingPickups
  const spots = `${n} roster ${n === 1 ? 'spot' : 'spots'}`
  if (w.pickupsMade === 0) return `${spots}: no pickup made this week`
  return `${spots}: no started pickup in the stored breakdown (${w.pickupsMade} made, ${w.pickupsVisible} visible)`
}

function WeekRow({
  w, r, nameOf, leagueId, onLockChanged,
}: {
  w: TradeLabWeek
  r: TradeLabResult
  nameOf: (id: string) => string
  leagueId: string
  onLockChanged: () => void
}) {
  if (w.status === 'MISSING') {
    return (
      <tr className="tl-week tl-week-missing">
        <th scope="row" className="tl-wk">Week {w.week}</th>
        <td colSpan={4} className="muted">
          Not counted: {w.missingReason ?? 'scores for this week are missing'}.
        </td>
      </tr>
    )
  }
  const lockNone = r.lockInLeague && w.lockData === 'NONE'
  const pickupLine = w.pickupsMade > 0 || w.pickups.length > 0 || w.missingPickups > 0
  return (
    <>
    <tr className="tl-week">
      <th scope="row" className="tl-wk" data-label="Week">Week {w.week}</th>
      <td data-label="You give">
        <ul className="tl-cells">
          {w.give.map((c) => (
            <CellLine key={c.playerId} c={c} name={nameOf(c.playerId)} fix={{ leagueId, week: w.week, onChanged: onLockChanged }} />
          ))}
          {w.pickups.map((p) => (
            <li key={`p${p.playerId}`} className="tl-cell tl-pickup">
              <span className="tl-who">+ {p.name}</span>
              <span className="tl-pts mono">{num(p.points)}</span>
              <span className="tl-tags">
                {p.lock && <span className="tl-lock">{lockText(p.lock)}</span>}
                {p.entered && <EnteredTags points={p.points} feedPoints={p.feedPoints} />}
                <span className="tl-flag">roster-spot pickup</span>
              </span>
              <FixLock
                leagueId={leagueId}
                week={w.week}
                playerId={p.playerId}
                points={p.points}
                entered={p.entered}
                lock={p.lock}
                games={p.games}
                onChanged={onLockChanged}
              />
            </li>
          ))}
          {w.missingPickups > 0 && (
            <li className="tl-cell tl-pickup">
              <span className="tl-who muted">{missingPickupText(w)}</span>
              <span className="tl-pts mono">0.0</span>
              <span className="tl-tags"><span className="tl-flag">counted as 0</span></span>
            </li>
          )}
        </ul>
        {pickupLine && (
          <p className="tl-sub small muted">
            {w.pickupsMade} {w.pickupsMade === 1 ? 'pickup' : 'pickups'} made, {w.pickupsVisible} visible
          </p>
        )}
        {w.giveTotal != null && <p className="tl-sub small">Give total <span className="mono">{num(w.giveTotal)}</span></p>}
      </td>
      <td data-label="You get">
        <ul className="tl-cells">
          {w.get.map((c) => (
            <CellLine key={c.playerId} c={c} name={nameOf(c.playerId)} />
          ))}
        </ul>
        {w.getTotal != null && <p className="tl-sub small">Get total <span className="mono">{num(w.getTotal)}</span></p>}
        {lockNone && (
          <p className="tl-sub small muted" title={w.lockDataReason ?? undefined}>
            {w.lockDataReason ?? 'No lock data this week.'}
          </p>
        )}
      </td>
      <td className="tl-num" data-label="Net">
        {w.net != null && (
          <span className={`tl-net mono ${w.net > 0 ? 'tl-up' : w.net < 0 ? 'tl-down' : ''}`}>{signed(w.net)}</span>
        )}
      </td>
      <td className="tl-num" data-label="Running">
        {w.running != null && <span className="mono">{signed(w.running)}</span>}
      </td>
    </tr>
    {(w.scoreMismatch || w.mine?.correctedTotal != null || w.enteredIgnored.length > 0) && (
      <tr className="tl-mismatch-row">
        <td colSpan={5} className="tl-mismatch small">
          <ScoreNote s={w.mine} lockInLeague={r.lockInLeague} />
          <ScoreNote s={w.partner} lockInLeague={r.lockInLeague} />
          {w.enteredElsewhere.map((n) => (
            <EnteredNoteLine key={`e${n.playerId}`} kind="elsewhere" n={n} leagueId={leagueId} week={w.week} onChanged={onLockChanged} />
          ))}
          {w.enteredIgnored.map((n) => (
            <EnteredNoteLine key={`i${n.playerId}`} kind="ignored" n={n} leagueId={leagueId} week={w.week} onChanged={onLockChanged} />
          ))}
        </td>
      </tr>
    )}
    </>
  )
}

/**
 * The week note, one of three wordings (lock-entry addendum). Entered locks on my side: my corrected total
 * against the official one. Nothing entered and the feed disagrees with the official score: the feed's sum, the
 * official score, and (in a lock-in league) the hint that a lock is probably wrong. Agreement says nothing.
 */
function ScoreNote({ s, lockInLeague }: { s: TradeLabScore | null; lockInLeague: boolean }) {
  if (!s) return null
  const src = s.scoreSource === 'FEED' ? 'official' : SOURCE_WORDS[s.scoreSource]
  if (s.correctedTotal != null) {
    const off = s.officialTotal == null ? null : Math.abs(s.correctedTotal - s.officialTotal)
    return (
      <span className="tl-mm">
        With your entered locks, your week adds to <span className="mono">{num(s.correctedTotal)}</span>
        {s.officialTotal == null ? (
          <>; no official score stored for this week to check against. </>
        ) : (
          <>
            ; {src} is <span className="mono">{num(s.officialTotal)}</span>{' '}
            {off != null && off < 0.01 ? <strong className="tl-match">✓ matches</strong> : <strong className="tl-off-by">off by {num(off ?? 0)}</strong>}
            .{' '}
          </>
        )}
      </span>
    )
  }
  if (s.officialTotal == null || Math.abs(s.feedTotal - s.officialTotal) < 0.01) return null
  return (
    <span className="tl-mm">
      Sleeper’s player credits for {s.teamName} add to <span className="mono">{num(s.feedTotal)}</span>; the {src} score is{' '}
      <span className="mono">{num(s.officialTotal)}</span>.{lockInLeague ? ' Some locks below are probably wrong.' : ''}{' '}
    </span>
  )
}

/**
 * One entry the rows cannot show: either it counts in the corrected total although the player is on no row of
 * this trade, or it was dropped because its game no longer matches. Either way it can be cleared from here.
 */
function EnteredNoteLine({
  kind, n, leagueId, week, onChanged,
}: {
  kind: 'elsewhere' | 'ignored'
  n: TradeLabEnteredElsewhere | TradeLabEnteredIgnored
  leagueId: string
  week: number
  onChanged: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const clear = () => {
    setBusy(true)
    setErr(null)
    deleteTradeLabLock(leagueId, { week, playerId: n.playerId })
      .then(() => onChanged())
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }
  return (
    <span className="tl-mm tl-entry-note">
      {kind === 'elsewhere' && 'points' in n ? (
        <>Also counted: your entered lock for {n.name} (<span className="mono">{num(n.points)}</span>). </>
      ) : 'gameDate' in n ? (
        <>Ignored: your entered lock for {n.name} on {shortDay(n.gameDate)} no longer matches one of his games. </>
      ) : null}
      <button type="button" className="action-button tl-fix" disabled={busy} onClick={clear}>Use Sleeper’s</button>
      {err && <span className="tl-error small" role="alert"> {err}</span>}{' '}
    </span>
  )
}

/** "you entered" and what Sleeper's feed had, in words, beside an entered row. */
function EnteredTags({ points, feedPoints }: { points: number; feedPoints: number | null }) {
  // The entry can be the game the feed already credited; then there is nothing to contrast with.
  const differs = feedPoints != null && Math.abs(feedPoints - points) >= 0.005
  return (
    <>
      <span className="tl-flag tl-entered">you entered</span>
      {differs && <span className="tl-flag">Sleeper had {num(feedPoints)}</span>}
    </>
  )
}

/**
 * "Fix lock" on one of MY rows: pick the game that was really credited, save it, and the check re-runs. The
 * roster is never sent; the server uses the caller's own. An error from the save shows inline.
 */
function FixLock({
  leagueId, week, playerId, points, entered, lock, games, onChanged,
}: {
  leagueId: string
  week: number
  playerId: string
  points: number
  entered: boolean
  lock: TradeLabCell['lock']
  games: TradeLabGame[] | null
  onChanged: () => void
}) {
  const [open, setOpen] = useState(false)
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!games || games.length === 0) return null

  const start = () => {
    setPick(startingGame(games, points, entered, lock?.gameDate ?? null))
    setErr(null)
    setOpen(true)
  }
  const act = (call: () => Promise<void>) => {
    setBusy(true)
    setErr(null)
    call()
      .then(() => {
        setOpen(false)
        onChanged()
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }

  if (!open) {
    return (
      <span className="tl-fixrow">
        <button type="button" className="action-button tl-fix" onClick={start}>Fix lock</button>
      </span>
    )
  }
  return (
    <span className="tl-fixrow tl-fixing">
      <label className="tl-fixlabel">
        <span className="muted small">Game that was credited</span>
        <select value={pick} disabled={busy} onChange={(e) => setPick(e.target.value)}>
          {games.map((g, i) => (
            <option key={g.date} value={g.date}>{gameOptionText(g, i === games.length - 1)}</option>
          ))}
        </select>
      </label>
      <span className="tl-fixbtns">
        <button
          type="button"
          className="action-button tl-fix"
          disabled={busy || pick === ''}
          onClick={() => act(() => putTradeLabLock(leagueId, { week, playerId, gameDate: pick }))}
        >
          Save
        </button>
        {entered && (
          <button
            type="button"
            className="action-button tl-fix"
            disabled={busy}
            onClick={() => act(() => deleteTradeLabLock(leagueId, { week, playerId }))}
          >
            Use Sleeper’s
          </button>
        )}
        <button type="button" className="action-button tl-fix" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      </span>
      {err && <span className="tl-error small" role="alert">{err}</span>}
    </span>
  )
}

function CellLine({
  c, name, fix,
}: {
  c: TradeLabCell
  name: string
  /** Set on my give cells only; the partner's cells carry no games and get no button. */
  fix?: { leagueId: string; week: number; onChanged: () => void }
}) {
  const tags: string[] = []
  for (const f of c.flags) {
    if (f === 'OTHER_TEAM') tags.push(c.heldBy ? `on ${c.heldBy.teamName}` : FLAG_TEXT[f])
    else if (f === 'SAT_CREDITED_GAME' && c.gamesPlayed != null)
      tags.push(`played ${c.gamesPlayed} ${c.gamesPlayed === 1 ? 'game' : 'games'}, credited 0`)
    else if ((f === 'ALREADY_YOURS' || f === 'ALREADY_THEIRS') && c.heldPoints != null)
      tags.push(`${FLAG_TEXT[f]} (credit ${num(c.heldPoints)})`)
    else tags.push(FLAG_TEXT[f])
  }
  return (
    <li className="tl-cell">
      <span className="tl-who">{name}</span>
      <span className="tl-pts mono">{num(c.points)}</span>
      {(tags.length > 0 || c.lock || c.entered) && (
        <span className="tl-tags">
          {tags.map((t) => (
            <span key={t} className="tl-flag">{t}</span>
          ))}
          {c.lock && <span className="tl-lock">{lockText(c.lock)}</span>}
          {c.entered && <EnteredTags points={c.points} feedPoints={c.feedPoints} />}
        </span>
      )}
      {fix && (
        <FixLock
          leagueId={fix.leagueId}
          week={fix.week}
          playerId={c.playerId}
          points={c.points}
          entered={c.entered}
          lock={c.lock}
          games={c.games}
          onChanged={fix.onChanged}
        />
      )}
    </li>
  )
}
