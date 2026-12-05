-- =============================================================================
-- Squeeze-In v1 schema: shops, shop_users, jobs, availability_blocks,
-- bookings (+ booking_contacts), invoices, feedback, admins.
--
-- PRIVACY RULE (enforced here, not in the UI):
--   A shop must not be able to read a driver's name, phone or email until
--   the shop has accepted the booking request.
--
-- How the database enforces it:
--   1. Contact details live in their own table, public.booking_contacts,
--      one row per booking. RLS works on rows, not columns, so keeping the
--      contact out of public.bookings is what lets RLS hide it while the rest
--      of the request (job, vehicle, time, problem) stays readable.
--   2. booking_contacts has a single shop-facing SELECT policy: the row is
--      visible only to members of the booking's shop AND only while the
--      booking's status is confirmed, completed or no_show.
--   3. Shops cannot write bookings directly (no INSERT/UPDATE/DELETE grant).
--      Status changes go through accept_booking / decline_booking /
--      mark_booking_outcome, which only allow legal transitions, so a shop
--      cannot flip an expired or declined request to "confirmed" to unlock
--      the contact, nor accept a request past its expires_at even if the
--      expiry job has not run yet.
--   4. Drivers have no accounts in v1. Requests are created server-side
--      (app_service) through create_booking_request. The app_anon role has no
--      table access; it reads public data through views and functions that
--      return public columns only.
--   5. The shop inbox view (shop_booking_inbox) is security_invoker, so it
--      runs under the caller's RLS: contact columns are NULL until accepted.
--   6. The app connects as a login role with no privileges of its own and
--      must pick app_anon / app_authenticated / app_service per transaction
--      (see Roles below), so the database, not app code, applies these rules.
--
-- Times: availability blocks are local wall-clock times in America/Halifax;
-- bookings store absolute timestamptz.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Roles. The app never queries as the table owner: it connects as
-- squeezein_app, which holds no privileges of its own (NOINHERIT), and runs
-- each request inside a transaction after
--     SET LOCAL ROLE app_anon | app_authenticated | app_service;
--     SELECT set_config('app.user_id', '<user uuid>', true);  -- signed-in only
-- so a request that forgets to pick a role fails instead of seeing everything.
-- scripts/migrate.mjs gives squeezein_app its login password.
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_anon') then
    create role app_anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'app_authenticated') then
    create role app_authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'app_service') then
    create role app_service nologin bypassrls; -- cron jobs and webhooks only
  end if;
  if not exists (select 1 from pg_roles where rolname = 'squeezein_app') then
    create role squeezein_app nologin noinherit;
  end if;
end $$;

grant app_anon, app_authenticated, app_service to squeezein_app;
grant usage on schema public to app_anon, app_authenticated, app_service;

-- Helpers live in their own schema, kept out of the public API surface.
create schema if not exists private;
grant usage on schema private to app_authenticated, app_service;

-- The signed-in user for this transaction, set by the app per request.
create function private.current_user_id()
returns uuid
language sql stable set search_path = ''
as $$
  select nullif(current_setting('app.user_id', true), '')::uuid;
$$;
revoke all on function private.current_user_id() from public;
grant execute on function private.current_user_id() to app_authenticated, app_service;

-- -----------------------------------------------------------------------------
-- Types
-- -----------------------------------------------------------------------------
-- 'pending' = signed up, not yet approved by admin (not shown publicly).
create type public.shop_status as enum ('pending', 'active', 'paused');
create type public.shop_role as enum ('owner', 'staff');

-- Shared job types so the home-page "job type" search works across shops.
create type public.job_category as enum (
  'oil_change', 'tires', 'brakes', 'battery', 'diagnostic', 'inspection', 'other'
);

create type public.booking_status as enum (
  'pending',    -- request sent, waiting for shop (contact hidden)
  'confirmed',  -- shop accepted (contact visible to shop)
  'declined',   -- shop declined (contact stays hidden)
  'expired',    -- shop did not answer before expires_at (contact stays hidden)
  'cancelled',  -- cancelled (contact hidden)
  'completed',  -- job done, billable (contact visible)
  'no_show'     -- driver did not show, not billed (contact visible)
);

