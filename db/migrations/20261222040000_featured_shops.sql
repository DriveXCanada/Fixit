-- Featured shops: a shop asks to be shown first in its area for a month
-- ($79.99, the 1st to the end of the month) or the second half of a month
-- ($49.99, the 15th to the end). No proration: starting partway through a
-- period costs the same. At most 5 approved per month. The admin approves;
-- approved features are added to that month's bill in the monthly report.

create table public.featured_slots (
  id            uuid primary key default gen_random_uuid(),
  shop_id       uuid not null references public.shops (id) on delete cascade,
  month         date not null check (month = date_trunc('month', month)::date),
  half          text not null check (half in ('full', 'second')),   -- full: 1st–end; second: 15th–end
  price_cents   integer not null check (price_cents >= 0),
  status        text not null default 'requested' check (status in ('requested', 'approved', 'declined', 'cancelled')),
  requested_by  uuid references public.users (id) on delete set null,
  requested_at  timestamptz not null default now(),
  decided_at    timestamptz,
  decided_by    uuid references public.users (id) on delete set null
);
-- One live request or feature per shop per month.
create unique index featured_slots_one_per_month on public.featured_slots (shop_id, month)
  where status in ('requested', 'approved');
create index featured_slots_month_idx on public.featured_slots (month, status);

alter table public.featured_slots enable row level security;
revoke all on public.featured_slots from public, app_anon, app_authenticated;
grant select on public.featured_slots to app_authenticated;
grant all on public.featured_slots to app_service;
create policy featured_slots_read on public.featured_slots
  for select to app_authenticated using (private.is_shop_member(shop_id) or (select private.is_admin()));

create function private.featured_price_cents(p_half text)
returns integer language sql immutable set search_path = ''
as $$ select case p_half when 'full' then 7999 when 'second' then 4999 end $$;

create function private.featured_limit()
returns integer language sql immutable set search_path = '' as $$ select 5 $$;

-- When a feature shows: from the period start (or approval, if later) to the end of the month, Halifax time.
create function private.featured_starts(p_month date, p_half text)
returns timestamptz language sql immutable set search_path = ''
as $$ select ((p_month + case when p_half = 'second' then 14 else 0 end)::timestamp) at time zone 'America/Halifax' $$;
create function private.featured_ends(p_month date)
returns timestamptz language sql immutable set search_path = ''
as $$ select ((p_month + interval '1 month')::timestamp) at time zone 'America/Halifax' $$;

/** Spots left in a month (5 minus approved features). Anyone signed in may ask. */
create function public.featured_spots_left(p_month date)
returns integer
language sql stable security definer set search_path = ''
as $$
  select greatest(0, private.featured_limit() - count(*)::int)
    from public.featured_slots where month = date_trunc('month', p_month)::date and status = 'approved';
$$;

/** A shop owner asks to be featured. The price is set here, never by the caller. */
create function public.request_featured(p_shop_id uuid, p_month date, p_half text)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/Halifax')::date;
  v_this  date := date_trunc('month', v_today)::date;
  v_id    uuid;
begin
  if not private.is_shop_owner(p_shop_id) then
    raise exception 'only the shop owner can request a feature' using errcode = '42501';
  end if;
  if not exists (select 1 from public.shops where id = p_shop_id and status = 'active') then
    raise exception 'Your shop must be approved and active before it can be featured.' using errcode = 'P0001';
  end if;
  if p_half not in ('full', 'second') or p_month <> date_trunc('month', p_month)::date then
    raise exception 'bad period' using errcode = '22023';
  end if;
  if p_month < v_this or p_month > (v_this + interval '3 months')::date then
    raise exception 'Choose this month or one of the next three.' using errcode = 'P0001';
  end if;
  if p_month = v_this and p_half = 'full' and extract(day from v_today) >= 15 then
    raise exception 'The full month has passed its halfway point. Choose the second half instead.' using errcode = 'P0001';
  end if;
  if public.featured_spots_left(p_month) = 0 then
    raise exception 'All featured spots for that month are taken.' using errcode = 'P0001';
  end if;
  begin
    insert into public.featured_slots (shop_id, month, half, price_cents, requested_by)
    values (p_shop_id, p_month, p_half, private.featured_price_cents(p_half), private.current_user_id())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'You already have a request or feature for that month.' using errcode = 'P0001';
  end;
  return v_id;
end;
$$;

