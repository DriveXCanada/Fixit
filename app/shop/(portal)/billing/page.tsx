import { withRole } from '@/lib/db';
import { getPortalContext } from '@/lib/shop';
import { formatMonth, money } from '@/lib/time';

export const metadata = { title: 'Monthly totals · Squeeze-In' };

type Month = { month: string; completed: number; no_show: number; unmarked: number; featured_half: string | null; featured_cents: number };

export default async function MonthlyTotalsPage() {
  const { user, shop } = await getPortalContext();
  if (!shop) return null;
  const months = await withRole('app_authenticated', user.id, async (db) => {
    const { rows } = await db.query<Month>(
      `with m as (
         select generate_series(
                  date_trunc('month', now() at time zone 'America/Halifax') - interval '5 months',
                  date_trunc('month', now() at time zone 'America/Halifax'),
                  interval '1 month') as m
       )
       select to_char(m.m, 'YYYY-MM') as month,
              count(*) filter (where b.status = 'completed')::int as completed,
              count(*) filter (where b.status = 'no_show')::int as no_show,
              count(*) filter (where b.status = 'confirmed' and b.start_at <= now())::int as unmarked,
              (select f.half from public.featured_slots f where f.shop_id = $1 and f.month = m.m::date and f.status = 'approved') as featured_half,
              coalesce((select f.price_cents from public.featured_slots f where f.shop_id = $1 and f.month = m.m::date and f.status = 'approved'), 0)::int as featured_cents
         from m
         left join public.bookings b
           on b.shop_id = $1
          and b.start_at >= m.m at time zone 'America/Halifax'
          and b.start_at < (m.m + interval '1 month') at time zone 'America/Halifax'
        group by m.m
        order by m.m desc`,
      [shop.id],
    );
    return rows;
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Monthly totals</h1>
        <p className="mt-1 text-sm text-slate-600">
          Squeeze-In charges $4.99 for each booking you mark completed, plus any featured placement we approved for that
          month. Customers pay you directly; we bill you separately each month based on these numbers. Nothing is
          charged through this site.
        </p>
      </div>
      <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
        {months.map((m, i) => (
          <li key={m.month} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div>
              <p className="font-medium">{formatMonth(m.month)}{i === 0 ? ' (so far)' : ''}</p>
              <p className="text-sm text-slate-600">
                {m.completed} completed · {m.no_show} no-show{m.no_show === 1 ? '' : 's'}
                {m.unmarked > 0 && <span className="font-semibold text-amber-700"> · {m.unmarked} still to mark</span>}
              </p>
              {m.featured_half && (
                <p className="text-sm text-slate-600">
                  ★ Featured ({m.featured_half === 'full' ? 'full month' : 'second half'}): {money(m.featured_cents)}
                  {' '}+ {m.completed} × $4.99 = {money(m.completed * 499)}
                </p>
              )}
            </div>
            <p className="text-lg font-semibold">{money(m.completed * 499 + m.featured_cents)}</p>
          </li>
        ))}
      </ul>
      <p className="text-sm text-slate-600">
        Mark each booking Completed or No-show on the Bookings page after the appointment so these totals are right.
      </p>
    </div>
  );
}
