// Types mirror the Java records in engine/SimulationResult.java. They are
// hand-maintained; if you change a record over there, change it here.
import { AdminTokenRequiredError, ApiError, isNotFound } from './apiError'

import { currentUserId } from './user'
import { dropGuestId, guestId, peekGuestId } from './guest'
import { getSessionToken, holdsSession, lock, renewSession, startSession } from './leaguesLock'

export type PlayerRef = {
  id: number
  sleeperId: string
  name: string
  // Football: QB/RB/WR/TE/K/DEF. Basketball: PG/SG/SF/PF/C (verified live via
  // GET /api/board?sport=nba, multi-sport-and-rebrand.md Phase 6). Kept as one
  // flat union rather than a per-sport generic -- nothing here narrows which
  // sport's board it came from, so a caller that must not mix the two sports'
  // positions (a filter chip row, a slot-eligibility check, the pick-run
  // detector) needs its own sport-scoped list; see positions.ts.
  position: 'QB' | 'RB' | 'WR' | 'TE' | 'K' | 'DEF' | 'PG' | 'SG' | 'SF' | 'PF' | 'C'
  // Full eligible list in stored order: for NBA, Sleeper's primary position first, the rest in Sleeper's order (not a ranking). Optional
  // only because of the split deploy (an older backend omits it). Never treat
  // `position` as primary in draft-room labels (spec 025 FR-002); use
  // eligiblePositions() in positions.ts.
  positions?: PlayerRef['position'][]
  team: string | null
  adp: number
  // 999 is Sleeper's own "no rank" sentinel (BoardService's default, never
  // null) -- a "{position}{positionalRank}" label must special-case it rather
  // than rendering "RB999".
  positionalRank: number
  // First-season player: Sleeper's years_exp is 0 (Player.isRookie() on the backend). It is
  // Sleeper's figure as of the last player ingest, so it describes the current season only.
  // Optional because of the split deploy: an older backend omits it, and then the rooms offer
  // no rookie filter at all rather than one that matches nobody (see rookie.ts).
  rookie?: boolean
}

export type Candidate = { player: PlayerRef; probability: number }

export type PredictedPick = {
  pickNo: number
  round: number
  slot: number
  manager: string
  avatarId: string | null
  player: PlayerRef
  /** Marginal: share of runs this player went at this pick. Not the board's probability. */
  probability: number
  /** False when the most-voted player at this pick was already assigned earlier. */
  isModal: boolean
  alternatives: Candidate[]
}

export type AvailabilityRow = {
  player: PlayerRef
  // pick number -> probability he is still there
  survivalByPick: Record<string, number>
}

export type Provenance = 'NEUTRAL' | 'STATED' | 'FITTED' | 'BLENDED'

// The backend's Sport enum is @JsonValue-serialized by its lowercase code, the
// same wire form the `?sport=` query params and the `league.sport` column use
// (multi-sport-and-rebrand.md Phase 2) -- not the Java enum name.
export type Sport = 'nfl' | 'nba'

export type Confidence = {
  draftsObserved: number
  scoreablePicks: number
  managersWithHistory: number
  /** Seats running on what you typed, with no history behind them. */
  managersStated: number
  /** Seats with neither history nor stated tendencies. */
  managersNeutral: number
  totalSeats: number
  boardSource: string
  caveats: string[]
}

export type SimulationResult = {
  iterations: number
  temperature: number
  teams: number
  rounds: number
  mySlot: number
  myPicks: number[]
  board: PredictedPick[]
  availability: AvailabilityRow[]
  bestAvailable: Record<string, Candidate[]>
  confidence: Confidence
  // NOT added. multi-sport-and-rebrand.md Phase 6 calls for a `sport` field
  // here (same change as SeatsResponse below), but engine/SimulationResult.java
  // has no such field -- verified 2026-09-08 via MonteCarloRunner.java:161, its
  // one construction site, and by reading the record itself. Adding one would
  // mean widening a record the Phase-1-through-3 football-parity baseline
  // hashes the raw shape of (see that doc's Acceptance Criteria §1) for a field
  // this task doesn't need: every call site below sources `sport` from
  // SeatsResponse instead (fetched independently and already in hand wherever
  // a SimulationResult is displayed), so leaving this record alone was the
  // lower-risk path. Revisit together if the backend ever adds it for its own
  // reasons.
}

export type Seat = {
  slot: number
  managerId: number
  manager: string
  avatarId: string | null
  provenance: Provenance
  reachBias: number
  /** Picks earlier (+) or later (-) than the OTHER managers in the same draft room. Null with no scoreable picks. Display only. */
  relativeReachBias: number | null
  /** Standard error of relativeReachBias; null with fewer than 2 scoreable picks. Inside one SE reads as "drafts like the room". */
  relativeReachStdErr: number | null
  unpredictability: number
  positionalTilt: Record<string, number>
  note: string | null
  draftsObserved: number
  picksScored: number
}

export type SeatsResponse = {
  draftId: string
  teams: number
  rounds: number
  status: string
  seats: Seat[]
  /** Auto-detected slot for the configured app owner, or null if unconfigured/not in this league. */
  mySlot: number | null
  // Sleeper's raw flat slot list (e.g. ["QB","RB","RB","WR","WR","TE","FLEX",
  // "FLEX","K","DEF","BN",...]), same shape as league.roster_positions --
  // read-only, league/draft-level, constant across runs. Legitimately [] when
  // a league's roster settings haven't synced; see teamNeeds.ts.
  rosterPositions: string[]
  // Added alongside LeagueController.seats()'s `sport` (multi-sport-and-
  // rebrand.md Phase 6) -- resolved backend-side from the league row, same
  // lowercase code as DraftSummary.sport. This is the one place a page that
  // only has a draftId (DraftView, LiveDraftView) can learn which sport it's
  // showing without a second fetch; see positions.ts.
  sport: Sport
  /**
   * The Sleeper id of the draft's league (spec 023: the draft room links into
   * /leagues/{id}/players/...). Optional because the frontend can deploy ahead
   * of the backend (the 2026-09-14 white-page incident); undefined = unknown.
   */
  sleeperLeagueId?: string | null
  /** Sleeper draft type ("snake", "linear", ...). Optional for the same deploy-ordering reason; null = unknown. */
  draftType?: string | null
  /** Sleeper's per-pick timer in seconds; null = Sleeper sent none (never a default). Optional as above. */
  pickTimerSeconds?: number | null
  /**
   * The round from which snake parity flips; 0 means the draft never reverses.
   * `reversalRound` is what the engine actually uses -- the user's override if
   * they set one, otherwise `reversalRoundFromSleeper`. The two are shown side
   * by side rather than merged because this is the one assumption in the app
   * that was never verified against a real draft (multi-sport-and-rebrand.md,
   * "Assumed, not verified"): every draft this account can see is
   * `reversal_round: 0`, so nothing here has been executed against data.
   */
  reversalRound: number
  reversalRoundFromSleeper: number
  /**
   * True when the user has expressed an opinion at all -- not the same as
   * `reversalRound !== reversalRoundFromSleeper`. Pinning the value Sleeper
   * currently reports is a real choice, and it survives a re-ingest that moves
   * Sleeper's number; simply following Sleeper does not.
   */
  reversalRoundOverridden: boolean
  /** Whether this caller is the league's Sleeper commissioner: only they may change the reversal round. Mirrors LeagueController.seats(). */
  canCommission: boolean
}

export type SimRequest = {
  draftSleeperId: string
  mySlot: number
  iterations: number
  temperature: number
  startState?: Record<number, string>
  // Reproducibility escape hatch for diffing a refactor against a captured
  // baseline (multi-sport-and-rebrand.md). Omit/undefined = fresh, non-
  // reproducible seed, same as always. Nothing in the app sends this yet.
  seed?: number
}

export { ApiError, isNotFound }

async function apiError(res: Response): Promise<ApiError> {
  // Several controllers answer 404 with an empty body, so a parse failure is normal.
  const body: { error?: string; message?: string; code?: string } = await res.json().catch(() => ({}))
  const retryAfter = Number(res.headers?.get?.('Retry-After'))
  // Spec 046 C10: a 409 auction_draft carries a CODE in `error` and the sentence in `message`; the sentence is
  // what a reader should see (a football auction's live room shows the thrown message in its banner). Other
  // routes put their sentence in `error`, so this is not a general swap.
  const text = body.error === 'auction_draft' ? body.message ?? body.error : body.error ?? body.message
  return new ApiError(
    res.status,
    text ?? undefined,
    Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    // Spec 074 (PR-25): GUEST_LIMIT rides the `{"error": <sentence>, "code": "GUEST_LIMIT"}` body of the history
    // controllers (backend ErrorHandler); the sentence is `error`. Other 4xx bodies from those routes carry no code.
    typeof body.code === 'string' ? body.code : undefined,
  )
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw await apiError(res)
  return res.json() as Promise<T>
}

// Blank (local default) means every call below stays a same-origin relative
// path, exactly as it worked before this existed -- Vite's dev proxy and a
// same-origin production deploy both need nothing set. Only a split-origin
// deploy (DEPLOY.md: Vercel frontend + Fly/Railway backend) sets this.
const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '')

// Also blank locally -- API_TOKEN is unset by default, so there is no header
// to send and every route stays open, matching the backend's own default. See
// DEPLOY.md's warning: this ships to every browser that loads the page, which
// is fine for a private tool and not fine for one you hand out a link to.
export const API_TOKEN = import.meta.env.VITE_API_TOKEN

/** `/api/...` -> the full request URL, honoring VITE_API_BASE. */
export const apiUrl = (path: string) => `${API_BASE}${path}`

/**
 * Every call in this file goes through here instead of bare `fetch` so a
 * split-origin deploy and a bearer token are both a config change, not a
 * per-call edit. Does NOT cover `useLiveDraft.ts`'s EventSource -- the
 * browser's native EventSource can't set a request header at all, so
 * live-mode against a token-protected backend needs its own answer (a
 * query-string token the backend also accepts, most likely) before it can be
 * deployed. Not needed for same-origin or auth-off deploys.
 */
/** The league-session header, both directions (backend LeagueLockInterceptor.SESSION_HEADER). */
const SESSION_HEADER = 'X-League-Session'
const GUEST_HEADER = 'X-Guest-Id'
/** The routes the guest header may ride on: the Redraft game's, and nothing else. */
export const isHistoryPath = (path: string) => path === '/api/history' || path.startsWith('/api/history/')
/** The public pages (season pages, yesterday, a shared result) read no identity, so a read there never makes a guest id. */
const wantsGuestId = (path: string) => isHistoryPath(path) && !path.startsWith('/api/history/public/')

async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  if (API_TOKEN) headers.set('Authorization', `Bearer ${API_TOKEN}`)
  // Read synchronously off user.ts's module-level variable rather than a React
  // hook -- this function is plain, called from outside any component. Absent
  // when signed out, matching the backend's own no-header default.
  const userId = currentUserId()
  if (userId) headers.set('X-Sleeper-User', userId)
  // Spec 074 (T032): a visitor who is not signed in carries a guest id, but ONLY to the Redraft routes. The
  // league API never sees it, and a signed-in visitor never sends it (claimGuestGames passes both on purpose,
  // through init.headers, which wins because it is already set here).
  if (!headers.has('X-Sleeper-User') && !headers.has(GUEST_HEADER) && wantsGuestId(path)) headers.set(GUEST_HEADER, guestId())
  // The league site's session (leaguesLock.ts). Only the `leagues` build ever holds one, so on every other
  // build this is a no-op: no header, no behaviour change.
  const session = getSessionToken()
  if (session) headers.set(SESSION_HEADER, session)
  // A session RECORD held at send time, even an expired one that therefore sent no header: a 401 below still
  // means the server refuses the session this tab was working under, so it locks (CR-05).
  const heldAtSend = holdsSession()
  const sentAt = Date.now()
  const res = await fetch(apiUrl(path), { ...init, headers })
  await noteSessionOutcome(res, heldAtSend, sentAt)
  return res
}

/**
 * Sliding window and the refusal. A response that carries a renewed session is adopted (leaguesLock
 * decides whether the user was active enough to deserve it). A 401 `league_session_required` means the
 * server no longer honours the session we hold, so the site locks and the lock screen appears at the same
 * URL; the caller still gets its failed response and rejects as an ApiError like any other failure. The
 * body is read from a clone, so no caller's .json()/.text() is affected. Only reads when a session was
 * sent or held, so a build with no lock does nothing here.
 */
async function noteSessionOutcome(res: Response, heldAtSend: boolean, sentAt: number) {
  const renewed = res.headers?.get?.(SESSION_HEADER)
  if (renewed) renewSession(renewed, sentAt)
  if (!heldAtSend || !holdsSession() || res.status !== 401 || typeof res.clone !== 'function') return
  const body: { code?: string } | null = await res.clone().json().catch(() => null)
  if (body && body.code === 'league_session_required') lock('idle')
}

export const getSeats = (draftId: string) =>
  apiFetch(`/api/drafts/${draftId}/seats`).then(json<SeatsResponse>)

// Mirrors LeagueController.realBoard's response shape. The picks that actually
// happened -- distinct from PredictedPick, which is always the engine's guess.
export type RealPick = {
  pickNo: number
  round: number
  slot: number
  manager: string
  avatarId: string | null
  player: PlayerRef
  /** LeagueController.PickNaming.row: draft_pick.adp_at_time, the board when the pick was made. Null when never captured. */
  adpAtDraft?: number | null
}

export type RealDraftBoard = {
  draftId: string
  teams: number
  rounds: number
  status: string | null
  picks: RealPick[]
}

export const getRealDraftBoard = (draftId: string) =>
  apiFetch(`/api/drafts/${draftId}/board`).then(json<RealDraftBoard>)

// Mirrors DraftGradesService's records (spec 018, contracts/api.md C1), field for field.
export type ProductionBasis = 'WEEKLY_GAME' | 'WEEKLY_AVERAGE_GAME'
export type DraftGradesReason = 'NOT_CONFIGURED' | 'DRAFT_NOT_COMPLETE' | 'NO_SCORED_WEEKS' | 'AUCTION_DRAFT'

export type PickGrade = {
  pickNo: number
  round: number
  slot: number
  sleeperPlayerId: string
  playerName: string
  position: string | null
  production: number
  weeksPlayed: number
  slotBaseline: number | null
  valueOverSlot: number | null
  positionDrafted: number | null
  positionFinish: number | null
  countedForYou: number | null
  creditedForYou: number | null
  weeksStartedForYou: number | null
  weeksUnknownForYou: number | null
}

export type TeamGrade = {
  slot: number
  manager: string | null
  avatarId: string | null
  draftValue: number | null
  rank: number | null
  grade: string | null
  bestPickNo: number | null
  worstPickNo: number | null
}

export type DraftGrades = {
  draftId: string
  sport: Sport
  season: number
  available: boolean
  reason: DraftGradesReason | null
  productionBasis: ProductionBasis
  countedWeeks: number[]
  weeksCounted: number
  weeksMissingGameData: number[]
  gradesEarly: boolean
  earlyThresholdWeeks: number
  minPicksPerPosition: number | null
  excludedPicks: number
  unmappedPicks: number
  unpositionedPicks: number
  averageTeamRawValue: number | null
  picks: PickGrade[]
  teams: TeamGrade[]
  steals: number[]
  busts: number[]
}

export const getDraftGrades = (draftId: string) =>
  apiFetch(`/api/drafts/${draftId}/grades`).then(json<DraftGrades>)

// Mirrors LeagueController.pool: the head of the board in board order, with ids.
export const getDraftPool = (draftId: string, limit: number) =>
  apiFetch(`/api/drafts/${draftId}/pool?limit=${limit}`).then(json<PlayerRef[]>)

// Mirrors DraftRepository.DraftSummary (store/DraftRepository.java). Backs the picker screen.
export type DraftSummary = {
  id: number
  sleeperDraftId: string
  leagueId: number
  leagueName: string
  season: number
  teams: number
  rounds: number
  // Nullable: draft.status is a nullable column and Sleeper has been observed
  // returning a draft object without one. This type said non-null, so
  // DraftPicker did `d.status.replace(...)` and a single null row threw a
  // TypeError mid-render -- with no error boundary above it, that white-screens
  // the whole picker. Same stale-hand-maintained-type class as lessons.md #6.
  status: string | null
  startTime: string | null
  sleeperLeagueId: string
  // Sleeper's back-pointer to the same league's previous season; null for the
  // earliest one ingested. The picker groups seasons into one card per league
  // with it -- see leagueLineages() in DraftPicker.
  previousLeagueId: string | null
  // allWithLeague() is a deliberately mixed, sport-tagged list
  // (multi-sport-and-rebrand.md Phase 2), not one list per sport. Not yet
  // rendered anywhere; the sport pill is Phase 6.
  sport: Sport
  // Spec 035: where the league came from (draft.platform). Mirrors DraftSummary.platform in
  // DraftRepository.java. 'ESPN' leagues have no draft room: the picker links them to the league home.
  platform: Platform
  // Spec 046: draft.draft_type ('snake', 'auction', 'linear'). Mirrors DraftSummary.draftType. The web app
  // routes an 'auction' draft to the ADP page instead of the snake simulator (FR-015).
  draftType: string
}

/** Mirrors com.ballknowers.draftsim.domain.Platform. */
export type Platform = 'SLEEPER' | 'ESPN'

export const getDrafts = () => apiFetch('/api/drafts').then(json<DraftSummary[]>)

// --- claude/user-identity-and-onboarding.md §4a/§5: Sleeper-username identity ---

/** Mirrors SleeperUserController.user's response shape. */
export type SleeperUser = {
  sleeperUserId: string
  username: string
  displayName: string
  avatar: string | null
}

/**
 * The lookup's two outcomes, kept inside one 200 rather than split across a
 * status code -- see SleeperUserController.user's comment.
 */
type SleeperUserLookup = ({ found: true } & SleeperUser) | { found: false }

/**
 * null (not a thrown error) when Sleeper genuinely has no such username.
 *
 * A 404 is deliberately NOT that case any more. This used to read
 * `if (res.status === 404) return null`, which conflated "Sleeper has no such
 * name" with "this backend has no such route" -- and the second is a routine
 * state, not an exotic one, because the frontend and backend deploy
 * independently (DEPLOY.md: Vercel + Fly). The result was that the sign-in
 * gate told a visitor with a perfectly valid username to check their spelling,
 * with no way forward: the caller's retry path never fired. A 404 now throws
 * like any other unexpected status, so SignIn reaches its `unreachable` state
 * and offers a retry instead.
 */
export async function getSleeperUser(usernameOrId: string): Promise<SleeperUser | null> {
  const res = await apiFetch(`/api/sleeper/user/${encodeURIComponent(usernameOrId)}`)
  const body = await json<SleeperUserLookup>(res)
  return body.found ? body : null
}

/** Mirrors SleeperUserController.leagues' per-row response shape. */
export type SleeperLeague = {
  sleeperLeagueId: string
  name: string
  sport: Sport
  season: number
  totalRosters: number
  draftId: string | null
  status: string | null
  previousLeagueId: string | null
  /** Already has a `league` row in this app's own DB -- true means "Set up", not "start fresh". */
  ingested: boolean
}

export const getSleeperUserLeagues = (sleeperUserId: string) =>
  apiFetch(`/api/sleeper/users/${sleeperUserId}/leagues`).then(json<SleeperLeague[]>)

/**
 * One `event: state` frame from GET /api/drafts/{id}/live-stream (SSE, native
 * EventSource, GET). Mirrors the backend's LiveState record field-for-field,
 * hand-maintained per AGENTS.md -- if the record changes, change this in the
 * same commit.
 *
 * `status` is Sleeper's own word ("pre_draft" | "drafting" | "complete") and is
 * genuinely nullable: the column is, and Sleeper has been observed returning a
 * draft object without one (same class as DraftSummary.status above).
 *
 * `onTheClockSlot` is typed nullable on the same reasoning: a pre_draft or
 * complete draft has nobody on the clock. If the Java record turns out to
 * declare a primitive `int` there, narrow this and drop the null branches in
 * LiveStatusBar -- do not leave the two disagreeing.
 */
export type LiveState = {
  draftId: string
  status: string | null
  tracking: boolean
  picksMade: number
  lastPickNo: number
  totalPicks: number
  teams: number
  rounds: number
  seatsMapped: number
  onTheClockSlot: number | null
  /**
   * The last dozen picks that actually landed, oldest first -- the same shape
   * `RealPick` already mirrors for GET /drafts/{id}/board, because the backend
   * builds both through one helper (LeagueController.PickNaming).
   *
   * These are facts, and they are the only names on the live page that do not
   * have to wait for a simulation: everything else there comes out of
   * SimulationResult.board, which lands a debounce plus a full Monte Carlo run
   * after the pick did. Merge them over the projection's landed prefix rather
   * than beside it -- where they overlap, these win.
   */
  recentPicks: RealPick[]
  serverTime: string
}

/**
 * POST /api/drafts/{id}/track's response. The tick now runs synchronously on
 * the calling thread, so this doubles as the status refresh.
 *
 * `observed: false` means `status` is the stale DB value because Sleeper was
 * unreachable on that tick -- it must be presented as stale, not as fact.
 * `seatsMapped` is the draft-night health number: 0 means every seat is a
 * league-average bot.
 *
 * (The current controller also echoes `draftId` back; it isn't in the frozen
 * contract and nothing reads it, so it isn't mirrored here.)
 */
export type TrackResponse = {
  status: string | null
  observed: boolean
  tracking: boolean
  alreadyTracking: boolean
  seatsMapped: number
  teams: number
}

export const trackDraft = (sleeperDraftId: string) =>
  apiFetch(`/api/drafts/${sleeperDraftId}/track`, { method: 'POST' }).then(json<TrackResponse>)

// The setup stages below call /api/setup/*, NOT /api/ingest/*. The ingest routes
// now need the server's admin token (claude/audit-2026-09-28/01), which a browser
// must never hold; the setup routes do the same work but are authorised by
// membership instead (MemberSetupController): the caller must be signed in and
// appear in the league, by our own data or by Sleeper's league-users list.
//
// Scoped to the one league being added -- unlike /api/ingest/all, this doesn't
// re-download the entire player pool or rebuild the global board/profiles.
export const ingestLeague = (sleeperLeagueId: string) =>
  apiFetch(`/api/setup/league/${sleeperLeagueId}`, { method: 'POST' }).then(json<Record<string, unknown>>)

// The other setup stages, called individually rather than through one combined
// call -- claude/user-identity-and-onboarding.md §5d: `all` runs three sequential
// Sleeper crawls plus a rebuild and can exceed a 30-60s platform HTTP timeout on
// a first-ever ingest, and splitting it lets the UI show staged progress instead.
// (The player list is `refreshPlayers` below; there is no browser-facing twin of
// /api/ingest/players any more.)

/**
 * Mirrors RefreshController.players's body (contracts/refresh-api.md). `detail` is
 * null when the day's fetch was already done, and the backend builds this body
 * from a mutable map for that reason. A `FAILED` outcome comes with a 500, so a
 * caller normally sees it as a rejected promise rather than as this value.
 */
export type RefreshPlayersResult = {
  outcome: 'DONE' | 'SKIPPED_ALREADY_TODAY' | 'FAILED'
  detail: string | null
}

/**
 * The setup flow's player-list fetch, gated to once per sport per UTC day so a
 * burst of new leagues costs Sleeper one request, not one each (FR-009).
 * Needs a signed-in identity (the server refuses a header-less caller).
 */
export const refreshPlayers = (sport: Sport) =>
  apiFetch(`/api/refresh/players?sport=${sport}`, { method: 'POST' }).then(json<RefreshPlayersResult>)

export const ingestAdp = (sport: Sport) =>
  apiFetch(`/api/setup/adp?sport=${sport}`, { method: 'POST' }).then(json<Record<string, unknown>>)

export const ingestBoard = (sport: Sport) =>
  apiFetch(`/api/setup/board?sport=${sport}`, { method: 'POST' }).then(json<Record<string, unknown>>)

// Walks a league's `previous_league_id` chain and stores each season's
// standings. Backs the "Load past seasons" button on the history page --
// which used to be a `POST /api/ingest/league-history/{id}` printed on screen
// for the reader to run in a terminal. Now the membership-checked setup twin.
export const ingestLeagueHistory = (sleeperLeagueId: string) =>
  apiFetch(`/api/setup/league-history/${sleeperLeagueId}`, { method: 'POST' }).then(json<Record<string, unknown>>)

export type ManualTendencies = {
  reachBias: number | null
  unpredictability: number | null
  note: string | null
}

// Mirrors ManagerController.describe()'s response shape (api/ManagerController.java:63-82).
// Only field the tendencies UI actually needs is `stated`, but keep the type honest/complete
// per this file's own convention of mirroring the backend record shape exactly.
export type ManagerSummary = {
  managerId: number
  manager: string
  avatarId: string | null
  provenance: Provenance
  effectiveReachBias: number
  // The unshrunk average of this manager's own scoreable picks -- "what they
  // normally pick," independent of anything stated about them. Null with no
  // scoreable picks. Compare against stated.reachBias; do not confuse with
  // effectiveReachBias, which is already blended with any stated value.
  empiricalReachBias: number | null
  // Reach measured against the other managers in the same draft room, not the
  // market board (audit 11: the board runs several picks off for every room).
  // Positive = earlier than the room. Null with no scoreable picks.
  relativeReachBias: number | null
  // Standard error of relativeReachBias; null with fewer than 2 scoreable picks.
  relativeReachStdErr: number | null
  unpredictability: number
  positionalTilt: Record<string, number>
  note: string | null
  draftsObserved: number
  picksScored: number
  stated: ManualTendencies
}

// All three manager endpoints take `sport` and default it to nfl backend-side
// (ManagerController.java), and all three used to be called from here without
// one -- so /managers listed only football managers, and a basketball seat's
// popover read and then WROTE that manager's *football* stated tendencies.
// Ten of the twelve Ball Knowers managers are the same Sleeper user id in both
// leagues (multi-sport-and-rebrand.md), so that was not a rare edge: manual
// tendencies are stored per (manager, sport), and editing a note on an NBA
// seat would land on the NFL row. Required parameter, no default -- the
// default is what hid this.
export const getManagers = (sport: Sport) =>
  apiFetch(`/api/managers?sport=${sport}`).then(json<ManagerSummary[]>)

