-- Tools for drivers and shops:
--   reminders, driver cancel, "suggest other times", "car's ready",
--   shop updates with photos and driver approval, "call me first",
--   waitlist, tire-season alerts, and a private calendar feed per shop.
-- The privacy rule is unchanged: driver contact stays in booking_contacts
-- behind its row-level security, and a cancelled booking hides it again.

-- -----------------------------------------------------------------------------
-- Booking columns
-- -----------------------------------------------------------------------------
alter table public.bookings
  add column call_first            boolean not null default false,
  add column cancelled_by          text check (cancelled_by in ('driver', 'shop', 'admin')),
  add column reminder_eve_sent_at  timestamptz,
  add column reminder_soon_sent_at timestamptz,
  add column ready_at              timestamptz,
  add column alt_times             timestamptz[] not null default '{}'
    check (cardinality(alt_times) <= 3),
  add column rebooked_as           uuid references public.bookings (id) on delete set null,
  add column rebooked_from         uuid references public.bookings (id) on delete set null;

grant select (call_first, cancelled_by, ready_at, alt_times, rebooked_as, rebooked_from)
  on public.bookings to app_authenticated;

-- Private calendar feed link per shop (readable by its members through shops_read).
alter table public.shops
  add column calendar_token uuid not null unique default gen_random_uuid();
grant update (calendar_token) on public.shops to app_authenticated;  -- owner-only update policy applies

-- -----------------------------------------------------------------------------
-- Shop inbox view: new columns at the end
-- -----------------------------------------------------------------------------
create or replace view public.shop_booking_inbox
with (security_invoker = true) as
select b.id, b.shop_id, b.job_id, j.name as job_name,
       b.status, b.start_at, b.end_at, b.requested_at, b.expires_at,
       b.vehicle_year, b.vehicle_make, b.vehicle_model, b.problem,
       b.responded_at, b.completed_at, b.no_show_at, b.cancelled_at,
       (b.status = 'confirmed' and coalesce(b.dropoff_until, b.start_at) <= now()) as needs_outcome,
       (c.booking_id is not null) as contact_visible,
       c.customer_name, c.customer_phone, c.customer_email,
       b.is_dropoff, b.dropoff_until,
       b.call_first, b.ready_at, b.cancelled_by, b.alt_times, b.rebooked_from
from public.bookings b
join public.jobs j on j.id = b.job_id
left join public.booking_contacts c on c.booking_id = b.id;

