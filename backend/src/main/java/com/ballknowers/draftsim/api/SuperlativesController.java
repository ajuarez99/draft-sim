package com.ballknowers.draftsim.api;

import com.ballknowers.draftsim.domain.Player;
import com.ballknowers.draftsim.domain.Sport;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService;
import com.ballknowers.draftsim.store.LeagueConductRepository;
import com.ballknowers.draftsim.store.LeagueMemberRepository;
import com.ballknowers.draftsim.store.LeagueMembership;
import com.ballknowers.draftsim.store.LeagueRepository;
import com.ballknowers.draftsim.store.ManagerRepository;
import com.ballknowers.draftsim.store.PlayerRepository;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Season superlatives (specs/008-season-superlatives, contracts/superlatives-api.md).
 *
 * <p>No {@code ?season=} parameter: {@link SeasonSuperlativesService#forLeague}
 * resolves the season through {@link com.ballknowers.draftsim.engine.LeagueSeasonResolver},
 * the same way {@code ExpectedWinsController} does. Every response is built with
 * a mutable {@link LinkedHashMap}, never {@code Map.of}, because several fields
 * here (reason, coverage, emptyReason, value, unit, regularSeasonEnd,
 * managerId, avatarId) are legitimately null (AGENTS.md hard rule).
 */
@RestController
@RequestMapping("/api")
public class SuperlativesController {

    private final SeasonSuperlativesService superlatives;
    private final LeagueMembership membership;
    private final LeagueConductRepository conduct;
    private final LeagueMemberRepository leagueMembers;
    private final PlayerRepository players;
    private final ManagerRepository managers;

    public SuperlativesController(SeasonSuperlativesService superlatives, LeagueMembership membership,
                                  LeagueConductRepository conduct, LeagueMemberRepository leagueMembers,
                                  PlayerRepository players, ManagerRepository managers) {
        this.superlatives = superlatives;
        this.membership = membership;
        this.conduct = conduct;
        this.leagueMembers = leagueMembers;
        this.players = players;
        this.managers = managers;
    }

    @GetMapping("/leagues/{sleeperId}/superlatives")
    public ResponseEntity<?> superlatives(@PathVariable String sleeperId,
                                          @RequestHeader(value = "X-Sleeper-User", required = false) String sleeperUserId) {
        if (membership.visibleLeague(sleeperId, sleeperUserId).isEmpty()) return ResponseEntity.notFound().build();
        return superlatives.forLeague(sleeperId)
                .map(r -> ResponseEntity.ok(body(r)))
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    // ------------------------------------------------- the conduct list (US6, T055)

    /**
     * Per league-SEASON, not the league chain (spec amendment 9): {@code
     * membership.visibleLeague} addresses the league row for this exact
     * Sleeper id (contract header) -- it does NOT go through {@code
     * LeagueSeasonResolver} the way {@link #superlatives} does, so a
     * commissioner editing a new season's list before week 1 edits that
     * season, not last season's.
     */
    @GetMapping("/leagues/{sleeperId}/conduct-list")
    public ResponseEntity<?> conductList(@PathVariable String sleeperId,
                                         @RequestHeader(value = "X-Sleeper-User", required = false) String sleeperUserId) {
        Optional<LeagueRepository.LeagueRow> found = membership.visibleLeague(sleeperId, sleeperUserId);
        if (found.isEmpty()) return ResponseEntity.notFound().build();
        return ResponseEntity.ok(conductListBody(found.get(), sleeperUserId));
    }

    /** {@code appliesThroughWeek} is optional (spec 040): null = rest of the season. */
    public record ConductEntryRequest(String playerId, String reason, Integer appliesFromWeek,
                                      Integer appliesThroughWeek) {}

    /** PUT body: the player is fixed, so there is no playerId (changing the player is remove + add). */
    public record ConductEntryUpdate(String reason, Integer appliesFromWeek, Integer appliesThroughWeek) {}

    /**
     * Shared by POST and PUT so the two can't disagree. Runs before any DB call: a through-week below the
     * from-week would otherwise reach the V38 CHECK constraint and surface as a 500 (plan-review F10).
     */
    private static Optional<ResponseEntity<?>> validateWeeksAndReason(String rawReason, Integer from, Integer through) {
        String reason = rawReason == null ? "" : rawReason.trim();
        if (reason.isEmpty() || reason.length() > 140) {
            return Optional.of(ResponseEntity.badRequest().body(Map.of("message", "reason must be 1-140 chars, trimmed")));
        }
        if (from == null || from < 1) {
            return Optional.of(ResponseEntity.badRequest().body(Map.of("message", "appliesFromWeek must be >= 1")));
        }
        if (through != null && through < from) {
            return Optional.of(ResponseEntity.badRequest()
                    .body(Map.of("message", "appliesThroughWeek must be >= appliesFromWeek")));
        }
        return Optional.empty();
    }

    @PostMapping("/leagues/{sleeperId}/conduct-list")
    public ResponseEntity<?> saveConductEntry(@PathVariable String sleeperId,
                                              @RequestBody(required = false) ConductEntryRequest body,
                                              @RequestHeader(value = "X-Sleeper-User", required = false) String sleeperUserId) {
        Optional<LeagueRepository.LeagueRow> found = membership.visibleLeague(sleeperId, sleeperUserId);
        if (found.isEmpty()) return ResponseEntity.notFound().build();
        LeagueRepository.LeagueRow row = found.get();

        // Commissioner-only writes, on an honour system since 2026-10-05 (claude/audit-2026-09-28/04, amended).
        // The identity is a header anyone can copy from Sleeper's public league-users
        // list, so this stops honest mistakes, not someone determined to get in.
        if (!membership.canCommission(row.id(), sleeperUserId)) return forbidden(row);

        if (body == null || body.playerId() == null || body.playerId().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("message", "playerId is required"));
        }
        Optional<ResponseEntity<?>> invalid =
                validateWeeksAndReason(body.reason(), body.appliesFromWeek(), body.appliesThroughWeek());
        if (invalid.isPresent()) return invalid.get();
        String reason = body.reason().trim();
        if (players.bySleeperId(row.sport(), body.playerId()).isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "unknown player for this league's sport"));
        }

        Long addedBy = ManagerRepository.caller(managers, row.id(), sleeperUserId);
        LeagueConductRepository.Entry saved = conduct.upsert(row.id(), body.playerId(), reason,
                body.appliesFromWeek(), body.appliesThroughWeek(), addedBy);
        return ResponseEntity.ok(conductEntryRow(saved, row.sport()));
    }

    /**
     * Spec 040: edit an entry in place. Same visibility, same commissioner rule, same validation as POST.
     * 404 when the id is not in THIS league row (the repository pins {@code league_id}). Returns the plain
     * entry row -- no {@code charges}; the client refetches the list for those.
     */
    @PutMapping("/leagues/{sleeperId}/conduct-list/{entryId}")
    public ResponseEntity<?> updateConductEntry(@PathVariable String sleeperId, @PathVariable long entryId,
                                                @RequestBody(required = false) ConductEntryUpdate body,
                                                @RequestHeader(value = "X-Sleeper-User", required = false) String sleeperUserId) {
        Optional<LeagueRepository.LeagueRow> found = membership.visibleLeague(sleeperId, sleeperUserId);
        if (found.isEmpty()) return ResponseEntity.notFound().build();
        LeagueRepository.LeagueRow row = found.get();
        if (!membership.canCommission(row.id(), sleeperUserId)) return forbidden(row);

        if (body == null) return ResponseEntity.badRequest().body(Map.of("message", "a body is required"));
        Optional<ResponseEntity<?>> invalid =
                validateWeeksAndReason(body.reason(), body.appliesFromWeek(), body.appliesThroughWeek());
        if (invalid.isPresent()) return invalid.get();

        Optional<LeagueConductRepository.Entry> updated = conduct.update(row.id(), entryId, body.reason().trim(),
                body.appliesFromWeek(), body.appliesThroughWeek());
        if (updated.isEmpty()) return ResponseEntity.notFound().build();
        return ResponseEntity.ok(conductEntryRow(updated.get(), row.sport()));
    }

    @DeleteMapping("/leagues/{sleeperId}/conduct-list/{entryId}")
    public ResponseEntity<?> deleteConductEntry(@PathVariable String sleeperId, @PathVariable long entryId,
                                                @RequestHeader(value = "X-Sleeper-User", required = false) String sleeperUserId) {
        Optional<LeagueRepository.LeagueRow> found = membership.visibleLeague(sleeperId, sleeperUserId);
        if (found.isEmpty()) return ResponseEntity.notFound().build();
        LeagueRepository.LeagueRow row = found.get();

        // See saveConductEntry: commissioner identity only, an honour system.
        if (!membership.canCommission(row.id(), sleeperUserId)) return forbidden(row);

        boolean deleted = conduct.delete(row.id(), entryId);
        return deleted ? ResponseEntity.noContent().build() : ResponseEntity.notFound().build();
    }

    /** Same message shape and reasoning as {@code POST /power/commissioner}'s 403, so the two endpoints can't disagree. */
    private ResponseEntity<?> forbidden(LeagueRepository.LeagueRow row) {
        boolean commissionerKnown = leagueMembers.anyCommissioner(row.id());
        String message = commissionerKnown
                ? "only this league's Sleeper commissioner may edit the conduct list"
                : "No commissioner is recorded for this league yet.";
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("message", message);
        response.put("commissionerKnown", commissionerKnown);
        return ResponseEntity.status(403).body(response);
    }

    private Map<String, Object> conductListBody(LeagueRepository.LeagueRow row, String sleeperUserId) {
        Map<String, Object> out = new LinkedHashMap<>();
        // Spec 040: the panel names the season it edits (the URL's row, which may be newer than the award cards').
        out.put("season", row.season());
        out.put("canEdit", membership.canCommission(row.id(), sleeperUserId));
        out.put("commissionerKnown", leagueMembers.anyCommissioner(row.id()));
        List<LeagueConductRepository.Entry> conductEntries = conduct.forLeague(row.id());
        SeasonSuperlativesService.ConductView view = superlatives.conductView(row, conductEntries);
        // Coordinator follow-up 2026-09-23, item 7: one batched lookup for every player name (now the entries'
        // AND the picker's candidates), not one bySleeperId call per entry -- the N+1 that grows with the list.
        Set<String> ids = new HashSet<>();
        conductEntries.forEach(e -> ids.add(e.playerId()));
        view.candidates().forEach(c -> ids.add(c.playerId()));
        Map<String, Player> playersById = players.byIds(row.sport(), ids);

        List<Map<String, Object>> entries = new ArrayList<>();
        for (LeagueConductRepository.Entry e : conductEntries) {
            Map<String, Object> m = conductEntryRow(e, playersById);
            SeasonSuperlativesService.EntryCharges ch = view.chargesByEntryId().get(e.id());
            List<Map<String, Object>> charges = new ArrayList<>();
            if (ch != null) {
                for (SeasonSuperlativesService.RosterCharge rc : ch.charges()) {
                    Map<String, Object> c = new LinkedHashMap<>();
                    c.put("team", holderRow(rc.team()));
                    c.put("weeks", rc.weeks());
                    charges.add(c);
                }
            }
            m.put("charges", charges);
            m.put("playerWeeks", ch == null ? 0 : ch.playerWeeks());
            m.put("alsoFlaggedBySleeperWeeks", ch == null ? List.of() : ch.alsoFlaggedBySleeperWeeks());
            entries.add(m);
        }
        out.put("entries", entries);

        List<Map<String, Object>> candidates = new ArrayList<>();
        for (SeasonSuperlativesService.ConductCandidate c : view.candidates()) {
            Player p = playersById.get(c.playerId());
            if (p == null) continue; // an id with no player row can't be named, so it can't be picked
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("playerId", c.playerId());
            m.put("playerName", p.name());
            m.put("position", p.primary().name());
            m.put("proTeam", p.team());
            m.put("fantasyTeam", c.fantasyTeam() == null ? null : holderRow(c.fantasyTeam()));
            candidates.add(m);
        }
        candidates.sort(java.util.Comparator.comparing(m -> (String) m.get("playerName"), String.CASE_INSENSITIVE_ORDER));
        out.put("candidates", candidates);
        return out;
    }

    /** Single-entry form for the POST/PUT response, where one lookup is already the minimum. */
    private Map<String, Object> conductEntryRow(LeagueConductRepository.Entry e, Sport sport) {
        return conductEntryRow(e, players.bySleeperId(sport, e.playerId())
                .map(p -> Map.of(e.playerId(), p)).orElse(Map.of()));
    }

    /** Mutable map: position, proTeam, appliesThroughWeek and addedBy are all legitimately null. */
    private Map<String, Object> conductEntryRow(LeagueConductRepository.Entry e, Map<String, Player> playersById) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", e.id());
        m.put("playerId", e.playerId());
        Player p = playersById.get(e.playerId());
        m.put("playerName", p == null ? "Unknown player" : p.name());
        m.put("position", p == null ? null : p.primary().name());
        m.put("proTeam", p == null ? null : p.team());
        m.put("reason", e.reason());
        m.put("appliesFromWeek", e.appliesFromWeek());
        m.put("appliesThroughWeek", e.appliesThroughWeek());
        m.put("addedBy", e.addedByManagerId() == null ? null : managers.displayName(e.addedByManagerId()).orElse(null));
        m.put("createdAt", e.createdAt().toString());
        return m;
    }

    private static Map<String, Object> body(SeasonSuperlativesService.Result r) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("available", r.available());
        out.put("reason", r.reason());
        out.put("season", r.season());
        out.put("requestedSeason", r.requestedSeason());
        out.put("sport", r.sport().code());
        out.put("throughWeek", r.throughWeek());
        out.put("weeksScored", r.weeksScored());
        out.put("regularSeasonEnd", r.regularSeasonEnd());
        out.put("early", r.early());
        out.put("earlyThresholdWeeks", r.earlyThresholdWeeks());
        out.put("closeGameMargin", r.closeGameMargin());
        out.put("suspensionWeeksObserved", r.suspensionWeeksObserved());
        out.put("commissionerListAvailable", r.commissionerListAvailable());
        out.put("leagueSleeperId", r.leagueSleeperId());
        List<Map<String, Object>> scoreSources = new ArrayList<>();
        for (SeasonSuperlativesService.WeekSource w : r.scoreSources()) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("week", w.week());
            m.put("source", w.source().name());
            scoreSources.add(m);
        }
        out.put("scoreSources", scoreSources);
        List<Map<String, Object>> superlatives = new ArrayList<>();
        for (SeasonSuperlativesService.Superlative s : r.superlatives()) {
            superlatives.add(superlativeRow(s));
        }
        out.put("superlatives", superlatives);
        return out;
    }

    private static Map<String, Object> superlativeRow(SeasonSuperlativesService.Superlative s) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("kind", s.kind().name());
        m.put("available", s.available());
        m.put("reason", s.reason());
        m.put("early", s.early());
        m.put("value", s.value());
        m.put("unit", s.unit());
        List<Map<String, Object>> holders = new ArrayList<>();
        for (SeasonSuperlativesService.Holder h : s.holders()) holders.add(holderRow(h));
        m.put("holders", holders);
        m.put("emptyReason", s.emptyReason());
        List<Map<String, Object>> detail = new ArrayList<>();
        for (SeasonSuperlativesService.DetailRow d : s.detail()) detail.add(detailRow(d));
        m.put("detail", detail);
        m.put("coverage", s.coverage() == null ? null : coverageRow(s.coverage()));
        List<Map<String, Object>> playerHolders = new ArrayList<>();
        for (SeasonSuperlativesService.PlayerHolder ph : s.playerHolders()) playerHolders.add(playerHolderRow(ph));
        m.put("playerHolders", playerHolders);
        // Spec 010 (plan amendment 6 / R1): this controller copies fields by hand, so a new record field
        // is silently absent from the wire until it is added here.
        List<Map<String, Object>> standings = new ArrayList<>();
        for (SeasonSuperlativesService.Standing st : s.standings()) standings.add(standingRow(st));
        m.put("standings", standings);
        List<Map<String, Object>> playerStandings = new ArrayList<>();
        for (SeasonSuperlativesService.PlayerStanding ps : s.playerStandings()) playerStandings.add(playerStandingRow(ps));
        m.put("playerStandings", playerStandings);
        // Spec 040: hand-copied like the rest; mutable maps because position and note are nullable.
        List<Map<String, Object>> contributions = new ArrayList<>();
        for (SeasonSuperlativesService.PlayerContribution pc : s.playerContributions()) {
            Map<String, Object> c = new LinkedHashMap<>();
            c.put("rank", pc.rank());
            c.put("playerId", pc.playerId());
            c.put("playerName", pc.playerName());
            c.put("position", pc.position());
            c.put("team", holderRow(pc.team()));
            c.put("value", pc.value());
            c.put("note", pc.note());
            contributions.add(c);
        }
        m.put("playerContributions", contributions);
        // Spec 051: present on EVERY superlative, null for all but an available TRENDING_TONY, so the web
        // type can be non-optional. judgingSinceAt is an ISO instant; the browser picks the local date.
        m.put("trendingCoverage", s.trendingCoverage() == null ? null : trendingCoverageRow(s.trendingCoverage()));
        return m;
    }

    private static Map<String, Object> trendingCoverageRow(SeasonSuperlativesService.TrendingCoverage c) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("judgingSinceAt", c.judgingSinceAt() == null ? null : c.judgingSinceAt().toInstant().toString());
        m.put("judged", c.judged());
        m.put("notJudged", c.notJudged());
        m.put("totalPickups", c.totalPickups());
        return m;
    }

    /** LinkedHashMap, not Map.of: rank, value, note and missingReason are legitimately null on some rows. */
    private static Map<String, Object> standingRow(SeasonSuperlativesService.Standing st) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("rank", st.rank());
        m.put("team", holderRow(st.team()));
        m.put("value", st.value());
        m.put("note", st.note());
        m.put("hasValue", st.hasValue());
        m.put("missingReason", st.missingReason());
        return m;
    }

    /** JABARI_SMITH_JR only; {@code position} and {@code team} are nullable (a free agent has no team). */
    private static Map<String, Object> playerStandingRow(SeasonSuperlativesService.PlayerStanding ps) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("rank", ps.rank());
        m.put("playerId", ps.playerId());
        m.put("playerName", ps.playerName());
        m.put("position", ps.position());
        m.put("team", ps.team());
        m.put("adds", ps.adds());
        m.put("distinctTeams", ps.distinctTeams());
        return m;
    }

    /** JABARI_SMITH_JR only (US7); {@code []} for every other kind. {@code team} is nullable: a free agent has none. */
    private static Map<String, Object> playerHolderRow(SeasonSuperlativesService.PlayerHolder ph) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("playerId", ph.playerId());
        m.put("playerName", ph.playerName());
        m.put("position", ph.position());
        m.put("team", ph.team());
        m.put("adds", ph.adds());
        m.put("distinctTeams", ph.distinctTeams());
        return m;
    }

    private static Map<String, Object> holderRow(SeasonSuperlativesService.Holder h) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("rosterId", h.rosterId());
        m.put("managerId", h.managerId());
        m.put("teamName", h.teamName());
        m.put("username", h.username());
        m.put("avatarId", h.avatarId());
        return m;
    }

    private static Map<String, Object> coverageRow(SeasonSuperlativesService.Coverage c) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("weeksCovered", c.weeksCovered());
        m.put("weeksExcluded", c.weeksExcluded());
        m.put("reasons", c.reasons());
        return m;
    }

    /**
     * One shape per {@code type} discriminator (contracts/superlatives-api.md's
     * detail table). Only {@code WEEK_SCORE} and {@code GAME} are ever produced
     * by this pass (US1); the other branches exist so the shape is ready for
     * the phases that wire {@code LUCK}/{@code BENCH_TOTAL}/{@code PICKUP}/
     * {@code ABSENCE}/{@code CONDUCT} in.
     */
    private static Map<String, Object> detailRow(SeasonSuperlativesService.DetailRow d) {
        Map<String, Object> m = new LinkedHashMap<>();
        switch (d) {
            case SeasonSuperlativesService.WeekScoreDetail w -> {
                m.put("type", "WEEK_SCORE");
                m.put("week", w.week());
                m.put("rosterId", w.rosterId());
                m.put("points", w.points());
            }
            case SeasonSuperlativesService.GameDetail g -> {
                m.put("type", "GAME");
                m.put("week", g.week());
                m.put("rosterId", g.rosterId());
                m.put("opponentRosterId", g.opponentRosterId());
                m.put("opponentTeamName", g.opponentTeamName());
                m.put("points", g.points());
                m.put("opponentPoints", g.opponentPoints());
                m.put("margin", g.margin());
            }
            case SeasonSuperlativesService.LuckDetail l -> {
                m.put("type", "LUCK");
                m.put("rosterId", l.rosterId());
                m.put("actualWins", l.actualWins());
                m.put("expectedWins", l.expectedWins());
                m.put("winsAboveExpected", l.winsAboveExpected());
                m.put("swingWeeks", l.swingWeeks());
                m.put("fromWeek", l.fromWeek());
                m.put("throughWeek", l.throughWeek());
                m.put("reading", l.reading());
            }
            case SeasonSuperlativesService.BenchTotalDetail b -> {
                m.put("type", "BENCH_TOTAL");
                m.put("rosterId", b.rosterId());
                m.put("pointsLeft", b.pointsLeft());
                m.put("weeksCounted", b.weeksCounted());
                m.put("fromWeek", b.fromWeek());
                m.put("throughWeek", b.throughWeek());
                Map<String, Object> biggest = null;
                if (b.biggestWeek() != null) {
                    biggest = new LinkedHashMap<>();
                    biggest.put("week", b.biggestWeek().week());
                    biggest.put("pointsLeft", b.biggestWeek().pointsLeft());
            }
            m.put("biggestWeek", biggest);
            }
            case SeasonSuperlativesService.PickupDetail p -> {
                m.put("type", "PICKUP");
                m.put("playerId", p.playerId());
                m.put("playerName", p.playerName());
                m.put("position", p.position());
                m.put("rosterId", p.rosterId());
                m.put("addedWeek", p.addedWeek());
                m.put("addType", p.addType());
                m.put("startedWeeks", p.startedWeeks());
                m.put("points", p.points());
            }
            case SeasonSuperlativesService.AbsenceDetail a -> {
                m.put("type", "ABSENCE");
                m.put("playerId", a.playerId());
                m.put("playerName", a.playerName());
                m.put("position", a.position());
                m.put("rosterId", a.rosterId());
                m.put("weeksMissed", a.weeksMissed());
                m.put("gamesMissed", a.gamesMissed());
                m.put("pointsPerGame", a.pointsPerGame());
                m.put("estimatedPointsLost", a.estimatedPointsLost());
                m.put("estimated", a.estimated());
            }
            case SeasonSuperlativesService.ConductDetail c -> {
                m.put("type", "CONDUCT");
                m.put("playerId", c.playerId());
                m.put("playerName", c.playerName());
                m.put("rosterId", c.rosterId());
                m.put("source", c.source());
                m.put("weeks", c.weeks());
                m.put("reason", c.reason());
            }
            case SeasonSuperlativesService.AddDetail a -> {
                m.put("type", "ADD");
                m.put("playerId", a.playerId());
                m.put("week", a.week());
                m.put("rosterId", a.rosterId());
                m.put("teamName", a.teamName());
                m.put("avatarId", a.avatarId());
                m.put("addType", a.addType());
                m.put("faabBid", a.faabBid());
            }
            case SeasonSuperlativesService.TrendingPickupDetail t -> {
                // Spec 051: position is nullable, so this map is never Map.of.
                m.put("type", "TRENDING_PICKUP");
                m.put("playerId", t.playerId());
                m.put("playerName", t.playerName());
                m.put("position", t.position());
                m.put("rosterId", t.rosterId());
                m.put("week", t.week());
                m.put("addType", t.addType());
                m.put("trendingRank", t.trendingRank());
                m.put("addCount", t.addCount());
                m.put("snapshotAt", t.snapshotAt() == null ? null : t.snapshotAt().toInstant().toString());
            }
            case SeasonSuperlativesService.StreakDetail k -> {
                m.put("type", "STREAK");
                m.put("rosterId", k.rosterId());
                m.put("runType", k.runType());
                m.put("length", k.length());
                m.put("fromWeek", k.fromWeek());
                m.put("throughWeek", k.throughWeek());
                m.put("active", k.active());
                m.put("throughWeekFinal", k.throughWeekFinal());
            }
            case SeasonSuperlativesService.SpreadDetail sp -> {
                m.put("type", "SPREAD");
                m.put("rosterId", sp.rosterId());
                m.put("weeks", sp.weeks());
                m.put("mean", sp.mean());
                m.put("sd", sp.sd());
                m.put("cvPct", sp.cvPct());
                m.put("rawCvPct", sp.rawCvPct());
            }
            case SeasonSuperlativesService.DeadSlotTotalDetail ds -> {
                m.put("type", "DEAD_SLOTS");
                m.put("rosterId", ds.rosterId());
                m.put("slots", ds.slots());
                m.put("weeksWithDeadSlot", ds.weeksWithDeadSlot());
                m.put("byReason", ds.byReason() == null ? null : new LinkedHashMap<>(ds.byReason()));
                m.put("unjudged", ds.unjudged());
            }
            case SeasonSuperlativesService.TradeBalanceDetail tb -> {
                m.put("type", "TRADE_BALANCE");
                m.put("rosterId", tb.rosterId());
                m.put("balance", tb.balance());
                m.put("tradesCounted", tb.tradesCounted());
                List<Map<String, Object>> notCounted = new ArrayList<>();
                if (tb.notCounted() != null) {
                    for (SeasonSuperlativesService.NotCountedTrade n : tb.notCounted()) {
                        Map<String, Object> nm = new LinkedHashMap<>();
                        nm.put("txId", n.txId());
                        nm.put("week", n.week());
                        nm.put("why", n.why());
                        notCounted.add(nm);
                    }
                }
                m.put("notCounted", notCounted);
            }
        }
        return m;
    }
}
