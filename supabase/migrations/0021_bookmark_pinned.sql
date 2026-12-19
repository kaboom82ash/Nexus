-- References: any item can be pinned, bookmarks included.
alter table public.bookmarks add column if not exists pinned boolean not null default false;
