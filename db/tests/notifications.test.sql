-- Shop notification box: members read their own shop's only; read state is per person.
begin;
create extension if not exists pgtap;
select plan(10);

insert into public.users (id, email) values
  ('aa000000-0000-4000-8000-0000000000a1', 'note-owner@example.com'),
  ('aa000000-0000-4000-8000-0000000000a2', 'note-staff@example.com'),
  ('aa000000-0000-4000-8000-0000000000b1', 'note-other@example.com');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email) values
  ('aa100000-0000-4000-8000-00000000000a', 'aa000000-0000-4000-8000-0000000000a1', 'note-a', 'Note A', '1 A St', 'Halifax', 'B3H 1A1', '+19025550911', 'a@example.com'),
  ('aa100000-0000-4000-8000-00000000000b', 'aa000000-0000-4000-8000-0000000000b1', 'note-b', 'Note B', '1 B St', 'Halifax', 'B3H 1A1', '+19025550912', 'b@example.com');
insert into public.shop_users (user_id, shop_id, role) values
  ('aa000000-0000-4000-8000-0000000000a2', 'aa100000-0000-4000-8000-00000000000a', 'staff');
update public.shop_users set notifications_seen_at = now() - interval '1 hour';
insert into public.shop_notifications (shop_id, kind, title, created_at) values
  ('aa100000-0000-4000-8000-00000000000a', 'request', 'New request A', now() - interval '5 minutes'),
  ('aa100000-0000-4000-8000-00000000000b', 'request', 'New request B', now() - interval '5 minutes');

select set_config('app.user_id', 'aa000000-0000-4000-8000-0000000000a2', true);
set local role app_authenticated;
select is((select string_agg(title, ',') from public.shop_notifications), 'New request A', 'staff reads only their shop''s notifications');
select throws_ok($$ insert into public.shop_notifications (shop_id, kind, title) values ('aa100000-0000-4000-8000-00000000000a', 'request', 'fake') $$,
  '42501', null, 'shops cannot create notifications');
select throws_ok($$ update public.shop_users set notifications_seen_at = now() $$, '42501', null, 'cannot write shop_users directly');
select lives_ok($$ select public.mark_shop_notifications_seen('aa100000-0000-4000-8000-00000000000a') $$, 'staff marks all read');
update public.shops set sms_events = array['request'] where id = 'aa100000-0000-4000-8000-00000000000a';
reset role;

select ok((select notifications_seen_at > now() - interval '1 minute' from public.shop_users
            where user_id = 'aa000000-0000-4000-8000-0000000000a2'), 'staff member''s read time moved');
select ok((select notifications_seen_at < now() - interval '30 minutes' from public.shop_users
            where user_id = 'aa000000-0000-4000-8000-0000000000a1'), 'owner''s unread count is separate');
select is((select array_length(sms_events, 1) from public.shops where id = 'aa100000-0000-4000-8000-00000000000a'), 5,
  'staff cannot change text alerts (owner-only)');

select set_config('app.user_id', 'aa000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
update public.shops set sms_events = array['request'] where id = 'aa100000-0000-4000-8000-00000000000a';
select throws_ok($$ update public.shops set sms_events = array['everything'] where id = 'aa100000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'unknown alert types are rejected');
reset role;
select is((select sms_events from public.shops where id = 'aa100000-0000-4000-8000-00000000000a'), array['request'],
  'owner changes text alerts');

set local role app_anon;
select throws_ok($$ select * from public.shop_notifications $$, '42501', null, 'drivers (anon) cannot read notifications');
reset role;

select * from finish();
rollback;
