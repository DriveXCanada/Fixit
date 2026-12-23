import { ActionForm } from '@/components/action-form';
import { withRole } from '@/lib/db';
import { FEATURED_LIMIT, featuredOptions, periodText, spotsLeft } from '@/lib/featured';
import { getPortalContext } from '@/lib/shop';
import { formatDateTime, formatMonth, money } from '@/lib/time';
import { cancelFeaturedRequest, requestFeatured } from '../../actions';

export const metadata = { title: 'Get featured · Squeeze-In' };

type Slot = { id: string; month: string; half: string; price_cents: number; status: string; requested_at: Date; decided_at: Date | null };

const STATUS: Record<string, [string, string]> = {
  requested: ['Waiting for approval', 'bg-amber-100 text-amber-800'],
  approved: ['Approved', 'bg-green-100 text-green-800'],
  declined: ['Not approved', 'bg-slate-100 text-slate-700'],
  cancelled: ['Cancelled', 'bg-slate-100 text-slate-700'],
};

export default async function FeaturedPage() {
  const { user, shop } = await getPortalContext();
  if (!shop) return null;
  const isOwner = shop.role === 'owner';
  const options = featuredOptions();
  const months = [...new Set(options.map((o) => o.month))];
  const [spots, mine] = await Promise.all([
    spotsLeft(user.id, months),
    withRole('app_authenticated', user.id, async (db) =>
      (await db.query<Slot>(
        `select id, to_char(month, 'YYYY-MM-DD') as month, half, price_cents, status, requested_at, decided_at
           from public.featured_slots where shop_id = $1 order by month desc, requested_at desc limit 24`, [shop.id])).rows),
  ]);
  const live = new Map(mine.filter((s) => s.status === 'requested' || s.status === 'approved').map((s) => [s.month, s]));

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-3xl">Get featured</h1>
        <p className="text-slate-700">
          Featured shops show <strong>first in search results</strong> for drivers looking near them, with an orange
          <span className="mx-1 rounded bg-brand px-1.5 py-0.5 text-xs font-bold uppercase text-ink">Featured</span>
          badge, and on days you have no open times drivers still see you at the top with a link to your page.
        </p>
        <p className="text-sm text-slate-600">
          Only {FEATURED_LIMIT} shops can be featured each month. <strong>Full month $79.99</strong> (1st to the end of the
          month) or <strong>second half $49.99</strong> (15th to the end). Prices aren&apos;t pro-rated: a full month approved
          on the 6th is still $79.99, and a second half approved on the 20th is still $49.99. Nothing is charged here:
          once we approve your request, the amount is added to your Squeeze-In bill for that month.
        </p>
      </div>

      {shop.status !== 'active' && (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">You can request a feature once Squeeze-In has activated your shop.</p>
      )}
      {!isOwner && <p className="text-sm text-slate-600">Only the shop owner can request a feature.</p>}

      <section className="space-y-3">
        {months.map((m) => {
          const left = spots.get(m) ?? 0;
          const mineThisMonth = live.get(m);
          return (
            <div key={m} className="card space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-display text-xl uppercase tracking-wide">{formatMonth(m)}</h2>
                <span className={`text-sm font-semibold ${left === 0 ? 'text-red-700' : left <= 2 ? 'text-amber-700' : 'text-green-700'}`}>
                  {left === 0 ? 'All spots taken' : `${left} of ${FEATURED_LIMIT} spots left`}
                </span>
              </div>
              {mineThisMonth ? (
                <p className={`rounded-md px-3 py-2 text-sm font-medium ${mineThisMonth.status === 'approved' ? 'bg-green-50 text-green-900' : 'bg-amber-50 text-amber-900'}`}>
                  {mineThisMonth.status === 'approved'
                    ? <>★ You&apos;re featured: {mineThisMonth.half === 'full' ? 'full month' : 'second half'}, {money(mineThisMonth.price_cents)} on this month&apos;s bill.</>
                    : <>Request sent for the {mineThisMonth.half === 'full' ? 'full month' : 'second half'} ({money(mineThisMonth.price_cents)}). Waiting for approval; you&apos;ll get a notification.</>}
                </p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {options.filter((o) => o.month === m).map((o) => (
                    <div key={o.half} className="rounded-lg border border-slate-200 p-3">
                      <p className="font-semibold">{o.label} · {money(o.price_cents)}</p>
                      <p className="text-sm text-slate-600">{o.dates}{o.started ? ' · already started: shows from the day we approve it' : ''}</p>
                      {isOwner && shop.status === 'active' && left > 0 && (
                        <ActionForm action={requestFeatured.bind(null, o.month, o.half)} submitLabel={`Request ${o.label.toLowerCase()}`}
                                    pendingLabel="Sending…" className="mt-2 space-y-2">
                          <p className="text-xs text-slate-500">
                            By requesting, you agree to be billed {money(o.price_cents)} for {formatMonth(m)} if we approve it.
                          </p>
                        </ActionForm>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold">Your requests</h2>
        {mine.length === 0 ? <p className="text-sm text-slate-600">None yet.</p> : (
          <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {mine.map((s) => {
              const [label, cls] = STATUS[s.status] ?? [s.status, 'bg-slate-100'];
              return (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                  <span>
                    <span className="font-medium">{periodText(s.month, s.half)}</span> · {money(s.price_cents)}
                    <span className="block text-xs text-slate-500">Requested {formatDateTime(s.requested_at, shop.time_zone)}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}>{label}</span>
                    {s.status === 'requested' && isOwner && (
                      <ActionForm action={cancelFeaturedRequest.bind(null, s.id)} submitLabel="Withdraw" variant="secondary"
                                  pendingLabel="…" className="space-y-1" />
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
