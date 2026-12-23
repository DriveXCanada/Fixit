-- Service types shops and the admin can add, and shop profile details.
begin;
create extension if not exists pgtap;
select plan(14);

insert into public.users (id, email) values
  ('ad000000-0000-4000-8000-0000000000a1', 'st-a@example.com'),
  ('ad000000-0000-4000-8000-0000000000b1', 'st-b@example.com'),
  ('ad000000-0000-4000-8000-0000000000c1', 'st-admin@example.com');
insert into public.admins (user_id) values ('ad000000-0000-4000-8000-0000000000c1');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email, status) values
  ('ad100000-0000-4000-8000-00000000000a', 'ad000000-0000-4000-8000-0000000000a1', 'st-a', 'ST A', '1 A St', 'Halifax', 'B3H 1A1', '+19025550931', 'a@example.com', 'active'),
  ('ad100000-0000-4000-8000-00000000000b', 'ad000000-0000-4000-8000-0000000000b1', 'st-b', 'ST B', '2 B St', 'Halifax', 'B3H 1A1', '+19025550932', 'b@example.com', 'active');

select set_config('app.user_id', 'ad000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select is(public.add_service_type('ad100000-0000-4000-8000-00000000000a', '  wheel   alignment '), 'wheel_alignment', 'shop adds a type');
select is(public.add_service_type('ad100000-0000-4000-8000-00000000000a', 'Wheel Alignment'), 'wheel_alignment', 'same name reuses it');
select is(public.add_service_type('ad100000-0000-4000-8000-00000000000a', 'oil change'), 'oil_change', 'built-in types are reused');
select throws_ok($$ select public.add_service_type('ad100000-0000-4000-8000-00000000000b', 'Detailing') $$, 'P0002', null, 'cannot add for another shop');
select throws_ok($$ select public.add_service_type('ad100000-0000-4000-8000-00000000000a', 'x') $$, 'P0001', null, 'name too short');
select lives_ok($$ insert into public.jobs (shop_id, name, category, duration_minutes) values ('ad100000-0000-4000-8000-00000000000a', 'Alignment', 'wheel_alignment', 60) $$, 'job uses the new type');
select throws_ok($$ select public.admin_add_service_type('Detailing') $$, '42501', null, 'shops cannot use admin tools');
select throws_ok($$ update public.shops set website = 'javascript:alert(1)' where id = 'ad100000-0000-4000-8000-00000000000a' $$, '23514', null, 'website must be a web link');
select lives_ok($$ update public.shops set website = 'https://sta.example', instagram = 'https://instagram.com/sta',
                     opening_hours = '{"1": {"open": "08:00", "close": "17:00"}}' where id = 'ad100000-0000-4000-8000-00000000000a' $$, 'owner saves profile links and hours');
reset role;

set local role app_anon;
select set_config('app.user_id', '', true);
select ok(exists (select 1 from public.service_types where key = 'wheel_alignment'), 'drivers see the new type');
select is((select instagram from public.public_shops where slug = 'st-a'), 'https://instagram.com/sta', 'profile is public');
reset role;

select set_config('app.user_id', 'ad000000-0000-4000-8000-0000000000c1', true);
set local role app_authenticated;
select public.admin_add_service_type('Alignment & suspension');
select is(public.admin_merge_service_type('wheel_alignment', 'alignment_suspension'), 1, 'admin merges one job');
select public.admin_update_service_type('alignment_suspension', 'Alignment and suspension', false, 70);
reset role;
set local role app_anon;
select ok(not exists (select 1 from public.service_types where key = 'alignment_suspension'), 'hidden types are not listed');
reset role;
select set_config('app.user_id', 'ad000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select throws_ok($$ select public.add_service_type('ad100000-0000-4000-8000-00000000000a', 'alignment and suspension') $$, 'P0001', null, 'shops cannot bring back a hidden type');
reset role;

select * from finish();
rollback;
