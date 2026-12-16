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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Spec 081 lock entry: PUT / DELETE /trade-lab/locks and what GET /trade-lab then reports, against the real
 * scoping and the real SQL. Seeds a throwaway NBA lock-in league (season 2094): me (roster 1) with a1 (started,
 * credited 10.0 = his last game, two games that week: 25.0 on 11/23 and 10.0 on 11/28) and a2 (bench); the
 * partner (roster 2) with b1 (started, 30.0, also two games). {@code norost} is a member with no roster.
 * SKIPS when the local Postgres is unreachable, so the caller must read the skip count.
 */
@SpringBootTest
@AutoConfigureMockMvc
class EnteredLockMvcIT {

    private static final String JDBC_URL = "jdbc:postgresql://localhost:5433/draftsim";
    private static final String USER = "draftsim";
    private static final String PASSWORD = "draftsim";

    private static final int SEASON = 2094;
    private static final String LEAGUE = "it-081l-league";
    private static final String ME = "it-081l-me";
    private static final String PARTNER = "it-081l-partner";
    private static final String NOROSTER = "it-081l-norost";
    private static final String STRANGER = "it-081l-stranger";

    private static final String LOCKS = "/api/leagues/" + LEAGUE + "/trade-lab/locks";
    private static final String LAB = "/api/leagues/" + LEAGUE + "/trade-lab?partner=2&give=a1&get=b1";

    @BeforeAll
    static void requiresLocalPostgres() {
        boolean reachable;
        try (Connection c = DriverManager.getConnection(JDBC_URL, USER, PASSWORD)) {
            reachable = true;
        } catch (SQLException e) {
            reachable = false;
        }
        Assumptions.assumeTrue(reachable, "no local Postgres reachable at " + JDBC_URL + " -- skipping entered-lock IT");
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
        long norost = jdbc.queryForObject(
                "insert into manager (sleeper_user_id, display_name) values (?, ?) returning id", Long.class, NOROSTER, "it-norost");
        jdbc.update("insert into manager (sleeper_user_id, display_name) values (?, ?)", STRANGER, "it-stranger");
        long league = jdbc.queryForObject("""
                insert into league (sport, season, sleeper_id, name, total_rosters, status, scoring_json, settings_json)
                values ('nba', ?, ?, 'IT lock entry', 2, 'in_season', '{"pts": 1.0}'::jsonb, '{"game_mode": 1}'::jsonb)
                returning id
                """, Long.class, SEASON, LEAGUE);
        leagueMembers.upsert(league, me, false, "Me Team");
        leagueMembers.upsert(league, partner, false, "Partner Team");
        leagueMembers.upsert(league, norost, false, "No Roster Team");
        jdbc.update("insert into roster_season (league_id, manager_id, roster_id, players, players_fetched_at) "
                + "values (?, ?, 1, ?::text[], now())", league, me, "{a1,a2}");
        jdbc.update("insert into roster_season (league_id, manager_id, roster_id, players, players_fetched_at) "
                + "values (?, ?, 2, ?::text[], now())", league, partner, "{b1}");
        jdbc.update("""
                insert into roster_week_points (league_id, season, week, roster_id, starters_points, players_points, starters)
                values (?, ?, 1, 1, 10, '{"a1": 10.0, "a2": 5.0}'::jsonb, '["a1"]'::jsonb)
                """, league, SEASON);
        jdbc.update("""
                insert into roster_week_points (league_id, season, week, roster_id, starters_points, players_points, starters)
                values (?, ?, 1, 2, 30, '{"b1": 30.0}'::jsonb, '["b1"]'::jsonb)
                """, league, SEASON);

        game("TEAM_AAA", "t1", "2094-11-23", "BBB", "{\"pts\": 100}");
        game("TEAM_BBB", "t1", "2094-11-23", "AAA", "{\"pts\": 90}");
        game("a1", "a1g1", "2094-11-23", "BBB", "{\"sp\": 1800, \"pts\": 25}");
        game("a1", "a1g2", "2094-11-28", "BBB", "{\"sp\": 1800, \"pts\": 10}");
        game("b1", "b1g1", "2094-11-23", "AAA", "{\"sp\": 1800, \"pts\": 40}");
        game("b1", "b1g2", "2094-11-28", "AAA", "{\"sp\": 1800, \"pts\": 30}");
    }

    private void game(String player, String gameId, String date, String opponent, String stats) {
        jdbc.update("insert into player_game (sport, season, week, sleeper_player_id, game_id, game_date, opponent, stats) "
                + "values ('nba', ?, 1, ?, ?, ?::date, ?, ?::jsonb)", SEASON, player, gameId, date, opponent, stats);
    }

    @AfterEach
    void tearDown() {
        jdbc.update("delete from player_game where sport = 'nba' and season = ?", SEASON);
        jdbc.update("delete from league where sleeper_id = ?", LEAGUE);   // cascades entered_lock
        jdbc.update("delete from manager where sleeper_user_id like 'it-081l-%'");
    }

