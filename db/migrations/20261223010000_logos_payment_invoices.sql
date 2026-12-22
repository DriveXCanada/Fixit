-- Shop logos, how each shop pays its monthly invoice, and invoice data.

-- -----------------------------------------------------------------------------
-- Logos (uploaded by the shop owner or the admin). Stored resized as PNG/JPEG.
-- -----------------------------------------------------------------------------
create table public.shop_logos (
  shop_id    uuid primary key references public.shops (id) on delete cascade,
  mime       text not null check (mime in ('image/png', 'image/jpeg')),
  data       bytea not null check (octet_length(data) <= 2 * 1024 * 1024),
  updated_at timestamptz not null default now()
);
alter table public.shop_logos enable row level security;
grant all on public.shop_logos to app_service;
create policy shop_logos_service on public.shop_logos for all to app_service using (true) with check (true);

alter table public.shops add column logo_updated_at timestamptz;

create function public.set_shop_logo(p_shop_id uuid, p_mime text, p_data bytea)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not (private.is_shop_owner(p_shop_id) or private.is_admin()) then
    raise exception 'Only the shop owner or Squeeze-In can change the logo.' using errcode = '42501';
  end if;
  insert into public.shop_logos (shop_id, mime, data) values (p_shop_id, p_mime, p_data)
  on conflict (shop_id) do update set mime = excluded.mime, data = excluded.data, updated_at = now();
  update public.shops set logo_updated_at = now() where id = p_shop_id;
end;
$$;

