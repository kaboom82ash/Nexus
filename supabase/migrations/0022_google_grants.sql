-- Server-side Google sign-in ("Stay signed in").
-- Holds one encrypted Google refresh token per user. The browser can never
-- read this table: row level security is on with no policies, and the anon /
-- authenticated roles have no grants. Only the google-token Edge Function,
-- using the service role, reads or writes it.
create table if not exists public.google_grants (
  user_id uuid primary key references auth.users(id) on delete cascade,
  client_id text not null,
  refresh_token_enc text not null,
  scopes text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.google_grants enable row level security;
revoke all on public.google_grants from anon, authenticated;