create type public.invoice_status as enum ('draft', 'sent', 'paid', 'overdue');
create type public.payment_method as enum ('etransfer', 'card');
create type public.served_answer as enum ('yes', 'no', 'unknown');

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
-- Logins (email + password) for shop users and admins. Drivers have no
-- accounts. password_hash is only readable by app_service (login runs there).
create table public.users (
  id            uuid primary key default gen_random_uuid(),
  email         text not null unique
                check (email = lower(email) and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  password_hash text,
  created_at    timestamptz not null default now()
);

create table public.admins (
  user_id    uuid primary key references public.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.shops (
  id                 uuid primary key default gen_random_uuid(),
  owner_user_id      uuid not null unique references public.users (id) on delete restrict,
  -- public profile
  slug               text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name               text not null check (char_length(name) between 2 and 120),
  address_line       text not null,
  city               text not null,
  province           text not null default 'NS' check (province ~ '^[A-Z]{2}$'),
  postal_code        text not null check (postal_code ~ '^[A-Z][0-9][A-Z] ?[0-9][A-Z][0-9]$'),
  lat                double precision check (lat between -90 and 90),   -- geocoded on save
  lng                double precision check (lng between -180 and 180),
  phone              text not null check (phone ~ '^\+1[2-9][0-9]{9}$'),
  hours              text check (char_length(hours) <= 500),
  makes_serviced     text[] not null default '{}',
  -- private: never exposed to app_anon or to other shops
  billing_email      text not null,
  notify_sms_phone   text check (notify_sms_phone ~ '^\+1[2-9][0-9]{9}$'), -- new-request texts
  stripe_customer_id text,
  status             public.shop_status not null default 'pending',
  created_at         timestamptz not null default now()
);

create table public.shop_users (
  user_id    uuid not null references public.users (id) on delete cascade,
  shop_id    uuid not null references public.shops (id) on delete cascade,
  role       public.shop_role not null default 'staff',
  created_at timestamptz not null default now(),
  primary key (user_id, shop_id)
);
create index shop_users_shop_idx on public.shop_users (shop_id);

create table public.jobs (
  id               uuid primary key default gen_random_uuid(),
  shop_id          uuid not null references public.shops (id) on delete cascade,
  name             text not null check (char_length(name) between 2 and 120),
  category         public.job_category not null,
  duration_minutes integer not null check (duration_minutes between 15 and 480),
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  unique (id, shop_id) -- target of the bookings (job_id, shop_id) FK
);
create index jobs_shop_idx on public.jobs (shop_id);

create table public.availability_blocks (
  id            uuid primary key default gen_random_uuid(),
  shop_id       uuid not null references public.shops (id) on delete cascade,
  date          date not null,               -- first (or only) day
  start_time    time not null,               -- America/Halifax wall clock
  end_time      time not null,
  bays          smallint not null default 1 check (bays between 1 and 20),
  repeat_weekly boolean not null default false,
  created_at    timestamptz not null default now(),
  check (end_time > start_time)
);
create index availability_blocks_shop_date_idx on public.availability_blocks (shop_id, date);

create table public.invoices (
  id                     uuid primary key default gen_random_uuid(),
  shop_id                uuid not null references public.shops (id) on delete restrict,
  month                  date not null check (extract(day from month) = 1),
  completed_count        integer not null default 0 check (completed_count >= 0),
  rate_cents             integer not null check (rate_cents >= 0), -- stored per invoice
  subtotal_cents         integer not null default 0 check (subtotal_cents >= 0),
  tax_rate               numeric(5, 4) not null default 0 check (tax_rate between 0 and 1),
  tax_cents              integer not null default 0 check (tax_cents >= 0),
  total_cents            integer not null default 0 check (total_cents >= 0),
  status                 public.invoice_status not null default 'draft',
  stripe_payment_link    text,
  stripe_payment_link_id text,
  sent_at                timestamptz,
  paid_via               public.payment_method,
  paid_at                timestamptz,
  created_at             timestamptz not null default now(),
  unique (shop_id, month),
  check (status <> 'paid' or (paid_via is not null and paid_at is not null))
);

-- Everything a shop may see BEFORE accepting. No contact details here.
create table public.bookings (
  id               uuid primary key default gen_random_uuid(),
  -- Secret for the driver's status page link. Not granted to shops.
  public_token     uuid not null unique default gen_random_uuid(),
  shop_id          uuid not null references public.shops (id) on delete restrict,
  job_id           uuid not null,
  start_at         timestamptz not null,
  end_at           timestamptz not null,
  status           public.booking_status not null default 'pending',
  vehicle_year     smallint check (vehicle_year between 1950 and 2100),
  vehicle_make     text check (char_length(vehicle_make) <= 40),
  vehicle_model    text check (char_length(vehicle_model) <= 60),
  problem          text check (char_length(problem) <= 1000),
  requested_at     timestamptz not null default now(),
  expires_at       timestamptz not null,
  responded_at     timestamptz,  -- accepted or declined
  completed_at     timestamptz,
  no_show_at       timestamptz,
  cancelled_at     timestamptz,
  feedback_sent_at timestamptz,
  invoice_id       uuid references public.invoices (id) on delete set null,
  check (end_at > start_at),
  foreign key (job_id, shop_id) references public.jobs (id, shop_id) on delete restrict
);
create index bookings_shop_start_idx on public.bookings (shop_id, start_at);
create index bookings_pending_expiry_idx on public.bookings (expires_at) where status = 'pending';
create index bookings_unbilled_idx on public.bookings (shop_id) where status = 'completed' and invoice_id is null;

-- Driver contact details. Readable by a shop only after it accepts.
create table public.booking_contacts (
  booking_id     uuid primary key references public.bookings (id) on delete cascade,
  customer_name  text not null check (char_length(customer_name) between 1 and 120),
  customer_phone text not null check (customer_phone ~ '^\+1[2-9][0-9]{9}$'), -- E.164
  customer_email text check (customer_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  sms_consent_at timestamptz not null, -- CASL: when the driver agreed to texts
  created_at     timestamptz not null default now()
);

-- Driver replies to the post-service text. Admin-only.
create table public.feedback (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid not null references public.bookings (id) on delete cascade,
  reply_text  text not null check (char_length(reply_text) <= 1600),
  served      public.served_answer not null default 'unknown',
  received_at timestamptz not null default now()
);
create index feedback_booking_idx on public.feedback (booking_id);

-- -----------------------------------------------------------------------------
-- Helpers (SECURITY DEFINER so policies can check membership without
-- recursing through those tables' own policies)
-- -----------------------------------------------------------------------------
create function private.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.admins a where a.user_id = (select private.current_user_id()));
$$;

create function private.is_shop_member(p_shop_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.shop_users su
    where su.shop_id = p_shop_id and su.user_id = (select private.current_user_id())
  );
$$;

create function private.is_shop_owner(p_shop_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.shop_users su
    where su.shop_id = p_shop_id and su.user_id = (select private.current_user_id()) and su.role = 'owner'
  );
$$;

-- The single definition of "shop may see the driver's contact".
create function private.contact_visible_to_shop(p_status public.booking_status)
returns boolean
language sql immutable set search_path = ''
as $$
  select p_status in ('confirmed', 'completed', 'no_show');
$$;

-- $4.99 per completed booking. Invoices copy it into rate_cents.
create function private.booking_rate_cents()
returns integer
language sql immutable set search_path = ''
as $$ select 499 $$;

revoke all on function private.is_admin() from public;
revoke all on function private.is_shop_member(uuid) from public;
revoke all on function private.is_shop_owner(uuid) from public;
revoke all on function private.contact_visible_to_shop(public.booking_status) from public;
revoke all on function private.booking_rate_cents() from public;
grant execute on function private.is_admin() to app_authenticated;
grant execute on function private.is_shop_member(uuid) to app_authenticated;
grant execute on function private.is_shop_owner(uuid) to app_authenticated;
grant execute on function private.contact_visible_to_shop(public.booking_status) to app_authenticated;
grant execute on function private.booking_rate_cents() to app_authenticated, app_service;

-- New shop: its creator becomes the owner member.
create function private.add_shop_owner()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.shop_users (user_id, shop_id, role)
  values (new.owner_user_id, new.id, 'owner');
  return new;
end;
$$;
revoke all on function private.add_shop_owner() from public;

create trigger shops_add_owner
  after insert on public.shops
  for each row execute function private.add_shop_owner();

-- -----------------------------------------------------------------------------
-- Table privileges: each role gets only what it needs, and RLS then limits
-- which rows those grants reach. (The REVOKE is a no-op on a fresh database;
-- it guards against a broad grant added by hand later.)
-- -----------------------------------------------------------------------------
revoke all on table
  public.users, public.admins, public.shops, public.shop_users, public.jobs,
  public.availability_blocks, public.invoices, public.bookings,
  public.booking_contacts, public.feedback
from app_anon, app_authenticated;

grant all on table
  public.users, public.admins, public.shops, public.shop_users, public.jobs,
  public.availability_blocks, public.invoices, public.bookings,
  public.booking_contacts, public.feedback
to app_service;

grant select (id, email, created_at) on public.users to app_authenticated;
grant select on public.admins to app_authenticated;

grant select on public.shops to app_authenticated;
grant insert (owner_user_id, slug, name, address_line, city, province, postal_code,
              lat, lng, phone, hours, makes_serviced, billing_email, notify_sms_phone)
  on public.shops to app_authenticated;
-- No owner_user_id, status or stripe_customer_id: shops cannot transfer
-- ownership, un-pause themselves or re-point billing.
grant update (slug, name, address_line, city, province, postal_code,
              lat, lng, phone, hours, makes_serviced, billing_email, notify_sms_phone)
  on public.shops to app_authenticated;

-- Staff invites are created server-side (app_service).
grant select on public.shop_users to app_authenticated;

grant select, insert, update, delete on public.jobs to app_authenticated;
grant select, insert, update, delete on public.availability_blocks to app_authenticated;

-- Read-only for shops, and without public_token (the driver's status link).
grant select (id, shop_id, job_id, start_at, end_at, status, vehicle_year, vehicle_make,
              vehicle_model, problem, requested_at, expires_at, responded_at, completed_at,
              no_show_at, cancelled_at, feedback_sent_at, invoice_id)
  on public.bookings to app_authenticated;

grant select on public.booking_contacts to app_authenticated;

grant select on public.invoices to app_authenticated;
-- Only admins have an UPDATE policy; this is for marking e-transfers paid.
grant update (status, sent_at, paid_via, paid_at) on public.invoices to app_authenticated;

grant select on public.feedback to app_authenticated;
grant update (served) on public.feedback to app_authenticated; -- admin policy only

-- -----------------------------------------------------------------------------
-- Row-level security
-- -----------------------------------------------------------------------------
alter table public.users               enable row level security;
alter table public.admins              enable row level security;
alter table public.shops               enable row level security;
alter table public.shop_users          enable row level security;
alter table public.jobs                enable row level security;
alter table public.availability_blocks enable row level security;
alter table public.invoices            enable row level security;
alter table public.bookings            enable row level security;
alter table public.booking_contacts    enable row level security;
alter table public.feedback            enable row level security;

-- users: yourself; admins see everyone; shop members see co-members' emails
create policy users_read on public.users
  for select to app_authenticated
  using (
    id = (select private.current_user_id())
    or (select private.is_admin())
    or exists (
      select 1 from public.shop_users mine
      join public.shop_users theirs on theirs.shop_id = mine.shop_id
      where mine.user_id = (select private.current_user_id()) and theirs.user_id = users.id
    )
  );

-- admins
create policy admins_read on public.admins
  for select to app_authenticated
  using (user_id = (select private.current_user_id()) or (select private.is_admin()));

-- shops
create policy shops_read on public.shops
  for select to app_authenticated
  using (owner_user_id = (select private.current_user_id())
         or private.is_shop_member(id)
         or (select private.is_admin()));

create policy shops_insert_own on public.shops
  for insert to app_authenticated
  with check (owner_user_id = (select private.current_user_id()) and status = 'pending');

create policy shops_owner_update on public.shops
  for update to app_authenticated
  using (private.is_shop_owner(id))
  with check (private.is_shop_owner(id));

-- shop_users
create policy shop_users_read on public.shop_users
  for select to app_authenticated
  using (user_id = (select private.current_user_id())
         or private.is_shop_member(shop_id)
         or (select private.is_admin()));

-- jobs
create policy jobs_read on public.jobs
  for select to app_authenticated
  using (private.is_shop_member(shop_id) or (select private.is_admin()));
create policy jobs_insert on public.jobs
  for insert to app_authenticated with check (private.is_shop_member(shop_id));
create policy jobs_update on public.jobs
  for update to app_authenticated
  using (private.is_shop_member(shop_id)) with check (private.is_shop_member(shop_id));
create policy jobs_delete on public.jobs
  for delete to app_authenticated using (private.is_shop_member(shop_id));

-- availability_blocks
create policy availability_read on public.availability_blocks
  for select to app_authenticated
  using (private.is_shop_member(shop_id) or (select private.is_admin()));
create policy availability_insert on public.availability_blocks
  for insert to app_authenticated with check (private.is_shop_member(shop_id));
create policy availability_update on public.availability_blocks
  for update to app_authenticated
  using (private.is_shop_member(shop_id)) with check (private.is_shop_member(shop_id));
create policy availability_delete on public.availability_blocks
  for delete to app_authenticated using (private.is_shop_member(shop_id));

-- bookings: shops read their own requests (contact is not in this table).
-- No write policies: writes go through the functions below.
create policy bookings_read on public.bookings
  for select to app_authenticated
  using (private.is_shop_member(shop_id) or (select private.is_admin()));

-- booking_contacts: THE privacy rule.
create policy booking_contacts_shop_read_after_accept on public.booking_contacts
  for select to app_authenticated
  using (
    exists (
      select 1
      from public.bookings b
      where b.id = booking_contacts.booking_id
        and private.is_shop_member(b.shop_id)
        and private.contact_visible_to_shop(b.status)
    )
  );

create policy booking_contacts_admin_read on public.booking_contacts
  for select to app_authenticated
  using ((select private.is_admin()));

-- invoices
create policy invoices_read on public.invoices
  for select to app_authenticated
  using (private.is_shop_member(shop_id) or (select private.is_admin()));
create policy invoices_admin_update on public.invoices
  for update to app_authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- feedback: admin only
create policy feedback_admin_read on public.feedback
  for select to app_authenticated using ((select private.is_admin()));
create policy feedback_admin_update on public.feedback
  for update to app_authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- -----------------------------------------------------------------------------
-- Views
-- -----------------------------------------------------------------------------

-- Public data. These run with the view owner's rights on purpose
-- (security_invoker = false): app_anon has no access to the tables, and the
-- views are the only way in, limited to public columns of active shops.
create view public.public_shops
with (security_invoker = false, security_barrier = true) as
select s.id, s.slug, s.name, s.address_line, s.city, s.province, s.postal_code,
       s.lat, s.lng, s.phone, s.hours, s.makes_serviced
from public.shops s
where s.status = 'active';

create view public.public_jobs
with (security_invoker = false, security_barrier = true) as
select j.id, j.shop_id, j.name, j.category, j.duration_minutes
from public.jobs j
join public.shops s on s.id = j.shop_id
where s.status = 'active' and j.active;

revoke all on public.public_shops, public.public_jobs from app_anon, app_authenticated;
grant select on public.public_shops, public.public_jobs to app_anon, app_authenticated;

-- Shop requests inbox and bookings list. security_invoker = true, so both
-- tables are read under the caller's RLS: the LEFT JOIN to booking_contacts
-- finds no row (contact columns are NULL) until the booking is accepted.
create view public.shop_booking_inbox
with (security_invoker = true) as
select b.id, b.shop_id, b.job_id, j.name as job_name,
       b.status, b.start_at, b.end_at, b.requested_at, b.expires_at,
       b.vehicle_year, b.vehicle_make, b.vehicle_model, b.problem,
       b.responded_at, b.completed_at, b.no_show_at, b.cancelled_at,
       (b.status = 'confirmed' and b.start_at <= now()) as needs_outcome,
       (c.booking_id is not null) as contact_visible,
       c.customer_name, c.customer_phone, c.customer_email
from public.bookings b
join public.jobs j on j.id = b.job_id
left join public.booking_contacts c on c.booking_id = b.id;

-- Shop's running tally: completed bookings not yet invoiced, and unpaid invoices.
create view public.shop_billing_tally
with (security_invoker = true) as
select s.id as shop_id,
       (select count(*)::int from public.bookings b
         where b.shop_id = s.id and b.status = 'completed' and b.invoice_id is null) as unbilled_completed,
       (select count(*)::int from public.bookings b
         where b.shop_id = s.id and b.status = 'completed' and b.invoice_id is null)
         * private.booking_rate_cents() as unbilled_cents_before_tax,
       coalesce((select sum(i.total_cents)::int from public.invoices i
         where i.shop_id = s.id and i.status in ('sent', 'overdue')), 0) as unpaid_invoices_cents
from public.shops s;

-- Admin: bookings a shop marked no-show where the driver said they were served.
create view public.no_show_disputes
with (security_invoker = true) as
select b.id as booking_id, b.shop_id, s.name as shop_name, b.start_at, b.no_show_at,
       f.id as feedback_id, f.reply_text, f.received_at
from public.bookings b
join public.feedback f on f.booking_id = b.id
join public.shops s on s.id = b.shop_id
where b.status = 'no_show' and f.served = 'yes';

revoke all on public.shop_booking_inbox, public.shop_billing_tally, public.no_show_disputes
  from app_anon, app_authenticated;
grant select on public.shop_booking_inbox, public.shop_billing_tally, public.no_show_disputes
  to app_authenticated;

-- -----------------------------------------------------------------------------
-- Slot math and search (public)
-- -----------------------------------------------------------------------------

-- Start times (every 15 min, on the quarter hour) on p_date where the job
-- fits inside an availability block and the pending + confirmed bookings
-- overlapping that window are fewer than the block's bays. Pending requests
-- past expires_at do not hold a bay. Past times are never offered.
create function public.available_start_times(p_job_id uuid, p_date date)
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
  where c.start_at > now()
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

-- Results page: shops with an active job of the chosen type and at least one
-- start time on p_date, nearest first. lat/lng come from geocoding the
-- driver's postal code in the app; pass null to skip the distance filter.
create function public.search_openings(
  p_date        date,
  p_category    public.job_category,
  p_lat         double precision default null,
  p_lng         double precision default null,
  p_radius_km   double precision default 30,
  p_max_times   integer default 6
)
returns table (
  shop_id uuid, shop_slug text, shop_name text, address text, distance_km double precision,
  job_id uuid, job_name text, duration_minutes integer, start_times timestamptz[]
)
language sql stable security definer set search_path = ''
as $$
  select r.s_id, r.s_slug, r.s_name, r.s_address, r.dist, r.j_id, r.j_name, r.j_duration, r.times
  from (
    select s.id as s_id, s.slug as s_slug, s.name as s_name,
           s.address_line || ', ' || s.city as s_address,
           case when p_lat is null or p_lng is null or s.lat is null or s.lng is null then null
                else 6371 * 2 * asin(sqrt(
                       power(sin(radians(s.lat - p_lat) / 2), 2)
                       + cos(radians(p_lat)) * cos(radians(s.lat))
                         * power(sin(radians(s.lng - p_lng) / 2), 2)))
           end as dist,
           j.id as j_id, j.name as j_name, j.duration_minutes as j_duration,
           array(select t from public.available_start_times(j.id, p_date) t
                 order by t limit p_max_times) as times
    from public.shops s
    join public.jobs j on j.shop_id = s.id
    where s.status = 'active' and j.active and j.category = p_category
  ) r
  where cardinality(r.times) > 0
    and (p_lat is null or p_lng is null or (r.dist is not null and r.dist <= p_radius_km))
  order by r.dist nulls last, r.times[1];
$$;

-- -----------------------------------------------------------------------------
-- Booking lifecycle
-- -----------------------------------------------------------------------------

-- Server-side only (app_service): called by the public booking form's route
-- handler. Re-checks the slot under a per-shop lock so two drivers cannot
-- overbook the last bay.
create function public.create_booking_request(
  p_job_id         uuid,
  p_start_at       timestamptz,
  p_customer_name  text,
  p_customer_phone text,
  p_customer_email text,
  p_sms_consent_at timestamptz,
  p_vehicle_year   smallint default null,
  p_vehicle_make   text default null,
  p_vehicle_model  text default null,
  p_problem        text default null,
  p_expires_in     interval default interval '60 minutes'
)
returns table (booking_id uuid, public_token uuid, expires_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_shop_id  uuid;
  v_duration integer;
  v_booking  public.bookings;
begin
  select j.shop_id, j.duration_minutes into v_shop_id, v_duration
  from public.jobs j where j.id = p_job_id;
  if not found then
    raise exception 'job not found' using errcode = 'P0002';
  end if;

  perform 1 from public.shops s where s.id = v_shop_id for update; -- serialize per shop

  if not exists (
    select 1
    from public.available_start_times(p_job_id, (p_start_at at time zone 'America/Halifax')::date) t
    where t = p_start_at
  ) then
    raise exception 'that time is no longer available' using errcode = 'P0001';
  end if;

  insert into public.bookings (
    shop_id, job_id, start_at, end_at, expires_at,
    vehicle_year, vehicle_make, vehicle_model, problem
  ) values (
    v_shop_id, p_job_id, p_start_at, p_start_at + make_interval(mins => v_duration),
    least(now() + p_expires_in, p_start_at),
    p_vehicle_year, p_vehicle_make, p_vehicle_model, p_problem
  )
  returning * into v_booking;

  insert into public.booking_contacts (booking_id, customer_name, customer_phone, customer_email, sms_consent_at)
  values (v_booking.id, p_customer_name, p_customer_phone, p_customer_email, p_sms_consent_at);

  return query select v_booking.id, v_booking.public_token, v_booking.expires_at;
end;
$$;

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
  if not found or not private.is_shop_member(b.shop_id) then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if b.status <> 'pending' then
    raise exception 'booking is %, only pending requests can be accepted', b.status
      using errcode = 'P0001';
  end if;
  if b.expires_at <= now() then
    raise exception 'booking request has expired' using errcode = 'P0001';
  end if;

  update public.bookings set status = 'confirmed', responded_at = now() where id = b.id;

  select i.* into result from public.shop_booking_inbox i where i.id = b.id;
  return result;
end;
$$;

create function public.decline_booking(p_booking_id uuid)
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
  if b.status <> 'pending' then
    raise exception 'booking is %, only pending requests can be declined', b.status
      using errcode = 'P0001';
  end if;

  update public.bookings set status = 'declined', responded_at = now() where id = b.id;
end;
$$;

-- Shop marks a confirmed booking completed (billed) or no-show (not billed),
-- once the appointment time has arrived.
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
  if not found or not private.is_shop_member(b.shop_id) then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if b.status <> 'confirmed' then
    raise exception 'booking is %, only confirmed bookings can be closed', b.status
      using errcode = 'P0001';
  end if;
  if b.start_at > now() then
    raise exception 'appointment has not started yet' using errcode = 'P0001';
  end if;

  update public.bookings
     set status       = p_outcome,
         completed_at = case when p_outcome = 'completed' then now() end,
         no_show_at   = case when p_outcome = 'no_show' then now() end
   where id = b.id;
end;
$$;

-- Server-side only: the 5-minute cron job. Returns the bookings it expired so
-- the job can text each driver (it reads their phone as app_service).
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
  status       public.booking_status,
  start_at     timestamptz,
  end_at       timestamptz,
  expires_at   timestamptz,
  job_name     text,
  shop_name    text,
  shop_phone   text,
  shop_address text
)
language sql stable security definer set search_path = ''
as $$
  select b.status, b.start_at, b.end_at, b.expires_at, j.name, s.name, s.phone,
         s.address_line || ', ' || s.city || ', ' || s.province || ' ' || s.postal_code
  from public.bookings b
  join public.jobs j on j.id = b.job_id
  join public.shops s on s.id = b.shop_id
  where b.public_token = p_token;
$$;

-- -----------------------------------------------------------------------------
-- Admin and billing
-- -----------------------------------------------------------------------------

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

-- Server-side only: the 1st-of-month job. For each shop with no invoice for
-- p_month yet, bills every completed booking not on an earlier invoice whose
-- appointment started before the end of p_month (so bookings marked
-- completed late still get billed once, on the next invoice). Re-running for
-- the same month does nothing.
create function public.generate_monthly_invoices(
  p_month      date,
  p_rate_cents integer default private.booking_rate_cents(),
  p_tax_rate   numeric default 0   -- 0.15 once HST-registered
)
returns table (invoice_id uuid, shop_id uuid, completed_count integer, total_cents integer)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_month   date := date_trunc('month', p_month)::date;
  v_cutoff  timestamptz := ((v_month + interval '1 month')::timestamp) at time zone 'America/Halifax';
  v_shop_id uuid;
  v_inv_id  uuid;
  v_n       integer;
  v_sub     integer;
  v_tax     integer;
begin
  for v_shop_id in
    select distinct b.shop_id
    from public.bookings b
    where b.status = 'completed' and b.invoice_id is null and b.start_at < v_cutoff
      and not exists (select 1 from public.invoices i where i.shop_id = b.shop_id and i.month = v_month)
  loop
    insert into public.invoices (shop_id, month, rate_cents, tax_rate)
    values (v_shop_id, v_month, p_rate_cents, p_tax_rate)
    returning id into v_inv_id;

    with billed as (
      update public.bookings b
         set invoice_id = v_inv_id
       where b.shop_id = v_shop_id and b.status = 'completed'
         and b.invoice_id is null and b.start_at < v_cutoff
      returning 1
    )
    select count(*)::int into v_n from billed;

    v_sub := v_n * p_rate_cents;
    v_tax := round(v_sub * p_tax_rate)::int;

    update public.invoices i
       set completed_count = v_n, subtotal_cents = v_sub, tax_cents = v_tax, total_cents = v_sub + v_tax
     where i.id = v_inv_id;

    invoice_id := v_inv_id;
    shop_id := v_shop_id;
    completed_count := v_n;
    total_cents := v_sub + v_tax;
    return next;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Function privileges: Postgres lets PUBLIC execute new functions by default.
-- -----------------------------------------------------------------------------
revoke all on function public.available_start_times(uuid, date) from public, app_anon, app_authenticated;
revoke all on function public.search_openings(date, public.job_category, double precision, double precision, double precision, integer) from public, app_anon, app_authenticated;
revoke all on function public.create_booking_request(uuid, timestamptz, text, text, text, timestamptz, smallint, text, text, text, interval) from public, app_anon, app_authenticated;
revoke all on function public.accept_booking(uuid) from public, app_anon, app_authenticated;
revoke all on function public.decline_booking(uuid) from public, app_anon, app_authenticated;
revoke all on function public.mark_booking_outcome(uuid, public.booking_status) from public, app_anon, app_authenticated;
revoke all on function public.expire_pending_bookings() from public, app_anon, app_authenticated;
revoke all on function public.get_booking_status(uuid) from public, app_anon, app_authenticated;
revoke all on function public.admin_set_shop_status(uuid, public.shop_status) from public, app_anon, app_authenticated;
revoke all on function public.generate_monthly_invoices(date, integer, numeric) from public, app_anon, app_authenticated;

grant execute on function public.available_start_times(uuid, date) to app_anon, app_authenticated, app_service;
grant execute on function public.search_openings(date, public.job_category, double precision, double precision, double precision, integer) to app_anon, app_authenticated, app_service;
grant execute on function public.get_booking_status(uuid) to app_anon, app_authenticated, app_service;
grant execute on function public.accept_booking(uuid) to app_authenticated;
grant execute on function public.decline_booking(uuid) to app_authenticated;
grant execute on function public.mark_booking_outcome(uuid, public.booking_status) to app_authenticated;
grant execute on function public.admin_set_shop_status(uuid, public.shop_status) to app_authenticated;
grant execute on function public.create_booking_request(uuid, timestamptz, text, text, text, timestamptz, smallint, text, text, text, interval) to app_service;
grant execute on function public.expire_pending_bookings() to app_service;
grant execute on function public.generate_monthly_invoices(date, integer, numeric) to app_service;
