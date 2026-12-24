-- Work efforts logged against a workstream: what was done, when and for how long.
alter table public.activity_log add column if not exists workstream_id uuid references public.workstreams(id) on delete set null;
alter table public.activity_log add column if not exists hours numeric;
alter table public.activity_log add column if not exists kind text check (kind in ('work'));
create index if not exists activity_ws_idx on public.activity_log(workstream_id, at desc);
