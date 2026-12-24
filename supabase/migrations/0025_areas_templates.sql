-- Areas: top-level groups (Work, Family, Finances…) that hold projects and roll them up.
create table if not exists public.areas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default '',
  icon text not null default '',
  color text not null default '#6366f1',
  sort_order double precision not null default 0,
  -- Hours a week you intend to give this area; null = no target.
  target_hours double precision,
  updated_at timestamptz not null default now()
);
alter table public.projects add column if not exists area_id uuid references public.areas(id) on delete set null;
create index if not exists projects_area_idx on public.projects(area_id);

-- Templates: a project's setup (workstreams, routines, work time, email scan, folder links)
-- or one routine (with its worksheet), stored as JSON to stamp out again.
create table if not exists public.templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('project','routine')),
  name text not null default '',
  icon text not null default '',
  description text not null default '',
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['areas','templates'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('drop trigger if exists touch_updated_at on public.%I', t);
    execute format('create trigger touch_updated_at before update on public.%I for each row execute function public.planner_touch_updated_at()', t);
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
