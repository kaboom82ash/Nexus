-- Work sessions can belong to one workstream ("AI research, Mon–Fri 9–11").
-- A session with a workstream_id only receives that workstream's tasks;
-- one with only a project_id receives any task of the project.
alter table public.routine_sessions
  add column if not exists workstream_id uuid references public.workstreams(id) on delete cascade;

create index if not exists routine_sessions_workstream_idx on public.routine_sessions(workstream_id);
