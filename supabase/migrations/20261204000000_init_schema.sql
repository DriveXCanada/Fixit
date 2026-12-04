-- =============================================================================
-- Fixit v1 schema: shops, jobs, availability, bookings, invoices, feedback.
--
-- PRIVACY RULE (enforced here, not in the UI):
--   A shop must not be able to read a driver's contact details (full name,
--   phone, email) until the shop has accepted the booking request.
--
-- How the database enforces it:
--   1. Contact details live in their own table, public.booking_contacts.
--      RLS works on rows, not columns, so keeping contacts out of
--      public.bookings is what lets RLS hide them while the rest of the
--      request stays readable.
--   2. booking_contacts has a single shop-facing SELECT policy: the row is
--      visible only if the caller owns the booking's shop AND the booking's
--      status is confirmed, completed or no_show. Pending, declined, expired
--      and cancelled requests never expose contacts to the shop.
--   3. Shops cannot write bookings directly (no INSERT/UPDATE/DELETE grant).
--      Status changes go through accept_booking / decline_booking /
--      mark_booking_outcome, which only allow legal transitions, so a shop
--      cannot flip an expired or declined request to "confirmed" to unlock
--      the contact, and cannot accept a request past its expires_at even
--      if the expiry job has not run yet.
--   4. Drivers have no accounts in v1. Requests are created server-side
--      (service role) through create_booking_request. The anon role has no
--      table access at all; it reads public data through views that expose
--      only public columns.
--   5. The shop inbox view (shop_booking_inbox) is security_invoker, so it
--      runs under the caller's RLS: contact columns come back NULL until the
--      booking is accepted.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- Helpers live in a schema PostgREST does not expose, so they are usable in
-- policies but not callable as RPC endpoints.
create schema if not exists private;
grant usage on schema private to authenticated;

-- -----------------------------------------------------------------------------
-- Types
-- -----------------------------------------------------------------------------
create type public.shop_status as enum ('pending', 'active', 'paused');

create type public.booking_status as enum (
  'pending',    -- request sent, waiting for shop (contact hidden)
  'confirmed',  -- shop accepted (contact visible to shop)
  'declined',   -- shop declined (contact stays hidden)
  'expired',    -- shop did not answer before expires_at (contact stays hidden)
  'cancelled',  -- cancelled (contact hidden; see open question on late cancels)
  'completed',  -- job done (contact visible)
  'no_show'     -- driver did not show (contact visible)
);

create type public.invoice_status as enum ('draft', 'sent', 'paid', 'void');

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create table public.admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.shops (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null unique references auth.users (id) on delete restrict,
  -- public profile
  slug               text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name               text not null check (char_length(name) between 2 and 120),
  description        text check (char_length(description) <= 2000),
  public_phone       text,
  address_line       text not null,
  city               text not null,
  province           text not null default 'NS' check (province ~ '^[A-Z]{2}$'),
  postal_code        text not null check (postal_code ~ '^[A-Z][0-9][A-Z] ?[0-9][A-Z][0-9]$'),
  lat                double precision check (lat between -90 and 90),
  lng                double precision check (lng between -180 and 180),
  -- private: never exposed to anon or to other shops
  notify_email       text not null,
  notify_sms_phone   text check (notify_sms_phone ~ '^\+1[2-9][0-9]{9}$'),
  billing_email      text,
  stripe_customer_id text,
  status             public.shop_status not null default 'pending',
  created_at         timestamptz not null default now()
);

create table public.jobs (
  id               uuid primary key default gen_random_uuid(),
  shop_id          uuid not null references public.shops (id) on delete cascade,
  name             text not null check (char_length(name) between 2 and 120),
  description      text check (char_length(description) <= 1000),
  duration_minutes integer not null check (duration_minutes between 15 and 480),
  price_from_cents integer check (price_from_cents >= 0),
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  unique (id, shop_id) -- target of the bookings (job_id, shop_id) FK
);
create index jobs_shop_id_idx on public.jobs (shop_id);

