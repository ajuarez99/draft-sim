import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import PageHeader from '../components/PageHeader'
import KalshiTimeline, { buildGroups } from '../components/KalshiTimeline'
import { teamLogoSrc } from '../components/PlayerFace'
import KalshiPriceChart, { defaultMarket } from '../components/KalshiPriceChart'
import {
  deleteKalshiNews,
  getKalshiContext,
  getKalshiGames,
  getKalshiHoldPath,
  getKalshiNews,
  getKalshiOfficialReport,
  getKalshiReport,
  getKalshiSettlements,
  getKalshiStatus,
  logKalshiNews,
  setKalshiDetector,
  setKalshiPoller,
  type KalshiContext,
  type KalshiGame,
  type KalshiHoldPath,
  type KalshiLogged,
  type KalshiMarketRow,
  type KalshiNews,
  type KalshiOfficialReport,
  type KalshiReport,
  type KalshiSettlement,
  type KalshiStatus,
} from '../api'
import { REACTIONS, eventBet, heldHero, holdCurve, nightBets, pnlKind, reactionText, runningTotal, tickersToSettle, type EventBet } from '../kalshiBets'
import KalshiMoneyChart, { signedMoney } from '../components/KalshiMoneyChart'
import { AdminTokenRequiredError } from '../apiError'
import { readToken, writeToken } from '../adminToken'
import {
  ET,
  cents,
  RESULT_BADGE,
  clock,
  clockShort,
  busyMark,
  dataState,
  eventDirection,
  listCategory,
  kalshiNowMs,
  money,
  nightKey,
  nightLabel,
  noteFacts,
  qty,
  reasonFor,
  anchorOpenUntil,
  repeatAnchors,
  resultKind,
  subjectOf,
  visibleEventIds,
  type EventView,
  type ListCategory,
  type Reason,
  type ResultKind,
} from '../kalshiNight'

/**
 * Kalshi stale-prop watcher (claude/kalshi-stale-watch.md). Unlisted like /admin/usage; the backend's admin token is
 * the gate. Read-only against Kalshi: it logs news times and measures how long NBA player props kept their pre-news
 * quote and how much traded at it. It never places an order.
 *
 * Layout: the what-if bet answer for one night first (the question the page exists for), then the logged news (one row
 * per event with its bet, the report opening inside its row), then the two watchers, then the caveats folded away.
 */

const SERIES_NAME: Record<string, string> = {
  KXNBAPTS: 'Points',
  KXNBAREB: 'Rebounds',
  KXNBAAST: 'Assists',
  KXNBA3PT: 'Threes',
  KXNBAPRA: 'Pts+Reb+Ast',
  KXNBASTL: 'Steals',
  KXNBABLK: 'Blocks',
}

const quote = (bid: number | null, ask: number | null) => `${cents(bid)} / ${cents(ask)}`

function when(iso: string | null): string {
  if (!iso) return '–'
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    timeZone: ET,
  })
}

const dayKey = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: ET })

/** A time of day when it is today (Eastern), the full date otherwise. */
function short(iso: string | null): string {
  if (!iso) return '–'
  return dayKey(iso) === dayKey(new Date().toISOString()) ? clock(iso) : when(iso)
}

