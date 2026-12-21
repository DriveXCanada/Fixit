-- The shop portal's notification box (bell with optional chime).
--
-- One row per event for a shop. Titles never include the driver's name or
-- contact: before acceptance the shop may only see job, vehicle and time,
-- and that is all a title holds. "Read" is per person (shop_users), so each
-- staff member has their own count.

create table public.shop_notifications (
  id          uuid primary key default gen_random_uuid(),
  shop_id     uuid not null references public.shops (id) on delete cascade,
  booking_id  uuid references public.bookings (id) on delete cascade,
  kind        text not null check (kind in ('request', 'cancelled', 'answered', 'driver_text', 'suggested', 'expired')),
  title       text not null,
  link        text not null default '/shop',
  created_at  timestamptz not null default now()
);
create index shop_notifications_shop_idx on public.shop_notifications (shop_id, created_at desc);

alter table public.shop_notifications enable row level security;
revoke all on public.shop_notifications from public, app_anon, app_authenticated;
grant select on public.shop_notifications to app_authenticated;
grant all on public.shop_notifications to app_service;
create policy shop_notifications_member_read on public.shop_notifications
  for select to app_authenticated using (private.is_shop_member(shop_id));

alter table public.shop_users add column notifications_seen_at timestamptz not null default now();

-- "Mark all read" for the signed-in member only.
create function public.mark_shop_notifications_seen(p_shop_id uuid)
returns void
language sql volatile security definer set search_path = ''
as $$
  update public.shop_users set notifications_seen_at = now()
   where shop_id = p_shop_id and user_id = (select private.current_user_id());
$$;
revoke all on function public.mark_shop_notifications_seen(uuid) from public;
grant execute on function public.mark_shop_notifications_seen(uuid) to app_authenticated;

-- Which events also send a text to the shop's alert number (email is unchanged).
alter table public.shops
  add column sms_events text[] not null default array['request', 'cancelled', 'answered', 'driver_text', 'suggested']
  check (sms_events <@ array['request', 'cancelled', 'answered', 'driver_text', 'suggested', 'expired']);
grant update (sms_events) on public.shops to app_authenticated;  -- owner-only update policy applies
