-- Notifications: reminders you set; due ones show on the home page.
create table if not exists public.reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null default '',
  note text not null default '',
  at timestamptz not null,
  repeat text not null default 'none' check (repeat in ('none','daily','weekdays','weekly','monthly','quarterly','yearly')),
  project_id uuid references public.projects(id) on delete cascade,
  task_id uuid references public.tasks(id) on delete set null,
  done_at timestamptz,
  snoozed_until timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists reminders_at_idx on public.reminders(at);
create index if not exists reminders_project_idx on public.reminders(project_id);
create index if not exists reminders_task_idx on public.reminders(task_id);
create index if not exists reminders_user_idx on public.reminders(user_id);

alter table public.reminders enable row level security;
drop policy if exists "own rows" on public.reminders;
create policy "own rows" on public.reminders for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop trigger if exists touch_updated_at on public.reminders;
create trigger touch_updated_at before update on public.reminders
  for each row execute function public.planner_touch_updated_at();
do $$ begin
  alter publication supabase_realtime add table public.reminders;
exception when duplicate_object then null;
end $$;
