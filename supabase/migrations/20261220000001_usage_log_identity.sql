-- BL-050: tell AI operations apart and attribute cost to a user and plan.
-- Both links are nullable and SET NULL on delete, so deleting an account or plan keeps the
-- cost figures but drops the link to the person (see the Privacy Policy retention section).
alter table public.token_usage_log
  add column if not exists user_id uuid references auth.users (id) on delete set null,
  add column if not exists plan_id uuid references public.plans (id) on delete set null;

create index if not exists token_usage_log_plan_id_idx on public.token_usage_log (plan_id);

-- One row per exercise request: the funnel behind the accept rate and the cost per accepted question.
create table if not exists public.exercise_generation_log (
  id                 bigint generated always as identity primary key,
  user_id            uuid references auth.users (id) on delete set null,
  plan_id            uuid references public.plans (id) on delete set null,
  requested          integer     not null check (requested >= 0),
  generated          integer     not null check (generated >= 0),
  dropped_by_checks  integer     not null check (dropped_by_checks >= 0),
  rejected_by_review integer     not null check (rejected_by_review >= 0),
  accepted           integer     not null check (accepted >= 0),
  created_at         timestamptz not null default now()
);

create index if not exists exercise_generation_log_created_at_idx on public.exercise_generation_log (created_at desc);
create index if not exists exercise_generation_log_plan_id_idx    on public.exercise_generation_log (plan_id);

-- Same lock-down as token_usage_log: only the API (service_role) reads or writes.
alter table public.exercise_generation_log enable row level security;
revoke all on public.exercise_generation_log from anon, authenticated;
grant select, insert on public.exercise_generation_log to service_role;
