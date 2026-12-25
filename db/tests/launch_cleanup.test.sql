-- Launch cleanup: demo data removed, and the admin can delete a test shop.
begin;
create extension if not exists pgtap;
select plan(6);

insert into public.users (id, email) values
  ('ae000000-0000-4000-8000-0000000000a1', 'test-owner@example.com'),
  ('ae000000-0000-4000-8000-0000000000c1', 'boss-launch@example.com');
insert into public.admins (user_id) values ('ae000000-0000-4000-8000-0000000000c1');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email, status)
values ('ae100000-0000-4000-8000-00000000000a', 'ae000000-0000-4000-8000-0000000000a1', 'my-test-garage', 'My Test Garage',
        '1 Test St', 'Halifax', 'B3H 1A1', '+19025550941', 'test@example.com', 'active');
insert into public.jobs (id, shop_id, name, category, duration_minutes)
values ('ae200000-0000-4000-8000-00000000000a', 'ae100000-0000-4000-8000-00000000000a', 'Oil change', 'oil_change', 30);

select ok(exists (select 1 from public.app_settings where key = 'demo_removed'), 'demo data is marked removed');
select ok(not exists (select 1 from public.shops where slug like 'demo-%'), 'no demo shops');

select set_config('app.user_id', 'ae000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select throws_ok($$ select public.admin_delete_shop('ae100000-0000-4000-8000-00000000000a', 'My Test Garage') $$, '42501', null, 'shops cannot delete');
reset role;

select set_config('app.user_id', 'ae000000-0000-4000-8000-0000000000c1', true);
set local role app_authenticated;
select throws_ok($$ select public.admin_delete_shop('ae100000-0000-4000-8000-00000000000a', 'my test') $$, 'P0001', null, 'name must match');
select is(public.admin_delete_shop('ae100000-0000-4000-8000-00000000000a', ' My Test Garage '), 'My Test Garage', 'admin deletes the shop');
reset role;
select ok(not exists (select 1 from public.users where id = 'ae000000-0000-4000-8000-0000000000a1')
          and not exists (select 1 from public.jobs where shop_id = 'ae100000-0000-4000-8000-00000000000a')
          and exists (select 1 from public.users where id = 'ae000000-0000-4000-8000-0000000000c1'),
          'its owner login and jobs are gone; the admin stays');

select * from finish();
rollback;
