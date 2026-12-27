-- Workstreams can have their own email scan, like projects.
alter table public.workstreams add column if not exists mail_criteria jsonb;
