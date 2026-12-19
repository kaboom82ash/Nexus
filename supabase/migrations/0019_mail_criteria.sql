-- What to scan the inbox for, per project: senders, words, labels and filters.
-- Only the search criteria are kept, never email contents.
alter table public.projects add column if not exists mail_criteria jsonb;
