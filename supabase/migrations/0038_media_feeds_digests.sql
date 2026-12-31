-- Media & feeds: channels, shows and feeds the user follows, and the episodes
-- found in them (public titles, links and dates only). Daily digests the user
-- chose to keep: headlines built from their own planner data. Newsletter
-- entries keep only sender, subject and a link, never the email text.
create table if not exists public.media_subs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('youtube','spotify','podcast','rss')),
  source_id text not null,
  title text not null default '',
  thumb text not null default '',
  url text not null default '',
  synced_from text,
  checked_at timestamptz,
  latest_at timestamptz,
  muted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.media_episodes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  sub_id text not null,
  kind text not null,
  item_id text not null,
  title text not null default '',
  channel text not null default '',
  url text not null default '',
  thumb text not null default '',
  published timestamptz,
  duration_sec integer not null default 0,
  blurb text not null default '',
  found_at timestamptz not null default now(),
  read_at timestamptz,
  saved boolean not null default false,
  updated_at timestamptz not null default now()
);
create table if not exists public.digests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day date not null,
  saved_at timestamptz not null default now(),
  edition jsonb not null default '{}'::jsonb,
  read_ids text[] not null default '{}',
  updated_at timestamptz not null default now()
);
create index if not exists media_episodes_user_pub_idx on public.media_episodes(user_id, published desc);
create index if not exists media_episodes_sub_idx on public.media_episodes(sub_id);

do $$
declare t text;
begin
  foreach t in array array['media_subs','media_episodes','digests'] loop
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
