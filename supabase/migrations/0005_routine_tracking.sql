-- Routines tracked like tasks: an hours estimate per occurrence, an expected
-- output, and per-period occurrences with status, hours, notes and output.
alter table public.routine_items
  add column if not exists estimate_hours double precision,
  add column if not exists output_kind text check (output_kind in ('none','document','task')),
  add column if not exists output_note text,
  add column if not exists start_date date;

alter table public.routine_checks
  add column if not exists status text check (status in ('doing','done','skipped')),
  add column if not exists hours double precision,
  add column if not exists completed_at timestamptz,
  add column if not exists notes text,
  add column if not exists output_url text,
  add column if not exists output_name text,
  add column if not exists output_task_id uuid references public.tasks(id) on delete set null;
