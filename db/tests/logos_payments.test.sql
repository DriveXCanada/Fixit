-- Shop logos, payment method choice / change requests, invoice data access.
begin;
create extension if not exists pgtap;
select plan(17);

insert into public.users (id, email) values
  ('ac000000-0000-4000-8000-0000000000a1', 'lp-a@example.com'),
  ('ac000000-0000-4000-8000-0000000000b1', 'lp-b@example.com'),
  ('ac000000-0000-4000-8000-0000000000ad', 'lp-admin@example.com');
insert into public.admins (user_id) values ('ac000000-0000-4000-8000-0000000000ad');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email, status) values
  ('ac100000-0000-4000-8000-00000000000a', 'ac000000-0000-4000-8000-0000000000a1', 'lp-a', 'LP A', '1 A St', 'Halifax', 'B3H 1A1', '+19025550911', 'a@example.com', 'active'),
  ('ac100000-0000-4000-8000-00000000000b', 'ac000000-0000-4000-8000-0000000000b1', 'lp-b', 'LP B', '2 B St', 'Halifax', 'B3H 1A1', '+19025550912', 'b@example.com', 'pending');
insert into public.jobs (id, shop_id, name, category, duration_minutes) values
  ('ac200000-0000-4000-8000-00000000000a', 'ac100000-0000-4000-8000-00000000000a', 'Oil', 'oil_change', 60);
insert into public.bookings (shop_id, job_id, status, start_at, end_at, expires_at, responded_at, completed_at)
  select 'ac100000-0000-4000-8000-00000000000a', 'ac200000-0000-4000-8000-00000000000a', 'completed',
         date_trunc('month', now()) + interval '1 day 14 hours', date_trunc('month', now()) + interval '1 day 15 hours', now(), now(), now()
    from generate_series(1, 3);

-- Logos
select set_config('app.user_id', 'ac000000-0000-4000-8000-0000000000b1', true);
set local role app_authenticated;
select throws_ok($$ select public.set_shop_logo('ac100000-0000-4000-8000-00000000000a', 'image/png', '\x89504e47'::bytea) $$, '42501', null, 'another shop cannot set my logo');
select lives_ok($$ select public.set_shop_logo('ac100000-0000-4000-8000-00000000000b', 'image/png', '\x89504e47'::bytea) $$, 'pending shop sets its own logo');
select is((select count(*)::int from public.shop_logo('ac100000-0000-4000-8000-00000000000b')), 1, 'pending shop sees its own logo');
reset role;
select set_config('app.user_id', '', true);
set local role app_anon;
select is((select count(*)::int from public.shop_logo('ac100000-0000-4000-8000-00000000000b')), 0, 'public cannot see a pending shop''s logo');
reset role;
select set_config('app.user_id', 'ac000000-0000-4000-8000-0000000000ad', true);
set local role app_authenticated;
select lives_ok($$ select public.set_shop_logo('ac100000-0000-4000-8000-00000000000a', 'image/png', '\x89504e47'::bytea) $$, 'admin sets a shop''s logo');
reset role;
select set_config('app.user_id', '', true);
set local role app_anon;
select is((select count(*)::int from public.shop_logo('ac100000-0000-4000-8000-00000000000a')), 1, 'public sees a live shop''s logo');
select ok((select logo_updated_at is not null from public.public_shops where id = 'ac100000-0000-4000-8000-00000000000a'), 'listing knows it has a logo');
reset role;

-- Payment method
select set_config('app.user_id', 'ac000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select throws_ok($$ select public.request_payment_method_change('ac100000-0000-4000-8000-00000000000a', 'card') $$, 'P0001', null, 'must choose before asking to change');
select lives_ok($$ select public.choose_payment_method('ac100000-0000-4000-8000-00000000000a', 'card') $$, 'shop chooses card');
select throws_ok($$ select public.choose_payment_method('ac100000-0000-4000-8000-00000000000a', 'etransfer') $$, 'P0001', null, 'cannot just switch afterwards');
select throws_ok($$ update public.shops set payment_method = 'etransfer' where id = 'ac100000-0000-4000-8000-00000000000a' $$, '42501', null, 'cannot update the column directly');
select lives_ok($$ select public.request_payment_method_change('ac100000-0000-4000-8000-00000000000a', 'etransfer') $$, 'asks to switch to e-transfer');
select throws_ok($$ select public.admin_set_payment_method('ac100000-0000-4000-8000-00000000000a', 'etransfer') $$, '42501', null, 'shop cannot approve its own request');
reset role;
select set_config('app.user_id', 'ac000000-0000-4000-8000-0000000000ad', true);
set local role app_authenticated;
select lives_ok($$ select public.admin_set_payment_method('ac100000-0000-4000-8000-00000000000a', 'etransfer') $$, 'admin approves');
select is((select payment_method || '/' || coalesce(payment_method_request, '-') from public.shops where id = 'ac100000-0000-4000-8000-00000000000a'),
  'etransfer/-', 'method switched, request cleared');

-- Invoice
select is((select (public.shop_invoice('ac100000-0000-4000-8000-00000000000a', now()::date) -> 'bookings') ->> 2 is not null
             and jsonb_array_length(public.shop_invoice('ac100000-0000-4000-8000-00000000000a', now()::date) -> 'bookings') = 3), true,
  'admin reads the invoice: 3 completed bookings');
reset role;
select set_config('app.user_id', 'ac000000-0000-4000-8000-0000000000b1', true);
set local role app_authenticated;
select throws_ok($$ select public.shop_invoice('ac100000-0000-4000-8000-00000000000a', now()::date) $$, 'P0002', null, 'another shop cannot read my invoice');
reset role;

select * from finish();
rollback;
