-- Quarterly cadence for repeating tasks and routines.
alter table public.tasks drop constraint if exists tasks_recurrence_check;
alter table public.tasks add constraint tasks_recurrence_check
  check (recurrence in ('none','daily','weekly','monthly','quarterly','yearly'));
alter table public.routine_items drop constraint if exists routine_items_cadence_check;
alter table public.routine_items add constraint routine_items_cadence_check
  check (cadence in ('daily','weekly','monthly','quarterly','yearly'));

-- A task's output: the file its outcome goes into. Only a reference is kept
-- (name, link or folder path), never the file's contents.
alter table public.tasks add column if not exists output jsonb;

-- When a routine is worked on: weekday, week of the period and time, used to
-- book its sessions ahead at its cadence.
alter table public.routine_items add column if not exists schedule jsonb;
