-- Spec 081 addendum (lock-entry): the game a manager says they locked, for one player in one past week, on
-- THEIR OWN roster. Sleeper's public matchups feed credits the wrong game often enough (measured 2026-12-15)
-- that the trade lab lets the roster's owner correct it. Read only by the trade lab; the matchups, awards and
-- power pages still read the feed. A re-ingest never touches this table.
--
-- game_date is the date of the game the owner says was credited (a player_game.game_date). The player's last
-- game that week means "not locked". entered_by is the Sleeper user id of the caller (text, like the
-- X-Sleeper-User header), not a manager row: the app owner has none.
create table entered_lock (
    league_id   bigint       not null references league(id) on delete cascade,
    week        int          not null check (week >= 1),
    roster_id   int          not null,
    player_id   text         not null,
    game_date   date         not null,
    entered_by  text         not null,
    entered_at  timestamptz  not null default now(),
    primary key (league_id, week, roster_id, player_id)
);