// Only `note` is writable. The server answers 400 to a body carrying a non-null
// reachBias or unpredictability (claude/audit-2026-09-28/02), and a note is
// private to the caller (V25): the `note` and `stated.note` fields on
// ManagerSummary are always the signed-in user's own.
export const setTendencies = (managerId: number, sport: Sport, body: { note: string | null }) =>
  apiFetch(`/api/managers/${managerId}/tendencies?sport=${sport}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then(json<unknown>)

export const clearTendencies = (managerId: number, sport: Sport) =>
  apiFetch(`/api/managers/${managerId}/tendencies?sport=${sport}`, { method: 'DELETE' }).then(
    json<unknown>,
  )

/**
 * Sets this draft's reversal round, or clears the override (`null`) to go back
 * to whatever Sleeper reported. Returns the same three fields SeatsResponse
 * carries, so the caller can re-render without refetching seats.
 */
export const setReversalRound = (draftId: string, reversalRound: number | null) =>
  apiFetch(`/api/drafts/${draftId}/reversal-round`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reversalRound }),
  }).then(
    json<{
      draftId: string
      reversalRound: number
      reversalRoundFromSleeper: number
      reversalRoundOverridden: boolean
    }>,
  )

// Mirrors engine/SeatSpec.java's 3-state shape.
export type SeatType = 'USER' | 'MANAGER' | 'BOT'

// Mirrors mock/MockSessionState.java field-for-field.
export type MockSeat = {
  slot: number
  type: SeatType
  managerId: number | null
  manager: string
  avatarId: string | null
}

export type MockPick = {
  pickNo: number
  round: number
  draftSlot: number
  seatType: SeatType
  // LIVE means this pick was copied in from a real Sleeper draft at fork
  // time (createMockSessionFromDraft) -- already-decided and non-editable,
  // same as BOT, just decided by a real person in the real draft rather than
  // by this session's engine or its own USER seat.
  source: 'USER' | 'BOT' | 'LIVE' | 'AUTO'
  // Null only if the board changed (a re-ingest) since this pick was made and
  // the player dropped off it -- MockDraftView filters these out of the board
  // array entirely rather than rendering a broken cell.
  player: PlayerRef | null
}

export type MockSessionState = {
  id: number
  // The sport this session drafts in. The room passes it to the position
  // filters, name abbreviation and pick-run detector -- all of which were
  // already sport-keyed and were being handed a hardcoded 'nfl'.
  sport: Sport
  status: 'IN_PROGRESS' | 'COMPLETE'
  teams: number
  rounds: number
  rosterPositions: string[]
  userSlot: number
  // This session's own snake-order pick numbers -- computed once on the
  // backend (DraftSlot.picksForSlot) so the frontend doesn't need its own
  // copy of the snake-order formula.
  myPicks: number[]
  seats: MockSeat[]
  picks: MockPick[]
  available: PlayerRef[]
  currentPickNo: number
  onTheClockSlot: number | null
  isUsersTurn: boolean
  // The real draft this session was forked from (createMockSessionFromDraft),
  // or null for an ordinary from-scratch mock started at /mock/new.
  sourceDraftId: number | null
  // The first pick this session hadn't yet decided at fork time. Null when
  // sourceDraftId is null.
  forkedAtPickNo: number | null
  // The round from which snake parity flips; 0 is plain snake. DraftBoard needs
  // it to draw the same order myPicks was computed against -- the real 2026 NBA
  // draft reverses at round 3, and a plain-snake grid puts your own highlighted
  // picks in another seat's column.
  reversalRound: number
  // The Sleeper league this mock borrowed its settings from (V16), so the rail
  // can show league context inside a mock room. Null for a mock started with no
  // league in mind, and for every session created before V16 -- those stored
  // only the league's display name, which is not a key and is not backfilled.
  //
  // OPTIONAL, not merely nullable, and deliberately so: the frontend and
  // backend are separate Railway services that deploy independently, so "new
  // frontend, old backend" is a state every rollout passes through. It cost a
  // white page on 2026-09-14 (see withSportDefaults below). A missing field
  // must degrade one rail section, never the page.
  sourceSleeperLeagueId?: string | null
}

// Mirrors store/MockDraftRepository.SessionSummary. Backs the picker screen's
// "Mock drafts" list.
export type MockSessionSummary = {
  id: number
  sport: Sport
  status: 'IN_PROGRESS' | 'COMPLETE'
  teams: number
  rounds: number
  userSlot: number
  currentPickNo: number
  createdAt: string
  // The real league whose settings this mock borrowed via the home screen's
  // "use settings from" step (V12) -- null for a mock started with no league
  // in mind. A display label; the sport is its own field above.
  sourceLeagueName: string | null
  // The same league as a key rather than a label (V16). Optional for the same
  // split-deploy reason as MockSessionState's copy above.
  sourceSleeperLeagueId?: string | null
}

/**
 * Backfills `sport`/`reversalRound` when the backend answering is older than
 * this bundle.
 *
 * The frontend and the backend are separate Railway services that deploy
 * independently, so "new frontend, old backend" is a real state the app passes
 * through on every rollout -- not a hypothetical. It happened on 2026-09-14:
 * the frontend shipped, the backend didn't, and `m.sport.toUpperCase()` on a
 * row with no `sport` threw during render and took the entire home screen to a
 * white page. A missing field should degrade one badge, never the page.
 *
 * `nfl` is the honest default rather than a guess: every mock written before
 * V14's column existed was football, which is exactly why the column shipped
 * with `default 'nfl'`. `reversalRound` 0 is plain snake, likewise what those
 * sessions actually ran.
 *
 * Applied here, at the one boundary the data enters, rather than at each of the
 * ~6 places that read it -- the repo's own two-implementations-of-one-rule
 * lesson (claude/multi-sport-landmines.md).
 */
const withSportDefaults = <T extends { sport?: Sport; reversalRound?: number }>(row: T) => ({
  ...row,
  sport: row.sport ?? ('nfl' as Sport),
  reversalRound: row.reversalRound ?? 0,
})

export const getMockSessions = () =>
  apiFetch('/api/mocks')
    .then(json<MockSessionSummary[]>)
    .then((rows) => rows.map(withSportDefaults))

// managerSeats seats a real manager's fitted/stated profile at a slot instead
// of an unmodelled bot -- keyed by slot number, same shape MockDraftController
// .CreateRequest expects. Any slot besides userSlot left out of it is still a
// plain bot.
//
// sourceSleeperLeagueId replaces V12's sourceLeagueName: the backend clones
// that league's roster template, round count, scoring and reversal round off
// the id, and looks the display name up itself. Omit it for a mock started
// with no league in mind, which then runs on the sport's own defaults.
//
// `sport` is always sent explicitly. The backend does default a missing one to
// football, but only for a pre-multi-sport client -- letting this function
// omit it would reintroduce exactly the silent football default the two-step
// modal exists to remove.
export const createMockSession = (
  sport: Sport,
  teams: number,
  userSlot: number,
  managerSeats?: Record<number, number>,
  sourceSleeperLeagueId?: string,
) =>
  apiFetch('/api/mocks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sport,
      teams,
      userSlot,
      managerSeats: managerSeats ?? {},
      sourceSleeperLeagueId: sourceSleeperLeagueId ?? null,
    }),
  })
    .then(json<MockSessionState>)
    .then(withSportDefaults)

// Forks a real, drafting-status Sleeper draft into a new mock session seeded
// with its picks so far -- the live-draft-to-mock bridge. mySlot is optional;
// omitted, the backend falls back to the same owner auto-detection
// getSeats()'s mySlot already uses.
export const createMockSessionFromDraft = (sleeperDraftId: string, mySlot?: number) =>
  apiFetch(
    `/api/mocks/from-draft/${sleeperDraftId}${mySlot != null ? `?mySlot=${mySlot}` : ''}`,
    { method: 'POST' },
  )
    .then(json<MockSessionState>)
    .then(withSportDefaults)

export const getMockSession = (id: number) =>
  apiFetch(`/api/mocks/${id}`).then(json<MockSessionState>).then(withSportDefaults)

export const submitMockPick = (id: number, sleeperPlayerId: string) =>
  apiFetch(`/api/mocks/${id}/pick`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sleeperPlayerId }),
  })
    .then(json<MockSessionState>)
    .then(withSportDefaults)

// --- spec 024: draft targets and mock auto-pick ---

// Mirrors TargetController.DraftTargets. `players` are the targets still on the sport's
// board, in rank order; `missing` are targets whose player is no longer on it. No ADP is
// invented for a missing one, so callers must show it without a survival number.
export type DraftTargets = { players: PlayerRef[]; missing: { sleeperId: string; name: string }[] }

// Exactly one of the two, like the endpoint: a real draft (shared by its live and
// projection rooms) or a mock session.
export type TargetScope = { sleeperDraftId: string } | { mockSessionId: number }

export const getTargets = (scope: TargetScope) => {
  const q =
    'sleeperDraftId' in scope
      ? `sleeperDraftId=${encodeURIComponent(scope.sleeperDraftId)}`
      : `mockSessionId=${scope.mockSessionId}`
  return apiFetch(`/api/targets?${q}`).then(json<DraftTargets>)
}

// Replaces the whole list; order is rank, [] clears it.
export const putTargets = (scope: TargetScope, sleeperPlayerIds: string[]) =>
  apiFetch('/api/targets', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...scope, sleeperPlayerIds }),
  }).then(json<DraftTargets>)

// PICK makes this one pick for you (it must be your turn); FINISH makes every remaining
// pick. Targets first, then the best-ADP player who would start, then the best ADP.
export const autoMock = (id: number, scope: 'PICK' | 'FINISH') =>
  apiFetch(`/api/mocks/${id}/auto`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope }),
  })
    .then(json<MockSessionState>)
    .then(withSportDefaults)

/**
 * The backend streams Server-Sent Events, but the request is a POST and the
 * browser's built-in EventSource only does GET. So we read the response body as
 * a stream and parse the SSE framing ourselves.
 *
 * SSE framing is simple: events are separated by a blank line, and within an
 * event each line is "field: value". We only care about "event:" and "data:".
 */
// --- claude/league-suite.md Phase A: league history + power rankings ---

// Mirrors LeagueHistoryController.standingRow()'s shape. season/sleeperLeagueId
// are only populated by getManagerHistory (a per-league standings list already
// knows both without repeating them on every row).
export type StandingRow = {
  /**
   * specs/006-deeper-history-both-sports T040. The internal id, present on
   * every row from standingRow() (not conditional the way season/sleeperLeagueId
   * are) -- what a rank/chain lookup joins on, distinct from sleeperLeagueId,
   * which is what a re-ingest or a deep link uses.
   */
  leagueId: number
  rosterId: number
  managerId: number | null
  manager: string | null
  /** This season's team name (league history rows only; manager-history rows omit it). */
  teamName?: string | null
  /** LeagueHistoryController.history(): this row's manager is the caller's manager (false when signed out). League history only. */
  isMe?: boolean
  avatarId: string | null
  wins: number | null
  losses: number | null
  ties: number | null
  pointsFor: number | null
  pointsAgainst: number | null
  champion: boolean
  season: number | null
  sleeperLeagueId: string | null

  /**
   * specs/006-deeper-history-both-sports US1. Null from getLeagueHistory's
   * per-league call (the page already knows all three -- it asked for this
   * one league); populated from getManagerHistory, whose rows span several
   * leagues and sports with nothing else to tell them apart. Before this,
   * `ManagerHistory.tsx` summed NBA and NFL rows into one header record --
   * see baseline.md's T002 for the six-row, two-sport, no-`sport`-field
   * defect this fixes.
   */
  sport: Sport | null
  leagueName: string | null
  /** league.status == 'complete'. A null/false value is NOT complete -- see LeagueRepository.LeagueRow#complete(). */
  complete: boolean | null

  /**
   * specs/002-league-history-record-book US2. Optional, not required: this same
   * type backs getManagerHistory, whose rows are a manager's seasons across
   * leagues and carry no rank -- making these required would break that call's
   * typecheck rather than describe it.
   *
   * finalRank is non-null iff rankStatus is 'RANKED'. Every other status is a
   * different REASON there is no rank, and the page renders the reason; see
   * RankStatus.
   */
  finalRank?: number | null
  finalRankWeek?: number | null
  rankStatus?: RankStatus
}

/**
 * Why a season's row does or doesn't show a final power rank.
 *
 * The three absent cases are deliberately distinct. A season still being played
 * has no final rank and that is not an error; a finished season that was never
 * computed is one button away from having one; a finished season with no stored
 * weekly scores has nothing to compute from. Collapsing them into a bare "--"
 * is what this enum exists to prevent.
 */
export type RankStatus = 'RANKED' | 'IN_PROGRESS' | 'NOT_COMPUTED' | 'UNAVAILABLE'

/** A whole-number record; mirrors ExpectedWinsService.WinLossTie. */
export type WinLossTie = { wins: number; losses: number; ties: number }

/**
 * Spec 054. Mirrors MedianWhatIfService.SeasonMedian status values. UNAVAILABLE is a season whose block failed to
 * compute (the page shows dashes); NO_REGULAR_SEASON_BOUND means the league states no regular-season length, so
 * median/all-play are shown over every final week and no what-if is.
 */
export type SeasonMedianStatus =
  | 'WHAT_IF'
  | 'ALREADY_ON'
  | 'NO_FINAL_WEEKS'
  | 'NO_REGULAR_SEASON_BOUND'
  | 'UNAVAILABLE'

/**
 * Mirrors MedianWhatIfService.SeasonMedianTeam. `real`..`playoffCross` are null unless the season's status is
 * WHAT_IF (and `playoffCross` only when the playoff line is shown and the two places sit on opposite sides of it).
 */
export type SeasonMedianTeam = {
  rosterId: number
  /** Weeks this roster appears in among the games used; median.wins + losses + ties always equals it. */
  gamesCounted: number
  median: WinLossTie
  allPlay: WinLossTie
  real: WinLossTie | null
  /** real + median, field by field. */
  withMedian: WinLossTie | null
  /** Equal to median.wins: wins only, never the losses the same games add. */
  winsGained: number | null
  /** Regular-season place by this app's ordering (win share, then points for), actual vs with the median games. */
  actualPlace: number | null
  whatIfPlace: number | null
  playoffCross: 'MADE' | 'MISSED' | null
}

/** Mirrors MedianWhatIfService.SeasonMedian; the history response's per-season `median` block. */
export type SeasonMedian = {
  status: SeasonMedianStatus
  /** Distinct final weeks in the games used. */
  weeksCounted: number
  /** Under OFFICIAL: number of ROSTERS (not games) whose re-counted head-to-head differs, by any amount, from Sleeper's record. */
  driftGames: number
  regularSeasonWeeks: number | null
  /** OFFICIAL = Sleeper's/ESPN's own W-L-T; COUNTED_GAMES = re-counted from the stored scores. Null unless WHAT_IF. */
  realSource: 'OFFICIAL' | 'COUNTED_GAMES' | null
  playoffTeams: number | null
  /** Why the playoff marker is withheld; null when it is shown. */
  playoffLineWithheld: 'DIVISIONS' | 'SEED_TYPE' | 'NO_PLAYOFF_TEAMS' | 'BRACKET_UNKNOWN' | 'ORDER_DISAGREES' | null
  teams: SeasonMedianTeam[]
}

export type SeasonHistory = {
  season: number
  leagueId: number
  sleeperLeagueId: string
  name: string | null
  standings: StandingRow[]
  /** Spec 054. Always present from the backend; optional here so an older backend still type-checks and renders dashes. */
  median?: SeasonMedian
}

/**
 * specs/002-league-history-record-book. Mirrors
 * LeagueHistoryController.weeklyScoreRow(). `points` is a number, not a
 * pre-formatted string -- the wire carries the stored numeric(8,2) and the page
 * decides how to show it.
 */
export type WeeklyScoreRecord = {
  season: number
  week: number
  rosterId: number
  managerId: number | null
  manager: string | null
  avatarId: string | null
  points: number
}

export type MarginSide = {
  rosterId: number
  managerId: number | null
  manager: string | null
  avatarId: string | null
  points: number
}

export type MarginRecord = {
  season: number
  week: number
  margin: number
  winner: MarginSide
  loser: MarginSide
}

/**
 * specs/006-deeper-history-both-sports T060/T064. All-time points scored,
 * summed across the whole chain per manager (or per unowned roster-season --
 * see RecordWho, which already renders that case for the other four lists).
 * `spanSeasons` is what lets the page state "over N seasons" beside a total,
 * per US5.4: with one or two played seasons in this database, an unlabeled
 * all-time figure reads as a season record wearing a career number's name.
 */
export type PointsLeaderRecord = {
  rosterId: number
  managerId: number | null
  manager: string | null
  avatarId: string | null
  points: number
  spanSeasons: number[]
}

/**
 * A run of consecutive weeks one roster won (or lost) every game, within one
 * season (research R7). `withinSeasonOnly` rides on every entry so the page
 * states the rule rather than leaving it for the reader to assume (US5.2).
 */
export type StreakRecord = {
  rosterId: number
  managerId: number | null
  manager: string | null
  avatarId: string | null
  length: number
  spanSeasons: number[]
  startWeek: number
  endWeek: number
  withinSeasonOnly: boolean
}

/**
 * Always present on a 200, even when every list is empty. An absent key would
 * make "this league has no records" indistinguishable from "this server predates
 * the record book", which is exactly the ambiguity the contract forbids.
 *
 * `marginsUnavailableReason` is non-null exactly when the margin lists are
 * empty. A panel that renders nothing and says nothing reads as broken.
 *
 * `pointsLeaders`/`winStreaks`/`lossStreaks` carry no reason field of their
 * own: `pointsLeaders` is empty under the same condition as `highestWeeks`/
 * `lowestWeeks` (no stored weekly scores), and the two streak lists are empty
 * under the same condition as the margin lists (no paired games) -- the page
 * already has a sentence for each cause and reuses it.
 */
export type LeagueRecords = {
  limit: number
  highestWeeks: WeeklyScoreRecord[]
  lowestWeeks: WeeklyScoreRecord[]
  closestMatchups: MarginRecord[]
  biggestBlowouts: MarginRecord[]
  marginsUnavailableReason: string | null
  pointsLeaders: PointsLeaderRecord[]
  winStreaks: StreakRecord[]
  lossStreaks: StreakRecord[]
}

export type LeagueHistory = {
  sleeperLeagueId: string
  /** LeagueHistoryController.history(): LeagueMembership.canCommission for the requested league. Absent (old backend) = treat as false. */
  canCommission?: boolean
  seasons: SeasonHistory[]
  records: LeagueRecords
}

export const getLeagueHistory = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/history`).then(json<LeagueHistory>)

export type BackfillResult = {
  backfilled: { season: number; week: number | null; entries: number }[]
  skipped: { season: number; reason: string }[]
}

/**
 * Computes the missing end-of-season power rank for completed seasons.
 *
 * Backs the button in a NOT_COMPUTED rank cell. It exists so the page never
 * has to print `POST /api/leagues/{id}/power/backfill` for the reader to run
 * in a terminal -- the same convention ingestLeagueHistory above already
 * carries.
 */
export const backfillFinalRanks = (sleeperLeagueId: string, season?: number) =>
  apiFetch(
    `/api/leagues/${sleeperLeagueId}/power/backfill${season == null ? '' : `?season=${season}`}`,
    { method: 'POST' },
  ).then(json<BackfillResult>)

/**
 * specs/006-deeper-history-both-sports US3 (FR-008, research R5). A ranked
 * figure that always carries the population it was ranked against and the one
 * league chain it was ranked within -- a bare "#2" is not a rank, and the repo
 * has a standing rule about exactly this
 * (feedback_label_the_axis_spell_out_the_number.md: one encoding per mark,
 * the exact value beside it).
 *
 * One entry per league chain a manager plays in for this sport: a manager in
 * two football chains gets two `winRate` ranks, never one blended across
 * chains that have never played each other.
 */
export type Rank = {
  figure: 'winRate' | 'pointsPerSeason' | 'averageEfficiency'
  position: number
  population: number
  leagueName: string
  sleeperLeagueId: string
}

/**
 * A figure this app genuinely cannot answer, named rather than printed as a
 * zero (FR-011). `unavailable` is present on every CareerProfile even when
 * empty, so "no answer" is distinguishable from an older server that never
 * asked the question -- render the reason, never a bare 0.
 */
export type Unavailable = {
  figure: 'playoffAppearances' | 'tradesPerSeason'
  reason: string
}

/**
 * specs/006-deeper-history-both-sports US6 (data-model.md FaabTendency,
 * research R8). Every field is a FRACTION of a season's own
 * `settings_json.waiver_budget`, aggregated across seasons only AFTER each
 * bid is normalised -- never a raw dollar figure, which this database's
 * budgets (100 -> 10000, a 50x spread across one manager's own career) make
 * meaningless to sum first and divide once.
 */
export type FaabTendency = {
  /** Mean bid size, win or lose -- "what this manager usually bids". */
  typicalBidPct: number
  /** The single biggest bid attempted, win or lose. */
  largestBidPct: number
  /** Total of WON bids only, per season counted -- money actually spent. */
  spentPerSeasonPct: number
  /** FAAB bids attempted (won or lost) per season counted. */
  claimsPerSeason: number
  /** Won bids / bids attempted, within FAAB seasons only. */
  bidSuccessRate: number
}

/**
 * One league-season this manager shared no FAAB bidding with, and why --
 * `waiver_type` 0 is waiver PRIORITY, with no bidding at all. NFL 2025 alone
 * holds 321 such WAIVER rows with zero bids, and that is the correct format
 * for that season, never something to render as a gap.
 */
export type FaabExcludedSeason = {
  season: number
  leagueName: string
  reason: string
}

/**
 * specs/006-deeper-history-both-sports US6. One manager, one sport, their
 * whole career's waiver behaviour -- mirrors
 * TransactionAnalysisService.WaiverTendency field-for-field.
 */
export type WaiverTendency = {
  /** WAIVER + FREE_AGENT rows / seasonsCounted -- no status filter, a failed claim is still a move attempted. */
  movesPerSeason: number
  /**
   * The SAME divisor the rest of this manager's CareerProfile already uses
   * (T073) -- not a second count of "seasons with transactions ingested".
   * One source for the number and its label.
   */
  seasonsCounted: number
  /** Null when no season this manager played ran FAAB at all. */
  faab: FaabTendency | null
  faabExcludedSeasons: FaabExcludedSeason[]
}

/**
 * A careers[].seasons[] row: standingRow()'s own shape plus `counted`, the one
 * fact StandingRow cannot carry on its own (counted is about roster_week_points,
 * not roster_season). An uncounted season -- NBA 2026, ingested and unplayed --
 * is still listed here; it just contributes to none of the totals beside it.
 */
export type CareerSeason = StandingRow & { counted: boolean }

/**
 * One manager, one sport, their whole recorded career (never spans sports --
 * FR-002). Mirrors ManagerCareerService.CareerProfile field-for-field.
 *
 * Every average below is divided by `seasonsCounted`, and that count rides on
 * the SAME object as the average it explains (SC-008) -- a career figure with
 * one or two played seasons behind it that doesn't say so reads as a season
 * record wearing a career's name.
 */
export type CareerProfile = {
  sport: Sport
  /** The divisor behind every average below, and the seasons-covered label beside it. */
  seasonsCounted: number
  /** Every roster-season, including uncounted ones -- see CareerSeason. */
  seasons: CareerSeason[]
  wins: number
  losses: number
  ties: number
  /** Null, never 0, when no games have been played. */
  winRate: number | null
  pointsFor: number
  pointsAgainst: number
  /** Null when there are no counted seasons to divide by. */
  pointsPerSeason: number | null
  /**
   * Weeks-weighted mean of RosterManagementService's own per-week optimal
   * lineup -- never roster_season.points_possible, which gives a different,
   * more flattering number for the same manager-season (contracts/
   * manager-profile-api.md). Null, never 1.0, when there is no potential to
   * divide by.
   */
  averageEfficiency: number | null
  /** Weeks actually behind averageEfficiency. */
  weeksCounted: number
  /**
   * A COUNT of weeks dropped for want of a per-player breakdown -- not the
   * week-number list RosterManagementTeam.weeksExcluded carries; a career
   * spans several leagues' own week numbers, which cannot be merged into one
   * list. An excluded week must stay visible rather than silently vanish from
   * the average (FR-006).
   */
  weeksExcluded: number
  /** Sum of per-season ExpectedWinsService figures. Null only when not one counted season produced a computable figure. */
  winsAboveExpected: number | null
  /** Counted seasons with finalPlacement == 1 AND the season complete. */
  titles: number
  unavailable: Unavailable[]
  ranks: Rank[]
  /**
   * specs/006-deeper-history-both-sports US6 (T073). Always present -- never
   * null -- even when this manager has never placed a FAAB bid: `waivers.faab`
   * is the field that goes null then, not `waivers` itself. `tradesPerSeason`
   * stays in `unavailable` above regardless; waivers answering does not make
   * trades answerable too (T068).
   */
  waivers: WaiverTendency
}

export type ManagerHistory = {
  managerId: number
  manager: string | null
  avatarId: string | null
  /**
   * One entry per sport this manager has actually drafted in, newest concept
   * first: a manager is not a football manager, they are a manager, and
   * profiles are fitted per (manager, sport). This was a single object fitted
   * from Sport.NFL unconditionally, which put a person's football reach bias on
   * a page an NBA league's standings row links to -- and ten of twelve managers
   * here are the same Sleeper id in both leagues
   * (claude/merge-review-multi-sport.md S1).
   *
   * Empty when the manager has no drafts in any sport. Sports with nothing to
   * say are omitted rather than sent as zeroes.
   */
  draftHistory: {
    sport: Sport
    reachBias: number | null
    /** Room-relative reach (audit 11); null with no scoreable picks. */
    relativeReachBias: number | null
    /** Its standard error; null with fewer than 2 scoreable picks. */
    relativeReachStdErr: number | null
    positionalTilt: Record<string, number> | null
    draftsObserved: number
    /** 0 means reachBias is the league mean, not a measurement. See managerBehaviour.ts. */
    picksScored: number
    provenance: Provenance
  }[]
  /**
   * specs/006-deeper-history-both-sports T040/US3, and since T076 the ONLY
   * season list on this type -- the flat `seasons` it shipped beside for one
   * release is gone (step 3 of contracts/manager-profile-api.md's Migration).
   * One entry per sport the manager has a roster-season in, each holding that
   * sport's own rows; never a top-level total spanning sports, and no second
   * flat copy that a caller could total across sports without noticing.
   */
  careers: CareerProfile[]
}

export const getManagerHistory = (managerId: number) =>
  apiFetch(`/api/managers/${managerId}/history`).then(json<ManagerHistory>)

// --- specs/006-deeper-history-both-sports US4: manager-vs-manager comparison ---

/** One side of a `versus` response -- just enough to render an identity, not a full ManagerHistory. */
export type VersusManagerRef = {
  managerId: number
  manager: string | null
  avatarId: string | null
}

/**
 * One scored, paired game between the two managers this endpoint compares.
 * `winner` is decided by `starters_points`, never by `roster_season.wins` --
 * that column is a whole season, and this is one game (mirrors
 * LeagueRecordService.margin's own comment). Ties are their own outcome
 * (US4.5), never folded into a side's losses.
 */
export type VersusMeeting = {
  season: number
  week: number
  leagueName: string
  sleeperLeagueId: string
  aPoints: number
  bPoints: number
  winner: 'A' | 'B' | 'TIE'
}

/**
 * A season both managers shared that produced zero meetings between THEM
 * specifically, named with its own reason rather than left silently absent
 * (US4.4). Backend's `HeadToHeadService.exclusionReason` distinguishes three
 * different facts here: fixtures scheduled but not yet scored, a schedule
 * that never paired them this season, or a league with nothing loaded at all
 * -- only the first of those resolves itself by waiting.
 */
export type VersusSeasonExcluded = {
  season: number
  leagueName: string
  reason: string
}

/**
 * One comparison figure, one value per side. Null on a side with no counted
 * season to compute it from -- the same null rules `CareerProfile`'s own
 * fields already state, since every value here is read straight off it.
 */
export type VersusFigure<T> = { a: T | null; b: T | null }

/**
 * The side-by-side career comparison -- each side is one manager's own
 * `CareerProfile` for this sport, read by `ManagerComparisonController`
 * rather than re-derived, so this page and `/managers/:id/history` can never
 * print two different numbers for the same manager.
 */
export type VersusComparison = {
  titles: VersusFigure<number>
  record: VersusFigure<string>
  pointsFor: VersusFigure<number>
  /** `pointsFor / (wins + losses + ties)`, not `/ weeks` -- matches the record beside it. */
  pointsPerGame: VersusFigure<number>
  winsAboveExpected: VersusFigure<number>
  averageEfficiency: VersusFigure<number>
  seasonsCounted: VersusFigure<number>
}

/** One sport's worth of the two managers' shared history. Never combined across sports (US4.2). */
export type VersusSport = {
  sport: Sport
  aWins: number
  bWins: number
  ties: number
  meetings: VersusMeeting[]
  seasonsExcluded: VersusSeasonExcluded[]
  comparison: VersusComparison
}

/**
 * Mirrors `ManagerComparisonController.versus`'s response shape. `sports` is
 * empty with `sharedNothing: true` when the two managers have never owned a
 * roster in the same `league_id` at all -- never a bare `0-0`, which would be
 * indistinguishable from "they played and split everything evenly" (US4.3).
 */
