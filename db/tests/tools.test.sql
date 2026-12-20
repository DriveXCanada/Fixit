-- Driver and shop tools: cancel, suggested times, car ready, updates/photos, alerts.
-- Focus: who may call what, and that the contact-hiding rule still holds.
begin;
create extension if not exists pgtap;
select plan(24);

insert into public.users (id, email) values
  ('a8000000-0000-4000-8000-0000000000a1', 'tools-a@example.com'),
  ('a8000000-0000-4000-8000-0000000000b1', 'tools-b@example.com');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email, status, lat, lng) values
  ('a8100000-0000-4000-8000-00000000000a', 'a8000000-0000-4000-8000-0000000000a1', 'tools-a', 'Tools A', '1 A St',
   'Halifax', 'B3H 1A1', '+19025550911', 'a@example.com', 'active', 44.64, -63.58),
  ('a8100000-0000-4000-8000-00000000000b', 'a8000000-0000-4000-8000-0000000000b1', 'tools-b', 'Tools B', '1 B St',
   'Halifax', 'B3H 1B1', '+19025550912', 'b@example.com', 'active', 44.64, -63.58);
insert into public.jobs (id, shop_id, name, category, duration_minutes) values
  ('a8200000-0000-4000-8000-00000000000a', 'a8100000-0000-4000-8000-00000000000a', 'Oil', 'oil_change', 60);
insert into public.availability_blocks (shop_id, date, start_time, end_time, bays)
values ('a8100000-0000-4000-8000-00000000000a', current_date + 2, '08:00', '17:00', 1);

create temp table _x on commit drop as
  select ((current_date + 2) + time '09:00') at time zone 'America/Halifax' as t1,
         ((current_date + 2) + time '13:00') at time zone 'America/Halifax' as t2,
         ((current_date + 2) + time '15:00') at time zone 'America/Halifax' as t3;
grant select on _x to app_anon, app_authenticated, app_service;

set local role app_service;
create temp table _b on commit drop as
  select * from public.create_booking_request('a8200000-0000-4000-8000-00000000000a', (select t1 from _x),
               'Casey Driver', '+19025550177', null, now());
create temp table _c on commit drop as
  select * from public.create_booking_request('a8200000-0000-4000-8000-00000000000a', (select t3 from _x),
               'Cancel Me', '+19025550178', null, now());
grant select on _b, _c to app_anon, app_authenticated, app_service;
reset role;

-- Shop B can't touch shop A's request
select set_config('app.user_id', 'a8000000-0000-4000-8000-0000000000b1', true);
set local role app_authenticated;
select throws_ok($$ select public.decline_booking_with_times((select booking_id from _b), array[(select t2 from _x)]) $$,
  'P0002', null, 'another shop cannot decline it');
reset role;

-- Shop A declines and suggests a time
select set_config('app.user_id', 'a8000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select throws_ok($$ select public.decline_booking_with_times((select booking_id from _b),
                    array[(select t2 from _x), (select t2 from _x) + interval '1 hour', (select t2 from _x) + interval '2 hours', (select t3 from _x) + interval '1 hour']) $$,
  '22023', null, 'at most 3 suggested times');
select lives_ok($$ select public.decline_booking_with_times((select booking_id from _b), array[(select t2 from _x)]) $$,
  'shop declines with a suggested time');
select is((select customer_phone from public.shop_booking_inbox where id = (select booking_id from _b)), null,
  'declined booking keeps the contact hidden');
reset role;

-- Driver side
set local role app_anon;
select is((select cardinality(alt_times) from public.booking_extras((select public_token from _b))), 1, 'driver sees the suggested time');
select throws_ok($$ select * from public.take_suggested_time((select public_token from _b), (select t2 from _x)) $$,
  '42501', null, 'anon cannot book a suggested time directly (server only)');
reset role;

set local role app_service;
select throws_ok($$ select * from public.take_suggested_time((select public_token from _b), (select t3 from _x)) $$,
  'P0001', 'that time is not on offer', 'only offered times can be taken');
create temp table _n on commit drop as
  select * from public.take_suggested_time((select public_token from _b), (select t2 from _x));
grant select on _n to app_anon, app_authenticated, app_service;
select throws_ok($$ select * from public.take_suggested_time((select public_token from _b), (select t2 from _x)) $$,
  'P0001', 'that time is not on offer', 'a suggestion can only be taken once');
reset role;

select is((select status::text from public.bookings where id = (select booking_id from _n)), 'confirmed', 'new booking is confirmed');
select is((select rebooked_from from public.bookings where id = (select booking_id from _n)), (select booking_id from _b),
  'new booking links back');
select is((select customer_name from public.booking_contacts where booking_id = (select booking_id from _n)), 'Casey Driver',
  'contact copied to the new booking');

-- Driver cancels the other request with its token
set local role app_anon;
select throws_ok($$ select public.cancel_booking_by_driver('00000000-0000-4000-8000-000000000000') $$,
  'P0002', null, 'wrong token cannot cancel');
select lives_ok($$ select public.cancel_booking_by_driver((select public_token from _c)) $$, 'driver cancels with their link');
select throws_ok($$ select public.cancel_booking_by_driver((select public_token from _c)) $$,
  'P0001', null, 'cannot cancel twice');
reset role;
select is((select cancelled_by from public.bookings where id = (select booking_id from _c)), 'driver', 'cancelled by driver recorded');

-- Car ready and updates on the confirmed booking (move it into the past to "start" it)
update public.bookings set start_at = now() - interval '30 minutes', end_at = now() + interval '30 minutes'
 where id = (select booking_id from _n);

select set_config('app.user_id', 'a8000000-0000-4000-8000-0000000000b1', true);
set local role app_authenticated;
select throws_ok($$ select public.mark_booking_ready((select booking_id from _n)) $$, 'P0002', null, 'another shop cannot mark it ready');
select throws_ok($$ select public.add_booking_update((select booking_id from _n), 'hi', null, false) $$, 'P0002', null,
  'another shop cannot send an update');
reset role;

select set_config('app.user_id', 'a8000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select lives_ok($$ select public.mark_booking_ready((select booking_id from _n)) $$, 'shop marks the car ready');
create temp table _u on commit drop as
  select public.add_booking_update((select booking_id from _n), 'Pads are worn', 15000, true) as id;
grant select on _u to app_anon, app_authenticated, app_service;
select lives_ok($$ select public.add_booking_photo((select id from _u), 'image/png', '\x89504e47'::bytea) $$, 'shop adds a photo');
select is((select count(*)::int from public.booking_photos), 1, 'shop can read its own photo');
reset role;

select set_config('app.user_id', 'a8000000-0000-4000-8000-0000000000b1', true);
set local role app_authenticated;
select is((select count(*)::int from public.booking_photos), 0, 'another shop cannot see the photo');
reset role;

create temp table _p on commit drop as select id from public.booking_photos limit 1;
grant select on _p to app_anon;
set local role app_anon;
select is((select count(*)::int from public.booking_photo_for_token((select public_token from _n), (select id from _p))), 1,
  'the booking link opens its own photo');
select is((select count(*)::int from public.booking_photo_for_token((select public_token from _c), (select id from _p))), 0,
  'a different booking link cannot open the photo');
select lives_ok($$ select public.respond_to_update((select public_token from _n), (select id from _u), 'approved') $$,
  'driver approves with their link');
reset role;

select * from finish();
rollback;
