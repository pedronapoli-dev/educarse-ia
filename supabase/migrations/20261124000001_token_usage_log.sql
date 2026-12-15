-- Token usage per Claude API call, written by the API (lib/anthropic.ts → logUsage).
-- Production already has this table (created outside migrations); this file
-- brings local/CI in line and is a no-op for the existing structure there.

create table if not exists public.token_usage_log (
  id            bigint generated always as identity primary key,
  operation     text        not null,
  model         text        not null default 'claude-sonnet-4-6',
  input_tokens  integer     not null default 0,
  output_tokens integer     not null default 0,
  cost_usd      numeric     not null default 0,
  created_at    timestamptz not null default now()
);

create index if not exists token_usage_log_created_at_idx on public.token_usage_log (created_at desc);
create index if not exists token_usage_log_operation_idx  on public.token_usage_log (operation);

-- Only the API (service_role) touches this table. RLS without policies already
-- blocks client roles from rows; revoking also removes TRUNCATE, which RLS does not cover.
alter table public.token_usage_log enable row level security;
revoke all on public.token_usage_log from anon, authenticated;
grant select, insert on public.token_usage_log to service_role;