export type ManagerComparison = {
  a: VersusManagerRef
  b: VersusManagerRef
  sports: VersusSport[]
  sharedNothing: boolean
}

export const getManagerComparison = (aId: number, bId: number) =>
  apiFetch(`/api/managers/${aId}/versus/${bId}`).then(json<ManagerComparison>)

/**
 * The one place the mode list is written down.
 *
 * It used to be written down four times -- the Record types below plus three
 * `as PowerRankingKind[]` array literals in PowerRankings.tsx (the mode
 * selector, the per-team transpose's mode list, and the per-team legend). The
 * Records fail to compile when a mode is added, which is what you want; the
 * casts silently do not, which is how adding MEMBER would have shipped a mode
 * selector with four segments and a comparison view still drawing three lines
 * under copy reading "across all three modes"
 * (claude/plan-review-power-rankings-ballots.md finding 9d).
 *
 * Order is display order, and MEMBER is last on purpose -- it is never the
 * default mode (finding 20).
 *
 * COMPUTED_MARKET_VALUE stopped being its own mode once it was demoted to
 * week 0 of COMPUTED_REALIZED (the one-time preseason baseline that weeks 1+,
 * built purely from games played, walk forward from) -- see the backend's
 * PowerRankingService#computeWeek0IfMissing.
 */
export const ALL_POWER_RANKING_KINDS = ['COMPUTED_REALIZED', 'COMMISSIONER', 'MEMBER'] as const

export type PowerRankingKind = (typeof ALL_POWER_RANKING_KINDS)[number]

// Mirrors LeagueHistoryController.snapshotRow()'s shape. score is null for
// COMMISSIONER (an ordering, not a measurement -- claude/league-suite.md's
// "only rank is shared across every mode" argument).
export type PowerRankingEntry = {
  season: number
  week: number
  kind: PowerRankingKind
  rosterId: number
  managerId: number | null
  manager: string | null
  /** Sleeper team name for this league, falling back to the username; null for an unowned roster. */
  teamName: string | null
  avatarId: string | null
  rank: number
  score: number | null
  note: string | null

  // MEMBER only, null on every stored mode. The spread is a first-class output
  // rather than something the client derives, and it cannot be parsed back out
  // of `note` -- the note is prose for humans and the spread bar is a drawing
  // (claude/power-rankings-ballots.md, finding 7).
  //
  // ballotCount is per-ROSTER, not per-week: a roster ranked 1st by the only
  // manager who bothered would otherwise average 1.00 and win the week outright
  // over a roster averaging 1.4 across seven ballots (finding 8).
  bestRank?: number | null
  worstRank?: number | null
  stdev?: number | null
  ballotCount?: number | null

  // MEMBER only: this roster's own owner's rank of themselves, minus the room's
  // average of them. Negative = ranks himself higher than the room does. Kept
  // per-entry rather than as its own endpoint because it is exactly a property
  // of this entry -- and it is the only place one member's individual vote
  // surfaces at all, which is why it is a single derived integer rather than
  // the ballot it came from.
  selfRankBias?: number | null

  // Rest-of-season Monte Carlo, real as of claude/playoff-odds.md. Null for
  // any week with no stored odds snapshot -- weeks that predate the feature,
  // and leagues whose seeding this app refuses to model (divisions, a
  // non-default playoff_seed_type). Null means "no answer", never "0%".
  makesPlayoffsPct?: number | null
}

/** `GET /state/{sport}` for THIS league's sport, not always football.
 *
 *  `week` is legitimately 0: measured 2026-09-15, `/state/nba` answers
 *  `week: 0` for the whole offseason while `/state/nfl` answers 2. Compare it
 *  with `===` or a null check and never for truthiness -- football is never at
 *  week 0 during a season, so a `!week` written here fails for basketball
 *  alone, and silently. */
export type SportState = {
  week: number
  season: string
  seasonStartDate: string
  started: boolean
}

/** How the odds on these entries were produced, so the page can say so out loud. */
export type PlayoffOddsSummary = {
  week: number
  iterations: number
  model: string
  weeksOfScoring: number
}

export type PowerRankings = {
  sleeperLeagueId: string
  sportState: SportState
  entries: PowerRankingEntry[]
  // Null when this league has no odds at all; the page then says nothing about
  // a simulation rather than describing one that never ran.
  playoffOdds?: PlayoffOddsSummary | null
}

export const getPowerRankings = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/power`).then(json<PowerRankings>)

// --- claude/league-analysis.md: the League analysis page ---

/**
 * Mirrors LeagueAnalysisService's records. Both blocks carry `available` and a
 * `reason` rather than an empty list the page has to interpret: "too early to
 * say" and "something broke" look identical from a zero-length array, and only
 * one of them is worth showing the reader.
 */
export type AnalysisWindow = {
  fromWeek: number
  toWeek: number
  weeks: number
  scoredWeeks: number
}

export type AnalysisScoreEntry = {
  rank: number
  rosterId: number
  managerId: number | null
  manager: string | null
  avatarId: string | null
  /** 1-100, league mean at 50. Our scaling of `raw` -- see the service. */
  score: number
  /** What ffwrapped's published formula actually returns, unscaled. */
  raw: number
  avgWeekly: number
  high: number
  low: number
  winPct: number
  wins: number
  losses: number
  ties: number
  /** LeagueAnalysisService.ScoreEntry.grade: letter for the composite-score rank; null when no grade cutoffs are configured. */
  grade?: string | null
}

export type AnalysisRankingScores = {
  available: boolean
  reason: string | null
  formula: string
  weeksScored: number
  weeksRequired: number
  entries: AnalysisScoreEntry[]
  /** LeagueAnalysisService.RankingScores.gradesEarly: weeksScored < SeasonWindow.EARLY_THRESHOLD_WEEKS. */
  gradesEarly?: boolean
  /** LeagueAnalysisService.RankingScores.earlyThresholdWeeks (= SeasonWindow.EARLY_THRESHOLD_WEEKS). */
  earlyThresholdWeeks?: number
}

export type AnalysisLineupPlayer = {
  sleeperPlayerId: string
  name: string
  position: string
  team: string | null
  /** The slot filled -- "FLEX" where `position` is RB/WR/TE, "BN" on the bench. */
  slot: string
  points: number
  /** Sleeper's tag as of the last player ingest: "IR", "Out", "Questionable"... */
  injuryStatus: string | null
  /** In the roster's reserve (IR+) slot. Basketball only; always false for football. A starter with this set is day-to-day or untagged. */
  onReserve: boolean
}

export type AnalysisRosterProjection = {
  rosterId: number
  managerId: number | null
  manager: string | null
  avatarId: string | null
  rank: number
  /** This is the signed-in reader's own roster, decided by Sleeper owner_id on the backend. */
  isMe: boolean
  total: number
  byPosition: Record<string, number>
  rankByPosition: Record<string, number>
  /** In the league's own slot order -- QB, RB, RB, WR, WR, TE, FLEX, FLEX, K, DEF. */
  starters: AnalysisLineupPlayer[]
  /** Everyone who did not start, best projection first. The zeroes at the bottom are the IRs. */
  bench: AnalysisLineupPlayer[]
  /**
   * The rest-of-season total taken apart again, one entry per remaining week.
   * `total` is the sum of these; the sum is where a bye week disappears, which
   * is why the list is carried separately rather than derived from it.
   */
  byWeek: AnalysisWeekTotal[]
  /** Rostered players with no projection in the window: IR, Out, PUP. */
  missing: number
  /** Rostered players tagged Out, IR or Sus, set to 0 wherever they sit (basketball). Always 0 for football. They sit in `bench` with slot "OUT" at 0. */
  unavailable: number
}

export type AnalysisWeekTotal = {
  week: number
  points: number
  /** This roster's projected rank in THAT week, 1 = highest, ties shared. */
  rank: number
}

/** Why projections are unavailable, as a code; `reason` stays an English sentence (spec 030). */
export type ProjectionReasonCode =
  | 'NOT_BUILT_FOR_SPORT'
  | 'PROJECTIONS_NOT_LOADED'
  | 'SCORING_NOT_LOADED'
  | 'STRENGTH_FAILED'
  | 'ROSTERS_EMPTY'
  | 'UNSUPPORTED_SLOTS'
  | 'NO_PLAYOFF_WEEK_START'
  | 'SEASON_OVER'
/** Football totals are the rest of the season; basketball totals are one projected game per starter, per week. */
export type ProjectionUnit = 'REST_OF_SEASON' | 'PER_WEEK'
export type ProjectionProvenance = {
  source: string | null
  sourceModifiedAt: string | null
  fetchedAt: string | null
}

export type AnalysisProjections = {
  available: boolean
  reason: string | null
  reasonCode: ProjectionReasonCode | null
  positionGroups: string[]
  rosters: AnalysisRosterProjection[]
  unit: ProjectionUnit
  basisNote: 'ONE_AVERAGE_GAME_PER_STARTER' | null
  provenance: ProjectionProvenance | null
  /** Scored stat keys no stored projection line carries ([] for football). Never hard-coded client-side. */
  unprojectedCategories: string[]
  /** draftsim.preseason.stale-after-days: older than this and the page says how old the projections are. */
  staleAfterDays: number
  /**
   * spec 036: the measured accuracy of the pre-game projections, one line (the full breakdown is
   * `getProjectionAccuracy`). Null only when the accuracy read itself failed, or the block is unavailable.
   */
  accuracy: AccuracySummary | null
}

/** NBA grades single games, football grades player-weeks. Deliberately not `PER_WEEK`, which already means
 * "one NBA game a week" in `ProjectionUnit`. */
export type AccuracyUnit = 'GAME' | 'PLAYER_WEEK'
export type AccuracyStatus = 'TOO_EARLY' | 'MEASURED' | 'NO_SNAPSHOTS'
export type AccuracySeriesKind = 'GAME' | 'SEASON_AVERAGE'

/** Mirrors ProjectionAccuracyService.AccuracySummary: the overall cell of the series the page actually shows. */
export type AccuracySummary = {
  status: AccuracyStatus
  n: number
  minSamples: number
  /** Typical miss in league points; null below minSamples. */
  mae: number | null
  /** mean(projected - actual); positive means projections ran high. Null below minSamples. */
  lean: number | null
  unit: AccuracyUnit
  kind: AccuracySeriesKind
  /** Names the series measured; null when there is none (NO_SNAPSHOTS). */
  label: string | null
}

/** mae and lean are null when n is below minCell, or when the status is not MEASURED. */
export type AccuracyCell = {
  key: string
  n: number
  mae: number | null
  lean: number | null
}

export type AccuracySeries = {
  kind: AccuracySeriesKind
  label: string
  overall: AccuracyCell
  byPosition: AccuracyCell[]
  byBand: AccuracyCell[]
  didNotPlay: number
  pending: number
}

/** Mirrors ProjectionAccuracyService.ProjectionAccuracy (GET /api/leagues/{id}/projection-accuracy). */
export type ProjectionAccuracy = {
  sport: string
  season: number
  unit: AccuracyUnit
  status: AccuracyStatus
  minSamples: number
  minCell: number
  /** [] when status is NO_SNAPSHOTS. NBA has GAME and SEASON_AVERAGE; football has GAME only. */
  series: AccuracySeries[]
  snapshotsFrom: string | null
  scoredThrough: string | null
  /** NBA snapshots left out of both series for lacking a season-average line. */
  withoutSeasonAverage: number
  /** Snapshots whose game was postponed or canceled; excluded from everything else. */
  voided: number
  /** Scored categories no projection line carries; graded on neither side. */
  excludedCategories: string[]
  caveats: string[]
  source: string | null
}

/**
 * One side of one game. Sleeper has no home team -- only a `matchupId`
 * grouping two rosters -- so the wire has sides, best projection first, and a
 * `sides` of length 1 is a bye rather than a missing opponent.
 */
export type AnalysisSide = {
  rosterId: number
  managerId: number | null
  manager: string | null
  avatarId: string | null
  isMe: boolean
  projected: number
  byPosition: Record<string, number>
  starters: AnalysisLineupPlayer[]
}

export type AnalysisMatchup = {
  matchupId: number
  sides: AnalysisSide[]
}

export type AnalysisMatchups = {
  available: boolean
  reason: string | null
  /** The next unplayed week, projected on its own rather than sliced out of the rest of the season. */
  week: number
  matchups: AnalysisMatchup[]
}

/** @param rank this roster's scoring rank in THAT week, 1 = highest. */
export type AnalysisWeekScore = {
  week: number
  points: number
  rank: number
}

export type AnalysisScoreRow = {
  rosterId: number
  managerId: number | null
  manager: string | null
  avatarId: string | null
  isMe: boolean
  weeks: AnalysisWeekScore[]
  total: number
  avg: number
  high: number
  low: number
}

/** What every roster actually scored, week by week -- settled data, unlike the projections. */
export type AnalysisScores = {
  available: boolean
  reason: string | null
  weeks: number[]
  rosters: AnalysisScoreRow[]
}

export type LeagueAnalysis = {
  season: number
  /** Which of Sleeper's three scoring totals this league is read under. */
  scoringKey: 'PPR' | 'HALF_PPR' | 'STANDARD'
  window: AnalysisWindow
  rankingScores: AnalysisRankingScores
  projections: AnalysisProjections
  matchups: AnalysisMatchups
  scores: AnalysisScores
  /** Every roster's two names, present even when a block is unavailable. */
  teams: AnalysisTeamLabel[]
}

export type AnalysisTeamLabel = {
  rosterId: number
  teamName: string
  username: string | null
}

/**
 * @param week which week the MATCHUP block is valued for; the next unplayed
 *   one when omitted. Nothing else in the response moves with it -- the
 *   rest-of-season projections and the scores grid are not statements about a
 *   chosen week.
 */
export const getLeagueAnalysis = (sleeperLeagueId: string, week?: number) =>
  apiFetch(
    `/api/leagues/${sleeperLeagueId}/analysis${week == null ? '' : `?week=${week}`}`,
  ).then(json<LeagueAnalysis>)

export const getProjectionAccuracy = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/projection-accuracy`).then(json<ProjectionAccuracy>)

// --- specs/044: lock-in margins (contracts/lock-in-api.md) ---
// Mirrors LockInService's records field-for-field. thresholds, live and payoff are carried now and filled by later
// stories (US4 / US3): until then thresholds and live are null and payoff holds empty lists.

export type LockInStatus =
  | 'MEASURED'
  | 'NOT_SLEEPER'
  | 'NOT_NBA'
  | 'GAME_MODE'
  | 'NO_SCORING'
  | 'NO_SCORED_WEEKS'
  | 'SHARE_BELOW_THRESHOLD'

/** STAND_IN is the player's own season average before the locked game; PROJECTION is the frozen pre-game line. */
export type LockBaselineKind = 'STAND_IN' | 'PROJECTION'

/** Counts of starter-weeks in final weeks. multiGame is the sum of the six multi-game classes. */
export type LockInTotals = {
  multiGame: number
  lock: number
  rodeOut: number
  rodeOutMissed: number
  tieNonLast: number
  tieWithLast: number
  unmatched: number
  singleGame: number
  noGames: number
  /** Locks with no stand-in margin (too few prior games, or an average of 0 or less). */
  noBaselineStandIn: number
  /** Locks with no frozen projection. */
  noSnapshot: number
  /** Locks whose projection scored 0 or less on the restricted map, so no margin was formed. */
  nonPositiveProjection: number
}

/** n is always the margin count; the quartiles are null below minLocks margins. */
export type LockBaselineFigure = {
  n: number
  median: number | null
  q1: number | null
  q3: number | null
}

/** One manager (key = manager id, or "roster-N" when unowned) or one player (key = Sleeper player id). */
export type LockSummary = {
  key: string
  name: string | null
  /** A manager's Sleeper avatar; null for a player. */
  avatarId: string | null
  standIn: LockBaselineFigure
  projection: LockBaselineFigure
  rodeOut: number
  tieNonLast: number
}

/** rateLast: riding it out beat the lock; rateAny: any later game did. Null below minCell. (US3) */
export type LockPayoffCell = {
  band: string
  gamesLeft: number
  n: number
  rateLast: number | null
  rateAny: number | null
}

export type LockStandIn = {
  /** Null with too few prior games. */
  baseline: number | null
  /** Null when baseline is null or 0 or less. */
  margin: number | null
}

/** Both points are on spec 036's restricted scoring map. margin is null when the projection scored 0 or less. */
export type LockProjection = {
  projectedPoints: number
  actualRestricted: number
  margin: number | null
}

export type ProvableLock = {
  week: number
  playoff: boolean
  managerId: number | null
  manager: string | null
  rosterId: number
  playerId: string
  player: string | null
  gameDate: string
  gameId: string
  /** The credited value under full league scoring. */
  points: number
  standIn: LockStandIn
  projection: LockProjection | null
  laterGames: number
  lastGame: number
  bestLater: number
  beatenByLast: boolean
  beatenLater: boolean
}

export type LockThresholdPoint = {
  gamesLeft: number
  /** A margin as a fraction (0.25 is +25%). */
  threshold: number
  n: number
}

export type LockInThresholds = {
  status: 'OK' | 'NO_HISTORY' | string
  from: number[]
  pMissed: number | null
  byGamesLeft: LockThresholdPoint[]
}

export type LockLatestGame = {
  gameId: string
  gameDate: string
  points: number
}

export type LiveCallKind = 'LOCK' | 'WAIT' | 'TOO_EARLY'

export type LiveCall = {
  rosterId: number
  managerId: number | null
  manager: string | null
  playerId: string
  player: string | null
  team: string | null
  latestGame: LockLatestGame
  baseline: number | null
  baselineKind: 'STAND_IN' | 'LAST_SEASON' | string | null
  margin: number | null
  gamesLeft: number | null
  threshold: number | null
  call: LiveCallKind | string
}

export type LiveCalls = {
  week: number | null
  asOf: string | null
  status: 'OK' | 'NOT_LIVE' | 'ROSTERS_FAILED' | 'NO_HISTORY' | string
  calls: LiveCall[]
}

/** Mirrors LockInService.LockInReport (GET /api/leagues/{id}/lock-ins). */
export type LockInReport = {
  sport: string
  season: number
  status: LockInStatus
  /** The refusal in words; null when MEASURED. */
  reason: string | null
  minLocks: number
  minCell: number
  /** Lower edges, as fractions above baseline, of the 2nd..last payoff band. */
  bands: number[]
  gamesLeftCap: number
  minPriorGames: number
  weeksCovered: number
  totals: LockInTotals
  managers: LockSummary[]
  /** With ?player= set, only that player (or none). */
  players: LockSummary[]
  payoff: Record<LockBaselineKind, LockPayoffCell[]>
  /** Only when ?player= is given. */
  locks: ProvableLock[]
  /** Scored categories no projection line carries; graded on neither side of a projection margin. */
  excludedCategories: string[]
  caveats: string[]
  thresholds: LockInThresholds | null
  live: LiveCalls | null
  /**
   * Spec 045: only present when `?week=N` was asked for. True when the report is MEASURED and week N is one of the
   * weeks it computed; false means "can't tell for this week" (not "no locks"). The server omits the key otherwise,
   * so it is optional here.
   */
  weekCovered?: boolean
}

/** `week` (spec 045) asks for that past week's provable locks for every roster; it can't be combined with `player`. */
export const fetchLockIns = (sleeperLeagueId: string, opts?: { player?: string; live?: boolean; week?: number }) => {
  const q = new URLSearchParams()
  if (opts?.player) q.set('player', opts.player)
  if (opts?.week != null) q.set('week', String(opts.week))
  if (opts?.live === false) q.set('live', 'false')
  const qs = q.toString()
  return apiFetch(`/api/leagues/${sleeperLeagueId}/lock-ins${qs ? `?${qs}` : ''}`).then(json<LockInReport>)
}

export const computePowerRankings = (sleeperLeagueId: string, season: number, week: number) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/power/compute?season=${season}&week=${week}`, {
    method: 'POST',
  }).then(
    json<{
      week0: number
      realized: number
      realizedSkipped?: string
      /** The week the odds were computed through: the requested week only when it is final. */
      playoffOddsThroughWeek?: number
      /** Present instead of `playoffOddsThroughWeek` when no week is final yet. */
      playoffOddsSkipped?: string
    }>,
  )

export const saveCommissionerRanking = (
  sleeperLeagueId: string,
  season: number,
  week: number,
  rosterIds: number[],
) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/power/commissioner`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ season, week, rosterIds }),
  }).then(json<{ saved: number }>)

export async function streamSimulation(
  req: SimRequest,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<SimulationResult> {
  const res = await apiFetch('/api/sims/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    signal,
  })
  if (!res.ok || !res.body) {
    throw await apiError(res)
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  let result: SimulationResult | null = null

  // The reader has to be released on EVERY exit path, not just the clean one.
  // Before this, an abort (or an `event: error` throw) left the loop's reader
  // holding the body open: the fetch was cancelled but nothing told the reader,
  // so navigating away mid-run left a backend simulation still burning CPU
  // against a result nobody would read. That matters in live mode, where an SSE
  // stream is already held open alongside this one.
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += value

      let split: number
      while ((split = buffer.indexOf('\n\n')) !== -1) {
        const raw = buffer.slice(0, split)
        buffer = buffer.slice(split + 2)

        let name = 'message'
        const dataLines: string[] = []
        for (const line of raw.split('\n')) {
          if (line.startsWith('event:')) name = line.slice(6).trim()
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
        }
        if (dataLines.length === 0) continue
        const payload = JSON.parse(dataLines.join('\n'))

        if (name === 'progress') onProgress(payload.fraction)
        else if (name === 'result') result = payload as SimulationResult
        else if (name === 'error') throw new Error(payload.message)
      }
    }
  } finally {
    // Already-closed readers reject here; that is not an error worth surfacing.
    reader.cancel().catch(() => {})
  }

  if (!result) throw new Error('stream ended without a result')
  return result
}

/**
 * `streamSimulation` for a resim the user did not explicitly ask for (a pick
 * landing, a locked-in choice). The backend waits briefly for a simulation
 * permit and then answers 429 + Retry-After (audit 05); on draft night every
 * tab resimulates at once, so a 429 here is expected weather, not a failure.
 * Retry quietly, up to `maxRetries` times, honouring Retry-After with a capped
 * backoff. The caller keeps its previous board on screen meanwhile. Anything
 * other than a 429, or a 429 that survives every retry, is thrown as-is.
 * A user-initiated "Run" should call `streamSimulation` directly and show the
 * error at once.
 */
export async function streamSimulationQuietly(
  req: SimRequest,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
  opts: { maxRetries?: number; capMs?: number } = {},
): Promise<SimulationResult> {
  const maxRetries = opts.maxRetries ?? 3
  const capMs = opts.capMs ?? 8000
  for (let attempt = 0; ; attempt++) {
    try {
      return await streamSimulation(req, onProgress, signal)
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 429 || attempt >= maxRetries || signal?.aborted) throw e
      const waitMs = Math.min(capMs, (e.retryAfterSeconds ?? 2) * 1000 * (attempt + 1))
      await new Promise<void>((resolve, reject) => {
        const id = setTimeout(resolve, waitMs)
        signal?.addEventListener('abort', () => { clearTimeout(id); reject(e) }, { once: true })
      })
    }
  }
}

// --- claude/power-rankings-ballots.md: member ballots (power-ranking mode 2) ---

export type BallotMember = {
  rosterId: number
  managerId: number | null
  manager: string | null
  avatarId: string | null
  /** Sleeper's metadata.team_name, already resolved -- the backend applies the
   *  team_name -> display_name -> null chain and treats the literal "TBD" as
   *  absent (design doc finding 19), so this is renderable as-is. */
  teamName: string | null
  isMe: boolean
}

/**
 * Mirrors LeagueHistoryController.ballot(). `canSubmit` folds together every
 * reason a ballot might be refused -- signed out, not a member of this league,
 * and a week that is not the current one -- so the client never has to
 * re-derive the rule and disagree with the server about it. Sport is no longer
 * one of those reasons (claude/nba-power-rankings.md); a league whose members
 * have never been ingested is, via `isMember`, which is what an NBA league
 * looks like before its first post-V9 ingest.
 */
export type BallotState = {
  season: number
  week: number
  canSubmit: boolean
  canCommission: boolean
  /** False when no league_member row carries is_commissioner -- i.e. this
   *  league predates the flag and needs a re-ingest. The page says so rather
   *  than silently showing nobody an editor. */
  commissionerKnown: boolean
  memberCount: number
  ballotCount: number
  members: BallotMember[]
  mine: { rosterIds: number[]; submittedAt: string } | null
}

export const getBallot = (sleeperLeagueId: string, week?: number) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/ballot${week == null ? '' : `?week=${week}`}`).then(json<BallotState>)

/** rosterIds[0] is 1st. The season is read from league.season server-side and
 *  nothing here is trusted for it, so it is deliberately not a parameter. */
export const submitBallot = (sleeperLeagueId: string, week: number, rosterIds: number[]) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/ballot`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ week, rosterIds }),
  }).then(json<{ saved: number }>)

// --- specs/004-ffwrapped-feature-parity US2: the Roster management page ---

/**
 * One team's season. Mirrors RosterManagementService.TeamRow.
 *
 * `efficiency` is nullable on purpose and must not be coerced to a number at
 * the edge: null means there was no potential to divide by, and rendering that
 * as 100% would be the most flattering possible wrong answer. `weeksExcluded`
 * lists weeks dropped for want of a per-player breakdown -- they are excluded
 * from the totals, so the page has to say so rather than let a short season
 * read as a full one.
 */
export type RosterManagementTeam = {
  rosterId: number
  managerId: number | null
  teamName: string
  /** Sleeper username, shown under the team name; null for an unowned roster. */
  username: string | null
  avatarId: string | null
  totalPoints: number
  potentialPoints: number
  efficiency: number | null
  weeksCounted: number
  weeksExcluded: number[]
  /** RosterManagementService.TeamRow.grade: letter for the efficiency rank; null with no efficiency or no grade cutoffs. */
  grade?: string | null
}

/** `available: false` carries a reason; it is not an empty table. */
export type RosterManagement = {
  available: boolean
  reason?: string | null
  season: number
  /** Set when the season asked for had not been played and an earlier one is
   *  shown instead. The page says so; a silently different year would be worse
   *  than the refusal it replaces. */
  requestedSeason?: number | null
  sport: Sport
  weeksScored: number
  /** RosterManagementController.body: weeksScored < SeasonWindow.EARLY_THRESHOLD_WEEKS. */
  gradesEarly?: boolean
  /** RosterManagementController: SeasonWindow.EARLY_THRESHOLD_WEEKS. */
  earlyThresholdWeeks?: number
  teams: RosterManagementTeam[]
}

export const getRosterManagement = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/roster-management`).then(json<RosterManagement>)

// --- specs/004-ffwrapped-feature-parity US3: Expected wins ---

/**
 * `luckSource` is a discriminator, not a pair of optional blocks: `swingWeeks`
 * is non-empty only for SWING_WEEKS, so the page shows one explanation or the
 * other and never both.
 */
export type ExpectedWinsSwing = {
  week: number
  result: 'WON' | 'LOST'
  points: number
  weeklyRank: number
  opponent: string
}

export type ExpectedWinsTeam = {
  rosterId: number
  managerId: number | null
  teamName: string
  /** Sleeper username, shown under the team name; null for an unowned roster. */
  username: string | null
  avatarId: string | null
  expectedWins: number
  actualWins: number
  winsAboveExpected: number
  /** Opponents' points per game minus the league's. Positive = harder schedule. */
  strengthOfSchedule: number
  luckSource: 'SWING_WEEKS' | 'CONSISTENT_OPPONENT_SCORING'
  swingWeeks: ExpectedWinsSwing[]
  /** ExpectedWinsService.TeamRow.allPlay: regular-season record against every other roster scored each week. */
  allPlay?: { wins: number; losses: number; ties: number }
  /** ExpectedWinsService.TeamRow.median: regular-season record against each week's median score (odd rosters: the median roster ties). */
  median?: { wins: number; losses: number; ties: number }
}

/** ExpectedWinsService.ScheduleSwap (spec 031). cells[row][col]: the row team's record had it played the column team's opponents, week by week, with its own scores; the diagonal is the real record. Rows and columns share the rosterIds order; join to teams by rosterId. */
export type ScheduleSwap = {
  rosterIds: number[]
  cells: { wins: number; losses: number; ties: number }[][]
  /** Per column: mean over rows of (W + half the ties) / games. Higher = easier schedule. */
  difficultyWinRate: number[]
}

export type ExpectedWins = {
  available: boolean
  reason?: string | null
  season: number
  requestedSeason?: number | null
  sport: Sport
  weeksScored: number
  /** Spec 013: weeksScored < SeasonWindow.EARLY_THRESHOLD_WEEKS, decided server-side
   *  (ExpectedWinsController). Absent on an older backend: treat as early. */
  early?: boolean
  leagueAveragePpg: number
  teams: ExpectedWinsTeam[]
  /** Spec 031. Null when unavailable or under two rosters; absent on an older backend. */
  scheduleSwap?: ScheduleSwap | null
}

export const getExpectedWins = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/expected-wins`).then(json<ExpectedWins>)

