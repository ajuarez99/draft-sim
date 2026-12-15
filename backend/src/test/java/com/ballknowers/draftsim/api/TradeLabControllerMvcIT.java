package com.ballknowers.draftsim.api;

import com.ballknowers.draftsim.store.LeagueMemberRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.List;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Spec 081: the real HTTP surface of the trade lab, through the app's own ObjectMapper, the real scoping and
 * the real SQL. Seeds a throwaway in-season football league (season 2096): me (roster 1) with a1 (started, 10)
 * and a2 (bench, 5); the partner (roster 2) with b1 (started, 30) and b2 (not in any breakdown). SKIPS when the
 * local Postgres is unreachable, so the caller must read the skip count.
 */
@SpringBootTest
@AutoConfigureMockMvc
class TradeLabControllerMvcIT {

    private static final String JDBC_URL = "jdbc:postgresql://localhost:5433/draftsim";
    private static final String USER = "draftsim";
    private static final String PASSWORD = "draftsim";

    private static final int SEASON = 2096;
    private static final String LEAGUE = "it-081-league";
    private static final String ME = "it-081-me";
    private static final String PARTNER = "it-081-partner";
    private static final String STRANGER = "it-081-stranger";

    @BeforeAll
    static void requiresLocalPostgres() {
        boolean reachable;
        try (Connection c = DriverManager.getConnection(JDBC_URL, USER, PASSWORD)) {
            reachable = true;
        } catch (SQLException e) {
            reachable = false;
        }
        Assumptions.assumeTrue(reachable, "no local Postgres reachable at " + JDBC_URL + " -- skipping trade-lab IT");
    }

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private LeagueMemberRepository leagueMembers;

    @BeforeEach
    void setUp() {
        tearDown();
        long me = jdbc.queryForObject(
                "insert into manager (sleeper_user_id, display_name) values (?, ?) returning id", Long.class, ME, "it-me");
        long partner = jdbc.queryForObject(
                "insert into manager (sleeper_user_id, display_name) values (?, ?) returning id", Long.class, PARTNER, "it-partner");
        jdbc.update("insert into manager (sleeper_user_id, display_name) values (?, ?)", STRANGER, "it-stranger");
        long league = jdbc.queryForObject("""
                insert into league (sport, season, sleeper_id, name, total_rosters, status)
                values ('nfl', ?, ?, 'IT trade lab', 2, 'in_season') returning id
                """, Long.class, SEASON, LEAGUE);
        leagueMembers.upsert(league, me, false, "Me Team");
        leagueMembers.upsert(league, partner, false, "Partner Team");
        jdbc.update("insert into roster_season (league_id, manager_id, roster_id, players, players_fetched_at) "
                + "values (?, ?, 1, ?::text[], now())", league, me, "{a1,a2}");
        jdbc.update("insert into roster_season (league_id, manager_id, roster_id, players, players_fetched_at) "
                + "values (?, ?, 2, ?::text[], now())", league, partner, "{b1,b2}");
        jdbc.update("""
                insert into roster_week_points (league_id, season, week, roster_id, starters_points, players_points, starters)
                values (?, ?, 1, 1, 10, '{"a1": 10.0, "a2": 5.0}'::jsonb, '["a1"]'::jsonb)
                """, league, SEASON);
        jdbc.update("""
                insert into roster_week_points (league_id, season, week, roster_id, starters_points, players_points, starters)
                values (?, ?, 1, 2, 30, '{"b1": 30.0}'::jsonb, '["b1"]'::jsonb)
                """, league, SEASON);
    }

    @AfterEach
    void tearDown() {
        jdbc.update("delete from league where sleeper_id = ?", LEAGUE);
        jdbc.update("delete from manager where sleeper_user_id like 'it-081-%'");
    }

    @Test
    void bothRoutesAre404WithNoIdentityBlankIdentityAndAStranger() throws Exception {
        for (String path : List.of("trade-lab/rosters", "trade-lab?partner=2&give=a1&get=b1", "trade-lab")) {
            mvc.perform(get("/api/leagues/" + LEAGUE + "/" + path)).andExpect(status().isNotFound());
            mvc.perform(get("/api/leagues/" + LEAGUE + "/" + path).header("X-Sleeper-User", ""))
                    .andExpect(status().isNotFound());
            mvc.perform(get("/api/leagues/" + LEAGUE + "/" + path).header("X-Sleeper-User", "   "))
                    .andExpect(status().isNotFound());
            mvc.perform(get("/api/leagues/" + LEAGUE + "/" + path).header("X-Sleeper-User", STRANGER))
                    .andExpect(status().isNotFound());
        }
    }