    private static String body(Object week, String player, String date) {
        return "{\"week\": " + week + ", \"playerId\": " + (player == null ? "null" : "\"" + player + "\"")
                + ", \"gameDate\": " + (date == null ? "null" : "\"" + date + "\"") + "}";
    }

    private int entered() {
        return jdbc.queryForObject("select count(*) from entered_lock where league_id = "
                + "(select id from league where sleeper_id = ?)", Integer.class, LEAGUE);
    }

    @Test
    void bothWritesAre404WithNoIdentityBlankIdentityAndAStrangerAndNothingIsWritten() throws Exception {
        for (String who : new String[] {null, "", "   ", STRANGER}) {
            var p = put(LOCKS).contentType("application/json").content(body(1, "a1", "2094-11-23"));
            var d = delete(LOCKS + "?week=1&playerId=a1");
            if (who != null) {
                p = p.header("X-Sleeper-User", who);
                d = d.header("X-Sleeper-User", who);
            }
            mvc.perform(p).andExpect(status().isNotFound());
            mvc.perform(d).andExpect(status().isNotFound());
        }
        // Junk from a stranger is the scoping 404, not a binding 400.
        mvc.perform(put(LOCKS).contentType("application/json").content("not json").header("X-Sleeper-User", STRANGER))
                .andExpect(status().isNotFound());
        assertEquals(0, entered());
    }

    @Test
    void badRequestsAre400WithAMessageAndWriteNothing() throws Exception {
        List<String> bad = List.of(
                body(1, "a1", "11/23/2094"),          // not an ISO date
                body(1, "a1", "2094-11-24"),          // a date that is none of his games
                body(1, "a1", "  "),                  // blank date
                body(1, "a1", null),                  // missing date
                body(9, "a1", "2094-11-23"),          // a week the lab does not cover
                body("null", "a1", "2094-11-23"),     // no week
                body(1, "b1", "2094-11-23"),          // the partner's player is not on MY roster
                body(1, null, "2094-11-23"),          // no player
                "null",                               // the JSON literal null (CR-02): 400, not 500
                "[1, 2]", "42", "\"text\"",          // JSON that is not an object
                "");                                  // no body
        for (String b : bad) {
            mvc.perform(put(LOCKS).contentType("application/json").content(b).header("X-Sleeper-User", ME))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").isString());
        }
        mvc.perform(delete(LOCKS + "?week=1").header("X-Sleeper-User", ME)).andExpect(status().isBadRequest());
        mvc.perform(delete(LOCKS + "?playerId=a1").header("X-Sleeper-User", ME)).andExpect(status().isBadRequest());
        assertEquals(0, entered());
    }

    @Test
    void aBenchPlayerHasNoLockToEnter() throws Exception {
        // a2 is on my roster but on the bench that week (CR-03): same refusal text, nothing written.
        mvc.perform(put(LOCKS).contentType("application/json").content(body(1, "a2", "2094-11-23"))
                        .header("X-Sleeper-User", ME))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Only a starter's lock can be entered."));
        assertEquals(0, entered());
    }

    @Test
    void anEntryWhoseGameNoLongerMatchesIsNamedInTheWeekAndTheFeedCreditStands() throws Exception {
        jdbc.update("insert into entered_lock (league_id, week, roster_id, player_id, game_date, entered_by) "
                + "select id, 1, 1, 'a1', date '2094-11-25', ? from league where sleeper_id = ?", ME, LEAGUE);
        mvc.perform(get(LAB).header("X-Sleeper-User", ME))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.weeks[0].give[0].points").value(10.0))
                .andExpect(jsonPath("$.weeks[0].give[0].entered").value(false))
                .andExpect(jsonPath("$.weeks[0].mine.correctedTotal").value((Object) null))
                .andExpect(jsonPath("$.weeks[0].enteredIgnored.length()").value(1))
                .andExpect(jsonPath("$.weeks[0].enteredIgnored[0].playerId").value("a1"))
                .andExpect(jsonPath("$.weeks[0].enteredIgnored[0].name").isString())
                .andExpect(jsonPath("$.weeks[0].enteredIgnored[0].gameDate").value("2094-11-25"))
                .andExpect(jsonPath("$.weeks[0].enteredElsewhere.length()").value(0));
    }