// --- specs/004-ffwrapped-feature-parity US4: Season forecast ---

/**
 * Read from one stored simulation snapshot, never computed on load — which is
 * what keeps this view and the playoff-odds figure in the Record cell showing
 * the same number.
 *
 * `winRange` and `averageSeed` are nullable: a snapshot taken before the
 * distributions were stored has no range, and that is not a range of zero.
 */
export type ForecastTeam = {
  rosterId: number
  managerId: number | null
  teamName: string
  /** Sleeper username, shown under the team name; null for an unowned roster. */
  username: string | null
  avatarId: string | null
  playoffOdds: number
  averageWins: number
  projectedPoints: number
  winRange: { p10: number | null; p90: number | null }
  averageSeed: number | null
  seedOnePct: number
  seedOdds: Record<string, number>
}

/** `reason` names which refusal applies; they need different words on screen. */
export type SeasonForecast = {
  available: boolean
  reason?: 'UNMODELLED_SEEDING' | 'NO_SCORED_WEEKS' | 'NOT_COMPUTED' | null
  season: number
  requestedSeason?: number | null
  week?: number
  iterations?: number
  model?: string | null
  teams: ForecastTeam[]
  /**
   * The newest week with stored scores (0 when none), in progress or not. `week` is the
   * week the stored snapshot was taken at. Present on every shape, refusals included.
   */
  latestScoredWeek: number
  /**
   * The newest FINAL week (0 when none): the one the "behind" notice counts against and the
   * recompute targets, so an in-progress week never reads as a week scored since the forecast.
   */
  latestFinalWeek: number
  /** Display only: whether to offer the recompute button. The route re-checks. */
  canCommission: boolean
  /** The resolved season's league is finished (league.status): nothing left to forecast. Present on every shape. */
  seasonComplete: boolean
}

export const getSeasonForecast = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/forecast`).then(json<SeasonForecast>)

// --- specs/004-ffwrapped-feature-parity US5: Weekly report ---

export type WeeklySide = {
  rosterId: number
  teamName: string
  /** Sleeper username, shown under the team name; null for an unowned roster. */
  username: string | null
  avatarId: string | null
  record: string
  points: number
  /** WeeklyReportService.Side.isMe: this roster's manager is the caller's manager (false when signed out). */
  isMe?: boolean
}

export type WeeklyMatchup = { home: WeeklySide; away: WeeklySide }

export type WeeklyPerformer = {
  playerId: string
  playerName: string
  position: string
  teamName: string
  points: number
  /** Spotlight amendment: the player's NFL team, that week's opponent and home/away, and the starting manager's avatar. All null when unknown, never guessed. */
  team: string | null
  opponent: string | null
  isAway: boolean | null
  avatarId: string | null
}

export type WeeklyAward = { kind: string; teamName: string; detail: string }

/**
 * An award that could not be computed, and why. Rendered rather than dropped:
 * a missing award is otherwise indistinguishable from nobody qualifying.
 */
export type WeeklyOmittedAward = { kind: string; reason: string }

/**
 * One player's one game: what they scored, which night, against whom.
 *
 * `opponent` and `isAway` are nullable because a payload without them still
 * describes a real game -- the page shows the night and says the opponent is
 * unknown, rather than guessing one.
 */
export type WeeklyNightPerformance = {
  playerId: string
  playerName: string
  position: string
  teamName: string
  points: number
  date: string
  opponent?: string | null
  isAway?: boolean | null
}

/** One player's whole fantasy week, across every game they played. */
export type WeeklyPlayerWeek = {
  playerId: string
  playerName: string
  position: string
  teamName: string
  totalPoints: number
  gamesPlayed: number
}

/**
 * A ranking that could not be filled, and why. A discriminator, not a sentence:
 * the words a reader sees live in the page.
 */
export type WeeklySectionUnavailable = { section: 'BEST_NIGHTS' | 'BEST_WEEK'; reason: string }

/**
 * Carries EITHER `topPerformers` OR the `bestNights`/`bestWeek` pair, never
 * both. Which one depends on whether the sport's players can play more than
 * once in a scoring period -- football cannot, so its best night and best week
 * are the same list and only `topPerformers` is sent.
 *
 * The inapplicable side is **absent**, not an empty array. An empty array would
 * mean "we looked and found none"; absence means "this does not apply here".
 */
export type WeeklyReport = {
  available: boolean
  reason?: string | null
  season: number
  requestedSeason?: number | null
  /** The week this report is about. For a request of week 0 ("latest"), the resolved week. */
  week: number
  /** The newest STORED week, 0 when none: the top of the week input (an in-progress week can be viewed on purpose). */
  latestScoredWeek: number
  /** The newest FINAL week, 0 when none: what week 0 ("latest") resolves to when any week is final. */
  latestFinalWeek: number
  /** Whether `week` is final. False means scores can still change; the page says so. */
  weekFinal: boolean
  sport: Sport
  playersPlayMultiplePerPeriod: boolean
  matchups: WeeklyMatchup[]
  topPerformers?: WeeklyPerformer[]
  bestNights?: WeeklyNightPerformance[]
  bestWeek?: WeeklyPlayerWeek[]
  /**
   * `ALL_GAMES_PLAYED` says the week totals count every game a player played,
   * including games this league's scoring never counted. The page's disclosure
   * is driven by this rather than by hardcoded prose.
   */
  basis?: 'ALL_GAMES_PLAYED' | null
  sectionsUnavailable?: WeeklySectionUnavailable[]
  awards: WeeklyAward[]
  awardsOmitted: WeeklyOmittedAward[]
  /**
   * Spec 045: this response's scores were read live from Sleeper (an in-progress week that is not stored).
   * Always `weekFinal: false`, with empty rankings and awards; the page labels it and says rankings and
   * awards come once the week is final.
   */
  live: boolean
  /**
   * Spec 045: the in-progress week that is not stored yet, when one exists (null otherwise, and when the
   * live read failed, because Sleeper's week is then unknown). The page offers it as "Week N in progress"
   * and lets the stepper reach it, even though `latestScoredWeek` has not caught up.
   */
  liveWeek: number | null
  /** Spec 045: the Sleeper league id of the season actually shown; differs from the route's after a fallback. */
  sleeperLeagueId: string | null
  /**
   * Spec 057: where this week's team scores came from. Null for a live (unstored) week and the unavailable shapes.
   * Per-player points in the report are always the public feed's, whatever this says.
   */
  scoreSource: ScoreSource | null
}

/** `week` 0 asks for the latest scored week; the response's `week` says which that was. */
export const getWeeklyReport = (sleeperLeagueId: string, week: number) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/weekly-report/${week}`).then(json<WeeklyReport>)

// --- specs/020-ai-weekly-recap: the AI-written weekly recap ---
// Mirrors RecapController.body (backend/.../recap) field for field; every key is always present.

export type RecapState =
  | 'FEATURE_OFF'
  | 'NOT_ENTITLED'
  | 'WEEK_NOT_FINAL'
  | 'GENERATING'
  | 'READY'
  | 'FAILED'
  | 'RATE_LIMITED'

export type RecapRevisionReason = 'NUMBERS_CHANGED' | 'NAMES_CHANGED' | 'MODEL_OR_PROMPT_CHANGED' | 'REPORT_CHANGED'

export type RecapFailureReason =
  | 'UNGROUNDED'
  | 'REFUSED'
  | 'TRUNCATED'
  | 'MALFORMED'
  | 'API_ERROR'
  | 'RATE_LIMITED_UPSTREAM'

export type RecapSection = { title: string; body: string; cites: string[] }

export type RecapResponse = {
  state: RecapState
  /** The resolved season; null when the server stopped before resolving one (FEATURE_OFF). */
  season: number | null
  week: number
  /** The stored recap's model whenever a body is sent, stale included. */
  model: string | null
  generatedAt: string | null
  revision: number | null
  /** Null at revision 1 and whenever there is no body. */
  revisionReason: RecapRevisionReason | null
  /** The body is an older recap than the current numbers. */
  stale: boolean
  headline: string | null
  sections: RecapSection[] | null
  failureReason: RecapFailureReason | null
}

export const fetchRecap = (sleeperLeagueId: string, week: number, signal?: AbortSignal) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/recap/${week}`, { signal }).then(json<RecapResponse>)

// --- specs/014-home-player-spotlight: Player spotlight on the league home ---
// Mirrors specs/014-home-player-spotlight/contracts/player-spotlight-api.md field for field.

export type SpotlightOwnership = {
  rostered: boolean
  /** Present only when rostered; may be absent for a roster with no name. */
  teamName?: string | null
  /** The owning manager's Sleeper avatar id; present only when rostered, may be null. */
  avatarId?: string | null
  isMe?: boolean
}

/** `opponent`/`isAway` are null when unknown (never guessed). */
export type SpotlightPerformance = {
  playerId: string
  name: string
  position: string | null
  team: string | null
  opponent: string | null
  isAway: boolean | null
  points: number
  ownership: SpotlightOwnership
}

/** `points`/`opponent`/`isAway` are present only when `outcome` is `PLAYED`. */
export type SpotlightTrendingEntry = {
  rank: number
  playerId: string
  name: string
  position: string | null
  team: string | null
  addCount: number
  ownership: SpotlightOwnership
  outcome: 'PLAYED' | 'DID_NOT_PLAY' | 'NO_GAME' | 'NO_PERIOD'
  points?: number
  opponent?: string | null
  isAway?: boolean | null
}

/** What the sections are scored against; discriminated on `kind`. */
export type SpotlightPeriod =
  | { kind: 'NIGHT'; date: string; gamesCount: number }
  | { kind: 'WEEK'; week: number; weekFinal: boolean }

export type SpotlightPerformanceSection = {
  entries: SpotlightPerformance[]
  unavailable: 'NO_PERIOD' | 'NO_ROOKIE_PLAYED' | 'NO_ROSTERED_PLAYED' | 'SECTION_FAILED' | null
}

export type SpotlightTrendingSection = {
  entries: SpotlightTrendingEntry[]
  lookbackHours: number
  /** ISO instant; null = never fetched. */
  fetchedAt: string | null
  stale: boolean
  omittedUnknownPlayers: number
  unavailable: 'NEVER_FETCHED' | 'SECTION_FAILED' | null
}

/** `applies: false` carries only these four fields. */
export type PlayerSpotlightInapplicable = {
  applies: false
  reason: string
  season: number
  sport: Sport
}

export type PlayerSpotlightApplicable = {
  applies: true
  reason?: null
  season: number
  sport: Sport
  playersPlayMultiplePerPeriod: boolean
  period: SpotlightPeriod | null
  periodUnavailable: 'NO_GAMES_YET' | 'NO_COMPLETE_NIGHT_YET' | 'NO_WEEK_SCORED' | null
  /** Date (YYYY-MM-DD) of a later night that has rows but is not yet complete. */
  laterNightInProgress: string | null
  /** YYYY-MM-DD; null when unknown, never guessed. */
  seasonStartDate: string | null
  /** Absent (not null, not []) when the sport has no per-night list; football uses the weekly report's topPerformers. */
  topOfNight?: SpotlightPerformanceSection
  trending: SpotlightTrendingSection
  rookieWatch: SpotlightPerformanceSection
}

export type PlayerSpotlight = PlayerSpotlightInapplicable | PlayerSpotlightApplicable

export const getPlayerSpotlight = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/player-spotlight`).then(json<PlayerSpotlight>)

// --- specs/008-season-superlatives: Season superlatives ---

export type SuperlativeKind =
  | 'HIGHEST_WEEK' | 'LOWEST_WEEK' | 'BIGGEST_BLOWOUT' | 'CLOSEST_GAME'
  | 'CLOSE_WINS' | 'CLOSE_LOSSES' | 'LUCKIEST' | 'UNLUCKIEST' | 'MOST_BENCH_POINTS'
  | 'WAIVER_WIRE_WARRIOR' | 'JABARI_SMITH_JR' | 'JOEL_EMBIID' | 'UNETHICAL' | 'TRENDING_TONY'
  | 'HEATER' | 'ICE_COLD' | 'MR_CONSISTENT' | 'BOOM_OR_BUST' | 'EMPTY_SEAT' | 'FLEECED'

export type SuperlativeHolder = {
  rosterId: number
  managerId: number | null
  teamName: string
  /** Sleeper username, shown under the team name; null for an unowned roster. */
  username: string | null
  avatarId: string | null
}

/** JABARI_SMITH_JR only (added 2026-09-28, research R16): `[]` for every other kind. `team` is nullable -- a free agent has none. */
export type SuperlativePlayerHolder = {
  playerId: string
  playerName: string
  position: string | null
  team: string | null
  adds: number
  distinctTeams: number
}

/** Spec 040: one player's share of a team's award figure. Mirrors SeasonSuperlativesService.PlayerContribution. Payload order is the ranking; never re-sort. */
export type SuperlativePlayerContribution = {
  rank: number
  /** Null for a row that is not a player (e.g. a pick that never became one). */
  playerId: string | null
  playerName: string
  position: string | null
  team: SuperlativeHolder
  value: number
  note: string | null
}

/**
 * One row of a superlative's full standings (specs/010-superlatives-full-standings).
 * Mirrors SeasonSuperlativesService.Standing. Payload order is the ranking order; never
 * re-sort. `rank` is null exactly when `hasValue` is false, and `missingReason` is
 * non-null exactly when `hasValue` is false. Ties share a rank (1, 1, 3).
 */
export type SuperlativeStanding = {
  rank: number | null
  team: SuperlativeHolder
  value: number | null
  /** Per-row context line ("week 7", "vs X · week 3"); may be null. */
  note: string | null
  hasValue: boolean
  missingReason: string | null
}

/** JABARI_SMITH_JR only (spec 010): the top players by adds, `[]` for every other kind. Mirrors SeasonSuperlativesService.PlayerStanding. `position` and `team` are nullable. */
export type SuperlativePlayerStanding = {
  rank: number
  playerId: string
  playerName: string
  position: string | null
  team: string | null
  adds: number
  distinctTeams: number
}

/** Present only when fewer than the season's scored weeks were usable for a pairing-based kind. */
export type SuperlativeCoverage = {
  weeksCovered: number
  weeksExcluded: number
  reasons: string[]
}

type SwingWeek = ExpectedWinsSwing

/**
 * One row of a superlative's supporting detail, discriminated by `type`
 * (contracts/superlatives-api.md's detail table). Only `WEEK_SCORE` and `GAME`
 * are produced today (US1); the rest are here so later phases (US2-US6) need
 * no shape change, only a service that fills them in.
 */
export type SuperlativeDetail =
  | { type: 'WEEK_SCORE'; week: number; rosterId: number; points: number }
  | {
      type: 'GAME'
      week: number
      rosterId: number
      opponentRosterId: number
      opponentTeamName: string
      points: number
      opponentPoints: number
      margin: number
    }
  | {
      type: 'LUCK'
      rosterId: number
      actualWins: number
      expectedWins: number
      winsAboveExpected: number
      swingWeeks: SwingWeek[]
      fromWeek: number
      throughWeek: number
      /** A one-line sentence built from winsAboveExpected, e.g. "2.40 more wins than their scores earned". */
      reading: string
    }
  | {
      type: 'BENCH_TOTAL'
      rosterId: number
      pointsLeft: number
      weeksCounted: number
      fromWeek: number
      throughWeek: number
      biggestWeek: { week: number; pointsLeft: number } | null
    }
  | {
      type: 'PICKUP'
      /** Added T040 (specs/008-season-superlatives): every other per-holder detail type carries this; without it a tied holder's pickups can't be told apart from another holder's. */
      rosterId: number
      playerId: string
      playerName: string
      position: string
      addedWeek: number
      addType: 'WAIVER' | 'FREE_AGENT'
      startedWeeks: number[]
      points: number
    }
  | {
      type: 'ABSENCE'
      /** Added T049, same reasoning as PICKUP's own T040 fix: every other per-holder detail type carries rosterId, and without it a tied holder's absences can't be told apart from another holder's. */
      rosterId: number
      playerId: string
      playerName: string
      position: string
      /** Spec 040: distinct weeks charged (rostered, absent, zero games played that week). This is what the cost multiplies. */
      weeksMissed: number
      /** Spec 040: absence rows inside the charged weeks -- context ("sat M games"), not charged. */
      gamesMissed: number
      pointsPerGame: number
      estimatedPointsLost: number
      estimated: boolean
    }
  | {
      type: 'CONDUCT'
      playerId: string
      playerName: string
      rosterId: number
      source: 'SUSPENDED' | 'COMMISSIONER'
      weeks: number[]
      reason: string | null
    }
  | {
      type: 'ADD'
      /** Which tied player (from `Superlative.playerHolders`) this add belongs to -- added 2026-09-28, US7. */
      playerId: string
      week: number
      rosterId: number
      /** The adding team's own name/avatar, carried on the row -- these teams aren't holders here, so the page has nothing else to look them up in (same reasoning as GAME's opponentTeamName). */
      teamName: string
      avatarId: string | null
      addType: 'WAIVER' | 'FREE_AGENT'
      /** null when not a bid (a free-agent add, or a waiver claim with no FAAB); 0 is a real bid, never confused with null. */
      faabBid: number | null
    }
  | {
      /** Spec 051 (TRENDING_TONY): one counted pickup that was on Sleeper's trending list when it was made. Mirrors SeasonSuperlativesService.TrendingPickupDetail. `position` is null when the player isn't in the player table. */
      type: 'TRENDING_PICKUP'
      playerId: string
      playerName: string
      position: string | null
      rosterId: number
      week: number
      addType: 'WAIVER' | 'FREE_AGENT'
      /** 1-based place on the nearest trending list (the award counts ranks 1..15). */
      trendingRank: number
      /** Sleeper's own platform-wide add count behind that rank. */
      addCount: number
      /** When the matched trending list was recorded (ISO instant). */
      snapshotAt: string
    }
  | {
      /** Spec 080 (HEATER / ICE_COLD): one run of consecutive wins or losses; a tie ends a run. Mirrors SeasonSuperlativesService.StreakDetail. */
      type: 'STREAK'
      rosterId: number
      runType: 'WIN' | 'LOSS'
      length: number
      fromWeek: number
      throughWeek: number
      /** True when the run reaches the latest scored week and could still grow. */
      active: boolean
      throughWeekFinal: boolean
    }
  | {
      /** Spec 080 (MR_CONSISTENT / BOOM_OR_BUST). Mirrors SeasonSuperlativesService.SpreadDetail. cvPct is week-normalised; rawCvPct is not. */
      type: 'SPREAD'
      rosterId: number
      weeks: number
      mean: number
      sd: number
      cvPct: number
      rawCvPct: number
    }
  | {
      /** Spec 080 (EMPTY_SEAT). Mirrors SeasonSuperlativesService.DeadSlotTotalDetail. byReason keys: EMPTY, DID_NOT_PLAY, NO_GAME. */
      type: 'DEAD_SLOTS'
      rosterId: number
      slots: number
      weeksWithDeadSlot: number
      byReason: Record<string, number>
      unjudged: number
    }
  | {
      /** Spec 080 (FLEECED). Mirrors SeasonSuperlativesService.TradeBalanceDetail. */
      type: 'TRADE_BALANCE'
      rosterId: number
      balance: number
      tradesCounted: number
      notCounted: { txId: string; week: number; why: string }[]
    }

/** Spec 051: how much of the season's pickups the Trending Tony could actually judge. `judged + notJudged === totalPickups`. */
export type TrendingCoverage = {
  /** Time of the earliest pickup that could be judged (ISO instant). */
  judgingSinceAt: string
  judged: number
  notJudged: number
  totalPickups: number
}

export type Superlative = {
  kind: SuperlativeKind
  available: boolean
  reason?: string | null
  early: boolean
  value: number | null
  unit: 'POINTS' | 'WINS' | 'GAMES' | 'ADDS' | 'PERCENT' | 'STREAK' | 'SPREAD_PCT' | 'SLOTS' | null
  holders: SuperlativeHolder[]
  emptyReason?: string | null
  detail: SuperlativeDetail[]
  coverage: SuperlativeCoverage | null
  /** JABARI_SMITH_JR only (added 2026-09-28); `[]` for every other kind. `holders` and `playerHolders` are both `[]` iff `emptyReason` is non-null or `available` is false. */
  playerHolders: SuperlativePlayerHolder[]
  /** Spec 010: every roster ranked, in payload order (never re-sort). `[]` when unavailable/empty and for JABARI_SMITH_JR. */
  standings: SuperlativeStanding[]
  /** Spec 010: JABARI_SMITH_JR only; `[]` for every other kind. */
  playerStandings: SuperlativePlayerStanding[]
  /** Spec 040: JOEL_EMBIID, WAIVER_WIRE_WARRIOR, UNETHICAL carry every contributing player; `[]` for every other kind. */
  playerContributions: SuperlativePlayerContribution[]
  /** Spec 051: TRENDING_TONY only; `null` for every other kind and whenever the award is unavailable. Non-null on every available TRENDING_TONY card, even with no holders. */
  trendingCoverage: TrendingCoverage | null
}

export type SuperlativesResponse = {
  available: boolean
  reason?: string | null
  season: number
  requestedSeason?: number | null
  sport: Sport
  throughWeek: number | null
  weeksScored: number
  regularSeasonEnd: number | null
  early: boolean
  earlyThresholdWeeks: number
  closeGameMargin: number
  suspensionWeeksObserved: number[]
  commissionerListAvailable: boolean
  superlatives: Superlative[]
  /**
   * The resolved league-season's own Sleeper id -- NOT necessarily the id in
   * the URL. The cards above resolve through `LeagueSeasonResolver`, which
   * can walk back to an older PLAYED season (`requestedSeason` says when it
   * did). Use it for links that must land on the season the cards show.
   *
   * Spec 040 (2026-10-20): the commissioner's list is NO LONGER addressed by
   * this field. It edits the URL's own league row and names its season; the
   * 2026-09-23 rule "always the resolved id" is reversed on purpose (see
   * CommissionerListPanel).
   */
  leagueSleeperId: string
  /**
   * Spec 057: where each scored week's team scores came from, FEED included so the page never infers.
   * COMMISSIONER = typed in by the league commissioner from the Sleeper app; OFFICIAL = Sleeper's season-total
   * snapshots; FEED = Sleeper's public matchup score. Mirrors SeasonSuperlativesService.WeekSource.
   */
  scoreSources: WeekScoreSource[]
}

/** Spec 057: mirrors WeekScoreResolver.Source. */
export type ScoreSource = 'COMMISSIONER' | 'OFFICIAL' | 'FEED'

export type WeekScoreSource = { week: number; source: ScoreSource }

export const fetchSuperlatives = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/superlatives`).then(json<SuperlativesResponse>)

// --- specs/009-auto-data-refresh T024: refresh on visit ---

/**
 * Mirrors refresh/LeagueRefreshService.State. FAILED means the last attempt
 * failed and no newer success exists; COMPLETE means the season is fully loaded
 * and is never fetched again.
 */
export type RefreshState = 'FRESH' | 'RUNNING' | 'FAILED' | 'COMPLETE'

/**
 * Mirrors RefreshController's body (contracts/refresh-api.md). `leagueSleeperId`
 * and `season` name the league-season the pages show after the resolver walks
 * back, not necessarily the URL's. Both timestamps are null until the first
 * success or failure, and the backend builds this body from a mutable map for
 * that reason.
 */
export type RefreshStatus = {
  state: RefreshState
  leagueSleeperId: string
  season: number
  lastSuccessAt: string | null
  lastFailureAt: string | null
  seasons: { leagueSleeperId: string; season: number; state: RefreshState }[]
}

/** Starts a background refresh if the league is stale and returns at once. Called once per league change by the rail. */
export const refreshLeague = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/refresh`, { method: 'POST' }).then(json<RefreshStatus>)

/** Same body, starts nothing. The rail polls this while a refresh runs. */
export const getLeagueRefresh = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/refresh`).then(json<RefreshStatus>)

// --- specs/008-season-superlatives T059: the commissioner's conduct list (UNETHICAL) ---

/**
 * One entry on the commissioner's list. `addedBy` is null when the configured app owner added it, who has no manager row in the league (data-model.md).
 *
 * Spec 040: `appliesThroughWeek` null = rest of the season. `position` / `proTeam` are null for an id with no player row.
 * `charges`, `playerWeeks` and `alsoFlaggedBySleeperWeeks` ride only on the GET list; POST and PUT return the plain row,
 * so they are optional here and the panel refetches the list after every write.
 */
export type ConductEntry = {
  id: number
  playerId: string
  playerName: string
  position: string | null
  proTeam: string | null
  reason: string
  appliesFromWeek: number
  appliesThroughWeek: number | null
  addedBy: string | null
  createdAt: string
  /** Rosters this entry charges today (scored regular-season weeks only). */
  charges?: ConductCharge[]
  /** Distinct (roster, week) pairs this entry charges. 0 = "not rostered in these weeks yet". */
  playerWeeks?: number
  /** Charged weeks Sleeper's own suspension capture also covers, which add nothing on top. */
  alsoFlaggedBySleeperWeeks?: number[]
}

export type ConductCharge = { team: SuperlativeHolder; weeks: number[] }

/** A player the picker offers. `fantasyTeam` is null when no roster is known to hold him. */
export type ConductCandidate = {
  playerId: string
  playerName: string
  position: string | null
  proTeam: string | null
  fantasyTeam: SuperlativeHolder | null
}

/**
 * Per league-SEASON, not per league chain (spec amendment 9): a new season's
 * league row starts with an empty list, and last season's entries stay
 * attached to last season. `canEdit` is `LeagueMembership.canCommission`,
 * the same gate the write endpoints enforce with, so display and
 * enforcement can't disagree. Spec 040: `season` names the league row this
 * list belongs to (the URL's), which can be newer than the award cards';
 * `candidates` are the players the picker can offer (empty until rosters load).
 */
export type ConductList = {
  season: number
  canEdit: boolean
  commissionerKnown: boolean
  entries: ConductEntry[]
  candidates: ConductCandidate[]
}

export const fetchConductList = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/conduct-list`).then(json<ConductList>)

/**
 * Surfaces the server's `{message}` on a 400 (bad reason/week/player) or a
 * 403 (not the commissioner) -- distinct from the generic `json()` helper
 * above, which reads `body.error`, not `body.message`.
 */
