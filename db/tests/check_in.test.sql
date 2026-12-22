-- Check-in (early drop-off) and direct time changes the driver asked for.
begin;
create extension if not exists pgtap;
select plan(14);

insert into public.users (id, email) values
  ('aa000000-0000-4000-8000-0000000000a1', 'ci-a@example.com'),
  ('aa000000-0000-4000-8000-0000000000b1', 'ci-b@example.com');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email, status) values
  ('aa100000-0000-4000-8000-00000000000a', 'aa000000-0000-4000-8000-0000000000a1', 'ci-a', 'CI A', '1 A St', 'Halifax', 'B3H 1A1', '+19025550901', 'a@example.com', 'active'),
  ('aa100000-0000-4000-8000-00000000000b', 'aa000000-0000-4000-8000-0000000000b1', 'ci-b', 'CI B', '2 B St', 'Halifax', 'B3H 1A1', '+19025550902', 'b@example.com', 'active');
insert into public.jobs (id, shop_id, name, category, duration_minutes) values
  ('aa200000-0000-4000-8000-00000000000a', 'aa100000-0000-4000-8000-00000000000a', 'Oil', 'oil_change', 60);

create temp table _t on commit drop as
  select (date_trunc('day', now() at time zone 'America/Halifax') + interval '1 day 10 hours') at time zone 'America/Halifax' as tomorrow,
         (date_trunc('day', now() at time zone 'America/Halifax') + interval '6 days 10 hours') at time zone 'America/Halifax' as later;
grant select on _t to app_authenticated;
insert into public.bookings (id, shop_id, job_id, status, start_at, end_at, expires_at, responded_at) values
  ('aa300000-0000-4000-8000-000000000001', 'aa100000-0000-4000-8000-00000000000a', 'aa200000-0000-4000-8000-00000000000a', 'confirmed',
   (select tomorrow from _t), (select tomorrow from _t) + interval '1 hour', now(), now()),
  ('aa300000-0000-4000-8000-000000000002', 'aa100000-0000-4000-8000-00000000000a', 'aa200000-0000-4000-8000-00000000000a', 'confirmed',
   (select later from _t), (select later from _t) + interval '1 hour', now(), now());
insert into public.booking_contacts (booking_id, customer_name, customer_phone, sms_consent_at)
  select id, 'Dana', '+19025550188', now() from public.bookings where shop_id = 'aa100000-0000-4000-8000-00000000000a';

select set_config('app.user_id', 'aa000000-0000-4000-8000-0000000000b1', true);
set local role app_authenticated;
select throws_ok($$ select public.check_in_booking('aa300000-0000-4000-8000-000000000001') $$, 'P0002', null, 'other shop cannot check in');
select throws_ok($$ select public.change_booking_time('aa300000-0000-4000-8000-000000000001', now() + interval '2 days') $$, 'P0002', null, 'other shop cannot change the time');
reset role;

select set_config('app.user_id', 'aa000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select throws_ok($$ select public.check_in_booking('aa300000-0000-4000-8000-000000000002') $$, 'P0001', null, 'not more than 3 days early');
select lives_ok($$ select public.check_in_booking('aa300000-0000-4000-8000-000000000001') $$, 'car dropped off a day early is checked in');
select ok((select checked_in_at is not null from public.shop_booking_inbox where id = 'aa300000-0000-4000-8000-000000000001'), 'inbox shows checked in');
select throws_ok($$ select public.mark_booking_outcome('aa300000-0000-4000-8000-000000000001', 'no_show') $$, 'P0001', null, 'a checked-in car cannot be a no-show');
select lives_ok($$ select public.mark_booking_ready('aa300000-0000-4000-8000-000000000001') $$, 'checked-in car can be marked ready the day before');
select lives_ok($$ select public.mark_booking_outcome('aa300000-0000-4000-8000-000000000001', 'completed') $$, 'and completed the day before');
select throws_ok($$ select public.mark_booking_outcome('aa300000-0000-4000-8000-000000000002', 'completed') $$, 'P0001', null, 'a not-checked-in future booking still cannot be completed');

-- Driver called: change the time now.
select throws_ok($$ select public.change_booking_time('aa300000-0000-4000-8000-000000000002', now() - interval '1 hour') $$, 'P0001', null, 'new time must be in the future');
select lives_ok($$ select public.change_booking_time('aa300000-0000-4000-8000-000000000002', (select later from _t) + interval '1 day 3 hours', 'Driver called') $$, 'shop changes the time directly');
select is((select to_char(start_at at time zone 'America/Halifax', 'HH24') || '-' || to_char(end_at at time zone 'America/Halifax', 'HH24')
             from public.shop_booking_inbox where id = 'aa300000-0000-4000-8000-000000000002'), '13-14', 'moved, same length');
select is((select status || '/' || answered_via from public.booking_time_changes where booking_id = 'aa300000-0000-4000-8000-000000000002'),
  'accepted/phone', 'recorded as asked by the driver by phone');
select throws_ok($$ select public.check_in_booking('aa300000-0000-4000-8000-000000000001', true) $$, 'P0001', null, 'cannot undo check-in on a completed booking');
reset role;

select * from finish();
rollback;
