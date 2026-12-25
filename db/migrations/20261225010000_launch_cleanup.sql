-- Launch: remove the demo shops and everything made with them, stop demo data loading again,
-- and let the admin delete a (test) shop permanently.

delete from public.outbound_messages
 where booking_id in (select b.id from public.bookings b join public.shops s on s.id = b.shop_id where s.slug like 'demo-%');
delete from public.inbound_messages
 where booking_id in (select b.id from public.bookings b join public.shops s on s.id = b.shop_id where s.slug like 'demo-%');
delete from public.bookings where shop_id in (select id from public.shops where slug like 'demo-%');
delete from public.shops where slug like 'demo-%';
delete from public.users u where u.email like '%.demo@example.com'
   and not exists (select 1 from public.admins a where a.user_id = u.id);
-- Demo alert sign-ups and texts use fictional 555-01xx numbers.
delete from public.waitlist where phone like '+1902555019%';
delete from public.season_alerts where phone like '+1902555019%';
delete from public.inbound_messages where from_phone like '+190255501%';
delete from public.outbound_messages where to_address like '+190255501%';
insert into public.app_settings (key, value) values ('demo_removed', 'true')
on conflict (key) do update set value = 'true', updated_at = now();

-- Permanently delete a shop: its jobs, bookings (and their texts, photos, feedback), invoices,
-- logo and notifications, and its staff logins unless they belong to another shop or are admins.
-- The admin must type the shop's exact name.
create function public.admin_delete_shop(p_shop_id uuid, p_confirm_name text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text;
  v_users uuid[];
begin
  if not private.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  select name into v_name from public.shops where id = p_shop_id;
  if v_name is null then raise exception 'Shop not found.' using errcode = 'P0002'; end if;
  if btrim(coalesce(p_confirm_name, '')) <> v_name then
    raise exception 'Type the shop''s name exactly as shown (%) to delete it.', v_name using errcode = 'P0001';
  end if;
  select array_agg(distinct x.id) into v_users
    from (select owner_user_id as id from public.shops where id = p_shop_id
          union select user_id from public.shop_users where shop_id = p_shop_id) x;
  delete from public.outbound_messages where booking_id in (select id from public.bookings where shop_id = p_shop_id);
  delete from public.inbound_messages where booking_id in (select id from public.bookings where shop_id = p_shop_id);
  delete from public.bookings where shop_id = p_shop_id;
  delete from public.shops where id = p_shop_id;
  delete from public.users u
   where u.id = any (coalesce(v_users, '{}'))
     and not exists (select 1 from public.admins a where a.user_id = u.id)
     and not exists (select 1 from public.shop_users su where su.user_id = u.id)
     and not exists (select 1 from public.shops s where s.owner_user_id = u.id);
  return v_name;
end;
$$;
revoke all on function public.admin_delete_shop(uuid, text) from public, app_anon;
grant execute on function public.admin_delete_shop(uuid, text) to app_authenticated;
