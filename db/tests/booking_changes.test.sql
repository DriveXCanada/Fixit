-- Shop cancel, time changes with the driver's OK, early completion, 10pm auto-complete.
begin;
create extension if not exists pgtap;
select plan(22);

insert into public.users (id, email) values
  ('a9000000-0000-4000-8000-0000000000a1', 'bc-a@example.com'),
  ('a9000000-0000-4000-8000-0000000000b1', 'bc-b@example.com');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email, status) values
  ('a9100000-0000-4000-8000-00000000000a', 'a9000000-0000-4000-8000-0000000000a1', 'bc-a', 'BC A', '1 A St', 'Halifax', 'B3H 1A1', '+19025550901', 'a@example.com', 'active'),
  ('a9100000-0000-4000-8000-00000000000b', 'a9000000-0000-4000-8000-0000000000b1', 'bc-b', 'BC B', '2 B St', 'Halifax', 'B3H 1A1', '+19025550902', 'b@example.com', 'active');
insert into public.jobs (id, shop_id, name, category, duration_minutes) values
  ('a9200000-0000-4000-8000-00000000000a', 'a9100000-0000-4000-8000-00000000000a', 'Oil', 'oil_change', 60);

-- Bookings (confirmed): 1 in 2 days, 2 in 3 days, 3 later today (if before 9pm) else in 1h, 4 started 3 hours ago yesterday-ish.
create temp table _t on commit drop as
  select (date_trunc('day', now() at time zone 'America/Halifax') + interval '2 days 10 hours') at time zone 'America/Halifax' as d2,
         (date_trunc('day', now() at time zone 'America/Halifax') + interval '1 day 10 hours') at time zone 'America/Halifax' as d1,
         now() + interval '1 hour' as soon,
         (date_trunc('day', now() at time zone 'America/Halifax') - interval '1 day' + interval '10 hours') at time zone 'America/Halifax' as yday;
grant select on _t to app_authenticated, app_service;
insert into public.bookings (id, shop_id, job_id, status, start_at, end_at, expires_at, responded_at) values
  ('a9300000-0000-4000-8000-000000000001', 'a9100000-0000-4000-8000-00000000000a', 'a9200000-0000-4000-8000-00000000000a', 'confirmed',
   (select d2 from _t), (select d2 from _t) + interval '1 hour', now(), now()),
  ('a9300000-0000-4000-8000-000000000002', 'a9100000-0000-4000-8000-00000000000a', 'a9200000-0000-4000-8000-00000000000a', 'confirmed',
   (select d2 from _t), (select d2 from _t) + interval '1 hour', now(), now()),
  ('a9300000-0000-4000-8000-000000000003', 'a9100000-0000-4000-8000-00000000000a', 'a9200000-0000-4000-8000-00000000000a', 'confirmed',
   (select d1 from _t), (select d1 from _t) + interval '1 hour', now(), now()),
  ('a9300000-0000-4000-8000-000000000004', 'a9100000-0000-4000-8000-00000000000a', 'a9200000-0000-4000-8000-00000000000a', 'confirmed',
   (select yday from _t), (select yday from _t) + interval '1 hour', now(), now());
insert into public.booking_contacts (booking_id, customer_name, customer_phone, sms_consent_at)
  select id, 'Dana', '+19025550188', now() from public.bookings where shop_id = 'a9100000-0000-4000-8000-00000000000a';

-- Another shop can't touch these.
select set_config('app.user_id', 'a9000000-0000-4000-8000-0000000000b1', true);
set local role app_authenticated;
select throws_ok($$ select public.cancel_booking_by_shop('a9300000-0000-4000-8000-000000000001', 'x') $$, 'P0002', null, 'other shop cannot cancel');
select throws_ok($$ select public.propose_time_change('a9300000-0000-4000-8000-000000000001', now() + interval '3 days') $$, 'P0002', null, 'other shop cannot move');
reset role;
set local role app_anon;
select throws_ok($$ select public.answer_time_change(gen_random_uuid(), true, 'link') $$, '42501', null, 'drivers cannot call answer_time_change directly');
reset role;

