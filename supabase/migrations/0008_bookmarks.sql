-- Web bookmarks for a project or one of its workstreams, with an optional Claude prompt.
-- Only the link, notes and prompt are stored; fetched page text and Claude's answers are not.
create table if not exists public.bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  workstream_id uuid references public.workstreams(id) on delete set null,
  title text not null default '',
  url text not null default '',
  notes text not null default '',
  prompt text,
  allow_search boolean,
  last_run_at timestamptz,
  sort_order double precision not null default 0,
  updated_at timestamptz not null default now()
);
create index if not exists bookmarks_project_idx on public.bookmarks(project_id);
create index if not exists bookmarks_workstream_idx on public.bookmarks(workstream_id);

alter table public.bookmarks enable row level security;
drop policy if exists "own rows" on public.bookmarks;
create policy "own rows" on public.bookmarks for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop trigger if exists touch_updated_at on public.bookmarks;
create trigger touch_updated_at before update on public.bookmarks
  for each row execute function public.planner_touch_updated_at();
do $$ begin
  alter publication supabase_realtime add table public.bookmarks;
exception when duplicate_object then null;
end $$;
