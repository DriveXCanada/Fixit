-- Featured shops: who can request/approve, prices set server-side, 5 per month, billing.
begin;
create extension if not exists pgtap;
select plan(18);

-- 7 active shops (owners ab..01–07), one pending shop (08), one staff member of shop 1.
insert into public.users (id, email)
  select ('ab000000-0000-4000-8000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'feat' || i || '@example.com'
    from generate_series(1, 9) i;
insert into public.users (id, email) values ('ab000000-0000-4000-8000-0000000000aa', 'feat-admin@example.com');
insert into public.admins (user_id) values ('ab000000-0000-4000-8000-0000000000aa');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email, status)
  select ('ab100000-0000-4000-8000-0000000000' || lpad(i::text, 2, '0'))::uuid,
         ('ab000000-0000-4000-8000-0000000000' || lpad(i::text, 2, '0'))::uuid,
         'feat-' || i, 'Feat ' || i, '1 A St', 'Halifax', 'B3H 1A1', '+19025550911', 'f' || i || '@example.com',
         (case when i = 8 then 'pending' else 'active' end)::public.shop_status
    from generate_series(1, 8) i;
insert into public.shop_users (user_id, shop_id, role)
  values ('ab000000-0000-4000-8000-000000000009', 'ab100000-0000-4000-8000-000000000001', 'staff');

create temp table _m on commit drop as
  select (date_trunc('month', (now() at time zone 'America/Halifax')::date) + interval '1 month')::date as next,
         date_trunc('month', (now() at time zone 'America/Halifax')::date)::date as this;
grant select on _m to app_authenticated, app_anon;

-- Staff can't, a pending shop can't, drivers can't.
select set_config('app.user_id', 'ab000000-0000-4000-8000-000000000009', true);
set local role app_authenticated;
select throws_ok($$ select public.request_featured('ab100000-0000-4000-8000-000000000001', (select next from _m), 'full') $$,
  '42501', null, 'staff cannot request a feature (owner only)');
reset role;
select set_config('app.user_id', 'ab000000-0000-4000-8000-000000000008', true);
set local role app_authenticated;
select throws_ok($$ select public.request_featured('ab100000-0000-4000-8000-000000000008', (select next from _m), 'full') $$,
  'P0001', null, 'a shop waiting for review cannot be featured');
reset role;
set local role app_anon;
select throws_ok($$ select public.request_featured('ab100000-0000-4000-8000-000000000001', (select next from _m), 'full') $$,
  '42501', null, 'drivers cannot request features');
reset role;

-- Owners 1–6 request next month (5 full, 1 second half).
do $$ begin for i in 1..6 loop
  perform set_config('app.user_id', 'ab000000-0000-4000-8000-0000000000' || lpad(i::text, 2, '0'), true);
  set local role app_authenticated;
  perform public.request_featured(('ab100000-0000-4000-8000-0000000000' || lpad(i::text, 2, '0'))::uuid,
    (select next from _m), case when i = 6 then 'second' else 'full' end);
  reset role;
end loop; end $$;
select is((select price_cents from public.featured_slots where shop_id = 'ab100000-0000-4000-8000-000000000001'), 7999, 'full month is $79.99');
select is((select price_cents from public.featured_slots where shop_id = 'ab100000-0000-4000-8000-000000000006'), 4999, 'second half is $49.99');

select set_config('app.user_id', 'ab000000-0000-4000-8000-000000000001', true);
set local role app_authenticated;
select throws_ok($$ select public.request_featured('ab100000-0000-4000-8000-000000000001', (select next from _m), 'second') $$,
  'P0001', null, 'one request per shop per month');
select throws_ok($$ select public.request_featured('ab100000-0000-4000-8000-000000000001', (select next from _m) + 3, 'full') $$,
  '22023', null, 'a period must start on the 1st of a month');
select throws_ok($$ select public.request_featured('ab100000-0000-4000-8000-000000000001', ((select this from _m) + interval '5 months')::date, 'full') $$,
  'P0001', null, 'no more than three months ahead');
select is((select count(*)::int from public.featured_slots), 1, 'a shop sees only its own requests');
select throws_ok($$ select public.admin_decide_featured((select id from public.featured_slots limit 1), 'approve') $$,
  '42501', null, 'a shop cannot approve itself');
select throws_ok($$ update public.featured_slots set status = 'approved' $$, '42501', null, 'a shop cannot edit requests directly');
reset role;

-- Admin approves five; the sixth no longer fits.
select set_config('app.user_id', 'ab000000-0000-4000-8000-0000000000aa', true);
set local role app_authenticated;
select is((select count(*)::int from public.featured_slots), 6, 'admin sees every request');
do $$ declare r record; begin
  for r in select id from public.featured_slots where half = 'full' order by shop_id loop
    perform public.admin_decide_featured(r.id, 'approve');
  end loop;
end $$;
select is(public.featured_spots_left((select next from _m)), 0, '5 approved: no spots left');
select throws_ok($$ select public.admin_decide_featured((select id from public.featured_slots where half = 'second'), 'approve') $$,
  'P0001', 'All 5 featured spots for that month are taken.', 'a sixth cannot be approved');
reset role;

select set_config('app.user_id', 'ab000000-0000-4000-8000-000000000007', true);
set local role app_authenticated;
select throws_ok($$ select public.request_featured('ab100000-0000-4000-8000-000000000007', (select next from _m), 'full') $$,
  'P0001', 'All featured spots for that month are taken.', 'requests stop once the month is full');
reset role;

-- Billing: the approved feature is on next month's report.
select set_config('app.user_id', 'ab000000-0000-4000-8000-0000000000aa', true);
set local role app_authenticated;
select is((select featured_cents || '/' || total_cents || '/' || featured from public.admin_monthly_report((select next from _m))
            where shop_id = 'ab100000-0000-4000-8000-000000000001'), '7999/7999/full', 'monthly report bills the feature');
reset role;

-- Showing in search: only during the feature's period.
insert into public.featured_slots (shop_id, month, half, price_cents, status)
  values ('ab100000-0000-4000-8000-000000000007', (select this from _m), 'full', 7999, 'approved');
set local role app_anon;
select ok('ab100000-0000-4000-8000-000000000007'::uuid in (select public.featured_shop_ids_now()), 'this month''s feature shows now');
select ok('ab100000-0000-4000-8000-000000000001'::uuid not in (select public.featured_shop_ids_now()), 'next month''s feature does not show yet');
reset role;

select * from finish();
rollback;