-- -----------------------------------------------------------------------------
-- Driver: cancel from the status link (or by replying C)
-- -----------------------------------------------------------------------------
create function public.cancel_booking_by_driver(p_token uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  b public.bookings;
begin
  select * into b from public.bookings where public_token = p_token for update;
  if not found then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if b.status not in ('pending', 'confirmed') then
    raise exception 'booking is %, it can no longer be cancelled', b.status using errcode = 'P0001';
  end if;
  if coalesce(b.dropoff_until, b.start_at) <= now() then
    raise exception 'the appointment has already started' using errcode = 'P0001';
  end if;
  update public.bookings
     set status = 'cancelled', cancelled_at = now(), cancelled_by = 'driver'
   where id = b.id;
  return b.id;
end;
$$;
revoke all on function public.cancel_booking_by_driver(uuid) from public, app_anon, app_authenticated;
grant execute on function public.cancel_booking_by_driver(uuid) to app_anon, app_service;

-- -----------------------------------------------------------------------------
-- Shop: decline but suggest up to 3 other start times
-- -----------------------------------------------------------------------------
create function public.decline_booking_with_times(p_booking_id uuid, p_times timestamptz[])
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_times timestamptz[];
begin
  select coalesce(array_agg(distinct t order by t), '{}') into v_times
    from unnest(coalesce(p_times, '{}')) as t
   where t > now();
  if cardinality(v_times) > 3 then
    raise exception 'suggest at most 3 times' using errcode = '22023';
  end if;
  perform public.decline_booking(p_booking_id);   -- checks membership and status
  update public.bookings set alt_times = v_times where id = p_booking_id;
end;
$$;
revoke all on function public.decline_booking_with_times(uuid, timestamptz[]) from public, app_anon, app_authenticated;
grant execute on function public.decline_booking_with_times(uuid, timestamptz[]) to app_authenticated;

-- Driver takes one of the suggested times. The shop offered it, so the new
-- booking is confirmed straight away (and its contact becomes visible to the
-- shop, as for any confirmed booking). Server-side only (app_service).
create function public.take_suggested_time(p_token uuid, p_start_at timestamptz)
returns table (booking_id uuid, public_token uuid)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  old public.bookings;
  v_duration integer;
  v_new public.bookings;
begin
  select * into old from public.bookings where public_token = p_token for update;
  if not found then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if old.status <> 'declined' or old.rebooked_as is not null or not (p_start_at = any (old.alt_times)) then
    raise exception 'that time is not on offer' using errcode = 'P0001';
  end if;

  perform 1 from public.shops s where s.id = old.shop_id for update;
  if not exists (
    select 1 from public.available_start_times(old.job_id, (p_start_at at time zone 'America/Halifax')::date) t
     where t = p_start_at
  ) then
    raise exception 'that time is no longer available' using errcode = 'P0001';
  end if;

  select j.duration_minutes into v_duration from public.jobs j where j.id = old.job_id;

  insert into public.bookings (
    shop_id, job_id, start_at, end_at, status, expires_at, responded_at,
    vehicle_year, vehicle_make, vehicle_model, problem, call_first,
    terms_version, terms_accepted_at, rebooked_from
  ) values (
    old.shop_id, old.job_id, p_start_at, p_start_at + make_interval(mins => v_duration), 'confirmed', now(), now(),
    old.vehicle_year, old.vehicle_make, old.vehicle_model, old.problem, old.call_first,
    old.terms_version, now(), old.id
  )
  returning * into v_new;

  insert into public.booking_contacts (booking_id, customer_name, customer_phone, customer_email, sms_consent_at)
  select v_new.id, c.customer_name, c.customer_phone, c.customer_email, c.sms_consent_at
    from public.booking_contacts c where c.booking_id = old.id;

  update public.bookings set rebooked_as = v_new.id where id = old.id;

  return query select v_new.id, v_new.public_token;
end;
$$;
revoke all on function public.take_suggested_time(uuid, timestamptz) from public, app_anon, app_authenticated;
grant execute on function public.take_suggested_time(uuid, timestamptz) to app_service;

-- -----------------------------------------------------------------------------
-- Shop: "car's ready for pickup"
-- -----------------------------------------------------------------------------
create function public.mark_booking_ready(p_booking_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  b public.bookings;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or not private.is_shop_member(b.shop_id) then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if b.status not in ('confirmed', 'completed') then
    raise exception 'booking is %, only confirmed bookings can be marked ready', b.status using errcode = 'P0001';
  end if;
  if b.start_at > now() then
    raise exception 'appointment has not started yet' using errcode = 'P0001';
  end if;
  if b.ready_at is not null then
    raise exception 'already marked ready' using errcode = 'P0001';
  end if;
  update public.bookings set ready_at = now() where id = b.id;
end;
$$;
revoke all on function public.mark_booking_ready(uuid) from public, app_anon, app_authenticated;
grant execute on function public.mark_booking_ready(uuid) to app_authenticated;

-- -----------------------------------------------------------------------------
-- Shop updates to the driver, with photos and an optional approval request
-- -----------------------------------------------------------------------------
create table public.booking_updates (
  id             uuid primary key default gen_random_uuid(),
  booking_id     uuid not null references public.bookings (id) on delete cascade,
  shop_id        uuid not null references public.shops (id) on delete cascade,
  created_by     uuid references public.users (id) on delete set null,
  message        text not null check (char_length(message) between 1 and 1000),
  price_cents    integer check (price_cents between 0 and 10000000),
  needs_approval boolean not null default false,
  response       text check (response in ('approved', 'declined')),
  responded_at   timestamptz,
  created_at     timestamptz not null default now()
);
create index booking_updates_booking_idx on public.booking_updates (booking_id, created_at);

create table public.booking_photos (
  id           uuid primary key default gen_random_uuid(),
  update_id    uuid not null references public.booking_updates (id) on delete cascade,
  booking_id   uuid not null references public.bookings (id) on delete cascade,
  shop_id      uuid not null references public.shops (id) on delete cascade,
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'image/gif')),
  bytes        bytea not null check (octet_length(bytes) <= 8 * 1024 * 1024),
  created_at   timestamptz not null default now()
);
create index booking_photos_update_idx on public.booking_photos (update_id);

alter table public.booking_updates enable row level security;
alter table public.booking_photos  enable row level security;
grant all on public.booking_updates, public.booking_photos to app_service;
grant select on public.booking_updates, public.booking_photos to app_authenticated;

create policy booking_updates_read on public.booking_updates
  for select to app_authenticated
  using (private.is_shop_member(shop_id) or (select private.is_admin()));
create policy booking_photos_read on public.booking_photos
  for select to app_authenticated
  using (private.is_shop_member(shop_id) or (select private.is_admin()));

-- Only for bookings the shop has accepted (where it already has the contact).
create function public.add_booking_update(
  p_booking_id uuid, p_message text, p_price_cents integer, p_needs_approval boolean)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  b public.bookings;
  v_id uuid;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found or not private.is_shop_member(b.shop_id) then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if b.status not in ('confirmed', 'completed') then
    raise exception 'updates can only be sent for accepted bookings' using errcode = 'P0001';
  end if;
  insert into public.booking_updates (booking_id, shop_id, created_by, message, price_cents, needs_approval)
  values (b.id, b.shop_id, private.current_user_id(), p_message, p_price_cents, coalesce(p_needs_approval, false))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.add_booking_update(uuid, text, integer, boolean) from public, app_anon, app_authenticated;
grant execute on function public.add_booking_update(uuid, text, integer, boolean) to app_authenticated;

create function public.add_booking_photo(p_update_id uuid, p_content_type text, p_bytes bytea)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  u public.booking_updates;
  v_id uuid;
