-- pgTAP tests for the contact-hiding privacy rule and the access rules
-- around it. Run with `scripts/test-db.sh` against a
-- throwaway Postgres.
begin;
create extension if not exists pgtap;

select plan(45);

-- ---------------------------------------------------------------------------
-- Fixtures (created as the migration owner, rolled back at the end)
-- ---------------------------------------------------------------------------
insert into public.users (id, email) values
  ('e0000000-0000-4000-8000-0000000000a1', 'test-owner-a@example.com'),
  ('e0000000-0000-4000-8000-0000000000a2', 'test-staff-a@example.com'),
  ('e0000000-0000-4000-8000-0000000000b1', 'test-owner-b@example.com'),
  ('e0000000-0000-4000-8000-0000000000c1', 'test-admin@example.com');
insert into public.admins (user_id) values ('e0000000-0000-4000-8000-0000000000c1');

insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email, status) values
  ('e1000000-0000-4000-8000-00000000000a', 'e0000000-0000-4000-8000-0000000000a1', 'test-shop-a', 'Test Shop A', '1 A St', 'Halifax', 'B3H 1A1', '+19025550901', 'secret-billing-a@example.com', 'active'),
  ('e1000000-0000-4000-8000-00000000000b', 'e0000000-0000-4000-8000-0000000000b1', 'test-shop-b', 'Test Shop B', '1 B St', 'Halifax', 'B3H 1B1', '+19025550902', 'b@example.com', 'paused');
update public.shops set agreement_version = 'test', agreement_accepted_at = now() where id::text like 'e1000000%';
insert into public.shop_users (user_id, shop_id, role) values
  ('e0000000-0000-4000-8000-0000000000a2', 'e1000000-0000-4000-8000-00000000000a', 'staff');

insert into public.jobs (id, shop_id, name, category, duration_minutes) values
  ('e2000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-00000000000a', 'Tire swap', 'tires', 30),
  ('e2000000-0000-4000-8000-00000000000b', 'e1000000-0000-4000-8000-00000000000b', 'Oil change', 'oil_change', 45);

-- A1 pending, A2 pending but past expires_at (cron not run yet), A3 declined,
-- A4 confirmed in the future, A5 confirmed in the past, B1 confirmed at shop B.
insert into public.bookings (id, shop_id, job_id, start_at, end_at, status, expires_at, problem) values
  ('e3000000-0000-4000-8000-0000000000a1', 'e1000000-0000-4000-8000-00000000000a', 'e2000000-0000-4000-8000-00000000000a', now() + interval '1 day', now() + interval '1 day 30 min', 'pending',   now() + interval '30 min', 'flat'),
  ('e3000000-0000-4000-8000-0000000000a2', 'e1000000-0000-4000-8000-00000000000a', 'e2000000-0000-4000-8000-00000000000a', now() + interval '1 day', now() + interval '1 day 30 min', 'pending',   now() - interval '1 min',  null),
  ('e3000000-0000-4000-8000-0000000000a3', 'e1000000-0000-4000-8000-00000000000a', 'e2000000-0000-4000-8000-00000000000a', now() + interval '1 day', now() + interval '1 day 30 min', 'declined',  now() - interval '1 hour', null),
  ('e3000000-0000-4000-8000-0000000000a4', 'e1000000-0000-4000-8000-00000000000a', 'e2000000-0000-4000-8000-00000000000a', now() + interval '1 day', now() + interval '1 day 30 min', 'confirmed', now() - interval '1 hour', null),
  ('e3000000-0000-4000-8000-0000000000a5', 'e1000000-0000-4000-8000-00000000000a', 'e2000000-0000-4000-8000-00000000000a', now() - interval '1 hour', now() - interval '30 min', 'confirmed', now() - interval '1 day', null),
  ('e3000000-0000-4000-8000-0000000000b1', 'e1000000-0000-4000-8000-00000000000b', 'e2000000-0000-4000-8000-00000000000b', now() + interval '1 day', now() + interval '1 day 45 min', 'confirmed', now() - interval '1 hour', null);

insert into public.booking_contacts (booking_id, customer_name, customer_phone, sms_consent_at)
select b.id, 'Driver ' || right(b.id::text, 2), '+1902555' || lpad((row_number() over (order by b.id))::text, 4, '0'), now()
from public.bookings b where b.id::text like 'e3000000%';

-- Look up a token before switching roles (shops cannot read it).
create temp table _tok on commit drop as
  select public_token from public.bookings where id = 'e3000000-0000-4000-8000-0000000000a1';
grant select on _tok to app_anon;

