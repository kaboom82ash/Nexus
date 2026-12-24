-- A running timer on a task: set by ▶ Start, cleared (and the time logged as work) by pause or done.
alter table public.tasks add column if not exists timer_started_at timestamptz;
