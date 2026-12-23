-- Per-shop time zones: a Vancouver shop's open times, "today" and month are Pacific.
begin;
create extension if not exists pgtap;
select plan(10);

insert into public.users (id, email) values
  ('ab000000-0000-4000-8000-0000000000a1', 'tz-a@example.com'),
  ('ab000000-0000-4000-8000-0000000000b1', 'tz-b@example.com');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, province, postal_code, phone, billing_email, status) values
  ('ab100000-0000-4000-8000-00000000000a', 'ab000000-0000-4000-8000-0000000000a1', 'tz-van', 'TZ Van', '1 A St', 'Vancouver', 'BC', 'V6B 1A1', '+16045550901', 'a@example.com', 'active'),
  ('ab100000-0000-4000-8000-00000000000b', 'ab000000-0000-4000-8000-0000000000b1', 'tz-nl', 'TZ NL', '2 B St', 'St. John''s', 'NL', 'A1C 1A1', '+17095550902', 'b@example.com', 'active');

select is((select time_zone from public.shops where slug = 'tz-van'), 'America/Vancouver', 'BC shop gets Pacific time');
select is((select time_zone from public.shops where slug = 'tz-nl'), 'America/St_Johns', 'NL shop gets Newfoundland time');
update public.shops set province = 'AB' where slug = 'tz-nl';
select is((select time_zone from public.shops where slug = 'tz-nl'), 'America/Edmonton', 'province change moves the zone');
update public.shops set province = 'NL' where slug = 'tz-nl';
select throws_ok($$ update public.shops set time_zone = 'Europe/Paris' where slug = 'tz-nl' $$, '23514', null, 'only Canadian zones');

update public.shops set lat = 49.28, lng = -123.12 where slug = 'tz-van';
insert into public.jobs (id, shop_id, name, category, duration_minutes) values
  ('ab200000-0000-4000-8000-00000000000a', 'ab100000-0000-4000-8000-00000000000a', 'Oil', 'oil_change', 60);
create temp table _d on commit drop as select (now() at time zone 'America/Vancouver')::date + 2 as d;
insert into public.availability_blocks (shop_id, date, start_time, end_time, bays)
  values ('ab100000-0000-4000-8000-00000000000a', (select d from _d), '08:00', '10:00', 1);
select is((select min(t) at time zone 'America/Vancouver' from public.available_start_times('ab200000-0000-4000-8000-00000000000a', (select d from _d)) t),
          ((select d from _d) + time '08:00')::timestamp, '8am block means 8am Pacific');
select is((select max(t) at time zone 'America/Vancouver' from public.available_start_times('ab200000-0000-4000-8000-00000000000a', (select d from _d)) t),
          ((select d from _d) + time '09:00')::timestamp, 'last start 9am Pacific');
select is((select start_times[1] at time zone 'America/Vancouver' from public.search_openings((select d from _d), 'oil_change', 49.28, -123.12, 30, 6)),
          ((select d from _d) + time '08:00')::timestamp, 'search shows Pacific times near Vancouver');

-- A booking at 11pm Pacific on the last day of a month belongs to that month for the shop.
insert into public.bookings (id, shop_id, job_id, status, start_at, end_at, expires_at, responded_at, completed_at) values
  ('ab300000-0000-4000-8000-000000000001', 'ab100000-0000-4000-8000-00000000000a', 'ab200000-0000-4000-8000-00000000000a', 'completed',
   timestamp '2026-10-31 23:00' at time zone 'America/Vancouver', timestamp '2026-11-01 00:00' at time zone 'America/Vancouver', now(), now(), now());
select set_config('app.user_id', 'ab000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select is((select jsonb_array_length(public.shop_invoice('ab100000-0000-4000-8000-00000000000a', '2026-10-01') -> 'bookings')), 1, 'late-night Pacific booking is on the October invoice');
select is((select jsonb_array_length(public.shop_invoice('ab100000-0000-4000-8000-00000000000a', '2026-11-01') -> 'bookings')), 0, 'not November');
select throws_ok($$ select public.admin_set_shop_time_zone('ab100000-0000-4000-8000-00000000000a', 'America/Creston') $$, '42501', null, 'only admin sets the zone');
reset role;

select * from finish();
rollback;
