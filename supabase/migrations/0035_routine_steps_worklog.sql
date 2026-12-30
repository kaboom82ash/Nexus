-- Routine steps (a checklist per routine), and per occurrence: step ticks,
-- notes and deliverables, plus when work started and each stretch of work.
alter table public.routine_items add column if not exists steps jsonb;
alter table public.routine_checks add column if not exists started_at timestamptz;
alter table public.routine_checks add column if not exists work_log jsonb;
alter table public.routine_checks add column if not exists step_state jsonb;
-- Work-session plans are no longer a separate routine type.
update public.routine_items set kind = 'task' where kind = 'session';
