-- Task dependencies: the ids of tasks this task waits on (a json array).
-- No foreign key, so the two tasks can sync in either order; deleting a task
-- takes it out of the others' lists in the app.
alter table public.tasks add column if not exists depends_on jsonb;
