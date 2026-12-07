import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import PageHeader from '../components/PageHeader'
import KalshiTimeline from '../components/KalshiTimeline'
import KalshiPriceChart, { defaultMarket } from '../components/KalshiPriceChart'
import {
  deleteKalshiNews,
  getKalshiContext,
  getKalshiGames,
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
  type KalshiLogged,
  type KalshiMarketRow,
  type KalshiNews,
  type KalshiOfficialReport,
  type KalshiReport,
  type KalshiSettlement,
  type KalshiStatus,
} from '../api'
import { REACTIONS, eventBet, nightBets, reactionText, type EventBet } from '../kalshiBets'
import { AdminTokenRequiredError } from '../apiError'
import { readToken, writeToken } from '../adminToken'
import {
  ET,
  cents,
  clock,
  money,
  nightKey,
  nightLabel,
  qty,
  reasonFor,
  subjectOf,
  type EventView,
  type Reason,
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

/** The list's day heading: a night, not a calendar day, so a 1 AM event stays under the evening it belongs to. */
function dayLabel(iso: string, nowMs: number): string {
  const k = nightKey(iso)
  return k === nightKey(new Date(nowMs).toISOString()) ? 'Tonight' : nightLabel(k)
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
          {qty(d.marketsWatched)} markets watched · last check {short(d.lastTickAt)}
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
            <th scope="col">Traded</th>
          </tr>
        </thead>
        {groupBySeries(rows).map(([series, list]) => (
          <tbody key={series}>
            <SeriesHead series={series} count={list.length} cols={3} />
            {list.map((r) => (
              <tr key={r.ticker}>
                <th scope="row">{r.label}</th>
                <td className="mono">{`${beforeSide(r.preBid, 'bid')} / ${beforeSide(r.preAsk, 'ask')}`}</td>
                <td className="mono">{r.tradedContracts == null ? '–' : `${qty(r.tradedContracts)} contracts`}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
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

function BetTable({ bet, report, stake, reaction }: { bet: EventBet; report: KalshiReport; stake: number; reaction: number }) {
  if (bet.skipped) return <p className="muted small kx-bet-none">{`No bet: ${bet.skipped}.`}</p>
  if (!bet.side) {
    return (
      <p className="muted small kx-bet-none">
        No bet: the markets that moved didn&rsquo;t agree on a direction ({bet.up} up, {bet.down} down), so the news didn&rsquo;t point
        one way.
      </p>
    )
  }
  const side = bet.side.toUpperCase()
  return (
    <div className="kx-bet">
      <h4 className="kx-group">
        {`Your ${money(stake)} bet: ${side} on ${plural(bet.lines.length, 'line', 'lines')}, ${reactionText(reaction)} after the news`}
      </h4>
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
        <div className="kx-scroll">
          <table className="us-table kx-table kx-bet-table">
            <thead>
              <tr>
                <th scope="col">Line</th>
                <th scope="col" className="us-num">Paid</th>
                <th scope="col" className="us-num">{`Sold ${report.windowMinutes} min after`}</th>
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
                    {l.soldPnl == null && l.rode && l.exitPnl != null ? (
                      <>
                        <span className={l.exitPnl < 0 ? 'kx-neg' : 'kx-pos'}>{signed(l.exitPnl)}</span>
                        <span className="kx-sub">nothing to sell into, so held</span>
                      </>
                    ) : l.soldPnl == null ? (
                      <span className="muted">{report.windowClosed ? 'nothing to sell into; not settled yet' : 'window still open'}</span>
                    ) : (
                      <>
                        <span className={l.soldPnl < 0 ? 'kx-neg' : 'kx-pos'}>{signed(l.soldPnl)}</span>
                        <span className="kx-sub">{`sold at ${cents(l.soldAt)}`}</span>
                      </>
                    )}
                  </td>
                  <td className="us-num mono">
                    {l.heldPnl == null ? (
                      <span className="muted">not settled yet</span>
                    ) : (
                      <>
                        <span className={l.heldPnl < 0 ? 'kx-neg' : 'kx-pos'}>{signed(l.heldPnl)}</span>
                        <span className="kx-sub">
                          {l.result === 'scalar' ? `didn't play: paid a fair ${cents(l.settledAt)}` : `paid ${cents(l.settledAt)}`}
                        </span>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td className="us-num mono">{money(bet.staked)}</td>
                <td className="us-num mono">
                  {bet.soldPnl == null ? '–' : <span className={bet.soldPnl < 0 ? 'kx-neg' : 'kx-pos'}>{signed(bet.soldPnl)}</span>}
                  {bet.soldPnl != null && bet.linesSold < bet.lines.length && <span className="kx-sub">{`${bet.linesSold} of ${bet.lines.length} lines`}</span>}
                  {bet.linesRode > 0 && <span className="kx-sub">{`${plural(bet.linesRode, 'line', 'lines')} held: nothing to sell into`}</span>}
                </td>
                <td className="us-num mono">
                  {bet.heldPnl == null ? '–' : <span className={bet.heldPnl < 0 ? 'kx-neg' : 'kx-pos'}>{signed(bet.heldPnl)}</span>}
                  {bet.heldPnl != null && bet.linesSettled < bet.lines.length && <span className="kx-sub">{`${bet.linesSettled} of ${bet.lines.length} settled`}</span>}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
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
}: {
  report: KalshiReport
  token: string
  reason: Reason
  bet: EventBet | null
  stake: number
  reaction: number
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
      {bet && <BetTable bet={bet} report={report} stake={stake} reaction={reaction} />}
      <h4 className="kx-group">How the prices moved</h4>
      <p className="muted small kx-report-line">
        {`Built ${clock(report.builtAt)}${report.windowClosed ? '' : ', while the window was still open'}.`}
        {report.news.source === 'auto' &&
          ' Automatic event: timed at the first price move, so the first markets always move in the news minute.'}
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
              <h4 className="kx-group">Couldn&rsquo;t read</h4>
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

type Settings = { threshold: number; windowMinutes: number; allSeries: boolean }
type Entry = {
  report: KalshiReport | null
  error: string | null
  loading: boolean
  /** From the 202 polls while the server builds the report; null before the first one. */
  progress?: { marketsDone: number; marketsTotal: number } | null
}

const isCurrent = (r: KalshiReport, s: Settings) =>
  Math.round(r.threshold * 100) === Math.round(s.threshold * 100) && r.windowMinutes === s.windowMinutes && r.allSeries === s.allSeries

function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M3.5 6 8 10.5 12.5 6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function Mini({ value, label, neg, pos }: { value: string; label: string; neg?: boolean; pos?: boolean }) {
  return (
    <div className="kx-mini">
      <span className={`kx-mini-v mono${neg ? ' is-neg' : pos ? ' is-pos' : ''}`}>{value}</span>
      <span className="kx-mini-l">{label}</span>
    </div>
  )
}

function EventRow({
  item,
  entry,
  settings,
  isNew,
  open,
  reason,
  hot,
  token,
  bet,
  stake,
  reaction,
  onHover,
  onToggle,
  onAnalyze,
  onDelete,
}: {
  item: KalshiNews
  entry: Entry | undefined
  settings: Settings
  isNew: boolean
  open: boolean
  reason: Reason
  /** The timeline dot for this event is under the pointer. */
  hot: boolean
  token: string
  bet: EventBet | null
  stake: number
  reaction: number
  onHover: (hovering: boolean) => void
  onToggle: () => void
  onAnalyze: () => void
  onDelete: () => void
}) {
  const report = entry?.report ?? null
  const loading = entry?.loading ?? false
  const error = entry?.error ?? null
  const subject = subjectOf(item)
  const what = `${item.team} news from ${clock(item.ts)}`
  const reportId = `kx-report-${item.id}`
  const s = report?.summary
  const current = report ? isCurrent(report, settings) : true
  return (
    <li
      id={`kx-event-${item.id}`}
      className={`kx-event${open ? ' is-open' : ''}${hot ? ' is-hot' : ''}${!report && !loading && !error ? ' is-idle' : ''}`}
      onPointerEnter={(e) => e.pointerType === 'mouse' && onHover(true)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && onHover(false)}
    >
      <div className="kx-event-row">
        <div className="kx-id">
          <span className="kx-team">{item.team}</span>
          <div className="kx-id-main">
            <div className="kx-id-line">
              {subject && <span className="kx-who">{subject}</span>}
              {item.source === 'auto' && <span className="kx-pill kx-pill-auto">Auto</span>}
              {isNew && <span className="kx-pill kx-pill-auto">New</span>}
              {!subject && <span className="kx-id-note">{item.note || <span className="muted">No note</span>}</span>}
            </div>
            {subject && <div className="kx-id-note muted">{item.note || 'No note'}</div>}
            <ReasonLine reason={reason} />
            <div className="muted small mono">{clock(item.ts)}</div>
          </div>
        </div>
        <div className={`kx-results${report && !current ? ' is-stale' : ''}`}>
          {loading ? (
            <span className="muted small">
              {entry?.progress && entry.progress.marketsTotal > 0
                ? `Reading Kalshi… ${entry.progress.marketsDone} of ${entry.progress.marketsTotal} markets`
                : 'Reading Kalshi…'}
            </span>
          ) : report && s ? (
            <>
              <Mini value={bet?.side ? `Bet ${bet.side.toUpperCase()}` : 'No bet'} label={bet?.side ? `${plural(bet.lines.length, 'line', 'lines')}` : bet?.skipped ? 'skipped' : 'no clear side'} />
              <Mini
                value={bet?.soldPnl == null ? '–' : signed(bet.soldPnl)}
                label={`sold ${report.windowMinutes} min after`}
                neg={(bet?.soldPnl ?? 0) < 0}
                pos={(bet?.soldPnl ?? 0) > 0}
              />
              <Mini
                value={bet?.heldPnl == null ? (bet?.side ? 'pending' : '–') : signed(bet.heldPnl)}
                label={bet?.heldPnl != null && bet.linesSettled < bet.lines.length ? `held, ${bet.linesSettled} of ${bet.lines.length} settled` : 'held to the end'}
                neg={(bet?.heldPnl ?? 0) < 0}
                pos={(bet?.heldPnl ?? 0) > 0}
              />
              <Mini value={`${s.marketsMoved} of ${s.marketsWithQuote}`} label="lines moved" />
            </>
          ) : (
            !error && <span className="muted small">Not analyzed yet</span>
          )}
          {(error || (report && (!current || !report.windowClosed))) && (
            <div className="kx-results-note">
              {error && <span className="kx-warn small">{error}</span>}
              {report && !report.windowClosed && <span className="kx-pill kx-pill-warn">Window still open</span>}
              {report && !current && (
                <span className="kx-pill kx-pill-warn">
                  {`Ran at ${cents(report.threshold)}, ${report.windowMinutes} min${report.allSeries ? ', all stats' : ''}. Run again for current settings`}
                </span>
              )}
            </div>
          )}
        </div>
        <div className="kx-actions">
          <button type="button" className="action-button" onClick={onAnalyze} disabled={loading} aria-label={`${report ? 'Run again' : 'Analyze'}: ${what}`}>
            {loading ? 'Reading…' : report ? 'Run again' : 'Analyze'}
          </button>
          <button
            type="button"
            id={`kx-disc-${item.id}`}
            className="kx-disclose"
            aria-expanded={open}
            aria-controls={reportId}
            aria-label={`${open ? 'Hide' : 'Show'} report for ${what}`}
            onClick={onToggle}
          >
            <Chevron />
          </button>
          <button type="button" className="action-button kx-delete" onClick={onDelete} aria-label={`Delete ${what}`}>
            Delete
          </button>
        </div>
      </div>
      {open && (
        <div className="kx-event-report" id={reportId}>
          {loading && <p className="muted small">Pulling candles and trades for each market…</p>}
          {!loading && !report && !error && (
            <p className="muted small">
              Not analyzed yet.{' '}
              <button type="button" className="action-button" onClick={onAnalyze}>
                Analyze
              </button>
            </p>
          )}
          {error && <div className="error">{error}</div>}
          {report && <ReportView report={report} token={token} reason={reason} bet={bet} stake={stake} reaction={reaction} />}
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
  const [rowHoverId, setRowHoverId] = useState<number | null>(null)
  const [stakeText, setStakeText] = useState('100')
  const stake = Math.min(100000, Math.max(0, Number(stakeText) || 0))
  const [reaction, setReaction] = useState<number>(60)
  const [settlements, setSettlements] = useState<Record<string, KalshiSettlement>>({})
  const [settleError, setSettleError] = useState<string | null>(null)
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

  // Nights, newest first. The API caps the list at 500, so the oldest night may be missing its early events.
  const nightCounts = new Map<string, number>()
  for (const n of news) nightCounts.set(nightKey(n.ts), (nightCounts.get(nightKey(n.ts)) ?? 0) + 1)
  const nights = [...nightCounts.keys()].sort().reverse()
  const night = pickedNight && nightCounts.has(pickedNight) ? pickedNight : (nights[0] ?? null)
  const nightNews = night ? news.filter((n) => nightKey(n.ts) === night) : []
  // "Now" by Kalshi's clock (the machine clock has been 99 minutes off before), so "tonight" flips at the right 6 AM.
  const kalshiNowMs = Date.now() + (status.kalshiClockOffsetSeconds ?? 0) * 1000
  const tonight = night != null && night === nightKey(new Date(kalshiNowMs).toISOString())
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
  // asked again (when a new report arrives, and with tonight's 30 s refresh).
  const unsettled = [
    ...new Set(
      nightNews.flatMap((n) => {
        const r = reports[n.id]?.report
        return r && r.windowClosed ? r.rows.filter((x) => !x.problem && (x.preBid != null || x.preAsk != null)).map((x) => x.ticker) : []
      }),
    ),
  ]
    .filter((t) => settlements[t]?.status !== 'finalized')
    .sort()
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
    // Two at a time: each report is itself a burst of Kalshi calls.
    let next = 0
    async function worker() {
      while (next < ids.length) {
        if (id !== run.current) return
        const i = next++
        await fetchOne(ids[i], s)
        if (id !== run.current) return
        setDone((d) => d + 1)
      }
    }
    await Promise.all([worker(), worker()])
    if (id === run.current) setBusy(false)
  }

  function analyseOne(id: number) {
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

  async function remove(item: KalshiNews, index: number) {
    if (!window.confirm(`Delete the ${item.team} news from ${when(item.ts)}? This can't be undone.`)) return
    try {
      await deleteKalshiNews(token, item.id)
      const next = news[index + 1] ?? news[index - 1]
      pendingFocus.current = { gone: item.id, to: next ? next.id : 'h2' }
      onChange()
    } catch (e) {
      patch(item.id, { error: errorText(e) })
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
  // No player named: the report covers the whole team, and a star's absence moves teammates the other way, so one side
  // on every line would be wrong (CR-03). The same player again while his earlier bet's window is open: the same markets
  // would be bet twice and one outcome counted twice (CR-05).
  const skipReason = (n: KalshiNews, r: KalshiReport): string | null => {
    const who = subjectOf(n)
    if (!who) return 'no player named, so no side to take'
    const t = Date.parse(n.ts)
    const earlier = nightNews.find(
      (o) => o.id !== n.id && subjectOf(o) === who && Date.parse(o.ts) < t && t - Date.parse(o.ts) < r.windowMinutes * 60_000,
    )
    return earlier ? `${who}'s bet from ${clock(earlier.ts)} is still open` : null
  }
  const bets: Record<number, EventBet> = {}
  for (const n of nightNews) {
    const r = reports[n.id]?.report
    if (r) bets[n.id] = eventBet(r, settlements, { stake, reactionSeconds: reaction, feeRate: status.takerFeeRate, skip: skipReason(n, r) })
  }
  const night$ = nightBets(Object.values(bets))
  const windowMin = analysed[0]?.windowMinutes ?? settings.windowMinutes
  const mixedWindows = analysed.some((r) => r.windowMinutes !== windowMin)
  const scalarLines = Object.values(bets).reduce((a, b) => a + b.linesScalar, 0)
  const rodeLines = Object.values(bets).reduce((a, b) => a + b.linesRode, 0)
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
  const nowMs = tonight && status.kalshiClockOffsetSeconds != null ? kalshiNowMs : null
  const nightEvents = nightNews.length
  const nightLabelText = night ? `${nightLabel(night)}${tonight ? ' (tonight)' : ''}` : ''

  // Group by night, keeping the list's own order. The list only holds the selected night, so this is one group.
  const days: { key: string; label: string; items: { n: KalshiNews; index: number }[] }[] = []
  news.forEach((n, index) => {
    if (nightKey(n.ts) !== night) return
    const key = nightKey(n.ts)
    let d = days[days.length - 1]
    if (!d || d.key !== key) {
      d = { key, label: dayLabel(n.ts, kalshiNowMs), items: [] }
      days.push(d)
    }
    d.items.push({ n, index })
  })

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
      <div className="panel-head">
        <h2 id="kx-bets-h">If we&rsquo;d bet on the news</h2>
        {nights.length > 0 && night && (
          <label className="kx-field kx-night">
            Night
            <select value={night} onChange={(e) => setPickedNight(e.target.value)}>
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
          <p className="kx-bet-lede">{`None of the ${plural(analysed.length, 'analyzed event', 'analyzed events')} pointed one way clearly enough to bet.`}</p>
          {analysed.length < nightEvents && runButton}
        </>
      ) : (
        <>
          <div className="kx-bet-answer">
            <div className="kx-bet-big">
              <div className={`us-big mono ${night$.soldPnl < 0 ? 'kx-neg' : 'kx-pos'}`}>{night$.soldEvents ? signed(night$.soldPnl) : '–'}</div>
              <div className="kx-bet-label">{`if we sold ${windowMin} minutes later${mixedWindows ? ' (some ran with another window)' : ''}`}</div>
              <div className="muted small">{night$.soldEvents ? `won ${night$.soldWins} of ${plural(night$.soldEvents, 'bet', 'bets')}` : 'waiting on open windows or settlements'}
                {rodeLines > 0 && `; ${plural(rodeLines, 'line', 'lines')} had nothing to sell into, so held`}</div>
            </div>
            <div className="kx-bet-big">
              <div className={`us-big mono ${night$.heldPnl < 0 ? 'kx-neg' : 'kx-pos'}`}>{night$.heldEvents ? signed(night$.heldPnl) : '–'}</div>
              <div className="kx-bet-label">if we held until Kalshi settled</div>
              <div className="muted small">
                {night$.heldEvents ? `won ${night$.heldWins} of ${plural(night$.heldEvents, 'bet', 'bets')}` : 'nothing settled yet'}
                {night$.heldPending > 0 && `, ${night$.heldPending} still waiting`}
              </div>
            </div>
            <div className="kx-bet-big">
              <div className="us-big mono">{money(night$.staked)}</div>
              <div className="kx-bet-label">{`staked on ${plural(night$.bets, 'bet', 'bets')}`}</div>
              <div className="muted small">
                {`${analysed.length} of ${nightEvents} events worked out`}
                {night$.noSide > 0 && `, ${night$.noSide} with no clear side`}
                {night$.skipped > 0 && `, ${night$.skipped} skipped (no player named, or a repeat while the first bet was open)`}
              </div>
            </div>
          </div>
          <p className="kx-bet-lede">
            {`Each bet: ${money(stake)} split across the player's lines, ${reactionText(reaction)} after the news, on the side the prices then moved toward.`}
          </p>
          {scalarLines > 0 && (
            <p className="kx-warn small">
              {`${plural(scalarLines, 'line', 'lines')} settled at a "fair price" because the player didn't play. That is Kalshi's rule, so a bet on "he's out" only pays if you sell before the game.`}
            </p>
          )}
          {autoEvents > 0 && (
            <p className="muted small">
              {`${plural(autoEvents, 'bet is', 'bets are')} on automatic events, which have no tweet time: the clock starts at the first price move. You'd only be that quick if you saw the news before the market moved.`}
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
            Fees: {status.takerFeeRate} × p × (1 − p) per contract, on the buy and on the sale, rounded up to the cent. That rate has
            not been checked against Kalshi&rsquo;s fee page. No fee at settlement.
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
          <span className="muted small">{plural(news.length, 'event', 'events')}</span>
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
      ) : (
        days.map((d) => (
          <div key={d.key}>
            <h3 className="kx-day">{d.label}</h3>
            <ul className="row-list kx-events">
              {d.items.map(({ n, index }) => (
                <EventRow
                  key={n.id}
                  item={n}
                  entry={reports[n.id]}
                  settings={settings}
                  isNew={n.id > seenMaxId.current}
                  open={open.has(n.id)}
                  reason={reasons[n.id]}
                  hot={hotId === n.id}
                  token={token}
                  bet={bets[n.id] ?? null}
                  stake={stake}
                  reaction={reaction}
                  onHover={(on) => setRowHoverId(on ? n.id : null)}
                  onToggle={() => toggle(n.id)}
                  onAnalyze={() => analyseOne(n.id)}
                  onDelete={() => void remove(n, index)}
                />
              ))}
            </ul>
          </div>
        ))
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
