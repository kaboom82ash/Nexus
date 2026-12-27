-- A workstream can keep several named email scans.
alter table public.workstreams add column if not exists mail_scans jsonb;
