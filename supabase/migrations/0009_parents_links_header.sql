-- Parent projects roll up their sub-projects; projects can have a header picture.
alter table public.projects
  add column if not exists is_parent boolean,
  add column if not exists header_image text;

-- Workstream links: prerequisite / follow-on / related, as [{ "id": uuid, "kind": "prereq" | "post" | "related" }].
alter table public.workstreams
  add column if not exists links jsonb;
