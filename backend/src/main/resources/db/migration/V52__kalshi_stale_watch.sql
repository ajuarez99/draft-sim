-- Kalshi stale-prop watcher (claude/kalshi-stale-watch.md). Admin-only research data; nothing user-facing reads it.
--
-- NOTE: worktree 077-nba-week-planner also holds an uncommitted V52. Whichever lands on main second renumbers.

-- News you logged by hand: when it broke, which team (3-letter Kalshi code, e.g. DET), optionally which player.
create table kalshi_news (
    id         bigserial   primary key,
    ts         timestamptz not null,           -- when the news broke (defaults to when it was logged)
    team       text        not null check (team ~ '^[A-Z]{2,4}$'),
    player     text,                            -- optional substring matched against the market label
    note       text        not null default '',
    created_at timestamptz not null default now()
);
create index kalshi_news_ts on kalshi_news (ts);

-- The team's open markets at the moment the news was logged. Kalshi's open-markets list drops a market once it
-- settles, so a report run the next morning could not find them again; these rows are how it does.
create table kalshi_news_market (
    news_id bigint not null references kalshi_news (id) on delete cascade,
    ticker  text   not null,
    series  text   not null,
    label   text   not null,
    primary key (news_id, ticker)
);

-- Seconds-resolution quotes from the optional live poller. Only CHANGES are stored (a row when bid, ask or the
-- sizes at them differ from the last row the poller wrote for that ticker), not every snapshot.
create table kalshi_quote (
    ts           timestamptz not null,
    ticker       text        not null,
    event_ticker text        not null,
    series       text        not null,
    label        text        not null,
    yes_bid      numeric(6, 4),
    yes_ask      numeric(6, 4),
    yes_bid_size numeric(14, 2),
    yes_ask_size numeric(14, 2),
    last_price   numeric(6, 4),
    volume       numeric(16, 2)
);
create index kalshi_quote_ticker_ts on kalshi_quote (ticker, ts);
create index kalshi_quote_ts on kalshi_quote (ts);

-- One row per poller run: when it started (and wrote its baseline) and when it last polled. A report uses the
-- seconds-resolution quotes only when one run covers the whole span; a gap would fake a move or hide one.
create table kalshi_poll_run (
    id           bigserial   primary key,
    started_at   timestamptz not null,
    last_poll_at timestamptz
);
