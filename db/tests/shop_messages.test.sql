-- Admin messages to shops, replies, read tracking.
begin;
create extension if not exists pgtap;
select plan(13);

insert into public.users (id, email) values
  ('ae000000-0000-4000-8000-0000000000a1', 'sm-a@example.com'),
  ('ae000000-0000-4000-8000-0000000000b1', 'sm-b@example.com'),
  ('ae000000-0000-4000-8000-0000000000c1', 'sm-c@example.com'),
  ('ae000000-0000-4000-8000-0000000000ad', 'sm-admin@example.com');
insert into public.admins (user_id) values ('ae000000-0000-4000-8000-0000000000ad');
insert into public.shops (id, owner_user_id, slug, name, address_line, city, postal_code, phone, billing_email, status) values
  ('ae100000-0000-4000-8000-00000000000a', 'ae000000-0000-4000-8000-0000000000a1', 'sm-a', 'SM A', '1 A St', 'Halifax', 'B3H 1A1', '+19025550941', 'a@example.com', 'active'),
  ('ae100000-0000-4000-8000-00000000000b', 'ae000000-0000-4000-8000-0000000000b1', 'sm-b', 'SM B', '2 B St', 'Halifax', 'B3H 1A1', '+19025550942', 'b@example.com', 'active'),
  ('ae100000-0000-4000-8000-00000000000c', 'ae000000-0000-4000-8000-0000000000c1', 'sm-c', 'SM C', '3 C St', 'Halifax', 'B3H 1A1', '+19025550943', 'c@example.com', 'pending');
create temp table _m (id uuid) on commit drop;
grant all on _m to app_authenticated;

select set_config('app.user_id', 'ae000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select throws_ok($$ select public.admin_send_shop_message('update', 'Hi', 'Hello', 'active', false) $$, '42501', null, 'a shop cannot send');
reset role;

select set_config('app.user_id', 'ae000000-0000-4000-8000-0000000000ad', true);
set local role app_authenticated;
insert into _m select public.admin_send_shop_message('question', 'Do you do tires?', 'Tell us', 'active', false);
reset role;
select ok((select count(*) >= 2 from public.shop_message_recipients where message_id = (select id from _m)), 'live shops are recipients');
select is((select count(*)::int from public.shop_message_recipients where message_id = (select id from _m)
            and shop_id = 'ae100000-0000-4000-8000-00000000000c'), 0, 'pending shop left out of a live-only message');
select is((select count(*)::int from public.shop_notifications where kind = 'announcement' and shop_id = 'ae100000-0000-4000-8000-00000000000a'), 1, 'bell item for the shop');

select set_config('app.user_id', 'ae000000-0000-4000-8000-0000000000c1', true);
set local role app_authenticated;
select is((select count(*)::int from public.shop_messages where id = (select id from _m)), 0, 'non-recipient cannot see it');
select throws_ok($$ select public.reply_to_shop_message((select id from _m), 'ae100000-0000-4000-8000-00000000000c', 'hi') $$, 'P0002', null, 'non-recipient cannot reply');
reset role;

select set_config('app.user_id', 'ae000000-0000-4000-8000-0000000000a1', true);
set local role app_authenticated;
select is((select count(*)::int from public.shop_messages where id = (select id from _m)), 1, 'recipient sees it');
select lives_ok($$ select public.reply_to_shop_message((select id from _m), 'ae100000-0000-4000-8000-00000000000a', 'Yes we do') $$, 'recipient replies');
select lives_ok($$ select public.mark_shop_messages_read('ae100000-0000-4000-8000-00000000000a') $$, 'marks read');
reset role;

select set_config('app.user_id', 'ae000000-0000-4000-8000-0000000000b1', true);
set local role app_authenticated;
select is((select count(*)::int from public.shop_message_replies), 0, 'another shop cannot see that reply');
reset role;

select set_config('app.user_id', 'ae000000-0000-4000-8000-0000000000ad', true);
set local role app_authenticated;
select is((select count(*)::int from public.shop_message_recipients where message_id = (select id from _m) and read_at is not null), 1, 'admin sees 1 read');
select lives_ok($$ select public.admin_answer_shop((select id from _m), 'ae100000-0000-4000-8000-00000000000a', 'Great, thanks') $$, 'admin answers the shop');
select is((select count(*)::int from public.shop_message_replies where not from_admin and admin_read_at is null), 0, 'answering marks the reply seen');
reset role;

select * from finish();
rollback;
