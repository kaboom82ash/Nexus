-- Digest: a link or bookmark can feed its site's latest updates into the project feed.
-- Link records keep their digest switch in meta (jsonb); bookmarks get two columns.
alter table public.bookmarks add column if not exists digest boolean;
alter table public.bookmarks add column if not exists digest_at timestamptz;

-- Feed items: the title, link, a short summary and date of each update. Not the page itself.
create table if not exists public.feed_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  source_kind text not null check (source_kind in ('link','bookmark')),
  source_id uuid not null,
  source_title text not null default '',
  title text not null default '',
  url text not null default '',
  summary text not null default '',
  published text not null default '',
  fetched_at timestamptz not null default now(),
  read_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists feed_items_project_idx on public.feed_items(project_id);
create index if not exists feed_items_source_idx on public.feed_items(source_id);

alter table public.feed_items enable row level security;
drop policy if exists "own rows" on public.feed_items;
create policy "own rows" on public.feed_items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop trigger if exists touch_updated_at on public.feed_items;
create trigger touch_updated_at before update on public.feed_items
  for each row execute function public.planner_touch_updated_at();
do $$ begin
  alter publication supabase_realtime add table public.feed_items;
exception when duplicate_object then null;
end $$;