    @Test
    void rostersListsEveryTeamAndMyRoster() throws Exception {
        mvc.perform(get("/api/leagues/" + LEAGUE + "/trade-lab/rosters").header("X-Sleeper-User", ME))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.available").value(true))
                .andExpect(jsonPath("$.reason").hasJsonPath())
                .andExpect(jsonPath("$.reason").value((Object) null))
                .andExpect(jsonPath("$.sport").value("nfl"))
                .andExpect(jsonPath("$.season").value(SEASON))
                .andExpect(jsonPath("$.myRosterId").value(1))
                .andExpect(jsonPath("$.teams.length()").value(2))
                .andExpect(jsonPath("$.teams[0].rosterId").value(1))
                .andExpect(jsonPath("$.teams[0].players.length()").value(2))
                .andExpect(jsonPath("$.teams[1].players[0].playerId").value("b1"));
    }

    @Test
    void badRequestsAre400WithAnErrorMessage() throws Exception {
        String base = "/api/leagues/" + LEAGUE + "/trade-lab";
        for (String q : List.of(
                "?partner=2&give=b1&get=b2",          // give is not on my roster
                "?partner=2&give=a1&get=a2",          // get is not on the partner's roster
                "?partner=2&give=&get=b1",            // empty list
                "?partner=2&give=a1",                 // missing list
                "?partner=2&give=a1,a1&get=b1",       // duplicate id
                "?partner=1&give=a1&get=b1",          // partner is me
                "?partner=9&give=a1&get=b1",          // unknown partner
                "?give=a1&get=b1",                    // no partner
                "?partner=x&give=a1&get=b1")) {       // not a roster id
            mvc.perform(get(base + q).header("X-Sleeper-User", ME))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").isString());
        }
    }

    @Test
    void aTradeReturnsEveryCellInTheContractShapeWithNullsSerialised() throws Exception {
        mvc.perform(get("/api/leagues/" + LEAGUE + "/trade-lab?partner=2&give=a1&get=b1,b2").header("X-Sleeper-User", ME))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.available").value(true))
                .andExpect(jsonPath("$.throughWeek").value(1))
                .andExpect(jsonPath("$.weeksCounted").value(1))
                .andExpect(jsonPath("$.weeksSkipped.length()").value(0))
                .andExpect(jsonPath("$.spotsLost").value(1))
                .andExpect(jsonPath("$.lockInLeague").value(false))
                .andExpect(jsonPath("$.weeks[0].status").value("COUNTED"))
                .andExpect(jsonPath("$.weeks[0].give[0].points").value(10.0))
                .andExpect(jsonPath("$.weeks[0].give[0].lock").hasJsonPath())
                .andExpect(jsonPath("$.weeks[0].give[0].lock").value((Object) null))
                .andExpect(jsonPath("$.weeks[0].give[0].heldBy").value((Object) null))
                .andExpect(jsonPath("$.weeks[0].give[0].heldPoints").value((Object) null))
                .andExpect(jsonPath("$.weeks[0].get[0].points").value(30.0))
                .andExpect(jsonPath("$.weeks[0].get[1].flags[0]").value("FREE_AGENT"))
                .andExpect(jsonPath("$.weeks[0].missingPickups").value(1))
                .andExpect(jsonPath("$.weeks[0].giveTotal").value(10.0))
                .andExpect(jsonPath("$.weeks[0].getTotal").value(30.0))
                .andExpect(jsonPath("$.weeks[0].net").value(20.0))
                .andExpect(jsonPath("$.weeks[0].running").value(20.0))
                .andExpect(jsonPath("$.weeks[0].mine.scoreSource").value("FEED"))
                .andExpect(jsonPath("$.weeks[0].mine.officialTotal").value((Object) null))
                .andExpect(jsonPath("$.weeks[0].scoreMismatch").value(false))
                .andExpect(jsonPath("$.weeks[0].lockData").value("NONE"))
                .andExpect(jsonPath("$.total").value(20.0))
                .andExpect(jsonPath("$.direction").value("GAINED"))
                .andExpect(jsonPath("$.getPointsWhileNotStarted").value(0.0))
                .andExpect(jsonPath("$.caveats").isArray());
    }

    @Test
    void aCompleteSeasonAnswersUnavailableOnBothRoutes() throws Exception {
        jdbc.update("update league set status = 'complete' where sleeper_id = ?", LEAGUE);
        mvc.perform(get("/api/leagues/" + LEAGUE + "/trade-lab/rosters").header("X-Sleeper-User", ME))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.available").value(false))
                .andExpect(jsonPath("$.reason").isString());
        // Availability is decided before validation: even a malformed request reads "unavailable", not 400.
        mvc.perform(get("/api/leagues/" + LEAGUE + "/trade-lab").header("X-Sleeper-User", ME))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.available").value(false));
    }
}
