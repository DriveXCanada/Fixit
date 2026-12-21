-- Texts drivers send to the Squeeze-In number.
--
-- Every incoming text is kept here for the admin inbox. A text from someone
-- with a booking is linked to it, and the shop can read it on that booking
-- only once the driver's contact is visible to the shop (accepted). Before
-- that the text, which comes from the driver's phone number, stays hidden
-- from the shop, the same as booking_contacts.

create table public.inbound_messages (
  id           uuid primary key default gen_random_uuid(),
  from_phone   text not null,
  body         text not null,
  kind         text not null check (kind in ('cancel', 'stop', 'feedback', 'question', 'other')),
  booking_id   uuid references public.bookings (id) on delete set null,
  twilio_sid   text unique,
  auto_replied boolean not null default false,
  read_at      timestamptz,
  created_at   timestamptz not null default now()
);
create index inbound_messages_created_idx on public.inbound_messages (created_at desc);
create index inbound_messages_phone_idx on public.inbound_messages (from_phone, created_at desc);
create index inbound_messages_booking_idx on public.inbound_messages (booking_id);

-- The one check for "this shop user may read texts about this booking".
create function private.shop_can_read_inbound(p_booking_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.bookings b
     where b.id = p_booking_id
       and private.is_shop_member(b.shop_id)
       and private.contact_visible_to_shop(b.status)
  );
$$;
revoke all on function private.shop_can_read_inbound(uuid) from public;
grant execute on function private.shop_can_read_inbound(uuid) to app_authenticated;

alter table public.inbound_messages enable row level security;
revoke all on public.inbound_messages from public, app_anon, app_authenticated;
grant select on public.inbound_messages to app_authenticated;
grant update (read_at) on public.inbound_messages to app_authenticated;
grant all on public.inbound_messages to app_service;

create policy inbound_messages_admin_read on public.inbound_messages
  for select to app_authenticated using ((select private.is_admin()));
create policy inbound_messages_admin_mark_read on public.inbound_messages
  for update to app_authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
-- Shops: only driver questions, only on their own accepted bookings.
create policy inbound_messages_shop_read on public.inbound_messages
  for select to app_authenticated
  using (kind = 'question' and booking_id is not null and private.shop_can_read_inbound(booking_id));

-- On a request the shop hasn't accepted yet: how many texts the driver has
-- sent about it, without their content or number.
create function public.driver_text_count(p_booking_id uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::int from public.inbound_messages m
   where m.booking_id = p_booking_id and m.kind = 'question'
     and exists (select 1 from public.bookings b where b.id = p_booking_id and private.is_shop_member(b.shop_id));
$$;
revoke all on function public.driver_text_count(uuid) from public;
grant execute on function public.driver_text_count(uuid) to app_authenticated;
