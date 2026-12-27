-- A project can keep several named email scans.
alter table public.projects add column if not exists mail_scans jsonb;