    @Test
    void aMemberWithNoRosterIs400OnBothWrites() throws Exception {
        mvc.perform(put(LOCKS).contentType("application/json").content(body(1, "a1", "2094-11-23"))
                        .header("X-Sleeper-User", NOROSTER))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("You don't have a roster in this league."));
        mvc.perform(delete(LOCKS + "?week=1&playerId=a1").header("X-Sleeper-User", NOROSTER))
                .andExpect(status().isBadRequest());
        assertEquals(0, entered());
    }

    @Test
    void thePartnerCannotEnterALockOnMyPlayerAndMyRosterIsNeverARequestParameter() throws Exception {
        mvc.perform(put(LOCKS + "?rosterId=1").contentType("application/json").content(body(1, "a1", "2094-11-23"))
                        .header("X-Sleeper-User", PARTNER))
                .andExpect(status().isBadRequest());
        assertEquals(0, entered());
    }

    @Test
    void anEnteredLockChangesMyCellAndTotalAndDeleteRestoresTheFeed() throws Exception {
        // Before: the feed credit is a1's last game (10.0), nothing entered, games offered to choose from.
        mvc.perform(get(LAB).header("X-Sleeper-User", ME))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.lockInLeague").value(true))
                .andExpect(jsonPath("$.weeks[0].give[0].points").value(10.0))
                .andExpect(jsonPath("$.weeks[0].give[0].entered").value(false))
                .andExpect(jsonPath("$.weeks[0].give[0].feedPoints").value((Object) null))
                .andExpect(jsonPath("$.weeks[0].give[0].games.length()").value(2))
                .andExpect(jsonPath("$.weeks[0].give[0].games[0].date").value("2094-11-23"))
                .andExpect(jsonPath("$.weeks[0].give[0].games[0].points").value(25.0))
                .andExpect(jsonPath("$.weeks[0].mine.correctedTotal").value((Object) null));

        mvc.perform(put(LOCKS).contentType("application/json").content(body(1, "a1", "2094-11-23"))
                        .header("X-Sleeper-User", ME))
                .andExpect(status().isNoContent());
        assertEquals(1, entered());

        mvc.perform(get(LAB).header("X-Sleeper-User", ME))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.weeks[0].give[0].points").value(25.0))
                .andExpect(jsonPath("$.weeks[0].give[0].entered").value(true))
                .andExpect(jsonPath("$.weeks[0].give[0].feedPoints").value(10.0))
                .andExpect(jsonPath("$.weeks[0].give[0].lock.gameDate").value("2094-11-23"))
                .andExpect(jsonPath("$.weeks[0].give[0].lock.lastGamePoints").value(10.0))
                .andExpect(jsonPath("$.weeks[0].giveTotal").value(25.0))
                .andExpect(jsonPath("$.weeks[0].mine.feedTotal").value(10.0))
                .andExpect(jsonPath("$.weeks[0].mine.correctedTotal").value(25.0))
                // The partner's cell is never corrected and offers no games.
                .andExpect(jsonPath("$.weeks[0].get[0].points").value(30.0))
                .andExpect(jsonPath("$.weeks[0].get[0].entered").value(false))
                .andExpect(jsonPath("$.weeks[0].get[0].feedPoints").value((Object) null))
                .andExpect(jsonPath("$.weeks[0].get[0].games").value((Object) null))
                .andExpect(jsonPath("$.weeks[0].partner.correctedTotal").value((Object) null));

        // A second save replaces the first; the last game means "not locked" but is still entered.
        mvc.perform(put(LOCKS).contentType("application/json").content(body(1, "a1", "2094-11-28"))
                        .header("X-Sleeper-User", ME))
                .andExpect(status().isNoContent());
        assertEquals(1, entered());
        mvc.perform(get(LAB).header("X-Sleeper-User", ME))
                .andExpect(jsonPath("$.weeks[0].give[0].points").value(10.0))
                .andExpect(jsonPath("$.weeks[0].give[0].entered").value(true))
                .andExpect(jsonPath("$.weeks[0].give[0].lock").value((Object) null));

        mvc.perform(delete(LOCKS + "?week=1&playerId=a1").header("X-Sleeper-User", ME))
                .andExpect(status().isNoContent());
        assertEquals(0, entered());
        mvc.perform(delete(LOCKS + "?week=1&playerId=a1").header("X-Sleeper-User", ME))
                .andExpect(status().isNoContent());   // idempotent
        mvc.perform(get(LAB).header("X-Sleeper-User", ME))
                .andExpect(jsonPath("$.weeks[0].give[0].points").value(10.0))
                .andExpect(jsonPath("$.weeks[0].give[0].entered").value(false))
                .andExpect(jsonPath("$.weeks[0].give[0].feedPoints").value((Object) null))
                .andExpect(jsonPath("$.weeks[0].mine.correctedTotal").value((Object) null));
    }

    @Test
    void anEntryIsReadOnlyForTheCallerWhoMadeItNotForThePartnersView() throws Exception {
        mvc.perform(put(LOCKS).contentType("application/json").content(body(1, "a1", "2094-11-23"))
                        .header("X-Sleeper-User", ME))
                .andExpect(status().isNoContent());
        // The partner builds the mirror trade: a1 is on the other side for him, and my entry corrects nothing.
        mvc.perform(get("/api/leagues/" + LEAGUE + "/trade-lab?partner=1&give=b1&get=a1").header("X-Sleeper-User", PARTNER))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.weeks[0].get[0].points").value(10.0))
                .andExpect(jsonPath("$.weeks[0].get[0].entered").value(false))
                .andExpect(jsonPath("$.weeks[0].get[0].games").value((Object) null))
                .andExpect(jsonPath("$.weeks[0].mine.correctedTotal").value((Object) null));
    }
}
