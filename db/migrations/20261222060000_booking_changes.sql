-- Shop booking tools:
--  * the shop cancels an accepted booking (with a reason the driver is texted);
--  * the shop proposes a new time (or drop-off day); nothing changes until the
--    driver accepts (status page button or a YES/NO text reply);
--  * "completed" and "car's ready" can be marked any time on the appointment
--    day, not only after the start time (cars done early);
--  * at 10pm Halifax time, accepted bookings that started today or earlier
--    and were never marked become "completed" (auto_completed_at). For 3 days
--    the shop can still switch one of those to no-show.

alter table public.bookings
  add column cancel_reason      text check (char_length(cancel_reason) <= 300),
  add column auto_completed_at  timestamptz;
grant select (cancel_reason, auto_completed_at) on public.bookings to app_authenticated;

-- -----------------------------------------------------------------------------
-- Proposed time changes
-- -----------------------------------------------------------------------------
create table public.booking_time_changes (
  id                 uuid primary key default gen_random_uuid(),
  booking_id         uuid not null references public.bookings (id) on delete cascade,
  shop_id            uuid not null references public.shops (id) on delete cascade,
  old_start_at       timestamptz not null,
  old_end_at         timestamptz not null,
  old_dropoff_until  timestamptz,
  new_start_at       timestamptz not null,
  new_end_at         timestamptz not null,
  new_dropoff_until  timestamptz,
  note               text check (char_length(note) <= 300),
  status             text not null default 'proposed'
                       check (status in ('proposed', 'accepted', 'declined', 'withdrawn', 'expired')),
  expires_at         timestamptz not null,
  proposed_by        uuid references public.users (id) on delete set null,
  created_at         timestamptz not null default now(),
  answered_at        timestamptz,
  answered_via       text check (answered_via in ('link', 'sms'))
);
create unique index booking_time_changes_one_open on public.booking_time_changes (booking_id) where status = 'proposed';
alter table public.booking_time_changes enable row level security;
revoke all on public.booking_time_changes from public, app_anon, app_authenticated;
grant select on public.booking_time_changes to app_authenticated;
grant all on public.booking_time_changes to app_service;
create policy booking_time_changes_read on public.booking_time_changes
  for select to app_authenticated using (private.is_shop_member(shop_id) or (select private.is_admin()));

-- Shop inbox gains cancel reason, auto-complete and the open proposal.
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
       tc.created_at as change_proposed_at
from public.bookings b
join public.jobs j on j.id = b.job_id
left join public.booking_contacts c on c.booking_id = b.id
left join public.booking_time_changes tc on tc.booking_id = b.id and tc.status = 'proposed' and tc.expires_at > now();

-- -----------------------------------------------------------------------------
-- Shop cancels an accepted booking
-- -----------------------------------------------------------------------------
create function public.cancel_booking_by_shop(p_booking_id uuid, p_reason text)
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
    raise exception 'Only accepted bookings can be cancelled (this one is %).', b.status using errcode = 'P0001';
  end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'Tell the driver why you''re cancelling.' using errcode = 'P0001';
  end if;
  update public.bookings
     set status = 'cancelled', cancelled_at = now(), cancelled_by = 'shop', cancel_reason = left(btrim(p_reason), 300)
   where id = b.id;
  update public.booking_time_changes set status = 'withdrawn', answered_at = now()
   where booking_id = b.id and status = 'proposed';
end;
$$;
revoke all on function public.cancel_booking_by_shop(uuid, text) from public, app_anon, app_authenticated;
grant execute on function public.cancel_booking_by_shop(uuid, text) to app_authenticated;

