-- The app leaves "starred" unset on workstreams that were never starred and
-- syncs that as null, so the column must accept null (null = not starred).
alter table public.workstreams alter column starred drop not null;
