-- Drop-off appointments: daily capacity, separate from timed bays; privacy rule unchanged.
begin;
create extension if not exists pgtap;
select plan(15);

insert into public.users (id, email) values
  ('a7000000-0000-4000-8000-0000000000a1', 'drop-a@example.com');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email, status,
                          lat, lng, dropoff_capacity, dropoff_days) values
  ('a7100000-0000-4000-8000-00000000000a', 'a7000000-0000-4000-8000-0000000000a1', 'drop-a', 'Drop A', '1 A St',
   'Halifax', 'B3H 1A1', '+19025550901', 'a@example.com', 'active', 44.64, -63.58, 2, '{1,2,3,4,5,6,7}');
insert into public.jobs (id, shop_id, name, category, duration_minutes, booking_mode) values
  ('a7200000-0000-4000-8000-00000000000a', 'a7100000-0000-4000-8000-00000000000a', 'Brakes', 'brakes', 120, 'both'),
  ('a7200000-0000-4000-8000-00000000000b', 'a7100000-0000-4000-8000-00000000000a', 'Oil', 'oil_change', 30, 'timed');
insert into public.availability_blocks (shop_id, date, start_time, end_time, bays)
values ('a7100000-0000-4000-8000-00000000000a', current_date + 2, '08:00', '17:00', 1);

create temp table _t on commit drop as
  select (select count(*)::int from public.available_start_times('a7200000-0000-4000-8000-00000000000a', current_date + 2)) as timed_before;
grant select on _t to app_anon, app_authenticated, app_service;

set local role app_anon;
select is(public.dropoff_spots_left('a7200000-0000-4000-8000-00000000000a', current_date + 2), 2, 'two drop-off spots');
select is(public.dropoff_spots_left('a7200000-0000-4000-8000-00000000000b', current_date + 2), 0, 'timed-only job has no drop-off');
select is((select dropoff_spots from public.search_openings(current_date + 2, 'brakes', 44.64, -63.58)
            where job_id = 'a7200000-0000-4000-8000-00000000000a'), 2, 'search shows drop-off spots');
select throws_ok($$ select * from public.create_dropoff_request('a7200000-0000-4000-8000-00000000000a', current_date + 2,
                   'X', '+19025550100', null, now()) $$, '42501', null, 'anon cannot create a drop-off directly');
reset role;

set local role app_service;
create temp table _b on commit drop as
  select * from public.create_dropoff_request('a7200000-0000-4000-8000-00000000000a', current_date + 2,
               'Dana Driver', '+19025550188', null, now());
grant select on _b to app_authenticated;
select lives_ok($$ select * from public.create_dropoff_request('a7200000-0000-4000-8000-00000000000a', current_date + 2,
                   'Second', '+19025550189', null, now()) $$, 'second drop-off fits');
select throws_ok($$ select * from public.create_dropoff_request('a7200000-0000-4000-8000-00000000000a', current_date + 2,
                   'Third', '+19025550190', null, now()) $$, 'P0001', 'that drop-off day is no longer available', 'capacity enforced');
reset role;

select ok((select is_dropoff and to_char(start_at at time zone 'America/Halifax', 'HH24:MI') = '07:30'
                  and to_char(dropoff_until at time zone 'America/Halifax', 'HH24:MI') = '09:00'
                  and to_char(end_at at time zone 'America/Halifax', 'HH24:MI') = '17:00'
             from public.bookings where id = (select booking_id from _b)), 'drop-off window and ready-by time stored');
select is((select count(*)::int from public.available_start_times('a7200000-0000-4000-8000-00000000000a', current_date + 2)),
          (select timed_before from _t), 'drop-offs do not take timed bays');
select is(public.dropoff_spots_left('a7200000-0000-4000-8000-00000000000a', current_date + 2), 0, 'no spots left');

-- Shop owner
select set_config('app.user_id', 'a7000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select is((select customer_phone from public.shop_booking_inbox where id = (select booking_id from _b)), null,
  'drop-off contact hidden before accepting');
select is((select needs_outcome from public.shop_booking_inbox where id = (select booking_id from _b)), false,
  'future drop-off needs no outcome yet');
select lives_ok($$ select public.accept_booking((select booking_id from _b)) $$, 'shop accepts the drop-off');
select is((select customer_phone from public.shop_booking_inbox where id = (select booking_id from _b)), '+19025550188',
  'contact visible after accepting');
select throws_ok($$ update public.shops set dropoff_until = '06:00' where id = 'a7100000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'drop-off window must end after it starts');
update public.shops set dropoff_days = '{}' where id = 'a7100000-0000-4000-8000-00000000000a';
reset role;
select is(public.dropoff_spots_left('a7200000-0000-4000-8000-00000000000a', current_date + 3), 0, 'no drop-offs on days the shop turned off');

select * from finish();
rollback;
