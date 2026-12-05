import Link from 'next/link';
import { withRole } from '@/lib/db';
import { portalCounts } from '@/lib/portal-data';
import { getPortalContext } from '@/lib/shop';

export const metadata = { title: 'Overview · Squeeze-In' };

export default async function OverviewPage() {
  const { user, shop } = await getPortalContext();
  if (!shop) return null;

  const counts = await withRole('app_authenticated', user.id, async (db) => {
    const { rows } = await db.query<{ jobs: number; blocks: number }>(
      `select
         (select count(*)::int from public.jobs where shop_id = $1 and active) as jobs,
         (select count(*)::int from public.availability_blocks
           where shop_id = $1
             and (repeat_weekly or date >= (now() at time zone 'America/Halifax')::date)) as blocks`,
      [shop.id],
    );
    return rows[0];
  });

  const live = await portalCounts(user.id, shop.id);

  const steps = [
    { done: true, label: 'Create your shop profile', href: '/shop/profile' },
    { done: counts.jobs > 0, label: 'Add the jobs you take, with how long each takes', href: '/shop/jobs' },
    { done: counts.blocks > 0, label: 'Post open time blocks', href: '/shop/availability' },
  ];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Overview</h1>
      {live.pending > 0 && (
        <Link href="/shop/requests" className="block rounded-lg bg-red-600 px-4 py-3 font-semibold text-white">
          {live.pending} new {live.pending === 1 ? 'request' : 'requests'} waiting for an answer →
        </Link>
      )}
      <section className="card">
        <h2 className="mb-3 font-semibold">Get set up</h2>
        <ol className="space-y-2">
          {steps.map((s) => (
            <li key={s.href} className="flex items-start gap-3">
              <span aria-hidden className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                s.done ? 'bg-green-600 text-white' : 'border border-slate-300 text-slate-400'}`}>
                {s.done ? '✓' : ''}
              </span>
              <Link href={s.href} className={s.done ? 'text-slate-500' : 'font-medium underline'}>
                {s.label}
              </Link>
              <span className="sr-only">{s.done ? '(done)' : '(to do)'}</span>
            </li>
          ))}
        </ol>
      </section>
      <section className="grid grid-cols-2 gap-3">
        <Link href="/shop/jobs" className="card hover:border-slate-400">
          <p className="text-3xl font-bold">{counts.jobs}</p>
          <p className="text-sm text-slate-600">active jobs</p>
        </Link>
        <Link href="/shop/availability" className="card hover:border-slate-400">
          <p className="text-3xl font-bold">{counts.blocks}</p>
          <p className="text-sm text-slate-600">open time blocks</p>
        </Link>
      </section>
    </div>
  );
}