create function public.remove_shop_logo(p_shop_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not (private.is_shop_owner(p_shop_id) or private.is_admin()) then
    raise exception 'Only the shop owner or Squeeze-In can change the logo.' using errcode = '42501';
  end if;
  delete from public.shop_logos where shop_id = p_shop_id;
  update public.shops set logo_updated_at = null where id = p_shop_id;
end;
$$;

-- Anyone may see a live shop's logo; the shop and the admin may always see it.
create function public.shop_logo(p_shop_id uuid)
returns table (mime text, data bytea, updated_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select l.mime, l.data, l.updated_at
    from public.shop_logos l join public.shops s on s.id = l.shop_id
   where l.shop_id = p_shop_id
     and (s.status = 'active' or private.is_shop_member(s.id) or private.is_admin())
$$;

revoke all on function public.set_shop_logo(uuid, text, bytea), public.remove_shop_logo(uuid), public.shop_logo(uuid)
  from public, app_anon, app_authenticated;
grant execute on function public.set_shop_logo(uuid, text, bytea), public.remove_shop_logo(uuid) to app_authenticated;
grant execute on function public.shop_logo(uuid) to app_anon, app_authenticated, app_service;

create or replace view public.public_shops
with (security_invoker = false, security_barrier = true) as
select s.id, s.slug, s.name, s.address_line, s.city, s.province, s.postal_code,
       s.lat, s.lng, s.phone, s.hours, s.makes_serviced,
       (s.dropoff_capacity > 0 and cardinality(s.dropoff_days) > 0)
         or exists (select 1 from public.dropoff_dates d
                     where d.shop_id = s.id and d.capacity > 0
                       and d.date >= (now() at time zone 'America/Halifax')::date) as offers_dropoff,
       s.dropoff_from, s.dropoff_until, s.dropoff_ready_by, s.dropoff_days,
       s.logo_updated_at
from public.shops s
where s.status = 'active';

-- -----------------------------------------------------------------------------
-- Payment method: chosen at sign-up (or once, by shops that joined before
-- this), then changed only when Squeeze-In approves a request.
-- -----------------------------------------------------------------------------
alter table public.shops
  add column payment_method text check (payment_method in ('etransfer', 'card')),
  add column payment_method_set_at timestamptz,
  add column payment_method_request text check (payment_method_request in ('etransfer', 'card')),
  add column payment_method_requested_at timestamptz;

/** First choice only (shops that joined before payment methods existed). */
create function public.choose_payment_method(p_shop_id uuid, p_method text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_current text;
begin
  if not private.is_shop_owner(p_shop_id) then
    raise exception 'Only the shop owner can choose how the shop pays.' using errcode = '42501';
  end if;
  if p_method not in ('etransfer', 'card') then
    raise exception 'Pick e-transfer or credit card.' using errcode = '22023';
  end if;
  select payment_method into v_current from public.shops where id = p_shop_id for update;
  if v_current is not null then
    raise exception 'Your payment method is already set. Ask for a change instead.' using errcode = 'P0001';
  end if;
  update public.shops set payment_method = p_method, payment_method_set_at = now() where id = p_shop_id;
end;
$$;

/** Ask Squeeze-In to switch the payment method (p_method null withdraws the request). */
create function public.request_payment_method_change(p_shop_id uuid, p_method text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_current text;
begin
  if not private.is_shop_owner(p_shop_id) then
    raise exception 'Only the shop owner can change how the shop pays.' using errcode = '42501';
  end if;
  select payment_method into v_current from public.shops where id = p_shop_id for update;
  if p_method is null then
    update public.shops set payment_method_request = null, payment_method_requested_at = null where id = p_shop_id;
    return;
  end if;
  if p_method not in ('etransfer', 'card') then
    raise exception 'Pick e-transfer or credit card.' using errcode = '22023';
  end if;
  if v_current is null then
    raise exception 'Choose a payment method first.' using errcode = 'P0001';
  end if;
  if v_current = p_method then
    raise exception 'That is already your payment method.' using errcode = 'P0001';
  end if;
  update public.shops set payment_method_request = p_method, payment_method_requested_at = now() where id = p_shop_id;
end;
$$;

/** Admin: approve or decline a change request, or set the method directly. */
create function public.admin_set_payment_method(p_shop_id uuid, p_method text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_method is not null and p_method not in ('etransfer', 'card') then
    raise exception 'Pick e-transfer or credit card.' using errcode = '22023';
  end if;
  update public.shops
     set payment_method = coalesce(p_method, payment_method),
         payment_method_set_at = case when p_method is not null then now() else payment_method_set_at end,
         payment_method_request = null, payment_method_requested_at = null
   where id = p_shop_id;
  if not found then
    raise exception 'shop not found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.choose_payment_method(uuid, text), public.request_payment_method_change(uuid, text),
  public.admin_set_payment_method(uuid, text) from public, app_anon, app_authenticated;
grant execute on function public.choose_payment_method(uuid, text), public.request_payment_method_change(uuid, text),
  public.admin_set_payment_method(uuid, text) to app_authenticated;

-- -----------------------------------------------------------------------------
-- Invoice data for one shop and month (the shop's members or the admin).
-- -----------------------------------------------------------------------------
create function public.shop_invoice(p_shop_id uuid, p_month date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_start timestamptz := (v_month::timestamp) at time zone 'America/Halifax';
  v_end   timestamptz := ((v_month + interval '1 month')::timestamp) at time zone 'America/Halifax';
  s public.shops;
  v jsonb;
begin
  if not (private.is_shop_member(p_shop_id) or private.is_admin()) then
    raise exception 'shop not found' using errcode = 'P0002';
  end if;
  select * into s from public.shops where id = p_shop_id;
  if not found then
    raise exception 'shop not found' using errcode = 'P0002';
  end if;
  select jsonb_build_object(
    'number', 'SQ-' || to_char(v_month, 'YYYYMM') || '-' || upper(left(replace(s.id::text, '-', ''), 6)),
    'month', to_char(v_month, 'YYYY-MM'),
    'shop', jsonb_build_object('id', s.id, 'name', s.name, 'address_line', s.address_line, 'city', s.city,
                               'province', s.province, 'postal_code', s.postal_code, 'billing_email', s.billing_email,
                               'phone', s.phone, 'has_logo', s.logo_updated_at is not null),
    'payment_method', s.payment_method,
    'rate_cents', private.booking_rate_cents(),
    'bookings', coalesce((
      select jsonb_agg(jsonb_build_object(
               'start_at', b.start_at, 'job', j.name, 'auto', b.auto_completed_at is not null,
               'vehicle', nullif(btrim(concat_ws(' ', b.vehicle_year::text, b.vehicle_make, b.vehicle_model)), ''))
             order by b.start_at)
        from public.bookings b join public.jobs j on j.id = b.job_id
       where b.shop_id = s.id and b.status = 'completed' and b.start_at >= v_start and b.start_at < v_end), '[]'::jsonb),
    'featured', (
      select jsonb_build_object('half', f.half, 'price_cents', f.price_cents)
        from public.featured_slots f where f.shop_id = s.id and f.month = v_month and f.status = 'approved'),
    'unmarked', (select count(*) from public.bookings b
                  where b.shop_id = s.id and b.status = 'confirmed' and b.start_at >= v_start and b.start_at < v_end)
  ) into v;
  return v;
end;
$$;
revoke all on function public.shop_invoice(uuid, date) from public, app_anon, app_authenticated;
grant execute on function public.shop_invoice(uuid, date) to app_authenticated;

-- The monthly report gains each shop's payment method.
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
  unmarked       integer,
  disputes       integer,
  rate_cents     integer,
  fee_cents      integer,
  featured       text,
  featured_cents integer,
  total_cents    integer,   -- fee + featured, before tax and any card fee
  payment_method text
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
         b.completed * private.booking_rate_cents() + coalesce(fs.price_cents, 0),
         s.payment_method
    from public.shops s
    join b on b.sid = s.id
    left join public.featured_slots fs on fs.shop_id = s.id and fs.month = v_month and fs.status = 'approved'
   order by s.name;
end;
$$;
revoke all on function public.admin_monthly_report(date) from public, app_anon, app_authenticated;
grant execute on function public.admin_monthly_report(date) to app_authenticated;

-- Bell events about billing (payment method changes).
alter table public.shop_notifications drop constraint shop_notifications_kind_check;
alter table public.shop_notifications add constraint shop_notifications_kind_check
  check (kind in ('request', 'cancelled', 'answered', 'driver_text', 'suggested', 'expired', 'featured', 'auto_completed', 'billing'));