function delayText(r: KalshiMarketRow): string {
  if (r.delayHighSeconds == null) return 'no move in window'
  if (r.pulled) return r.resolution === 'seconds' ? `pulled at ${r.delayHighSeconds} s` : `pulled ${r.delayLowSeconds}–${r.delayHighSeconds} s`
  if (r.resolution === 'seconds') return `${r.delayHighSeconds} s`
  return `${r.delayLowSeconds}–${r.delayHighSeconds} s`
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong.'
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Money with an explicit sign, so a win reads as a win: "+$12.40", "−$3.10". */
const signed = (v: number) => (v > 0.004 ? `+${money(v)}` : money(v))

/** "5919" -> "about 99 min"; small offsets stay in seconds. */
const offsetText = (secs: number) => {
  const a = Math.abs(secs)
  return a < 120 ? `${a} s` : `about ${Math.round(a / 60)} min`
}

// ---- Caveats ---------------------------------------------------------------------------------

function Caveats({ status }: { status: KalshiStatus }) {
  const off = status.kalshiClockOffsetSeconds
  return (
    <details className="panel kx-caveats kx-more">
      <summary>How to read this</summary>
      <h3>Timing</h3>
      <ul>
        <li>
          Without the poller, timing comes from Kalshi&rsquo;s 1-minute candles, so a delay is a range (&ldquo;100–160
          s&rdquo;), not a point. If a move falls in the minute that contains the news time, it may have happened before the
          news. Those rows are marked.
        </li>
        <li>
          With the poller running across the news time, timing comes from its own quotes and is exact to the poll interval set
          at the time (now {status.poller.intervalSeconds} s).
        </li>
        <li>
          All times come from Kalshi&rsquo;s clock, not this computer&rsquo;s.
          {off != null && Math.abs(off) >= 5
            ? ` The server's own clock is ${offsetText(off)} ${off > 0 ? 'behind' : 'ahead of'} Kalshi's, so it is worth fixing, but the numbers here already allow for it.`
            : ''}
        </li>
        <li>Times are US Eastern.</li>
        <li>News logged while a game is live measures game flow as much as the news: every prop reprices on scoring.</li>
      </ul>
      <h3>Why it moved</h3>
      <ul>
        <li>
          Kalshi never says why a price moved. The reason line is ESPN&rsquo;s current injury list or a matching ESPN headline when
          there is one, otherwise a guess from which way the prices went. ESPN often posts after the market moves.
        </li>
        <li>
          ESPN&rsquo;s injury list is read now, not as it stood at the time of the move, so an entry counts only when its own
          posted time is from a day before the move to six hours after it. ESPN&rsquo;s news feed only covers about the last day
          and a half, so older nights rarely get a headline.
        </li>
      </ul>
      <h3>What counts</h3>
      <ul>
        <li>
          &ldquo;Moved&rdquo; means bid or ask changed by at least the threshold. The {cents(status.defaultThreshold)} default
          came from the original script and is arbitrary.
        </li>
        <li>
          &ldquo;Pulled&rdquo; means the first change was a side of the old quote disappearing (its owner cancelled) rather than a
          new price. Kalshi shows an empty side as 0¢ bid or 100¢ ask; those are treated as no quote, never as a price.
        </li>
        <li>Matching uses the player&rsquo;s team from the market ticker, not both teams in the game.</li>
      </ul>
      <h3>Fills and money</h3>
      <ul>
        <li>
          A fill at the old price is a taker trade within {cents(status.staleTolerance)} of the pre-news quote, on the side the
          taker hit: YES bought at the old ask, or YES sold at the old bid. Every other trade in the window is counted only in
          &ldquo;traded&rdquo;.
        </li>
        <li>
          Edge is an estimate before fees: how far the post-move midpoint ended up from each fill at the old price, in the
          taker&rsquo;s favour. It can be negative. Fee is {status.takerFeeRate} × p × (1 − p) per contract, a figure from the
          handoff that has not been checked against Kalshi&rsquo;s fee schedule.
        </li>
        <li>Fills, edge and fee are counted only for markets that moved. A market that never moved had no stale quote.</li>
        <li>
          Edge uses the midpoint right after the first move, so it understates a move that kept going. It needs both sides
          quoted after the move, otherwise it shows &ldquo;unknown&rdquo;.
        </li>
      </ul>
      <h3>Scope</h3>
      <ul>
        <li>Read-only. This page reads Kalshi&rsquo;s public market data. It never places, cancels or prices an order.</li>
      </ul>
    </details>
  )
}

// ---- Status strip ----------------------------------------------------------------------------

/** ARBITRARY: hand-set. A failure this old is not a blip; one ESPN backoff step is 30 s. */
const DETECTOR_ALERT_MS = 2 * 60_000

function minutesText(ms: number): string {
  const m = Math.round(ms / 60_000)
  if (m < 60) return plural(m, 'minute', 'minutes')
  const h = Math.round(m / 60)
  return h < 48 ? plural(h, 'hour', 'hours') : plural(Math.round(h / 24), 'day', 'days')
}

/**
 * Top-of-page alarm for a detector that is on but not working. Prod's detector failed every check from about Dec 3 to
 * Dec 7, 2026 (ESPN answered 403) and the only sign was one line in the watcher panel, below the whole event list.
 */
export function DetectorAlert({ status, nowMs }: { status: KalshiStatus; nowMs: number }) {
  const d = status.detector
  if (!d.running || !d.failingSince) return null
  const failingMs = nowMs - new Date(d.failingSince).getTime()
  if (failingMs < DETECTOR_ALERT_MS) return null
  return (
    <div className="kx-alert" role="alert">
      <strong>Automatic news has not worked for {minutesText(failingMs)}.</strong> No news is being logged.{' '}
      {d.lastOkAt ? `Last good check ${short(d.lastOkAt)}.` : 'No check has worked since the server started.'}{' '}
      {plural(d.failedChecks, 'failed check', 'failed checks')}, latest error: {d.lastError}
    </div>
  )
}

function Detector({ token, status, onChange }: { token: string; status: KalshiStatus; onChange: () => void }) {
  const d = status.detector
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function toggle() {
    setBusy(true)
    setError(null)
    try {
      await setKalshiDetector(token, !d.running)
      onChange()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const failed = d.lastError != null
  const pill = failed ? 'Check failed' : d.running ? 'Watching' : 'Paused'
  return (
    <div className={`kx-half${failed ? ' is-error' : ''}`} role="group" aria-labelledby="kx-det-h">
      <div className="panel-head">
        <h2 id="kx-det-h">Automatic news</h2>
        <span className={`kx-pill kx-state${failed ? ' kx-pill-err' : d.running ? ' kx-pill-on' : ''}`}>{pill}</span>
      </div>
      <ul className="kx-lines">
        <li>
          {d.preGameGames.length === 0
            ? 'No games before tip-off right now, so nothing to watch.'
            : `Watching ${d.preGameGames.join(', ')}`}
        </li>
        <li className="muted">
          {qty(d.marketsWatched)} markets watched ·{' '}
          {failed ? `last good check ${d.lastOkAt ? short(d.lastOkAt) : 'none since restart'}` : `last check ${short(d.lastTickAt)}`}
        </li>
        <li className="muted">
          {plural(d.detections, 'detection', 'detections')} since restart{d.lastDetectionAt ? `, last ${short(d.lastDetectionAt)}` : ''}
        </li>
        {failed && <li className="kx-warn">Last check failed: {d.lastError}</li>}
        {d.unmatchedKalshiTeams.length > 0 && (
          <li className="kx-warn">
            Not watched because ESPN has no matching game (check the team-code mapping): {d.unmatchedKalshiTeams.join(', ')}
          </li>
        )}
      </ul>
      <div className="kx-row">
        <button type="button" className="action-button" disabled={busy} onClick={toggle}>
          {d.running ? 'Pause' : 'Resume'}
        </button>
      </div>
      {error && <div className="error">{error}</div>}
      <details className="kx-more">
        <summary>How it decides</summary>
        <ul>
          <li>Every {d.tickSeconds} s it reads every NBA prop on Kalshi for games ESPN says haven&rsquo;t tipped off.</li>
          <li>
            It logs news when at least {d.minMarkets} of one player&rsquo;s markets, and at least {Math.round(d.minShare * 100)}% of
            them, move {Math.round(Number(d.threshold) * 100)}¢ or get pulled within {Number(d.windowSeconds)} s. The news is timed
            at the first move.
          </li>
          <li>It waits {d.cooldownMinutes} min before logging the same player again.</li>
          <li>It adds ESPN&rsquo;s injury note when ESPN has one.</li>
          <li>These thresholds are a starting guess, not tuned.</li>
        </ul>
      </details>
    </div>
  )
}

function Poller({ token, status, onChange }: { token: string; status: KalshiStatus; onChange: () => void }) {
  const p = status.poller
  const [interval, setIntervalSecs] = useState(p.intervalSeconds)
  const [maxHours, setMaxHours] = useState(6)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function toggle() {
    setBusy(true)
    setError(null)
    try {
      await setKalshiPoller(token, !p.running, interval, maxHours)
      onChange()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const failed = p.lastError != null
  const off = status.kalshiClockOffsetSeconds
  const stored =
    status.quotesStored > 0
      ? `Stored: about ${qty(status.quotesStored)} from ${when(status.firstQuoteAt)} to ${when(status.lastQuoteAt)}`
      : status.firstQuoteAt
        ? `Stored: not counted yet, from ${when(status.firstQuoteAt)} to ${when(status.lastQuoteAt)}`
        : 'Nothing stored yet'
  return (
    <div className={`kx-half${failed ? ' is-error' : ''}`} role="group" aria-labelledby="kx-poll-h">
      <div className="panel-head">
        <h2 id="kx-poll-h">Live poller</h2>
        <span className={`kx-pill kx-state${failed ? ' kx-pill-err' : p.running ? ' kx-pill-on' : ''}`}>
          {failed ? 'Poll error' : p.running ? 'Running' : 'Off'}
        </span>
      </div>
      <ul className="kx-lines">
        {p.running ? (
          <>
            <li>Turns itself off at {when(p.stopsAt)}</li>
            <li className="muted">
              {plural(p.rowsWrittenSinceStart, 'price change', 'price changes')} written this run · last poll {short(p.lastPollAt)},{' '}
              {qty(p.lastMarketCount)} markets
            </li>
          </>
        ) : (
          <>
            <li>Optional. Records every price change so delays are exact, not a one-minute range.</li>
            <li className="muted">{p.stoppedReason ? `Last stopped: ${p.stoppedReason}` : 'Not run since restart'}</li>
          </>
        )}
        {failed && <li className="kx-warn">Last poll error: {p.lastError}</li>}
        {off != null && Math.abs(off) >= 5 && (
          <li className="kx-warn">
            The server&rsquo;s clock is {offsetText(off)} {off > 0 ? 'behind' : 'ahead of'} Kalshi&rsquo;s. The numbers here already
            allow for it, but it is worth fixing.
          </li>
        )}
      </ul>
      <div className="kx-row">
        <label className="kx-field">
          Every
          <input
            type="number"
            min={5}
            max={300}
            value={interval}
            disabled={p.running}
            onChange={(e) => setIntervalSecs(Number(e.target.value))}
          />
          seconds
        </label>
        <label className="kx-field">
          for
          <input
            type="number"
            min={1}
            max={24}
            value={
              p.running && p.startedAt && p.stopsAt
                ? Math.round((Date.parse(p.stopsAt) - Date.parse(p.startedAt)) / 3_600_000)
                : maxHours
            }
            disabled={p.running}
            onChange={(e) => setMaxHours(Math.min(24, Math.max(1, Number(e.target.value))))}
          />
          hours
        </label>
        <button type="button" className="action-button" disabled={busy} onClick={toggle}>
          {p.running ? 'Stop' : 'Start'}
        </button>
      </div>
      {error && <div className="error">{error}</div>}
      <details className="kx-more">
        <summary>When to use it</summary>
        <ul>
          <li>
            Turn it on shortly before news, not all day: on the night it was built, points markets alone changed about 9 times a
            second.
          </li>
          <li>It turns itself off after the hours you set, and on every deploy or restart.</li>
          <li>Each start deletes stored changes older than {status.retentionDays} days.</li>
          <li>{stored}</li>
        </ul>
      </details>
    </div>
  )
}

// ---- Log news --------------------------------------------------------------------------------

function LogNews({ token, onLogged }: { token: string; onLogged: () => void }) {
  const [games, setGames] = useState<KalshiGame[] | null>(null)
  const [gamesError, setGamesError] = useState<string | null>(null)
  const [team, setTeam] = useState('')
  const [player, setPlayer] = useState('')
  const [note, setNote] = useState('')
  const [minutesAgo, setMinutesAgo] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [logged, setLogged] = useState<KalshiLogged | null>(null)

  useEffect(() => {
    getKalshiGames(token)
      .then(setGames)
      .catch((e) => setGamesError(errorText(e)))
  }, [token])

  async function submit(e: FormEvent) {
    e.preventDefault()
    const t = team.trim().toUpperCase()
    if (!/^[A-Z]{2,4}$/.test(t)) {
      setError('Pick a team, or type its 3-letter code.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await logKalshiNews(token, t, note.trim(), player.trim() || undefined, minutesAgo)
      setLogged(result)
      setNote('')
      setMinutesAgo(0)
      onLogged()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="kx-log" role="group" aria-label="Log news by hand">
      <p className="muted small">Saves the time and a snapshot of the team&rsquo;s open props.</p>
      {gamesError && <p className="kx-warn small">Couldn&rsquo;t load tonight&rsquo;s games: {gamesError}</p>}
      {games && games.length === 0 && <p className="muted small">No games with open points props right now.</p>}
      {games && games.length > 0 && (
        <div className="kx-games" role="group" aria-label="Team">
          {games.map((g) => (
            <div key={g.eventSuffix} className="kx-game">
              {[g.away, g.home].map((code, i) => (
                <button
                  key={code}
                  type="button"
                  className={`chip${team === code ? ' on' : ''}`}
                  aria-pressed={team === code}
                  onClick={() => setTeam(code)}
                >
                  {i === 0 ? code : `@ ${code}`}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      <form className="kx-form" onSubmit={submit}>
        <label className="kx-field">
          Team
          <input value={team} maxLength={4} onChange={(e) => setTeam(e.target.value.toUpperCase())} placeholder="DET" />
        </label>
        <label className="kx-field">
          Player (optional)
          <input value={player} maxLength={80} onChange={(e) => setPlayer(e.target.value)} placeholder="Collins" />
        </label>
        <label className="kx-field kx-grow">
          Note
          <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Reed out (wrist), per Sankofa" />
        </label>
        <label className="kx-field">
          Broke (minutes ago)
          <input type="number" min={0} max={180} value={minutesAgo} onChange={(e) => setMinutesAgo(Math.min(180, Math.max(0, Number(e.target.value))))} />
        </label>
        <button type="submit" className="action-button" disabled={busy}>
          {busy ? 'Logging…' : 'Log it'}
        </button>
      </form>
      {error && <div className="error">{error}</div>}
      {logged && (
        <div className="kx-logged">
          <p className="small">
            Logged <strong>{logged.news.team}</strong> at {clock(logged.news.ts)}. {logged.marketsStored} open{' '}
            {logged.marketsStored === 1 ? 'market' : 'markets'} saved for the report.
            {logged.props.length === 0 && ' Nothing matched the player filter.'}
          </p>
          {logged.props.length > 0 && (
            <details>
              <summary>What they quote right now ({logged.props.length})</summary>
              <div className="kx-scroll">
                <table className="us-table kx-table kx-wide">
                  <thead>
                    <tr>
                      <th scope="col">Market</th>
                      <th scope="col">Stat</th>
                      <th scope="col" className="us-num">Bid / ask</th>
                      <th scope="col" className="us-num">Size at bid / ask</th>
                      <th scope="col" className="us-num">Volume</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logged.props.map((p) => (
                      <tr key={p.ticker}>
                        <th scope="row">{p.label}</th>
                        <td className="muted kx-nowrap">{SERIES_NAME[p.series] ?? p.series}</td>
                        <td className="us-num mono">{quote(p.yesBid, p.yesAsk)}</td>
                        <td className="us-num mono">{`${qty(p.yesBidSize)} / ${qty(p.yesAskSize)}`}</td>
                        <td className="us-num mono">{qty(p.volume)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  )
}

// ---- Report ----------------------------------------------------------------------------------

type Tile = { value: string; label: string; sub?: string; warn?: boolean }

function Tiles({ tiles }: { tiles: Tile[] }) {
  return (
    <div className="kx-totals">
      {tiles.map((t) => (
        <div key={t.label}>
          <div className={`us-big mono${t.warn ? ' us-big-warn' : ''}`}>{t.value}</div>
          <div className="muted small">{t.label}</div>
          {t.sub && <div className="muted small">{t.sub}</div>}
        </div>
      ))}
    </div>
  )
}

/** Fills at the old price whose edge could not be measured: the backend sums edge over measurable rows but fee over all. */
const asymmetric = (rows: KalshiMarketRow[]) => rows.filter((r) => (r.staleContracts ?? 0) > 0 && r.edgeEstimate == null).length

function AsymmetryWarning({ n }: { n: number }) {
  if (n === 0) return null
  return (
    <p className="kx-warn small">
      {plural(n, 'market', 'markets')} had fills at the old price but no two-sided quote after the move, so their fees are in this
      total and their edge isn&rsquo;t.
    </p>
  )
}

function groupBySeries(rows: KalshiMarketRow[]): [string, KalshiMarketRow[]][] {
  const m = new Map<string, KalshiMarketRow[]>()
  for (const r of rows) {
    const list = m.get(r.series)
    if (list) list.push(r)
    else m.set(r.series, [r])
  }
  return [...m.entries()]
}

const seriesName = (s: string) => SERIES_NAME[s] ?? s

function beforeSide(v: number | null, word: 'bid' | 'ask') {
  return v == null ? `no ${word}` : cents(v)
}
function afterSide(post: number | null, pre: number | null, word: 'bid' | 'ask') {
  if (post != null) return cents(post)
  return pre != null ? 'pulled' : `no ${word}`
}

function SeriesHead({ series, count, cols }: { series: string; count: number; cols: number }) {
  return (
    <tr className="kx-series-row" role="row">
      <th colSpan={cols} scope="colgroup" className="kx-series" role="columnheader">
        {seriesName(series)} <span className="muted">{plural(count, 'market', 'markets')}</span>
      </th>
    </tr>
  )
}

function MovedTable({ rows, onChart, auto }: { rows: KalshiMarketRow[]; onChart: (ticker: string) => void; auto: boolean }) {
  // An automatic event is timed at the first price move, so its first markets always move in the news minute: the
  // "may be before the news" warning would sit on every row and say nothing.
  return (
    <div className="kx-scroll">
      <table className="us-table kx-table kx-moved" role="table">
        <thead>
          <tr role="row">
            <th scope="col" role="columnheader">Market</th>
            <th scope="col" role="columnheader">Bid / ask</th>
            <th scope="col" role="columnheader">Old quote held</th>
            <th scope="col" role="columnheader">Filled at the old price</th>
            <th scope="col" role="columnheader">Edge after fees</th>
          </tr>
        </thead>
        {groupBySeries(rows).map(([series, list]) => (
          <tbody key={series} role="rowgroup">
            <SeriesHead series={series} count={list.length} cols={5} />
            {list.map((r) => {
              const edge = r.edgeEstimate
              const fee = r.feeEstimate
              const net = edge != null ? edge - (fee ?? 0) : null
              const stale = r.staleContracts
              return (
                <tr key={r.ticker} role="row">
                  <th scope="row" role="rowheader">
                    <button type="button" className="kx-chart-link" onClick={() => onChart(r.ticker)} title="Show this market's prices on the chart">
                      {r.label}
                    </button>
                    {((r.movedInNewsMinute && !auto) || r.pulled) && (
                      <div className="kx-badges">
                        {r.movedInNewsMinute && !auto && (
                          <span className="kx-pill kx-pill-warn" title="Moved in the minute that contains the news time.">
                            May be before the news
                          </span>
                        )}
                        {r.pulled && <span className="kx-pill">Quote pulled</span>}
                      </div>
                    )}
                  </th>
                  <td className="mono" data-label="Bid / ask" role="cell">
                    <div>
                      <span className="kx-sub kx-sub-inline">before</span> {beforeSide(r.preBid, 'bid')} / {beforeSide(r.preAsk, 'ask')}
                    </div>
                    <div>
                      <span className="kx-sub kx-sub-inline">after</span> {afterSide(r.postBid, r.preBid, 'bid')} / {afterSide(r.postAsk, r.preAsk, 'ask')}
                    </div>
                  </td>
                  <td className="mono" data-label="Old quote held" role="cell">
                    {delayText(r)}
                    <span className="kx-sub">{r.resolution === 'seconds' ? 'from the poller' : 'from 1-minute candles'}</span>
                  </td>
                  <td className="mono" data-label="Filled at the old price" role="cell">
                    {r.tradedContracts == null || stale == null ? (
                      '–'
                    ) : stale > 0 ? (
                      <>
                        {qty(stale)} of {qty(r.tradedContracts)} contracts
                        <span className="kx-sub">in {r.staleTrades} of {r.trades} trades</span>
                      </>
                    ) : (
                      <>
                        none of {qty(r.tradedContracts)} contracts
                        <span className="kx-sub">{plural(r.trades, 'trade', 'trades')} in all</span>
                      </>
                    )}
                  </td>
                  <td className="mono" data-label="Edge after fees" role="cell">
                    {stale === 0 ? (
                      <span className="muted">no fills</span>
                    ) : net != null ? (
                      <>
                        <span className={net < 0 ? 'kx-neg' : undefined}>{money(net)}</span>
                        <span className="kx-sub">{`edge ${money(edge)}, fee ${money(fee)}`}</span>
                      </>
                    ) : fee != null ? (
                      <>
                        unknown
                        <span className="kx-sub">{`fee ${money(fee)}; no two-sided quote after the move`}</span>
                      </>
                    ) : (
                      '–'
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        ))}
      </table>
    </div>
  )
}

function QuietTable({ rows }: { rows: KalshiMarketRow[] }) {
  return (
    <div className="kx-scroll">
      <table className="us-table kx-table">
        <thead>
          <tr>
            <th scope="col">Market</th>
            <th scope="col">Bid / ask before</th>
          </tr>
        </thead>
        {groupBySeries(rows).map(([series, list]) => (
          <tbody key={series}>
            <SeriesHead series={series} count={list.length} cols={2} />
            {list.map((r) => (
              <tr key={r.ticker}>
                <th scope="row">{r.label}</th>
                <td className="mono">{`${beforeSide(r.preBid, 'bid')} / ${beforeSide(r.preAsk, 'ask')}`}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <p className="muted small">
        Trades aren't read for lines that didn't move: nothing is worked out from them, and skipping them makes the report
        about twice as fast.
      </p>
    </div>
  )
}

function ReasonLine({ reason }: { reason: Reason }) {
  return (
    <p className={`kx-reason${reason.muted ? ' is-none' : ''}`}>
      {reason.link ? (
        <a href={reason.link} target="_blank" rel="noreferrer">
          {reason.text}
        </a>
      ) : (
        reason.text
      )}
      {reason.tag && <span className="kx-reason-tag">{reason.tag}</span>}
    </p>
  )
}

/** Why a bet is "waiting", for a tooltip and for a screen reader (a title alone is neither on touch nor on a keyboard). */
const WAITING_WHY = "Kalshi hasn't settled every line yet"

/** The ticket's slip: labelled values, like the top of a bet slip. */
function Slip({ bet, reaction, auto }: { bet: EventBet; reaction: number; auto: boolean }) {
  const side = bet.side?.toUpperCase() ?? ''
  const allSettled = bet.linesSettled === bet.lines.length
  const item = (label: string, value: ReactNode, key: string) => (
    <div className="kx-slip-item" key={key}>
      <dt>{label}</dt>
      <dd className="mono">{value}</dd>
    </div>
  )
  const tone = (v: number) => {
    const k = pnlKind(v)
    return k === 'lost' ? 'kx-neg' : k === 'won' ? 'kx-pos' : undefined
  }
  return (
    <dl className="kx-slip">
      {/* Neutral for YES and NO alike: green means "won" and nothing else. */}
      {item('Side', <span className="kx-pill">{side}</span>, 'side')}
      {item('Stake', money(bet.staked), 'stake')}
      {item('Bought', `${reactionText(reaction)} after ${auto ? 'the first move' : 'the news'}`, 'in')}
      {bet.heldPnl != null && allSettled && item('Returned', money(bet.staked + bet.heldPnl), 'ret')}
      {item(
        'Profit if held',
        bet.heldPnl == null ? (
          'not settled yet'
        ) : allSettled ? (
          <span className={tone(bet.heldPnl)}>{signed(bet.heldPnl)}</span>
        ) : (
          // Part of a bet is not a result: no win or loss colour until every line has settled.
          <span className="muted">{partialText(bet)}</span>
        ),
        'held',
      )}
    </dl>
  )
}

/** What a part-settled bet has made so far, said as such: "So far, 2 of 5 lines settled: +$12.00". */
const partialText = (b: EventBet) => `So far, ${b.linesSettled} of ${b.lines.length} lines settled: ${signed(b.heldPnl ?? 0)}`

/** A line's result, as a word: Hit, Missed, DNP (the player didn't play, so Kalshi paid a fair price) or Pending. Not "Won"/"Lost": a Won bet can hold Missed lines. */
function LegBadge({ line, side }: { line: EventBet['lines'][number]; side: EventBet['side'] }) {
  if (line.heldPnl == null || line.result == null) return <span className="kx-pill kx-leg">Pending</span>
  if (line.result === 'scalar') return <span className="kx-pill kx-leg">DNP</span>
  return line.result === side ? <span className="kx-pill kx-pill-on kx-leg">Hit</span> : <span className="kx-pill kx-pill-loss kx-leg">Missed</span>
}

/** The word for how a line settled: the side that won, or a fair price when the player didn't play. */
const settledWord = (result: string | null) => (result === 'scalar' ? 'at a fair price' : result ? result.toUpperCase() : 'not settled')

/**
 * The held bet's money over time (claude/kalshi-hold-to-settlement.md): what it was worth each minute from the buy until
 * Kalshi settled it. The prices are read the first time the bet is opened; the line table is the fallback under it.
 */
function HoldGraph({
  bet,
  hold,
  entryAtMs,
  onLoad,
}: {
  bet: EventBet
  hold: HoldEntry | undefined
  entryAtMs: number
  onLoad: () => void
}) {
  const allSettled = bet.lines.length > 0 && bet.linesSettled === bet.lines.length
  // Read once when the bet is first opened; read again only when it was read while open and has since settled.
  useEffect(() => {
    if (!hold || (!hold.loading && !hold.error && !hold.final && allSettled)) onLoad()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onLoad is a fresh closure each render; the gate is the entry
  }, [hold === undefined, allSettled])
  if (!hold || (hold.loading && !hold.path)) return <p className="muted small kx-mc-state">Reading the prices until settlement…</p>
  if (hold.error && !hold.path) {
    return (
      <div className="kx-mc-state">
        <div className="error">{hold.error}</div>
        <button type="button" className="action-button" onClick={onLoad}>
          Try again
        </button>
      </div>
    )
  }
  if (!hold.path) return null
  const curve = holdCurve(bet, hold.path, entryAtMs)
  if (curve.points.length < 2) return <p className="muted small kx-mc-state">No prices to draw yet. They come in as Kalshi quotes the lines.</p>
  const pts = curve.points
  const end = pts[pts.length - 1].v
  const settledBy = (t: number) => curve.settledAtBuy + curve.settles.filter((m) => m.t <= t).length
  const at = (t: number) => clockShort(new Date(t).toISOString())
  const marks = curve.settles.map((m) => ({
    t: m.t,
    v: m.v,
    text: `${at(m.t)} · ${m.label} settled ${settledWord(m.result)} · ${signedMoney(m.v)} so far`,
  }))
  const notes = [
    curve.settledBeforeBuy
      ? 'Every line had settled before the buy, so there was no ride: this is the result.'
      : curve.settled
        ? ''
        : `${bet.lines.length - bet.linesSettled} of ${bet.lines.length} lines haven't settled, so it stops at the last price read.`,
    curve.linesWithoutPrices > 0 ? 'Lines with no price yet count at what you paid until one appears.' : '',
    curve.pulledMinutes > 0
      ? `${plural(curve.pulledMinutes, 'minute', 'minutes')} when most of the stake had no quote to sell into ${curve.pulledMinutes === 1 ? 'is' : 'are'} left as a gap. A few pulled lines are valued at their last price.`
      : '',
    hold.error ? `Couldn't refresh the prices: ${hold.error}.` : '',
  ].filter(Boolean)
  return (
    <>
      <KalshiMoneyChart
        title="Profit or loss if held, by time"
        points={pts}
        marks={marks}
        startText="bought"
        gaps={curve.gaps}
        endWord={curve.settled ? 'Ends at' : 'So far'}
        tip={(p) =>
          `${at(p.t)} · ${signedMoney(p.v)} so far · ${settledBy(p.t)} of ${bet.lines.length} lines settled` +
          (p.stale ? ` · ${p.stale.pulled} of ${p.stale.of} lines had no quote, valued at their last price` : '')
        }
        ariaLabel={`Profit or loss if held, from the buy at ${at(pts[0].t)} to ${curve.settled ? 'settlement' : 'the last price read'} at ${at(pts[pts.length - 1].t)}. ${curve.settled ? 'Ends at' : 'Stands at'} ${signedMoney(end)}. The lines are listed below.`}
      />
      <p className="muted small kx-mc-cap">
        {"Each minute shows what you'd have made or lost if you sold then, after the buying fee. It ends at Kalshi's payout."}
        {notes.length > 0 && ` ${notes.join(' ')}`}
      </p>
    </>
  )
}

function BetTable({
  bet,
  report,
  stake,
  reaction,
  head: H,
  hold,
  onLoadHold,
}: {
  bet: EventBet
  report: KalshiReport
  stake: number
  reaction: number
  head: Head
  hold: HoldEntry | undefined
  onLoadHold: () => void
}) {
  if (bet.skipped) return <p className="muted small kx-bet-none">{`No bet: ${bet.skipped}.`}</p>
  if (!bet.side) {
    return (
      <p className="muted small kx-bet-none">
        No bet: the lines that moved didn&rsquo;t agree ({bet.up} up, {bet.down} down), so the prices didn&rsquo;t point one way.
      </p>
    )
  }
  const side = bet.side.toUpperCase()
  const entryAtMs = Date.parse(report.news.ts) + reaction * 1000
  return (
    <div className="kx-bet">
      {bet.lines.length > 0 && <Slip bet={bet} reaction={reaction} auto={report.news.source === 'auto'} />}
      {bet.lines.length > 0 && <HoldGraph bet={bet} hold={hold} entryAtMs={entryAtMs} onLoad={onLoadHold} />}
      {(bet.noOffer > 0 || bet.noEntry > 0) && (
        <p className="muted small">
          {bet.noOffer > 0 && `${plural(bet.noOffer, 'line', 'lines')} had nothing to buy at that moment. `}
          {bet.noEntry > 0 &&
            (reaction > report.windowMinutes * 60
              ? `The report's ${report.windowMinutes} min window ends before ${reactionText(reaction)}, so ${plural(bet.noEntry, 'line has', 'lines have')} no price then. `
              : `${plural(bet.noEntry, 'line has', 'lines have')} no price for that moment yet. `)}
        </p>
      )}
      {bet.lines.length > 0 && (
        <details className="kx-mc-table">
          <summary className="small">{`Show the ${plural(bet.lines.length, 'line', 'lines')}`}</summary>
          <H className="kx-group">{`Lines, ${money(stake)} split evenly`}</H>
          <div className="kx-scroll">
            <table className="us-table kx-table kx-bet-table">
              <caption className="visually-hidden">The bet's lines and how each settled</caption>
              <thead>
                <tr>
                  <th scope="col">Line</th>
                  <th scope="col" className="us-num">Entry</th>
                  <th scope="col" className="us-num">Settled</th>
                </tr>
              </thead>
              <tbody>
                {bet.lines.map((l) => (
                  <tr key={l.ticker}>
                    <th scope="row">
                      {l.label} <span className="muted small">{seriesName(l.series)}</span>
                    </th>
                    <td className="us-num mono">
                      {`${money(l.stake)} at ${cents(l.price)}`}
                      <span className="kx-sub">{`${qty(l.contracts)} ${side}${l.exact ? '' : ', worst price that minute'}`}</span>
                    </td>
                    <td className="us-num mono">
                      <LegBadge line={l} side={bet.side} />
                      {l.heldPnl == null ? (
                        <span className="muted">not settled yet</span>
                      ) : (
                        <>
                          <span className={l.heldPnl < 0 ? 'kx-neg' : 'kx-pos'}>{signed(l.heldPnl)}</span>
                          <span className="kx-sub">
                            {l.result === 'scalar' ? `didn't play: paid a fair ${cents(l.settledAt)}` : `paid ${cents(l.settledAt)}`}
                            {l.settledAtMs != null && ` · ${clockShort(new Date(l.settledAtMs).toISOString())}`}
                          </span>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Bet total</th>
                  <td className="us-num mono">{money(bet.staked)}</td>
                  <td className="us-num mono">
                    {bet.heldPnl == null ? (
                      '–'
                    ) : bet.linesSettled < bet.lines.length ? (
                      <span className="muted">{partialText(bet)}</span>
                    ) : (
                      <span className={pnlKind(bet.heldPnl) === 'lost' ? 'kx-neg' : pnlKind(bet.heldPnl) === 'won' ? 'kx-pos' : undefined}>{signed(bet.heldPnl)}</span>
                    )}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </details>
      )}
    </div>
  )
}

function ReportView({
  report,
  token,
  reason,
  bet,
  stake,
  reaction,
  head: H,
  hold,
  onLoadHold,
}: {
  report: KalshiReport
  token: string
  reason: Reason
  bet: EventBet | null
  stake: number
  reaction: number
  head: Head
  hold: HoldEntry | undefined
  onLoadHold: () => void
}) {
  const s = report.summary
  const [picked, setPicked] = useState<string | null>(null)
  const chartRef = useRef<HTMLDivElement>(null)
  const net = s.edgeEstimate - s.feeEstimate
  const thr = cents(report.threshold)
  const moved = report.rows.filter((r) => !r.problem && r.delayHighSeconds != null)
  const unread = report.rows.filter((r) => r.problem)
  const quiet = report.rows.filter((r) => !r.problem && r.delayHighSeconds == null)
  const noQuote = s.marketsChecked - s.marketsWithQuote
  const selected = picked && moved.some((r) => r.ticker === picked) ? picked : defaultMarket(moved)
  function chartMarket(ticker: string) {
    setPicked(ticker)
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    chartRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' })
  }
  return (
    <div className="kx-report">
      <ReasonLine reason={reason} />
      {bet && <BetTable bet={bet} report={report} stake={stake} reaction={reaction} head={H} hold={hold} onLoadHold={onLoadHold} />}
      <H className="kx-group">How the prices moved</H>
      <p className="muted small kx-report-line">
        {`Built ${clock(report.builtAt)}${report.windowClosed ? '' : ', while the window was still open'}.`}
        {report.news.source === 'auto' &&
          ' Auto event: timed at the first price move, so the first markets always move in the news minute.'}
      </p>
      {report.marketsFromNow && (
        <p className="kx-warn small">
          No markets were saved when this was logged, so these are the team&rsquo;s markets open now. They may be a different
          game.
        </p>
      )}
      {/* The row above already shows the four headline numbers; this line adds only what they leave out. */}
      <p className="muted small kx-report-line">
        {`${s.marketsMoved} of ${s.marketsWithQuote} quoted markets moved ${thr} or more within ${report.windowMinutes} min`}
        {noQuote > 0 ? ` (${s.marketsChecked} checked, ${noQuote} had no quote before the news)` : ''}
        {`. Edge ${money(s.edgeEstimate)} minus fees ${money(s.feeEstimate)} = `}
        <span className={net < 0 ? 'kx-neg' : undefined}>{money(net)}</span>, an estimate.
      </p>
      <AsymmetryWarning n={asymmetric(report.rows)} />
      {!report.windowClosed && (
        <p className="kx-warn small">The window is still open, so these numbers can still change. Run it again later.</p>
      )}
      {report.marketsSkippedByCap > 0 && (
        <p className="kx-warn small">{report.marketsSkippedByCap} markets were left out to cap Kalshi calls. Add a player to narrow it.</p>
      )}
      {report.rows.length === 0 ? (
        <p className="us-empty muted small">No markets matched. Kalshi lists a prop only while the player isn&rsquo;t Out or Doubtful.</p>
      ) : (
        <>
          {moved.length > 0 && (
            <div ref={chartRef}>
              <KalshiPriceChart token={token} newsId={report.news.id} report={report} rows={moved} selected={selected} onSelect={setPicked} />
            </div>
          )}
          {moved.length > 0 ? <MovedTable rows={moved} onChart={chartMarket} auto={report.news.source === 'auto'} /> : <p className="muted small">No market moved {thr} or more.</p>}
          {unread.length > 0 && (
            <>
              <H className="kx-group">Couldn&rsquo;t read</H>
              {unread.map((r) => (
                <p key={r.ticker} className="kx-unread">
                  <strong>{r.label}</strong> <span className="muted">{seriesName(r.series)}</span>
                  <span className="kx-warn small"> {r.problem}</span>
                </p>
              ))}
            </>
          )}
          {quiet.length > 0 && (
            <details className="kx-dim-details">
              <summary>
                Didn&rsquo;t move by {thr} or more ({plural(quiet.length, 'market', 'markets')})
              </summary>
              <QuietTable rows={quiet} />
            </details>
          )}
        </>
      )}
    </div>
  )
}

// ---- Logged news -----------------------------------------------------------------------------

/** The heading level for an opened bet's sections: h4 under a game's h3, h3 when the list has no game heads. */
type Head = 'h3' | 'h4'

type Settings = { threshold: number; windowMinutes: number; allSeries: boolean }
type Entry = {
  report: KalshiReport | null
  error: string | null
  loading: boolean
  /** From the 202 polls while the server builds the report; null before the first one. */
  progress?: { marketsDone: number; marketsTotal: number } | null
}

export const holdKey = (id: number, allSeries: boolean) => `${id}|${allSeries}`

/** The backend's own cache rule: every line is finalized, so nothing in the path can change after this read (CR-04). */
export const pathIsFinal = (path: KalshiHoldPath) => path.lines.length > 0 && path.lines.every((l) => l.finalized)

/** One bet's hold path, loaded the first time the bet is opened and kept. `final`: every line was finalized when it was read. */
type HoldEntry = { path: KalshiHoldPath | null; loading: boolean; error: string | null; final: boolean }

const isCurrent = (r: KalshiReport, s: Settings) =>
  Math.round(r.threshold * 100) === Math.round(s.threshold * 100) && r.windowMinutes === s.windowMinutes && r.allSeries === s.allSeries

function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M3.5 6 8 10.5 12.5 6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** The team's logo from Sleeper's CDN. Kalshi's codes are the CDN's file names (all 30 measured); an unknown code hides the image and the text code beside it stays. */
function TeamLogo({ team }: { team: string }) {
  const [bad, setBad] = useState(false)
  if (bad) return null
  return <img className="kx-logo" src={teamLogoSrc('nba', team)} alt="" width={24} height={24} loading="lazy" onError={() => setBad(true)} />
}

/** "5 down, 2 pulled, 3 widened": the non-zero counts, in words. */
function directionText(d: { down: number; up: number; widened: number; flat: number; pulled: number }): string {
  const parts: [number, string][] = [[d.down, 'down'], [d.pulled, 'pulled'], [d.widened, 'widened'], [d.up, 'up'], [d.flat, 'flat']]
  return parts.filter(([n]) => n > 0).map(([n, w]) => `${n} ${w}`).join(', ')
}

/** The result slot of a row: a hero number, its label, the held line and a badge. One place, so every state reads the same way. */
function ResultSlot({
  kind,
  busy,
  entry,
  item,
  report,
  bet,
  current,
  onAnalyze,
}: {
  kind: ResultKind
  /** A re-run in flight or failed while the row keeps its earlier result: an extra mark beside the badge. */
  busy: 'analyzing' | 'error' | null
  entry: Entry | undefined
  item: KalshiNews
  report: KalshiReport | null
  bet: EventBet | null
  current: boolean
  onAnalyze: () => void
}) {
  const what = `${subjectOf(item) ?? 'team news'}, ${item.team}, ${clock(item.ts)}`
  const badge = RESULT_BADGE[kind]
  const pillClass = kind === 'won' ? 'kx-pill kx-pill-on' : kind === 'lost' ? 'kx-pill kx-pill-loss' : kind === 'error' ? 'kx-pill kx-pill-err' : kind === 'waiting' ? 'kx-pill kx-state' : 'kx-pill'
  const pill = badge && (
    <span className={pillClass} title={kind === 'waiting' ? WAITING_WHY : undefined}>
      {badge}
      {kind === 'waiting' && <span className="visually-hidden">{`: ${WAITING_WHY}`}</span>}
    </span>
  )
  // Neutral, not red: an old setting is not a loss. The detail is also visible text in the opened bet.
  const stale = report && !current && (
    <span
      className="kx-pill"
      title={`Ran at ${cents(report.threshold)}, ${report.windowMinutes} min${report.allSeries ? ', all stats' : ''}. Run again for current settings`}
    >
      Old settings
    </span>
  )
  const extra =
    busy === 'analyzing' ? (
      <span className="kx-pill kx-state">Reading again</span>
    ) : busy === 'error' ? (
      <span className="kx-pill kx-pill-err">{RESULT_BADGE.error}</span>
    ) : null
  if (kind === 'todo') {
    return (
      <div className="kx-result is-todo">
        <button type="button" className="action-button" onClick={onAnalyze} aria-label={`Analyze: ${what}`}>
          Analyze
        </button>
      </div>
    )
  }
  if (kind === 'analyzing') {
    const p = entry?.progress
    const has = !!p && p.marketsTotal > 0
    return (
      <div className="kx-result is-analyzing">
        <span className="kx-prog">
          <span
            className="progress"
            role="progressbar"
            aria-label={`Reading Kalshi for ${what}`}
            aria-valuemin={0}
            aria-valuemax={has ? p!.marketsTotal : 1}
            aria-valuenow={has ? p!.marketsDone : 0}
          >
            <span className="progress-bar" style={{ display: 'block', width: `${has ? (p!.marketsDone / p!.marketsTotal) * 100 : 0}%` }} />
          </span>
          <span className="muted small mono">{has ? `${p!.marketsDone} of ${p!.marketsTotal}` : 'Reading Kalshi…'}</span>
        </span>
      </div>
    )
  }
  if (kind === 'error') {
    return (
      <div className="kx-result is-todo">
        <button type="button" className="action-button" onClick={onAnalyze} aria-label={`Try again: ${what}`}>
          Try again
        </button>
        {pill}
      </div>
    )
  }
  const b = bet
  let hero = ''
  let heroTone = ''
  let heroLabel: string | null = null
  let plain = false
  if (kind === 'skipped' || kind === 'noside' || kind === 'nobuy') {
    // No bet: a muted label, not a bold word. The badge carries the state.
    plain = true
    heroLabel =
      kind === 'skipped'
        ? (b?.skipped ?? '')
        : kind === 'noside'
          ? (b?.up ?? 0) + (b?.down ?? 0) === 0
            ? 'no line moved up or down' // only widened, pulled or flat: nothing to read a side from
            : `${plural(b?.up ?? 0, 'line', 'lines')} up, ${b?.down ?? 0} down`
          : 'nothing to buy then'
  } else if (b) {
    if (kind === 'won' || kind === 'lost' || kind === 'even') {
      hero = kind === 'even' ? money(0) : signed(b.heldPnl ?? 0)
      heroTone = kind === 'won' ? ' kx-pos' : kind === 'lost' ? ' kx-neg' : ''
      heroLabel = 'held until Kalshi settled'
    } else {
      // Waiting: nothing to show but how far along it is.
      hero = '–'
      heroLabel = b.linesSettled > 0 ? `${b.linesSettled} of ${b.lines.length} lines settled` : 'settles after the game'
    }
  }
  return (
    <div className="kx-result">
      <div className="kx-hero">
        {hero && <span className={`kx-hero-v mono${heroTone}`}>{hero}</span>}
        {heroLabel && (
          <span className={`kx-hero-l${plain ? ' is-plain' : ''}`} title={heroLabel}>
            {heroLabel}
          </span>
        )}
      </div>
      <span className="kx-badges">
        {pill}
        {stale}
        {extra}
      </span>
    </div>
  )
}

export function EventRow({
  item,
  entry,
  settings,
  isNew,
  open,
  repeat,
  reason,
  hot,
  token,
  bet,
  stake,
  reaction,
  head,
  hold,
  deleteError,
  onHover,
  onToggle,
  onAnalyze,
  onLoadHold,
  onDelete,
}: {
  item: KalshiNews
  entry: Entry | undefined
  settings: Settings
  isNew: boolean
  open: boolean
  /** A repeat of an earlier event on the same player inside the window: a slim row under the first one. */
  repeat: boolean
  reason: Reason
  /** The timeline dot for this event is under the pointer. */
  hot: boolean
  token: string
  bet: EventBet | null
  stake: number
  reaction: number
  /** The heading level for the opened bet's sections. */
  head: Head
  /** The bet's prices until settlement, once read (the graph in the opened bet). */
  hold: HoldEntry | undefined
  /** A failed Delete, shown in the opened bet. It is not an analysis error and does not change the row's result. */
  deleteError: string | null
  onHover: (hovering: boolean) => void
  onToggle: () => void
  onAnalyze: () => void
  /** Reads the bet's prices until settlement (the first time it is opened). */
  onLoadHold: () => void
  onDelete: () => void
}) {
  const report = entry?.report ?? null
  const loading = entry?.loading ?? false
  const error = entry?.error ?? null
  const subject = subjectOf(item)
  const reportId = `kx-report-${item.id}`
  const current = report ? isCurrent(report, settings) : true
  const view: EventView = { report, loading, error, current }
  // The result follows the data: a kept report stays Won / Lost / No bet while a re-run is in flight or has failed.
  const kind = resultKind(dataState(view), bet)
  const busy = busyMark(view)
  const badge = RESULT_BADGE[kind]
  const s = report?.summary
  const facts = item.source === 'auto' ? noteFacts(item.note) : null
  const discRef = useRef<HTMLButtonElement>(null)
  const focusAfter = useRef(false)

  // Analyze unmounts its button; keyboard focus would fall to the page. Move it to this row's chevron once the run starts.
  useEffect(() => {
    if (focusAfter.current && loading) {
      focusAfter.current = false
      discRef.current?.focus()
    }
  }, [loading])
  const analyze = () => {
    focusAfter.current = true
    onAnalyze()
  }

  const moved = s ? `${s.marketsMoved} of ${s.marketsWithQuote} lines moved` : facts ? `${facts.moved} of ${facts.of} lines moved` : null
  const dir = facts ? eventDirection(item, report) : null
  const dirText = dir ? directionText(dir) : ''
  const timeText = clock(item.ts)
  const who = subject ?? 'Team news'
  const what = `${who}, ${item.team}, ${timeText}`
  const pnl = kind === 'won' || kind === 'lost' || kind === 'even' ? `, ${signed(bet?.heldPnl ?? 0)} held` : ''
  // A fixed name; aria-expanded carries open/closed.
  const discLabel = `Bet for ${subject ?? 'team news'}, ${item.team}, ${timeText}: ${badge ?? (kind === 'analyzing' ? 'reading' : 'not analyzed')}${pnl}`
  const showReason = !repeat && reason.kind !== 'none'

  function rowClick(e: MouseEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest('button, a, input, select, summary')) return
    onToggle()
  }

  return (
    <li
      id={`kx-event-${item.id}`}
      className={`kx-event r-${kind}${showReason ? '' : ' no-reason'}${repeat ? ' is-repeat' : ''}${open ? ' is-open' : ''}${hot ? ' is-hot' : ''}${isNew ? ' is-new' : ''}`}
      onPointerEnter={(e) => e.pointerType === 'mouse' && onHover(true)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && onHover(false)}
    >
      <div className="kx-event-row" onClick={rowClick}>
        <span className="kx-time mono">{timeText}</span>
        <div className="kx-who-cell">
          {repeat ? (
            <div className="kx-who-line">
              <span className="kx-time-inline mono">{timeText}</span>
              <span className="kx-repeat-tag">Repeat burst</span>
              {moved && <span className="kx-who-note">{moved}</span>}
            </div>
          ) : (
            <>
              <div className="kx-who-line">
                <span className="kx-time-inline mono">{timeText}</span>
                <TeamLogo team={item.team} />
                <span className="kx-team-code">{item.team}</span>
                {subject && <span className="kx-who">{subject}</span>}
                {item.source === 'auto' && (
                  <span className="kx-pill kx-pill-auto" title="Auto event: timed at the first price move">
                    Auto
                  </span>
                )}
                {isNew && <span className="kx-pill kx-pill-auto">New</span>}
                {!subject && <span className="kx-who-note">{item.note || <span className="muted">No note</span>}</span>}
              </div>
              {subject && (
                <div className="kx-who-note">
                  {facts ? (
                    <>
                      {moved}
                      {dirText && ` · ${dirText}`}
                      {facts.espn && reason.kind !== 'injury' && <span className="kx-reason-tag">{`ESPN: ${facts.espn}`}</span>}
                    </>
                  ) : (
                    item.note || 'No note'
                  )}
                </div>
              )}
            </>
          )}
        </div>
        {showReason && (
          <div className="kx-reason-cell" title={reason.tag ? `${reason.text} (${reason.tag})` : reason.text}>
            <ReasonLine reason={reason} />
          </div>
        )}
        <ResultSlot kind={kind} busy={busy} entry={entry} item={item} report={report} bet={bet} current={current} onAnalyze={analyze} />
        <button
          type="button"
          id={`kx-disc-${item.id}`}
          ref={discRef}
          className="kx-disclose"
          aria-expanded={open}
          aria-controls={open ? reportId : undefined}
          aria-label={discLabel}
          onClick={onToggle}
        >
          <Chevron />
        </button>
      </div>
      {open && (
        <div className="kx-event-report" id={reportId}>
          {loading && <p className="muted small">Pulling candles and trades for each market…</p>}
          {!loading && !report && !error && <p className="muted small">Not analyzed yet.</p>}
          {error && <div className="error">{error}</div>}
          {deleteError && (
            <div className="error" role="alert">
              {deleteError}
            </div>
          )}
          {report && !current && (
            <p className="muted small">
              {`Ran with a ${cents(report.threshold)} move threshold and a ${report.windowMinutes} min window, ${report.allSeries ? 'all stats' : 'points only'}. Run again to use the current settings.`}
            </p>
          )}
          {report && <ReportView report={report} token={token} reason={reason} bet={bet} stake={stake} reaction={reaction} head={head} hold={hold} onLoadHold={onLoadHold} />}
          <div className="kx-ticket-actions">
            <button
              type="button"
              className="action-button"
              onClick={analyze}
              disabled={loading}
              aria-label={`${loading ? 'Reading' : report ? 'Run again' : error ? 'Try again' : 'Analyze'}: ${what}`}
            >
              {loading ? 'Reading…' : report ? 'Run again' : error ? 'Try again' : 'Analyze'}
            </button>
            <button type="button" className="action-button kx-delete" onClick={onDelete} aria-label={`Delete news: ${what}`}>
              Delete
            </button>
          </div>
        </div>
      )}
    </li>
  )
}

function NewsList({ token, news, onChange, status }: { token: string; news: KalshiNews[]; onChange: () => void; status: KalshiStatus }) {
  const [settings, setSettings] = useState<Settings>({
    threshold: status.defaultThreshold,
    windowMinutes: status.defaultWindowMinutes,
    allSeries: false,
  })
  const [reports, setReports] = useState<Record<number, Entry>>({})
  const [open, setOpen] = useState<Set<number>>(new Set())
  const [logOpen, setLogOpen] = useState(() => !status.detector.running || news.length === 0)
  const [done, setDone] = useState(0)
  /** The run's own count: the ids it was started with, so the bar fills even when the night or the list changes under it. */
  const [runTotal, setRunTotal] = useState(0)
  const [busy, setBusy] = useState(false)
  const [pickedNight, setPickedNight] = useState<string | null>(null)
  const [context, setContext] = useState<KalshiContext | null>(null)
  const [contextError, setContextError] = useState<string | null>(null)
  const [official, setOfficial] = useState<KalshiOfficialReport | null>(null)
  const [officialError, setOfficialError] = useState<string | null>(null)
  const [hotId, setHotId] = useState<number | null>(null)
  const [filter, setFilter] = useState<'all' | ListCategory>('all')
  const [order, setOrder] = useState<'game' | 'newest'>('game')
  /** Rows the user acted on while a filter was on: they stay listed, with their bet open, until the filter or night changes (CR-02). */
  const [pinned, setPinned] = useState<Set<number>>(new Set())
  const [deleteErrors, setDeleteErrors] = useState<Record<number, string>>({})
  /** What the visually hidden status region says: run progress, and the result of a single Analyze. Never moves focus. */
  const [announce, setAnnounce] = useState('')
  const watchOne = useRef<number | null>(null)
  const [rowHoverId, setRowHoverId] = useState<number | null>(null)
  const [stakeText, setStakeText] = useState('100')
  const stake = Math.min(100000, Math.max(0, Number(stakeText) || 0))
  const [reaction, setReaction] = useState<number>(60)
  const [settlements, setSettlements] = useState<Record<string, KalshiSettlement>>({})
  const [settleError, setSettleError] = useState<string | null>(null)
  /** Each opened bet's prices until settlement, read once (claude/kalshi-hold-to-settlement.md). Reopening doesn't read again. */
  // Keyed by the event AND the "all stats" setting it was read with: another setting is another set of lines (CR-08).
  const [holds, setHolds] = useState<Record<string, HoldEntry>>({})
  const holdCtl = useRef<Record<string, AbortController>>({})
  const seenMaxId = useRef(news.reduce((m, n) => Math.max(m, n.id), 0))
  const run = useRef(0)
  const seqs = useRef<Record<number, number>>({})
  const aborts = useRef<Record<number, AbortController>>({})
  const pendingFocus = useRef<{ gone: number; to: number | 'h2' } | null>(null)
  const headRef = useRef<HTMLHeadingElement>(null)

  // Report state survives a refresh; drop ids that are no longer listed. Then, after a delete, move focus on.
  useEffect(() => {
    const ids = new Set(news.map((n) => n.id))
    setReports((r) => (Object.keys(r).every((k) => ids.has(Number(k))) ? r : Object.fromEntries(Object.entries(r).filter(([k]) => ids.has(Number(k))))))
    setOpen((o) => ([...o].every((id) => ids.has(id)) ? o : new Set([...o].filter((id) => ids.has(id)))))
    const pf = pendingFocus.current
    if (pf && !ids.has(pf.gone)) {
      pendingFocus.current = null
      const el = pf.to === 'h2' ? headRef.current : document.getElementById(`kx-disc-${pf.to}`)
      el?.focus()
    }
  }, [news])

  const changeFilter = (f: 'all' | ListCategory) => {
    setFilter(f)
    setPinned(new Set())
  }

  // Nights, newest first. The API caps the list at 500, so the oldest night may be missing its early events.
  const nightCounts = new Map<string, number>()
  for (const n of news) nightCounts.set(nightKey(n.ts), (nightCounts.get(nightKey(n.ts)) ?? 0) + 1)
  const nights = [...nightCounts.keys()].sort().reverse()
  const night = pickedNight && nightCounts.has(pickedNight) ? pickedNight : (nights[0] ?? null)
  const nightNews = night ? news.filter((n) => nightKey(n.ts) === night) : []
  // "Now" by Kalshi's clock (the machine clock has been 99 minutes off before), so "tonight" flips at the right 6 AM.
  const nowByKalshi = kalshiNowMs(status.kalshiClockOffsetSeconds)
  const tonight = night != null && night === nightKey(new Date(nowByKalshi).toISOString())
  const capped = news.length >= 500

  // ESPN's games, injuries and headlines for the selected night. Tonight re-reads with the page's 30 s refresh (the
  // `news` prop changes then), so a new injury shows up without a reload. A past night is read once: it cannot change.
  const contextRefresh = tonight ? news : null
  useEffect(() => {
    if (!night) return
    const ctl = new AbortController()
    getKalshiContext(token, night, ctl.signal)
      .then((c) => {
        setContext(c)
        setContextError(c.errors.games)
      })
      .catch((e) => {
        if (ctl.signal.aborted) return
        setContext(null)
        setContextError(errorText(e))
      })
    return () => ctl.abort()
  }, [token, night, contextRefresh])

  // The NBA's own injury reports for the night: a separate call, because a cold night reads about 80 PDFs and must not hold
  // up the games and injuries. Same refresh rule as the context. While it loads, or if it fails, the reasons work without it.
  useEffect(() => {
    if (!night) return
    const ctl = new AbortController()
    getKalshiOfficialReport(token, night, ctl.signal)
      .then((o) => {
        setOfficial(o)
        setOfficialError(null)
      })
      .catch((e) => {
        if (ctl.signal.aborted) return
        // Keep the last good read: one failed 30 s refresh must not flip every NBA-report reason off and back. Another
        // night's read is never applied (the reasons check its date), so keeping it here is safe.
        setOfficialError(errorText(e))
      })
    return () => ctl.abort()
  }, [token, night, contextRefresh])

  // Leaving the page stops every report poll (the server's jobs carry on).
  useEffect(() => {
    const ctls = aborts.current
    return () => Object.values(ctls).forEach((c) => c.abort())
  }, [])

  // How each analyzed line settled, for the bets held to the end. A finalized market never changes, so only the rest are
  // asked again (when a new report arrives, and with tonight's 30 s refresh). Not gated on the report's window: a held bet
  // needs the entry prices and the settlement, not the window's end, so a report built while its window was open settles
  // too (CR-01).
  const unsettled = tickersToSettle(
    nightNews.map((n) => reports[n.id]?.report),
    settlements,
  )
  const unsettledKey = unsettled.join(',')
  useEffect(() => {
    // Wait out a "Work it out" run: each finished report would otherwise re-ask for every unsettled line (CR-04).
    if (!unsettledKey || busy) return
    const ctl = new AbortController()
    const tickers = unsettledKey.split(',')
    const batches: string[][] = []
    // 100 per call: 200 Kalshi tickers is ~7.6 KB of URL, too close to Tomcat's 8 KB header limit (measured 2026-12-07).
    for (let i = 0; i < tickers.length; i += 100) batches.push(tickers.slice(i, i + 100))
    Promise.all(batches.map((b) => getKalshiSettlements(token, b, ctl.signal)))
      .then((lists) => {
        setSettleError(null)
        setSettlements((prev) => {
          const next = { ...prev }
          for (const s of lists.flat()) next[s.ticker] = s
          return next
        })
      })
      .catch((e) => {
        if (!ctl.signal.aborted) setSettleError(errorText(e))
      })
    return () => ctl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- contextRefresh re-asks tonight's unsettled lines every 30 s
  }, [token, unsettledKey, contextRefresh, busy])

  useEffect(() => {
    const ctls = holdCtl.current
    return () => Object.values(ctls).forEach((c) => c.abort())
  }, [])

  function loadHold(id: number, allSeries: boolean) {
    const key = holdKey(id, allSeries)
    holdCtl.current[key]?.abort()
    const ctl = new AbortController()
    holdCtl.current[key] = ctl
    setHolds((h) => ({ ...h, [key]: { path: h[key]?.path ?? null, loading: true, error: null, final: h[key]?.final ?? false } }))
    getKalshiHoldPath(token, id, allSeries, ctl.signal)
      .then((path) => {
        setHolds((h) => ({ ...h, [key]: { path, loading: false, error: null, final: pathIsFinal(path) } }))
      })
      .catch((e) => {
        if (ctl.signal.aborted) return
        setHolds((h) => ({ ...h, [key]: { path: h[key]?.path ?? null, loading: false, error: errorText(e), final: false } }))
      })
  }

  const patch = useCallback((id: number, p: Partial<Entry>) => {
    setReports((r) => {
      const base: Entry = r[id] ?? { report: null, error: null, loading: false }
      return { ...r, [id]: { ...base, ...p } }
    })
  }, [])

  const fetchOne = useCallback(
    async (id: number, s: Settings) => {
      const seq = (seqs.current[id] = (seqs.current[id] ?? 0) + 1)
      // A superseded run stops polling; the server's job keeps going and the new run joins it.
      aborts.current[id]?.abort()
      const ctl = (aborts.current[id] = new AbortController())
      patch(id, { loading: true, error: null, progress: null })
      try {
        const report = await getKalshiReport(
          token,
          id,
          s.threshold,
          s.windowMinutes,
          s.allSeries,
          (p) => {
            if (seqs.current[id] === seq) patch(id, { progress: { marketsDone: p.marketsDone, marketsTotal: p.marketsTotal } })
          },
          ctl.signal,
        )
        if (seqs.current[id] === seq) patch(id, { report, error: null, loading: false, progress: null })
      } catch (e) {
        if (ctl.signal.aborted) return
        if (seqs.current[id] === seq) patch(id, { error: errorText(e), loading: false, progress: null })
      }
    },
    [token, patch],
  )

  async function analyseAll() {
    const id = ++run.current
    const ids = nightNews.map((n) => n.id)
    const s = settings
    setBusy(true)
    setDone(0)
    setRunTotal(ids.length)
    // Rows that are listed now stay listed while their category changes under the filter.
    setPinned((p) => new Set([...p, ...visibleIds]))
    let finished = 0
    // Two at a time: each report is itself a burst of Kalshi calls.
    let next = 0
    async function worker() {
      while (next < ids.length) {
        if (id !== run.current) return
        const i = next++
        await fetchOne(ids[i], s)
        if (id !== run.current) return
        setDone((d) => d + 1)
        finished++
        if (finished % 5 === 0 || finished === ids.length) setAnnounce(`${finished} of ${ids.length} events read`)
      }
    }
    await Promise.all([worker(), worker()])
    if (id === run.current) setBusy(false)
  }

  function analyseOne(id: number) {
    watchOne.current = id
    setPinned((p) => new Set(p).add(id))
    setOpen((o) => new Set(o).add(id))
    void fetchOne(id, settings)
  }

  /** From a timeline dot: open the row's report, bring its disclosure button into view and focus it. */
  function openFromTimeline(id: number) {
    setOpen((o) => (o.has(id) ? o : new Set(o).add(id)))
    window.requestAnimationFrame(() => {
      const el = document.getElementById(`kx-disc-${id}`)
      if (!el) return
      const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
      el.focus({ preventScroll: true })
    })
  }

  function toggle(id: number) {
    setOpen((o) => {
      const n = new Set(o)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }

  async function remove(item: KalshiNews, visible: number[]) {
    if (!window.confirm(`Delete the ${item.team} news from ${when(item.ts)}? This can't be undone.`)) return
    setDeleteErrors((d) => {
      if (!(item.id in d)) return d
      const { [item.id]: _gone, ...rest } = d
      return rest
    })
    try {
      await deleteKalshiNews(token, item.id)
      const at = visible.indexOf(item.id)
      const next = visible[at + 1] ?? visible[at - 1]
      pendingFocus.current = { gone: item.id, to: next != null ? next : 'h2' }
      onChange()
    } catch (e) {
      // Its own error, shown in the opened bet: not an analysis error, so the row keeps its result and bucket (CR-07).
      setDeleteErrors((d) => ({ ...d, [item.id]: errorText(e) }))
      setOpen((o) => new Set(o).add(item.id))
    }
  }

  // Totals over every event with a report.
  const analysed = nightNews.map((n) => reports[n.id]?.report).filter((r): r is KalshiReport => !!r)
  const sum = analysed.reduce(
    (a, r) => ({
      moved: a.moved + r.summary.marketsMoved,
      quoted: a.quoted + r.summary.marketsWithQuote,
      checked: a.checked + r.summary.marketsChecked,
      stale: a.stale + r.summary.staleContracts,
      edge: a.edge + r.summary.edgeEstimate,
      fee: a.fee + r.summary.feeEstimate,
      withFills: a.withFills + (r.summary.staleContracts > 0 ? 1 : 0),
      openWin: a.openWin + (r.windowClosed ? 0 : 1),
      older: a.older + (isCurrent(r, settings) ? 0 : 1),
      asym: a.asym + asymmetric(r.rows),
    }),
    { moved: 0, quoted: 0, checked: 0, stale: 0, edge: 0, fee: 0, withFills: 0, openWin: 0, older: 0, asym: 0 },
  )
  const totalNet = sum.edge - sum.fee

  // The what-if bets, one per analyzed event.
  // One repeat rule for the nesting and the skip, over every event of the night: the same player again while an earlier
  // anchor's bet is still held, that is until it settles (held to settlement), not for the report window. Without it the
  // same markets would be bought twice and one outcome counted twice. An anchor is never itself a repeat, so its bet here
  // is the bet it gets below.
  const anchorBets: Record<number, EventBet> = {}
  for (const n of nightNews) {
    const r = reports[n.id]?.report
    if (r) anchorBets[n.id] = eventBet(r, settlements, { stake, reactionSeconds: reaction, feeRate: status.takerFeeRate, skip: null })
  }
  const repeatOf = repeatAnchors(nightNews, (a) =>
    anchorOpenUntil(a, anchorBets[a.id] ?? null, reports[a.id]?.report?.windowMinutes ?? settings.windowMinutes),
  )
  const skipReason = (n: KalshiNews): string | null => {
    // No player named: the report covers the whole team, and a star's absence moves teammates the other way, so one side
    // on every line would be wrong (CR-03).
    if (!subjectOf(n)) return 'no player named, so no side to take'
    const anchor = nightNews.find((o) => o.id === repeatOf.get(n.id))
    return anchor ? `${subjectOf(n)}'s bet from ${clock(anchor.ts)} is still open` : null
  }
  const bets: Record<number, EventBet> = {}
  for (const n of nightNews) {
    const r = reports[n.id]?.report
    if (r) bets[n.id] = eventBet(r, settlements, { stake, reactionSeconds: reaction, feeRate: status.takerFeeRate, skip: skipReason(n) })
  }
  const night$ = nightBets(Object.values(bets))
  const hero = heldHero(night$)
  // The running total: only settled bets, stepping at the moment each settled.
  const running = runningTotal(
    nightNews.flatMap((n) =>
      bets[n.id] ? [{ id: n.id, label: subjectOf(n) ?? `${n.team} team news`, buyAtMs: Date.parse(n.ts) + reaction * 1000, bet: bets[n.id] }] : [],
    ),
  )
  /** One step's words, built once for its dot, its tooltip and the list. */
  const stepText = (st: { t: number; label: string; pnl: number; total: number }) =>
    `${clockShort(new Date(st.t).toISOString())} · ${st.label} settled ${signedMoney(st.pnl)} · total ${signedMoney(st.total)}`
  // The x-axis starts a little before the first settle, not at the first buy: every bet settles hours after its buy, and the
  // flat stretch in between would pile the dots at the right edge. The first buy's time goes in the caption.
  const settleSpan = running.steps.length > 1 ? running.steps[running.steps.length - 1].t - running.steps[1].t : 0
  const chartFrom = running.steps.length > 1 ? running.steps[1].t - Math.max(10 * 60_000, settleSpan * 0.1) : 0
  const chartSteps = running.steps.length > 1 ? [{ ...running.steps[0], t: chartFrom }, ...running.steps.slice(1)] : running.steps
  /** From a dot on the running total: open that bet's row, so it is listed even under a filter that hides it. */
  function openBet(id: number) {
    setPinned((p) => new Set(p).add(id))
    openFromTimeline(id)
  }
  const scalarLines = Object.values(bets).reduce((a, b) => a + b.linesScalar, 0)
  const autoEvents = nightNews.filter((n) => n.source === 'auto' && bets[n.id]?.side).length

  // What the timeline and each row show for an event: its report state, and the one reason line.
  const ctx = context && context.date === night ? context : null
  const views: Record<number, EventView> = {}
  for (const n of nightNews) {
    const e = reports[n.id]
    views[n.id] = { report: e?.report ?? null, loading: e?.loading ?? false, error: e?.error ?? null, current: e?.report ? isCurrent(e.report, settings) : true }
  }
  const reasons: Record<number, Reason> = {}
  for (const n of nightNews) {
    reasons[n.id] = reasonFor({
      event: n,
      context: ctx,
      official: official && official.date === night ? official : null,
      report: views[n.id].report,
      others: nightNews.filter((o) => o.id !== n.id && o.team === n.team).map((o) => ({ event: o, report: views[o.id].report })),
    })
  }
  const nowMs = tonight && status.kalshiClockOffsetSeconds != null ? nowByKalshi : null
  const nightEvents = nightNews.length
  const nightLabelText = night ? `${nightLabel(night)}${tonight ? ' (tonight)' : ''}` : ''

  // The list: one category per event (the filter's counts and the rows come from these same maps), then the order.
  const categories: Record<number, ListCategory> = {}
  for (const n of nightNews) categories[n.id] = listCategory(dataState(views[n.id]), bets[n.id] ?? null)
  const catCount = { todo: 0, bet: 0, nobet: 0 }
  for (const n of nightNews) catCount[categories[n.id]]++
  const shownIdList = new Set(visibleEventIds(nightNews.map((n) => n.id), categories, filter, pinned))
  const shown = nightNews.filter((n) => shownIdList.has(n.id))
  const head: Head = order === 'newest' ? 'h3' : 'h4'

  // One Analyze landing: say what came back, in the status region. It never takes focus.
  useEffect(() => {
    const id = watchOne.current
    if (id == null) return
    const e = reports[id]
    if (!e || e.loading) return
    watchOne.current = null
    const n = news.find((x) => x.id === id)
    if (!n) return
    const who = subjectOf(n) ?? `${n.team} team news`
    if (e.error) {
      setAnnounce(`Couldn't read Kalshi for ${who}`)
      return
    }
    const k = resultKind(dataState(views[id]), bets[id] ?? null)
    const pnl = k === 'won' || k === 'lost' || k === 'even' ? `, ${signed(bets[id]?.heldPnl ?? 0)} held` : ''
    setAnnounce(`Result for ${who}: ${RESULT_BADGE[k] ?? 'read'}${pnl}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when a report lands; views and bets are derived from it
  }, [reports])

  type Block = { key: string; title: string | null; rows: { n: KalshiNews; repeat: boolean }[] }
  const blocks: Block[] = []
  if (order === 'newest') {
    blocks.push({ key: 'flat', title: null, rows: [...shown].sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts)).map((n) => ({ n, repeat: false })) })
  } else {
    for (const g of buildGroups(shown, ctx?.games ?? null)) {
      const events = g.teams.flatMap((t) => t.events).sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
      // A repeat burst (the same map the skip reads): a slim row under its anchor, but only when the anchor is listed here
      // too. Under a filter that hides the anchor the repeat is drawn full size, so it still says who and what.
      const inGroup = new Set(events.map((e) => e.id))
      const anchors: KalshiNews[] = []
      const repeatsOf = new Map<number, KalshiNews[]>()
      for (const n of events) {
        const first = repeatOf.get(n.id)
        if (first != null && inGroup.has(first)) repeatsOf.set(first, [...(repeatsOf.get(first) ?? []), n])
        else anchors.push(n)
      }
      blocks.push({
        key: g.key,
        title: g.title,
        rows: anchors.flatMap((a) => [{ n: a, repeat: false }, ...(repeatsOf.get(a.id) ?? []).map((n) => ({ n, repeat: true }))]),
      })
    }
  }
  const visibleIds = blocks.flatMap((b) => b.rows.map((r) => r.n.id))
  const filters: { key: 'all' | ListCategory; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: nightNews.length },
    { key: 'todo', label: 'To do', count: catCount.todo },
    { key: 'bet', label: 'Bets', count: catCount.bet },
    { key: 'nobet', label: 'No bet', count: catCount.nobet },
  ]
  const renderRow = (n: KalshiNews, repeat: boolean) => (
    <EventRow
      key={n.id}
      item={n}
      entry={reports[n.id]}
      settings={settings}
      isNew={n.id > seenMaxId.current}
      open={open.has(n.id)}
      repeat={repeat}
      reason={reasons[n.id]}
      hot={hotId === n.id}
      token={token}
      bet={bets[n.id] ?? null}
      stake={stake}
      reaction={reaction}
      head={head}
      hold={holds[holdKey(n.id, reports[n.id]?.report?.allSeries ?? settings.allSeries)]}
      deleteError={deleteErrors[n.id] ?? null}
      onHover={(on) => setRowHoverId(on ? n.id : null)}
      onToggle={() => toggle(n.id)}
      onAnalyze={() => analyseOne(n.id)}
      onLoadHold={() => loadHold(n.id, reports[n.id]?.report?.allSeries ?? settings.allSeries)}
      onDelete={() => void remove(n, visibleIds)}
    />
  )

  const thr = Math.round(settings.threshold * 100)
  const runButton = (
    <div className="kx-run">
      <button type="button" className="kx-primary" onClick={analyseAll} disabled={busy || nightEvents === 0}>
        {busy ? 'Working it out…' : analysed.length === 0 ? 'Work it out for this night' : `Work out all ${nightEvents} events`}
      </button>
      {busy && (
        <span className="kx-progress-wrap">
          <span className="progress" role="progressbar" aria-label="Analyzing events" aria-valuemin={0} aria-valuemax={runTotal} aria-valuenow={Math.min(done, runTotal)}>
            <span className="progress-bar" style={{ display: 'block', width: `${runTotal ? (Math.min(done, runTotal) / runTotal) * 100 : 0}%` }} />
          </span>
          <span className="muted small mono">{`${Math.min(done, runTotal)} of ${runTotal}`}</span>
        </span>
      )}
    </div>
  )
  return (
    <>
    <section className="panel kx-bets" aria-labelledby="kx-bets-h">
      <div className="visually-hidden" role="status" aria-live="polite">
        {announce}
      </div>
      <div className="panel-head">
        <h2 id="kx-bets-h">If we&rsquo;d bet on the news</h2>
        {nights.length > 0 && night && (
          <label className="kx-field kx-night">
            Night
            <select
              value={night}
              onChange={(e) => {
                setPickedNight(e.target.value)
                setPinned(new Set())
              }}
            >
              {nights.map((k, i) => (
                <option key={k} value={k}>
                  {`${nightLabel(k)} · ${plural(nightCounts.get(k) ?? 0, 'event', 'events')}${capped && i === nights.length - 1 ? ' (may be incomplete)' : ''}`}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="kx-bet-controls">
        <label className="kx-field">
          Bet
          <span className="kx-dollar">
            $
            <input
              type="number"
              min={1}
              max={100000}
              value={stakeText}
              onChange={(e) => setStakeText(e.target.value)}
              aria-label="Dollars per news event"
            />
          </span>
          on each news event,
        </label>
        <div className="segmented sm" role="group" aria-label="How long after the news the bet goes in">
          {REACTIONS.map((r) => (
            <button key={r} type="button" className={`segment${reaction === r ? ' on' : ''}`} aria-pressed={reaction === r} onClick={() => setReaction(r)}>
              {r < 60 ? `${r} s` : `${r / 60} min`}
            </button>
          ))}
        </div>
        <span className="muted small">after it broke</span>
      </div>

      {nightEvents === 0 ? (
        <p className="muted small">No news logged for this night.</p>
      ) : analysed.length === 0 ? (
        <>
          <p className="kx-bet-lede">
            {`${plural(nightEvents, 'news event', 'news events')} on ${nightLabelText}. Work it out to see what betting ${money(stake)} on each, ${reactionText(reaction)} after it broke, would have made.`}
          </p>
          {runButton}
        </>
      ) : night$.bets === 0 ? (
        <>
          <p className="kx-bet-lede">{`None of the ${plural(analysed.length, 'analyzed event', 'analyzed events')} produced a bet.`}</p>
          {analysed.length < nightEvents && runButton}
        </>
      ) : (
        <>
          <div className="kx-bet-answer">
            <div className="kx-bet-big">
              {/* Tinted only when something has settled: "–" and $0 are not wins. One source for the label too (heldHero). */}
              <div className={`us-big mono${hero.tone === 'won' ? ' kx-pos' : hero.tone === 'lost' ? ' kx-neg' : ''}`}>
                {hero.settled ? signed(night$.heldPnl) : '–'}
              </div>
              <div className="kx-bet-label">{hero.label}</div>
              {night$.heldEvents > 0 || night$.heldPending > 0 ? (
                <div className="kx-record" role="group" aria-label="Record if held">
                  {night$.heldWins > 0 && <span className="kx-pill kx-pill-on">{`${night$.heldWins} won`}</span>}
                  {night$.heldLosses > 0 && <span className="kx-pill kx-pill-loss">{`${night$.heldLosses} lost`}</span>}
                  {night$.heldEven > 0 && <span className="kx-pill">{`${night$.heldEven} even`}</span>}
                  {night$.heldPending > 0 && (
                    <span className="kx-pill kx-state" title={WAITING_WHY}>
                      {`${night$.heldPending} waiting`}
                      <span className="visually-hidden">{`: ${WAITING_WHY}`}</span>
                    </span>
                  )}
                </div>
              ) : null}
            </div>
            <div className="kx-bet-big">
              <div className="us-big mono">{money(night$.staked)}</div>
              <div className="kx-bet-label">{`staked on ${plural(night$.bets, 'bet', 'bets')}`}</div>
              {night$.heldEvents === night$.bets && <div className="muted small mono">{`${money(night$.staked + night$.heldPnl)} returned`}</div>}
              <div className="muted small">
                {`${analysed.length} of ${nightEvents} events worked out`}
                {night$.noSide > 0 && `, ${night$.noSide} with no clear side`}
                {night$.skipped > 0 && `, ${night$.skipped} skipped (no player named, or a repeat while the first bet was open)`}
              </div>
            </div>
          </div>
          {running.steps.length > 1 ? (
            <div className="kx-running">
              <KalshiMoneyChart
                title="Running total if held, by time"
                points={chartSteps.map((st) => ({ t: st.t, v: st.total }))}
                from={chartFrom}
                step
                dots={chartSteps.flatMap((st) => (st.id == null ? [] : [{ t: st.t, v: st.total, id: st.id, text: stepText(st) }]))}
                onDot={openBet}
                endWord={running.left > 0 ? 'So far' : 'Final'}
                tip={(_p, i) => (i === 0 ? `Nothing settled yet · total ${money(0)}` : stepText(chartSteps[i]))}
                ariaLabel={`Running total if held, by time. ${running.left > 0 ? 'Stands at' : 'Ends at'} ${signedMoney(running.steps[running.steps.length - 1].total)} after ${plural(running.steps.length - 1, 'bet', 'bets')} settled. The bets are listed below.`}
              />
              <p className="muted small kx-mc-cap">{`First bet bought ${clockShort(new Date(running.steps[0].t).toISOString())}. The line starts just before the first settle.`}</p>
              {running.left > 0 && <p className="muted small kx-mc-cap">{`${plural(running.left, 'bet', 'bets')} not settled yet ${running.left === 1 ? 'is' : 'are'} left out.`}</p>}
              {running.settledNoTime > 0 && (
                <p className="muted small kx-mc-cap">
                  {`${plural(running.settledNoTime, 'bet', 'bets')} settled but Kalshi sent no settle time, so ${running.settledNoTime === 1 ? 'it is' : 'they are'} in the held total above and not on this line.`}
                </p>
              )}
              <details className="kx-mc-table">
                <summary className="small">Show the steps</summary>
                <ol className="kx-mc-steps">
                  {running.steps.slice(1).map((st) => (
                    <li key={st.id}>
                      <button type="button" className="chip" onClick={() => openBet(st.id as number)}>
                        {stepText(st)}
                      </button>
                    </li>
                  ))}
                </ol>
              </details>
            </div>
          ) : (
            <p className="muted small kx-running">The running total starts when Kalshi settles the first bet.</p>
          )}
          <p className="kx-bet-lede">
            {`Each bet: ${money(stake)} split across the player's lines, ${reactionText(reaction)} after the news, on the side the prices then moved toward. The side is read from that move, so this is a replay with hindsight.`}
          </p>
          {scalarLines > 0 && (
            <p className="kx-warn small">
              {`${plural(scalarLines, 'line', 'lines')} settled at a "fair price" because the player didn't play. That is Kalshi's rule, so a bet on "he's out" pays that fair price, not the full payout.`}
            </p>
          )}
          {autoEvents > 0 && (
            <p className="muted small">
              {`${plural(autoEvents, 'bet is', 'bets are')} on Auto events, which have no tweet time: the clock starts at the first price move. You'd only be that quick if you saw the news before the market moved.`}
            </p>
          )}
          {settleError && <p className="kx-warn small">{`Couldn't read Kalshi's settlements: ${settleError}`}</p>}
          {analysed.length < nightEvents && runButton}
        </>
      )}
      <details className="kx-more">
        <summary>How the bet is worked out</summary>
        <ul>
          <li>
            Side: the way the player&rsquo;s markets moved after the news. Prices fell, so the bet is NO on every line; prices rose,
            YES. That stands in for reading the news yourself. If the moves disagree, there is no bet.
          </li>
          <li>
            Lines: every one of the event&rsquo;s markets that had a price before the news, not only the ones that later moved, since you
            couldn&rsquo;t have known which would.
          </li>
          <li>
            Price: what you would have paid at that moment. Without the poller that comes from 1-minute candles, so it is the worst
            price in that minute; with the poller it is exact.
          </li>
          <li>
            It assumes your whole stake filled at that price. Kalshi&rsquo;s candles don&rsquo;t say how much was on offer, so a big stake
            may not have filled.
          </li>
          <li>
            Held to settlement: the bet is bought and kept until Kalshi settles each line, and the result is what the lines paid. A
            prop closes the moment the player reaches the line, so lines settle at different times; the bet is settled when its
            last line is. The graph in an opened bet marks it to what the lines would sell for each minute, so it shows the ride,
            not a sale you made.
          </li>
          <li>
            Fee: {status.takerFeeRate} × p × (1 − p) per contract on the buy, rounded up to the cent. That rate has not been checked
            against Kalshi&rsquo;s fee page. No fee at settlement, and none for selling, since nothing is sold.
          </li>
          <li>Contracts can be fractional here; a real order is whole contracts.</li>
        </ul>
      </details>
    </section>

    <section className="panel kx-list" aria-labelledby="kx-news-h">
      <div className="panel-head">
        <h2 id="kx-news-h" ref={headRef} tabIndex={-1}>
          Logged news
        </h2>
        <span className="kx-head-side">
          <span className="muted small">{night ? `${plural(nightNews.length, 'event', 'events')} on ${nightLabelText}` : plural(0, 'event', 'events')}</span>
          <button type="button" className={`chip${logOpen ? ' on' : ''}`} aria-expanded={logOpen} onClick={() => setLogOpen((v) => !v)}>
            Log news by hand
          </button>
        </span>
      </div>
      {logOpen && <LogNews token={token} onLogged={onChange} />}

      {night && nightNews.length > 0 && (
        <KalshiTimeline
          night={night}
          events={nightNews}
          context={ctx}
          contextError={contextError}
          views={views}
          reasons={reasons}
          open={open}
          hoverRowId={rowHoverId}
          onHoverMark={setHotId}
          onOpen={openFromTimeline}
          onAnalyze={analyseOne}
          nowMs={nowMs}
        />
      )}

      {night && nightNews.length > 0 && officialError && (
        <p className="muted small">{`Couldn't read the NBA's official injury report: ${officialError}. ${official && official.date === night ? 'Showing the last read.' : 'Reasons use ESPN and prices only.'}`}</p>
      )}

      {analysed.length > 0 && (
        <div className="kx-totals-wrap">
          <h3>
            {`How long the old prices held, across ${plural(analysed.length, 'analyzed event', 'analyzed events')}`}
            {sum.openWin > 0 && ` (${sum.openWin} still open)`}
            {sum.older > 0 && ` (${sum.older} more ran with older settings)`}
          </h3>
          <Tiles
            tiles={[
              {
                value: `${sum.moved} of ${sum.quoted}`,
                label: 'quoted markets moved',
                sub: sum.checked > sum.quoted ? `${sum.checked} checked, ${sum.checked - sum.quoted} had no quote before the news` : undefined,
              },
              { value: `${sum.withFills} of ${analysed.length}`, label: 'events with fills at the old price' },
              { value: qty(sum.stale), label: 'contracts filled at the old price' },
              {
                value: money(totalNet),
                label: 'edge after fees (estimate)',
                sub: `edge ${money(sum.edge)}, fees ${money(sum.fee)}`,
                warn: totalNet < 0,
              },
            ]}
          />
          <AsymmetryWarning n={sum.asym} />
        </div>
      )}

      {night && nightNews.length > 0 && (
        <div className="kx-list-controls">
          <div className="segmented sm" role="group" aria-label="Show events">
            {filters.map((f) => (
              <button key={f.key} type="button" className={`segment${filter === f.key ? ' on' : ''}`} aria-pressed={filter === f.key} onClick={() => changeFilter(f.key)}>
                {`${f.label} ${f.count}`}
              </button>
            ))}
          </div>
          <div className="segmented sm" role="group" aria-label="Order events">
            <button type="button" className={`segment${order === 'game' ? ' on' : ''}`} aria-pressed={order === 'game'} onClick={() => setOrder('game')}>
              By game
            </button>
            <button type="button" className={`segment${order === 'newest' ? ' on' : ''}`} aria-pressed={order === 'newest'} onClick={() => setOrder('newest')}>
              Newest first
            </button>
          </div>
        </div>
      )}
      {night && nightNews.length > 0 && (
        <p className="muted small kx-whatif">Each result is a what-if bet, not a real one. See how the bet is worked out above.</p>
      )}

      <details className="kx-settings">
        <summary>
          {`A move is ${thr}¢ or more, within ${settings.windowMinutes} min each side of the news, ${settings.allSeries ? 'all stats' : 'points markets only'} when no player is named. `}
          <span className="kx-change">Change</span>
        </summary>
        <div className="kx-row">
          <label className="kx-field">
            Move threshold
            <input
              type="number"
              min={1}
              max={50}
              value={thr}
              onChange={(e) => setSettings({ ...settings, threshold: Math.min(50, Math.max(1, Number(e.target.value))) / 100 })}
            />
            ¢
          </label>
          <label className="kx-field">
            Window
            <input
              type="number"
              min={1}
              max={180}
              value={settings.windowMinutes}
              onChange={(e) => setSettings({ ...settings, windowMinutes: Math.min(180, Math.max(1, Number(e.target.value))) })}
            />
            min each side
          </label>
          <div className="segmented sm" role="group" aria-label="Markets to read when no player is named">
            <button type="button" className={`segment${settings.allSeries ? '' : ' on'}`} aria-pressed={!settings.allSeries} onClick={() => setSettings({ ...settings, allSeries: false })}>
              Points only
            </button>
            <button type="button" className={`segment${settings.allSeries ? ' on' : ''}`} aria-pressed={settings.allSeries} onClick={() => setSettings({ ...settings, allSeries: true })}>
              All stats
            </button>
          </div>
        </div>
      </details>

      {news.length === 0 ? (
        <p className="us-empty muted small">Nothing logged yet. When a beat writer posts injury or lineup news, log it above.</p>
      ) : shown.length === 0 ? (
        <p className="us-empty muted small">
          No events match.{' '}
          <button type="button" className="chip" onClick={() => changeFilter('all')}>
            Show all
          </button>
        </p>
      ) : (
        blocks.map((b) => {
          const list = <ul className="row-list kx-events">{b.rows.map((r) => renderRow(r.n, r.repeat))}</ul>
          if (b.title == null) return <div key={b.key}>{list}</div>
          const ids = b.rows.map((r) => r.n.id)
          const gsum = nightBets(ids.map((id) => bets[id]).filter((x): x is EventBet => !!x))
          const todo = ids.filter((id) => categories[id] === 'todo').length
          const headId = `kx-game-${b.key}-h`
          return (
            <section key={b.key} className="kx-game-group" aria-labelledby={headId}>
              <h3 className="kx-game-head" id={headId}>
                {b.title}
              </h3>
              <p className="kx-game-sum" title="Only bets with every line settled are in these sums">
                {[
                  gsum.bets > 0 && <span key="b">{plural(gsum.bets, 'bet', 'bets')}</span>,
                  gsum.heldEvents > 0 && (
                    <span key="h">
                      held <span className={gsum.heldPnl < 0 ? 'kx-neg' : 'kx-pos'}>{signed(gsum.heldPnl)}</span>
                      {gsum.heldEvents < gsum.bets && ` on ${plural(gsum.heldEvents, 'bet', 'bets')}`}
                    </span>
                  ),
                  gsum.skipped > 0 && <span key="k">{`${gsum.skipped} skipped`}</span>,
                  todo > 0 && <span key="t">{`${todo} to do`}</span>,
                ]
                  .filter(Boolean)
                  .map((x, i) => (
                    <span key={i}>
                      {i > 0 && ' · '}
                      {x}
                    </span>
                  ))}
                {gsum.bets === 0 && todo === 0 && gsum.skipped === 0 && <span className="muted">No bets</span>}
              </p>
              {list}
            </section>
          )
        })
      )}
    </section>
    </>
  )
}

// ---- Page ------------------------------------------------------------------------------------

export default function AdminKalshi() {
  const [token, setToken] = useState<string | null>(() => readToken())
  const [draftToken, setDraftToken] = useState('')
  const [refused, setRefused] = useState(false)
  const [status, setStatus] = useState<KalshiStatus | null>(null)
  const [news, setNews] = useState<KalshiNews[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)

  const load = useCallback(async (t: string) => {
    const id = ++latest.current
    setError(null)
    try {
      const [s, n] = await Promise.all([getKalshiStatus(t), getKalshiNews(t)])
      if (id !== latest.current) return
      setStatus(s)
      setNews(n)
    } catch (e) {
      if (id !== latest.current) return
      if (e instanceof AdminTokenRequiredError) {
        writeToken(null)
        setToken(null)
        setRefused(true)
      } else {
        setError(errorText(e))
      }
    }
  }, [])

  useEffect(() => {
    if (token) void load(token)
  }, [token, load])

  // Keep the watchers current: every 15 s while the poller runs, every 30 s while only the detector does.
  const pollerRunning = status?.poller.running ?? false
  const detectorRunning = status?.detector.running ?? false
  useEffect(() => {
    if (!token || (!pollerRunning && !detectorRunning)) return
    const h = window.setInterval(() => void load(token), pollerRunning ? 15_000 : 30_000)
    return () => window.clearInterval(h)
  }, [token, pollerRunning, detectorRunning, load])

  function submitToken(e: FormEvent) {
    e.preventDefault()
    const t = draftToken.trim()
    if (!t) return
    writeToken(t)
    setRefused(false)
    setDraftToken('')
    setToken(t)
  }

  const header: ReactNode = (
    <PageHeader
      eyebrow="Admin"
      title="Kalshi: betting on the news"
      sub="If we bet NBA player props right after injury news broke, would we have made money?"
    />
  )

  if (!token) {
    return (
      <div className="content">
        {header}
        <section className="panel dg-token">
          <form onSubmit={submitToken}>
            <label htmlFor="kx-token-input">Admin token</label>
            <input id="kx-token-input" type="password" autoComplete="off" value={draftToken} onChange={(e) => setDraftToken(e.target.value)} />
            <button type="submit" className="action-button">
              Continue
            </button>
          </form>
          {refused && <p className="dg-status">That token was refused. Enter it again.</p>}
        </section>
      </div>
    )
  }

  return (
    <div className="content kx-page">
      {header}
      {error && <div className="error">{error}</div>}
      {status && <DetectorAlert status={status} nowMs={kalshiNowMs(status.kalshiClockOffsetSeconds)} />}
      {!status && !error && <p className="muted">Loading&hellip;</p>}
      {status && news && (
        <>
          <NewsList token={token} news={news} status={status} onChange={() => void load(token)} />
          <section className="panel kx-status" aria-label="Watchers">
            <Detector token={token} status={status} onChange={() => void load(token)} />
            <Poller token={token} status={status} onChange={() => void load(token)} />
          </section>
          <Caveats status={status} />
        </>
      )}
    </div>
  )
}
