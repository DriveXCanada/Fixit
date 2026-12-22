-- Marking invoices paid; email-or-phone logins.
begin;
create extension if not exists pgtap;
select plan(12);

insert into public.users (id, email, phone) values
  ('ad000000-0000-4000-8000-0000000000a1', null, '+19025550931'),
  ('ad000000-0000-4000-8000-0000000000ad', 'ip-admin@example.com', null);
insert into public.admins (user_id) values ('ad000000-0000-4000-8000-0000000000ad');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email, status, payment_method) values
  ('ad100000-0000-4000-8000-00000000000a', 'ad000000-0000-4000-8000-0000000000a1', 'ip-a', 'IP A', '1 A St', 'Halifax', 'B3H 1A1', '+19025550932', 'a@example.com', 'active', 'card');
insert into public.jobs (id, shop_id, name, category, duration_minutes) values
  ('ad200000-0000-4000-8000-00000000000a', 'ad100000-0000-4000-8000-00000000000a', 'Oil', 'oil_change', 60);
create temp table _m on commit drop as
  select (date_trunc('month', now() at time zone 'America/Halifax') - interval '1 month')::date as last,
         date_trunc('month', now() at time zone 'America/Halifax')::date as this;
grant select on _m to app_authenticated;
insert into public.bookings (shop_id, job_id, status, start_at, end_at, expires_at, responded_at, completed_at)
  select 'ad100000-0000-4000-8000-00000000000a', 'ad200000-0000-4000-8000-00000000000a', 'completed',
         ((select last from _m) + interval '3 days 14 hours') at time zone 'America/Halifax',
         ((select last from _m) + interval '3 days 15 hours') at time zone 'America/Halifax', now(), now(), now()
    from generate_series(1, 2);

select throws_ok($$ insert into public.users (email, phone) values (null, null) $$, '23514', null, 'a login needs an email or a phone');
select throws_ok($$ insert into public.users (phone) values ('+19025550931') $$, '23505', null, 'phone logins are unique');

select set_config('app.user_id', 'ad000000-0000-4000-8000-0000000000ad', true);
set local role app_authenticated;
select is((select subtotal_cents from public.admin_unpaid_invoices() where shop_id = 'ad100000-0000-4000-8000-00000000000a'),
  998, 'last month shows as unpaid: 2 x $4.99');
select throws_ok($$ select public.admin_mark_invoice_paid('ad100000-0000-4000-8000-00000000000a', (select this from _m), current_date, 100, 'card') $$,
  'P0001', null, 'this month is not final yet');
select lives_ok($$ select public.admin_mark_invoice_paid('ad100000-0000-4000-8000-00000000000a', (select last from _m),
  (now() at time zone 'America/Halifax')::date, 1028, 'card', 'Square') $$, 'admin marks last month paid');
select is((select count(*)::int from public.admin_unpaid_invoices() where shop_id = 'ad100000-0000-4000-8000-00000000000a'), 0, 'no longer unpaid');
select lives_ok($$ select public.admin_mark_invoice_paid('ad100000-0000-4000-8000-00000000000a', (select last from _m),
  (now() at time zone 'America/Halifax')::date, 1028, 'etransfer') $$, 'marking again updates it');
select is((select method from public.invoice_payments where shop_id = 'ad100000-0000-4000-8000-00000000000a'), 'etransfer', 'updated');
reset role;

select set_config('app.user_id', 'ad000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select is((select count(*)::int from public.invoice_payments), 1, 'shop sees its own payment record');
select throws_ok($$ select public.admin_mark_invoice_unpaid('ad100000-0000-4000-8000-00000000000a', (select last from _m)) $$, '42501', null, 'shop cannot unmark');
select throws_ok($$ insert into public.invoice_payments (shop_id, month, paid_on, amount_cents, method)
  values ('ad100000-0000-4000-8000-00000000000a', (select this from _m), current_date, 1, 'other') $$, '42501', null, 'shop cannot mark itself paid');
reset role;
select set_config('app.user_id', 'ad000000-0000-4000-8000-0000000000ad', true);
set local role app_authenticated;
select lives_ok($$ select public.admin_mark_invoice_unpaid('ad100000-0000-4000-8000-00000000000a', (select last from _m)) $$, 'admin can undo');
reset role;

select * from finish();
rollback;
