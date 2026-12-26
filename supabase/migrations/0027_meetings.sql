-- Meeting notetaker: meetings recorded in the browser (or files / video links),
-- transcribed by AssemblyAI and summarised by Claude. The audio is not kept.
create table if not exists public.meetings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null default '',
  started_at timestamptz not null default now(),
  duration_sec integer not null default 0,
  source text not null default 'recording' check (source in ('recording','file','url')),
  source_name text not null default '',
  project_id uuid references public.projects(id) on delete set null,
  workstream_id uuid references public.workstreams(id) on delete set null,
  task_id uuid references public.tasks(id) on delete set null,
  status text not null default 'recording' check (status in ('recording','uploading','transcribing','summarizing','done','error')),
  error text,
  transcript_id text,
  transcript text not null default '',
  summary text not null default '',
  key_points jsonb not null default '[]'::jsonb,
  action_items jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists meetings_user_idx on public.meetings(user_id);
create index if not exists meetings_project_idx on public.meetings(project_id);
create index if not exists meetings_workstream_idx on public.meetings(workstream_id);
create index if not exists meetings_task_idx on public.meetings(task_id);

alter table public.meetings enable row level security;
drop policy if exists "own rows" on public.meetings;
create policy "own rows" on public.meetings for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop trigger if exists touch_updated_at on public.meetings;
create trigger touch_updated_at before update on public.meetings
  for each row execute function public.planner_touch_updated_at();
do $$ begin
  alter publication supabase_realtime add table public.meetings;
exception when duplicate_object then null;
end $$;

-- One encrypted AssemblyAI key per user. Like google_grants, the browser can
-- never read it: RLS on, no policies, no grants. Only the `meetings` Edge
-- Function (service role) reads or writes it.
create table if not exists public.meeting_keys (
  user_id uuid primary key references auth.users(id) on delete cascade,
  provider text not null default 'assemblyai',
  key_enc text not null,
  updated_at timestamptz not null default now()
);
alter table public.meeting_keys enable row level security;
revoke all on public.meeting_keys from public, anon, authenticated;
grant select, insert, update, delete on public.meeting_keys to service_role;
