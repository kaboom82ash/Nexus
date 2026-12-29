-- Websites saved on a routine (bookmarks with a routine_id; needs_login marks
-- sites the planner can't read itself), and the routine's instructions for
-- filling its record with Claude. No passwords are stored.
alter table public.bookmarks add column if not exists routine_id text;
alter table public.bookmarks add column if not exists needs_login boolean;
alter table public.routine_items add column if not exists fill_prompt text;