async function conductListResult<T>(res: Response): Promise<T> {
  if (!res.ok) {
    throw await apiError(res)
  }
  // DELETE returns 204 with no body.
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

/** Upserts on (league, player). 200 with the saved plain entry; throws with the server's message on 400/403. `appliesThroughWeek: null` = rest of the season. */
export const saveConductEntry = (
  sleeperLeagueId: string,
  entry: { playerId: string; reason: string; appliesFromWeek: number; appliesThroughWeek: number | null },
) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/conduct-list`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  }).then((res) => conductListResult<ConductEntry>(res))

/** Spec 040: edit an entry in place (the player is fixed). 200 with the plain row; 400 through < from, 403 not the commissioner, 404 an id from another league. */
export const updateConductEntry = (
  sleeperLeagueId: string,
  entryId: number,
  body: { reason: string; appliesFromWeek: number; appliesThroughWeek: number | null },
) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/conduct-list/${entryId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then((res) => conductListResult<ConductEntry>(res))

/** 204 on success; throws with the server's message on 403, or a 404 when entryId belongs to a different league. */
export const deleteConductEntry = (sleeperLeagueId: string, entryId: number) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/conduct-list/${entryId}`, {
    method: 'DELETE',
  }).then((res) => conductListResult<void>(res))

// --- specs/004-ffwrapped-feature-parity US6: transactions ---

/**
 * `postMovePositionalRank` is null when no week has been played since the move
 * — ungraded, not bad. `weeksCounted` rides beside every rank so a one-week
 * sample is not read as a season verdict.
 *
 * Rank is within the player's own position, among players rostered in THIS
 * league. ffwrapped ranks against a wider pool, so the numbers are close but
 * not identical; the direction is what `rankDirection` states.
 */
export type MovedPlayer = {
  playerId: string
  playerName: string
  position: string | null
  postMovePositionalRank: number | null
  weeksCounted: number
  // Spec 035 F10: present (true) only for an ESPN player the matcher refused. His playerId is
  // `espn:<id>`, he has no player page, and his rank is always null. Absent for every Sleeper player.
  unmatched?: boolean
  // ESPN's team for an unmatched player; absent otherwise.
  team?: string | null
}

export type TransactionAdd = {
  week: number
  teamName: string
  type: string
  status: string | null
  added: MovedPlayer
  dropped: MovedPlayer | null
  faabBid: number | null
}

// --- specs/033-trade-verdicts: mirrors contracts/api.md (TradeVerdictService / RosterManagementController) ---

export type TradeAssetStatus =
  | 'COUNTED'
  | 'NO_WEEK_YET'
  | 'UNDONE'
  | 'LEFT_BEFORE_PLAYING'
  | 'NEVER_PLAYED_FOR_THEM'
  | 'NOT_DRAFTED_YET'
  | 'PICK_NOT_MATCHED'
  | 'ALREADY_HELD'

/** A traded player. `firstWeek`/`lastWeek`/`postMovePositionalRank` are null unless status is COUNTED. */
export type TradePlayerAsset = {
  kind: 'PLAYER'
  playerId: string
  playerName: string
  position: string | null
  status: TradeAssetStatus
  firstWeek: number | null
  lastWeek: number | null
  startedPoints: number
  benchPoints: number
  weeksCounted: number
  duplicateWeeks: number[]
  postMovePositionalRank: number | null
  /** this player's whole season, ordered by first week (US2) */
  stretches: TradeStretch[]
}

export type TradeStretchHow = 'DRAFT' | 'TRADE' | 'WAIVER' | 'FREE_AGENT' | 'COMMISSIONER' | 'UNEXPLAINED'

/** One roster's unbroken run with the player. Points are from final weeks only, over the whole stretch. */
export type TradeStretch = {
  rosterId: number
  teamName: string
  firstWeek: number
  lastWeek: number
  how: TradeStretchHow
  /** null for a draft pick (and an unexplained stretch) */
  viaTxId: string | null
  startedPoints: number
  benchPoints: number
  /** weeks where two rosters listed him and neither started him */
  duplicateWeeks: number[]
  /** true when the roster did not start him in the stretch's first week (possible boundary week) */
  leadingUnstarted: boolean
}

/** `pickNo` and `player` are null unless the pick resolved to a drafted player. */
export type TradePickAsset = {
  kind: 'PICK'
  season: number
  round: number
  originalRosterId: number
  status: TradeAssetStatus
  pickNo: number | null
  player: TradePlayerAsset | null
}

export type TradeFaabAsset = { kind: 'FAAB'; amount: number; fromRosterId: number; fromTeamName: string }

export type TradeAsset = TradePlayerAsset | TradePickAsset | TradeFaabAsset

export type TradeVerdictState =
  | 'WINNER'
  | 'EVEN'
  | 'NO_WEEK_YET'
  | 'UNDONE'
  | 'RESTORED'
  | 'NONE_COUNTED'
  | 'NOT_COMPARABLE'

export type TradeVerdict = {
  state: TradeVerdictState
  /** null unless WINNER */
  winnerRosterId: number | null
  /** started points, winner minus runner-up; null unless WINNER or EVEN */
  margin: number | null
  weeksCounted: number
  /** league.status complete: "final" rather than "so far" */
  final: boolean
}

export type TradeSide = {
  rosterId: number
  teamName: string
  startedTotal: number
  benchTotal: number
  weeksCounted: number
  assets: TradeAsset[]
}

export type LeagueTrade = {
  txId: string
  /** Sleeper's leg: the week the trade was PROPOSED. Show `acceptedAt` instead. */
  week: number
  /** ISO-8601 instant of acceptance; null if Sleeper sent none */
  acceptedAt: string | null
  /** false when this trade was stored before V34: its picks and FAAB are unknown */
  assetsLoaded: boolean
  verdict: TradeVerdict
  /** ranked by startedTotal, descending */
  sides: TradeSide[]
}

export type ManagerTransactionCounts = {
  managerId: number | null
  teamName: string
  counts: Record<string, number>
  total: number
}

export type LeagueTransactions = {
  available: boolean
  reason?: string | null
  season: number
  sport: Sport
  byManager: ManagerTransactionCounts[]
  trades: LeagueTrade[]
  adds: TransactionAdd[]
  rankDirection: string
  /** league.status complete: verdicts read "final", else "so far" */
  seasonFinal: boolean
  /** false while any stored trade predates V34 (picks and FAAB unknown) */
  tradeAssetsLoaded: boolean
  /** the last FINAL week; no later week ever counts */
  throughWeek: number
  /** how well the stored moves explain the weekly rosters (R5); null when unavailable */
  reconciliation: TradeReconciliation | null
}

export type TradeReconciliation = {
  playerWeeksChecked: number
  /** roster changes with no draft pick or inbound move behind them */
  unexplainedStretches: number
  /** adds whose player's next move came in the same leg: expected, not errors */
  sameWeekInAndOut: number
  /** adds that never reached a scored roster before the next move; each is listed in examples */
  neverOnAScoredRoster: number
  /** at most 10 sentences */
  examples: string[]
}

export const getLeagueTransactions = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/transactions`).then(json<LeagueTransactions>)

/*
 * specs/017-nba-schedule-grid. Mirrors contracts/api.md C1 and C2 field for
 * field (the Java records ScheduleGridService.Result and NextMatchupService.Result).
 */
export type ScheduleWeek = { week: number; firstDate: string | null; lastDate: string | null }
export type ScheduleTeam = { team: string; games: number[]; seasonTotal: number }
export type PlayoffWindow = { startWeek: number | null; endWeek: number | null; reason: string | null }
export type LeagueSchedule = {
  sport: Sport
  season: number
  available: boolean
  reason: string | null
  fetchedAt: string | null
  currentWeek: number | null
  lastLeagueWeek: number | null // added after review (F2)
  seasonOver: boolean // added after review (F2)
  weeks: ScheduleWeek[]
  playoff: PlayoffWindow
  teams: ScheduleTeam[]
  /** exhibition: games with a non-franchise side (an All-Star team), not counted either. */
  excluded: { postponed: number; canceled: number; exhibition: number }
}
export const getLeagueSchedule = (id: string) =>
  apiFetch(`/api/leagues/${id}/schedule`).then(json<LeagueSchedule>)

/*
 * specs/046-adp-compare-auction-board US1. Mirrors the Java records AdpCompareService.Response / Source /
 * Player / Draft field for field (contracts/adp-compare-api.md, amended). Every ADP value is nullable: a
 * source that doesn't rank a player sends null, and a stale type here would not warn (AGENTS.md hard rule).
 * US3 (the live auction) extends AdpDraft with teamsState/sales and AdpPlayer with `sale`.
 */
export type AdpSourceKey = 'sleeper_dynasty' | 'sleeper_redraft' | 'yahoo'
export type AdpSource = {
  key: AdpSourceKey
  label: string
  /** ISO date of the newest capture; null = no capture, which the page words as "unavailable". */
  capturedOn: string | null
  /** Players the source ranked (Yahoo: matched plus unmatched); 0 with no capture. */
  ranked: number
  scoring: 'dynasty' | 'redraft'
  /** Yahoo only: ranked players no local player matched. Null for the Sleeper sources. */
  unmatched: number | null
  /** Yahoo only: the deepest ADP it ranks, context for the reader (not a tint rule). */
  deepestAdp: number | null
  /** Yahoo only: share of leagues below which a Yahoo value isn't trusted (0.5, hand-set and arbitrary). */
  minPercentDrafted: number | null
}
export type AdpPlayer = {
  /** Null for a Yahoo player no local player matched; such a row carries only Yahoo fields. */
  playerId: number | null
  sleeperId: string | null
  name: string
  team: string | null
  positions: string[]
  yearsExp: number | null
  dynasty: number | null
  redraft: number | null
  yahooAdp: number | null
  yahooCost: number | null
  /** 0..1: the share of Yahoo's leagues that drafted him. */
  yahooPctDrafted: number | null
  /** What he sold for in this league's auction; null on a row nobody has bought (and for every snake draft). */
  sale: AdpSale | null
}
export type AdpSale = { amount: number | null; managerId: number | null; pickNo: number }
/** One draft slot's money. Manager fields are null while the slot has no manager; left/maxBid only when no budget. */
export type AdpTeamState = {
  managerId: number | null
  name: string | null
  avatar: string | null
  slot: number
  spent: number
  filled: number
  spotsLeft: number
  left: number | null
  maxBid: number | null
  /** Picks Sleeper sent no price for: `spent` is a floor when this is above 0. */
  priceMissing: number
  /** The caller (X-Sleeper-User) is this slot's manager; false when signed out or the slot has no manager. */
  mine: boolean
}
export type AdpSaleRow = {
  pickNo: number
  amount: number | null
  managerId: number | null
  playerId: number | null
  /** Never blank: the player, else Sleeper's name for him, else "Unknown player". */
  name: string
  priceMissing: boolean
}
export type AdpDraft = {
  sleeperDraftId: string
  type: string
  /** Nullable column, passed through (spec 046 C7). */
  status: string | null
  teams: number
  rounds: number
  budget: number | null
  /** Auction drafts only: the server OMITS both for a snake draft (not empty arrays). */
  teamsState?: AdpTeamState[]
  /** Newest sale first. */
  sales?: AdpSaleRow[]
}
export type AdpCompareResponse = {
  sport: Sport
  sources: AdpSource[]
  players: AdpPlayer[]
  /** Yahoo's average prices, each floored at 1, descending. Empty without a Yahoo capture. */
  costCurve: number[]
  /** Null when the league has no Sleeper draft row (and always for ESPN leagues). */
  draft: AdpDraft | null
}
export const getAdpCompare = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${encodeURIComponent(sleeperLeagueId)}/adp-compare`).then(json<AdpCompareResponse>)

export type TrendRole = 'RISER' | 'FALLER' | 'STEADY'
export type PlayerTrendsReason = 'NOT_CONFIGURED' | 'NOT_BASKETBALL' | 'NO_GAMES'
export type StreamingReason = 'SEASON_COMPLETE' | 'NOT_DRAFTED' | 'ROSTERS_NOT_LOADED'
export type OneGameCredit = { code: 'ONE_GAME_CREDITED'; share: number; seasonMeasured: number }
export type TrendRow = {
  sleeperPlayerId: string
  name: string
  positions: string[]
  team: string | null
  games: number
  lastGameDate: string
  recentMin: number | null
  seasonMin: number | null
  minDelta: number | null
  role: TrendRole | null
  recentUsg: number | null
  seasonUsg: number | null
  ptsPerMin: number | null
  seasonPts: number | null
  formPts: number | null
  missedTeamGames: number
  rostered: boolean | null
  rosteredBy: string | null
  /** null exactly when `rostered` is null (ownership unknown); false for a free agent (spec 042). */
  rosteredByMe: boolean | null
  gamesThisWeek: number | null
  gamesNextWeek: number | null
}
export type PlayerTrends = {
  sport: Sport
  season: number
  available: boolean
  reason: PlayerTrendsReason | null
  rolesSeason: number | null
  rolesFallback: boolean
  streamingSeason: number | null
  streamingFallback: boolean
  windows: { recentGames: number; formGames: number; formMinGames: number; minSeasonGames: number; recencyDays: number }
  roleThresholdMinutes: number | null
  currentWeek: number | null
  risersTotal: number
  fallersTotal: number
  /** Per ownership group; 0 when ownership isn't known (streamingReason is set). */
  risersFreeAgentTotal: number
  risersRosteredTotal: number
  fallersFreeAgentTotal: number
  fallersRosteredTotal: number
  excludedStale: number
  excludedNoTeam: number
  /** The data season's last game date (ISO), the day "stale" is measured from. */
  staleReferenceDate: string | null
  risers: TrendRow[]
  fallers: TrendRow[]
  streamingReason: StreamingReason | null
  rostersFetchedAt: string | null
  streaming: TrendRow[]
  oneGameCredit: OneGameCredit | null
}
export const getPlayerTrends = (id: string) =>
  apiFetch(`/api/leagues/${id}/player-trends`).then(json<PlayerTrends>)

// --- specs/022-player-stat-analysis: the player page (contracts/api.md C1) ---
// Mirrors PlayerStatsPage and its nested Java records field for field. Jackson
// serialises EnumMap keys as the enum names and OffsetDateTime/LocalDate as ISO
// strings. Shooting percentages are percent points (47.3, not 0.473). Every
// number except Fantasy.fpPerGame (rounded to 2 dp) is a raw double: format it
// where it is shown.

export type PlayerStatsReason = 'NOT_CONFIGURED' | 'NOT_BASKETBALL' | 'NO_GAMES' | 'NO_PLAYER_GAMES'
export type PlayerWindowKind = 'SEASON' | 'LAST_10' | 'LAST_5'
/** Why a Rate has no value; exactly one of `value` / `reason` is non-null. */
export type RateReason = 'NO_ATTEMPTS' | 'NO_MINUTES' | 'NO_TEAM_ROW'
export type Rate = { value: number | null; reason: RateReason | null }
export type PlayerShooting = { fgPct: Rate; tpPct: Rate; ftPct: Rate }
/**
 * Pooled advanced rates over the window, all in percent points (61.6; ftr and tpar
 * too: FTA/FGA x 100). `tovPct` is the one where lower is better. Reasons: shot-based
 * rates NO_ATTEMPTS; team-relative ones NO_TEAM_ROW / NO_MINUTES / NO_ATTEMPTS.
 */
export type PlayerAdvanced = {
  ts: Rate
  efg: Rate
  ftr: Rate
  tpar: Rate
  usg: Rate
  minutesShare: Rate
  astPct: Rate
  orbPct: Rate
  drbPct: Rate
  trbPct: Rate
  stlPct: Rate
  blkPct: Rate
  tovPct: Rate
}
export type PlayerAdvancedKey = keyof PlayerAdvanced
export type PlayerCounting = {
  pts: number
  reb: number
  oreb: number
  dreb: number
  ast: number
  stl: number
  blk: number
  tov: number
  pf: number
  fgm: number
  fga: number
  tpm: number
  tpa: number
  ftm: number
  fta: number
}
export type PlayerWindow = {
  games: number
  firstGameDate: string | null
  lastGameDate: string | null
  minutes: number
  minutesPerGame: number
  /** Null when the player has no games in the window. */
  perGame: PlayerCounting | null
  totals: PlayerCounting
  /** Null when he has no minutes. */
  per36: PlayerCounting | null
  shooting: PlayerShooting
  gameScorePerGame: number | null
  plusMinusPerGame: number | null
  smallSample: boolean
  advanced: PlayerAdvanced
}
export type PlayerRanksReason = 'NOT_QUALIFIED' | 'NOT_QUALIFIED_STALE'
export type PlayerRanks = {
  leagueRank: number | null
  positionRank: number | null
  pointsRank: number | null
  rankMove: number | null
  groupSize: number | null
  positionGroupSize: number | null
  position: string | null
  reason: PlayerRanksReason | null
}
export type PlayerBreakdownRow = {
  /** The league's scoring key (pts, reb, to, dd, bonus_pt_40p ...). */
  key: string
  /** Negative for a category that costs points (turnovers). */
  points: number
  /** Null when the season total is not positive. */
  share: number | null
}
export type PlayerFantasy = {
  /** Null per window when he has no games in it. */
  fpPerGame: Partial<Record<PlayerWindowKind, number | null>>
  ranks: PlayerRanks
  breakdown: PlayerBreakdownRow[]
  seasonTotal: number
}
export type PlayerGameLogRow = {
  gameId: string
  date: string
  week: number
  /** The team he played for that night; null if unknown. */
  team: string | null
  opponent: string
  isHome: boolean | null
  minutes: number
  line: PlayerCounting
  plusMinus: number
  gameScore: number
  fantasyPoints: number
}
export type PctGroup = 'NBA_POSITION' | 'LEAGUE_ROSTERED'
/** NO_ATTEMPTS / NO_MINUTES / NO_TEAM_ROW appear when his own rate has no value. */
export type PctReason =
  | 'NOT_QUALIFIED'
  | 'NOT_QUALIFIED_STALE'
  | 'GROUP_TOO_SMALL'
  | 'OWNERSHIP_UNAVAILABLE'
  | RateReason
/**
 * A percentile (0..100) of one advanced rate against one group; exactly one of
 * `value` / `reason` is non-null. `n` is the group's size excluding the player.
 * For `tovPct` a lower rate gives a higher percentile.
 */
export type Pct = { value: number | null; group: PctGroup; n: number; reason: PctReason | null }
/** Window, then advanced key, then [NBA_POSITION, LEAGUE_ROSTERED] in that order. */
export type PlayerPercentiles = Partial<Record<PlayerWindowKind, Partial<Record<PlayerAdvancedKey, Pct[]>>>>
export type PlayerSeasonOption = { season: number; sleeperLeagueId: string; hasGames: boolean }
export type OwnershipState = 'ROSTERED' | 'FREE_AGENT' | 'NOT_DRAFTED' | 'UNAVAILABLE'
export type OwnershipAsOf =
  | { kind: 'CURRENT'; fetchedAt: string; week: null }
  | { kind: 'WEEK'; fetchedAt: null; week: number }
export type PlayerOwnership = {
  state: OwnershipState
  /** ROSTERED only. */
  rosterId: number | null
  ownerName: string | null
  avatarId: string | null
  isMe: boolean
  /** Null for NOT_DRAFTED and some UNAVAILABLE. */
  asOf: OwnershipAsOf | null
}
export type PlayerStatsPlayer = {
  sleeperPlayerId: string
  /** Null when `known` is false: stored games but no player row. */
  name: string | null
  positions: string[]
  team: string | null
  known: boolean
}
export type PlayerStatsPage = {
  sport: Sport
  /** The season whose numbers are shown (can differ from the one asked for). */
  season: number
  /** Set (to the league's own season) only when `season` is a fallback. */
  requestedSeason: number | null
  available: boolean
  reason: PlayerStatsReason | null
  dataAsOf: string | null
  seasons: PlayerSeasonOption[]
  /** Present only when requestedSeason is: who owns him now, labelled apart from `ownership`. */
  currentOwnership: PlayerOwnership | null
  player: PlayerStatsPlayer
  teamsThisSeason: string[]
  teamGamesMissed: number
  ownership: PlayerOwnership | null
  windows: Partial<Record<PlayerWindowKind, PlayerWindow>>
  fantasy: PlayerFantasy | null
  /** Empty when `available` is false. */
  percentiles: PlayerPercentiles
  gameLog: PlayerGameLogRow[]
  /** The ranking rule the server applied; null when `available` is false. */
  qualification: PlayerQualificationRule | null
  /**
   * specs/042: the header's status and next game. Computed from the league in the URL and the player's
   * CURRENT team, not from `season`/`requestedSeason`. Null when `available` is false, when there is no
   * player row, or when the URL's league is complete.
   */
  status: PlayerStatus | null
  nextGame: NextGame | null
  /** Null exactly when `nextGame` is set (and on a page with no header). */
  nextGameReason: NextGameReason | null
  /** Up to 7 of the team's next counted games, earliest first; empty when `nextGame` is null. */
  upcoming: NextGame[]
  /** When the stored schedule was fetched (a game played earlier today can still read pre_game until the next refresh); null = no schedule. */
  scheduleAsOf: string | null
  /**
   * specs/049: games played and left in the current scoring week, for the URL league (never the fallback season,
   * so on opening night `played` is 0). The week is lock-ins' (`LockInService.liveWeek`): the first counted game on
   * or after today, else the league's `leg`. Null when the URL league is complete, he has no team, there is
   * neither a schedule nor a `leg`, or the sport isn't basketball. `played` lags the box-score ingest and
   * `remaining` lags the schedule refresh, so a game that finished tonight can count as remaining; the page shows
   * `scheduleAsOf` beside it. Optional: absent from a backend deployed before this field; read as "unknown".
   */
  thisWeek?: ThisWeek | null
  /**
   * specs/049: the server's own qualification verdict per window, so the comparison holds no copy of 10 or 5.
   * Empty when `available` is false. Optional for the same deploy-skew reason: absent means unknown, and the
   * comparison then withholds every last-N mark.
   */
  windowQualification?: Partial<Record<PlayerWindowKind, WindowQualification>>
}
export type ThisWeek = {
  week: number
  played: number
  remaining: number
  /** False when no schedule is stored for the season: `remaining` is then 0 because nothing is known (review S3). */
  scheduleStored: boolean
}
export type WindowQualification = {
  qualified: boolean
  /** Null exactly when `qualified`. */
  reason: PlayerRanksReason | null
  /** N for a last-N window; null for SEASON. */
  lastN: number | null
  /**
   * The recency rule failed, whatever else did (review B2): `reason` names only the first failure, so a window
   * under the minutes floor that is also stale reads NOT_QUALIFIED. Optional: absent from a backend deployed
   * before it; the client then falls back to `reason === 'NOT_QUALIFIED_STALE'`.
   */
  stale?: boolean
}
export type NextGameReason = 'NO_TEAM' | 'NO_GAMES_LEFT' | 'NO_SCHEDULE'
export type PlayerStatus = {
  /** Sleeper's raw injury_status (Out, IR, Questionable, DTD, GTD, ...). */
  injuryStatus: string | null
  /** Sleeper's player.status; NBA suspension is 'SUS' here with a null injuryStatus. */
  status: string | null
  /** The server's one "will not play" rule (Out/IR/Sus injury tag, or suspended); the client never restates it. */
  out: boolean
  /** When the player rows were last refreshed; null = unknown (never read as fresh). */
  asOf: string | null
}
export type NextGame = {
  gameId: string
  /** ISO date, no time of day: the stored schedule has none. */
  date: string
  opponent: string | null
  isHome: boolean | null
  week: number
}
export type PlayerQualificationRule = {
  minGamesShare: number
  /** ceil(minGamesShare x maxTeamGames). */
  minGames: number
  /** The most games any team has played in the stored data. */
  maxTeamGames: number
  minMinutesPerGame: number
  recencyDays: number
}
export const getPlayerStats = (leagueId: string, playerId: string) =>
  apiFetch(`/api/leagues/${leagueId}/players/${encodeURIComponent(playerId)}`).then(json<PlayerStatsPage>)

// --- specs/042 US3: the lineup check (contracts/lineup-check.md) ---
// Mirrors engine/LineupCheck's records field for field. `player` is the player page's PlayerStatsPlayer
// (PlayerStatsService.PlayerRef). Facts only: nothing here says who should start (SC-006).
export type LineupCheckUnavailableReason = 'NOT_MEMBER' | 'NOT_IN_SEASON' | 'ROSTERS_FAILED'
export type LineupFlagReason = 'EMPTY_SLOT' | 'OUT' | 'LISTED' | 'NO_GAME_IN_WEEK' | 'UNKNOWN_PLAYER'
/** Why the game check did not run: no stored schedule, Sleeper has not said the week, or the schedule lacks that week. */
export type LineupGameCheckReason = 'NO_SCHEDULE' | 'WEEK_UNKNOWN' | 'WEEK_NOT_IN_SCHEDULE'
/** How `options` are sorted: season fp/g high to low, by name, or not at all (the slot name has no eligibility rule). */
export type LineupOptionsOrder = 'FP_PER_GAME' | 'NAME' | 'SLOT_UNSUPPORTED'
export type BenchOption = {
  player: PlayerStatsPlayer
  /** Counted games still to play this week; null when there is no game check. A fact, never a sort key. */
  gamesLeft: number | null
  fpPerGame: number | null
  /** The season `fpPerGame` is from (it falls back to an earlier season early in a year); null with no average. */
  fpSeason: number | null
  /** Games behind `fpPerGame`; 0 with no average. */
  fpGames: number
  /** Sleeper's raw tag for a LISTED bench player (DTD, GTD, Questionable, ...); null when untagged. An OUT player is never an option. */
  injuryStatus: string | null
}
export type LineupFlag = {
  slot: string
  /** Null for an empty slot. */
  player: PlayerStatsPlayer | null
  reason: LineupFlagReason
  /** Sleeper's raw injury_status. */
  injuryStatus: string | null
  /** Sleeper's player.status as stored; NBA suspension is 'SUS' here with a null injuryStatus. */
  playerStatus: string | null
  options: BenchOption[]
  optionsOrder: LineupOptionsOrder
}
export type LineupCheck = {
  available: boolean
  reason: LineupCheckUnavailableReason | null
  week: number | null
  /** When player statuses were last refreshed; null = unknown (never read as fresh). */
  statusAsOf: string | null
  /** When the stored schedule was fetched; null = no schedule stored. */
  scheduleAsOf: string | null
  /** False when NO_GAME_IN_WEEK could not be evaluated; `gameCheckReason` says why. */
  gameCheck: boolean
  /** Null exactly when `gameCheck` is true (and on an unavailable check). */
  gameCheckReason: LineupGameCheckReason | null
  /** Starters with a reason, in starter order; empty means every starter is active. */
  flags: LineupFlag[]
}
export const getLineupCheck = (leagueId: string) =>
  apiFetch(`/api/leagues/${leagueId}/lineup-check`).then(json<LineupCheck>)

// --- specs/022-player-stat-analysis: the stats leaderboard (contracts/api.md C2) ---
// Mirrors PlayerStatsService.StatLeaderboard / LeaderboardRow, ReplacementLevel.Replacement and
// DraftAndAdpJoin's records field for field. `window` is required by the route (a missing or unknown
// value is a 400). A row's `stats`, `fpPerGame` and ranks are the player page's for the same window.

export type DraftStateKind = 'COMPLETE' | 'NOT_HAPPENED' | 'NONE'
/**
 * `draftId` is the Sleeper draft id; null when the state is NONE. `draftSeason` is the season of the league the
 * draft columns and ADP were read from: the REQUESTED season even when the stats fell back to an earlier one
 * (amended 2026-10-08), so it can differ from the board's `season`.
 */
export type DraftState = { state: DraftStateKind; draftId: string | null; draftSeason: number }
export type AdpReason = 'NO_ADP_STORED' | 'NO_DRAFT_DATE'
/**
 * Blend ADP provenance. `source` is always "blend" (a blend of Sleeper search rank and observed mock drafts,
 * never the raw search rank). Exactly one of `capturedOn` (a date, YYYY-MM-DD) and `reason` is non-null.
 */
export type AdpState = { source: string; capturedOn: string | null; reason: AdpReason | null }
/**
 * What Draft Grades said about this draft, so a null `draftValue` is never ambiguous. `reason` is one of
 * NOT_CONFIGURED, DRAFT_NOT_COMPLETE, NO_SCORED_WEEKS or NO_DRAFT (the league has no draft row).
 */
