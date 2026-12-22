-- Bookings page tools:
--  * "Car's here": the shop checks a car in, up to 3 days before the
--    appointment (early drop-offs). A checked-in car can be marked done or
--    ready right away, and can't be marked a no-show.
--  * The shop changes a booking's time directly when the driver asked for it
--    (e.g. by phone). Recorded like a time change, answered_via = 'phone'.

alter table public.bookings add column checked_in_at timestamptz;
grant select (checked_in_at) on public.bookings to app_authenticated;

alter table public.booking_time_changes drop constraint booking_time_changes_answered_via_check;
alter table public.booking_time_changes add constraint booking_time_changes_answered_via_check
  check (answered_via in ('link', 'sms', 'phone'));

create or replace view public.shop_booking_inbox
with (security_invoker = true) as
select b.id, b.shop_id, b.job_id, j.name as job_name,
       b.status, b.start_at, b.end_at, b.requested_at, b.expires_at,
       b.vehicle_year, b.vehicle_make, b.vehicle_model, b.problem,
       b.responded_at, b.completed_at, b.no_show_at, b.cancelled_at,
       (b.status = 'confirmed' and coalesce(b.dropoff_until, b.start_at) <= now()) as needs_outcome,
       (c.booking_id is not null) as contact_visible,
       c.customer_name, c.customer_phone, c.customer_email,
       b.is_dropoff, b.dropoff_until,
       b.call_first, b.ready_at, b.cancelled_by, b.alt_times, b.rebooked_from,
       b.cancel_reason, b.auto_completed_at,
       tc.id as change_id, tc.new_start_at as change_start_at, tc.new_end_at as change_end_at,
       tc.created_at as change_proposed_at,
       b.checked_in_at
from public.bookings b
join public.jobs j on j.id = b.job_id
left join public.booking_contacts c on c.booking_id = b.id
left join public.booking_time_changes tc on tc.booking_id = b.id and tc.status = 'proposed' and tc.expires_at > now();

-- -----------------------------------------------------------------------------
-- Check in (or undo)
-- -----------------------------------------------------------------------------
create function public.check_in_booking(p_booking_id uuid, p_undo boolean default false)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  b public.bookings;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or not private.is_shop_member(b.shop_id) then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if b.status <> 'confirmed' then
    raise exception 'Only accepted bookings can be checked in.' using errcode = 'P0001';
  end if;
  if p_undo then
    update public.bookings set checked_in_at = null where id = b.id;
    return;
  end if;
  if (b.start_at at time zone 'America/Halifax')::date > (now() at time zone 'America/Halifax')::date + 3 then
    raise exception 'You can check a car in up to 3 days before its booking.' using errcode = 'P0001';
  end if;
  update public.bookings set checked_in_at = coalesce(checked_in_at, now()) where id = b.id;
  -- The car is here, so an open request to move the booking no longer applies.
  update public.booking_time_changes set status = 'withdrawn', answered_at = now()
   where booking_id = b.id and status = 'proposed';
end;
$$;
revoke all on function public.check_in_booking(uuid, boolean) from public, app_anon, app_authenticated;
grant execute on function public.check_in_booking(uuid, boolean) to app_authenticated;

-- Driver status page: when the shop checked the car in.
create function public.checked_in_for_token(p_token uuid)
returns timestamptz
language sql stable security definer set search_path = ''
as $$ select b.checked_in_at from public.bookings b where b.public_token = p_token and b.status = 'confirmed' $$;
revoke all on function public.checked_in_for_token(uuid) from public, app_anon, app_authenticated;
grant execute on function public.checked_in_for_token(uuid) to app_anon, app_service;

