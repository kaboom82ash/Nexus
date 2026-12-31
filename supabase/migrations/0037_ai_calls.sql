-- AI spend: one row per Claude or ChatGPT API call the planner makes, with the
-- model, what used it, token counts and an estimated cost at list prices.
-- No prompt or reply text is kept.
create table if not exists public.ai_calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  at timestamptz not null default now(),
  provider text not null check (provider in ('claude','openai')),
  model text not null,
  feature text not null default '',
  label text,
  -- Plain ids, not foreign keys: the spend record stays when a routine, task
  -- or project is deleted, and a call never waits on another row's sync.
  routine_id text,
  step_id text,
  task_id text,
  project_id text,
  run_id text,
  input_tokens integer not null default 0,
  cache_write_tokens integer not null default 0,
  cache_read_tokens integer not null default 0,
  output_tokens integer not null default 0,
  web_searches integer not null default 0,
  usd numeric(12,6) not null default 0,
  priced boolean not null default true,
  updated_at timestamptz not null default now()
);
create index if not exists ai_calls_user_at_idx on public.ai_calls(user_id, at desc);
create index if not exists ai_calls_routine_idx on public.ai_calls(routine_id);
create index if not exists ai_calls_task_idx on public.ai_calls(task_id);
create index if not exists ai_calls_project_idx on public.ai_calls(project_id);

alter table public.ai_calls enable row level security;
drop policy if exists "own rows" on public.ai_calls;
create policy "own rows" on public.ai_calls for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop trigger if exists touch_updated_at on public.ai_calls;
create trigger touch_updated_at before update on public.ai_calls
  for each row execute function public.planner_touch_updated_at();
do $$ begin
  alter publication supabase_realtime add table public.ai_calls;
exception when duplicate_object then null;
end $$;