export type DraftGradesState = {
  available: boolean
  reason: string | null
  gradesEarly: boolean
  weeksCounted: number
}
/** Per NBA position (PG, SG, SF, PF, C); a null level means no eligible player is left unplaced. */
export type Replacement = {
  byPosition: Record<string, number | null>
  /** "GREEDY_SLOT_FILL". */
  rule: string
  teams: number
  /** The starting slots in fill order (BN, IR, TAXI removed; singles, then G/F, then UTIL). */
  slots: string[]
}
/** `pickNo` and `round` are null for a pick from an auction draft (spec 046): nomination order is not a slot. */
export type LeaderboardDraftPick = { pickNo: number | null; round: number | null; managerName: string | null }
export type LeaderboardRow = {
  sleeperPlayerId: string
  /** Null when there are games but no player row. */
  name: string | null
  positions: string[]
  team: string | null
  ownership: PlayerOwnership
  /** Present only when the board's `requestedSeason` is set (the requested season's current owner). */
  currentOwnership: PlayerOwnership | null
  qualified: boolean
  /** NOT_QUALIFIED or NOT_QUALIFIED_STALE when `qualified` is false, else null. */
  reason: PlayerRanksReason | null
  stats: PlayerWindow
  fpPerGame: number | null
  /** Ranks, and the two replacement fields, are null unless `qualified`. */
  leagueRank: number | null
  positionRank: number | null
  pointsRank: number | null
  rankMove: number | null
  valueOverReplacement: number | null
  vorPosition: string | null
  /** Null for a player with no pick, and unless `draft.state` is COMPLETE. */
  draft: LeaderboardDraftPick | null
  /** Draft Grades' valueOverSlot for that pick, or null (see `draftGrades`). */
  draftValue: number | null
  /** The blend ADP at the draft's scheduled date, or null. */
  adp: number | null
}
export type StatLeaderboard = {
  sport: Sport
  season: number
  requestedSeason: number | null
  /**
   * The season whose league scoring scored every fantasy figure (spec 023). Optional
   * because the frontend can deploy ahead of the backend; undefined = unknown.
   */
  scoringSeason?: number | null
  /**
   * Null when there was no fallback; otherwise whether the requested season's league
   * scoring is identical to scoringSeason's. Optional for the same deploy-order reason;
   * undefined = unknown.
   */
  scoringMatchesRequested?: boolean | null
  available: boolean
  reason: PlayerStatsReason | null
  dataAsOf: string | null
  seasons: PlayerSeasonOption[]
  window: PlayerWindowKind
  /** The rule behind `qualified`; null when `available` is false. */
  qualification: PlayerQualificationRule | null
  /** The point in time every row's ownership is read at; null when unknown. */
  ownershipAsOf: OwnershipAsOf | null
  draft: DraftState | null
  adp: AdpState | null
  draftGrades: DraftGradesState | null
  replacement: Replacement | null
  /** Every player with a game in the window, qualified or not; empty when `available` is false. */
  rows: LeaderboardRow[]
}
export const getStatLeaderboard = (leagueId: string, window: PlayerWindowKind) =>
  apiFetch(`/api/leagues/${leagueId}/stats?window=${encodeURIComponent(window)}`).then(json<StatLeaderboard>)

export type MatchupSide = {
  rosterId: number
  teamName: string | null
  username: string | null
  avatarId: string | null
}
export type NextMatchup = {
  sport: Sport
  season: number
  week: number | null
  available: boolean
  reason: string | null
  me: MatchupSide | null
  opponent: MatchupSide | null
}
export const getNextMatchup = (id: string) =>
  apiFetch(`/api/leagues/${id}/next-matchup`).then(json<NextMatchup>)

// Mirrors SeasonStartService's records (spec 030, contracts/wire-final.md section 3), field for field.
export type SeasonState = 'PRE_DRAFT' | 'DRAFTED_UNSCORED' | 'IN_SEASON' | 'COMPLETE'

export type IdleStarter = { sleeperPlayerId: string; name: string; team: string | null }
export type StartersWithoutGame = {
  week: number
  /**
   * The caller's projected starters with no game that week; [] when they all play. Null when the caller
   * has no roster or no projected starters (amended after code review): say nothing in that case.
   */
  mine: IdleStarter[] | null
  /** rosterId (as a JSON key) to how many of its projected starters have no game. */
  countByRoster: Record<string, number>
}
export type FirstWeek = {
  week: number | null
  /** "YYYY-MM-DD" or null. Format by splitting the string; new Date(str) shifts a day in US time zones. */
  startDate: string | null
  /** Null for football, when the schedule for that week is not loaded, or when strength is unavailable. */
  startersWithoutGame: StartersWithoutGame | null
}

export type SeasonLeader = {
  rosterId: number
  teamName: string | null
  username: string | null
  avatarId: string | null
  total: number
}
export type SeasonFavorite = {
  leaders: SeasonLeader[]
  tie: boolean
  leaderTotal: number
  /** Null (with marginPoints) when every roster is a leader. */
  nextTotal: number | null
  /** Always pts/week, 1 decimal, even where the totals are rest-of-season. */
  marginPoints: number | null
  /** Also null when the next roster's total is zero or less (an infinite gap). */
  marginPct: number | null
  /** draftsim.preseason.favorite-min-gap-pct, hand-set: gaps under it are called a tie. */
  minGapPct: number
}
export type SeasonStrength = {
  available: boolean
  reason: string | null
  reasonCode: ProjectionReasonCode | null
  unit: ProjectionUnit
  /** The first three rosters; their starters, bench and byWeek are []. */
  top: AnalysisRosterProjection[]
  /** The caller's row when it is not in `top`. */
  me: AnalysisRosterProjection | null
  teams: number
  favorite: SeasonFavorite | null
  provenance: ProjectionProvenance | null
  unprojectedCategories: string[]
  basisNote: 'ONE_AVERAGE_GAME_PER_STARTER' | null
  staleAfterDays: number
  /** Every roster's display name (team name, else username, else "Roster N"); [] when unavailable. */
  teamLabels: AnalysisTeamLabel[]
  /** spec 036: the SAME object as `AnalysisProjections.accuracy`, copied server-side and never recomputed. */
  accuracy: AccuracySummary | null
}

export type TeamGradeLite = {
  manager: string | null
  avatarId: string | null
  grade: string | null
  rank: number | null
}
export type DraftGradeSummary = {
  best: TeamGradeLite
  worst: TeamGradeLite
  gradesEarly: boolean
  earlyThresholdWeeks: number
}
export type SeasonDraft = {
  sleeperDraftId: string | null
  /** Non-null only IN_SEASON, and only when the grades are available. */
  grades: DraftGradeSummary | null
}

export type SeasonStart = {
  sport: Sport
  season: number
  state: SeasonState
  /** Non-null only in DRAFTED_UNSCORED. */
  firstWeek: FirstWeek | null
  /** Non-null only in DRAFTED_UNSCORED. */
  strength: SeasonStrength | null
  draft: SeasonDraft
}
export const getSeasonStart = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/season-start`).then(json<SeasonStart>)

// --- spec 035: ESPN league setup. Mirrors EspnSetupController / EspnLeagueIngestService records. ---

/** Mirrors EspnSetupController.AddRequest. `season` is the APP season (not ESPN's seasonId). */
export type EspnAddRequest = {
  link: string | null
  leagueId: string | null
  sport: Sport | null
  season: number | null
  /** Cookies for a private league. Sent once, stored encrypted server-side, never returned. */
  credential: { espnS2: string; swid: string } | null
  /** The team the user says is theirs; null means "show me the teams, write nothing". */
  claimRosterId: number | null
}

/** Mirrors EspnLeagueIngestService.SeasonRow. */
export type EspnSeasonRow = { season: number; leagueKey: string; status: string }

/** Mirrors EspnLeagueIngestService.MissingSeason. */
export type EspnMissingSeason = { season: number; reason: string }

/** Mirrors EspnLeagueIngestService.TeamChoice. managerName can be null. */
export type EspnTeamChoice = {
  rosterId: number
  name: string
  managerName: string | null
  claimedByYou: boolean
  claimedByOther: boolean
}

/** Mirrors EspnPlayerResolver.Counts. */
export type EspnPlayerCounts = { matched: number; unmatched: number; ambiguous: number; espnOnly: number }

/** Mirrors PlatformPlayerLinkRepository.UnmatchedPlayer: a player the matcher refused, in ESPN's own words. */
export type UnmatchedPlayer = { name: string; position: string | null; team: string | null; outcome: string }

/** Mirrors EspnLeagueIngestService.AddResult. `credentialStored` is the only credential field ever returned. */
export type EspnAddResult = {
  leagueKey: string
  platform: string
  sport: Sport
  name: string
  seasons: EspnSeasonRow[]
  missingSeasons: EspnMissingSeason[]
  teams: EspnTeamChoice[]
  players: EspnPlayerCounts
  unavailable: Record<string, string>
  credentialStored: boolean
  /** false when no claim was sent: the team list came back and nothing was written. */
  written: boolean
  /** The refused players named (FR-007), capped at 200. */
  unmatched: UnmatchedPlayer[]
}

/** An ESPN setup refusal: the contract's `error` code and its fixed human text. */
export class EspnSetupError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, status: number, message: string) {
    super(message)
    this.name = 'EspnSetupError'
    this.code = code
    this.status = status
  }
}

async function espnJson<T>(res: Response): Promise<T> {
  if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T
  let code = `HTTP_${res.status}`
  let message = `HTTP ${res.status}`
  try {
    const body = (await res.json()) as { error?: string; message?: string }
    if (body.error) code = body.error
    if (body.message) message = body.message
  } catch {
    /* a non-JSON failure keeps the HTTP fallback above */
  }
  throw new EspnSetupError(code, res.status, message)
}

const jsonBody = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const addEspnLeague = (req: EspnAddRequest) =>
  apiFetch('/api/setup/espn/league', jsonBody(req)).then(espnJson<EspnAddResult>)

export const claimEspnTeam = (leagueKey: string, rosterId: number) =>
  apiFetch(`/api/setup/espn/league/${encodeURIComponent(leagueKey)}/claim`, jsonBody({ rosterId })).then(
    espnJson<{ leagueKey: string; rosterId: number; managerId: number }>,
  )

export const putEspnCredential = (leagueKey: string, espnS2: string, swid: string) =>
  apiFetch(`/api/setup/espn/league/${encodeURIComponent(leagueKey)}/credential`, {
    ...jsonBody({ espnS2, swid }),
    method: 'PUT',
  }).then(espnJson<void>)

export const deleteEspnCredential = (leagueKey: string) =>
  apiFetch(`/api/setup/espn/league/${encodeURIComponent(leagueKey)}/credential`, { method: 'DELETE' }).then(
    espnJson<void>,
  )

// --- spec 035 T040: which pages a league can honestly show. Mirrors engine/LeagueAvailability.View. ---

/** Mirrors LeagueAvailability.Reason. `code` is for logic, `message` is the server's own fixed sentence. */
export type LeagueUnavailable = { code: string; message: string }

/**
 * Mirrors LeagueAvailability.LastRefresh. `failure` is a credential-free CODE
 * (ESPN_ACCESS_DENIED, ESPN_SHAPE_CHANGED, ...), never message text.
 */
export type LeagueLastRefresh = { succeededAt: string | null; failedAt: string | null; failure: string | null }

/**
 * Mirrors LeagueAvailability.View. The ONE answer to "can this league show page X": the server's 422s
 * and this client's gate both read it, so there is no second list here. Page keys: draftRoom,
 * draftGrades, stats, schedule, superlatives, weeklyReport, expectedWins, forecast, recap, analysis,
 * powerBaseline, lineups, playoffOdds. A Sleeper league has `unavailable: {}`.
 */
export type LeagueAvailability = {
  leagueKey: string
  platform: Platform
  unavailable: Record<string, LeagueUnavailable>
  unmatchedPlayers: number
  lastRefresh: LeagueLastRefresh | null
  /** True only for the person who stored this league's cookies (who may replace them). */
  canReplaceCookies: boolean
  /** The refused players named (FR-007); empty for Sleeper. */
  unmatched: UnmatchedPlayer[]
}

export const getLeagueAvailability = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${encodeURIComponent(sleeperLeagueId)}/availability`).then(json<LeagueAvailability>)
/*
 * specs/034-rivalry-schedule-grid. Mirrors the nested records of RivalryService (contracts/api.md C1)
 * field for field. Every nullable Java reference below is `| null`; the enum-like strings are Java Strings.
 */
export type RivalryTally = { wins: number; losses: number; ties: number; meetings: number }
export type RivalryRow = {
  managerId: number
  managerName: string
  teamName: string
  avatarId: string | null
  isMe: boolean
  allOpponents: RivalryTally
  formerOpponentMeetings: number
}
export type RivalryKindTally = { aWins: number; bWins: number; ties: number }
export type RivalryKind = 'REGULAR' | 'PLAYOFF' | 'PLACEMENT' | 'CONSOLATION' | 'POSTSEASON_UNSPLIT'
/** `winner`: A | B, or null while the bracket match is undecided. */
export type RivalryFinal = {
  season: number
  aPoints: number
  bPoints: number
  winner: 'A' | 'B' | null
  twoWeek: boolean
  /** Null while the winner is undecided; false when Sleeper's bracket winner has fewer stored points (code-review B2). */
  scoresAgreeWithWinner: boolean | null
}
export type RivalryGameLine = {
  season: number
  week: number
  aPoints: number
  bPoints: number
  winner: 'A' | 'B' | 'TIE'
  kind: RivalryKind
}
export type RivalryPairStatus = 'MET' | 'NEVER_MET' | 'NOT_YET_MET' | 'NO_SHARED_HISTORY'
/** `aManagerId` < `bManagerId`. Wins/losses are A's and B's; the pair is unordered on the wire. */
export type RivalryPair = {
  aManagerId: number
  bManagerId: number
  meetings: number
  aWins: number
  bWins: number
  ties: number
  byKind: Record<string, RivalryKindTally>
  status: RivalryPairStatus
  finals: RivalryFinal[]
  games: RivalryGameLine[]
}
export type RivalrySplitNote = { season: number; reason: string; text: string }
export type RivalryMatrix = { rows: RivalryRow[]; pairs: RivalryPair[]; splitNotes: RivalrySplitNote[] }
export type RivalryWeekColumn = { week: number; isPlayoffWeek: boolean }
export type RivalryCellResult = {
  points: number
  opponentPoints: number
  outcome: 'W' | 'L' | 'T'
  kind: RivalryKind
  /** A final whose stored scores contradict Sleeper's bracket winner (code-review B2). */
  bracketDisagrees: boolean
}
export type RivalryCellState = 'OPPONENT' | 'BYE' | 'NO_GAME' | 'TBD'
/** `source`, `priorRecord` only for OPPONENT; `opponentManagerId` null for an opponent roster with no manager. */
export type RivalryCell = {
  managerId: number
  week: number
  state: RivalryCellState
  source: 'SCHEDULE' | 'BRACKET' | null
  opponentManagerId: number | null
  priorRecord: RivalryTally | null
  result: RivalryCellResult | null
}
export type RivalrySeasonGrid = {
  scheduleStatus: 'OK' | 'NOT_PUBLISHED'
  currentWeek: number | null
  weeks: RivalryWeekColumn[]
  playoffWindowNote: string | null
  tbdNote: string | null
  medianNote: string | null
  rosterNote: string | null
  cells: RivalryCell[]
}
export type RivalryReason = { code: string; text: string; numbers: Record<string, unknown> }
export type RivalryPairing = {
  aManagerId: number
  bManagerId: number
  meetings: number
  score: number
  reason: RivalryReason
  thin: boolean
}
export type RivalryUnpaired = { managerId: number; why: string }
export type RivalryRecommendationStatus =
  | 'OK' | 'CONFIG_MISSING' | 'TOO_FEW_MANAGERS' | 'TOO_MANY_MANAGERS' | 'NO_HISTORY'
/**
 * specs/037-rivalry-week-pick: the recommended week under the league's meeting cap. Mirrors the records in
 * RivalryService field for field. There is deliberately no `note` here: `RivalryRecommendation.note` is
 * rendered once.
 */
export type RivalryWeekStatus =
  | 'OK' | 'CONFIG_MISSING' | 'NOT_PUBLISHED' | 'UNSUPPORTED_ROSTERS' | 'NO_SEASON_FORMAT'
  | 'NO_ELIGIBLE_WEEK' | 'NO_WEEK_FITS'
export type RivalryWeekPairing = { pairing: RivalryPairing; alreadyScheduled: boolean }
/**
 * A history-best pair the cap kept out of this week. `meetsInWeeks`: every regular-season week they meet, played
 * or still scheduled, this week excluded. `wouldMeet`: their regular-season meeting count if paired in this week.
 */
export type RivalryHeldBack = { aManagerId: number; bManagerId: number; meetsInWeeks: number[]; wouldMeet: number }
/** A scheduled matchup this week's rivalry set replaces. Both lists empty: they would not meet otherwise. */
export type RivalryDisplaced = {
  aManagerId: number
  bManagerId: number
  metInWeeks: number[]
  stillMeetsInWeeks: number[]
}
export type RivalryWeekOption = {
  week: number
  total: number
  bestTotal: number
  reason: RivalryReason
  pairings: RivalryWeekPairing[]
  unpaired: RivalryUnpaired | null
  heldBack: RivalryHeldBack[]
  displaced: RivalryDisplaced[]
}
export type RivalryWeekRecommendation = {
  status: RivalryWeekStatus
  /** Null only for CONFIG_MISSING. */
  cap: number | null
  capLabel: string | null
  /** The latest week counted as played or under way, max(leg, last scored week); null when neither exists. */
  asOfWeek: number | null
  recommended: RivalryWeekOption | null
  others: RivalryWeekOption[]
  unfitWeeks: number[]
  overCapNote: string | null
}
export type RivalryRecommendation = {
  status: RivalryRecommendationStatus
  minMeetings: number | null
  minMeetingsLabel: string | null
  pairings: RivalryPairing[]
  unpaired: RivalryUnpaired | null
  thinCount: number
  note: string
  /** Null whenever `status` is not OK. An older backend omits it (undefined); the page treats both alike. */
  week?: RivalryWeekRecommendation | null
}
/**
 * Spec 047 US2: one notable pair. Every field up to `games` is the pair's own matrix cell (RivalryPair), copied by the
 * server, so an entry equals its cell. `playoffMatches` counts playoff MATCHES (a two-week final is one), not weeks.
 */
export type DiscoveredPair = RivalryPair & { playoffMatches: number }
/**
 * Spec 047 US2: notable rivalries, from the matrix's own pairs (current managers). `minMeetings` is N and
 * `minMeetingsLabel` says it is hand-set; both are null only when the rivalry settings didn't load, and then every
 * list is empty. Each list holds EVERY tied entry. `mostPlayed`, `closest` and `lopsided` only consider pairs with
 * at least N meetings; `playoff` has no floor. `playoffUnsplitSeasons`: seasons whose playoff weeks couldn't be
 * split, so an empty or partial `playoff` list can say what it can't tell.
 */
export type RivalryDiscovery = {
  minMeetings: number | null
  minMeetingsLabel: string | null
  mostPlayed: DiscoveredPair[]
  closest: DiscoveredPair[]
  lopsided: DiscoveredPair[]
  playoff: DiscoveredPair[]
  playoffUnsplitSeasons: number[]
}
export type Rivalries = {
  sport: Sport
  season: number
  seasonsCovered: number[]
  matrix: RivalryMatrix
  seasonGrid: RivalrySeasonGrid
  recommendation: RivalryRecommendation
  /** Spec 047. Optional on purpose: an older backend omits it (deploy skew, plan A11), and nothing renders then. */
  discovery?: RivalryDiscovery
}
export const getRivalries = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/rivalries`).then(json<Rivalries>)

// ---- Hall of fame (spec 047). Mirrors HallOfFameService's records field for field. ----

/**
 * Who a cell names. `managerId` is null for a roster with no manager (an orphan roster, plan A14); such a name has
 * no link. `name` is the manager's display name, `teamName` that season's Sleeper team name (null when none).
 */
export type HofManagerRef = {
  managerId: number | null
  name: string
  teamName: string | null
  avatarId: string | null
  rosterId: number
}
/** A HofManagerRef's fields (flattened, as Jackson sends the record) plus the points_for that made them the leader. */
export type HofPointsLeader = HofManagerRef & { pointsFor: number }
export type TrophyRunnerUpReason = 'NO_BRACKET' | 'NO_LOSER' | 'SOURCES_DISAGREE'
export type TrophyLastPlaceReason =
  | 'NO_LOSERS_BRACKET'
  | 'NO_WINNERS_BRACKET'
  | 'INCOMPLETE'
  | 'UNCOVERED_ROSTERS'
  | 'MIXED_DIRECTION'
  | 'NO_SCORES'
  | 'UNSUPPORTED_SHAPE'
/**
 * One completed season. `runnerUpReason` is non-null exactly when `runnerUp` is null and a champion exists;
 * `lastPlaceReason` exactly when `lastPlace` is null. `lastPlaceBracket` says how last place was read.
 */
export type TrophySeason = {
  season: number
  /** That season's own Sleeper league id: the Awards fetch and the links use it. */
  sleeperLeagueId: string
  champion: HofManagerRef | null
  runnerUp: HofManagerRef | null
  runnerUpReason: TrophyRunnerUpReason | null
  /** The stored game scores contradict Sleeper's bracket result for the final (the Rivalries page's "final disputed"). */
  finalDisputed: boolean
  pointsLeaders: HofPointsLeader[]
  lastPlace: HofManagerRef | null
  lastPlaceReason: TrophyLastPlaceReason | null
  lastPlaceBracket: 'TOILET_BOWL' | 'CONSOLATION' | null
}
export type TrophyCase = {
  sport: Sport
  status: 'OK' | 'NO_COMPLETED_SEASON'
  /** Newest first. */
  seasons: TrophySeason[]
}
/**
 * One opponent, from the manager's own side: `wins`/`losses`/`ties` are the manager's. `former`: the opponent has no
 * roster in the chain's newest season the manager played.
 */
export type RivalEntry = {
  opponent: HofManagerRef
  meetings: number
  wins: number
  losses: number
  ties: number
  former: boolean
}
/**
 * One league chain (never merged across chains or sports). `status` is NONE_QUALIFY when no opponent has met the
 * manager `minMeetings` times; under OK, `nemesis` / `victim` can each still be empty (no losing / winning
 * record). `minMeetings` is null only when the rivalry settings didn't load. `headSleeperLeagueId` is the chain's
 * newest season the manager played in and the caller may see.
 */
export type ChainRivals = {
  sport: Sport
  leagueName: string
  headSleeperLeagueId: string
  status: 'OK' | 'NONE_QUALIFY'
  minMeetings: number | null
  nemesis: RivalEntry[]
  victim: RivalEntry[]
}
export type ManagerRivals = { managerId: number; chains: ChainRivals[] }
/** Null on a 404 (unknown manager, not one the caller shares a league with, or an older backend): the block is hidden. */
export const getManagerRivals = (managerId: number) =>
  apiFetch(`/api/managers/${managerId}/rivals`)
    .then(json<ManagerRivals>)
    .catch((e: unknown): ManagerRivals | null => {
      if (isNotFound(e)) return null
      throw e
    })
/** Null on a 404 (league unknown, out of scope, or an older backend without the route): the section is hidden, not an error. */
export const getTrophyCase = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/trophy-case`)
    .then(json<TrophyCase>)
    .catch((e: unknown): TrophyCase | null => {
      if (isNotFound(e)) return null
      throw e
    })

// ---- Morning tweet digest (spec 043). Mirrors AdminDigestService's records field for field. ----

export type DigestStatus =
  | 'READY'
  | 'NO_GAMES_LAST_NIGHT'
  | 'NOT_FETCHED'
  | 'NIGHT_INCOMPLETE'
  | 'NO_GAMES_ON_DATE'
  | 'NO_SEASON'
  | 'DATE_IN_FUTURE'

/** Non-zero headline stats only (NBA: pts reb ast stl blk tpm; NFL: pass_yd ... rec_td). */
export type DigestLine = Record<string, number>

export type DigestEntry = {
  playerId: string
  name: string
  position: string
  team: string | null
  opponent: string | null
  isAway: boolean | null
  /** Null unless he played that night. */
  points: number | null
  line: DigestLine | null
}

export type DigestTrendingOutcome = 'PLAYED' | 'DID_NOT_PLAY' | 'NO_GAME' | 'NO_PERIOD'

export type DigestTrendingItem = {
  rank: number
  addCount: number
  outcome: DigestTrendingOutcome
  entry: DigestEntry
}

export type DigestTrendingCard = {
  status: 'OK' | 'NEVER_FETCHED' | 'TRENDING_NOT_HISTORICAL'
  lookbackHours: number
  fetchedAt: string | null
  stale: boolean
  omittedUnknownPlayers: number
  entries: DigestTrendingItem[]
}

export type DigestKeyEntry = {
  rank: number
  entry: DigestEntry
  played: boolean
  expectation: number | null
  expectationBasis: 'THIS_SEASON' | 'LAST_SEASON' | 'NONE'
  verdict: 'ABOVE' | 'BELOW' | 'DNP' | 'NO_BASELINE'
}

export type SportDigest = {
  sport: 'nba' | 'nfl'
  season: number | null
  pointsBasis: string
  status: DigestStatus
  statsFetchedAt: string | null
  date: string | null
  week: number | null
  gamesCount: number | null
  lastSlateDate: string | null
  inProgressDate: string | null
  nextGameDate: string | null
  trending: DigestTrendingCard | null
  topPerformers: DigestEntry[]
  keyPlayers: DigestKeyEntry[]
  /** NFL only; null for basketball. */
  positionLeaders: DigestEntry[] | null
  /** specs/044 US5: NBA lock-in leagues only; empty for football and for a night that is not READY. */
  lockInCalls: LockInCard[]
}

export type LockInCardStatus = 'OK' | 'NONE_TONIGHT' | 'NO_HISTORY' | 'ROSTERS_FAILED'

/** Mirrors AdminDigestService.LockInCard. tweet is empty unless status is OK and is at most 280 characters. */
export type LockInCard = {
  leagueName: string
  sleeperLeagueId: string
  week: number | null
  status: LockInCardStatus | string
  entries: LiveCall[]
  tweet: string
}

export type AdminDigest = {
  generatedAt: string
  yesterday: string
  sports: SportDigest[]
}

export type DigestRefreshResult = {
  sport: 'nba' | 'nfl'
  season: number | null
  weeksFetched: number
  gamesStored: number
  weeksFailed: number
  scheduleStoreFailed: boolean
  error: string | null
}

/**
 * The digest routes need `X-Admin-Token` on top of what every call already sends, so they go through
 * apiFetch like the rest (Authorization and X-Sleeper-User stay). A 403 `admin_token_required` becomes
 * an AdminTokenRequiredError the page can detect; anything else is an ordinary ApiError.
 */
async function adminJson<T>(res: Response): Promise<T> {
  if (res.status === 403) {
    const body: { code?: string } = await res.json().catch(() => ({}))
    if (body.code === 'admin_token_required') throw new AdminTokenRequiredError()
    throw new ApiError(403, 'Forbidden')
  }
  return json<T>(res)
}

export const getAdminDigest = (token: string, date?: string) =>
  apiFetch(`/api/admin/digest${date ? `?date=${encodeURIComponent(date)}` : ''}`, {
    headers: { 'X-Admin-Token': token },
  }).then(adminJson<AdminDigest>)

// ---- Usage analytics (spec 076). Mirrors the UsageReport records field for field (contracts/usage-api.md). ----

/** The three sites a count can come from (the `site` column's check constraint). */
export type UsageSite = 'timemachine' | 'leagues' | 'combined'

