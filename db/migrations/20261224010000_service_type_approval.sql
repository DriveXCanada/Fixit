-- New service types from shops wait for the admin's approval before drivers see them.
-- The shop's job is saved under the new type right away and shows in search once approved.

alter table public.service_types add column pending boolean not null default false;
alter table public.service_types add column decided_at timestamptz;

-- Signed-in shops also see types waiting for approval (so the one they added shows on their Jobs page).
drop policy service_types_read on public.service_types;
create policy service_types_read on public.service_types for select to app_authenticated
  using (active or pending or private.is_admin());

alter table public.shop_notifications drop constraint shop_notifications_kind_check;
alter table public.shop_notifications add constraint shop_notifications_kind_check
  check (kind in ('request', 'cancelled', 'answered', 'driver_text', 'suggested', 'expired', 'featured', 'auto_completed',
                  'billing', 'announcement', 'service_type'));

create or replace function public.add_service_type(p_shop_id uuid, p_name text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := private.clean_service_name(p_name);
  t public.service_types;
begin
  if not (private.is_shop_member(p_shop_id) or private.is_admin()) then
    raise exception 'shop not found' using errcode = 'P0002';
  end if;
  select * into t from public.service_types where lower(name) = lower(v_name);
  if found then
    if not t.active and not t.pending then
      raise exception 'Squeeze-In has retired the service type "%". Pick one from the list, or ask us to bring it back.', t.name using errcode = 'P0001';
    end if;
    return t.key;  -- listed, or already waiting for approval
  end if;
  if (select count(*) from public.service_types where added_by_shop = p_shop_id and created_at > now() - interval '1 day') >= 5 then
    raise exception 'You''ve suggested 5 new service types today. Pick one from the list, or try again tomorrow.' using errcode = 'P0001';
  end if;
  insert into public.service_types (key, name, added_by_shop, added_by, active, pending)
  values (private.service_type_key(v_name), v_name, p_shop_id, private.current_user_id(), false, true)
  returning * into t;
  return t.key;
end;
$$;

-- Tell the shop that suggested it, and every shop with a job under it.
create function private.notify_service_type(p_key text, p_title text) returns void
language sql security definer set search_path = ''
as $$
  insert into public.shop_notifications (shop_id, kind, title, link)
  select distinct x.shop_id, 'service_type', left(p_title, 300), '/shop/jobs'
    from (select added_by_shop as shop_id from public.service_types where key = p_key and added_by_shop is not null
          union select shop_id from public.jobs where category = p_key) x
   where x.shop_id is not null;
$$;

-- Approve (optionally under a tidied name): listed for drivers from now on.
create function public.admin_approve_service_type(p_key text, p_name text) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_name text := private.clean_service_name(p_name);
begin
  if not private.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  begin
    update public.service_types set name = v_name, active = true, pending = false, decided_at = now()
     where key = p_key and pending;
  exception when unique_violation then
    raise exception 'Another service type already has that name. Decline this one and move its jobs there instead.' using errcode = 'P0001';
  end;
  if not found then raise exception 'That service type isn''t waiting for approval.' using errcode = 'P0002'; end if;
  perform private.notify_service_type(p_key, format('Approved: "%s" is now a service type drivers can search for.', v_name));
end;
$$;

-- Decline: its jobs (and any waiting drivers) move to another type, and it's removed.
create function public.admin_decline_service_type(p_key text, p_into text) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  t public.service_types;
  v_into text;
begin
  if not private.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  select * into t from public.service_types where key = p_key and pending;
  if not found then raise exception 'That service type isn''t waiting for approval.' using errcode = 'P0002'; end if;
  select name into v_into from public.service_types where key = p_into and active;
  if v_into is null then raise exception 'Pick a listed type to move its jobs to.' using errcode = 'P0001'; end if;
  perform private.notify_service_type(p_key,
    format('"%s" wasn''t added as a new service type. Your jobs under it are now listed under "%s"; you can change that on your Jobs page.', t.name, v_into));
  return public.admin_merge_service_type(p_key, p_into);
end;
$$;

-- Hiding/showing a type in the list never touches one that's waiting: approve or decline it instead.
create or replace function public.admin_update_service_type(p_key text, p_name text, p_active boolean, p_sort integer) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  if p_key = 'other' and not p_active then
    raise exception '"Other" is the catch-all and can''t be hidden.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.service_types where key = p_key and pending) then
    raise exception 'This type is waiting for approval: approve or decline it first.' using errcode = 'P0001';
  end if;
  begin
    update public.service_types set name = private.clean_service_name(p_name), active = p_active,
                                    sort = least(greatest(coalesce(p_sort, 100), 0), 10000)
     where key = p_key;
  exception when unique_violation then
    raise exception 'Another service type already has that name. Merge them instead.' using errcode = 'P0001';
  end;
  if not found then raise exception 'service type not found' using errcode = 'P0002'; end if;
end;
$$;

revoke all on function public.admin_approve_service_type(text, text), public.admin_decline_service_type(text, text) from public, app_anon;
grant execute on function public.admin_approve_service_type(text, text), public.admin_decline_service_type(text, text) to app_authenticated;

-- The admin adding a type with the same name as one waiting for approval approves it.
create or replace function public.admin_add_service_type(p_name text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := private.clean_service_name(p_name);
  v_key text;
  v_was_pending boolean;
begin
  if not private.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  select key, pending into v_key, v_was_pending from public.service_types where lower(name) = lower(v_name);
  if v_key is not null then
    update public.service_types set active = true, pending = false, decided_at = coalesce(decided_at, now()) where key = v_key;
    if v_was_pending then
      perform private.notify_service_type(v_key, format('Approved: "%s" is now a service type drivers can search for.', v_name));
    end if;
    return v_key;
  end if;
  insert into public.service_types (key, name, added_by)
  values (private.service_type_key(v_name), v_name, private.current_user_id()) returning key into v_key;
  return v_key;
end;
$$;
