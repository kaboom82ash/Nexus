-- An emoji icon per workstream, shown beside its name.
alter table public.workstreams add column if not exists icon text;