export type UsageViewsByDay = { day: string; site: UsageSite; views: number }
export type UsageViewsByRoute = { site: UsageSite; route: string; views: number }
/** leagueName is null when the league row has been deleted since the view. */
export type UsageLeagueViews = { leagueId: string; leagueName: string | null; sport: string; views: number }
export type UsageEvent = { site: UsageSite; name: string; props: Record<string, string>; count: number }
/** One start day and sport, read from the saved Redraft games. sport is lowercase. */
export type UsageFunnelRow = {
  day: string
  sport: 'nba' | 'nfl'
  started: number
  finished: number
  abandoned: number
  drafting: number
  guestStarted: number
  guestFinished: number
  unknownStarted: number
  dailyStarted: number
  dailyFinished: number
  /** The owner's SIGNED-IN games (started_as_guest false); all 0 when no owner is configured. A claimed guest game is not here. */
  ownerStarted: number
  ownerFinished: number
  ownerAbandoned: number
  ownerDrafting: number
  ownerDailyStarted: number
  ownerDailyFinished: number
}

/** A site's first counted day (a view, league view or event). A site with none has no entry. */
export type UsageSiteSince = { site: UsageSite; since: string }

export type UsageReport = {
  timezone: string
  from: string
  to: string
  /** Per site, the earliest day with a counted view, league view or event, all time. Empty: nothing counted yet. */
  countingSince: UsageSiteSince[]
  /** ET date of the oldest saved Redraft game. Null: no games. */
  gamesSince: string | null
  /** Whether draftsim.owner.sleeper-user-id is set on the server. */
  ownerConfigured: boolean
  viewsByDay: UsageViewsByDay[]
  viewsByRoute: UsageViewsByRoute[]
  leagueViews: UsageLeagueViews[]
  events: UsageEvent[]
  rejected: number
  funnel: UsageFunnelRow[]
}

export const getAdminUsage = (token: string, from?: string, to?: string) => {
  const q = new URLSearchParams()
  if (from) q.set('from', from)
  if (to) q.set('to', to)
  const qs = q.toString()
  return apiFetch(`/api/admin/usage${qs ? `?${qs}` : ''}`, {
    headers: { 'X-Admin-Token': token },
  }).then(adminJson<UsageReport>)
}

/** POST /api/admin/session. Mirrors LeagueSessionController.SessionIssued. */
export type LeagueSessionIssued = { token: string; expiresInSeconds: number }

/**
 * The league site's unlock (spec 073 follow-up, second pass): trades the admin token for a short-lived league
 * session. POST /api/admin/session sits behind the admin gate, so a wrong or missing token is a 403
 * `admin_token_required` ("wrong"). The right token answers 200 with the session, which is stored
 * (leaguesLock.startSession) before this returns "ok". Anything else, including a 200 whose body is not a
 * session (a proxy's page, an older backend), is "unreachable": failing to find out is not a yes. Works
 * whether or not the backend lock is enabled.
 */
export async function unlockLeagueSite(adminToken: string): Promise<'ok' | 'wrong' | 'unreachable'> {
  try {
    const sentAt = Date.now()
    const res = await apiFetch('/api/admin/session', { method: 'POST', headers: { 'X-Admin-Token': adminToken } })
    const body: unknown = await res.json().catch(() => null)
    const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
    if (res.status === 403 && obj.code === 'admin_token_required') return 'wrong'
    if (res.status === 200 && typeof obj.token === 'string' && obj.token && typeof obj.expiresInSeconds === 'number' && obj.expiresInSeconds > 0) {
      startSession(obj.token, obj.expiresInSeconds, sentAt)
      return 'ok'
    }
    return 'unreachable'
  } catch {
    return 'unreachable'
  }
}

/** POST /api/league-session/stream-ticket. Mirrors LeagueSessionController.StreamTicketIssued. */
export type StreamTicketIssued = { ticket: string; expiresInSeconds: number }

/**
 * A single-purpose, 60-second ticket for one draft's live stream. EventSource cannot send a header, so the stream
 * URL carries this ticket (`?ticket=`) instead of the session, and the session never appears in a URL. Goes
 * through apiFetch, so it carries the session header and a 401 locks the site like any other call.
 */
export const getStreamTicket = (draftId: string) =>
  apiFetch(`/api/league-session/stream-ticket?draftId=${encodeURIComponent(draftId)}`, { method: 'POST' })
    .then(json<StreamTicketIssued>)

/** GET /api/league-session (locked, 204): the idle watcher's renewal; the new token rides on the response header. */
export const renewLeagueSession = () => apiFetch('/api/league-session').then((res) => res.ok)

export const refreshDigestStats = (token: string) =>
  apiFetch('/api/admin/digest/refresh-stats', {
    method: 'POST',
    headers: { 'X-Admin-Token': token },
  }).then(adminJson<{ results: DigestRefreshResult[] }>)

// --- spec 048: weekly high-score pot ---

/** DECIDED moves money; NO_SCORES (every stored score exactly 0) does not; NOT_FINAL = stored but not final; MISSING = no rows. */
export type WeeklyPotWeekStatus = 'DECIDED' | 'NO_SCORES' | 'NOT_FINAL' | 'MISSING'

export type WeeklyPotWeek = {
  week: number
  status: WeeklyPotWeekStatus
  /** Roster ids; empty unless DECIDED. More than one = a tie for the week. */
  winners: number[]
  winningPoints: number | null
  runnerUpPoints: number | null
  payers: number
  potCents: number
  /**
   * DECIDED only, else null. OFFICIAL = difference of Sleeper's season totals between two scored legs;
   * FEED = Sleeper's public matchup score, which can differ from its official standings
   * (claude/official-week-scores.md). COMMISSIONER = typed in by the league commissioner (spec 057).
   */
  scoreSource: ScoreSource | null
}

export type WeeklyPotBalance = {
  rosterId: number
  managerId: number | null
  name: string
  avatarId: string | null
  isMe: boolean
  noManager: boolean
  weeksWon: number
  collectedCents: number
  paidCents: number
  netCents: number
}

export type WeeklyPotDebt = { fromRosterId: number; toRosterId: number; cents: number }

export type WeeklyPotLiveLeader = { week: number; rosterIds: number[]; points: number }

/** Off: the server sends only these fields (nothing to render as money). */
export type WeeklyPotOff = {
  season: number
  sport: Sport
  enabled: false
  stakeCents: number
  canEdit: boolean
  commissionerKnown: boolean
}

export type WeeklyPotOn = {
  season: number
  sport: Sport
  enabled: true
  stakeCents: number
  canEdit: boolean
  commissionerKnown: boolean
  regularSeasonKnown: boolean
  regularSeasonThroughWeek: number | null
  throughWeek: number
  /** Highest DECIDED week, 0 when none; balances include every decided week up to it. */
  latestDecidedWeek: number
  seasonFinal: boolean
  tieCentRule: string
  weeks: WeeklyPotWeek[]
  balances: WeeklyPotBalance[]
  pairwise: WeeklyPotDebt[]
  shortcut: WeeklyPotDebt[]
  liveLeader: WeeklyPotLiveLeader | null
  liveUnavailable: boolean
}

export type WeeklyPot = WeeklyPotOff | WeeklyPotOn

export const getWeeklyPot = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/weekly-pot`).then(json<WeeklyPot>)

/** Commissioner only. 200 returns the same body GET would; 400/403 throw with the server's `message`. */
export const saveWeeklyPotSettings = (
  sleeperLeagueId: string,
  body: { enabled: boolean; stakeCents: number },
) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/weekly-pot/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then(json<WeeklyPot>)

// --- spec 081: trade lab ------------------------------------------------------------------------------
// Mirrors specs/081-trade-lab/contracts/trade-lab-api.md (with its "Amended after review" section), field for
// field. Totals are `number | null`: a MISSING week has none. Nothing here is a projection.

export type TradeLabPlayer = {
  playerId: string
  name: string
  position: string | null
  team: string | null
}

export type TradeLabTeam = {
  rosterId: number
  teamName: string
  avatarId: string | null
  players: TradeLabPlayer[]
}

/** GET /api/leagues/{id}/trade-lab/rosters. `available=false` carries a `reason` and may carry no teams. */
export type TradeLabRosters = {
  available: boolean
  reason: string | null
  season: number | null
  sport: Sport | null
  myRosterId: number | null
  /** ISO timestamp: the oldest roster fetch the picker's lists rest on. */
  rostersAsOf: string | null
  teams: TradeLabTeam[]
}

export type TradeLabFlag =
  | 'BENCHED'
  | 'OTHER_TEAM'
  | 'FREE_AGENT'
  | 'ALREADY_YOURS'
  | 'ALREADY_THEIRS'
  | 'DIDNT_PLAY'
  | 'SAT_CREDITED_GAME'
  | 'BYE'

export type TradeLabCell = {
  playerId: string
  /** What counts: 0 when the flag says it does not transfer. */
  points: number
  /** The stored credit, set when `points` was zeroed (ALREADY_YOURS / ALREADY_THEIRS). */
  heldPoints: number | null
  flags: TradeLabFlag[]
  /** Set with OTHER_TEAM. */
  heldBy: { rosterId: number; teamName: string } | null
  /** Set with SAT_CREDITED_GAME. */
  gamesPlayed: number | null
  /** A provable lock in a lock-in league. */
  lock: TradeLabLock | null
  /** True when `points` and `lock` come from a lock the caller entered (my own give cells only). */
  entered: boolean
  /** The feed's credit an entered lock replaced; null when nothing was entered. */
  feedPoints: number | null
  /** My give cells in a lock-in league: his games that week from his arrival on my roster, date order. Null on the partner's cells. */
  games: TradeLabGame[] | null
}

/** One played game, scored under the league's scoring. `date` is an ISO calendar date. */
export type TradeLabGame = { date: string; points: number }

/** A provable lock on one player in one week; gameDate is null when only an earlier game is known. */
export type TradeLabLock = { gameDate: string | null; lastGamePoints: number }

/** `lock` is the same provable lock a give/get cell carries, for the pickup the trade would cost. */
export type TradeLabPickup = {
  playerId: string
  name: string
  points: number
  lock: TradeLabLock | null
  /** As on TradeLabCell: an entered lock, what the feed had, and the games to choose from. */
  entered: boolean
  feedPoints: number | null
  games: TradeLabGame[] | null
}

export type TradeLabScoreSource = 'FEED' | 'OFFICIAL' | 'COMMISSIONER'

/** One team's week score. `officialTotal` is null when the feed is the answer (`scoreSource` FEED). */
export type TradeLabScore = {
  rosterId: number
  teamName: string
  feedTotal: number
  officialTotal: number | null
  scoreSource: TradeLabScoreSource
  /** My team only: feed total with each entered lock's credit in place of the feed's. Null when nothing is entered that week. */
  correctedTotal: number | null
}

/** An entered lock of mine that is in `mine.correctedTotal` but on no row of this trade's week. */
export type TradeLabEnteredElsewhere = { playerId: string; name: string; points: number; feedPoints: number }

/** An entered lock whose game is no longer one of the player's games; Sleeper's credit is used instead. */
export type TradeLabEnteredIgnored = { playerId: string; name: string; gameDate: string }

export type TradeLabWeek = {
  week: number
  status: 'COUNTED' | 'MISSING'
  /** MISSING only: which team's breakdown is absent. */
  missingReason: string | null
  give: TradeLabCell[]
  get: TradeLabCell[]
  pickups: TradeLabPickup[]
  missingPickups: number
  pickupsMade: number
  pickupsVisible: number
  giveTotal: number | null
  getTotal: number | null
  net: number | null
  running: number | null
  lockData: 'AVAILABLE' | 'NONE'
  lockDataReason: string | null
  /** Null on a MISSING week. */
  mine: TradeLabScore | null
  partner: TradeLabScore | null
  scoreMismatch: boolean
  /** My entries the rows cannot show, and the ones that were dropped. Empty on a MISSING week. */
  enteredElsewhere: TradeLabEnteredElsewhere[]
  enteredIgnored: TradeLabEnteredIgnored[]
}

export type TradeLabDirection = 'GAINED' | 'TO_MAKE_UP' | 'EVEN'

/** GET /api/leagues/{id}/trade-lab. A 400 `{ error }` for a bad proposal surfaces as an ApiError. */
export type TradeLabResult = {
  available: true
  season: number
  sport: Sport
  lockInLeague: boolean
  /** The last COUNTED week (0 when none). */
  throughWeek: number
  weeksCounted: number
  weeksSkipped: number[]
  spotsLost: number
  give: { playerId: string; name: string }[]
  get: { playerId: string; name: string }[]
  weeks: TradeLabWeek[]
  /** Null with `direction` when no week was counted: nothing to compare, which is not an even trade. */
  total: number | null
  direction: TradeLabDirection | null
  /** The get side's credited points over the counted weeks: the total `getPointsWhileNotStarted` is part of. */
  getTotalCounted: number
  getPointsWhileNotStarted: number
  caveats: string[]
}

/** GET /trade-lab answers 200 with this when the league can't use the lab (same reasons as /rosters). */
export type TradeLabUnavailable = { available: false; reason: string }

export const getTradeLabRosters = (sleeperLeagueId: string) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/trade-lab/rosters`).then(json<TradeLabRosters>)

export const getTradeLab = (
  sleeperLeagueId: string,
  q: { partner: number; give: string[]; get: string[] },
) => {
  const p = new URLSearchParams({ partner: String(q.partner), give: q.give.join(','), get: q.get.join(',') })
  return apiFetch(`/api/leagues/${sleeperLeagueId}/trade-lab?${p.toString()}`).then(json<TradeLabResult | TradeLabUnavailable>)
}

/**
 * PUT /trade-lab/locks: saves the game the caller says they locked for one of their OWN players in one week.
 * The roster is the caller's, never sent. 204 on success; a 400 `{ error }` (not one of his games, no roster,
 * bad week) throws with the server's message.
 */
export const putTradeLabLock = (sleeperLeagueId: string, body: { week: number; playerId: string; gameDate: string }) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/trade-lab/locks`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then((res) => conductListResult<void>(res))

/** DELETE /trade-lab/locks: the feed's credit applies again. 204, also when nothing was entered. */
export const deleteTradeLabLock = (sleeperLeagueId: string, q: { week: number; playerId: string }) => {
  const p = new URLSearchParams({ week: String(q.week), playerId: q.playerId })
  return apiFetch(`/api/leagues/${sleeperLeagueId}/trade-lab/locks?${p.toString()}`, { method: 'DELETE' }).then(
    (res) => conductListResult<void>(res),
  )
}

// --- spec 057: commissioner score override ---------------------------------------------------------
// Mirrors engine/ScoreOverrideService's View, Team, Checks, Totals, Records (Java records), field for field.

export type ScoreOverrideTeam = {
  rosterId: number
  teamName: string
  /** Sleeper's public matchup score, as stored. */
  feedPoints: number
  /** The score every page is using for this team this week. */
  inUsePoints: number
  /** What the commissioner entered; null when nothing is entered for this team. */
  overridePoints: number | null
}

export type ScoreCheckStatus = 'MATCH' | 'MISMATCH' | 'UNAVAILABLE'

export type ScoreOverrideTotalsRow = {
  rosterId: number
  teamName: string
  inUseTotal: number
  sleeperTotal: number
}

export type ScoreOverrideRecordRow = {
  rosterId: number
  teamName: string
  computed: string
  sleeper: string
}

export type ScoreOverrideChecks = {
  /** Weeks 1..N in-use scores summed vs Sleeper's season total through N (latest stored snapshot). */
  totals: {
    status: ScoreCheckStatus
    throughWeek: number | null
    /** Weeks in 1..throughWeek still on the public feed, where a mismatch is expected. */
    feedWeeks: number[]
    rows: ScoreOverrideTotalsRow[]
  }
  /** W-L recomputed from in-use scores (median game included) vs Sleeper's record. */
  record: {
    status: ScoreCheckStatus
    throughWeek: number | null
    feedWeeks: number[]
    rows: ScoreOverrideRecordRow[]
  }
}

export type ScoreOverrideView = {
  week: number
  isFinal: boolean
  canEdit: boolean
  commissionerKnown: boolean
  source: ScoreSource
  /** ISO-8601; null when nothing is entered. */
  enteredAt: string | null
  teams: ScoreOverrideTeam[]
  checks: ScoreOverrideChecks
}

export const getScoreOverride = (sleeperLeagueId: string, week: number) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/score-overrides/${week}`).then(json<ScoreOverrideView>)

/** Commissioner only. Whole-week: one entry per team that played. 400/403 throw with the server's `message`. */
export const saveScoreOverride = (
  sleeperLeagueId: string,
  week: number,
  scores: { rosterId: number; points: number }[],
) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/score-overrides/${week}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scores }),
  }).then(json<ScoreOverrideView>)

/** Commissioner only. Removes the week's entered scores; the week goes back to official or feed. */
export const clearScoreOverride = (sleeperLeagueId: string, week: number) =>
  apiFetch(`/api/leagues/${sleeperLeagueId}/score-overrides/${week}`, { method: 'DELETE' }).then(
    json<ScoreOverrideView>,
  )

// --- spec 053: historical draft game ---------------------------------------------------------------
// Mirrors historical/HistoricalPlayerCard, HistoricalGameState and HistoricalResult (Java records), field for
// field, and api/HistoricalGameController's SeasonSummary. While a game is DRAFTING nothing from the drafted
// season's own statistics is in any of it (FR-003): cards carry a PRIOR season's line only.

/** A prior-season line: counted counting stats only, bonuses excluded (plan F12). */
export type HistoricalPrior = {
  /** Which season these numbers are from, e.g. "1994-95". */
  seasonLabel: string
  games: number
  /** Only the stats the drafted season counts (pts, reb, ast, ...). */
  perGame: Record<string, number>
  fantasyPoints: number
  /** The season the ranking used (the better of the last two), or null when no prior season qualified. */
  bestOfTwo: string | null
  /**
   * Football only (spec 056 F16): season totals of the keys too rare to show per game (st_td, fum_lost, the
   * 2-point keys), nonzero keys only. Never null; `{}` when there are none and always `{}` for basketball.
   */
  totals: Record<string, number>
}

/** Spec 056: the two sports a historical game can be played in (wire form; the shared `Sport` type is lowercase). */
export type HistoricalSport = 'NBA' | 'NFL'

export type HistoricalPlayerCard = {
  id: number
  name: string
  /** Engine positions: PG, SG, SF, PF, C for basketball; exactly one of QB, RB, WR, TE for football. */
  positions: string[]
  /** The PRIOR season's team; null for a rookie. */
  team: string | null
  /** The prior season's age; null for a rookie, and always null for football. */
  age: number | null
  /** 1 = best. Ranked by last season's points, never ADP. */
  rank: number
  positionalRank: number
  /** Null for a player with no prior line (a rookie). */
  prior: HistoricalPrior | null
  /**
   * Football only (spec 056 F14): the overall NFL draft pick of a rookie with no prior line. Null for veterans
   * and always null for basketball.
   */
  rookiePick: number | null
  /**
   * Whether the drafted season is this player's first (HistoricalRookies on the backend: no earlier season line,
   * and for football the real draft year wins). Null or absent means NOT KNOWN, never "no": a game started before
   * this field existed, an older backend, or a season with no earlier data to compare against.
   */
  rookie?: boolean | null
}

export type HistoricalSeasonView = {
  label: string
  countedStats: string[]
  excludedStats: Record<string, string>
  /** Share of played box-score rows carrying each stat, 0..1. */
  statCoverage: Record<string, number>
  rankingSource: string
  rankingLabel: string
  settingsSource: string
  /** Plain-language caveats about the data behind this season (spec 056 FR-014). Empty when none; never null. */
  dataNotes?: string[]
  /** The data-licence line to show (nflverse, CC BY 4.0 for football); null for basketball. */
  attribution?: string | null
}

export type HistoricalPickView = {
  pickNo: number
  round: number
  draftSlot: number
  seatType: 'USER' | 'BOT'
  player: HistoricalPlayerCard | null
}

export type HistoricalMatchup = { homeSlot: number; awaySlot: number; homePoints: number; awayPoints: number }
/** startDate is null only if no board player played that week. */
export type HistoricalWeek = {
  week: number
  startDate: string | null
  matchups: HistoricalMatchup[]
  /** Spec 063. Absent from a result stored before playoffs existed (an old backend omits it too). */
  phase?: 'REGULAR' | 'PLAYOFF' | null
}
export type HistoricalStanding = {
  slot: number
  wins: number
  losses: number
  ties: number
  pointsFor: number
  place: number
}
/** gameDate is the date of the single game that was locked for this starter that week. */
export type HistoricalStarter = { playerId: number; slot: string; points: number; gameDate: string | null }
export type HistoricalLineupWeek = { week: number; starters: HistoricalStarter[] }
export type HistoricalHindsightPick = { pickNo: number; player: HistoricalPlayerCard; seasonValue: number }
/** Greedy, lineup-aware, bots unchanged. userBeatIt = hindsight scored LESS than you: show that, not a negative gap. */
export type HistoricalHindsight = {
  label: string
  /**
   * The hindsight roster's season total. ABSENT in a reduced public game (today's daily shared result): that total
   * is the day's answer, so the server sends `draftScore` instead. Read it through hindsightTotal().
   */
  pointsFor?: number | null
  /** Spec 074: the server's DraftScore, sent only in a reduced public game, where `pointsFor` is withheld. */
  draftScore?: number | null
  userPointsFor: number
  userBeatIt: boolean
  picks: HistoricalHindsightPick[]
}
/**
 * The season replayed with the greedy hindsight roster in your seat. A team that lost a player to it gets the
 * best free player at his position by the pre-draft board; every other team is unchanged. Mirrors
 * HistoricalResult.HindsightSeason.
 */
export type HistoricalHindsightSeason = {
  wins: number
  losses: number
  ties: number
  /** Regular-season points, the same measure as a standings row. */
  pointsFor: number
  /** 1 = first after the regular season. */
  regularSeasonRank: number
  /** Final place after the playoffs. */
  finish: number
  outcome: HistoricalOutcome
  /** How many of its players another team drafted later in the real draft, and loses (with a replacement) here. */
  takenFromBots: number
}
export type HistoricalBust = {
  pickNo: number
  player: HistoricalPlayerCard
  /** Rank by season value among all 168 drafted players. */
  seasonValueRank: number
  seasonValue: number
}
export type HistoricalSteal = {
  pickNo: number
  taken: HistoricalPlayerCard
  takenValue: number
  passedOn: HistoricalPlayerCard
  passedOnValue: number
}

/**
 * Spec 065. One of your picks at his primary position. Mirrors HistoricalResult.PickFinish.
 * Lower is better for both ranks.
 */
export type HistoricalPickFinish = {
  pickNo: number
  /**
   * In a reduced public game (`PublicGame.reducedUntil` set) a row is ONLY `pickNo` and `mark`: every other field below is
   * absent, because a position and an exact finish rank would resolve the pick to a player on the public season page
   * (CR-03). Read the mark with historicalShare.markOf(), which works for both shapes.
   */
  mark?: 'ahead' | 'same' | 'behind'
  player: HistoricalPlayerCard
  position: string
  /** 1 = the first player at this position taken in this game's draft, by any team. */
  draftedPositionRank: number
  /** 1 = the most season points at this position among every board player, drafted or not. Level values share a rank. */
  finishPositionRank: number
  /** How many players at this position are on the board. */
  positionPlayers: number
  seasonValue: number
  /** Weeks of the real season with a box score. There is no injury data. */
  weeksPlayed: number
}

/** Spec 063. The user's outcome vocabulary, also used per team in finalPlaces. */
export type HistoricalOutcome =
  | 'CHAMPION'
  | 'LOST_FINAL'
  | 'LOST_SEMIFINAL'
  | 'LOST_ROUND_ONE'
  | 'MISSED_PLAYOFFS'
  | 'NO_PLAYOFFS'

/** Spec 063: how the season was split. Mirrors HistoricalResult.Format. */
export type HistoricalFormat = {
  version: number
  seasonWeeks: number
  configuredRegularSeasonWeeks: number
  regularSeasonWeeks: number
  playoffWeeks: number[]
  unusedWeeks: number
  shortened: boolean
}
export type HistoricalSeed = { seed: number; slot: number }
export type HistoricalPlayoffMatchup = {
  highSeed: number
  lowSeed: number
  highSlot: number
  lowSlot: number
  highPoints: number
  lowPoints: number
  winnerSlot: number
  decidedBySeed: boolean
}
export type HistoricalRound = {
  round: number
  week: number
  name: 'ROUND_ONE' | 'SEMIFINAL' | 'FINAL'
  byeSlots: number[]
  matchups: HistoricalPlayoffMatchup[]
}
export type HistoricalPlayoffs = {
  seeds: HistoricalSeed[]
  rounds: HistoricalRound[]
  championSlot: number
}
export type HistoricalFinalPlace = { slot: number; place: number; outcome: HistoricalOutcome }

/** Frozen at the last pick; present only when status is COMPLETE. */
export type HistoricalResult = {
  weeks: HistoricalWeek[]
  standings: HistoricalStanding[]
  userFinish: number
  /** Keyed by draft slot as a string; v1 stores only the user's own. */
  lineups: Record<string, HistoricalLineupWeek[]>
  hindsight: HistoricalHindsight
  biggestBust: HistoricalBust | null
  bestStealPassedOn: HistoricalSteal | null
  // Spec 063. All four are absent from a result stored before playoffs (and from an old backend):
  // `format == null` is the old-format test. userFinish is the standings rank in an old result.
  format?: HistoricalFormat | null
  /** Null when the season was too short for playoffs. */
  playoffs?: HistoricalPlayoffs | null
  finalPlaces?: HistoricalFinalPlace[] | null
  userOutcome?: HistoricalOutcome | null
  /** Spec 065. Absent from a result stored before it; a stored result is never recomputed. */
  pickFinishes?: HistoricalPickFinish[] | null
  /** Absent from a result stored before it existed; a stored result is never recomputed. */
  hindsightSeason?: HistoricalHindsightSeason | null
}

export type HistoricalGameState = {
  id: number
  /** Absent from a 053 backend (deploy window): treat as NBA via sportOf(). */
  sport?: HistoricalSport
  status: 'DRAFTING' | 'COMPLETE' | 'ABANDONED'
  season: HistoricalSeasonView
  teams: number
  rounds: number
  rosterPositions: string[]
  userSlot: number
  myPicks: number[]
  currentPickNo: number
  /** Null once the game is no longer DRAFTING. */
  onTheClockSlot: number | null
  isUsersTurn: boolean
  /** Spec 063: the game's stored reversal round (0 today). Absent from an old backend: read it as 0. */
  reversalRound?: number
  picks: HistoricalPickView[]
  /** Rank order, best first; empty once the game is no longer DRAFTING. */
  available: HistoricalPlayerCard[]
  result: HistoricalResult | null
  /** Spec 071: the ISO date of the game of the day this game is; null for free play. Absent from an old backend. */
  dailyDate?: string | null
  /** Spec 078: that day's running number (daily #8, day 1 = 2026-11-14); null for free play. Absent from an old backend. */
  dailyNumber?: number | null
  /** Spec 074: true when the player picked this season from a season page. Always sent (backend deploys first). */
  chosenSeason: boolean
}

export type HistoricalGameSummary = {
  id: number
  /** Absent from a 053 backend (deploy window): treat as NBA via sportOf(). */
  sport?: HistoricalSport
  seasonLabel: string
  status: 'DRAFTING' | 'COMPLETE' | 'ABANDONED'
  userSlot: number
  /** Your final place: after the playoffs for a format-2 game, the standings rank for an older one; null until COMPLETE. */
  finish: number | null
  /** Spec 063: 2 for a game finished under the playoff format; null for unfinished or old-format games. Absent from an old backend. */
  formatVersion?: number | null
  /** Spec 063: the user's outcome; null for unfinished or old-format games. Absent from an old backend. */
  outcome?: HistoricalOutcome | null
  /** ISO timestamp. */
  createdAt: string
  /**
   * Spec 071: your points as a whole-number share of the hindsight draft's (the server's DraftScore, the same
   * arithmetic as draftScore() in historicalShare.ts). Null until COMPLETE; absent from an old backend.
   */
  draftScore?: number | null
  /** Spec 071: the ISO date of the game of the day this game is; null for free play. Absent from an old backend. */
  dailyDate?: string | null
  /** Spec 078: that day's running number (daily #8, day 1 = 2026-11-14); null for free play. Absent from an old backend. */
  dailyNumber?: number | null
  /** Spec 074: true when the player picked this season from a season page. Always sent (backend deploys first). */
  chosenSeason: boolean
}

