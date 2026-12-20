-- Terms of Service: shop members record acceptance through a function only.
begin;
create extension if not exists pgtap;

select plan(6);

insert into public.users (id, email) values
  ('e0000000-0000-4000-8000-0000000000a1', 'terms-owner@example.com'),
  ('e0000000-0000-4000-8000-0000000000a2', 'terms-staff@example.com'),
  ('e0000000-0000-4000-8000-0000000000b1', 'terms-other@example.com');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email) values
  ('e1000000-0000-4000-8000-00000000000a', 'e0000000-0000-4000-8000-0000000000a1', 'terms-a', 'Terms A', '1 A St', 'Halifax', 'B3H 1A1', '+19025550911', 'ta@example.com');
insert into public.shop_users (user_id, shop_id, role) values
  ('e0000000-0000-4000-8000-0000000000a2', 'e1000000-0000-4000-8000-00000000000a', 'staff');

select set_config('app.user_id', 'e0000000-0000-4000-8000-0000000000a2', true);
set local role app_authenticated;
select throws_ok($$ update public.shops set terms_version = 'x' where id = 'e1000000-0000-4000-8000-00000000000a' $$,
  '42501', null, 'shop cannot write the terms columns directly');
select lives_ok($$ select public.accept_shop_terms('e1000000-0000-4000-8000-00000000000a', 'v1') $$,
  'staff member can accept the terms for their shop');
reset role;

select is((select terms_version from public.shops where id = 'e1000000-0000-4000-8000-00000000000a'), 'v1', 'version stored');
select is((select terms_accepted_by from public.shops where id = 'e1000000-0000-4000-8000-00000000000a'),
  'e0000000-0000-4000-8000-0000000000a2'::uuid, 'who accepted is stored');

select set_config('app.user_id', 'e0000000-0000-4000-8000-0000000000b1', true);
set local role app_authenticated;
select throws_ok($$ select public.accept_shop_terms('e1000000-0000-4000-8000-00000000000a', 'v2') $$,
  '42501', null, 'someone outside the shop cannot accept for it');
reset role;

set local role app_anon;
select throws_ok($$ select public.accept_shop_terms('e1000000-0000-4000-8000-00000000000a', 'v2') $$,
  '42501', null, 'drivers (anon) cannot call it');
reset role;

select * from finish();
rollback;
