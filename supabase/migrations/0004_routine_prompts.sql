-- A routine can carry a Claude prompt that runs over the project's folder.
-- Only the prompt and settings are stored; file contents and responses are not.
alter table public.routine_items add column if not exists prompt text;
alter table public.routine_items add column if not exists save_to_folder boolean;
alter table public.routine_items add column if not exists last_run_at timestamptz;
