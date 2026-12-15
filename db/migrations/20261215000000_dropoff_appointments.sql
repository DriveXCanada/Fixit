-- Drop-off appointments: the driver drops the car off in a morning window and
-- picks it up when it's ready, instead of booking a timed slot.
--
-- Each shop sets its drop-off window (e.g. 7:30-9:00), a ready-by time
-- (e.g. 17:00), the weekdays it takes drop-offs and how many cars a day.
-- Each job says whether drivers book it as a timed slot, a drop-off or either.
-- Drop-offs use their own daily capacity and never take a bay from the
-- timed slot calculation.

create type public.job_booking_mode as enum ('timed', 'dropoff', 'both');

alter table public.jobs
  add column booking_mode public.job_booking_mode not null default 'timed';

alter table public.shops
  add column dropoff_capacity  smallint not null default 0 check (dropoff_capacity between 0 and 50), -- 0 = off
  add column dropoff_from      time not null default '07:30',
  add column dropoff_until     time not null default '09:00',
  add column dropoff_ready_by  time not null default '17:00',
  add column dropoff_days      smallint[] not null default '{1,2,3,4,5}'
    check (dropoff_days <@ '{1,2,3,4,5,6,7}'::smallint[]),
  add constraint shops_dropoff_times check (dropoff_from < dropoff_until and dropoff_until < dropoff_ready_by);

grant update (dropoff_capacity, dropoff_from, dropoff_until, dropoff_ready_by, dropoff_days)
  on public.shops to app_authenticated;

alter table public.bookings
  add column is_dropoff    boolean not null default false,
  add column dropoff_until timestamptz,   -- end of the drop-off window; start_at is its start, end_at the ready-by time
  add constraint bookings_dropoff_window check (not is_dropoff or (dropoff_until > start_at and dropoff_until < end_at));

grant select (is_dropoff, dropoff_until) on public.bookings to app_authenticated;

-- Timed slots: unchanged rule, but drop-offs no longer count against bays.
create or replace function public.available_start_times(p_job_id uuid, p_date date)
returns setof timestamptz
language sql stable security definer set search_path = ''
as $$
  with job as (
    select j.shop_id, j.duration_minutes
    from public.jobs j
    join public.shops s on s.id = j.shop_id
    where j.id = p_job_id and j.active and s.status = 'active' and j.booking_mode <> 'dropoff'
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
        and not bk.is_dropoff
        and (bk.status = 'confirmed' or (bk.status = 'pending' and bk.expires_at > now()))
        and bk.start_at < c.end_at
        and bk.end_at > c.start_at
    ) < c.bays
  order by 1;
$$;

-- Drop-off spots left for a job's shop on a date (0 when not offered).
create function public.dropoff_spots_left(p_job_id uuid, p_date date)
returns integer
language sql stable security definer set search_path = ''
as $$
  select coalesce((select greatest(0, s.dropoff_capacity - (
           select count(*)::int from public.bookings bk
            where bk.shop_id = s.id and bk.is_dropoff
              and (bk.start_at at time zone 'America/Halifax')::date = p_date
              and (bk.status = 'confirmed' or (bk.status = 'pending' and bk.expires_at > now()))))
  from public.jobs j
  join public.shops s on s.id = j.shop_id
  where j.id = p_job_id and j.active and s.status = 'active'
    and j.booking_mode in ('dropoff', 'both')
    and s.dropoff_capacity > 0
    and extract(isodow from p_date)::smallint = any (s.dropoff_days)
    -- still time to request and get an answer before the window closes
    and ((p_date + s.dropoff_until) at time zone 'America/Halifax') > now() + interval '30 minutes'), 0);
$$;

