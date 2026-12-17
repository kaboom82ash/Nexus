-- Routine checklist items can belong to a project (null = personal routine).
alter table public.routine_items
  add column if not exists project_id uuid references public.projects(id) on delete cascade;
create index if not exists routine_items_project_idx on public.routine_items(project_id);
