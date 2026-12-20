-- Device setup that follows you between devices: dashboards and their tiles,
-- planner settings, calendar choices and tile layouts. One row per setting.
-- Never keys, tokens or passcodes: the app only sends an allowlist.
create table if not exists public.user_prefs (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  key text not null,
  value jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.user_prefs enable row level security;
drop policy if exists "own prefs" on public.user_prefs;
create policy "own prefs" on public.user_prefs
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
