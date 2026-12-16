package com.ballknowers.draftsim.store;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.time.LocalDate;
import java.util.List;

/**
 * Locks a roster's owner entered by hand (spec 081 lock-entry, V54). One row per (league, week, roster,
 * player); a second save replaces the first. {@code entered_at} is stamped by the database, so no timestamp
 * is bound from Java.
 */
@Repository
public class EnteredLockRepository {

    public record Row(int week, int rosterId, String playerId, LocalDate gameDate) {}

    private final JdbcClient db;

    public EnteredLockRepository(JdbcClient db) {
        this.db = db;
    }

    /** One roster's entered locks across the season. */
    public List<Row> forRoster(long leagueId, int rosterId) {
        return db.sql("""
                select week, roster_id, player_id, game_date
                from entered_lock where league_id = ? and roster_id = ?
                order by week, player_id
                """)
                .params(leagueId, rosterId)
                .query((rs, i) -> new Row(rs.getInt(1), rs.getInt(2), rs.getString(3), rs.getDate(4).toLocalDate()))
                .list();
    }

    public void upsert(long leagueId, int week, int rosterId, String playerId, LocalDate gameDate, String enteredBy) {
        db.sql("""
                insert into entered_lock (league_id, week, roster_id, player_id, game_date, entered_by)
                values (?, ?, ?, ?, ?, ?)
                on conflict (league_id, week, roster_id, player_id)
                do update set game_date = excluded.game_date, entered_by = excluded.entered_by, entered_at = now()
                """)
                .params(leagueId, week, rosterId, playerId, java.sql.Date.valueOf(gameDate), enteredBy)
                .update();
    }

    /** Idempotent: clearing a lock that was never entered is not an error. */
    public int delete(long leagueId, int week, int rosterId, String playerId) {
        return db.sql("delete from entered_lock where league_id = ? and week = ? and roster_id = ? and player_id = ?")
                .params(leagueId, week, rosterId, playerId)
                .update();
    }
}
