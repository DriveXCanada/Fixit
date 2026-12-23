import Link from 'next/link';
import { requireAdmin } from '@/lib/admin';
import { Pill, SHOP_STATUS } from '@/lib/admin-ui';
import { monthlyReport, totals } from '@/lib/reports';
import { formatMonth, isMonthKey, monthKey, money, shiftMonth } from '@/lib/time';

export const metadata = { title: 'Monthly reports · Squeeze-In admin' };

export default async function AdminReports({ searchParams }: { searchParams: Promise<{ month?: string; all?: string }> }) {
  const admin = await requireAdmin();
  const sp = await searchParams;
  const month = isMonthKey(sp.month) ? sp.month : monthKey();
  const showAll = sp.all === '1';
  const rows = await monthlyReport(admin.id, month);
  const t = totals(rows);
  const shown = showAll ? rows : rows.filter((r) => r.requests > 0 || r.featured_cents > 0);
  const current = month === monthKey();
  const months = Array.from({ length: 12 }, (_, i) => monthKey(-i));
  const q = (m: string) => `/admin/reports?month=${m}${showAll ? '&all=1' : ''}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl">Monthly report: {formatMonth(month)}</h1>
          <p className="mt-1 text-sm text-slate-600">
            By appointment date in each shop's local time. Each completed booking is $4.99, plus approved featured placements. Payments happen outside the app.
            {current && ' This month is still in progress.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Link href={q(shiftMonth(month, -1))} className="btn btn-secondary">← Previous</Link>
          <form action="/admin/reports" className="flex gap-2">
            <select key={month} name="month" defaultValue={month} className="input w-auto">
              {!months.includes(month) && <option value={month}>{formatMonth(month)}</option>}
              {months.map((m) => <option key={m} value={m}>{formatMonth(m)}</option>)}
            </select>
            {showAll && <input type="hidden" name="all" value="1" />}
            <button className="btn btn-secondary">Show</button>
          </form>
          {!current && <Link href={q(shiftMonth(month, 1))} className="btn btn-secondary">Next →</Link>}
        </div>
      </div>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card"><p className="text-2xl font-bold">{money(t.total_cents)}</p><p className="text-sm text-slate-600">to bill ({t.completed} completed{t.featured ? `, ${t.featured} featured` : ''})</p></div>
        <div className="card"><p className="text-2xl font-bold">{t.no_show}</p><p className="text-sm text-slate-600">no-shows{t.disputes ? `, ${t.disputes} disputed` : ''}</p></div>
        <div className="card"><p className="text-2xl font-bold">{t.unmarked}</p><p className="text-sm text-slate-600">past bookings not marked yet</p></div>
        <div className="card"><p className="text-2xl font-bold">{t.requests}</p><p className="text-sm text-slate-600">requests ({t.declined} declined, {t.expired} expired)</p></div>
      </section>

      <div className="flex flex-wrap gap-2 text-sm">
        <a href={`/admin/reports/csv?month=${month}`} className="btn btn-primary">Download shop totals (CSV)</a>
        <a href={`/admin/reports/csv?month=${month}&detail=1`} className="btn btn-secondary">Download booking list (CSV)</a>
        <Link href={showAll ? `/admin/reports?month=${month}` : `/admin/reports?month=${month}&all=1`} className="btn btn-secondary">
          {showAll ? 'Hide shops with no activity' : 'Show every shop'}
        </Link>
      </div>

      {(t.unmarked > 0 || t.disputes > 0) && (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {t.unmarked > 0 && <>{t.unmarked} past booking{t.unmarked === 1 ? ' is' : 's are'} still waiting for the shop to mark Completed or No-show, so the total may go up. </>}
          {t.disputes > 0 && <>{t.disputes} no-show{t.disputes === 1 ? '' : 's'} where the driver says they were served: see <Link className="underline" href="/admin/feedback">Feedback</Link>.</>}
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2">Shop</th>
              <th className="px-3 py-2 text-right">Completed</th>
              <th className="px-3 py-2 text-right">Bookings</th>
              <th className="px-3 py-2 text-right">Featured</th>
              <th className="px-3 py-2 text-right">Total</th>
              <th className="px-3 py-2">Pays by</th>
              <th className="px-3 py-2 text-right">Due</th>
              <th className="px-3 py-2">Invoice</th>
              <th className="px-3 py-2 text-right">No-shows</th>
              <th className="px-3 py-2 text-right">Disputed</th>
              <th className="px-3 py-2 text-right">Not marked</th>
              <th className="px-3 py-2 text-right">Declined</th>
              <th className="px-3 py-2 text-right">Expired</th>
              <th className="px-3 py-2 text-right">Requests</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.length === 0 && (
              <tr><td colSpan={14} className="px-3 py-6 text-center text-slate-500">No bookings this month.</td></tr>
            )}
            {shown.map((r) => (
              <tr key={r.shop_id}>
                <td className="px-3 py-2">
                  <p className="font-medium">{r.shop_name}</p>
                  <p className="text-xs text-slate-500">{r.billing_email}</p>
                  {r.shop_status !== 'active' && <Pill status={r.shop_status} map={SHOP_STATUS} />}
                </td>
                <td className="px-3 py-2 text-right font-semibold">{r.completed}</td>
                <td className="px-3 py-2 text-right">{money(r.fee_cents)}</td>
                <td className="px-3 py-2 text-right">{r.featured ? <>{money(r.featured_cents)}<span className="block text-xs text-slate-500">{r.featured === 'full' ? 'full month' : 'from 15th'}</span></> : '—'}</td>
                <td className="px-3 py-2 text-right font-semibold">{money(r.total_cents)}</td>
                <td className="px-3 py-2">{r.payment_method === 'card' ? 'Card (+3%)' : r.payment_method === 'etransfer' ? 'e-Transfer' : <span className="text-red-700">not chosen</span>}</td>
                <td className="px-3 py-2 text-right font-semibold">{money(r.due_cents)}</td>
                <td className="px-3 py-2"><a className="whitespace-nowrap underline" href={`/admin/invoice/${r.shop_id}/${month}?view=1`} target="_blank">PDF</a></td>
                <td className="px-3 py-2 text-right">{r.no_show}</td>
                <td className={`px-3 py-2 text-right ${r.disputes ? 'font-semibold text-red-700' : ''}`}>{r.disputes}</td>
                <td className={`px-3 py-2 text-right ${r.unmarked ? 'font-semibold text-amber-700' : ''}`}>{r.unmarked}</td>
                <td className="px-3 py-2 text-right">{r.declined}</td>
                <td className="px-3 py-2 text-right">{r.expired}</td>
                <td className="px-3 py-2 text-right">{r.requests}</td>
              </tr>
            ))}
          </tbody>
          {shown.length > 0 && (
            <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold">
              <tr>
                <td className="px-3 py-2">Total</td>
                <td className="px-3 py-2 text-right">{t.completed}</td>
                <td className="px-3 py-2 text-right">{money(t.fee_cents)}</td>
                <td className="px-3 py-2 text-right">{money(t.featured_cents)}</td>
                <td className="px-3 py-2 text-right">{money(t.total_cents)}</td>
                <td className="px-3 py-2"></td>
                <td className="px-3 py-2 text-right">{money(t.due_cents)}</td>
                <td className="px-3 py-2"></td>
                <td className="px-3 py-2 text-right">{t.no_show}</td>
                <td className="px-3 py-2 text-right">{t.disputes}</td>
                <td className="px-3 py-2 text-right">{t.unmarked}</td>
                <td className="px-3 py-2 text-right">{t.declined}</td>
                <td className="px-3 py-2 text-right">{t.expired}</td>
                <td className="px-3 py-2 text-right">{t.requests}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