create table public.availability_blocks (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references public.shops (id) on delete cascade,
  starts_at  timestamptz not null,
  ends_at    timestamptz not null,
  bays       smallint not null default 1 check (bays between 1 and 20),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index availability_blocks_shop_time_idx on public.availability_blocks (shop_id, starts_at);

-- Everything a shop may see BEFORE accepting. No contact details here.
create table public.bookings (
  id                uuid primary key default gen_random_uuid(),
  -- Secret for the driver's status page link. Not granted to shops.
  public_token      uuid not null unique default gen_random_uuid(),
  shop_id           uuid not null references public.shops (id) on delete restrict,
  job_id            uuid not null,
  starts_at         timestamptz not null,
  ends_at           timestamptz not null,
  status            public.booking_status not null default 'pending',
  expires_at        timestamptz not null,
  driver_first_name text not null check (char_length(driver_first_name) between 1 and 40),
  vehicle_year      smallint check (vehicle_year between 1950 and 2100),
  vehicle_make      text check (char_length(vehicle_make) <= 40),
  vehicle_model     text check (char_length(vehicle_model) <= 60),
  notes             text check (char_length(notes) <= 500),
  decline_reason    text check (char_length(decline_reason) <= 300),
  responded_at      timestamptz,
  outcome_at        timestamptz,
  no_show_disputed  boolean not null default false,
  fee_cents         integer check (fee_cents >= 0),
  feedback_sent_at  timestamptz,
  created_at        timestamptz not null default now(),
  check (ends_at > starts_at),
  foreign key (job_id, shop_id) references public.jobs (id, shop_id) on delete restrict
);
create index bookings_shop_starts_idx on public.bookings (shop_id, starts_at);
create index bookings_pending_expiry_idx on public.bookings (expires_at) where status = 'pending';

-- Driver contact details. Readable by a shop only after it accepts.
create table public.booking_contacts (
  booking_id     uuid primary key references public.bookings (id) on delete cascade,
  full_name      text not null check (char_length(full_name) between 1 and 120),
  phone          text not null check (phone ~ '^\+1[2-9][0-9]{9}$'), -- E.164, NANP
  email          text check (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  sms_consent_at timestamptz not null, -- CASL: when the driver agreed to texts
  created_at     timestamptz not null default now()
);

create table public.invoices (
  id                  uuid primary key default gen_random_uuid(),
  shop_id             uuid not null references public.shops (id) on delete restrict,
  period_start        date not null,
  period_end          date not null,
  status              public.invoice_status not null default 'draft',
  subtotal_cents      integer not null default 0 check (subtotal_cents >= 0),
  tax_cents           integer not null default 0 check (tax_cents >= 0),
  total_cents         integer not null default 0 check (total_cents >= 0),
  stripe_payment_link text,
  sent_at             timestamptz,
  paid_at             timestamptz,
  created_at          timestamptz not null default now(),
  check (period_end >= period_start),
  unique (shop_id, period_start)
);

create table public.invoice_lines (
  id           uuid primary key default gen_random_uuid(),
  invoice_id   uuid not null references public.invoices (id) on delete cascade,
  booking_id   uuid unique references public.bookings (id) on delete restrict,
  description  text not null,
  amount_cents integer not null
);
create index invoice_lines_invoice_idx on public.invoice_lines (invoice_id);

-- Driver replies to the post-service feedback text. Admin-only in v1.
create table public.feedback (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid not null references public.bookings (id) on delete cascade,
  body        text not null check (char_length(body) <= 1600),
  received_at timestamptz not null default now()
);
create index feedback_booking_idx on public.feedback (booking_id);

-- -----------------------------------------------------------------------------
-- Policy helpers (SECURITY DEFINER so they can look at shops/admins without
-- recursing through those tables' own policies)
-- -----------------------------------------------------------------------------
create function private.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()));
$$;

create function private.owns_shop(p_shop_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.shops s
    where s.id = p_shop_id and s.owner_id = (select auth.uid())
  );
$$;

-- The single definition of "shop may see the driver's contact".
create function private.contact_visible_to_shop(p_status public.booking_status)
returns boolean
language sql immutable set search_path = ''
as $$
  select p_status in ('confirmed', 'completed', 'no_show');
$$;

revoke all on function private.is_admin() from public;
revoke all on function private.owns_shop(uuid) from public;
revoke all on function private.contact_visible_to_shop(public.booking_status) from public;
grant execute on function private.is_admin() to authenticated;
grant execute on function private.owns_shop(uuid) to authenticated;
grant execute on function private.contact_visible_to_shop(public.booking_status) to authenticated;

-- -----------------------------------------------------------------------------
-- Table privileges. Supabase grants ALL to anon/authenticated by default;
-- take that away and grant back only what each role needs. RLS then limits
-- which rows those grants reach.
-- -----------------------------------------------------------------------------
revoke all on table
  public.admins, public.shops, public.jobs, public.availability_blocks,
  public.bookings, public.booking_contacts, public.invoices,
  public.invoice_lines, public.feedback
from anon, authenticated;

grant all on table
  public.admins, public.shops, public.jobs, public.availability_blocks,
  public.bookings, public.booking_contacts, public.invoices,
  public.invoice_lines, public.feedback
to service_role;

grant select on public.admins to authenticated;

grant select on public.shops to authenticated;
grant insert (owner_id, slug, name, description, public_phone, address_line, city,
              province, postal_code, lat, lng, notify_email, notify_sms_phone, billing_email)
  on public.shops to authenticated;
-- No owner_id, status or stripe_customer_id: shops cannot transfer, un-pause
-- or re-point billing themselves.
grant update (slug, name, description, public_phone, address_line, city,
              province, postal_code, lat, lng, notify_email, notify_sms_phone, billing_email)
  on public.shops to authenticated;

grant select, insert, update, delete on public.jobs to authenticated;
grant select, insert, update, delete on public.availability_blocks to authenticated;

-- Read-only for shops, and without public_token (the driver's status link).
grant select (id, shop_id, job_id, starts_at, ends_at, status, expires_at,
              driver_first_name, vehicle_year, vehicle_make, vehicle_model, notes,
              decline_reason, responded_at, outcome_at, no_show_disputed, fee_cents,
              feedback_sent_at, created_at)
  on public.bookings to authenticated;

grant select on public.booking_contacts to authenticated;
grant select on public.invoices to authenticated;
grant select on public.invoice_lines to authenticated;
grant select on public.feedback to authenticated;

-- -----------------------------------------------------------------------------
-- Row-level security
-- -----------------------------------------------------------------------------
alter table public.admins              enable row level security;
alter table public.shops               enable row level security;
alter table public.jobs                enable row level security;
alter table public.availability_blocks enable row level security;
alter table public.bookings            enable row level security;
alter table public.booking_contacts    enable row level security;
alter table public.invoices            enable row level security;
alter table public.invoice_lines       enable row level security;
alter table public.feedback            enable row level security;

-- admins
create policy admins_read_self on public.admins
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));

