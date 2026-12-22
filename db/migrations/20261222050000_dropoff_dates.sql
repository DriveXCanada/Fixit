-- Drop-off dates: a shop picks specific dates for drop-offs, each with its own
-- number of cars, drop-off window and end-of-day pickup time. A date row
-- overrides the weekly schedule for that day: cars > 0 opens it (even on a
-- day the shop doesn't normally take drop-offs), cars = 0 closes it.

create table public.dropoff_dates (
  shop_id     uuid not null references public.shops (id) on delete cascade,
  date        date not null,
  capacity    smallint not null check (capacity between 0 and 50),   -- 0 = closed that day
  d_from      time not null default '07:30',
  d_until     time not null default '09:00',
  d_ready_by  time not null default '17:00',
  updated_at  timestamptz not null default now(),
  primary key (shop_id, date),
  constraint dropoff_dates_times check (d_from < d_until and d_until < d_ready_by)
);

alter table public.dropoff_dates enable row level security;
revoke all on public.dropoff_dates from public, app_anon, app_authenticated;
grant select, insert, update, delete on public.dropoff_dates to app_authenticated;
grant all on public.dropoff_dates to app_service;
create policy dropoff_dates_read on public.dropoff_dates
  for select to app_authenticated using (private.is_shop_member(shop_id) or (select private.is_admin()));
create policy dropoff_dates_insert on public.dropoff_dates
  for insert to app_authenticated with check (private.is_shop_member(shop_id));
create policy dropoff_dates_update on public.dropoff_dates
  for update to app_authenticated using (private.is_shop_member(shop_id)) with check (private.is_shop_member(shop_id));
create policy dropoff_dates_delete on public.dropoff_dates
  for delete to app_authenticated using (private.is_shop_member(shop_id));

-- The weekly schedule can now be empty (dates only).
-- (dropoff_days <@ '{1..7}' already allows '{}'.)

/** A shop's drop-off settings for one date: the date's own row, else the weekly schedule. No row = closed. */
create function private.dropoff_day(p_shop_id uuid, p_date date)
returns table (capacity smallint, d_from time, d_until time, d_ready_by time)
language sql stable security definer set search_path = ''
as $$
  select d.capacity, d.d_from, d.d_until, d.d_ready_by
    from public.dropoff_dates d where d.shop_id = p_shop_id and d.date = p_date and d.capacity > 0
  union all
  select s.dropoff_capacity, s.dropoff_from, s.dropoff_until, s.dropoff_ready_by
    from public.shops s
   where s.id = p_shop_id and s.dropoff_capacity > 0
     and extract(isodow from p_date)::smallint = any (s.dropoff_days)
     and not exists (select 1 from public.dropoff_dates d where d.shop_id = p_shop_id and d.date = p_date)
  limit 1;
$$;
revoke all on function private.dropoff_day(uuid, date) from public;

/** Public: the drop-off window a shop uses on a date (no rows when it takes none). */
create function public.dropoff_window(p_shop_id uuid, p_date date)
returns table (capacity smallint, d_from time, d_until time, d_ready_by time)
language sql stable security definer set search_path = ''
as $$
  select * from private.dropoff_day(p_shop_id, p_date)
   where exists (select 1 from public.shops s where s.id = p_shop_id and s.status = 'active');
$$;
revoke all on function public.dropoff_window(uuid, date) from public;
grant execute on function public.dropoff_window(uuid, date) to app_anon, app_authenticated, app_service;

/** Public: a shop's next drop-off days (open, with spots), up to p_days ahead. */
create function public.upcoming_dropoff_days(p_shop_id uuid, p_days integer default 21)
returns table (date date, spots integer, d_from time, d_until time, d_ready_by time)
language sql stable security definer set search_path = ''
as $$
  select g::date, x.spots, w.d_from, w.d_until, w.d_ready_by
    from generate_series((now() at time zone 'America/Halifax')::date,
                         (now() at time zone 'America/Halifax')::date + least(greatest(p_days, 1), 90), interval '1 day') g
    cross join lateral private.dropoff_day(p_shop_id, g::date) w
    cross join lateral (
      select greatest(0, w.capacity - (
        select count(*)::int from public.bookings bk
         where bk.shop_id = p_shop_id and bk.is_dropoff
           and (bk.start_at at time zone 'America/Halifax')::date = g::date
           and (bk.status = 'confirmed' or (bk.status = 'pending' and bk.expires_at > now())))) as spots) x
   where exists (select 1 from public.shops s where s.id = p_shop_id and s.status = 'active')
     and exists (select 1 from public.jobs j where j.shop_id = p_shop_id and j.active and j.booking_mode in ('dropoff', 'both'))
     and ((g::date + w.d_until) at time zone 'America/Halifax') > now() + interval '30 minutes'
     and x.spots > 0
   order by 1;
$$;
revoke all on function public.upcoming_dropoff_days(uuid, integer) from public;
grant execute on function public.upcoming_dropoff_days(uuid, integer) to app_anon, app_authenticated, app_service;

create or replace function public.dropoff_spots_left(p_job_id uuid, p_date date)
returns integer
language sql stable security definer set search_path = ''
as $$
  select coalesce((select greatest(0, w.capacity - (
           select count(*)::int from public.bookings bk
            where bk.shop_id = s.id and bk.is_dropoff
              and (bk.start_at at time zone 'America/Halifax')::date = p_date
              and (bk.status = 'confirmed' or (bk.status = 'pending' and bk.expires_at > now()))))
  from public.jobs j
  join public.shops s on s.id = j.shop_id
  cross join lateral private.dropoff_day(s.id, p_date) w
  where j.id = p_job_id and j.active and s.status = 'active'
    and j.booking_mode in ('dropoff', 'both')
    -- still time to request and get an answer before the window closes
    and ((p_date + w.d_until) at time zone 'America/Halifax') > now() + interval '30 minutes'), 0);
$$;

create or replace function public.create_dropoff_request(
  p_job_id         uuid,
  p_date           date,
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
  v_shop    public.shops;
  v_booking public.bookings;
  v_from    timestamptz;
  v_until   timestamptz;
  v_ready   timestamptz;
begin
  select s.* into v_shop
    from public.shops s join public.jobs j on j.shop_id = s.id
   where j.id = p_job_id
     for update of s;                     -- serialize per shop
  if not found then
    raise exception 'job not found' using errcode = 'P0002';
  end if;
  if public.dropoff_spots_left(p_job_id, p_date) < 1 then
    raise exception 'that drop-off day is no longer available' using errcode = 'P0001';
  end if;

  select (p_date + w.d_from) at time zone 'America/Halifax',
         (p_date + w.d_until) at time zone 'America/Halifax',
         (p_date + w.d_ready_by) at time zone 'America/Halifax'
    into v_from, v_until, v_ready
    from private.dropoff_day(v_shop.id, p_date) w;

  insert into public.bookings (
    shop_id, job_id, start_at, end_at, expires_at, is_dropoff, dropoff_until,
    vehicle_year, vehicle_make, vehicle_model, problem
  ) values (
    v_shop.id, p_job_id, v_from, v_ready,
    least(now() + p_expires_in, v_until), true, v_until,
    p_vehicle_year, p_vehicle_make, p_vehicle_model, p_problem
  )
  returning * into v_booking;

  insert into public.booking_contacts (booking_id, customer_name, customer_phone, customer_email, sms_consent_at)
  values (v_booking.id, p_customer_name, p_customer_phone, p_customer_email, p_sms_consent_at);

  return query select v_booking.id, v_booking.public_token, v_booking.expires_at;
end;
$$;

-- Search: the drop-off window shown is that date's.
create or replace function public.search_openings(
  p_date        date,
  p_category    public.job_category,
  p_lat         double precision default null,
  p_lng         double precision default null,
  p_radius_km   double precision default 30,
  p_max_times   integer default 6
)
returns table (
  shop_id uuid, shop_slug text, shop_name text, address text, distance_km double precision,
  job_id uuid, job_name text, duration_minutes integer, start_times timestamptz[],
  price_cents integer, price_is_from boolean,
  dropoff_spots integer, dropoff_from time, dropoff_until time, dropoff_ready_by time
)
language sql stable security definer set search_path = ''
as $$
  select r.s_id, r.s_slug, r.s_name, r.s_address, r.dist, r.j_id, r.j_name, r.j_duration, r.times,
         r.j_price, r.j_from, r.spots, r.d_from, r.d_until, r.d_ready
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
           j.price_cents as j_price, j.price_is_from as j_from,
           array(select t from public.available_start_times(j.id, p_date) t
                 order by t limit p_max_times) as times,
           public.dropoff_spots_left(j.id, p_date) as spots,
           coalesce(w.d_from, s.dropoff_from) as d_from, coalesce(w.d_until, s.dropoff_until) as d_until,
           coalesce(w.d_ready_by, s.dropoff_ready_by) as d_ready
    from public.shops s
    join public.jobs j on j.shop_id = s.id
    left join lateral private.dropoff_day(s.id, p_date) w on true
    where s.status = 'active' and j.active and j.category = p_category
  ) r
  where (cardinality(r.times) > 0 or r.spots > 0)
    and (p_lat is null or p_lng is null or (r.dist is not null and r.dist <= p_radius_km))
  order by r.dist nulls last, r.times[1];
$$;

-- "Offers drop-off" now also means "has an upcoming drop-off date".
create or replace view public.public_shops
with (security_invoker = false, security_barrier = true) as
select s.id, s.slug, s.name, s.address_line, s.city, s.province, s.postal_code,
       s.lat, s.lng, s.phone, s.hours, s.makes_serviced,
       (s.dropoff_capacity > 0 and cardinality(s.dropoff_days) > 0)
         or exists (select 1 from public.dropoff_dates d
                     where d.shop_id = s.id and d.capacity > 0
                       and d.date >= (now() at time zone 'America/Halifax')::date) as offers_dropoff,
       s.dropoff_from, s.dropoff_until, s.dropoff_ready_by, s.dropoff_days
from public.shops s
where s.status = 'active';
