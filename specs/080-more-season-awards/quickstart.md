# Quickstart: validating spec 080

## Prerequisites

- Local Postgres on 5433 (db/user `draftsim`, trust). See memory reference_local_pg_5433_restart. As of
  2026-12-14 the cluster's files are gone and it must be recreated (T001). Put it in a durable directory.
- Backend from **this worktree** (`bootRun`). Check the classpath before trusting a preview: memory
  worktree_preview_serves_main_checkout.
- The four real league-seasons ingested (`POST /api/ingest/all/{id}`), with the player-games backfill run per
  league.

## Checks

1. `curl localhost:8080/api/leagues/{id}/superlatives`: 20 superlatives, and the last six are in contract
   order (contracts/superlatives-api-080.md).
2. For each new kind, `holders[*].rosterId` equals `standings` rank 1 (SC-001).
3. EMPTY_SEAT and FLEECED: per team, Σ `playerContributions.value` == the standings `value` (SC-002).
4. (amended F20) Use `/api/leagues/{payload.leagueSleeperId}/transactions`. FLEECED: per trade, the margin from contributions equals the verdict engine on the regular-season window.
   For a season with no scored playoff weeks it also equals `/api/leagues/{id}/transactions`' trade margin,
   exactly (SC-003, as amended by F5; FAAB-only NOT_COMPARABLE trades have no counterpart there).
5. HEATER/ICE_COLD: one team per sport checked by hand against the week-by-week results (SC-004).
6. Every pre-existing kind's holders/values/standings are byte-identical to `main` on all four league-seasons
   (SC-005). Diff the JSON with the six new kinds removed.
7. Browser: the awards page for NFL and NBA renders all six cards. "See all" opens. Team rows open the
   drilldown for EMPTY_SEAT and FLEECED. The "Empty slot" row is plain text, not a link. Check at phone width. Expect every existing card's hue to shift (14 → 20 cards; F18), and TrophyCase to hide unavailable EMPTY_SEAT/FLEECED.
8. Home (AwardWinners) and Hall of Fame (TrophyCase) render the new kinds without "undefined" or raw kind names.
