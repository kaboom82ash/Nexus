-- When a task was last worked on (status, checklist or notes changed, or
-- something linked), for the 30-day freshness lights on Home.
alter table public.tasks
  add column if not exists last_worked_at timestamptz;

-- Work blocks copied to Google Calendar: the event they became, and the
-- times as copied (to tell when the block moved since).
alter table public.scheduled_blocks
  add column if not exists gcal_event_id text,
  add column if not exists gcal_calendar_id text,
  add column if not exists gcal_start timestamptz,
  add column if not exists gcal_end timestamptz;
