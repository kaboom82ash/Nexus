-- Worksheet routines: a form (rows, fixed columns, fill-in columns) filled in each period.
alter table public.routine_items add column if not exists worksheet jsonb;
alter table public.routine_checks add column if not exists entries jsonb;
alter table public.routine_items drop constraint if exists routine_items_output_kind_check;
alter table public.routine_items
  add constraint routine_items_output_kind_check check (output_kind in ('none', 'document', 'task', 'worksheet'));
