-- Login sessions and failed-login tracking for shop and admin users.
-- Only app_service (server-side login code) can touch these tables.

create table public.sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.users (id) on delete cascade,
  token_hash text not null unique,   -- sha256 of the cookie token; the token itself is never stored
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_user_idx on public.sessions (user_id);
create index sessions_expires_idx on public.sessions (expires_at);

create table public.login_failures (
  id        bigint generated always as identity primary key,
  email     text not null,
  failed_at timestamptz not null default now()
);
create index login_failures_email_idx on public.login_failures (email, failed_at);

alter table public.sessions enable row level security;
alter table public.login_failures enable row level security;

revoke all on public.sessions, public.login_failures from public, app_anon, app_authenticated;
grant all on public.sessions, public.login_failures to app_service;
grant usage on sequence public.login_failures_id_seq to app_service;
