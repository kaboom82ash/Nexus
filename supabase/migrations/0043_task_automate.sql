-- Taskpad: per-task automation switch (steps with AI prompts and Run). Null: on when a step already has a prompt.
alter table public.tasks add column if not exists automate boolean;
