-- The days a routine falls on within each period (weekdays, days of month,
-- quarter start/end/day, yearly date), shown on calendars.
alter table public.routine_items add column if not exists days jsonb;
