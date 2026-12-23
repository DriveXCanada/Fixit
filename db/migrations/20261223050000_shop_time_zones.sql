-- Per-shop time zones. Each shop's appointments, "today", the 10pm auto-complete,
-- reminder hours and billing months follow the shop's own time zone (set from its
-- province; admin can change it). Your own business clock (which month's invoices
-- are final, featured periods) stays Halifax time.

create function private.tz_for_province(p text) returns text
language sql immutable set search_path = ''
as $$ select case p when 'NL' then 'America/St_Johns' when 'NB' then 'America/Moncton'
                    when 'QC' then 'America/Toronto' when 'ON' then 'America/Toronto'
                    when 'MB' then 'America/Winnipeg' when 'SK' then 'America/Regina'
                    when 'AB' then 'America/Edmonton' when 'BC' then 'America/Vancouver'
                    when 'YT' then 'America/Whitehorse' when 'NT' then 'America/Edmonton'
                    when 'NU' then 'America/Iqaluit' else 'America/Halifax' end $$;

alter table public.shops add column time_zone text not null default 'America/Halifax'
  check (time_zone in ('America/St_Johns', 'America/Halifax', 'America/Moncton', 'America/Glace_Bay', 'America/Goose_Bay',
                       'America/Toronto', 'America/Winnipeg', 'America/Regina', 'America/Swift_Current',
                       'America/Edmonton', 'America/Vancouver', 'America/Creston', 'America/Dawson_Creek',
                       'America/Fort_Nelson', 'America/Whitehorse', 'America/Dawson', 'America/Inuvik',
                       'America/Iqaluit', 'America/Rankin_Inlet', 'America/Cambridge_Bay', 'America/Atikokan'));
update public.shops set time_zone = private.tz_for_province(province);

-- A new shop, or one whose province changes, gets its province's usual zone (admin can override).
create function private.shops_default_tz() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.time_zone = 'America/Halifax' then new.time_zone := private.tz_for_province(new.province); end if;
  elsif new.province is distinct from old.province and new.time_zone is not distinct from old.time_zone then
    new.time_zone := private.tz_for_province(new.province);
  end if;
  return new;
end;
$$;
create trigger shops_default_tz before insert or update of province on public.shops
  for each row execute function private.shops_default_tz();

create function private.shop_tz(p_shop_id uuid) returns text
language sql stable security definer set search_path = ''
as $$ select coalesce((select time_zone from public.shops where id = p_shop_id), 'America/Halifax') $$;

-- Admin: set a shop's time zone (for places that differ from the province's usual one).
create function public.admin_set_shop_time_zone(p_shop_id uuid, p_time_zone text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  update public.shops set time_zone = p_time_zone where id = p_shop_id;
  if not found then
    raise exception 'shop not found' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.admin_set_shop_time_zone(uuid, text) from public, app_anon;
grant execute on function public.admin_set_shop_time_zone(uuid, text) to app_authenticated;

-- Driver pages: the shop's zone and province for a booking link, and the zone where a driver
-- is searching (the nearest live shop's).
create function public.booking_shop_local(p_token uuid)
returns table (time_zone text, province text)
language sql stable security definer set search_path = ''
as $$
  select s.time_zone, s.province from public.bookings b join public.shops s on s.id = b.shop_id
   where b.public_token = p_token
$$;
revoke all on function public.booking_shop_local(uuid) from public;
grant execute on function public.booking_shop_local(uuid) to app_anon, app_authenticated;

create function public.time_zone_near(p_lat double precision, p_lng double precision)
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select s.time_zone from public.shops s
     where s.status = 'active' and s.lat is not null
     order by (s.lat - p_lat) ^ 2 + ((s.lng - p_lng) * cos(radians(p_lat))) ^ 2
     limit 1), 'America/Halifax')
$$;
revoke all on function public.time_zone_near(double precision, double precision) from public;
grant execute on function public.time_zone_near(double precision, double precision) to app_anon, app_authenticated;

