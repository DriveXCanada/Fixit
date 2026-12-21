-- Where a shop's map point came from: its street address (OpenStreetMap
-- lookup) or only its postal area. Shops still on a postal area are looked up
-- again in the background, one a minute, at most once a week each.
alter table public.shops
  add column location_source text check (location_source in ('address', 'postal')),
  add column location_checked_at timestamptz;
