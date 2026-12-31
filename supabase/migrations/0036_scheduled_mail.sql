-- Scheduled send: a Gmail draft set to go at a time.
-- With auto_send on, pg_cron looks once a minute for drafts whose time has come
-- and calls the `mail-send` Edge Function, which sends each draft from its own
-- inbox with the server-held Google key (google_grants / google_accounts).
-- With auto_send off, nothing is sent: the app sets a reminder at that time with
-- a link to the draft. The email's text stays in Gmail; only the draft's ids,
-- subject and recipients are kept here.
create table if not exists public.scheduled_mail (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  account text not null default 'primary',
  draft_id text not null,
  message_id text,
  thread_id text,
  subject text not null default '',
  recipients text not null default '',
  send_at timestamptz not null,
  auto_send boolean not null default true,
  status text not null default 'scheduled' check (status in ('scheduled','sending','sent','failed','cancelled')),
  sent_at timestamptz,
  error text,
  reminder_id uuid references public.reminders(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists scheduled_mail_user_idx on public.scheduled_mail(user_id);
create index if not exists scheduled_mail_due_idx on public.scheduled_mail(send_at) where status = 'scheduled' and auto_send;
create index if not exists scheduled_mail_reminder_idx on public.scheduled_mail(reminder_id);

alter table public.scheduled_mail enable row level security;
drop policy if exists "own rows" on public.scheduled_mail;
create policy "own rows" on public.scheduled_mail for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop trigger if exists touch_updated_at on public.scheduled_mail;
create trigger touch_updated_at before update on public.scheduled_mail
  for each row execute function public.planner_touch_updated_at();
do $$ begin
  alter publication supabase_realtime add table public.scheduled_mail;
exception when duplicate_object then null;
end $$;
grant select, insert, update, delete on public.scheduled_mail to service_role;
grant select, insert on public.reminders to service_role;

-- Drafts set to send automatically whose time has come (within the last day,
-- so a long outage does not send old mail without asking).
create or replace function public.mail_send_due()
returns setof public.scheduled_mail
language sql stable set search_path = '' as $$
  select * from public.scheduled_mail m
  where m.status = 'scheduled' and m.auto_send
    and m.send_at <= now() and m.send_at > now() - interval '1 day'
$$;

-- Marks them as sending and returns them, so two runs never send the same draft.
create or replace function public.mail_send_claim()
returns table (id uuid, user_id uuid, account text, draft_id text, subject text, message_id text)
language sql set search_path = '' as $$
  update public.scheduled_mail m set status = 'sending'
  where m.status = 'scheduled'
    and m.id in (
      select x.id from public.scheduled_mail x
      where x.status = 'scheduled' and x.auto_send
        and x.send_at <= now() and x.send_at > now() - interval '1 day'
      for update skip locked
    )
  returning m.id, m.user_id, m.account, m.draft_id, m.subject, m.message_id
$$;

create or replace function public.mail_send_tick()
returns void language plpgsql set search_path = '' as $$
declare
  c public.push_config;
begin
  select * into c from public.push_config;
  if c.function_url is not null and exists (select 1 from public.mail_send_due()) then
    perform net.http_post(
      url := replace(c.function_url, '/functions/v1/push', '/functions/v1/mail-send'),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', c.tick_secret),
      body := '{"action":"tick"}'::jsonb
    );
  end if;
  -- A send that never finished (the function stopped mid-way) is shown as failed, not retried.
  update public.scheduled_mail set status = 'failed', error = 'The send did not finish. Check Gmail’s Sent folder before trying again.'
    where status = 'sending' and updated_at < now() - interval '10 minutes';
end $$;

revoke all on function public.mail_send_due(), public.mail_send_claim(), public.mail_send_tick() from public, anon, authenticated;
grant execute on function public.mail_send_due(), public.mail_send_claim() to service_role;

select cron.schedule('nexus-mail-send', '* * * * *', 'select public.mail_send_tick()');
