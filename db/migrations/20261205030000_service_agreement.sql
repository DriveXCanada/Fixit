-- Shops must accept the service agreement before an admin can make them live.

alter table public.shops
  add column agreement_version     text,
  add column agreement_accepted_at timestamptz,
  add column agreement_accepted_by uuid references public.users (id) on delete set null;

-- Shops can read these (select is granted on the whole table) but not write
-- them: the column-level update grant for shops does not include them.
-- Acceptance goes through accept_shop_agreement, which stamps who and when.

create function public.accept_shop_agreement(p_shop_id uuid, p_version text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_shop_owner(p_shop_id) then
    raise exception 'only the shop owner can accept the agreement' using errcode = '42501';
  end if;
  if coalesce(p_version, '') = '' then
    raise exception 'agreement version required' using errcode = '22023';
  end if;
  update public.shops
     set agreement_version = p_version,
         agreement_accepted_at = now(),
         agreement_accepted_by = private.current_user_id()
   where id = p_shop_id;
end;
$$;

revoke all on function public.accept_shop_agreement(uuid, text) from public, app_anon, app_authenticated;
grant execute on function public.accept_shop_agreement(uuid, text) to app_authenticated;

-- Activation now requires an accepted agreement.
create or replace function public.admin_set_shop_status(p_shop_id uuid, p_status public.shop_status)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_status = 'active' and not exists (
       select 1 from public.shops where id = p_shop_id and agreement_accepted_at is not null) then
    if not exists (select 1 from public.shops where id = p_shop_id) then
      raise exception 'shop not found' using errcode = 'P0002';
    end if;
    raise exception 'This shop has not accepted the service agreement yet.' using errcode = 'P0001';
  end if;
  update public.shops set status = p_status where id = p_shop_id;
  if not found then
    raise exception 'shop not found' using errcode = 'P0002';
  end if;
end;
$$;
