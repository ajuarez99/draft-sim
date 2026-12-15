package com.ballknowers.draftsim.api;

import com.ballknowers.draftsim.engine.TradeLab;
import com.ballknowers.draftsim.engine.TradeLabService;
import com.ballknowers.draftsim.store.LeagueMembership;
import com.ballknowers.draftsim.store.LeagueRepository;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Trade lab (specs/081-trade-lab; contracts/trade-lab-api.md). Scoped like every league route: no identity,
 * or an identity not in the league, is the same 404 as a league that does not exist. The order is fixed:
 * visibility (404), then availability (200 with {@code available: false}), then validation (400), so the
 * query parameters are optional at binding and a stranger never learns which of them were wrong.
 *
 * <p>Bodies are built by hand with mutable maps: {@code myRosterId}, {@code lock}, {@code heldBy},
 * {@code heldPoints}, {@code reason} and a MISSING week's totals are legitimately null, which
 * {@code Map.of} would refuse.
 */
@RestController
@RequestMapping("/api")
public class TradeLabController {

    private final TradeLabService tradeLab;
    private final LeagueMembership membership;

    public TradeLabController(TradeLabService tradeLab, LeagueMembership membership) {
        this.tradeLab = tradeLab;
        this.membership = membership;
    }

    @GetMapping("/leagues/{sleeperId}/trade-lab/rosters")
    public ResponseEntity<Map<String, Object>> rosters(@PathVariable String sleeperId,
                                                       @RequestHeader(value = "X-Sleeper-User", required = false) String sleeperUserId) {
        Optional<LeagueRepository.LeagueRow> league = membership.visibleLeague(sleeperId, sleeperUserId);
        if (league.isEmpty()) return ResponseEntity.notFound().build();
        TradeLabService.Rosters r = tradeLab.rosters(league.get(), sleeperUserId);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("available", r.available());
        out.put("reason", r.reason());
        out.put("season", r.season());
        out.put("sport", r.sport().code());
        out.put("myRosterId", r.myRosterId());
        out.put("rostersAsOf", r.rostersAsOf() == null ? null : r.rostersAsOf().toInstant().toString());
        List<Map<String, Object>> teams = new ArrayList<>();
        for (TradeLabService.Team t : r.teams()) {
            Map<String, Object> team = new LinkedHashMap<>();
            team.put("rosterId", t.rosterId());
            team.put("teamName", t.teamName());
            team.put("avatarId", t.avatarId());
            List<Map<String, Object>> ps = new ArrayList<>();
            for (TradeLabService.PlayerRef p : t.players()) {
                Map<String, Object> pm = new LinkedHashMap<>();
                pm.put("playerId", p.playerId());
                pm.put("name", p.name());
                pm.put("position", p.position());
                pm.put("team", p.team());
                ps.add(pm);
            }
            team.put("players", ps);
            teams.add(team);
        }
        out.put("teams", teams);
        return ResponseEntity.ok(out);
    }

    @GetMapping("/leagues/{sleeperId}/trade-lab")
    public ResponseEntity<Map<String, Object>> tradeLab(@PathVariable String sleeperId,
                                                        @RequestParam(value = "partner", required = false) String partner,
                                                        @RequestParam(value = "give", required = false) String give,
                                                        @RequestParam(value = "get", required = false) String get,
                                                        @RequestHeader(value = "X-Sleeper-User", required = false) String sleeperUserId) {
        Optional<LeagueRepository.LeagueRow> league = membership.visibleLeague(sleeperId, sleeperUserId);
        if (league.isEmpty()) return ResponseEntity.notFound().build();

        TradeLabService.Answer answer;
        try {
            answer = tradeLab.answer(league.get(), sleeperUserId, partner, ids(give), ids(get));
        } catch (TradeLabService.InvalidTrade bad) {
            Map<String, Object> err = new LinkedHashMap<>();
            err.put("error", bad.getMessage());
            return ResponseEntity.badRequest().body(err);
        }
        if (answer.unavailableReason() != null) {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("available", false);
            out.put("reason", answer.unavailableReason());
            return ResponseEntity.ok(out);
        }
        TradeLabService.Evaluation e = answer.evaluation();
        return ResponseEntity.ok(body(e));
    }

    /** Comma-separated ids; blank pieces are dropped, so "a,,b" and a missing parameter read as given. */
    private static List<String> ids(String csv) {
        List<String> out = new ArrayList<>();
        if (csv == null) return out;
        for (String part : csv.split(",")) {
            String t = part.trim();
            if (!t.isEmpty()) out.add(t);
        }
        return out;
    }

