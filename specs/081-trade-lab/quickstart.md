# Quickstart: verifying the trade lab (spec 081)

Prereqs: local Postgres on 5433 with the NBA 2026 league ingested (see `reference_local_pg_5433_restart` memory /
HANDOFF), backend `bootRun` from this worktree, `vite dev`.

1. `curl -H "X-Sleeper-User: <allan's id>" localhost:8080/api/leagues/<nba2026>/trade-lab/rosters` — `myRosterId`
   is Allan's roster; every team lists its current players.
2. Pick Shai (mine) and Embiid + Davion Mitchell (their roster), or the closest real 1-for-2 if rosters differ:
   `GET .../trade-lab?partner=<r>&give=<shai>&get=<embiid>,<mitchell>`.
3. SQL check (SC-001): for every final week, each cell equals
   `select players_points->>'<id>' from roster_week_points where league_id=? and season=2026 and week=?` on the holder.
4. SQL check (SC-002): for each week, the named pickup is the lowest-credited starter on Allan's roster whose most
   recent arrival was a WAIVER/FREE_AGENT add after opening day within 6 weeks.
5. `sum(net) == total`; direction matches sign.
6. Browser: `/leagues/<id>/trade-lab` — pick the trade, read the bottom line; flags visible on benched / other-team
   weeks; lock marker on a known provable lock; phone width (375px) table readable.
7. Errors: a get id from my own roster → 400; no header → 404.
