-- Data quality issue lifecycle ledger.
-- This migration is intentionally additive: it does not modify source snapshots.
create table if not exists public.data_quality_issues (
  id uuid primary key default gen_random_uuid(),
  issue_key text not null unique,
  code text not null,
  severity text not null check (severity in ('info', 'warning', 'error', 'critical')),
  status text not null default 'open' check (status in ('open', 'acknowledged', 'investigating', 'resolved', 'wont_fix')),
  source text,
  market text,
  indicator text,
  trade_date date,
  original_value jsonb,
  proposed_value jsonb,
  corrected_value jsonb,
  evidence jsonb not null default '{}'::jsonb,
  detail text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolution_note text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists data_quality_issues_status_severity_idx
  on public.data_quality_issues (status, severity, last_seen_at desc);
create index if not exists data_quality_issues_trade_date_idx
  on public.data_quality_issues (trade_date desc);

alter table public.data_quality_issues enable row level security;
revoke all on public.data_quality_issues from anon, authenticated;
grant select, insert, update, delete on public.data_quality_issues to service_role;
