-- Run once in the Supabase SQL Editor for the existing project.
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

grant select on public.market_daily_snapshots to anon, authenticated;
revoke insert, update, delete, truncate, references, trigger
  on public.market_daily_snapshots from anon, authenticated;
