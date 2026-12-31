-- Media & feeds: a followed YouTube channel's subscriber count, refreshed on sync.
alter table public.media_subs add column if not exists subscribers bigint;