/**
 * Spec 071: one sport's game of the day as you see it. Mirrors HistoricalDailyService.DailyView field for field.
 * Everyone gets the same season that day; the draft slot is random per player.
 */
export type HistoricalDaily = {
  sport: HistoricalSport
  /** The puzzle's ISO date, a calendar day in US Eastern time. */
  date: string
  /** Spec 078: the day's running number (daily #8). Null before day 1; absent from an old backend. */
  dailyNumber?: number | null
  seasonLabel: string
  /** Your game for today; null if you have not started it. */
  gameId: number | null
  gameStatus: 'DRAFTING' | 'COMPLETE' | null
  /** Your draft score once COMPLETE. */
  draftScore: number | null
  /** Finished days in a row, ending today, or yesterday while today's is unfinished. */
  streak: number
  bestStreak: number
  /** ISO instant the next day's game starts. */
  nextAt: string
}

/** One row per sport that has seasons to offer. An old backend answers 404 (thrown): show no daily game. */
export const getHistoricalDaily = () => apiFetch('/api/history/daily').then(json<HistoricalDaily[]>)

/** Starts today's game for `sport`, or returns the one you already started. */
export const startHistoricalDaily = (sport: HistoricalSport) =>
  apiFetch('/api/history/daily', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sport }),
  }).then(json<HistoricalGameState>)

/** One offered season, for the "about this game" panel (GET /api/history/seasons). */
export type HistoricalSeasonSummary = {
  /** Absent from a 053 backend, which also ignores ?sport= and returns NBA rows: such a row is NBA, never NFL. */
  sport?: HistoricalSport
  seasonStart: number
  label: string
  source: 'KAGGLE' | 'SLEEPER' | 'NFLVERSE'
  countedStats: string[]
  excludedStats: Record<string, string>
  statCoverage: Record<string, number>
  rankingSource: string
  settingsSource: string
  /** Plain-language data caveats (spec 056); empty when none, never null. Absent from a 053 backend. */
  dataNotes?: string[]
}

/** `sport` is required (no default): a defaulted sport would assert a rule, not carry a value. */
export const historicalSeasons = (sport: HistoricalSport) =>
  apiFetch(`/api/history/seasons?sport=${sport}`).then(json<HistoricalSeasonSummary[]>)

/** Starts a game on a random season of `sport`; `userSlot` (1..12) is random when omitted. Bots are already at your first turn. */
export const startHistoricalGame = (sport: HistoricalSport, userSlot?: number) =>
  apiFetch('/api/history/games', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(userSlot != null ? { sport, userSlot } : { sport }),
  }).then(json<HistoricalGameState>)

export const listHistoricalGames = () =>
  apiFetch('/api/history/games').then(json<HistoricalGameSummary[]>)

export const getHistoricalGame = (id: number) =>
  apiFetch(`/api/history/games/${id}`).then(json<HistoricalGameState>)

export const historicalPick = (id: number, playerId: number) =>
  apiFetch(`/api/history/games/${id}/pick`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerId }),
  }).then(json<HistoricalGameState>)

/** PICK makes your one pick for you; FINISH makes every remaining pick and replays the season. */
export const historicalAuto = (id: number, scope: 'PICK' | 'FINISH') =>
  apiFetch(`/api/history/games/${id}/auto`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope }),
  }).then(json<HistoricalGameState>)

/** 204 on success; a game that is not DRAFTING is a 409 (thrown), someone else's a 404. */
export const abandonHistoricalGame = (id: number) =>
  apiFetch(`/api/history/games/${id}/abandon`, { method: 'POST' }).then(async (res) => {
    if (!res.ok) throw await apiError(res)
  })

// ---- Spec 064: Time Machine achievements and levels. Mirrors the backend records field for field. ----

/** One catalog entry, earned or not. `unlockedAt`, `gameId` and `detail` are null while locked (and `gameId` for a saved-result unlock). */
export type HistoricalBadge = {
  code: string
  name: string
  /** The rule in plain words, shown while locked. */
  rule: string
  xp: number
  /** NEW_GAMES badges need pick-by-pick facts, which only games finished after achievements were added carry. */
  source: 'STORED' | 'NEW_GAMES'
  unlocked: boolean
  /** ISO timestamp. */
  unlockedAt: string | null
  gameId: number | null
  /** The player, pick and numbers that satisfied the rule. The shape is the backend's; read it defensively. */
  detail: Record<string, unknown> | null
  seen: boolean
}

/** A notable pick in one game. No XP; it shows every game, unlike a badge. */
export type HistoricalMoment = {
  code: string
  name: string
  text: string
  pickNo: number
  playerName: string
}

export type HistoricalProfile = {
  xp: number
  level: number
  levelName: string
  levelStartXp: number
  nextLevelXp: number
  seenLevel: number
  totals: {
    games: number
    gamesFromSavedResults: number
    weeklyWins: number
    playoffWins: number
    titles: number
  }
  /** The whole catalog in catalog order. */
  badges: HistoricalBadge[]
  /** Games that could not be settled on this call. */
  settleFailures: number
}

export type HistoricalGameAward = {
  gameId: number
  /** False when this game's awards could not be worked out: zero XP and empty lists. */
  settled: boolean
  fromSavedResult: boolean
  /** The game's own lines; they sum to this. */
  xp: number
  lines: { label: string; xp: number }[]
  /** Badges this game unlocked. */
  badges: HistoricalBadge[]
  moments: HistoricalMoment[]
  momentsSeen: boolean
  /** `xp` plus the XP of the badges above. */
  total: number
  /** Spec 074 (PR-17): true for a chosen-season game, which earns nothing. Not a failure. Always sent. */
  notCounted: boolean
}

export const getHistoricalProfile = () => apiFetch('/api/history/profile').then(json<HistoricalProfile>)

export const getHistoricalGameAward = (id: number) =>
  apiFetch(`/api/history/games/${id}/award`).then(json<HistoricalGameAward>)

/** 204 on success. `level` and `momentsGameId` are null when this call does not mark either. */
export const markHistoricalSeen = (body: { codes: string[]; level: number | null; momentsGameId: number | null }) =>
  apiFetch('/api/history/profile/seen', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then(async (res) => {
    if (!res.ok) throw await apiError(res)
  })

// --- spec 074: public season pages and shared results ---------------------------------------------------
// Mirrors historical/SeasonPage and its nested records, and api/RedraftPublicController's wrappers, field for
// field (plan.md "Data model, amended after review"); checked against the Java records and the real JSON on
// 2026-11-17 (code-review.md). Nothing here carries an owner, Sleeper or guest id.

/** One player on a season page's lists. `goingInRank` is null for a player with no pre-season rank. */
export type Finisher = {
  playerId: number
  name: string
  /** Engine positions, as on a card: PG..C for basketball, exactly one of QB RB WR TE for football. */
  positions: string[]
  /** Null for a free agent or a player with no team that season. */
  team: string | null
  /**
   * TWO meanings, by list (backend-records.md, T018): in `topOverall` (and `busts` / `steals`, on Mover) it is the
   * OVERALL rank among every board player (1 + how many scored strictly more; level scores share a rank); inside
   * `topByPosition` it is the rank WITHIN THAT POSITION, the number a game reports as `finishPositionRank`.
   * `goingInRank` is the overall board rank in both.
   */
  finishRank: number
  points: number
  weeksPlayed: number
  goingInRank: number | null
}

/** A bust or a steal: both ranks are present by construction (unranked players are never movers). */
export type Mover = {
  playerId: number
  name: string
  positions: string[]
  team: string | null
  goingInRank: number
  finishRank: number
  points: number
  weeksPlayed: number
}

/** One row of the dream roster. No slot: weekly best ball has no fixed slot. */
export type DreamPlayer = {
  playerId: number
  name: string
  positions: string[]
  points: number
}

export type SeasonPage = {
  sport: HistoricalSport
  seasonStart: number
  /** "2016-17" | "2007". */
  label: string
  /** Equal to `label`; the address segment. */
  slug: string
  /** Null at the first offered season. */
  prevSlug: string | null
  /** Null at the last offered season. */
  nextSlug: string | null
  teams: number
  rounds: number
  /** Roster slots in lineup order, bench included as BN. */
  rosterPositions: string[]
  /** sport.settingsSource(): where the roster and scoring settings come from. */
  scoringNote: string
  /** One sentence saying what "points" are for this sport. Shown before the first points number. */
  pointsNote: string
  /** sport.rankingLabel(); never "ADP". */
  rankingLabel: string
  /** Plain-language data caveats; empty when none, never null. */
  dataNotes: string[]
  /** Stats this season does not count, with the reason (basketball's era caveat lives here). Never null. */
  excludedStats: Record<string, string>
  /** Share of played box-score rows carrying each stat, 0..1. Never null. */
  statCoverage: Record<string, number>
  /** The data-licence line; null for basketball. */
  attribution: string | null
  /** Players on the board: the denominator in "finished 131st of 412". */
  boardPlayers: number
  rankedPlayers: number
  topOverall: Finisher[]
  /** Keyed by base position (PG SG SF PF C / QB RB WR TE), roster order; five each. */
  topByPosition: Record<string, Finisher[]>
  busts: Mover[]
  steals: Mover[]
  /** Unranked players who finished in the top teams x 5: not listed, only counted. */
  unrankedLeftOut: number
  dreamRoster: DreamPlayer[]
  /** The best-ball team total from TeamScorer.season: the rows above do not add up to it. */
  dreamRosterPoints: number
}

export type SeasonRef = {
  sport: HistoricalSport
  seasonStart: number
  label: string
  slug: string
}

/** GET /api/history/public/seasons?sport=. `schema` is 1; the build fails on any other value. */
export type SeasonList = {
  schema: number
  sport: HistoricalSport
  seasons: SeasonRef[]
}

/** GET /api/history/public/daily/yesterday: null fields when no game was dealt for that day. */
export type YesterdayDaily = {
  sport: HistoricalSport
  date: string
  /** Spec 078: the day's running number, set whether or not a game was dealt. Absent from an old backend. */
  dailyNumber?: number | null
  seasonLabel: string | null
  slug: string | null
}

/** GET /api/history/public/games/{id}: a finished game with no owner. `reducedUntil` is set while today's daily is still live. */
export type PublicGame = {
  state: HistoricalGameState
  /** ISO instant the full result shows; null when the state is full. */
  reducedUntil: string | null
}

/** POST /api/history/claim. */
export type ClaimResult = { moved: number; leftBehind: number }

/** The fixture and the build's fetch result: what the static pages are made from. */
export type RedraftSportSeasons = { list: SeasonList; pages: SeasonPage[] }
export type RedraftSeasonData = { NBA: RedraftSportSeasons; NFL: RedraftSportSeasons }

/** Starts a game on the season the player picked from a season page. `seasonStart` is required: a missing one would be the random year. */
export const startChosenSeasonGame = (sport: HistoricalSport, seasonStart: number, userSlot?: number) =>
  apiFetch('/api/history/games', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(userSlot != null ? { sport, seasonStart, userSlot } : { sport, seasonStart }),
  }).then(json<HistoricalGameState>)

/**
 * Moves the games made under this browser's guest id to a Sleeper user (spec 074 T032). Sends BOTH headers on
 * purpose. The guest id is dropped only after the server answered 200; any other answer throws and keeps it, so
 * the next attempt (the home page tries again when signed in) still has something to claim. Null when this browser
 * never made a guest id (nothing to claim). `sleeperUserId` is passed in because sign-in calls this BEFORE it sets
 * the user, so no refetch can run first.
 */
export async function claimGuestGames(sleeperUserId: string): Promise<ClaimResult | null> {
  const guest = peekGuestId()
  if (!guest) return null
  const res = await apiFetch('/api/history/claim', {
    method: 'POST',
    headers: { 'X-Sleeper-User': sleeperUserId, [GUEST_HEADER]: guest },
  })
  const claimed = await json<ClaimResult>(res)
  dropGuestId()
  return claimed
}

/** The public Redraft endpoints read no identity. 404 (thrown) for an unoffered season or a game that is not finished. */
export const getPublicSeasonList = (sport: HistoricalSport) =>
  apiFetch(`/api/history/public/seasons?sport=${sport}`).then(json<SeasonList>)

export const getPublicSeasonPage = (sport: HistoricalSport, slug: string) =>
  apiFetch(`/api/history/public/seasons/${sport}/${encodeURIComponent(slug)}`).then(json<SeasonPage>)

export const getYesterdayDaily = () => apiFetch('/api/history/public/daily/yesterday').then(json<YesterdayDaily[]>)

export const getPublicGame = (id: number) => apiFetch(`/api/history/public/games/${id}`).then(json<PublicGame>)

// ---- Kalshi stale-prop watcher (claude/kalshi-stale-watch.md). Mirrors kalshi/*.java records field for field. ----
// Prices are dollars (0..1); quantities are contracts and can be fractional. Instants are ISO strings.

/** KalshiPoller.Status */
export type KalshiPollerStatus = {
  running: boolean
  intervalSeconds: number
  series: string[]
  startedAt: string | null
  stopsAt: string | null
  stoppedReason: string | null
  lastPollAt: string | null
  lastError: string | null
  lastMarketCount: number
  rowsWrittenSinceStart: number
  rowsPrunedAtStart: number
}

/** KalshiNewsDetector.Status */
export type KalshiDetectorStatus = {
  running: boolean
  tickSeconds: number
  /** Last attempt, failed or not. */
  lastTickAt: string | null
  /** Last check that got through. */
  lastOkAt: string | null
  lastError: string | null
  /** First failure of the current run of failed checks; null once one works. */
  failingSince: string | null
  failedChecks: number
  preGameGames: string[]
  unmatchedKalshiTeams: string[]
  marketsWatched: number
  tickersTracked: number
  detections: number
  lastDetectionAt: string | null
  windowSeconds: string
  threshold: string
  minMarkets: number
  minShare: number
  cooldownMinutes: number
}

/** AdminKalshiController.status() body */
export type KalshiStatus = {
  poller: KalshiPollerStatus
  detector: KalshiDetectorStatus
  quotesStored: number
  firstQuoteAt: string | null
  lastQuoteAt: string | null
  series: string[]
  /** Kalshi's clock minus the server's, in seconds; null until Kalshi has answered once. */
  kalshiClockOffsetSeconds: number | null
  defaultThreshold: number
  defaultWindowMinutes: number
  retentionDays: number
  staleTolerance: number
  takerFeeRate: number
}

/** KalshiService.Game */
export type KalshiGame = { eventSuffix: string; away: string; home: string }

/** KalshiService.Prop */
export type KalshiProp = {
  ticker: string
  series: string
  label: string
  yesBid: number | null
  yesAsk: number | null
  yesBidSize: number | null
  yesAskSize: number | null
  lastPrice: number | null
  volume: number | null
}

/** KalshiRepository.News */
export type KalshiNews = {
  id: number
  ts: string
  team: string
  player: string | null
  note: string
  source: 'manual' | 'auto'
  /** Who the event is about: the player, or for an auto event the name parsed from its note; null for team-level news. */
  subject: string | null
}

/** KalshiService.Logged */
export type KalshiLogged = { news: KalshiNews; props: KalshiProp[]; marketsStored: number }

/** KalshiService.MarketRow */
export type KalshiMarketRow = {
  ticker: string
  series: string
  label: string
  resolution: 'seconds' | 'minute' | null
  preBid: number | null
  preAsk: number | null
  postBid: number | null
  postAsk: number | null
  delayLowSeconds: number | null
  delayHighSeconds: number | null
  movedInNewsMinute: boolean
  /** The first move was a side of the pre-news quote being cancelled, not a new price. */
  pulled: boolean
  tradedContracts: number | null
  trades: number
  staleContracts: number | null
  staleTrades: number
  staleCost: number | null
  edgeEstimate: number | null
  feeEstimate: number | null
  problem: string | null
  /** The quote a reader faced at each reaction time after the news (only moments already past). See KalshiEntryQuote. */
  entries: KalshiEntryQuote[]
  /** Seconds from the news to the window's end; null while the window is open. */
  exitAfterSeconds: number | null
  /** The quote at the window's end, where a what-if bet is sold. Null side: nothing to sell into. */
  exitBid: number | null
  exitAsk: number | null
}

/**
 * StaleAnalysis.EntryQuote. exact: from the poller. Otherwise from 1-minute candles, and then it is the WORST price in
 * the minute holding that moment (highest ask, lowest bid). A null side: no offer to trade against.
 */
export type KalshiEntryQuote = {
  afterSeconds: number
  bid: number | null
  ask: number | null
  exact: boolean
}

/** KalshiClient.Settlement. value: what one YES contract paid (0..1), null until settled. result 'scalar' = fair-price settle. */
export type KalshiSettlement = {
  ticker: string
  status: string
  result: string
  value: number | null
  /** settlement_ts: when Kalshi settled it (ISO). A prop settles early, the moment the player reaches the line. */
  settledAt: string | null
  /** close_time (ISO). */
  closeTime: string | null
}

/**
 * KalshiService.HoldLine. points: [epoch seconds, yes bid, yes ask], 1-minute candle closes. A null side is "no real quote
 * then": never quoted yet, or (a null AFTER a number) pulled. finalized: Kalshi has settled the line for good.
 */
export type KalshiHoldLine = {
  ticker: string
  series: string
  label: string
  settledAt: string | null
  closeTime: string | null
  result: string | null
  value: number | null
  finalized: boolean
  points: [number, number | null, number | null][]
}

/** KalshiService.HoldPath: what each line was quoted at each minute from the news until it settled. */
export type KalshiHoldPath = {
  newsAt: string
  lines: KalshiHoldLine[]
}

/** KalshiService.Summary */
export type KalshiSummary = {
  marketsChecked: number
  marketsWithQuote: number
  marketsMoved: number
  medianDelayHighSeconds: number | null
  staleContracts: number
  edgeEstimate: number
  feeEstimate: number
}

/** KalshiService.Report */
export type KalshiReport = {
  news: KalshiNews
  threshold: number
  windowMinutes: number
  allSeries: boolean
  windowClosed: boolean
  marketsStored: number
  marketsFromNow: boolean
  marketsSkippedByCap: number
  summary: KalshiSummary
  rows: KalshiMarketRow[]
  /** Kalshi's clock when the server built this report (an ISO instant), so an open-window report says how old it is. */
  builtAt: string
}

const kalshiHeaders = (token: string, body = false): HeadersInit =>
  body ? { 'X-Admin-Token': token, 'Content-Type': 'application/json' } : { 'X-Admin-Token': token }

export const getKalshiSettlements = (token: string, tickers: string[], signal?: AbortSignal) =>
  apiFetch(`/api/admin/kalshi/settlements?tickers=${encodeURIComponent(tickers.join(','))}`, {
    headers: kalshiHeaders(token),
    signal,
  }).then(adminJson<KalshiSettlement[]>)

export const getKalshiHoldPath = (token: string, newsId: number, allSeries: boolean, signal?: AbortSignal) =>
  apiFetch(`/api/admin/kalshi/news/${newsId}/hold-path?allSeries=${allSeries}`, {
    headers: kalshiHeaders(token),
    signal,
  }).then(adminJson<KalshiHoldPath>)

export const getKalshiStatus = (token: string) =>
  apiFetch('/api/admin/kalshi/status', { headers: kalshiHeaders(token) }).then(adminJson<KalshiStatus>)

export const setKalshiPoller = (token: string, running: boolean, intervalSeconds?: number, maxHours?: number, series?: string[]) =>
  apiFetch('/api/admin/kalshi/poller', {
    method: 'POST',
    headers: kalshiHeaders(token, true),
    body: JSON.stringify({ running, intervalSeconds, maxHours, series }),
  }).then(adminJson<KalshiPollerStatus>)

export const setKalshiDetector = (token: string, running: boolean) =>
  apiFetch('/api/admin/kalshi/detector', {
    method: 'POST',
    headers: kalshiHeaders(token, true),
    body: JSON.stringify({ running }),
  }).then(adminJson<KalshiDetectorStatus>)

export const getKalshiGames = (token: string) =>
  apiFetch('/api/admin/kalshi/games', { headers: kalshiHeaders(token) }).then(adminJson<KalshiGame[]>)

export const getKalshiProps = (token: string, team: string, player?: string) => {
  const q = new URLSearchParams({ team })
  if (player) q.set('player', player)
  return apiFetch(`/api/admin/kalshi/props?${q}`, { headers: kalshiHeaders(token) }).then(adminJson<KalshiProp[]>)
}

export const getKalshiNews = (token: string) =>
  apiFetch('/api/admin/kalshi/news', { headers: kalshiHeaders(token) }).then(adminJson<KalshiNews[]>)

/** The time is set on the server, by Kalshi's clock, as now minus `minutesAgo`: never from this browser's clock. */
export const logKalshiNews = (token: string, team: string, note: string, player?: string, minutesAgo = 0) =>
  apiFetch('/api/admin/kalshi/news', {
    method: 'POST',
    headers: kalshiHeaders(token, true),
    body: JSON.stringify({ team, note, player: player || null, minutesAgo }),
  }).then(adminJson<KalshiLogged>)

export const deleteKalshiNews = async (token: string, id: number) => {
  const res = await apiFetch(`/api/admin/kalshi/news/${id}`, { method: 'DELETE', headers: kalshiHeaders(token) })
  if (res.status === 204 || res.status === 404) return
  await adminJson<unknown>(res)
}

/** KalshiService.ReportStatus.progressBody: the 202 body while a report job is running. */
export type KalshiReportProgress = {
  status: 'running'
  marketsDone: number
  marketsTotal: number
  startedAt: string
}

const REPORT_POLL_MS = 2000

const abortableWait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(t)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })

/**
 * The server builds a report in the background: 202 + progress while it runs, 200 + the report when done, so no
 * single request outlives the edge's timeout. This polls the same URL every 2 s. An aborted signal stops it
 * (rejects with an AbortError).
 */
export const getKalshiReport = async (
  token: string,
  id: number,
  threshold: number,
  windowMinutes: number,
  allSeries: boolean,
  onProgress?: (p: KalshiReportProgress) => void,
  signal?: AbortSignal,
): Promise<KalshiReport> => {
  const q = new URLSearchParams({ threshold: String(threshold), windowMinutes: String(windowMinutes), allSeries: String(allSeries) })
  for (;;) {
    const res = await apiFetch(`/api/admin/kalshi/news/${id}/report?${q}`, { headers: kalshiHeaders(token), signal })
    if (res.status !== 202) return adminJson<KalshiReport>(res)
    onProgress?.(await res.json())
    await abortableWait(REPORT_POLL_MS, signal)
  }
}

/** KalshiService.ContextGame (C3). `tip` is the scheduled tip-off, an ISO instant. */
export type KalshiContextGame = { eventSuffix: string; away: string; home: string; tip: string; state: 'pre' | 'in' | 'post' }

/** One entry of ESPN's CURRENT injury list (not the list as of the news). */
export type KalshiContextInjury = { player: string; team: string | null; status: string; comment: string | null; date: string | null }

/** One ESPN NBA news item. */
export type KalshiContextHeadline = { headline: string; description: string | null; published: string | null; link: string | null }

/** GET /api/admin/kalshi/context: each source fails on its own (its list null, its error set); the call itself still 200s. */
export type KalshiContext = {
  date: string
  games: KalshiContextGame[] | null
  injuries: KalshiContextInjury[] | null
  headlines: KalshiContextHeadline[] | null
  errors: { games: string | null; injuries: string | null; headlines: string | null }
}

/** `date` is the night's Eastern date (YYYY-MM-DD); omitted means tonight by Kalshi's clock. */
export const getKalshiContext = (token: string, date?: string, signal?: AbortSignal) =>
  apiFetch(`/api/admin/kalshi/context${date ? `?date=${encodeURIComponent(date)}` : ''}`, { headers: kalshiHeaders(token), signal }).then(
    adminJson<KalshiContext>,
  )

/** InjuryReportDiff.Change: one player's status moving between two consecutive NBA reports. `from` null: first listed; `to` null: dropped off. */
export type KalshiOfficialChange = {
  player: string
  team: string
  matchup: string
  from: string | null
  to: string | null
  /** The reason on the report where he now is (`to`). */
  reason: string | null
  /** The reason he had on the previous report (`from`); null when `from` is. */
  fromReason: string | null
  /** He appears only because his team's first report of the night came in (it was absent or NOT YET SUBMITTED before): routine, not news about him. */
  firstFiling: boolean
  reportAt: string
}

/** InjuryReportDiff.Listed: a player's last-seen row for the night, across every report read. */
export type KalshiOfficialListed = {
  player: string
  team: string
  matchup: string
  status: string
  reason: string | null
  /** The report where this status first appeared. */
  since: string
}

/** GET /api/admin/kalshi/official-report (NbaOfficialReport.Response): the NBA's own injury reports for one night. */
export type KalshiOfficialReport = {
  date: string
  changes: KalshiOfficialChange[]
  latest: KalshiOfficialListed[]
  reportsRead: number
  firstReportAt: string | null
  lastReportAt: string | null
  /** Slots the NBA has no report for (403/404). */
  missing: number
  /** Slots that errored (timeout, 5xx, unreadable PDF). */
  failed: number
  /** The night's teams still not filed in the last report that covers the night. */
  notSubmitted: string[]
}

/** 502 `nba_report_unavailable` when no report could be read at all. */
export const getKalshiOfficialReport = (token: string, date?: string, signal?: AbortSignal) =>
  apiFetch(`/api/admin/kalshi/official-report${date ? `?date=${encodeURIComponent(date)}` : ''}`, { headers: kalshiHeaders(token), signal }).then(
    adminJson<KalshiOfficialReport>,
  )

/** KalshiService.PricePoint (C5). t = seconds from the news; minute resolution: candle END, covering (t-60, t]; low/high are null at seconds resolution. */
export type KalshiPricePoint = {
  t: number
  bid: number | null
  ask: number | null
  bidLow: number | null
  bidHigh: number | null
  askLow: number | null
  askHigh: number | null
}

/** KalshiService.TradePoint */
/** `yesPrice` is null when Kalshi sent a trade with no price; the chart leaves such a trade out. */
export type KalshiTradePoint = { t: number; yesPrice: number | null; count: number; takerSide: string; atOldPrice: boolean }

/** KalshiService.PriceSeries */
export type KalshiPriceSeries = {
  ticker: string
  series: string
  label: string
  resolution: 'seconds' | 'minute' | null
  newsAt: string
  fromT: number
  toT: number
  windowClosed: boolean
  preBid: number | null
  preAsk: number | null
  delayLowSeconds: number | null
  delayHighSeconds: number | null
  movedInNewsMinute: boolean
  pulled: boolean
  points: KalshiPricePoint[]
  trades: KalshiTradePoint[]
  tradesTruncated: boolean
}

/** One market's bid/ask and trades around a news time. Synchronous (a few Kalshi calls); the same settings as the report. */
export const getKalshiPrices = (
  token: string,
  id: number,
  ticker: string,
  threshold: number,
  windowMinutes: number,
  signal?: AbortSignal,
) => {
  const q = new URLSearchParams({ ticker, threshold: String(threshold), windowMinutes: String(windowMinutes) })
  return apiFetch(`/api/admin/kalshi/news/${id}/prices?${q}`, { headers: kalshiHeaders(token), signal }).then(adminJson<KalshiPriceSeries>)
}
