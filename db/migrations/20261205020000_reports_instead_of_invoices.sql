-- No payments or invoices in the app: the owner bills shops directly.
-- Remove invoicing and add a monthly report for the admin.

drop view public.shop_billing_tally;
drop function public.generate_monthly_invoices(date, integer, numeric);
alter table public.outbound_messages drop column invoice_id;
alter table public.bookings drop column invoice_id;   -- also drops bookings_unbilled_idx
drop table public.invoices;
drop type public.invoice_status;
drop type public.payment_method;

-- One row per shop for a calendar month (Halifax time, by appointment start).
-- Counts reflect current statuses: a booking marked completed after the month
-- ended still counts toward the month of its appointment.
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
  fee_cents      integer    -- completed x rate
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_start timestamptz := (date_trunc('month', p_month)::timestamp) at time zone 'America/Halifax';
  v_end   timestamptz := ((date_trunc('month', p_month) + interval '1 month')::timestamp) at time zone 'America/Halifax';
begin
  if not private.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  return query
  select s.id, s.name, s.status, s.billing_email,
         count(b.id)::int,
         count(*) filter (where b.status = 'completed')::int,
         count(*) filter (where b.status = 'no_show')::int,
         count(*) filter (where b.status = 'declined')::int,
         count(*) filter (where b.status = 'expired')::int,
         count(*) filter (where b.status = 'cancelled')::int,
         count(*) filter (where b.status = 'confirmed' and b.start_at <= now())::int,
         count(*) filter (where b.status = 'no_show'
                            and exists (select 1 from public.feedback f where f.booking_id = b.id and f.served = 'yes'))::int,
         private.booking_rate_cents(),
         (count(*) filter (where b.status = 'completed'))::int * private.booking_rate_cents()
  from public.shops s
  left join public.bookings b on b.shop_id = s.id and b.start_at >= v_start and b.start_at < v_end
  group by s.id
  order by s.name;
end;
$$;

revoke all on function public.admin_monthly_report(date) from public, app_anon, app_authenticated;
grant execute on function public.admin_monthly_report(date) to app_authenticated;
