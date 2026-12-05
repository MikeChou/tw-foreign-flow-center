create table if not exists public.daily_snapshots (
  trade_date date primary key,
  payload jsonb not null,
  overall text not null check (overall in ('bullish','neutral','bearish','unavailable')),
  score integer,
  fetched_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.daily_snapshots enable row level security;

drop policy if exists "Public can read daily snapshots" on public.daily_snapshots;
create policy "Public can read daily snapshots"
on public.daily_snapshots for select
to anon, authenticated
using (true);


-- Independent listed / OTC market-date history. A source outage in one market
-- must not block the other market's daily archive.
create table if not exists public.market_daily_snapshots (
  market text not null check (market in ('上市', '上櫃')),
  trade_date date not null,
  payload jsonb not null,
  flow_status text not null check (flow_status in ('available', 'empty')),
  quote_status text,
  fetched_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (market, trade_date)
);

create index if not exists market_daily_snapshots_trade_date_idx
  on public.market_daily_snapshots (trade_date desc);

alter table public.market_daily_snapshots enable row level security;

drop policy if exists "Public can read independent market snapshots" on public.market_daily_snapshots;
create policy "Public can read independent market snapshots"
on public.market_daily_snapshots for select
to anon, authenticated
using (true);


-- Least-privilege API grants:
-- Public dashboard visitors may read only; the scheduled server job uses
-- SUPABASE_SECRET_KEY on the server and requires SELECT for same-date checks,
-- plus INSERT/UPDATE for idempotent upserts. No role receives DELETE here.
grant usage on schema public to anon, authenticated, service_role;

revoke all privileges on table
  public.daily_snapshots,
  public.market_daily_snapshots
from public, anon, authenticated, service_role;

grant select on table
  public.daily_snapshots,
  public.market_daily_snapshots
to anon, authenticated;

grant select, insert, update on table
  public.daily_snapshots,
  public.market_daily_snapshots
to service_role;
