-- Taskpad: a default AI model per task and per routine; a routine's objective and SMART parts.
alter table public.tasks add column if not exists ai_model text;
alter table public.routine_items add column if not exists objective text;
alter table public.routine_items add column if not exists smart jsonb;
alter table public.routine_items add column if not exists ai_model text;