-- ---------------------------------------------------------------------------
-- Shop A owner
-- ---------------------------------------------------------------------------
select set_config('app.user_id', 'e0000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;

select is((select count(*) from public.bookings where id::text like 'e3000000%')::int, 5,
  'shop A sees its own 5 requests and none of shop B''s');

select is((select count(*) from public.booking_contacts where booking_id = 'e3000000-0000-4000-8000-0000000000a1')::int, 0,
  'pending request: contact row hidden');
select is((select count(*) from public.booking_contacts where booking_id = 'e3000000-0000-4000-8000-0000000000a2')::int, 0,
  'pending-but-overdue request: contact row hidden');
select is((select count(*) from public.booking_contacts where booking_id = 'e3000000-0000-4000-8000-0000000000a3')::int, 0,
  'declined request: contact row hidden');
select is((select count(*) from public.booking_contacts where booking_id = 'e3000000-0000-4000-8000-0000000000a4')::int, 1,
  'confirmed booking: contact visible');
select is((select count(*) from public.booking_contacts where booking_id = 'e3000000-0000-4000-8000-0000000000b1')::int, 0,
  'another shop''s confirmed booking: contact hidden');

select is((select customer_phone from public.shop_booking_inbox where id = 'e3000000-0000-4000-8000-0000000000a1'), null,
  'inbox view: pending request has null phone');
select is((select customer_name from public.shop_booking_inbox where id = 'e3000000-0000-4000-8000-0000000000a1'), null,
  'inbox view: pending request has null name');
select is((select contact_visible from public.shop_booking_inbox where id = 'e3000000-0000-4000-8000-0000000000a1'), false,
  'inbox view: pending request flagged contact_visible = false');
select is((select problem from public.shop_booking_inbox where id = 'e3000000-0000-4000-8000-0000000000a1'), 'flat',
  'inbox view: pending request still shows the problem');
select isnt((select customer_phone from public.shop_booking_inbox where id = 'e3000000-0000-4000-8000-0000000000a4'), null,
  'inbox view: confirmed booking shows phone');
select is((select needs_outcome from public.shop_booking_inbox where id = 'e3000000-0000-4000-8000-0000000000a5'), true,
  'inbox view: past confirmed booking flagged needs_outcome');

select throws_ok($$ select public_token from public.bookings limit 1 $$, '42501', null,
  'shop cannot read the driver status-page token');

-- Direct writes are blocked: status only changes through the functions.
select throws_ok($$ update public.bookings set status = 'confirmed' where id = 'e3000000-0000-4000-8000-0000000000a3' $$,
  '42501', null, 'shop cannot UPDATE bookings directly (e.g. to un-decline)');
select throws_ok($$ insert into public.bookings (shop_id, job_id, start_at, end_at, expires_at)
                    values ('e1000000-0000-4000-8000-00000000000a', 'e2000000-0000-4000-8000-00000000000a', now() + interval '2 days', now() + interval '2 days 30 min', now() + interval '1 day') $$,
  '42501', null, 'shop cannot INSERT bookings');
select throws_ok($$ insert into public.booking_contacts (booking_id, customer_name, customer_phone, sms_consent_at)
                    values ('e3000000-0000-4000-8000-0000000000a1', 'x', '+19025559999', now()) $$,
  '42501', null, 'shop cannot write booking_contacts');
select throws_ok($$ insert into public.shop_users (user_id, shop_id, role)
                    values ('e0000000-0000-4000-8000-0000000000a1', 'e1000000-0000-4000-8000-00000000000b', 'owner') $$,
  '42501', null, 'shop owner cannot add themselves to another shop');

select throws_ok($$ select public.accept_booking('e3000000-0000-4000-8000-0000000000a2') $$,
  'P0001', 'booking request has expired', 'cannot accept a request past expires_at even before the cron runs');
select throws_ok($$ select public.accept_booking('e3000000-0000-4000-8000-0000000000a3') $$,
  'P0001', null, 'cannot accept a declined request');
select throws_ok($$ select public.accept_booking('e3000000-0000-4000-8000-0000000000b1') $$,
  'P0002', 'booking not found', 'cannot accept another shop''s booking');

select is((select customer_phone from public.accept_booking('e3000000-0000-4000-8000-0000000000a1')), '+19025550001',
  'accept_booking confirms and returns the now-visible contact');
select is((select count(*) from public.booking_contacts where booking_id = 'e3000000-0000-4000-8000-0000000000a1')::int, 1,
  'after accepting, contact row is readable');

select throws_ok($$ select public.mark_booking_outcome('e3000000-0000-4000-8000-0000000000a4', 'completed') $$,
  'P0001', 'appointment has not started yet', 'cannot complete a booking before it starts');

select throws_ok($$ select * from public.create_booking_request('e2000000-0000-4000-8000-00000000000a',
                    now() + interval '2 days', 'X Y', '+19025559999', null, now()) $$,
  '42501', null, 'shop cannot call create_booking_request');
select throws_ok($$ select * from public.expire_pending_bookings() $$, '42501', null,
  'shop cannot call expire_pending_bookings');
select throws_ok($$ select public.admin_set_shop_status('e1000000-0000-4000-8000-00000000000a', 'active') $$,
  '42501', 'admin only', 'shop cannot use admin_set_shop_status');
select throws_ok($$ update public.shops set status = 'active' where id = 'e1000000-0000-4000-8000-00000000000a' $$,
  '42501', null, 'shop cannot change its own status column');
select is((select count(*) from public.shops where id::text like 'e1000000%')::int, 1,
  'shop A cannot read shop B''s private row');

reset role;

-- ---------------------------------------------------------------------------
-- Shop A staff member (service writer)
-- ---------------------------------------------------------------------------
select set_config('app.user_id', 'e0000000-0000-4000-8000-0000000000a2', true);
set local role app_authenticated;

select is((select count(*) from public.booking_contacts where booking_id::text like 'e3000000%')::int, 3,
  'staff sees contacts for the shop''s 3 accepted bookings only');
select lives_ok($$ select public.mark_booking_outcome('e3000000-0000-4000-8000-0000000000a5', 'no_show') $$,
  'staff can mark a started booking as no-show');
select is((select count(*) from public.booking_contacts where booking_id = 'e3000000-0000-4000-8000-0000000000a5')::int, 1,
  'no-show booking keeps contact visible');

reset role;

-- ---------------------------------------------------------------------------
-- The app's login role, before it picks a role for the request
-- ---------------------------------------------------------------------------
set local role squeezein_app;
select throws_ok($$ select 1 from public.booking_contacts $$, '42501', null,
  'login role alone cannot read contacts (fails closed if the app forgets SET ROLE)');
select throws_ok($$ select 1 from public.public_shops $$, '42501', null,
  'login role alone cannot read even public data');
reset role;

-- ---------------------------------------------------------------------------
-- Users table
-- ---------------------------------------------------------------------------
select set_config('app.user_id', 'e0000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select throws_ok($$ select password_hash from public.users $$, '42501', null,
  'signed-in users cannot read password hashes');
select is((select count(*)::int from public.users where email like 'test-%'), 2,
  'shop owner sees only their own shop''s users');
reset role;

-- ---------------------------------------------------------------------------
-- Anonymous visitor (public site)
-- ---------------------------------------------------------------------------
select set_config('app.user_id', '', true);
set local role app_anon;

select throws_ok($$ select 1 from public.bookings $$, '42501', null, 'anon cannot read bookings');
select throws_ok($$ select 1 from public.booking_contacts $$, '42501', null, 'anon cannot read booking_contacts');
select throws_ok($$ select 1 from public.shops $$, '42501', null, 'anon cannot read the shops table');
select throws_ok($$ select billing_email from public.public_shops $$, '42703', null,
  'public_shops view has no private columns');
select is((select count(*) from public.public_shops where id::text like 'e1000000%')::int, 1,
  'public_shops lists active shops only (paused shop B hidden)');
select is((select status from public.get_booking_status((select public_token from _tok))), 'confirmed'::public.booking_status,
  'status page works with the token');
select throws_ok($$ select public.accept_booking('e3000000-0000-4000-8000-0000000000a1') $$, '42501', null,
  'anon cannot call accept_booking');

reset role;

-- ---------------------------------------------------------------------------
-- Admin
-- ---------------------------------------------------------------------------
select set_config('app.user_id', 'e0000000-0000-4000-8000-0000000000c1', true);
set local role app_authenticated;

select is((select count(*) from public.booking_contacts where booking_id::text like 'e3000000%')::int, 6,
  'admin can read every contact (disputes, support)');
select lives_ok($$ select public.admin_set_shop_status('e1000000-0000-4000-8000-00000000000b', 'active') $$,
  'admin can activate / pause a shop');

reset role;

-- ---------------------------------------------------------------------------
-- Service role (server-side jobs)
-- ---------------------------------------------------------------------------
set local role app_service;
select is((select count(*) from public.expire_pending_bookings() e where e.booking_id::text like 'e3000000%')::int, 1,
  'expiry job expires the overdue pending request');
reset role;

select * from finish();
rollback;