-- Server-side only: a driver's drop-off request. Rechecks capacity under the
-- same per-shop lock as timed requests.
create function public.create_dropoff_request(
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

  v_from  := (p_date + v_shop.dropoff_from) at time zone 'America/Halifax';
  v_until := (p_date + v_shop.dropoff_until) at time zone 'America/Halifax';

  insert into public.bookings (
    shop_id, job_id, start_at, end_at, expires_at, is_dropoff, dropoff_until,
    vehicle_year, vehicle_make, vehicle_model, problem
  ) values (
    v_shop.id, p_job_id, v_from, (p_date + v_shop.dropoff_ready_by) at time zone 'America/Halifax',
    least(now() + p_expires_in, v_until), true, v_until,
    p_vehicle_year, p_vehicle_make, p_vehicle_model, p_problem
  )
  returning * into v_booking;

  insert into public.booking_contacts (booking_id, customer_name, customer_phone, customer_email, sms_consent_at)
  values (v_booking.id, p_customer_name, p_customer_phone, p_customer_email, p_sms_consent_at);

  return query select v_booking.id, v_booking.public_token, v_booking.expires_at;
end;
$$;

revoke all on function public.dropoff_spots_left(uuid, date) from public;
grant execute on function public.dropoff_spots_left(uuid, date) to app_anon, app_authenticated, app_service;
revoke all on function public.create_dropoff_request(uuid, date, text, text, text, timestamptz, smallint, text, text, text, interval)
  from public, app_anon, app_authenticated;
grant execute on function public.create_dropoff_request(uuid, date, text, text, text, timestamptz, smallint, text, text, text, interval)
  to app_service;

-- Public views and search gain the booking mode and drop-off details.
create or replace view public.public_jobs
with (security_invoker = false, security_barrier = true) as
select j.id, j.shop_id, j.name, j.category, j.duration_minutes, j.price_cents, j.price_is_from, j.booking_mode
from public.jobs j
join public.shops s on s.id = j.shop_id
where s.status = 'active' and j.active;

create or replace view public.public_shops
with (security_invoker = false, security_barrier = true) as
select s.id, s.slug, s.name, s.address_line, s.city, s.province, s.postal_code,
       s.lat, s.lng, s.phone, s.hours, s.makes_serviced,
       s.dropoff_capacity > 0 as offers_dropoff, s.dropoff_from, s.dropoff_until, s.dropoff_ready_by, s.dropoff_days
from public.shops s
where s.status = 'active';

drop function public.search_openings(date, public.job_category, double precision, double precision, double precision, integer);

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
           s.dropoff_from as d_from, s.dropoff_until as d_until, s.dropoff_ready_by as d_ready
    from public.shops s
    join public.jobs j on j.shop_id = s.id
    where s.status = 'active' and j.active and j.category = p_category
  ) r
  where (cardinality(r.times) > 0 or r.spots > 0)
    and (p_lat is null or p_lng is null or (r.dist is not null and r.dist <= p_radius_km))
  order by r.dist nulls last, r.times[1];
$$;

revoke all on function public.search_openings(date, public.job_category, double precision, double precision, double precision, integer) from public;
grant execute on function public.search_openings(date, public.job_category, double precision, double precision, double precision, integer)
  to app_anon, app_authenticated, app_service;

-- Shop inbox: drop-off details; a drop-off needs an outcome once its window has closed.
create or replace view public.shop_booking_inbox
with (security_invoker = true) as
select b.id, b.shop_id, b.job_id, j.name as job_name,
       b.status, b.start_at, b.end_at, b.requested_at, b.expires_at,
       b.vehicle_year, b.vehicle_make, b.vehicle_model, b.problem,
       b.responded_at, b.completed_at, b.no_show_at, b.cancelled_at,
       (b.status = 'confirmed' and coalesce(b.dropoff_until, b.start_at) <= now()) as needs_outcome,
       (c.booking_id is not null) as contact_visible,
       c.customer_name, c.customer_phone, c.customer_email,
       b.is_dropoff, b.dropoff_until
from public.bookings b
join public.jobs j on j.id = b.job_id
left join public.booking_contacts c on c.booking_id = b.id;

-- Driver status page.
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
  shop_postal_code text,
  is_dropoff    boolean,
  dropoff_until timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select b.status, b.start_at, b.end_at, b.expires_at, b.requested_at,
         j.id, j.name, j.category, s.slug, s.name, s.phone,
         s.address_line || ', ' || s.city || ', ' || s.province || ' ' || s.postal_code,
         s.postal_code, b.is_dropoff, b.dropoff_until
  from public.bookings b
  join public.jobs j on j.id = b.job_id
  join public.shops s on s.id = b.shop_id
  where b.public_token = p_token;
$$;
revoke all on function public.get_booking_status(uuid) from public, app_anon, app_authenticated;
grant execute on function public.get_booking_status(uuid) to app_anon, app_authenticated, app_service;
