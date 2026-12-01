create table if not exists public.daily_snapshots (
  trade_date date primary key,
  payload jsonb not null,
  overall text not null check (overall in ('bullish','neutral','bearish','unavailable')),
  score integer,
  fetched_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.daily_snapshots enable row level security;

-- Public read-only dashboard: visitors can read snapshots, but cannot write.
drop policy if exists "Public can read daily snapshots" on public.daily_snapshots;
create policy "Public can read daily snapshots"
on public.daily_snapshots for select
to anon, authenticated
using (true);

-- No INSERT/UPDATE/DELETE policy for anon or authenticated.
-- The scheduled server job writes with SUPABASE_SERVICE_ROLE_KEY only.

-- Explicit API privileges: public visitors can read only; scheduled server writes
-- with the service_role key (which bypasses RLS).
grant select on public.daily_snapshots to anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.daily_snapshots from anon, authenticated;