    private static Map<String, Object> body(TradeLabService.Evaluation e) {
        TradeLab.Result r = e.result();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("available", true);
        out.put("season", e.season());
        out.put("sport", e.sport().code());
        out.put("lockInLeague", e.lockInLeague());
        out.put("throughWeek", r.throughWeek());
        out.put("weeksCounted", r.weeksCounted());
        out.put("weeksSkipped", r.weeksSkipped());
        out.put("spotsLost", r.spotsLost());
        out.put("give", named(e.give()));
        out.put("get", named(e.get()));
        List<Map<String, Object>> weeks = new ArrayList<>();
        for (TradeLab.WeekRow w : r.weeks()) weeks.add(week(w, e));
        out.put("weeks", weeks);
        out.put("total", r.total());
        out.put("direction", r.direction() == null ? null : r.direction().name());
        out.put("getTotalCounted", r.getTotalCounted());
        out.put("getPointsWhileNotStarted", r.getPointsWhileNotStarted());
        out.put("caveats", e.caveats());
        return out;
    }

    private static List<Map<String, Object>> named(List<TradeLabService.NamedPlayer> ps) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (TradeLabService.NamedPlayer p : ps) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("playerId", p.playerId());
            m.put("name", p.name());
            out.add(m);
        }
        return out;
    }

    private static Map<String, Object> week(TradeLab.WeekRow w, TradeLabService.Evaluation e) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("week", w.week());
        m.put("status", w.status().name());
        m.put("missingReason", w.missingReason());
        List<Map<String, Object>> give = new ArrayList<>();
        for (TradeLab.Cell c : w.give()) give.add(cell(c, e));
        List<Map<String, Object>> get = new ArrayList<>();
        for (TradeLab.Cell c : w.get()) get.add(cell(c, e));
        m.put("give", give);
        m.put("get", get);
        List<Map<String, Object>> pickups = new ArrayList<>();
        for (TradeLab.Pickup p : w.pickups()) {
            Map<String, Object> pm = new LinkedHashMap<>();
            pm.put("playerId", p.playerId());
            pm.put("name", e.pickupNames().getOrDefault(p.playerId(), "Player " + p.playerId()));
            pm.put("points", p.points());
            pm.put("lock", lock(p.lock()));
            pickups.add(pm);
        }
        m.put("pickups", pickups);
        m.put("missingPickups", w.missingPickups());
        m.put("pickupsMade", w.pickupsMade());
        m.put("pickupsVisible", w.pickupsVisible());
        m.put("giveTotal", w.giveTotal());
        m.put("getTotal", w.getTotal());
        m.put("net", w.net());
        m.put("running", w.running());
        m.put("lockData", w.lockData().name());
        m.put("lockDataReason", w.lockDataReason());
        m.put("mine", score(w.mine(), e));
        m.put("partner", score(w.partner(), e));
        m.put("scoreMismatch", w.scoreMismatch());
        return m;
    }

    private static Map<String, Object> score(TradeLab.TeamScore s, TradeLabService.Evaluation e) {
        if (s == null) return null;
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("rosterId", s.rosterId());
        m.put("teamName", e.teamNames().getOrDefault(s.rosterId(), "Roster " + s.rosterId()));
        m.put("feedTotal", s.feedTotal());
        m.put("officialTotal", s.officialTotal());
        m.put("scoreSource", s.scoreSource().name());
        return m;
    }

    private static Map<String, Object> cell(TradeLab.Cell c, TradeLabService.Evaluation e) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("playerId", c.playerId());
        m.put("points", c.points());
        m.put("heldPoints", c.heldPoints());
        List<String> flags = new ArrayList<>();
        for (TradeLab.Flag f : c.flags()) flags.add(f.name());
        m.put("flags", flags);
        if (c.heldByRosterId() == null) {
            m.put("heldBy", null);
        } else {
            Map<String, Object> hb = new LinkedHashMap<>();
            hb.put("rosterId", c.heldByRosterId());
            hb.put("teamName", e.teamNames().getOrDefault(c.heldByRosterId(), "Roster " + c.heldByRosterId()));
            m.put("heldBy", hb);
        }
        m.put("gamesPlayed", c.gamesPlayed());
        m.put("lock", lock(c.lock()));
        return m;
    }

    /** null, or {gameDate: string|null, lastGamePoints}; shared by give/get cells and pickups. */
    private static Map<String, Object> lock(TradeLab.LockInfo l) {
        if (l == null) return null;
        Map<String, Object> lk = new LinkedHashMap<>();
        lk.put("gameDate", l.gameDate() == null ? null : l.gameDate().toString());  // api.ts: string | null
        lk.put("lastGamePoints", l.lastGamePoints());
        return lk;
    }
}
