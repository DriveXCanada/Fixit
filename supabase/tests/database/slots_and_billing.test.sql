-- pgTAP tests for slot math, search, booking creation and monthly invoicing.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(22);

-- Constants: d = a day one week out (Halifax), ms = start of this month (Halifax).
create temp table _c on commit drop as
select ((now() at time zone 'America/Halifax')::date + 7) as d,
       (date_trunc('month', now() at time zone 'America/Halifax') at time zone 'America/Halifax') as ms;
grant select on _c to anon, authenticated, service_role;

insert into auth.users (id, email) values
  ('f0000000-0000-4000-8000-0000000000a1', 'slot-owner@example.com'),
  ('f0000000-0000-4000-8000-0000000000b1', 'slot-owner-paused@example.com'),
  ('f0000000-0000-4000-8000-0000000000c1', 'slot-admin@example.com');
insert into public.admins (user_id) values ('f0000000-0000-4000-8000-0000000000c1');

insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, lat, lng, phone, billing_email, status) values
  ('f1000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-0000000000a1', 'slot-shop', 'Slot Shop', '1 S St', 'Halifax', 'B3H 2A1', 44.65, -63.58, '+19025550801', 's@example.com', 'active'),
  ('f1000000-0000-4000-8000-00000000000b', 'f0000000-0000-4000-8000-0000000000b1', 'slot-shop-paused', 'Paused Shop', '2 S St', 'Halifax', 'B3H 2A2', 44.65, -63.58, '+19025550802', 'p@example.com', 'paused');

-- Category 'battery' is not used by the seed, so search results are ours alone.
insert into public.jobs (id, shop_id, name, category, duration_minutes) values
  ('f2000000-0000-4000-8000-00000000000a', 'f1000000-0000-4000-8000-00000000000a', 'Battery swap', 'battery', 45),
  ('f2000000-0000-4000-8000-00000000000b', 'f1000000-0000-4000-8000-00000000000b', 'Battery swap', 'battery', 45);

-- One-off 08:00-10:00 on d (1 bay), and a weekly 13:00-14:00 that started two weeks before d.
insert into public.availability_blocks (shop_id, date, start_time, end_time, bays, repeat_weekly)
select 'f1000000-0000-4000-8000-00000000000a'::uuid, d, time '08:00', time '10:00', 1, false from _c
union all
select 'f1000000-0000-4000-8000-00000000000a', d - 14, '13:00', '14:00', 1, true from _c
union all
select 'f1000000-0000-4000-8000-00000000000b', d, '08:00', '10:00', 1, false from _c;

-- ---------------------------------------------------------------------------
-- Slot math (as the public)
-- ---------------------------------------------------------------------------
set local role anon;

-- 45-min job: 08:00..09:15 (6 starts) + 13:00, 13:15 (2 starts) = 8
select is((select count(*)::int from _c, public.available_start_times('f2000000-0000-4000-8000-00000000000a', _c.d)), 8,
  'offers every 15 min where the job fits, including weekly repeating blocks');
select is((select min(t) from _c, public.available_start_times('f2000000-0000-4000-8000-00000000000a', _c.d) t),
          (select (d + time '08:00') at time zone 'America/Halifax' from _c),
  'first start is the block start, in Halifax time');
select is((select max(t) from _c, public.available_start_times('f2000000-0000-4000-8000-00000000000a', _c.d) t),
          (select (d + time '13:15') at time zone 'America/Halifax' from _c),
  'last start still fits the job before the block ends');
select is((select count(*)::int from _c, public.available_start_times('f2000000-0000-4000-8000-00000000000a', _c.d - 8)), 0,
  'past dates offer nothing');
select is((select count(*)::int from _c, public.available_start_times('f2000000-0000-4000-8000-00000000000b', _c.d)), 0,
  'paused shop offers nothing');

select is((select count(*)::int from public.search_openings((select d from _c), 'battery', 44.66, -63.59, 5)), 1,
  'search finds the nearby active shop and skips the paused one');
select ok((select distance_km between 0.5 and 2 from public.search_openings((select d from _c), 'battery', 44.66, -63.59, 5)),
  'search reports distance in km');
select is((select count(*)::int from public.search_openings((select d from _c), 'battery', 46.14, -60.19, 30)), 0,
  'search excludes shops outside the radius');
select is((select cardinality(start_times) from public.search_openings((select d from _c), 'battery', null, null, 30, 3)), 3,
  'search returns the next N start times');

reset role;

-- An expired pending request does not hold the bay; a confirmed booking does.
insert into public.bookings (shop_id, job_id, start_at, end_at, status, expires_at)
select 'f1000000-0000-4000-8000-00000000000a', 'f2000000-0000-4000-8000-00000000000a',
       (d + time '08:30') at time zone 'America/Halifax', (d + time '09:15') at time zone 'America/Halifax',
       'pending', now() - interval '1 minute'