create or replace function private.moved_times(p_booking_id uuid, p_new_start timestamptz,
                                    out new_start timestamptz, out new_end timestamptz, out new_until timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  b public.bookings;
  s public.shops;
  w record;
  v_date date;
begin
  select * into b from public.bookings where id = p_booking_id;
  select * into s from public.shops where id = b.shop_id;
  if b.is_dropoff then
    v_date := (p_new_start at time zone s.time_zone)::date;
    select * into w from private.dropoff_day(b.shop_id, v_date);
    new_start := (v_date + coalesce(w.d_from, s.dropoff_from)) at time zone s.time_zone;
    new_until := (v_date + coalesce(w.d_until, s.dropoff_until)) at time zone s.time_zone;
    new_end   := (v_date + coalesce(w.d_ready_by, s.dropoff_ready_by)) at time zone s.time_zone;
  else
    new_start := p_new_start;
    new_end   := p_new_start + (b.end_at - b.start_at);
    new_until := null;
  end if;
end;
$$;

create or replace function public.admin_monthly_report(p_month date)
returns table (
  shop_id        uuid,
  shop_name      text,
  shop_status    public.shop_status,
  billing_email  text,
  requests       integer,
  completed      integer,
  no_show        integer,
  declined       integer,
  expired        integer,
  cancelled      integer,
  unmarked       integer,
  disputes       integer,
  rate_cents     integer,
  fee_cents      integer,
  featured       text,
  featured_cents integer,
  total_cents    integer,   -- fee + featured, before tax and any card fee
  payment_method text
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  if not private.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  return query
  with b as (
    select s.id as sid,
           count(bk.id)::int as requests,
           count(*) filter (where bk.status = 'completed')::int as completed,
           count(*) filter (where bk.status = 'no_show')::int as no_show,
           count(*) filter (where bk.status = 'declined')::int as declined,
           count(*) filter (where bk.status = 'expired')::int as expired,
           count(*) filter (where bk.status = 'cancelled')::int as cancelled,
           count(*) filter (where bk.status = 'confirmed' and bk.start_at <= now())::int as unmarked,
           count(*) filter (where bk.status = 'no_show'
                              and exists (select 1 from public.feedback f where f.booking_id = bk.id and f.served = 'yes'))::int as disputes
      from public.shops s
      left join public.bookings bk on bk.shop_id = s.id
                                 and bk.start_at >= (v_month::timestamp) at time zone s.time_zone
                                 and bk.start_at < ((v_month + interval '1 month')::timestamp) at time zone s.time_zone
     group by s.id
  )
  select s.id, s.name, s.status, s.billing_email,
         b.requests, b.completed, b.no_show, b.declined, b.expired, b.cancelled, b.unmarked, b.disputes,
         private.booking_rate_cents(),
         b.completed * private.booking_rate_cents(),
         fs.half,
         coalesce(fs.price_cents, 0),
         b.completed * private.booking_rate_cents() + coalesce(fs.price_cents, 0),
         s.payment_method
    from public.shops s
    join b on b.sid = s.id
    left join public.featured_slots fs on fs.shop_id = s.id and fs.month = v_month and fs.status = 'approved'
   order by s.name;
end;
$$;

create or replace function public.admin_unpaid_invoices()
returns table (shop_id uuid, shop_name text, month date, subtotal_cents integer, payment_method text, billing_email text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_this date := date_trunc('month', now() at time zone 'America/Halifax')::date;  -- your (Halifax) month
begin
  if not private.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  return query
  with owed as (
    select b.shop_id as sid,
           date_trunc('month', b.start_at at time zone private.shop_tz(b.shop_id))::date as m,
           count(*)::int * private.booking_rate_cents() as cents
      from public.bookings b
     where b.status = 'completed'
     group by 1, 2
    union all
    select f.shop_id, f.month, f.price_cents from public.featured_slots f where f.status = 'approved'
  ), per as (
    select sid, m, sum(cents)::int as cents from owed where m < v_this group by sid, m
  )
  select s.id, s.name, per.m, per.cents, s.payment_method, s.billing_email
    from per join public.shops s on s.id = per.sid
   where per.cents > 0
     and not exists (select 1 from public.invoice_payments p where p.shop_id = per.sid and p.month = per.m)
     and s.slug not like 'demo-%'
   order by per.m, s.name;
end;
$$;

create or replace function public.auto_complete_bookings(p_force boolean default false)
returns table (shop_id uuid, n integer)
language sql volatile security definer set search_path = ''
as $$
  with done as (
    update public.bookings b
       set status = 'completed', completed_at = now(), auto_completed_at = now()
      from public.shops s
     where s.id = b.shop_id and b.status = 'confirmed'
       and coalesce(b.dropoff_until, b.start_at) <= now()
       and (b.start_at at time zone s.time_zone)::date <= (now() at time zone s.time_zone)::date
       and (p_force or extract(hour from now() at time zone s.time_zone) >= 22
            or (b.start_at at time zone s.time_zone)::date < (now() at time zone s.time_zone)::date)
    returning b.shop_id, b.id
  ), withdrawn as (
    update public.booking_time_changes t set status = 'withdrawn', answered_at = now()
     where t.status = 'proposed' and t.booking_id in (select id from done)
  )
  select d.shop_id, count(*)::int from done d group by d.shop_id;
$$;

create or replace function public.available_start_times(p_job_id uuid, p_date date)
returns setof timestamptz
language sql stable security definer set search_path = ''
as $$
  with job as (
    select j.shop_id, j.duration_minutes, s.time_zone as tz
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
           (t at time zone job.tz) as start_at,
           ((t + make_interval(mins => job.duration_minutes)) at time zone job.tz) as end_at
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

create or replace function public.check_in_booking(p_booking_id uuid, p_undo boolean default false)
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
  if b.status <> 'confirmed' then
    raise exception 'Only accepted bookings can be checked in.' using errcode = 'P0001';
  end if;
  if p_undo then
    update public.bookings set checked_in_at = null where id = b.id;
    return;
  end if;
  if (b.start_at at time zone private.shop_tz(b.shop_id))::date > (now() at time zone private.shop_tz(b.shop_id))::date + 3 then
    raise exception 'You can check a car in up to 3 days before its booking.' using errcode = 'P0001';
  end if;
  update public.bookings set checked_in_at = coalesce(checked_in_at, now()) where id = b.id;
  -- The car is here, so an open request to move the booking no longer applies.
  update public.booking_time_changes set status = 'withdrawn', answered_at = now()
   where booking_id = b.id and status = 'proposed';
end;
$$;

create or replace function public.dropoff_spots_left(p_job_id uuid, p_date date)
returns integer
language sql stable security definer set search_path = ''
as $$
  select coalesce((select greatest(0, w.capacity - (
           select count(*)::int from public.bookings bk
            where bk.shop_id = s.id and bk.is_dropoff
              and (bk.start_at at time zone s.time_zone)::date = p_date
              and (bk.status = 'confirmed' or (bk.status = 'pending' and bk.expires_at > now()))))
  from public.jobs j
  join public.shops s on s.id = j.shop_id
  cross join lateral private.dropoff_day(s.id, p_date) w
  where j.id = p_job_id and j.active and s.status = 'active'
    and j.booking_mode in ('dropoff', 'both')
    -- still time to request and get an answer before the window closes
    and ((p_date + w.d_until) at time zone s.time_zone) > now() + interval '30 minutes'), 0);
$$;

create or replace function public.mark_booking_outcome(p_booking_id uuid, p_outcome public.booking_status)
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
  if b.status = 'completed' and b.auto_completed_at is not null and p_outcome = 'no_show'
     and b.checked_in_at is null and b.auto_completed_at > now() - interval '3 days' then
    update public.bookings set status = 'no_show', no_show_at = now(), completed_at = null where id = b.id;
    return;
  end if;
  if b.status <> 'confirmed' then
    raise exception 'booking is %, only confirmed bookings can be closed', b.status
      using errcode = 'P0001';
  end if;
  if p_outcome = 'completed' and b.checked_in_at is null
     and (b.start_at at time zone private.shop_tz(b.shop_id))::date > (now() at time zone private.shop_tz(b.shop_id))::date then
    raise exception 'appointment has not started yet' using errcode = 'P0001';
  end if;
  if p_outcome = 'no_show' and b.checked_in_at is not null then
    raise exception 'This car was checked in, so it can''t be a no-show. Undo the check-in first.' using errcode = 'P0001';
  end if;
  if p_outcome = 'no_show' and coalesce(b.dropoff_until, b.start_at) > now() then
    raise exception 'appointment has not started yet' using errcode = 'P0001';
  end if;

  update public.bookings
     set status       = p_outcome,
         completed_at = case when p_outcome = 'completed' then now() end,
         no_show_at   = case when p_outcome = 'no_show' then now() end
   where id = b.id;
  update public.booking_time_changes set status = 'withdrawn', answered_at = now()
   where booking_id = b.id and status = 'proposed';
end;
$$;

create or replace function public.mark_booking_ready(p_booking_id uuid)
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
  if b.checked_in_at is null
     and (b.start_at at time zone private.shop_tz(b.shop_id))::date > (now() at time zone private.shop_tz(b.shop_id))::date then
    raise exception 'appointment has not started yet' using errcode = 'P0001';
  end if;
  if b.ready_at is not null then
    raise exception 'already marked ready' using errcode = 'P0001';
  end if;
  update public.bookings set ready_at = now() where id = b.id;
end;
$$;

create or replace function public.shop_invoice(p_shop_id uuid, p_month date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_start timestamptz;
  v_end   timestamptz;
  s public.shops;
  v jsonb;
begin
  if not (private.is_shop_member(p_shop_id) or private.is_admin()) then
    raise exception 'shop not found' using errcode = 'P0002';
  end if;
  select * into s from public.shops where id = p_shop_id;
  if not found then
    raise exception 'shop not found' using errcode = 'P0002';
  end if;
  v_start := (v_month::timestamp) at time zone s.time_zone;
  v_end   := ((v_month + interval '1 month')::timestamp) at time zone s.time_zone;
  select jsonb_build_object(
    'number', 'SQ-' || to_char(v_month, 'YYYYMM') || '-' || upper(left(replace(s.id::text, '-', ''), 6)),
    'month', to_char(v_month, 'YYYY-MM'),
    'shop', jsonb_build_object('id', s.id, 'name', s.name, 'address_line', s.address_line, 'city', s.city,
                               'province', s.province, 'time_zone', s.time_zone, 'postal_code', s.postal_code, 'billing_email', s.billing_email,
                               'phone', s.phone, 'has_logo', s.logo_updated_at is not null),
    'payment_method', s.payment_method,
    'rate_cents', private.booking_rate_cents(),
    'bookings', coalesce((
      select jsonb_agg(jsonb_build_object(
               'start_at', b.start_at, 'job', j.name, 'auto', b.auto_completed_at is not null,
               'vehicle', nullif(btrim(concat_ws(' ', b.vehicle_year::text, b.vehicle_make, b.vehicle_model)), ''))
             order by b.start_at)
        from public.bookings b join public.jobs j on j.id = b.job_id
       where b.shop_id = s.id and b.status = 'completed' and b.start_at >= v_start and b.start_at < v_end), '[]'::jsonb),
    'featured', (
      select jsonb_build_object('half', f.half, 'price_cents', f.price_cents)
        from public.featured_slots f where f.shop_id = s.id and f.month = v_month and f.status = 'approved'),
    'unmarked', (select count(*) from public.bookings b
                  where b.shop_id = s.id and b.status = 'confirmed' and b.start_at >= v_start and b.start_at < v_end)
  ) into v;
  return v;
end;
$$;

create or replace function public.upcoming_dropoff_days(p_shop_id uuid, p_days integer default 21)
returns table (date date, spots integer, d_from time, d_until time, d_ready_by time)
language sql stable security definer set search_path = ''
as $$
  select g::date, x.spots, w.d_from, w.d_until, w.d_ready_by
    from generate_series((now() at time zone private.shop_tz(p_shop_id))::date,
                         (now() at time zone private.shop_tz(p_shop_id))::date + least(greatest(p_days, 1), 90), interval '1 day') g
    cross join lateral private.dropoff_day(p_shop_id, g::date) w
    cross join lateral (
      select greatest(0, w.capacity - (
        select count(*)::int from public.bookings bk
         where bk.shop_id = p_shop_id and bk.is_dropoff
           and (bk.start_at at time zone private.shop_tz(p_shop_id))::date = g::date
           and (bk.status = 'confirmed' or (bk.status = 'pending' and bk.expires_at > now())))) as spots) x
   where exists (select 1 from public.shops s where s.id = p_shop_id and s.status = 'active')
     and exists (select 1 from public.jobs j where j.shop_id = p_shop_id and j.active and j.booking_mode in ('dropoff', 'both'))
     and ((g::date + w.d_until) at time zone private.shop_tz(p_shop_id)) > now() + interval '30 minutes'
     and x.spots > 0
   order by 1;
$$;

create or replace view public.public_shops
with (security_invoker = false, security_barrier = true) as
select s.id, s.slug, s.name, s.address_line, s.city, s.province, s.postal_code,
       s.lat, s.lng, s.phone, s.hours, s.makes_serviced,
       (s.dropoff_capacity > 0 and cardinality(s.dropoff_days) > 0)
         or exists (select 1 from public.dropoff_dates d
                     where d.shop_id = s.id and d.capacity > 0
                       and d.date >= (now() at time zone s.time_zone)::date) as offers_dropoff,
       s.dropoff_from, s.dropoff_until, s.dropoff_ready_by, s.dropoff_days,
       s.logo_updated_at, s.time_zone
from public.shops s
where s.status = 'active';

