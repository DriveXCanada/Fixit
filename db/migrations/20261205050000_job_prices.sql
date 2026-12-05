-- Optional pre-tax price per job, shown to drivers so they can compare shops.
-- price_is_from = true means "from $X" (a starting price), else a set price.

alter table public.jobs
  add column price_cents   integer check (price_cents between 0 and 10000000),
  add column price_is_from boolean not null default false;

create or replace view public.public_jobs
with (security_invoker = false, security_barrier = true) as
select j.id, j.shop_id, j.name, j.category, j.duration_minutes, j.price_cents, j.price_is_from
from public.jobs j
join public.shops s on s.id = j.shop_id
where s.status = 'active' and j.active;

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
  price_cents integer, price_is_from boolean
)
language sql stable security definer set search_path = ''
as $$
  select r.s_id, r.s_slug, r.s_name, r.s_address, r.dist, r.j_id, r.j_name, r.j_duration, r.times,
         r.j_price, r.j_from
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
                 order by t limit p_max_times) as times
    from public.shops s
    join public.jobs j on j.shop_id = s.id
    where s.status = 'active' and j.active and j.category = p_category
  ) r
  where cardinality(r.times) > 0
    and (p_lat is null or p_lng is null or (r.dist is not null and r.dist <= p_radius_km))
  order by r.dist nulls last, r.times[1];
$$;

revoke all on function public.search_openings(date, public.job_category, double precision, double precision, double precision, integer) from public;
grant execute on function public.search_openings(date, public.job_category, double precision, double precision, double precision, integer)
  to app_anon, app_authenticated, app_service;