-- shops
create policy shops_owner_or_admin_read on public.shops
  for select to authenticated
  using (owner_id = (select auth.uid()) or (select private.is_admin()));

create policy shops_owner_insert on public.shops
  for insert to authenticated
  with check (owner_id = (select auth.uid()) and status = 'pending');

create policy shops_owner_update on public.shops
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- jobs
create policy jobs_owner_or_admin_read on public.jobs
  for select to authenticated
  using (private.owns_shop(shop_id) or (select private.is_admin()));
create policy jobs_owner_insert on public.jobs
  for insert to authenticated with check (private.owns_shop(shop_id));
create policy jobs_owner_update on public.jobs
  for update to authenticated
  using (private.owns_shop(shop_id)) with check (private.owns_shop(shop_id));
create policy jobs_owner_delete on public.jobs
  for delete to authenticated using (private.owns_shop(shop_id));

-- availability_blocks
create policy availability_owner_or_admin_read on public.availability_blocks
  for select to authenticated
  using (private.owns_shop(shop_id) or (select private.is_admin()));
create policy availability_owner_insert on public.availability_blocks
  for insert to authenticated with check (private.owns_shop(shop_id));
create policy availability_owner_update on public.availability_blocks
  for update to authenticated
  using (private.owns_shop(shop_id)) with check (private.owns_shop(shop_id));
create policy availability_owner_delete on public.availability_blocks
  for delete to authenticated using (private.owns_shop(shop_id));

-- bookings: shops read their own requests (minus contact, which is not in
-- this table). No write policies: writes go through the functions below.
create policy bookings_owner_or_admin_read on public.bookings
  for select to authenticated
  using (private.owns_shop(shop_id) or (select private.is_admin()));

-- booking_contacts: THE privacy rule.
create policy booking_contacts_shop_read_after_accept on public.booking_contacts
  for select to authenticated
  using (
    exists (
      select 1
      from public.bookings b
      where b.id = booking_contacts.booking_id
        and private.owns_shop(b.shop_id)
        and private.contact_visible_to_shop(b.status)
    )
  );

create policy booking_contacts_admin_read on public.booking_contacts
  for select to authenticated
  using ((select private.is_admin()));

-- invoices
create policy invoices_owner_or_admin_read on public.invoices
  for select to authenticated
  using (private.owns_shop(shop_id) or (select private.is_admin()));

create policy invoice_lines_owner_or_admin_read on public.invoice_lines
  for select to authenticated
  using (
    (select private.is_admin())
    or exists (
      select 1 from public.invoices i
      where i.id = invoice_lines.invoice_id and private.owns_shop(i.shop_id)
    )
  );

