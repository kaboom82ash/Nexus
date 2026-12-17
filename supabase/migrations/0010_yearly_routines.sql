-- Routines can repeat yearly as well as daily, weekly and monthly.
alter table public.routine_items drop constraint if exists routine_items_cadence_check;
alter table public.routine_items
  add constraint routine_items_cadence_check check (cadence in ('daily', 'weekly', 'monthly', 'yearly'));