-- -----------------------------------------------------------------------------
-- New times for a booking: timed = the new start, same length; drop-off = the
-- new day's drop-off window and pickup time.
-- -----------------------------------------------------------------------------
create function private.moved_times(p_booking_id uuid, p_new_start timestamptz,
                                    out new_start timestamptz, out new_end timestamptz, out new_until timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  b public.bookings;
  s public.shops;
  w record;
  v_date date;
begin
  select * into b from public.bookings where id = p_booking_id;
  select * into s from public.shops where id = b.shop_id;
  if b.is_dropoff then
    v_date := (p_new_start at time zone 'America/Halifax')::date;
    select * into w from private.dropoff_day(b.shop_id, v_date);
    new_start := (v_date + coalesce(w.d_from, s.dropoff_from)) at time zone 'America/Halifax';
    new_until := (v_date + coalesce(w.d_until, s.dropoff_until)) at time zone 'America/Halifax';
    new_end   := (v_date + coalesce(w.d_ready_by, s.dropoff_ready_by)) at time zone 'America/Halifax';
  else
    new_start := p_new_start;
    new_end   := p_new_start + (b.end_at - b.start_at);
    new_until := null;
  end if;
end;
$$;
revoke all on function private.moved_times(uuid, timestamptz) from public;

/** The driver asked for a new time (by phone or in person): change it now. */
create function public.change_booking_time(p_booking_id uuid, p_new_start timestamptz, p_note text default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  b  public.bookings;
  t  record;
  v_id uuid;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or not private.is_shop_member(b.shop_id) then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if b.status <> 'confirmed' then
    raise exception 'Only accepted bookings can be moved.' using errcode = 'P0001';
  end if;
  select * into t from private.moved_times(b.id, p_new_start);
  if t.new_start = b.start_at then
    raise exception 'That is already the booking''s time.' using errcode = 'P0001';
  end if;
  if coalesce(t.new_until, t.new_start) <= now() then
    raise exception 'The new time must be in the future.' using errcode = 'P0001';
  end if;
  if t.new_start > now() + interval '60 days' then
    raise exception 'The new time must be within 60 days.' using errcode = 'P0001';
  end if;

  update public.booking_time_changes set status = 'withdrawn', answered_at = now()
   where booking_id = b.id and status = 'proposed';
  insert into public.booking_time_changes (booking_id, shop_id, old_start_at, old_end_at, old_dropoff_until,
                                           new_start_at, new_end_at, new_dropoff_until, note, status, expires_at,
                                           proposed_by, answered_at, answered_via)
  values (b.id, b.shop_id, b.start_at, b.end_at, b.dropoff_until, t.new_start, t.new_end, t.new_until,
          nullif(left(btrim(coalesce(p_note, '')), 300), ''), 'accepted', now(), private.current_user_id(), now(), 'phone')
  returning id into v_id;
  update public.bookings
     set start_at = t.new_start, end_at = t.new_end, dropoff_until = t.new_until,
         reminder_eve_sent_at = null, reminder_soon_sent_at = null
   where id = b.id;
  return v_id;
end;
$$;
revoke all on function public.change_booking_time(uuid, timestamptz, text) from public, app_anon, app_authenticated;
grant execute on function public.change_booking_time(uuid, timestamptz, text) to app_authenticated;

-- -----------------------------------------------------------------------------
-- Outcomes: a checked-in car can be completed / marked ready right away;
-- no-show only for a car that never checked in and whose time has started.
-- -----------------------------------------------------------------------------
create or replace function public.mark_booking_outcome(p_booking_id uuid, p_outcome public.booking_status)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  b public.bookings;
begin
  if p_outcome not in ('completed', 'no_show') then
    raise exception 'outcome must be completed or no_show' using errcode = '22023';
  end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or not private.is_shop_member(b.shop_id) then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if b.status = 'completed' and b.auto_completed_at is not null and p_outcome = 'no_show'
     and b.checked_in_at is null and b.auto_completed_at > now() - interval '3 days' then
    update public.bookings set status = 'no_show', no_show_at = now(), completed_at = null where id = b.id;
    return;
  end if;
  if b.status <> 'confirmed' then
    raise exception 'booking is %, only confirmed bookings can be closed', b.status
      using errcode = 'P0001';
  end if;
  if p_outcome = 'completed' and b.checked_in_at is null
     and (b.start_at at time zone 'America/Halifax')::date > (now() at time zone 'America/Halifax')::date then
    raise exception 'appointment has not started yet' using errcode = 'P0001';
  end if;
  if p_outcome = 'no_show' and b.checked_in_at is not null then
    raise exception 'This car was checked in, so it can''t be a no-show. Undo the check-in first.' using errcode = 'P0001';
  end if;
  if p_outcome = 'no_show' and coalesce(b.dropoff_until, b.start_at) > now() then
    raise exception 'appointment has not started yet' using errcode = 'P0001';
  end if;

  update public.bookings
     set status       = p_outcome,
         completed_at = case when p_outcome = 'completed' then now() end,
         no_show_at   = case when p_outcome = 'no_show' then now() end
   where id = b.id;
  update public.booking_time_changes set status = 'withdrawn', answered_at = now()
   where booking_id = b.id and status = 'proposed';
end;
$$;

create or replace function public.mark_booking_ready(p_booking_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  b public.bookings;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or not private.is_shop_member(b.shop_id) then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if b.status not in ('confirmed', 'completed') then
    raise exception 'booking is %, only confirmed bookings can be marked ready', b.status using errcode = 'P0001';
  end if;
  if b.checked_in_at is null
     and (b.start_at at time zone 'America/Halifax')::date > (now() at time zone 'America/Halifax')::date then
    raise exception 'appointment has not started yet' using errcode = 'P0001';
  end if;
  if b.ready_at is not null then
    raise exception 'already marked ready' using errcode = 'P0001';
  end if;
  update public.bookings set ready_at = now() where id = b.id;
end;
$$;
