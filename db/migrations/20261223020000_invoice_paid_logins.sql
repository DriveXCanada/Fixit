-- Invoice payments (marked by the admin), phone-number logins, password changes and temporary passwords.

-- -----------------------------------------------------------------------------
-- Invoices marked paid. No row = not paid.
-- -----------------------------------------------------------------------------
create table public.invoice_payments (
  shop_id      uuid not null references public.shops (id) on delete cascade,
  month        date not null check (month = date_trunc('month', month)::date),
  paid_on      date not null,
  amount_cents integer not null check (amount_cents >= 0),
  method       text not null check (method in ('etransfer', 'card', 'other')),
  note         text check (length(note) <= 300),
  marked_by    uuid references public.users (id) on delete set null,
  marked_at    timestamptz not null default now(),
  primary key (shop_id, month)
);
alter table public.invoice_payments enable row level security;
grant select on public.invoice_payments to app_authenticated;
grant all on public.invoice_payments to app_service;
create policy invoice_payments_read on public.invoice_payments for select to app_authenticated
  using (private.is_shop_member(shop_id) or (select private.is_admin()));
create policy invoice_payments_service on public.invoice_payments for all to app_service using (true) with check (true);

create function public.admin_mark_invoice_paid(p_shop_id uuid, p_month date, p_paid_on date, p_amount_cents integer,
                                               p_method text, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  if not private.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if v_month >= date_trunc('month', now() at time zone 'America/Halifax')::date then
    raise exception 'This month''s invoice isn''t final yet.' using errcode = 'P0001';
  end if;
  if p_paid_on > (now() at time zone 'America/Halifax')::date then
    raise exception 'The paid date can''t be in the future.' using errcode = 'P0001';
  end if;
  insert into public.invoice_payments (shop_id, month, paid_on, amount_cents, method, note, marked_by)
  values (p_shop_id, v_month, p_paid_on, p_amount_cents, p_method, nullif(btrim(coalesce(p_note, '')), ''), private.current_user_id())
  on conflict (shop_id, month) do update
    set paid_on = excluded.paid_on, amount_cents = excluded.amount_cents, method = excluded.method,
        note = excluded.note, marked_by = excluded.marked_by, marked_at = now();
end;
$$;

create function public.admin_mark_invoice_unpaid(p_shop_id uuid, p_month date)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  delete from public.invoice_payments where shop_id = p_shop_id and month = date_trunc('month', p_month)::date;
end;
$$;

/** Every finished month with something owed and no payment marked (before tax and card fee). */
create function public.admin_unpaid_invoices()
returns table (shop_id uuid, shop_name text, month date, subtotal_cents integer, payment_method text, billing_email text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_this date := date_trunc('month', now() at time zone 'America/Halifax')::date;
begin
  if not private.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  return query
  with owed as (
    select b.shop_id as sid,
           date_trunc('month', b.start_at at time zone 'America/Halifax')::date as m,
           count(*)::int * private.booking_rate_cents() as cents
      from public.bookings b
     where b.status = 'completed'
     group by 1, 2
    union all
    select f.shop_id, f.month, f.price_cents from public.featured_slots f where f.status = 'approved'
  ), per as (
    select sid, m, sum(cents)::int as cents from owed where m < v_this group by sid, m
  )
  select s.id, s.name, per.m, per.cents, s.payment_method, s.billing_email
    from per join public.shops s on s.id = per.sid
   where per.cents > 0
     and not exists (select 1 from public.invoice_payments p where p.shop_id = per.sid and p.month = per.m)
     and s.slug not like 'demo-%'
   order by per.m, s.name;
end;
$$;

revoke all on function public.admin_mark_invoice_paid(uuid, date, date, integer, text, text),
  public.admin_mark_invoice_unpaid(uuid, date), public.admin_unpaid_invoices() from public, app_anon, app_authenticated;
grant execute on function public.admin_mark_invoice_paid(uuid, date, date, integer, text, text),
  public.admin_mark_invoice_unpaid(uuid, date), public.admin_unpaid_invoices() to app_authenticated;

-- -----------------------------------------------------------------------------
-- Logins: an email or a mobile number (one is enough), plus a flag for a
-- temporary password the user must replace when they next log in.
-- -----------------------------------------------------------------------------
alter table public.users alter column email drop not null;
alter table public.users
  add column phone text unique check (phone ~ '^\+1[2-9][0-9]{9}$'),
  add column must_change_password boolean not null default false,
  add column password_changed_at timestamptz;
alter table public.users add constraint users_email_or_phone check (email is not null or phone is not null);
-- login_failures.email holds whichever login name was tried (email or phone).
-- Signed-in users (and the admin, via the users_read policy) can see the login phone and the temporary-password flag.
grant select (phone, must_change_password) on public.users to app_authenticated;
