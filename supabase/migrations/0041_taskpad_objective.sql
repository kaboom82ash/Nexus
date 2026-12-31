-- Taskpad: a task's objective and its SMART parts; reminders that belong to a routine.
alter table public.tasks add column if not exists objective text;
alter table public.tasks add column if not exists smart jsonb;
alter table public.reminders add column if not exists routine_id uuid;
create index if not exists reminders_routine_id_idx on public.reminders (routine_id);
