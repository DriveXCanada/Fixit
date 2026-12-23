-- 1. Service types: the fixed job_category list becomes a table. Shops can add a type
--    (it's listed for drivers right away); the admin can add, rename, hide and merge.
-- 2. Shop profiles: about, website, social links and weekly opening hours.

create table public.service_types (
  key         text primary key check (key ~ '^[a-z0-9_]{2,40}$'),
  name        text not null check (char_length(name) between 2 and 40),
  active      boolean not null default true,
  sort        integer not null default 100,
  added_by_shop uuid references public.shops (id) on delete set null,
  added_by    uuid references public.users (id) on delete set null,
  created_at  timestamptz not null default now()
);
create unique index service_types_name_idx on public.service_types (lower(name));
insert into public.service_types (key, name, sort) values
  ('oil_change', 'Oil change', 10), ('tires', 'Tires', 20), ('brakes', 'Brakes', 30), ('battery', 'Battery', 40),
  ('diagnostic', 'Diagnostic', 50), ('inspection', 'Inspection', 60), ('other', 'Other', 1000);

alter table public.service_types enable row level security;
create policy service_types_read_anon on public.service_types for select to app_anon using (active);
create policy service_types_read on public.service_types for select to app_authenticated
  using (active or private.is_admin());
create policy service_types_service on public.service_types for all to app_service using (true) with check (true);
grant select on public.service_types to app_anon, app_authenticated;
grant all on public.service_types to app_service;

-- Swap the enum for text + foreign key. Dependent view and functions are rebuilt below.
drop view public.public_jobs;
drop function public.get_booking_status(uuid);
drop function public.search_openings(date, public.job_category, double precision, double precision, double precision, integer);

alter table public.jobs alter column category type text using category::text;
alter table public.waitlist alter column category type text using category::text;
alter table public.season_alerts alter column category drop default;
alter table public.season_alerts alter column category type text using category::text;
alter table public.season_alerts alter column category set default 'tires';
alter table public.jobs add constraint jobs_category_fkey foreign key (category) references public.service_types (key) on update cascade;
alter table public.waitlist add constraint waitlist_category_fkey foreign key (category) references public.service_types (key) on update cascade on delete cascade;
alter table public.season_alerts add constraint season_alerts_category_fkey foreign key (category) references public.service_types (key) on update cascade on delete cascade;
drop type public.job_category;

create view public.public_jobs
with (security_invoker = false, security_barrier = true) as
select j.id, j.shop_id, j.name, j.category, j.duration_minutes, j.price_cents, j.price_is_from, j.booking_mode
from public.jobs j
join public.shops s on s.id = j.shop_id
where s.status = 'active' and j.active;
grant select on public.public_jobs to app_anon, app_authenticated;

create function public.get_booking_status(p_token uuid)
returns table (
  status        public.booking_status,
  start_at      timestamptz,
  end_at        timestamptz,
  expires_at    timestamptz,
  requested_at  timestamptz,
  job_id        uuid,
  job_name      text,
  job_category  text,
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

create function public.search_openings(
  p_date        date,
  p_category    text,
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
    select n.*,
           array(select t from public.available_start_times(n.j_id, p_date) t
                 order by t limit p_max_times) as times,
           public.dropoff_spots_left(n.j_id, p_date) as spots,
           coalesce(w.d_from, n.s_dropoff_from) as d_from, coalesce(w.d_until, n.s_dropoff_until) as d_until,
           coalesce(w.d_ready_by, n.s_dropoff_ready_by) as d_ready
    from (
      select s.id as s_id, s.slug as s_slug, s.name as s_name,
             s.address_line || ', ' || s.city as s_address,
             s.dropoff_from as s_dropoff_from, s.dropoff_until as s_dropoff_until, s.dropoff_ready_by as s_dropoff_ready_by,
             case when p_lat is null or p_lng is null or s.lat is null or s.lng is null then null
                  else 6371 * 2 * asin(sqrt(
                         power(sin(radians(s.lat - p_lat) / 2), 2)
                         + cos(radians(p_lat)) * cos(radians(s.lat))
                           * power(sin(radians(s.lng - p_lng) / 2), 2)))
             end as dist,
             j.id as j_id, j.name as j_name, j.duration_minutes as j_duration,
             j.price_cents as j_price, j.price_is_from as j_from
        from public.shops s
        join public.jobs j on j.shop_id = s.id
       where s.status = 'active' and j.active and j.category = p_category
         and (p_lat is null or p_lng is null
              or (s.lat between p_lat - p_radius_km / 111.0 and p_lat + p_radius_km / 111.0
                  and s.lng between p_lng - p_radius_km / (111.32 * greatest(cos(radians(p_lat)), 0.05))
                                and p_lng + p_radius_km / (111.32 * greatest(cos(radians(p_lat)), 0.05))))
    ) n
    left join lateral private.dropoff_day(n.s_id, p_date) w on true
    where p_lat is null or p_lng is null or (n.dist is not null and n.dist <= p_radius_km)
  ) r
  where (cardinality(r.times) > 0 or r.spots > 0)
  order by r.dist nulls last, r.times[1];
$$;
revoke all on function public.search_openings(date, text, double precision, double precision, double precision, integer) from public, app_anon, app_authenticated;
grant execute on function public.search_openings(date, text, double precision, double precision, double precision, integer) to app_anon, app_authenticated, app_service;

-- "Wheel alignment!!" → key "wheel_alignment", name "Wheel alignment!!" (trimmed); unique key.
create function private.service_type_key(p_name text) returns text
language plpgsql stable set search_path = ''
as $$
declare
  base text := left(btrim(regexp_replace(lower(p_name), '[^a-z0-9]+', '_', 'g'), '_'), 34);
  k text;
  i int := 1;
begin
  if char_length(base) < 2 then base := 'service'; end if;
  k := base;
  while exists (select 1 from public.service_types where key = k) loop
    i := i + 1; k := base || '_' || i;
  end loop;
  return k;
end;
$$;

create function private.clean_service_name(p_name text) returns text
language plpgsql immutable set search_path = ''
as $$
declare n text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if char_length(n) < 2 or char_length(n) > 40 then
    raise exception 'Service names must be 2 to 40 characters.' using errcode = 'P0001';
  end if;
  return upper(left(n, 1)) || substr(n, 2);
end;
$$;

-- A shop adds a service type, or reuses the one with the same name. Returns its key.
create function public.add_service_type(p_shop_id uuid, p_name text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := private.clean_service_name(p_name);
  t public.service_types;
begin
  if not (private.is_shop_member(p_shop_id) or private.is_admin()) then
    raise exception 'shop not found' using errcode = 'P0002';
  end if;
  select * into t from public.service_types where lower(name) = lower(v_name);
  if found then
    if not t.active then
      raise exception 'Squeeze-In has retired the service type "%". Pick one from the list, or ask us to bring it back.', t.name using errcode = 'P0001';
    end if;
    return t.key;
  end if;
  if (select count(*) from public.service_types where added_by_shop = p_shop_id and created_at > now() - interval '1 day') >= 5 then
    raise exception 'You''ve added 5 new service types today. Pick one from the list, or try again tomorrow.' using errcode = 'P0001';
  end if;
  insert into public.service_types (key, name, added_by_shop, added_by)
  values (private.service_type_key(v_name), v_name, p_shop_id, private.current_user_id())
  returning * into t;
  return t.key;
end;
$$;
revoke all on function public.add_service_type(uuid, text) from public, app_anon;
grant execute on function public.add_service_type(uuid, text) to app_authenticated;

create function public.admin_add_service_type(p_name text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := private.clean_service_name(p_name);
  v_key text;
begin
  if not private.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  if exists (select 1 from public.service_types where lower(name) = lower(v_name)) then
    update public.service_types set active = true where lower(name) = lower(v_name) returning key into v_key;
    return v_key;
  end if;
  insert into public.service_types (key, name, added_by)
  values (private.service_type_key(v_name), v_name, private.current_user_id()) returning key into v_key;
  return v_key;
end;
$$;

create function public.admin_update_service_type(p_key text, p_name text, p_active boolean, p_sort integer) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  if p_key = 'other' and not p_active then
    raise exception '"Other" is the catch-all and can''t be hidden.' using errcode = 'P0001';
  end if;
  begin
    update public.service_types set name = private.clean_service_name(p_name), active = p_active,
                                    sort = least(greatest(coalesce(p_sort, 100), 0), 10000)
     where key = p_key;
  exception when unique_violation then
    raise exception 'Another service type already has that name. Merge them instead.' using errcode = 'P0001';
  end;
  if not found then raise exception 'service type not found' using errcode = 'P0002'; end if;
end;
$$;

-- Move every job, waitlist entry and alert from one type to another, then remove the first.
create function public.admin_merge_service_type(p_from text, p_into text) returns integer
language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  if not private.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  if p_from = p_into or p_from = 'other' then
    raise exception 'Pick two different types ("Other" can''t be merged away).' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.service_types where key = p_into) or not exists (select 1 from public.service_types where key = p_from) then
    raise exception 'service type not found' using errcode = 'P0002';
  end if;
  update public.jobs set category = p_into where category = p_from;
  get diagnostics n = row_count;
  delete from public.waitlist w where w.category = p_from
     and exists (select 1 from public.waitlist x where x.phone = w.phone and x.date = w.date and x.category = p_into);
  update public.waitlist set category = p_into where category = p_from;
  delete from public.season_alerts a where a.category = p_from
     and exists (select 1 from public.season_alerts x where x.phone = a.phone and x.category = p_into);
  update public.season_alerts set category = p_into where category = p_from;
  delete from public.service_types where key = p_from;
  return n;
end;
$$;
revoke all on function public.admin_add_service_type(text), public.admin_update_service_type(text, text, boolean, integer),
  public.admin_merge_service_type(text, text) from public, app_anon;
grant execute on function public.admin_add_service_type(text), public.admin_update_service_type(text, text, boolean, integer),
  public.admin_merge_service_type(text, text) to app_authenticated;

-- 2. Shop profile details.
alter table public.shops
  add column about         text check (char_length(about) <= 1000),
  add column website       text check (website ~ '^https?://' and char_length(website) <= 300),
  add column facebook      text check (facebook ~ '^https://(www\.|m\.)?facebook\.com/' and char_length(facebook) <= 300),
  add column instagram     text check (instagram ~ '^https://(www\.)?instagram\.com/' and char_length(instagram) <= 300),
  add column tiktok        text check (tiktok ~ '^https://(www\.)?tiktok\.com/' and char_length(tiktok) <= 300),
  -- {"1": {"open": "08:00", "close": "17:00"}, ...}; ISO weekday keys 1 (Mon) to 7 (Sun); a missing day is closed.
  add column opening_hours jsonb not null default '{}'::jsonb check (jsonb_typeof(opening_hours) = 'object');
grant update (about, website, facebook, instagram, tiktok, opening_hours) on public.shops to app_authenticated;

create or replace view public.public_shops
with (security_invoker = false, security_barrier = true) as
select s.id, s.slug, s.name, s.address_line, s.city, s.province, s.postal_code,
       s.lat, s.lng, s.phone, s.hours, s.makes_serviced,
       (s.dropoff_capacity > 0 and cardinality(s.dropoff_days) > 0)
         or exists (select 1 from public.dropoff_dates d
                     where d.shop_id = s.id and d.capacity > 0
                       and d.date >= (now() at time zone s.time_zone)::date) as offers_dropoff,
       s.dropoff_from, s.dropoff_until, s.dropoff_ready_by, s.dropoff_days,
       s.logo_updated_at, s.time_zone,
       s.about, s.website, s.facebook, s.instagram, s.tiktok, s.opening_hours
from public.shops s
where s.status = 'active';
