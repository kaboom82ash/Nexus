-- Reminders in the phone's Notification Center, even when Nexus is closed.
-- pg_cron looks once a minute for reminders that have come up; if there are
-- any, it calls the `push` Edge Function, which sends them (Web Push).
-- As with google_grants, the browser cannot read any of these tables.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- One row: the server's sending keys, filled in by the function on first use.
create table if not exists public.push_config (
  id boolean primary key default true check (id),
  public_key text,
  private_key text,
  function_url text,
  tick_secret text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
insert into public.push_config default values on conflict do nothing;

-- Browsers and Home Screen apps that asked to be notified.
create table if not exists public.push_devices (
  endpoint text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_devices_user_idx on public.push_devices(user_id);

-- What has been sent, so each reminder is sent once for each time it comes up.
create table if not exists public.push_sent (
  reminder_id uuid not null references public.reminders(id) on delete cascade,
  shows_at timestamptz not null,
  primary key (reminder_id, shows_at)
);

alter table public.push_config enable row level security;
alter table public.push_devices enable row level security;
alter table public.push_sent enable row level security;
revoke all on public.push_config, public.push_devices, public.push_sent from public, anon, authenticated;
grant select, insert, update, delete on public.push_config, public.push_devices, public.push_sent to service_role;
grant select on public.reminders to service_role;

-- Reminders that came up in the last hour and have not been sent. Older ones
-- are left alone, so turning this on does not release a backlog.
create or replace function public.push_due()
returns table (reminder_id uuid, shows_at timestamptz)
language sql stable set search_path = '' as $$
  select r.id, greatest(r.at, r.snoozed_until)
  from public.reminders r
  where r.done_at is null
    and greatest(r.at, r.snoozed_until) <= now()
    and greatest(r.at, r.snoozed_until) > now() - interval '1 hour'
    and exists (select 1 from public.push_devices d where d.user_id = r.user_id)
    and not exists (
      select 1 from public.push_sent s
      where s.reminder_id = r.id and s.shows_at = greatest(r.at, r.snoozed_until)
    )
$$;

-- Marks them as sent and returns them, so two runs never send the same one.
create or replace function public.push_claim()
returns table (reminder_id uuid, shows_at timestamptz, user_id uuid, title text, note text)
language sql set search_path = '' as $$
  with claimed as (
    insert into public.push_sent as s (reminder_id, shows_at)
    select d.reminder_id, d.shows_at from public.push_due() d
    on conflict do nothing
    returning s.reminder_id, s.shows_at
  )
  select c.reminder_id, c.shows_at, r.user_id, r.title, r.note
  from claimed c join public.reminders r on r.id = c.reminder_id
$$;

create or replace function public.push_tick()
returns void language plpgsql set search_path = '' as $$
declare
  c public.push_config;
begin
  select * into c from public.push_config;
  if c.function_url is not null and exists (select 1 from public.push_due()) then
    perform net.http_post(
      url := c.function_url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', c.tick_secret),
      body := '{"action":"tick"}'::jsonb
    );
  end if;
  -- Once an hour, clear old records.
  if extract(minute from now()) = 0 then
    delete from public.push_sent where shows_at < now() - interval '30 days';
    delete from cron.job_run_details
      where jobid in (select jobid from cron.job where jobname = 'nexus-push')
        and end_time < now() - interval '2 days';
  end if;
end $$;

revoke all on function public.push_due(), public.push_claim(), public.push_tick() from public, anon, authenticated;
grant execute on function public.push_due(), public.push_claim() to service_role;

select cron.schedule('nexus-push', '* * * * *', 'select public.push_tick()');
