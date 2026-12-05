-- Outbound texts and emails (sent, or logged when no provider is set up),
-- app settings, a 30-minute booking lead time, and more fields on the
-- driver status page.

create type public.message_channel as enum ('sms', 'email');
create type public.message_status as enum ('logged', 'sent', 'failed');

create table public.outbound_messages (
  id          uuid primary key default gen_random_uuid(),
  channel     public.message_channel not null,
  kind        text not null,            -- e.g. request_received, shop_new_request, confirmed
  to_address  text not null,
  subject     text,
  body        text not null,
  booking_id  uuid references public.bookings (id) on delete set null,
  invoice_id  uuid references public.invoices (id) on delete set null,
  status      public.message_status not null,
  provider_id text,
  error       text,
  created_at  timestamptz not null default now()
);
create index outbound_messages_created_idx on public.outbound_messages (created_at desc);
create index outbound_messages_booking_idx on public.outbound_messages (booking_id);

-- Contains driver contact details: admin only.
alter table public.outbound_messages enable row level security;
revoke all on public.outbound_messages from public, app_anon, app_authenticated;
grant select on public.outbound_messages to app_authenticated;
grant all on public.outbound_messages to app_service;
create policy outbound_messages_admin_read on public.outbound_messages
  for select to app_authenticated using ((select private.is_admin()));

create table public.app_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from public, app_anon, app_authenticated;
grant all on public.app_settings to app_service;

-- Same rule as before, plus a 30-minute lead time so a shop has a chance to
-- answer before the appointment starts.
create or replace function public.available_start_times(p_job_id uuid, p_date date)
returns setof timestamptz
language sql stable security definer set search_path = ''
as $$
  with job as (
    select j.shop_id, j.duration_minutes
    from public.jobs j
    join public.shops s on s.id = j.shop_id
    where j.id = p_job_id and j.active and s.status = 'active'
  ),
  blocks as (
    select ab.start_time, ab.end_time, ab.bays
    from public.availability_blocks ab
    join job on ab.shop_id = job.shop_id
    where ab.date = p_date
       or (ab.repeat_weekly and ab.date <= p_date
           and extract(isodow from ab.date) = extract(isodow from p_date))
  ),
  candidates as (
    select bl.bays,
           (t at time zone 'America/Halifax') as start_at,
           ((t + make_interval(mins => job.duration_minutes)) at time zone 'America/Halifax') as end_at
    from blocks bl
    cross join job
    cross join lateral generate_series(
      p_date + make_interval(secs => (ceil(extract(epoch from bl.start_time) / 900) * 900)::double precision),
      p_date + bl.end_time - make_interval(mins => job.duration_minutes),
      interval '15 minutes'
    ) as t
  )
  select distinct c.start_at
  from candidates c
  cross join job
  where c.start_at > now() + interval '30 minutes'
    and (
      select count(*)
      from public.bookings bk
      where bk.shop_id = job.shop_id
        and (bk.status = 'confirmed' or (bk.status = 'pending' and bk.expires_at > now()))
        and bk.start_at < c.end_at
        and bk.end_at > c.start_at
    ) < c.bays
  order by 1;
$$;

-- Status page needs the job type and shop for "find another time".
drop function public.get_booking_status(uuid);
create function public.get_booking_status(p_token uuid)
returns table (
  status        public.booking_status,
  start_at      timestamptz,
  end_at        timestamptz,
  expires_at    timestamptz,
  requested_at  timestamptz,
  job_id        uuid,
  job_name      text,
  job_category  public.job_category,
  shop_slug     text,
  shop_name     text,
  shop_phone    text,
  shop_address  text,
  shop_postal_code text
)
language sql stable security definer set search_path = ''
as $$
  select b.status, b.start_at, b.end_at, b.expires_at, b.requested_at,
         j.id, j.name, j.category, s.slug, s.name, s.phone,
         s.address_line || ', ' || s.city || ', ' || s.province || ' ' || s.postal_code,
         s.postal_code
  from public.bookings b
  join public.jobs j on j.id = b.job_id
  join public.shops s on s.id = b.shop_id
  where b.public_token = p_token;
$$;
revoke all on function public.get_booking_status(uuid) from public, app_anon, app_authenticated;
grant execute on function public.get_booking_status(uuid) to app_anon, app_authenticated, app_service;
