-- Terms of Service acceptance, for drivers (per booking request) and shops.
-- Agreeing is done by pressing the submit button next to the terms notice;
-- the version and time are stored so it's clear what each person agreed to.

alter table public.bookings
  add column terms_version     text,
  add column terms_accepted_at timestamptz;

alter table public.shops
  add column terms_version     text,
  add column terms_accepted_at timestamptz,
  add column terms_accepted_by uuid references public.users (id) on delete set null;

-- Shops read these through the existing table-level select grant; they can't
-- write them directly (not in their column update grant). Any member of the
-- shop (owner or staff) can record acceptance when they confirm a booking.
create function public.accept_shop_terms(p_shop_id uuid, p_version text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_shop_member(p_shop_id) then
    raise exception 'not a member of this shop' using errcode = '42501';
  end if;
  if coalesce(p_version, '') = '' then
    raise exception 'terms version required' using errcode = '22023';
  end if;
  update public.shops
     set terms_version = p_version,
         terms_accepted_at = now(),
         terms_accepted_by = private.current_user_id()
   where id = p_shop_id
     and terms_version is distinct from p_version;
end;
$$;

revoke all on function public.accept_shop_terms(uuid, text) from public, app_anon, app_authenticated;
grant execute on function public.accept_shop_terms(uuid, text) to app_authenticated;