from _c;
select is((select count(*)::int from _c, public.available_start_times('f2000000-0000-4000-8000-00000000000a', _c.d)), 8,
  'pending request past expires_at does not block a slot');

insert into public.bookings (shop_id, job_id, start_at, end_at, status, expires_at)
select 'f1000000-0000-4000-8000-00000000000a', 'f2000000-0000-4000-8000-00000000000a',
       (d + time '08:30') at time zone 'America/Halifax', (d + time '09:15') at time zone 'America/Halifax',
       'confirmed', now()
from _c;
-- 08:00-09:00 starts overlap 08:30-09:15 with 1 bay; 09:15, 13:00, 13:15 remain
select is((select count(*)::int from _c, public.available_start_times('f2000000-0000-4000-8000-00000000000a', _c.d)), 3,
  'overlapping booking uses up the only bay');

-- ---------------------------------------------------------------------------
-- Booking creation (server, service role)
-- ---------------------------------------------------------------------------
set local role service_role;

select lives_ok($$ select * from public.create_booking_request('f2000000-0000-4000-8000-00000000000a',
                    (select (d + time '09:15') at time zone 'America/Halifax' from _c),
                    'Pat Example', '+19025550140', null, now()) $$,
  'driver can request an open start time');
select throws_ok($$ select * from public.create_booking_request('f2000000-0000-4000-8000-00000000000a',
                    (select (d + time '09:15') at time zone 'America/Halifax' from _c),
                    'Lee Example', '+19025550141', null, now()) $$,
  'P0001', 'that time is no longer available', 'the same slot cannot be requested past the bay count');
select throws_ok($$ select * from public.create_booking_request('f2000000-0000-4000-8000-00000000000a',
                    (select (d + time '09:20') at time zone 'America/Halifax' from _c),
                    'Lee Example', '+19025550141', null, now()) $$,
  'P0001', 'that time is no longer available', 'off-grid start times are rejected');

reset role;

-- ---------------------------------------------------------------------------
-- Billing
-- ---------------------------------------------------------------------------
-- Two completed + one no-show last month, one completed this month.
insert into public.bookings (id, shop_id, job_id, start_at, end_at, status, expires_at, completed_at, no_show_at)
select x.id, 'f1000000-0000-4000-8000-00000000000a', 'f2000000-0000-4000-8000-00000000000a',
       x.s, x.s + interval '45 minutes', x.st::public.booking_status, x.s,
       case when x.st = 'completed' then x.s end, case when x.st = 'no_show' then x.s end
from _c, lateral (values
  ('f3000000-0000-4000-8000-000000000001'::uuid, _c.ms - interval '5 days', 'completed'),
  ('f3000000-0000-4000-8000-000000000002'::uuid, _c.ms - interval '4 days', 'completed'),
  ('f3000000-0000-4000-8000-000000000003'::uuid, _c.ms - interval '3 days', 'no_show'),
  ('f3000000-0000-4000-8000-000000000004'::uuid, _c.ms + interval '1 minute', 'completed')
) as x (id, s, st);

insert into public.feedback (booking_id, reply_text, served)
values ('f3000000-0000-4000-8000-000000000003', 'Yes they fixed it, thanks', 'yes');

set local role service_role;
create temp table _inv on commit drop as
  select * from public.generate_monthly_invoices((select (ms - interval '1 month')::date from _c), 499, 0.15)
  where shop_id = 'f1000000-0000-4000-8000-00000000000a';
reset role;

select is((select completed_count from _inv), 2, 'invoice counts only last month''s completed bookings');
select is((select total_cents from _inv), 1148, '2 x $4.99 + 15% HST = $11.48');

set local role service_role;
select is((select count(*)::int from public.generate_monthly_invoices((select (ms - interval '1 month')::date from _c))
           where shop_id = 'f1000000-0000-4000-8000-00000000000a'), 0,
  're-running the month creates nothing');
reset role;

-- Shop owner
select set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select is((select unbilled_completed from public.shop_billing_tally where shop_id = 'f1000000-0000-4000-8000-00000000000a'), 1,
  'tally: this month''s completed booking is unbilled');
select is((select unbilled_cents_before_tax from public.shop_billing_tally where shop_id = 'f1000000-0000-4000-8000-00000000000a'), 499,
  'tally: amount owing so far');
update public.invoices set status = 'paid', paid_via = 'card', paid_at = now()
 where shop_id = 'f1000000-0000-4000-8000-00000000000a';
select is((select count(*)::int from public.no_show_disputes where shop_id = 'f1000000-0000-4000-8000-00000000000a'), 0,
  'shop cannot see no-show disputes');
reset role;

select is((select status from public.invoices where id = (select invoice_id from _inv)), 'draft'::public.invoice_status,
  'shop cannot mark its own invoice paid');

-- Admin
select set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from public.no_show_disputes where shop_id = 'f1000000-0000-4000-8000-00000000000a'), 1,
  'admin sees the no-show the driver says was served');
reset role;

select * from finish();
rollback;
