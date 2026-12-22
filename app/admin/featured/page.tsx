import { ActionForm } from '@/components/action-form';
import { requireAdmin } from '@/lib/admin';
import { withRole } from '@/lib/db';
import { FEATURED_LIMIT, periodText } from '@/lib/featured';
import { formatDateTime, formatMonth, money, monthKey } from '@/lib/time';
import { decideFeatured } from '../actions';

export const metadata = { title: 'Featured shops · Squeeze-In admin' };

type Row = { id: string; shop_name: string; city: string; month: string; half: string; price_cents: number; status: string; requested_at: Date };

export default async function AdminFeatured({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const { done } = await searchParams;
  const admin = await requireAdmin();
  const months = [0, 1, 2, 3].map((i) => `${monthKey(i)}-01`);
  const rows = await withRole('app_authenticated', admin.id, async (db) =>
    (await db.query<Row>(
      `select f.id, s.name as shop_name, s.city, to_char(f.month, 'YYYY-MM-DD') as month, f.half, f.price_cents, f.status, f.requested_at
         from public.featured_slots f join public.shops s on s.id = f.shop_id
        where f.month >= $1::date or f.status = 'requested'
        order by f.month, f.requested_at`, [months[0]])).rows);
  const pending = rows.filter((r) => r.status === 'requested');
  const approved = (m: string) => rows.filter((r) => r.month === m && r.status === 'approved');

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl">Featured shops</h1>
        <p className="mt-1 text-sm text-slate-600">
          Up to {FEATURED_LIMIT} shops a month. Full month $79.99, second half (15th on) $49.99, never pro-rated. Approving
          adds it to that month&apos;s bill in Monthly reports; featured shops show first in nearby search results.
        </p>
      </div>

      {done && (
        <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-green-900">
          {done === 'approve' ? "Approved. It is on that month's bill, and the shop has been told."
            : done === 'decline' ? 'Declined. The shop has been told.' : 'Cancelled and taken off the bill. The shop has been told.'}
        </p>
      )}
      <section className="space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">Waiting for you ({pending.length})</h2>
        {pending.length === 0 && <p className="text-sm text-slate-600">No requests waiting.</p>}
        {pending.map((r) => {
          const left = FEATURED_LIMIT - approved(r.month).length;
          return (
            <div key={r.id} className="card flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold">{r.shop_name} <span className="font-normal text-slate-500">· {r.city}</span></p>
                <p className="text-sm">{periodText(r.month, r.half)} · {money(r.price_cents)}</p>
                <p className="text-xs text-slate-500">Requested {formatDateTime(r.requested_at)} · {left} of {FEATURED_LIMIT} spots left that month</p>
              </div>
              <div className="flex gap-2">
                <ActionForm action={decideFeatured.bind(null, r.id, 'approve')} submitLabel="Approve" pendingLabel="…" className="space-y-1" />
                <ActionForm action={decideFeatured.bind(null, r.id, 'decline')} submitLabel="Decline" variant="secondary" pendingLabel="…" className="space-y-1" />
              </div>
            </div>
          );
        })}
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">Booked</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {months.map((m) => {
            const list = approved(m);
            return (
              <div key={m} className="card space-y-2">
                <div className="flex items-baseline justify-between">
                  <p className="font-semibold">{formatMonth(m)}</p>
                  <p className={`text-sm font-semibold ${list.length >= FEATURED_LIMIT ? 'text-red-700' : 'text-slate-600'}`}>{list.length} / {FEATURED_LIMIT}</p>
                </div>
                {list.length === 0 ? <p className="text-sm text-slate-500">None yet.</p> : (
                  <ul className="space-y-2 text-sm">
                    {list.map((r) => (
                      <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                        <span>{r.shop_name} · {r.half === 'full' ? 'full month' : 'from the 15th'} · {money(r.price_cents)}</span>
                        <ActionForm action={decideFeatured.bind(null, r.id, 'cancel')} submitLabel="Cancel" variant="secondary"
                                    pendingLabel="…" className="space-y-1" />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
