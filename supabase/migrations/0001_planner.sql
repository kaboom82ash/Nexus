-- Nexus Planner schema.
-- Run this once in your Supabase project (SQL Editor → New query → paste → Run),
-- or with the Supabase CLI: `supabase db push`.
--
-- Every table is private to the signed-in user via Row Level Security:
-- user_id defaults to auth.uid() and every policy checks user_id = auth.uid().

create extension if not exists "pgcrypto";

-- Shared trigger: keep updated_at fresh when the client does not send one.
create or replace function public.planner_touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.updated_at is null or new.updated_at = old.updated_at then
    new.updated_at := now();
  end if;
  return new;
end $$;

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  color text not null default '#6366f1',
  icon text not null default '📁',
  goal text not null default '',
  status text not null default 'active' check (status in ('active','paused','done')),
  weekly_hours numeric not null default 0,
  key_info text not null default '',
  gmail_query text not null default '',
  sort_order double precision not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.workstreams (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null,
  sort_order double precision not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  emails jsonb not null default '[]',
  phone text not null default '',
  company text not null default '',
  role text not null default '',
  notes text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  workstream_id uuid not null references public.workstreams(id) on delete cascade,
  title text not null,
  notes text not null default '',
  estimate_hours numeric not null default 0.5,
  priority text not null default 'med' check (priority in ('high','med','low')),
  status text not null default 'todo' check (status in ('todo','doing','waiting','done')),
  due_date date,
  follow_up_date date,
  this_week boolean not null default false,
  starred boolean not null default false,
  recurrence text not null default 'none' check (recurrence in ('none','daily','weekly','monthly')),
  subtasks jsonb not null default '[]',      -- [{id,title,done}]
  contact_ids jsonb not null default '[]',   -- [contact uuid]
  sort_order double precision not null default 0,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

-- References to emails, files, events and URLs. Only the reference is stored,
-- never the file or message contents.
create table if not exists public.linked_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  task_id uuid references public.tasks(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  kind text not null check (kind in ('email','file','event','url')),
  source text not null check (source in ('gmail','gdrive','onedrive','local','calendar','web')),
  external_id text not null default '',
  title text not null default '',
  url text not null default '',
  meta jsonb not null default '{}',
  pinned boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.project_file_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  kind text not null check (kind in ('local','onedrive','gdrive')),
  label text not null default '',
  ref text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.routine_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,  -- null = personal protected time
  label text not null default '',
  weekdays jsonb not null default '[]',      -- [0..6], 0 = Sunday
  start_time text not null default '09:00',  -- HH:MM
  minutes integer not null default 60,
  updated_at timestamptz not null default now()
);

create table if not exists public.routine_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  cadence text not null check (cadence in ('daily','weekly','monthly')),
  section text not null default 'core' check (section in ('planning','core')),
  title text not null,
  sort_order double precision not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.routine_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  item_id uuid not null references public.routine_items(id) on delete cascade,
  period text not null,   -- 2026-12-17 | 2026-W51 | 2026-12
  updated_at timestamptz not null default now()
);

create table if not exists public.scheduled_blocks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  start timestamptz not null,
  "end" timestamptz not null,
  pinned boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.activity_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  task_id uuid references public.tasks(id) on delete set null,
  text text not null,
  at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Indexes for the common lookups.
create index if not exists workstreams_project_idx on public.workstreams(project_id);
create index if not exists tasks_project_idx on public.tasks(project_id);
create index if not exists tasks_workstream_idx on public.tasks(workstream_id);
create index if not exists tasks_due_idx on public.tasks(user_id, due_date);
create index if not exists linked_items_task_idx on public.linked_items(task_id);
create index if not exists linked_items_project_idx on public.linked_items(project_id);
create index if not exists file_sources_project_idx on public.project_file_sources(project_id);
create index if not exists blocks_task_idx on public.scheduled_blocks(task_id);
create index if not exists blocks_start_idx on public.scheduled_blocks(user_id, start);
create index if not exists routine_checks_item_idx on public.routine_checks(item_id, period);
create index if not exists activity_project_idx on public.activity_log(project_id, at desc);

-- Row Level Security + triggers + realtime on every table.
do $$
declare t text;
begin
  foreach t in array array[
    'projects','workstreams','contacts','tasks','linked_items','project_file_sources',
    'routine_sessions','routine_items','routine_checks','scheduled_blocks','activity_log'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format(
      'create policy "own rows" on public.%I for all to authenticated
         using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('drop trigger if exists touch_updated_at on public.%I', t);
    execute format(
      'create trigger touch_updated_at before update on public.%I
         for each row execute function public.planner_touch_updated_at()', t);
    -- Realtime: send changes to the signed-in user's other devices.
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
