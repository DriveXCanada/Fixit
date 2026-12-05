-- Shop reliability rating (public, computed from bookings).
begin;
create extension if not exists pgtap;

select plan(7);

insert into public.users (id, email) values
  ('c0000000-0000-4000-8000-0000000000a1', 'rate-a@example.com'),
  ('c0000000-0000-4000-8000-0000000000b1', 'rate-b@example.com');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email, status) values
  ('c1000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-0000000000a1', 'rate-a', 'Rate A', '1 A St', 'Halifax', 'B3H 1A1', '+19025550901', 'a@example.com', 'active'),
  ('c1000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-0000000000b1', 'rate-b', 'Rate B', '1 B St', 'Halifax', 'B3H 1B1', '+19025550902', 'b@example.com', 'active');
insert into public.jobs (id, shop_id, name, category, duration_minutes) values
  ('c2000000-0000-4000-8000-00000000000a', 'c1000000-0000-4000-8000-00000000000a', 'Oil change', 'oil_change', 30),
  ('c2000000-0000-4000-8000-00000000000b', 'c1000000-0000-4000-8000-00000000000b', 'Oil change', 'oil_change', 30);

-- Shop A: 10 completed (one the driver says wasn't served), 1 driver no-show,
-- 2 declined. Shop B: 9 completed.
insert into public.bookings (shop_id, job_id, start_at, end_at, status, expires_at, completed_at, no_show_at)
select shop, job, now() - (n || ' days')::interval, now() - (n || ' days')::interval + interval '30 min', st::public.booking_status,
       now() - (n || ' days')::interval,
       case when st = 'completed' then now() - (n || ' days')::interval end,
       case when st = 'no_show' then now() - (n || ' days')::interval end
from (
  select 'c1000000-0000-4000-8000-00000000000a'::uuid shop, 'c2000000-0000-4000-8000-00000000000a'::uuid job, g + 5 n, 'completed' st from generate_series(1, 10) g
  union all select 'c1000000-0000-4000-8000-00000000000a', 'c2000000-0000-4000-8000-00000000000a', 40, 'no_show'
  union all select 'c1000000-0000-4000-8000-00000000000a', 'c2000000-0000-4000-8000-00000000000a', 41, 'declined'
  union all select 'c1000000-0000-4000-8000-00000000000a', 'c2000000-0000-4000-8000-00000000000a', 42, 'declined'
  union all select 'c1000000-0000-4000-8000-00000000000b', 'c2000000-0000-4000-8000-00000000000b', g + 5, 'completed' from generate_series(1, 9) g
) x;
insert into public.feedback (booking_id, reply_text, served)
select id, 'No, they never looked at it', 'no' from public.bookings
 where shop_id = 'c1000000-0000-4000-8000-00000000000a' and status = 'completed' order by start_at limit 1;

set local role app_anon;
select is((select completed_visits from public.shop_ratings where shop_id = 'c1000000-0000-4000-8000-00000000000a'), 10, 'anon sees visit count');
select is((select answer_rate from public.shop_ratings where shop_id = 'c1000000-0000-4000-8000-00000000000a'), 0.846, 'answer rate: 11 accepted of 13');
select is((select kept_rate from public.shop_ratings where shop_id = 'c1000000-0000-4000-8000-00000000000a'), 0.909,
  'kept rate: driver no-show is not held against the shop, "not served" is');
select is((select stars from public.shop_ratings where shop_id = 'c1000000-0000-4000-8000-00000000000a'), 4.5, 'stars from both rates');
select is((select stars from public.shop_ratings where shop_id = 'c1000000-0000-4000-8000-00000000000b'), null, 'fewer than 10 visits: rating pending');
select is((select completed_visits from public.shop_ratings where shop_id = 'c1000000-0000-4000-8000-00000000000b'), 9, 'pending shop shows progress');
reset role;

update public.shops set status = 'paused' where id = 'c1000000-0000-4000-8000-00000000000b';
set local role app_anon;
select is((select count(*)::int from public.shop_ratings where shop_id = 'c1000000-0000-4000-8000-00000000000b'), 0, 'paused shops are not listed');
reset role;

select * from finish();
rollback;
