-- ============================================================================
-- Plans: more than one split, one of them active.
--
-- Until now the rotation was the whole templates table in day_order. That
-- holds for exactly one split. Anyone running a second programme -- a
-- hypertrophy block alongside a maintenance week, a deload, a travel plan --
-- had to delete the first one to try the second, which also meant deleting the
-- days their history is grouped by.
--
-- So days get a parent. A plan is a named, ordered list of days; the user's
-- profile points at the one that is live, and Today rotates through that
-- plan's days only. Nothing about it is built in: a plan is as free-form as a
-- day already was.
--
-- Three columns and one table, each with a specific job:
--
--   plans                   the group
--   templates.plan_id       which group a day belongs to
--   profiles.active_plan_id which group Today walks
--   workouts.plan_name      a snapshot, for the same reason day_name is one
--
-- plan_name is the one that is easy to skip and would quietly corrupt the
-- per-day volume trend. That trend groups finished sessions by day name, and
-- day names are not unique across plans: a six-day PPL and a hypertrophy block
-- can both have a "Legs B", with different exercises and a different total.
-- Grouped on the name alone, two unrelated histories average into one
-- meaningless line. Grouped on (plan_name, day_name) they stay apart. It is
-- snapshotted rather than joined for the same reason day_name is: plan_id is
-- nullable and a plan can be renamed or deleted, either of which would rewrite
-- or orphan history that is supposed to be a record of what happened.
--
-- Idempotent, like every migration here. Safe to run twice.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- plans. Private to their owner, exactly like templates.
-- ---------------------------------------------------------------------------
create table if not exists public.plans (
  id         uuid        primary key default gen_random_uuid(),
  owner_id   uuid        not null references auth.users (id) on delete cascade,
  name       text        not null check (length(trim(name)) > 0),
  -- Display order on the Plan screen. Unlike day_order this is not a rotation:
  -- plans do not follow one another, only one is live at a time.
  plan_order int         not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists plans_owner_order_idx
  on public.plans (owner_id, plan_order);

alter table public.plans enable row level security;

drop policy if exists plans_all_own on public.plans;
create policy plans_all_own on public.plans
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

grant select, insert, update, delete on public.plans to authenticated;
revoke all on public.plans from anon;

-- Same offline ordering guarantee as every other table: a correction made at
-- 10:05 wins over an original made at 10:00 regardless of which arrived first.
drop trigger if exists plans_lww on public.plans;
create trigger plans_lww before update on public.plans
  for each row execute function public.enforce_last_write_wins();

-- ---------------------------------------------------------------------------
-- templates.plan_id
--
-- Nullable, and deliberately not backfilled here. The client adopts its own
-- unparented days into a default plan on first load, using a plan id derived
-- from the user id so that two devices doing it at the same time converge on
-- one row instead of splitting the split in half. A backfill here would race
-- that: it would mint a second plan with a random id for days the phone had
-- already adopted, and leave one of the two empty.
--
-- on delete cascade, because a day without a plan is not a thing the UI can
-- show. The client deletes the days and their exercises itself before deleting
-- the plan, so that each removal gets a tombstone and reaches the user's other
-- devices; this cascade is the backstop for a plan deleted any other way.
-- ---------------------------------------------------------------------------
alter table public.templates
  add column if not exists plan_id uuid references public.plans (id) on delete cascade;

create index if not exists templates_plan_order_idx
  on public.templates (plan_id, day_order);

comment on column public.templates.plan_id is
  'Owning plan. Null means not yet adopted by a plan; the client fixes that on load.';

-- ---------------------------------------------------------------------------
-- workouts.plan_name
-- ---------------------------------------------------------------------------
alter table public.workouts
  add column if not exists plan_name text
    check (plan_name is null or length(trim(plan_name)) > 0);

create index if not exists workouts_user_plan_day_idx
  on public.workouts (user_id, plan_name, day_name, started_at);

comment on column public.workouts.plan_name is
  'The plan name snapshotted at the start of the workout. Pairs with day_name to key the per-day volume trend.';

-- ---------------------------------------------------------------------------
-- profiles.active_plan_id
--
-- On the profile rather than as plans.is_active, so "which plan is live" has
-- exactly one answer. A boolean per plan can be true twice, and two devices
-- switching plans offline would both set their own and neither would lose.
--
-- on delete set null: deleting the active plan leaves no plan active, which
-- the Plan screen handles by asking which one to make active.
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists active_plan_id uuid references public.plans (id) on delete set null;

comment on column public.profiles.active_plan_id is
  'The plan Today rotates through. Null means none chosen yet.';

-- ---------------------------------------------------------------------------
-- delete_row: plans joins the deletable list.
--
-- Re-stated in full rather than patched, because the function body is the
-- whitelist. Everything else here is unchanged from 0005: still security
-- invoker, so Row Level Security on the target table still decides what the
-- caller may remove, and the table name is still checked against a fixed list
-- before it reaches format().
-- ---------------------------------------------------------------------------
create or replace function public.delete_row(p_table text, p_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $func$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  if p_table not in (
    'exercises', 'plans', 'templates', 'template_exercises',
    'workouts', 'set_logs', 'bodyweight_logs', 'protein_logs'
  ) then
    raise exception 'table % is not deletable', p_table;
  end if;

  execute format('delete from public.%I where id = $1', p_table) using p_id;

  insert into public.deletions (user_id, table_name, row_id)
  values (uid, p_table, p_id)
  on conflict (user_id, table_name, row_id)
    do update set deleted_at = now();
end;
$func$;

grant execute on function public.delete_row(text, uuid) to authenticated;
