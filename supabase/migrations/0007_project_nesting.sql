-- Projects can sit inside other projects (sub-projects).
alter table public.projects
  add column if not exists parent_id uuid references public.projects(id) on delete set null;

create index if not exists projects_parent_id_idx on public.projects(parent_id);