-- -----------------------------------------------------------------------------
-- Shop proposes a new time. Timed: the new start (same length). Drop-off: the
-- new day (its drop-off window and pickup time for that date).
-- -----------------------------------------------------------------------------
create function public.propose_time_change(p_booking_id uuid, p_new_start timestamptz, p_note text default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  b       public.bookings;
  s       public.shops;
  v_date  date;
  v_start timestamptz;
  v_end   timestamptz;
  v_until timestamptz;
  w       record;
  v_id    uuid;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or not private.is_shop_member(b.shop_id) then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if b.status <> 'confirmed' then
    raise exception 'Only accepted bookings can be moved.' using errcode = 'P0001';
  end if;
  if coalesce(b.dropoff_until, b.start_at) <= now() then
    raise exception 'The appointment has already started.' using errcode = 'P0001';
  end if;
  select * into s from public.shops where id = b.shop_id;

  if b.is_dropoff then
    v_date := (p_new_start at time zone 'America/Halifax')::date;
    select * into w from private.dropoff_day(b.shop_id, v_date);
    v_start := (v_date + coalesce(w.d_from, s.dropoff_from)) at time zone 'America/Halifax';
    v_until := (v_date + coalesce(w.d_until, s.dropoff_until)) at time zone 'America/Halifax';
    v_end   := (v_date + coalesce(w.d_ready_by, s.dropoff_ready_by)) at time zone 'America/Halifax';
    if v_date = (b.start_at at time zone 'America/Halifax')::date then
      raise exception 'Pick a different day.' using errcode = 'P0001';
    end if;
  else
    v_start := p_new_start;
    v_end   := p_new_start + (b.end_at - b.start_at);
    if v_start = b.start_at then
      raise exception 'Pick a different time.' using errcode = 'P0001';
    end if;
  end if;
  if coalesce(v_until, v_start) <= now() + interval '30 minutes' then
    raise exception 'The new time must be at least 30 minutes from now.' using errcode = 'P0001';
  end if;
  if v_start > now() + interval '60 days' then
    raise exception 'The new time must be within 60 days.' using errcode = 'P0001';
  end if;

  update public.booking_time_changes set status = 'withdrawn', answered_at = now()
   where booking_id = b.id and status = 'proposed';
  insert into public.booking_time_changes (booking_id, shop_id, old_start_at, old_end_at, old_dropoff_until,
                                           new_start_at, new_end_at, new_dropoff_until, note, expires_at, proposed_by)
  values (b.id, b.shop_id, b.start_at, b.end_at, b.dropoff_until, v_start, v_end, v_until,
          nullif(left(btrim(coalesce(p_note, '')), 300), ''),
          -- the driver must answer before either time arrives; otherwise the booking stays as it was
          least(coalesce(b.dropoff_until, b.start_at), coalesce(v_until, v_start)),
          private.current_user_id())
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.propose_time_change(uuid, timestamptz, text) from public, app_anon, app_authenticated;
grant execute on function public.propose_time_change(uuid, timestamptz, text) to app_authenticated;

create function public.withdraw_time_change(p_change_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.booking_time_changes t set status = 'withdrawn', answered_at = now()
   where t.id = p_change_id and t.status = 'proposed' and private.is_shop_member(t.shop_id);
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
end;
$$;
revoke all on function public.withdraw_time_change(uuid) from public, app_anon, app_authenticated;
grant execute on function public.withdraw_time_change(uuid) to app_authenticated;

-- Server-side: the driver's answer (from the status link or a text reply).
create function public.answer_time_change(p_change_id uuid, p_accept boolean, p_via text)
returns uuid   -- the booking id
language plpgsql security definer set search_path = ''
as $$
declare
  t public.booking_time_changes;
begin
  select * into t from public.booking_time_changes where id = p_change_id for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if t.status <> 'proposed' or t.expires_at <= now() then
    raise exception 'That change is no longer open.' using errcode = 'P0001';
  end if;
  perform 1 from public.bookings where id = t.booking_id and status = 'confirmed' for update;
  if not found then
    raise exception 'That booking is no longer active.' using errcode = 'P0001';
  end if;
  update public.booking_time_changes
     set status = case when p_accept then 'accepted' else 'declined' end, answered_at = now(), answered_via = p_via
   where id = t.id;
  if p_accept then
    update public.bookings
       set start_at = t.new_start_at, end_at = t.new_end_at, dropoff_until = t.new_dropoff_until,
           reminder_eve_sent_at = null, reminder_soon_sent_at = null
     where id = t.booking_id;
  end if;
  return t.booking_id;
end;
$$;
revoke all on function public.answer_time_change(uuid, boolean, text) from public, app_anon, app_authenticated;
grant execute on function public.answer_time_change(uuid, boolean, text) to app_service;

-- Driver status page: the open proposal (if any).
create function public.open_time_change_for_token(p_token uuid)
returns table (id uuid, new_start_at timestamptz, new_end_at timestamptz, new_dropoff_until timestamptz,
               note text, expires_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select t.id, t.new_start_at, t.new_end_at, t.new_dropoff_until, t.note, t.expires_at
    from public.booking_time_changes t join public.bookings b on b.id = t.booking_id
   where b.public_token = p_token and b.status = 'confirmed' and t.status = 'proposed' and t.expires_at > now();
$$;
revoke all on function public.open_time_change_for_token(uuid) from public, app_anon, app_authenticated;
grant execute on function public.open_time_change_for_token(uuid) to app_anon, app_service;

-- Driver status page: why the shop cancelled.
create function public.cancel_reason_for_token(p_token uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select b.cancel_reason from public.bookings b where b.public_token = p_token and b.cancelled_by = 'shop';
$$;
revoke all on function public.cancel_reason_for_token(uuid) from public, app_anon, app_authenticated;
grant execute on function public.cancel_reason_for_token(uuid) to app_anon, app_service;

-- -----------------------------------------------------------------------------
-- Outcomes: completed any time on the appointment day; no-show once it started;
-- an auto-completed booking can be switched to no-show for 3 days.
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
     and b.auto_completed_at > now() - interval '3 days' then
    update public.bookings set status = 'no_show', no_show_at = now(), completed_at = null where id = b.id;
    return;
  end if;
  if b.status <> 'confirmed' then
    raise exception 'booking is %, only confirmed bookings can be closed', b.status
      using errcode = 'P0001';
  end if;
  if p_outcome = 'completed'
     and (b.start_at at time zone 'America/Halifax')::date > (now() at time zone 'America/Halifax')::date then
    raise exception 'appointment has not started yet' using errcode = 'P0001';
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
  if (b.start_at at time zone 'America/Halifax')::date > (now() at time zone 'America/Halifax')::date then
    raise exception 'appointment has not started yet' using errcode = 'P0001';
  end if;
  if b.ready_at is not null then
    raise exception 'already marked ready' using errcode = 'P0001';
  end if;
  update public.bookings set ready_at = now() where id = b.id;
end;
$$;

-- Server-side, every minute: from 10pm Halifax time, unmarked accepted bookings
-- that have started (today or earlier) become completed.
create function public.auto_complete_bookings(p_force boolean default false)
returns table (shop_id uuid, n integer)
language sql volatile security definer set search_path = ''
as $$
  with done as (
    update public.bookings b
       set status = 'completed', completed_at = now(), auto_completed_at = now()
     where b.status = 'confirmed'
       and coalesce(b.dropoff_until, b.start_at) <= now()
       and (b.start_at at time zone 'America/Halifax')::date <= (now() at time zone 'America/Halifax')::date
       and (p_force or extract(hour from now() at time zone 'America/Halifax') >= 22
            or (b.start_at at time zone 'America/Halifax')::date < (now() at time zone 'America/Halifax')::date)
    returning b.shop_id, b.id
  ), withdrawn as (
    update public.booking_time_changes t set status = 'withdrawn', answered_at = now()
     where t.status = 'proposed' and t.booking_id in (select id from done)
  )
  select d.shop_id, count(*)::int from done d group by d.shop_id;
$$;
revoke all on function public.auto_complete_bookings(boolean) from public, app_anon, app_authenticated;
grant execute on function public.auto_complete_bookings(boolean) to app_service;

-- New bell events.
alter table public.shop_notifications drop constraint shop_notifications_kind_check;
alter table public.shop_notifications add constraint shop_notifications_kind_check
  check (kind in ('request', 'cancelled', 'answered', 'driver_text', 'suggested', 'expired', 'featured', 'auto_completed'));

-- Text replies YES / NO to a time change.
alter table public.inbound_messages drop constraint inbound_messages_kind_check;
alter table public.inbound_messages add constraint inbound_messages_kind_check
  check (kind in ('cancel', 'stop', 'feedback', 'question', 'other', 'alerts', 'reschedule'));
