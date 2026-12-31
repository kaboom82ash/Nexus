-- Media & feeds: a followed channel, show or feed can belong to a project,
-- and within it to a workstream or a task. Plain ids with no foreign keys:
-- another device may still hold a link to something deleted here, and the
-- app treats a link to a removed item as unassigned.
alter table public.media_subs
  add column if not exists project_id uuid,
  add column if not exists workstream_id uuid,
  add column if not exists task_id uuid;
alter table public.media_subs drop constraint if exists media_subs_project_id_fkey;
alter table public.media_subs drop constraint if exists media_subs_workstream_id_fkey;
alter table public.media_subs drop constraint if exists media_subs_task_id_fkey;
create index if not exists media_subs_project_idx on public.media_subs(project_id);
create index if not exists media_subs_workstream_idx on public.media_subs(workstream_id);
create index if not exists media_subs_task_idx on public.media_subs(task_id);
