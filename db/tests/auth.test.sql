-- Sessions and login failures are server-only.
begin;
create extension if not exists pgtap;

select plan(8);

set local role app_authenticated;
select set_config('app.user_id', '10000000-0000-4000-8000-000000000001', true);
select throws_ok($$ select 1 from public.sessions $$, '42501', null, 'signed-in users cannot read sessions');
select throws_ok($$ select 1 from public.login_failures $$, '42501', null, 'signed-in users cannot read login failures');
reset role;

set local role app_anon;
select throws_ok($$ select 1 from public.sessions $$, '42501', null, 'anon cannot read sessions');
select throws_ok($$ select 1 from public.outbound_messages $$, '42501', null, 'anon cannot read the message log');
reset role;

-- The message log holds driver phone numbers: admins only.
insert into public.outbound_messages (channel, kind, to_address, body, status)
values ('sms', 'confirmed', '+19025550199', 'test', 'logged');
select set_config('app.user_id', '10000000-0000-4000-8000-000000000001', true);
set local role app_authenticated;
select is((select count(*)::int from public.outbound_messages), 0, 'shop owner cannot read the message log');
reset role;
select set_config('app.user_id', 'a0000000-0000-4000-8000-000000000001', true);
set local role app_authenticated;
select ok((select count(*) from public.outbound_messages) >= 1, 'admin can read the message log');
reset role;

set local role app_service;
select lives_ok($$ insert into public.sessions (user_id, token_hash, expires_at)
                   values ('10000000-0000-4000-8000-000000000001', 'x', now() + interval '1 day') $$,
  'server can create a session');
select lives_ok($$ insert into public.login_failures (email) values ('x@example.com') $$,
  'server can record a failed login');
reset role;

select * from finish();
rollback;
