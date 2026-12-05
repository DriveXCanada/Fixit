-- Optional job prices are public; shops can only price their own jobs.
begin;
create extension if not exists pgtap;
select plan(5);

insert into public.users (id, email) values
  ('b0000000-0000-4000-8000-0000000000a1', 'price-a@example.com'),
  ('b0000000-0000-4000-8000-0000000000b1', 'price-b@example.com');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email, status, lat, lng) values
  ('b1000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-0000000000a1', 'price-a', 'Price A', '1 A St', 'Halifax', 'B3H 1A1', '+19025550901', 'a@example.com', 'active', 44.64, -63.58),
  ('b1000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-0000000000b1', 'price-b', 'Price B', '1 B St', 'Halifax', 'B3H 1B1', '+19025550902', 'b@example.com', 'active', 44.64, -63.58);
insert into public.jobs (id, shop_id, name, category, duration_minutes, price_cents, price_is_from) values
  ('b2000000-0000-4000-8000-00000000000a', 'b1000000-0000-4000-8000-00000000000a', 'Oil change', 'oil_change', 30, 7999, false),
  ('b2000000-0000-4000-8000-00000000000b', 'b1000000-0000-4000-8000-00000000000b', 'Oil change', 'oil_change', 30, null, false);
insert into public.availability_blocks (shop_id, date, start_time, end_time, bays)
select s, current_date + 2, '08:00', '17:00', 1 from unnest(array['b1000000-0000-4000-8000-00000000000a', 'b1000000-0000-4000-8000-00000000000b']::uuid[]) s;

set local role app_anon;
select is((select price_cents from public.public_jobs where id = 'b2000000-0000-4000-8000-00000000000a'), 7999, 'anon sees a job price');
select is((select price_cents from public.search_openings(current_date + 2, 'oil_change', 44.64, -63.58)
            where job_id = 'b2000000-0000-4000-8000-00000000000a'), 7999, 'search returns the price');
select is((select count(*)::int from public.search_openings(current_date + 2, 'oil_change', 44.64, -63.58)
            where job_id = 'b2000000-0000-4000-8000-00000000000b' and price_cents is null), 1, 'unpriced jobs still listed');
reset role;

select set_config('app.user_id', 'b0000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
update public.jobs set price_cents = 1 where id = 'b2000000-0000-4000-8000-00000000000b';
select throws_ok($$ update public.jobs set price_cents = -5 where id = 'b2000000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'negative prices rejected');
reset role;
select is((select price_cents from public.jobs where id = 'b2000000-0000-4000-8000-00000000000b'), null,
  'shop cannot change another shop''s price');

select * from finish();
rollback;