/** The owner withdraws a request that hasn't been approved yet. */
create function public.cancel_featured_request(p_id uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  update public.featured_slots f set status = 'cancelled', decided_at = now(), decided_by = private.current_user_id()
   where f.id = p_id and f.status = 'requested' and private.is_shop_owner(f.shop_id);
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
end;
$$;

/** Admin: approve (within the monthly limit), decline, or cancel an approved feature. */
create function public.admin_decide_featured(p_id uuid, p_decision text)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v public.featured_slots;
begin
  if not private.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  select * into v from public.featured_slots where id = p_id for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  -- One approval at a time per month, so two can't take the last spot together.
  perform pg_advisory_xact_lock(hashtext('featured:' || v.month::text));
  if p_decision = 'approve' then
    if v.status <> 'requested' then raise exception 'That request was already decided.' using errcode = 'P0001'; end if;
    if public.featured_spots_left(v.month) = 0 then
      raise exception 'All 5 featured spots for that month are taken.' using errcode = 'P0001';
    end if;
    update public.featured_slots set status = 'approved', decided_at = now(), decided_by = private.current_user_id() where id = p_id;
  elsif p_decision = 'decline' then
    if v.status <> 'requested' then raise exception 'That request was already decided.' using errcode = 'P0001'; end if;
    update public.featured_slots set status = 'declined', decided_at = now(), decided_by = private.current_user_id() where id = p_id;
  elsif p_decision = 'cancel' then
    if v.status <> 'approved' then raise exception 'Only an approved feature can be cancelled.' using errcode = 'P0001'; end if;
    update public.featured_slots set status = 'cancelled', decided_at = now(), decided_by = private.current_user_id() where id = p_id;
  else
    raise exception 'bad decision' using errcode = '22023';
  end if;
end;
$$;

/** Shops featured right now (ids only, for search ordering). Public. */
create function public.featured_shop_ids_now()
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select f.shop_id from public.featured_slots f join public.shops s on s.id = f.shop_id and s.status = 'active'
   where f.status = 'approved'
     and now() >= private.featured_starts(f.month, f.half) and now() < private.featured_ends(f.month);
$$;

revoke all on function private.featured_price_cents(text), private.featured_limit(),
  private.featured_starts(date, text), private.featured_ends(date) from public;
revoke all on function public.featured_spots_left(date), public.request_featured(uuid, date, text),
  public.cancel_featured_request(uuid), public.admin_decide_featured(uuid, text), public.featured_shop_ids_now() from public;
grant execute on function public.featured_spots_left(date), public.request_featured(uuid, date, text),
  public.cancel_featured_request(uuid), public.admin_decide_featured(uuid, text) to app_authenticated;
grant execute on function public.featured_shop_ids_now() to app_anon, app_authenticated, app_service;

-- The monthly report gains the featured charge and a total to bill.
drop function public.admin_monthly_report(date);
create function public.admin_monthly_report(p_month date)
returns table (
  shop_id        uuid,
  shop_name      text,
  shop_status    public.shop_status,
  billing_email  text,
  requests       integer,
  completed      integer,
  no_show        integer,
  declined       integer,
  expired        integer,
  cancelled      integer,
  unmarked       integer,   -- confirmed, appointment passed, not yet marked
  disputes       integer,   -- no-shows the driver says were served
  rate_cents     integer,
  fee_cents      integer,   -- completed x rate
  featured       text,      -- 'full' / 'second' when an approved feature falls in this month
  featured_cents integer,
  total_cents    integer    -- fee + featured
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_start timestamptz := (v_month::timestamp) at time zone 'America/Halifax';
  v_end   timestamptz := ((v_month + interval '1 month')::timestamp) at time zone 'America/Halifax';
begin
  if not private.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  return query
  with b as (
    select s.id as sid,
           count(bk.id)::int as requests,
           count(*) filter (where bk.status = 'completed')::int as completed,
           count(*) filter (where bk.status = 'no_show')::int as no_show,
           count(*) filter (where bk.status = 'declined')::int as declined,
           count(*) filter (where bk.status = 'expired')::int as expired,
           count(*) filter (where bk.status = 'cancelled')::int as cancelled,
           count(*) filter (where bk.status = 'confirmed' and bk.start_at <= now())::int as unmarked,
           count(*) filter (where bk.status = 'no_show'
                              and exists (select 1 from public.feedback f where f.booking_id = bk.id and f.served = 'yes'))::int as disputes
      from public.shops s
      left join public.bookings bk on bk.shop_id = s.id and bk.start_at >= v_start and bk.start_at < v_end
     group by s.id
  )
  select s.id, s.name, s.status, s.billing_email,
         b.requests, b.completed, b.no_show, b.declined, b.expired, b.cancelled, b.unmarked, b.disputes,
         private.booking_rate_cents(),
         b.completed * private.booking_rate_cents(),
         fs.half,
         coalesce(fs.price_cents, 0),
         b.completed * private.booking_rate_cents() + coalesce(fs.price_cents, 0)
    from public.shops s
    join b on b.sid = s.id
    left join public.featured_slots fs on fs.shop_id = s.id and fs.month = v_month and fs.status = 'approved'
   order by s.name;
end;
$$;
revoke all on function public.admin_monthly_report(date) from public, app_anon, app_authenticated;
grant execute on function public.admin_monthly_report(date) to app_authenticated;

-- Bell events for the shop when the admin decides.
alter table public.shop_notifications drop constraint shop_notifications_kind_check;
alter table public.shop_notifications add constraint shop_notifications_kind_check
  check (kind in ('request', 'cancelled', 'answered', 'driver_text', 'suggested', 'expired', 'featured'));
