-- Sessions and login failures are server-only.
begin;
create extension if not exists pgtap;

select plan(5);

set local role app_authenticated;
select set_config('app.user_id', '10000000-0000-4000-8000-000000000001', true);
select throws_ok($$ select 1 from public.sessions $$, '42501', null, 'signed-in users cannot read sessions');
select throws_ok($$ select 1 from public.login_failures $$, '42501', null, 'signed-in users cannot read login failures');
reset role;

set local role app_anon;
select throws_ok($$ select 1 from public.sessions $$, '42501', null, 'anon cannot read sessions');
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
