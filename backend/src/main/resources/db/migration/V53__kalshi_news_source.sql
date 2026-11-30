-- Kalshi stale-prop watcher: news can now be logged by the automatic detector (KalshiNewsDetector) as well as by hand.
-- NOTE: worktree 077-nba-week-planner holds an uncommitted V52 that must now move past this one (V54).
alter table kalshi_news add column source text not null default 'manual' check (source in ('manual', 'auto'));
