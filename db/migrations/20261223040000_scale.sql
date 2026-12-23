-- Scaling: indexes for the every-minute jobs and search, a distance pre-filter
-- in search, a shared geocode cache, and a lease so only one app instance runs
-- the scheduled jobs at a time.

-- Jobs scan confirmed bookings across all shops by time.
create index if not exists bookings_confirmed_start_idx on public.bookings (start_at) where status = 'confirmed';
create index if not exists bookings_feedback_due_idx on public.bookings (end_at)
  where feedback_sent_at is null and status in ('confirmed', 'completed', 'no_show');
create index if not exists bookings_shop_status_start_idx on public.bookings (shop_id, status, start_at);
-- Search: live shops by location; jobs by category.
create index if not exists shops_active_location_idx on public.shops (lat, lng) where status = 'active';
create index if not exists jobs_active_category_idx on public.jobs (category, shop_id) where active;
create index if not exists waitlist_open_idx on public.waitlist (created_at) where notified_at is null;
create index if not exists outbound_messages_created_idx on public.outbound_messages (created_at);

-- Search: only shops inside the radius's bounding box get their open times
-- worked out (that's the expensive part), instead of every shop in the country.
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

-- Address lookups shared by every app instance (the free lookup service allows one a second).
create table public.geocode_cache (
  query      text primary key,
  lat        double precision,
  lng        double precision,
  looked_up_at timestamptz not null default now()
);
alter table public.geocode_cache enable row level security;
grant all on public.geocode_cache to app_service;
create policy geocode_cache_service on public.geocode_cache for all to app_service using (true) with check (true);

-- One instance at a time runs the scheduled jobs: whoever takes the lease.
create table public.job_leases (
  name        text primary key,
  holder      text,
  held_until  timestamptz not null default '-infinity'
);
alter table public.job_leases enable row level security;
grant all on public.job_leases to app_service;
create policy job_leases_service on public.job_leases for all to app_service using (true) with check (true);
insert into public.job_leases (name) values ('scheduled') on conflict do nothing;