-- feedback: admin only in v1
create policy feedback_admin_read on public.feedback
  for select to authenticated
  using ((select private.is_admin()));

-- -----------------------------------------------------------------------------
-- Views
-- -----------------------------------------------------------------------------

-- Public search data. These run with the view owner's rights on purpose
-- (security_invoker = false): anon has no access to public.shops/public.jobs,
-- and the view is the only way to read them, limited to public columns of
-- active shops. The Supabase linter flags definer views; this is deliberate.
create view public.public_shops
with (security_invoker = false, security_barrier = true) as
select s.id, s.slug, s.name, s.description, s.public_phone,
       s.address_line, s.city, s.province, s.postal_code, s.lat, s.lng
from public.shops s
where s.status = 'active';

create view public.public_jobs
with (security_invoker = false, security_barrier = true) as
select j.id, j.shop_id, j.name, j.description, j.duration_minutes, j.price_from_cents
from public.jobs j
join public.shops s on s.id = j.shop_id
where s.status = 'active' and j.active;

revoke all on public.public_shops, public.public_jobs from anon, authenticated;
grant select on public.public_shops, public.public_jobs to anon, authenticated;

-- Shop requests inbox. security_invoker = true, so both tables are read
-- under the caller's RLS: the LEFT JOIN to booking_contacts finds no row
-- (and the contact columns are NULL) until the booking is accepted.
create view public.shop_booking_inbox
with (security_invoker = true) as
select b.id, b.shop_id, b.job_id, j.name as job_name,
       b.status, b.starts_at, b.ends_at, b.expires_at,
       b.driver_first_name, b.vehicle_year, b.vehicle_make, b.vehicle_model, b.notes,
       b.decline_reason, b.responded_at, b.outcome_at, b.no_show_disputed, b.created_at,
       (c.booking_id is not null) as contact_visible,
       c.full_name as driver_full_name,
       c.phone     as driver_phone,
       c.email     as driver_email
from public.bookings b
join public.jobs j on j.id = b.job_id
left join public.booking_contacts c on c.booking_id = b.id;

revoke all on public.shop_booking_inbox from anon, authenticated;
grant select on public.shop_booking_inbox to authenticated;

-- -----------------------------------------------------------------------------
-- Functions
-- -----------------------------------------------------------------------------

-- Shop accepts a pending request. This is the only way contact details
-- become visible to a shop.
create function public.accept_booking(p_booking_id uuid)
returns public.shop_booking_inbox
language plpgsql security definer set search_path = ''
as $$
declare
  b public.bookings;
  result public.shop_booking_inbox;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or not private.owns_shop(b.shop_id) then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if b.status <> 'pending' then
    raise exception 'booking is %, only pending requests can be accepted', b.status
      using errcode = 'P0001';
  end if;
  if b.expires_at <= now() then
    raise exception 'booking request has expired' using errcode = 'P0001';
  end if;

  update public.bookings
     set status = 'confirmed', responded_at = now()
   where id = b.id;

  select i.* into result from public.shop_booking_inbox i where i.id = b.id;
  return result;
end;
$$;