begin
  select * into u from public.booking_updates where id = p_update_id;
  if not found or not private.is_shop_member(u.shop_id) then
    raise exception 'update not found' using errcode = 'P0002';
  end if;
  if (select count(*) from public.booking_photos where update_id = u.id) >= 6 then
    raise exception 'at most 6 photos per update' using errcode = 'P0001';
  end if;
  insert into public.booking_photos (update_id, booking_id, shop_id, content_type, bytes)
  values (u.id, u.booking_id, u.shop_id, p_content_type, p_bytes)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.add_booking_photo(uuid, text, bytea) from public, app_anon, app_authenticated;
grant execute on function public.add_booking_photo(uuid, text, bytea) to app_authenticated;

-- Driver side, keyed by the status-link token.
create function public.booking_extras(p_token uuid)
returns table (
  call_first    boolean,
  ready_at      timestamptz,
  cancelled_by  text,
  alt_times     timestamptz[],
  rebooked_token uuid,
  can_cancel    boolean
)
language sql stable security definer set search_path = ''
as $$
  select b.call_first, b.ready_at, b.cancelled_by, b.alt_times,
         (select r.public_token from public.bookings r where r.id = b.rebooked_as),
         (b.status in ('pending', 'confirmed') and coalesce(b.dropoff_until, b.start_at) > now())
  from public.bookings b
  where b.public_token = p_token;
$$;
revoke all on function public.booking_extras(uuid) from public, app_anon, app_authenticated;
grant execute on function public.booking_extras(uuid) to app_anon, app_service;

create function public.booking_updates_for_token(p_token uuid)
returns table (
  id uuid, message text, price_cents integer, needs_approval boolean,
  response text, responded_at timestamptz, created_at timestamptz, photo_ids uuid[]
)
language sql stable security definer set search_path = ''
as $$
  select u.id, u.message, u.price_cents, u.needs_approval, u.response, u.responded_at, u.created_at,
         coalesce((select array_agg(p.id order by p.created_at) from public.booking_photos p where p.update_id = u.id), '{}')
  from public.booking_updates u
  join public.bookings b on b.id = u.booking_id
  where b.public_token = p_token
  order by u.created_at;
$$;
revoke all on function public.booking_updates_for_token(uuid) from public, app_anon, app_authenticated;
grant execute on function public.booking_updates_for_token(uuid) to app_anon, app_service;

create function public.booking_photo_for_token(p_token uuid, p_photo_id uuid)
returns table (content_type text, bytes bytea)
language sql stable security definer set search_path = ''
as $$
  select p.content_type, p.bytes
  from public.booking_photos p
  join public.bookings b on b.id = p.booking_id
  where p.id = p_photo_id and b.public_token = p_token;
$$;
revoke all on function public.booking_photo_for_token(uuid, uuid) from public, app_anon, app_authenticated;
grant execute on function public.booking_photo_for_token(uuid, uuid) to app_anon, app_service;

-- Driver approves or declines extra work. Returns the booking id (for the shop notice).
create function public.respond_to_update(p_token uuid, p_update_id uuid, p_response text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_booking uuid;
begin
  if p_response not in ('approved', 'declined') then
    raise exception 'response must be approved or declined' using errcode = '22023';
  end if;
  update public.booking_updates u
     set response = p_response, responded_at = now()
    from public.bookings b
   where u.id = p_update_id and b.id = u.booking_id and b.public_token = p_token
     and u.needs_approval and u.response is null
  returning u.booking_id into v_booking;
  if v_booking is null then
    raise exception 'nothing to answer' using errcode = 'P0001';
  end if;
  return v_booking;
end;
$$;
revoke all on function public.respond_to_update(uuid, uuid, text) from public, app_anon, app_authenticated;
grant execute on function public.respond_to_update(uuid, uuid, text) to app_anon, app_service;

-- -----------------------------------------------------------------------------
-- Waitlist ("text me if something opens up") and seasonal alerts.
-- Server-side only (app_service); admins can read them.
-- -----------------------------------------------------------------------------
create table public.waitlist (
  id          uuid primary key default gen_random_uuid(),
  phone       text not null,
  category    public.job_category not null,
  date        date not null,
  where_text  text not null check (char_length(where_text) <= 60),
  lat         double precision not null,
  lng         double precision not null,
  consent_at  timestamptz not null,
  created_at  timestamptz not null default now(),
  notified_at timestamptz,
  unique (phone, category, date)
);

create table public.season_alerts (
  id              uuid primary key default gen_random_uuid(),
  phone           text not null,
  postal_code     text check (char_length(postal_code) <= 60),
  category        public.job_category not null default 'tires',
  consent_at      timestamptz not null,
  created_at      timestamptz not null default now(),
  last_sent_at    timestamptz,
  unsubscribed_at timestamptz,
  unique (phone, category)
);

alter table public.waitlist      enable row level security;
alter table public.season_alerts enable row level security;
grant all on public.waitlist, public.season_alerts to app_service;
grant select on public.waitlist, public.season_alerts to app_authenticated;
create policy waitlist_admin_read on public.waitlist
  for select to app_authenticated using ((select private.is_admin()));
create policy season_alerts_admin_read on public.season_alerts
  for select to app_authenticated using ((select private.is_admin()));
