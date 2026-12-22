-- Drop-off dates: a date row opens or closes a day and sets that day's window.
begin;
create extension if not exists pgtap;
select plan(13);

insert into public.users (id, email) values
  ('a8000000-0000-4000-8000-0000000000a1', 'dd-a@example.com'),
  ('a8000000-0000-4000-8000-0000000000b1', 'dd-b@example.com');
-- Shop A: no weekly drop-offs (dates only). Shop B: weekly every day, 1 car.
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email, status,
                          lat, lng, dropoff_capacity, dropoff_days) values
  ('a8100000-0000-4000-8000-00000000000a', 'a8000000-0000-4000-8000-0000000000a1', 'dd-a', 'DD A', '1 A St',
   'Halifax', 'B3H 1A1', '+19025550901', 'a@example.com', 'active', 44.64, -63.58, 0, '{}'),
  ('a8100000-0000-4000-8000-00000000000b', 'a8000000-0000-4000-8000-0000000000b1', 'dd-b', 'DD B', '2 B St',
   'Halifax', 'B3H 1A1', '+19025550902', 'b@example.com', 'active', 44.64, -63.58, 1, '{1,2,3,4,5,6,7}');
insert into public.jobs (id, shop_id, name, category, duration_minutes, booking_mode) values
  ('a8200000-0000-4000-8000-00000000000a', 'a8100000-0000-4000-8000-00000000000a', 'Brakes', 'brakes', 120, 'dropoff'),
  ('a8200000-0000-4000-8000-00000000000b', 'a8100000-0000-4000-8000-00000000000b', 'Brakes', 'brakes', 120, 'both');

set local role app_anon;
select is(public.dropoff_spots_left('a8200000-0000-4000-8000-00000000000a', current_date + 3), 0, 'dates-only shop: closed by default');
select is((select offers_dropoff from public.public_shops where slug = 'dd-a'), false, 'not listed as offering drop-offs yet');
select throws_ok($$ insert into public.dropoff_dates (shop_id, date, capacity) values ('a8100000-0000-4000-8000-00000000000a', current_date + 3, 3) $$,
  '42501', null, 'drivers cannot add drop-off dates');
reset role;

-- Shop A's owner opens one date with its own window; tries to touch shop B.
select set_config('app.user_id', 'a8000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
insert into public.dropoff_dates (shop_id, date, capacity, d_from, d_until, d_ready_by)
  values ('a8100000-0000-4000-8000-00000000000a', current_date + 3, 3, '08:00', '10:00', '16:30');
select throws_ok($$ insert into public.dropoff_dates (shop_id, date, capacity) values ('a8100000-0000-4000-8000-00000000000b', current_date + 3, 0) $$,
  '42501', null, 'a shop cannot change another shop''s dates');
select throws_ok($$ insert into public.dropoff_dates (shop_id, date, capacity, d_from, d_until, d_ready_by)
                   values ('a8100000-0000-4000-8000-00000000000a', current_date + 4, 2, '10:00', '09:00', '17:00') $$,
  '23514', null, 'a window that ends before it starts is refused');
reset role;

set local role app_anon;
select is(public.dropoff_spots_left('a8200000-0000-4000-8000-00000000000a', current_date + 3), 3, 'opened date has 3 spots');
select is(public.dropoff_spots_left('a8200000-0000-4000-8000-00000000000a', current_date + 4), 0, 'other dates stay closed');
select is((select offers_dropoff from public.public_shops where slug = 'dd-a'), true, 'now listed as offering drop-offs');
select is((select to_char(dropoff_from, 'HH24:MI') || '-' || to_char(dropoff_until, 'HH24:MI') || ' ' || to_char(dropoff_ready_by, 'HH24:MI')
             from public.search_openings(current_date + 3, 'brakes', 44.64, -63.58) where shop_slug = 'dd-a'),
  '08:00-10:00 16:30', 'search shows that date''s window');
select is((select count(*)::int from public.upcoming_dropoff_days('a8100000-0000-4000-8000-00000000000a')), 1, 'one upcoming drop-off day');
reset role;

set local role app_service;
create temp table _b on commit drop as
  select * from public.create_dropoff_request('a8200000-0000-4000-8000-00000000000a', current_date + 3, 'Dana', '+19025550188', null, now());
reset role;
select ok((select to_char(start_at at time zone 'America/Halifax', 'HH24:MI') = '08:00'
              and to_char(dropoff_until at time zone 'America/Halifax', 'HH24:MI') = '10:00'
              and to_char(end_at at time zone 'America/Halifax', 'HH24:MI') = '16:30'
             from public.bookings where id = (select booking_id from _b)), 'booking uses that date''s window and pickup time');

-- Shop B closes one of its weekly days and gives another more cars.
select set_config('app.user_id', 'a8000000-0000-4000-8000-0000000000b1', true);
set local role app_authenticated;
insert into public.dropoff_dates (shop_id, date, capacity) values
  ('a8100000-0000-4000-8000-00000000000b', current_date + 3, 0),
  ('a8100000-0000-4000-8000-00000000000b', current_date + 5, 4);
reset role;
set local role app_anon;
select is(public.dropoff_spots_left('a8200000-0000-4000-8000-00000000000b', current_date + 3), 0, 'closed date overrides the weekly day');
select is(public.dropoff_spots_left('a8200000-0000-4000-8000-00000000000b', current_date + 5), 4, 'date with more cars overrides weekly 1');
reset role;

select * from finish();
rollback;