create function public.decline_booking(p_booking_id uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  b public.bookings;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or not private.owns_shop(b.shop_id) then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if b.status <> 'pending' then
    raise exception 'booking is %, only pending requests can be declined', b.status
      using errcode = 'P0001';
  end if;

  update public.bookings
     set status = 'declined', responded_at = now(), decline_reason = p_reason
   where id = b.id;
end;
$$;

-- Shop marks a confirmed booking completed or no-show, once it has started.
create function public.mark_booking_outcome(p_booking_id uuid, p_outcome public.booking_status)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  b public.bookings;
begin
  if p_outcome not in ('completed', 'no_show') then
    raise exception 'outcome must be completed or no_show' using errcode = '22023';
  end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or not private.owns_shop(b.shop_id) then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if b.status <> 'confirmed' then
    raise exception 'booking is %, only confirmed bookings can be closed', b.status
      using errcode = 'P0001';
  end if;
  if b.starts_at > now() then
    raise exception 'appointment has not started yet' using errcode = 'P0001';
  end if;

  update public.bookings set status = p_outcome, outcome_at = now() where id = b.id;
end;
$$;

-- Admin pause / activate.
create function public.admin_set_shop_status(p_shop_id uuid, p_status public.shop_status)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  update public.shops set status = p_status where id = p_shop_id;
  if not found then
    raise exception 'shop not found' using errcode = 'P0002';
  end if;
end;
$$;

-- Server-side only (service role): called by the public booking form's
-- route handler after validation / rate limiting.
create function public.create_booking_request(
  p_shop_id        uuid,
  p_job_id         uuid,
  p_starts_at      timestamptz,
  p_first_name     text,
  p_full_name      text,
  p_phone          text,
  p_email          text,
  p_sms_consent_at timestamptz,
  p_vehicle_year   smallint default null,
  p_vehicle_make   text default null,
  p_vehicle_model  text default null,
  p_notes          text default null,
  p_expires_in     interval default interval '60 minutes'
)
returns table (booking_id uuid, public_token uuid, expires_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
declare
  v_duration integer;
  v_booking  public.bookings;
begin
  select j.duration_minutes into v_duration
  from public.jobs j
  join public.shops s on s.id = j.shop_id
  where j.id = p_job_id and j.shop_id = p_shop_id and j.active and s.status = 'active';
  if not found then
    raise exception 'shop or job not available' using errcode = 'P0002';
  end if;
  if p_starts_at <= now() then
    raise exception 'appointment must be in the future' using errcode = '22023';
  end if;

  insert into public.bookings (
    shop_id, job_id, starts_at, ends_at, expires_at, driver_first_name,
    vehicle_year, vehicle_make, vehicle_model, notes
  ) values (
    p_shop_id, p_job_id, p_starts_at, p_starts_at + make_interval(mins => v_duration),
    least(now() + p_expires_in, p_starts_at), p_first_name,
    p_vehicle_year, p_vehicle_make, p_vehicle_model, p_notes
  )
  returning * into v_booking;

  insert into public.booking_contacts (booking_id, full_name, phone, email, sms_consent_at)
  values (v_booking.id, p_full_name, p_phone, p_email, p_sms_consent_at);

  return query select v_booking.id, v_booking.public_token, v_booking.expires_at;
end;
$$;

-- Server-side only: the 5-minute cron job. Returns the bookings it expired
-- so the job can text each driver (it reads their phone with the service role).
create function public.expire_pending_bookings()
returns table (booking_id uuid)
language sql security definer set search_path = ''
as $$
  update public.bookings
     set status = 'expired'
   where status = 'pending' and expires_at <= now()
  returning id;
$$;

-- Driver status page, keyed by the secret token in their SMS link.
-- Returns no contact details.
create function public.get_booking_status(p_token uuid)
returns table (
  status        public.booking_status,
  starts_at     timestamptz,
  ends_at       timestamptz,
  expires_at    timestamptz,
  job_name      text,
  shop_name     text,
  shop_phone    text,
  shop_address  text,
  decline_reason text
)
language sql stable security definer set search_path = ''
as $$
  select b.status, b.starts_at, b.ends_at, b.expires_at, j.name, s.name, s.public_phone,
         s.address_line || ', ' || s.city || ', ' || s.province || ' ' || s.postal_code,
         b.decline_reason
  from public.bookings b
  join public.jobs j on j.id = b.job_id
  join public.shops s on s.id = b.shop_id
  where b.public_token = p_token;
$$;

-- Function privileges: Supabase lets PUBLIC execute new functions by default.
revoke all on function public.accept_booking(uuid) from public, anon, authenticated;
revoke all on function public.decline_booking(uuid, text) from public, anon, authenticated;
revoke all on function public.mark_booking_outcome(uuid, public.booking_status) from public, anon, authenticated;
revoke all on function public.admin_set_shop_status(uuid, public.shop_status) from public, anon, authenticated;
revoke all on function public.create_booking_request(uuid, uuid, timestamptz, text, text, text, text, timestamptz, smallint, text, text, text, interval) from public, anon, authenticated;
revoke all on function public.expire_pending_bookings() from public, anon, authenticated;
revoke all on function public.get_booking_status(uuid) from public, anon, authenticated;

grant execute on function public.accept_booking(uuid) to authenticated;
grant execute on function public.decline_booking(uuid, text) to authenticated;
grant execute on function public.mark_booking_outcome(uuid, public.booking_status) to authenticated;
grant execute on function public.admin_set_shop_status(uuid, public.shop_status) to authenticated;
grant execute on function public.get_booking_status(uuid) to anon, authenticated;
grant execute on function public.create_booking_request(uuid, uuid, timestamptz, text, text, text, text, timestamptz, smallint, text, text, text, interval) to service_role;
grant execute on function public.expire_pending_bookings() to service_role;
grant execute on function public.get_booking_status(uuid) to service_role;
