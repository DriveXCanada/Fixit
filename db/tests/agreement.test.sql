-- Service agreement: shops accept it themselves; admins can't go live without it.
begin;
create extension if not exists pgtap;

select plan(8);

insert into public.users (id, email) values
  ('d0000000-0000-4000-8000-0000000000a1', 'agree-owner-a@example.com'),
  ('d0000000-0000-4000-8000-0000000000a2', 'agree-staff-a@example.com'),
  ('d0000000-0000-4000-8000-0000000000b1', 'agree-owner-b@example.com'),
  ('d0000000-0000-4000-8000-0000000000c1', 'agree-admin@example.com');
insert into public.admins (user_id) values ('d0000000-0000-4000-8000-0000000000c1');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email) values
  ('d1000000-0000-4000-8000-00000000000a', 'd0000000-0000-4000-8000-0000000000a1', 'agree-a', 'Agree A', '1 A St', 'Halifax', 'B3H 1A1', '+19025550901', 'a@example.com'),
  ('d1000000-0000-4000-8000-00000000000b', 'd0000000-0000-4000-8000-0000000000b1', 'agree-b', 'Agree B', '1 B St', 'Halifax', 'B3H 1B1', '+19025550902', 'b@example.com');
insert into public.shop_users (user_id, shop_id, role) values
  ('d0000000-0000-4000-8000-0000000000a2', 'd1000000-0000-4000-8000-00000000000a', 'staff');

-- Admin cannot activate before acceptance
select set_config('app.user_id', 'd0000000-0000-4000-8000-0000000000c1', true);
set local role app_authenticated;
select throws_ok($$ select public.admin_set_shop_status('d1000000-0000-4000-8000-00000000000a', 'active') $$,
  'P0001', 'This shop has not accepted the service agreement yet.', 'admin cannot activate a shop that has not accepted');
reset role;

-- Shop owner A
select set_config('app.user_id', 'd0000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select throws_ok($$ update public.shops set agreement_accepted_at = now() where id = 'd1000000-0000-4000-8000-00000000000a' $$,
  '42501', null, 'shop cannot write the agreement columns directly');
select throws_ok($$ select public.accept_shop_agreement('d1000000-0000-4000-8000-00000000000b', 'v1') $$,
  '42501', null, 'shop cannot accept for another shop');
select lives_ok($$ select public.accept_shop_agreement('d1000000-0000-4000-8000-00000000000a', 'v1') $$,
  'owner accepts the agreement');
reset role;

select ok((select agreement_accepted_at is not null and agreement_version = 'v1'
                  and agreement_accepted_by = 'd0000000-0000-4000-8000-0000000000a1'
             from public.shops where id = 'd1000000-0000-4000-8000-00000000000a'), 'acceptance recorded with who and which version');

-- Staff cannot accept on the owner's behalf
select set_config('app.user_id', 'd0000000-0000-4000-8000-0000000000a2', true);
set local role app_authenticated;
select throws_ok($$ select public.accept_shop_agreement('d1000000-0000-4000-8000-00000000000a', 'v1') $$,
  '42501', null, 'staff cannot accept the agreement');
reset role;

-- Admin can now activate A, still not B
select set_config('app.user_id', 'd0000000-0000-4000-8000-0000000000c1', true);
set local role app_authenticated;
select lives_ok($$ select public.admin_set_shop_status('d1000000-0000-4000-8000-00000000000a', 'active') $$,
  'admin activates a shop that has accepted');
select lives_ok($$ select public.admin_set_shop_status('d1000000-0000-4000-8000-00000000000b', 'paused') $$,
  'pausing does not need the agreement');
reset role;

select * from finish();
rollback;
