-- Routine kind ('task' = done each period, shown in the calendar's Routines
-- row; 'session' = a work-session plan shown as time on the calendar), an
-- Excel template copied for each instance, the folder records are kept in,
-- and each instance's record file. Only file references are stored.
alter table public.routine_items add column if not exists kind text;
alter table public.routine_items add column if not exists template_file jsonb;
alter table public.routine_items add column if not exists record_folder jsonb;
alter table public.routine_checks add column if not exists record_file jsonb;