-- Shop A
select set_config('app.user_id', 'a9000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select throws_ok($$ select public.cancel_booking_by_shop('a9300000-0000-4000-8000-000000000001', '  ') $$, 'P0001', null, 'a reason is required');
select lives_ok($$ select public.cancel_booking_by_shop('a9300000-0000-4000-8000-000000000001', 'Lift is broken, sorry!') $$, 'shop cancels');
select is((select status || '/' || cancelled_by || '/' || cancel_reason from public.shop_booking_inbox where id = 'a9300000-0000-4000-8000-000000000001'),
  'cancelled/shop/Lift is broken, sorry!', 'cancel recorded with reason');
select is((select customer_phone from public.shop_booking_inbox where id = 'a9300000-0000-4000-8000-000000000001'), null,
  'after cancelling, the shop no longer sees the driver''s phone');

select throws_ok($$ select public.propose_time_change('a9300000-0000-4000-8000-000000000002', now() + interval '5 minutes') $$,
  'P0001', null, 'new time must be 30+ minutes away');
create temp table _c on commit drop as
  select public.propose_time_change('a9300000-0000-4000-8000-000000000002', (select d2 from _t) + interval '3 hours', 'Parts arrive later') as id;
select is((select to_char(change_start_at - start_at, 'HH24') from public.shop_booking_inbox where id = 'a9300000-0000-4000-8000-000000000002'), '03',
  'inbox shows the proposed time');
select is((select to_char(start_at at time zone 'America/Halifax', 'HH24') from public.shop_booking_inbox where id = 'a9300000-0000-4000-8000-000000000002'), '10',
  'booking unchanged until the driver accepts');
select throws_ok($$ update public.booking_time_changes set status = 'accepted' $$, '42501', null, 'shop cannot accept on the driver''s behalf');
reset role;
grant select on _c to app_service, app_authenticated;
create temp table _tok on commit drop as select public_token from public.bookings where id = 'a9300000-0000-4000-8000-000000000002';
grant select on _tok to app_anon;

set local role app_anon;
select is((select note from public.open_time_change_for_token((select public_token from _tok))),
  'Parts arrive later', 'driver sees the proposal on the status page');
reset role;
set local role app_service;
select lives_ok($$ select public.answer_time_change((select id from _c), true, 'link') $$, 'driver accepts');
select throws_ok($$ select public.answer_time_change((select id from _c), false, 'sms') $$, 'P0001', null, 'cannot answer twice');
reset role;
select is((select to_char(start_at at time zone 'America/Halifax', 'HH24') || '-' || to_char(end_at at time zone 'America/Halifax', 'HH24')
             from public.bookings where id = 'a9300000-0000-4000-8000-000000000002'), '13-14', 'booking moved, same length');

-- Early completion: a booking tomorrow can't be completed; today's can before its start time.
select set_config('app.user_id', 'a9000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select throws_ok($$ select public.mark_booking_outcome('a9300000-0000-4000-8000-000000000003', 'completed') $$, 'P0001', null, 'cannot complete a future day');
reset role;
update public.bookings set start_at = now() + interval '2 minutes', end_at = now() + interval '62 minutes'
 where id = 'a9300000-0000-4000-8000-000000000003'
   and ((now() + interval '2 minutes') at time zone 'America/Halifax')::date = (now() at time zone 'America/Halifax')::date;
set local role app_authenticated;
select throws_ok($$ select public.mark_booking_outcome('a9300000-0000-4000-8000-000000000003', 'no_show') $$, 'P0001', null, 'no-show only once it started');
reset role;

-- 10pm auto-complete: the unmarked booking from yesterday is completed.
set local role app_service;
select is((select sum(n)::int from public.auto_complete_bookings()), 1, 'auto-completes the unmarked past booking');
reset role;
select is((select status::text || ' ' || (auto_completed_at is not null)::text from public.bookings where id = 'a9300000-0000-4000-8000-000000000004'),
  'completed true', 'marked completed automatically');
select is((select status::text from public.bookings where id = 'a9300000-0000-4000-8000-000000000002'), 'confirmed', 'future bookings untouched');
select set_config('app.user_id', 'a9000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select lives_ok($$ select public.mark_booking_outcome('a9300000-0000-4000-8000-000000000004', 'no_show') $$, 'shop can switch an auto-completed one to no-show');
reset role;
select is((select status::text from public.bookings where id = 'a9300000-0000-4000-8000-000000000004'), 'no_show', 'now a no-show (not billed)');

select * from finish();
rollback;
