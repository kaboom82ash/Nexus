-- Repeating tasks tracked as routines, routines per workstream, workstream colour and star.

alter table public.tasks drop constraint if exists tasks_recurrence_check;
alter table public.tasks add constraint tasks_recurrence_check
  check (recurrence in ('none','daily','weekly','monthly','yearly'));

alter table public.workstreams add column if not exists color text;
alter table public.workstreams add column if not exists starred boolean not null default false;

alter table public.routine_items add column if not exists workstream_id uuid references public.workstreams(id) on delete set null;
alter table public.routine_items add column if not exists task_id uuid; -- no foreign key: task and routine point at each other and sync in either order
alter table public.tasks add column if not exists routine_id uuid;

create index if not exists routine_items_ws_idx on public.routine_items (workstream_id);
create index if not exists tasks_routine_idx on public.tasks (routine_id);
