-- Extra Gmail inboxes: one encrypted refresh token per (user, Google account),
-- read-only Gmail access. Like google_grants, the browser can never read this
-- table (RLS on, no policies, no grants); only the google-token Edge Function does.
create table if not exists public.google_accounts (
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  client_id text not null,
  refresh_token_enc text not null,
  scopes text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, email)
);
alter table public.google_accounts enable row level security;
revoke all on public.google_accounts from anon, authenticated;

-- Which inboxes a project's email comes from ('primary' = the main sign-in).
alter table public.projects add column if not exists mail_accounts jsonb;
