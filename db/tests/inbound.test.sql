-- Texts drivers send to the Squeeze-In number: admin sees all; a shop sees
-- a driver's text only on its own booking, and only after accepting it.
begin;
create extension if not exists pgtap;
select plan(14);

insert into public.users (id, email) values
  ('a9000000-0000-4000-8000-0000000000a1', 'inbound-a@example.com'),
  ('a9000000-0000-4000-8000-0000000000b1', 'inbound-b@example.com'),
  ('a9000000-0000-4000-8000-0000000000c1', 'inbound-admin@example.com');
insert into public.admins (user_id) values ('a9000000-0000-4000-8000-0000000000c1');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email, status, lat, lng) values
  ('a9100000-0000-4000-8000-00000000000a', 'a9000000-0000-4000-8000-0000000000a1', 'inbound-a', 'Inbound A', '1 A St',
   'Halifax', 'B3H 1A1', '+19025550911', 'a@example.com', 'active', 44.64, -63.58),
  ('a9100000-0000-4000-8000-00000000000b', 'a9000000-0000-4000-8000-0000000000b1', 'inbound-b', 'Inbound B', '1 B St',
   'Halifax', 'B3H 1B1', '+19025550912', 'b@example.com', 'active', 44.64, -63.58);
insert into public.jobs (id, shop_id, name, category, duration_minutes) values
  ('a9200000-0000-4000-8000-00000000000a', 'a9100000-0000-4000-8000-00000000000a', 'Oil', 'oil_change', 60);
insert into public.availability_blocks (shop_id, date, start_time, end_time, bays)
values ('a9100000-0000-4000-8000-00000000000a', current_date + 2, '08:00', '17:00', 1);

set local role app_service;
create temp table _b on commit drop as
  select * from public.create_booking_request('a9200000-0000-4000-8000-00000000000a',
    ((current_date + 2) + time '09:00') at time zone 'America/Halifax', 'Text Driver', '+19025550188', null, now());
grant select on _b to app_authenticated, app_service;
insert into public.inbound_messages (from_phone, body, kind, booking_id, twilio_sid)
  select '+19025550188', 'Running late', 'question', booking_id, 'SM1' from _b;
insert into public.inbound_messages (from_phone, body, kind, twilio_sid) values ('+19025550199', 'Hello?', 'other', 'SM2');
reset role;

select throws_ok($$ insert into public.inbound_messages (from_phone, body, kind, twilio_sid) values ('+19025550199', 'again', 'other', 'SM2') $$,
  '23505', null, 'a Twilio message is stored once');

-- Before acceptance: shop A can't read the text, only that one exists.
select set_config('app.user_id', 'a9000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select is((select count(*)::int from public.inbound_messages), 0, 'shop cannot read a text on a request it has not accepted');
select is(public.driver_text_count((select booking_id from _b)), 1, 'shop sees a count of held texts');
select throws_ok($$ insert into public.inbound_messages (from_phone, body, kind) values ('+19025550100', 'x', 'other') $$,
  '42501', null, 'shop cannot write texts');
select lives_ok($$ select public.accept_booking((select booking_id from _b)) $$, 'shop accepts');
select is((select body from public.inbound_messages), 'Running late', 'after accepting, the shop reads the text on its booking');
select is((select count(*)::int from public.inbound_messages where kind = 'other'), 0, 'shop never sees texts that are not about its bookings');
update public.inbound_messages set read_at = now();
reset role;
select is((select count(*)::int from public.inbound_messages where read_at is not null and twilio_sid in ('SM1','SM2')), 0,
  'shop cannot mark texts read (admin only)');

-- Shop B: nothing, not even the count.
select set_config('app.user_id', 'a9000000-0000-4000-8000-0000000000b1', true);
set local role app_authenticated;
select is((select count(*)::int from public.inbound_messages), 0, 'another shop reads nothing');
select is(public.driver_text_count((select booking_id from _b)), 0, 'another shop gets no count');
reset role;

-- Drivers (anon) have no access.
set local role app_anon;
select throws_ok($$ select * from public.inbound_messages $$, '42501', null, 'anon cannot read texts');
reset role;

-- Admin reads all and marks them read.
select set_config('app.user_id', 'a9000000-0000-4000-8000-0000000000c1', true);
set local role app_authenticated;
select is((select count(*)::int from public.inbound_messages where twilio_sid in ('SM1','SM2')), 2, 'admin reads every text');
update public.inbound_messages set read_at = now() where twilio_sid in ('SM1','SM2');
reset role;
select is((select count(*)::int from public.inbound_messages where read_at is not null and twilio_sid in ('SM1','SM2')), 2, 'admin marks texts read');

-- Cancelled: hidden from the shop again.
update public.bookings set status = 'cancelled', cancelled_at = now() where id = (select booking_id from _b);
select set_config('app.user_id', 'a9000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select is((select count(*)::int from public.inbound_messages), 0, 'cancelled booking: the shop no longer sees the text');
reset role;

select * from finish();
rollback;
