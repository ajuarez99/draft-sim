import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import PageHeader from '../components/PageHeader'
import {
  deleteKalshiNews,
  getKalshiGames,
  getKalshiNews,
  getKalshiReport,
  getKalshiStatus,
  logKalshiNews,
  setKalshiDetector,
  setKalshiPoller,
  type KalshiGame,
  type KalshiLogged,
  type KalshiMarketRow,
  type KalshiNews,
  type KalshiReport,
  type KalshiStatus,
} from '../api'
import { AdminTokenRequiredError } from '../apiError'
import { readToken, writeToken } from '../adminToken'

/**
 * Kalshi stale-prop watcher (claude/kalshi-stale-watch.md). Unlisted like /admin/usage; the backend's admin token is
 * the gate. Read-only against Kalshi: it logs news times and measures how long NBA player props kept their pre-news
 * quote and how much traded at it. It never places an order.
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

const cents = (v: number | null | undefined) => (v == null ? '–' : `${Math.round(v * 100)}¢`)
const quote = (bid: number | null, ask: number | null) => `${cents(bid)} / ${cents(ask)}`
const qty = (v: number | null | undefined) =>
  v == null ? '–' : v.toLocaleString('en-US', { maximumFractionDigits: v < 10 ? 2 : 0 })
const money = (v: number | null | undefined) =>
  v == null ? '–' : `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function when(iso: string | null): string {
  if (!iso) return '–'
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'America/New_York',
  })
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

// ---- Caveats ---------------------------------------------------------------------------------

function Caveats({ status }: { status: KalshiStatus }) {
  return (
    <details className="panel kx-caveats">
      <summary>How to read this</summary>
      <ul className="us-notes">
        <li>
          Read-only. This page reads Kalshi&rsquo;s public market data. It never places, cancels or prices an order.
        </li>
        <li>
          Without the poller, timing comes from Kalshi&rsquo;s 1-minute candles, so a delay is a range (&ldquo;100–160 s&rdquo;),
          not a point. If a move falls in the minute that contains the news time, it may have happened before the news. Those
          rows are marked.
        </li>
        <li>
          With the poller running across the news time, timing comes from its own quotes and is exact to the poll interval
          ({status.poller.intervalSeconds} s).
        </li>
        <li>
          &ldquo;Moved&rdquo; means bid or ask changed by at least the threshold. The {cents(status.defaultThreshold)} default
          came from the original script and is arbitrary.
        </li>
        <li>
          A stale fill is a taker trade within {cents(status.staleTolerance)} of the pre-news quote, on the side the taker
          hit: YES bought at the old ask, or YES sold at the old bid. Every other trade in the window is counted only in
          &ldquo;traded&rdquo;.
        </li>
        <li>
          Edge is an estimate before fees: how far the post-move midpoint ended up from each stale fill, in the taker&rsquo;s
          favour. It can be negative. Fee is {status.takerFeeRate} × p × (1 − p) per contract, a figure from the handoff
          that has not been checked against Kalshi&rsquo;s fee schedule.
        </li>
        <li>
          &ldquo;Pulled&rdquo; means the first change was a side of the old quote disappearing (its owner cancelled) rather than a
          new price. Kalshi shows an empty side as 0¢ bid or 100¢ ask; those are treated as no quote, never as a price.
        </li>
        <li>Stale fills, edge and fee are counted only for markets that moved. A market that never moved had no stale quote.</li>
        <li>
          Edge uses the midpoint right after the first move, so it understates a move that kept going. It needs both sides
          quoted after the move, otherwise it shows &ldquo;–&rdquo;.
        </li>
        <li>Matching uses the player&rsquo;s team from the market ticker, not both teams in the game.</li>
        <li>
          All times come from Kalshi&rsquo;s clock, not this computer&rsquo;s.
          {status.kalshiClockOffsetSeconds != null && Math.abs(status.kalshiClockOffsetSeconds) >= 5
            ? ` The server's own clock is ${Math.abs(status.kalshiClockOffsetSeconds)} s ${status.kalshiClockOffsetSeconds > 0 ? 'behind' : 'ahead of'} Kalshi's, so it is worth fixing, but the numbers here already allow for it.`
            : ''}
        </li>
        <li>Times are US Eastern.</li>
      </ul>
    </details>
  )
}

// ---- Automatic detector ----------------------------------------------------------------------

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

  return (
    <section className="panel kx-poller" aria-label="Automatic news detector">
      <div className="panel-head">
        <h2>Automatic news</h2>
        <span className={`kx-pill${d.running ? ' kx-pill-on' : ''}`}>{d.running ? 'Watching' : 'Paused'}</span>
      </div>
      <p className="muted small">
        Logs news by itself. Every {d.tickSeconds} s it reads every NBA prop on Kalshi for games that haven&rsquo;t tipped off
        (ESPN&rsquo;s scoreboard decides). When at least {d.minMarkets} of one player&rsquo;s markets, and at least{' '}
        {Math.round(d.minShare * 100)}% of them, move {Math.round(Number(d.threshold) * 100)}¢ or get pulled within{' '}
        {d.windowSeconds} s, it logs that as news, timed at the first move. It adds ESPN&rsquo;s injury note when ESPN has
        one. These thresholds are a starting guess, not tuned.
      </p>
      <div className="kx-row">
        <button type="button" className="action-button" disabled={busy} onClick={toggle}>
          {d.running ? 'Pause' : 'Resume'}
        </button>
      </div>
      <dl className="kx-facts">
        <div>
          <dt>Last check</dt>
          <dd className="mono">{when(d.lastTickAt)}</dd>
        </div>
        <div>
          <dt>Pre-game games watched</dt>
          <dd>{d.preGameGames.length === 0 ? 'none right now' : d.preGameGames.join(', ')}</dd>
        </div>
        <div>
          <dt>Markets watched</dt>
          <dd className="mono">{qty(d.marketsWatched)}</dd>
        </div>
        <div>
          <dt>Detections since restart</dt>
          <dd className="mono">{`${d.detections}${d.lastDetectionAt ? `, last ${when(d.lastDetectionAt)}` : ''}`}</dd>
        </div>
      </dl>
      {d.unmatchedKalshiTeams.length > 0 && (
        <p className="muted small">
          Not watched because ESPN has no matching game (check the team-code mapping): {d.unmatchedKalshiTeams.join(', ')}
        </p>
      )}
      {d.lastError && <p className="kx-warn small">Last check failed: {d.lastError}</p>}
      {error && <div className="error">{error}</div>}
    </section>
  )
}

// ---- Poller ----------------------------------------------------------------------------------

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

  return (
    <section className="panel kx-poller" aria-label="Live poller">
      <div className="panel-head">
        <h2>Live poller</h2>
        <span className={`kx-pill${p.running ? ' kx-pill-on' : ''}`}>{p.running ? 'Running' : 'Off'}</span>
      </div>
      <p className="muted small">
        Optional. Saves a quote each time a bid or ask price changes, so delays are exact to the interval. Turn it on before
        a news window, not all day: on the night it was built, points markets alone changed about 9 times a second. It turns
        itself off after the hours you set, on every deploy or restart, and deletes stored quotes older than{' '}
        {status.retentionDays} days each time it starts.
      </p>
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
      <dl className="kx-facts">
        <div>
          <dt>{p.running ? 'Turns itself off' : 'Last stopped'}</dt>
          <dd className="mono">{p.running ? when(p.stopsAt) : (p.stoppedReason ?? '–')}</dd>
        </div>
        <div>
          <dt>Last poll</dt>
          <dd className="mono">{when(p.lastPollAt)}</dd>
        </div>
        <div>
          <dt>Markets in last poll</dt>
          <dd className="mono">{qty(p.lastMarketCount)}</dd>
        </div>
        <div>
          <dt>Quote changes stored</dt>
          <dd className="mono">{qty(status.quotesStored)}</dd>
        </div>
        <div>
          <dt>Stored from</dt>
          <dd className="mono">{status.firstQuoteAt ? `${when(status.firstQuoteAt)} to ${when(status.lastQuoteAt)}` : 'nothing yet'}</dd>
        </div>
      </dl>
      {p.lastError && <p className="kx-warn small">Last poll error: {p.lastError}</p>}
      {error && <div className="error">{error}</div>}
    </section>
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
    <section className="panel kx-log" aria-label="Log news">
      <div className="panel-head">
        <h2>Log news</h2>
        <span className="muted small">Saves the time and a snapshot of the team&rsquo;s open props</span>
      </div>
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
            Logged <strong>{logged.news.team}</strong> at {when(logged.news.ts)}. {logged.marketsStored} open{' '}
            {logged.marketsStored === 1 ? 'market' : 'markets'} saved for the report.
            {logged.props.length > 0 ? ' What they show right now:' : ' Nothing matched the player filter.'}
          </p>
          {logged.props.length > 0 && (
            <div className="kx-scroll">
              <table className="us-table kx-table">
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
          )}
        </div>
      )}
    </section>
  )
}

// ---- Report ----------------------------------------------------------------------------------

function ReportView({ report }: { report: KalshiReport }) {
  const s = report.summary
  const net = s.edgeEstimate - s.feeEstimate
  return (
    <div className="kx-report">
      <div className="kx-stats">
        <div>
          <div className="us-big mono">{`${s.marketsMoved} of ${s.marketsChecked}`}</div>
          <div className="muted small">markets moved {cents(report.threshold)}+ within {report.windowMinutes} min</div>
        </div>
        <div>
          <div className="us-big mono">{s.medianDelayHighSeconds == null ? '–' : `≤ ${s.medianDelayHighSeconds} s`}</div>
          <div className="muted small">median delay (upper bound)</div>
        </div>
        <div>
          <div className="us-big mono">{qty(s.staleContracts)}</div>
          <div className="muted small">contracts filled at the stale quote</div>
        </div>
        <div>
          <div className={`us-big mono${net < 0 ? ' us-big-warn' : ''}`}>{money(net)}</div>
          <div className="muted small">{`edge ${money(s.edgeEstimate)} minus fees ${money(s.feeEstimate)} (estimate)`}</div>
        </div>
      </div>
      {!report.windowClosed && (
        <p className="kx-warn small">The window is still open, so these numbers can still change. Run it again later.</p>
      )}
      {report.marketsFromNow && (
        <p className="kx-warn small">
          No markets were saved when this was logged, so these are the team&rsquo;s markets open now. They may be a different
          game.
        </p>
      )}
      {report.marketsSkippedByCap > 0 && (
        <p className="kx-warn small">{report.marketsSkippedByCap} markets were left out to cap Kalshi calls. Add a player to narrow it.</p>
      )}
      {report.rows.length === 0 ? (
        <p className="us-empty muted small">No markets matched. Kalshi lists a prop only while the player isn&rsquo;t Out or Doubtful.</p>
      ) : (
        <div className="kx-scroll">
          <table className="us-table kx-table">
            <thead>
              <tr>
                <th scope="col">Market</th>
                <th scope="col">Stat</th>
                <th scope="col" className="us-num">Before (bid / ask)</th>
                <th scope="col" className="us-num">After</th>
                <th scope="col" className="us-num">Delay</th>
                <th scope="col" className="us-num">Traded</th>
                <th scope="col" className="us-num">Stale fills</th>
                <th scope="col" className="us-num">Edge est.</th>
                <th scope="col" className="us-num">Fee est.</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((r) => (
                <tr key={r.ticker} className={r.delayHighSeconds == null ? 'kx-dim' : undefined}>
                  <th scope="row">
                    {r.label}
                    {r.problem && <div className="kx-warn small">{r.problem}</div>}
                    {r.movedInNewsMinute && <div className="kx-warn small">moved in the news minute, possibly before the news</div>}
                  </th>
                  <td className="muted kx-nowrap">{SERIES_NAME[r.series] ?? r.series}</td>
                  <td className="us-num mono">{quote(r.preBid, r.preAsk)}</td>
                  <td className="us-num mono">{r.delayHighSeconds == null ? '–' : quote(r.postBid, r.postAsk)}</td>
                  <td className="us-num mono">{r.problem ? '–' : delayText(r)}</td>
                  <td className="us-num mono">{r.tradedContracts == null ? '–' : `${qty(r.tradedContracts)} (${r.trades})`}</td>
                  <td className="us-num mono">{r.staleContracts == null ? '–' : `${qty(r.staleContracts)} (${r.staleTrades})`}</td>
                  <td className="us-num mono">{money(r.edgeEstimate)}</td>
                  <td className="us-num mono">{money(r.feeEstimate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">Traded and stale fills are contracts, with the number of trades in brackets.</p>
        </div>
      )}
    </div>
  )
}

type Settings = { threshold: number; windowMinutes: number; allSeries: boolean }

function NewsItem({ token, item, settings, onDeleted }: { token: string; item: KalshiNews; settings: Settings; onDeleted: () => void }) {
  const [report, setReport] = useState<KalshiReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)

  async function analyse() {
    setOpen(true)
    setLoading(true)
    setError(null)
    setReport(null)
    try {
      setReport(await getKalshiReport(token, item.id, settings.threshold, settings.windowMinutes, settings.allSeries))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setLoading(false)
    }
  }

  async function remove() {
    if (!window.confirm(`Delete the ${item.team} news from ${when(item.ts)}? This can't be undone.`)) return
    try {
      await deleteKalshiNews(token, item.id)
      onDeleted()
    } catch (e) {
      setError(errorText(e))
    }
  }

  return (
    <li className="kx-news">
      <div className="kx-news-head">
        <span className="kx-team">{item.team}</span>
        <div className="kx-news-main">
          <div>
            {item.note || <span className="muted">No note</span>}
            {item.player && <span className="kx-pill">{item.player}</span>}
            {item.source === 'auto' && <span className="kx-pill kx-pill-auto">Auto</span>}
          </div>
          <div className="muted small mono">{when(item.ts)}</div>
        </div>
        <div className="kx-news-actions">
          <button type="button" className="action-button" onClick={analyse} disabled={loading}>
            {loading ? 'Reading Kalshi…' : report ? 'Run again' : 'Analyze'}
          </button>
          {open && (
            <button type="button" className="chip" onClick={() => setOpen(false)}>
              Hide
            </button>
          )}
          <button type="button" className="chip kx-delete" onClick={remove} aria-label={`Delete ${item.team} news from ${when(item.ts)}`}>
            Delete
          </button>
        </div>
      </div>
      {open && (
        <>
          {error && <div className="error">{error}</div>}
          {loading && <p className="muted small">Pulling candles and trades for each market…</p>}
          {report && <ReportView report={report} />}
        </>
      )}
    </li>
  )
}

// ---- Every event at once ---------------------------------------------------------------------

type AllRow = { news: KalshiNews; report: KalshiReport | null; error: string | null }

/** One line per logged event, then the totals: the "is this worth it" view, without opening each event. */
function AnalyzeAll({ token, news, settings }: { token: string; news: KalshiNews[]; settings: Settings }) {
  const [rows, setRows] = useState<AllRow[] | null>(null)
  const [done, setDone] = useState(0)
  const [busy, setBusy] = useState(false)
  const run = useRef(0)

  async function analyseAll() {
    const id = ++run.current
    setBusy(true)
    setDone(0)
    const out: AllRow[] = news.map((n) => ({ news: n, report: null, error: null }))
    setRows([...out])
    // Two at a time: each report is itself a burst of Kalshi calls.
    let next = 0
    async function worker() {
      while (next < out.length) {
        const i = next++
        try {
          out[i] = { ...out[i], report: await getKalshiReport(token, out[i].news.id, settings.threshold, settings.windowMinutes, settings.allSeries) }
        } catch (e) {
          out[i] = { ...out[i], error: errorText(e) }
        }
        if (id !== run.current) return
        setRows([...out])
        setDone((d) => d + 1)
      }
    }
    await Promise.all([worker(), worker()])
    if (id === run.current) setBusy(false)
  }

  const finished = (rows ?? []).filter((r) => r.report)
  const total = finished.reduce(
    (acc, r) => {
      const s = r.report!.summary
      return {
        moved: acc.moved + s.marketsMoved,
        checked: acc.checked + s.marketsChecked,
        stale: acc.stale + s.staleContracts,
        edge: acc.edge + s.edgeEstimate,
        fee: acc.fee + s.feeEstimate,
      }
    },
    { moved: 0, checked: 0, stale: 0, edge: 0, fee: 0 },
  )

  return (
    <div className="kx-all">
      <div className="kx-row">
        <button type="button" className="action-button" onClick={analyseAll} disabled={busy || news.length === 0}>
          {busy ? `Analyzing ${done} of ${news.length}…` : 'Analyze all'}
        </button>
        <span className="muted small">One line per event, with the same settings as above.</span>
      </div>
      {rows && (
        <div className="kx-scroll">
          <table className="us-table kx-table">
            <thead>
              <tr>
                <th scope="col">News</th>
                <th scope="col" className="us-num">Moved</th>
                <th scope="col" className="us-num">Median delay</th>
                <th scope="col" className="us-num">Stale fills</th>
                <th scope="col" className="us-num">Edge − fees (est.)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const s = r.report?.summary
                return (
                  <tr key={r.news.id}>
                    <th scope="row">
                      <span className="mono">{r.news.team}</span> <span className="muted small">{when(r.news.ts)}</span>
                      {r.news.source === 'auto' && <span className="kx-pill kx-pill-auto">Auto</span>}
                      {r.error && <div className="kx-warn small">{r.error}</div>}
                      {r.report && !r.report.windowClosed && <div className="kx-warn small">window still open</div>}
                    </th>
                    <td className="us-num mono">{s ? `${s.marketsMoved} of ${s.marketsChecked}` : r.error ? '–' : '…'}</td>
                    <td className="us-num mono">{s?.medianDelayHighSeconds == null ? '–' : `≤ ${s.medianDelayHighSeconds} s`}</td>
                    <td className="us-num mono">{s ? qty(s.staleContracts) : '–'}</td>
                    <td className="us-num mono">{s ? money(s.edgeEstimate - s.feeEstimate) : '–'}</td>
                  </tr>
                )
              })}
            </tbody>
            {finished.length > 0 && (
              <tfoot>
                <tr>
                  <th scope="row">{`All ${finished.length} analyzed`}</th>
                  <td className="us-num mono">{`${total.moved} of ${total.checked}`}</td>
                  <td className="us-num mono">–</td>
                  <td className="us-num mono">{qty(total.stale)}</td>
                  <td className={`us-num mono${total.edge - total.fee < 0 ? ' kx-warn' : ''}`}>{money(total.edge - total.fee)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  )
}

function NewsList({ token, news, onChange, status }: { token: string; news: KalshiNews[]; onChange: () => void; status: KalshiStatus }) {
  const [settings, setSettings] = useState<Settings>({
    threshold: status.defaultThreshold,
    windowMinutes: status.defaultWindowMinutes,
    allSeries: false,
  })
  return (
    <section className="panel kx-list" aria-label="Logged news">
      <div className="panel-head">
        <h2>Logged news</h2>
        <span className="muted small">{`${news.length} ${news.length === 1 ? 'event' : 'events'}`}</span>
      </div>
      <div className="kx-row">
        <label className="kx-field">
          Move threshold
          <input
            type="number"
            min={1}
            max={50}
            value={Math.round(settings.threshold * 100)}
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
        <label className="kx-field">
          <input type="checkbox" checked={settings.allSeries} onChange={(e) => setSettings({ ...settings, allSeries: e.target.checked })} />
          All stats, not just points, when no player is set
        </label>
      </div>
      <AnalyzeAll token={token} news={news} settings={settings} />
      {news.length === 0 ? (
        <p className="us-empty muted small">Nothing logged yet. When a beat writer posts injury or lineup news, log it above.</p>
      ) : (
        <ul className="kx-news-list">
          {news.map((n) => (
            <NewsItem key={n.id} token={token} item={n} settings={settings} onDeleted={onChange} />
          ))}
        </ul>
      )}
    </section>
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

  // Keep the poller panel current while it runs.
  useEffect(() => {
    if (!token || !status?.poller.running) return
    const h = window.setInterval(() => void load(token), 15_000)
    return () => window.clearInterval(h)
  }, [token, status?.poller.running, load])

  function submitToken(e: FormEvent) {
    e.preventDefault()
    const t = draftToken.trim()
    if (!t) return
    writeToken(t)
    setRefused(false)
    setDraftToken('')
    setToken(t)
  }

  const header = (
    <PageHeader
      eyebrow="Admin"
      title="Kalshi stale props"
      sub="How long NBA player props keep their old price after injury news, and how much trades at it."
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
          <LogNews token={token} onLogged={() => void load(token)} />
          <NewsList token={token} news={news} status={status} onChange={() => void load(token)} />
          <Detector token={token} status={status} onChange={() => void load(token)} />
          <Poller token={token} status={status} onChange={() => void load(token)} />
          <Caveats status={status} />
        </>
      )}
    </div>
  )
}
