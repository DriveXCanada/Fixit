import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { AgreementText } from '@/components/agreement-text';
import { AGREEMENT_VERSION } from '@/lib/agreement';
import { TermsNotice } from '@/components/terms';
import { ShopRatingBadge } from '@/components/shop-rating';
import { ratingsFor } from '@/lib/public-data';
import { withRole } from '@/lib/db';
import { formatLongDay, money } from '@/lib/time';
import { acceptAgreement, choosePaymentMethod, postFreeNow } from '../actions';
import { PaymentMethodChoice } from '@/components/payment-method-choice';
import { portalCounts } from '@/lib/portal-data';
import { getPortalContext } from '@/lib/shop';
import { KIND_LABEL, messagesForShop } from '@/lib/shop-messages';

export const metadata = { title: 'Overview · Squeeze-In' };

export default async function OverviewPage() {
  const { user, shop } = await getPortalContext();
  if (!shop) return null;
  const unreadMsgs = (await messagesForShop(user.id, shop.id)).messages.filter((m) => !m.read_at);

  const counts = await withRole('app_authenticated', user.id, async (db) => {
    const { rows } = await db.query<{ jobs: number; blocks: number; completed: number; unmarked: number; today: number; featured_cents: number }>(
      `select
         (select count(*)::int from public.bookings
           where shop_id = $1 and status = 'completed'
             and start_at >= date_trunc('month', now() at time zone (select z.time_zone from public.shops z where z.id = $1)) at time zone (select z.time_zone from public.shops z where z.id = $1)) as completed,
         (select count(*)::int from public.bookings
           where shop_id = $1 and status = 'confirmed' and start_at <= now()
             and start_at >= date_trunc('month', now() at time zone (select z.time_zone from public.shops z where z.id = $1)) at time zone (select z.time_zone from public.shops z where z.id = $1)) as unmarked,
         (select count(*)::int from public.bookings
           where shop_id = $1 and status = 'confirmed'
             and (start_at at time zone (select z.time_zone from public.shops z where z.id = $1))::date = (now() at time zone (select z.time_zone from public.shops z where z.id = $1))::date) as today,
         (select count(*)::int from public.jobs where shop_id = $1 and active) as jobs,
         coalesce((select price_cents from public.featured_slots where shop_id = $1 and status = 'approved'
             and month = date_trunc('month', now() at time zone (select z.time_zone from public.shops z where z.id = $1))::date), 0)::int as featured_cents,
         (select count(*)::int from public.availability_blocks
           where shop_id = $1
             and (repeat_weekly or date >= (now() at time zone (select z.time_zone from public.shops z where z.id = $1))::date)) as blocks`,
      [shop.id],
    );
    return rows[0];
  });

  const live = await portalCounts(user.id, shop.id);
  const rating = shop.status === 'active' ? (await ratingsFor([shop.id])).get(shop.id) : undefined;

  const steps = [
    { done: true, label: 'Create your shop profile', href: '/shop/profile' },
    { done: counts.jobs > 0, label: 'Add the jobs you take, with how long each takes', href: '/shop/jobs' },
    { done: counts.blocks > 0, label: 'Post open time blocks', href: '/shop/availability' },
  ];

  return (
    <div className="space-y-6">
      <h1 className="text-3xl">Overview</h1>
      {!shop.agreement_accepted_at && (
        <section className="card space-y-3 border-amber-400">
          <h2 className="font-semibold">Approve the service agreement</h2>
          <p className="text-sm text-slate-600">
            Squeeze-In can&apos;t make your shop live until the owner approves the service agreement.
          </p>
          <AgreementText boxed />
          {shop.role === 'owner' ? (
            <ActionForm action={acceptAgreement} submitLabel="I approve the service agreement" pendingLabel="Saving…">
              <TermsNotice who="shop" action="I approve the service agreement" />
            </ActionForm>
          ) : (
            <p className="text-sm font-medium">Ask the shop owner to log in and approve it.</p>
          )}
        </section>
      )}
      {shop.agreement_accepted_at && shop.agreement_version !== AGREEMENT_VERSION && (
        <section className="card space-y-3 border-amber-400">
          <h2 className="font-semibold">We&apos;ve updated the service agreement</h2>
          <p className="text-sm text-slate-700">
            <strong>What changed:</strong> you choose how you pay your monthly invoice: Interac e-Transfer to
            info@drivexcanada.com (no fee) or credit card (a 3% card fee is added; we charge the card you keep on file with
            Square, or send a payment link). Your method stays the same unless you ask us to change it. Invoices can be
            downloaded each month from Monthly totals. Also: accepted bookings not marked by 10pm on the day are marked
            Completed automatically (you can change one to No-show within 3 days).
          </p>
          <details>
            <summary className="cursor-pointer text-sm underline">Read the full agreement</summary>
            <div className="mt-2"><AgreementText boxed /></div>
          </details>
          {shop.role === 'owner' ? (
            <ActionForm action={acceptAgreement} submitLabel="I approve the updated agreement" pendingLabel="Saving…">
              <TermsNotice who="shop" action="I approve the updated agreement" />
            </ActionForm>
          ) : (
            <p className="text-sm font-medium">Ask the shop owner to log in and approve it.</p>
          )}
        </section>
      )}
      {unreadMsgs.length > 0 && (
        <Link href={`/shop/messages#m-${unreadMsgs[0].id}`} className="block rounded-lg border-2 border-brand bg-brand-tint px-4 py-3 hover:bg-white">
          <span className="text-xs font-semibold uppercase tracking-wide text-brand-dark">
            {KIND_LABEL[unreadMsgs[0].kind]} from Squeeze-In{unreadMsgs.length > 1 ? ` · ${unreadMsgs.length} new messages` : ''}
          </span>
          <span className="block font-semibold">{unreadMsgs[0].title}</span>
          <span className="block text-sm text-slate-700">{unreadMsgs[0].body.length > 160 ? `${unreadMsgs[0].body.slice(0, 160)}…` : unreadMsgs[0].body}</span>
          <span className="mt-1 block text-sm font-semibold underline">Read and reply →</span>
        </Link>
      )}
      {!shop.payment_method && shop.role === 'owner' && (
        <section className="card space-y-3 border-brand">
          <h2 className="font-semibold">How will you pay your monthly invoice?</h2>
          <ActionForm action={choosePaymentMethod} submitLabel="Save payment method" pendingLabel="Saving…" className="space-y-3">
            <PaymentMethodChoice />
            <p className="hint">This stays your payment method unless you ask us to change it.</p>
          </ActionForm>
        </section>
      )}
      {live.pending > 0 && (
        <Link href="/shop/requests" className="block rounded-lg bg-red-600 px-4 py-3 font-semibold text-white">
          {live.pending} new {live.pending === 1 ? 'request' : 'requests'} waiting for an answer →
        </Link>
      )}
      <section className="card space-y-3 border-brand">
        <h2 className="font-display text-xl uppercase tracking-wide">Bay free right now?</h2>
        <p className="text-sm text-slate-600">
          Open time for today in one tap. Drivers see it straight away, and anyone on the waitlist for this kind of job gets a text.
        </p>
        <ActionForm action={postFreeNow} submitLabel="Post it: we're free now" pendingLabel="Posting…">
          <div className="flex flex-wrap gap-3">
            <label className="block">
              <span className="label">For</span>
              <select className="input" name="hours" defaultValue="2">
                <option value="1">1 hour</option><option value="2">2 hours</option>
                <option value="3">3 hours</option><option value="4">4 hours</option>
              </select>
            </label>
            <label className="block">
              <span className="label">Bays</span>
              <select className="input" name="bays" defaultValue="1">
                {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          </div>
        </ActionForm>
      </section>
      <section className="grid gap-3 sm:grid-cols-2">
        <Link href="/shop/billing" className="card hover:border-slate-400">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">This month so far</p>
          <p className="text-3xl font-bold">{money(counts.completed * 499 + counts.featured_cents)}</p>
          <p className="text-sm text-slate-600">
            {counts.completed} completed visit{counts.completed === 1 ? '' : 's'} × $4.99
            {counts.featured_cents > 0 && <> + featured {money(counts.featured_cents)}</>}. Invoiced early next month, due 7 days after the invoice date.
            {counts.unmarked > 0 && <span className="font-semibold text-amber-700"> {counts.unmarked} still to mark.</span>}
          </p>
        </Link>
        <Link href="/shop/bookings" className="card hover:border-slate-400">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Today</p>
          <p className="text-3xl font-bold">{counts.today}</p>
          <p className="text-sm text-slate-600">confirmed booking{counts.today === 1 ? '' : 's'}. Text drivers when their car is ready from Bookings.</p>
        </Link>
      </section>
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
      <section className="card space-y-2">
        <h2 className="font-semibold">Your reliability rating</h2>
        {rating ? <ShopRatingBadge r={rating} detail /> : (
          <p className="text-sm text-slate-600">Your rating starts once your shop is live.</p>
        )}
        <p className="text-xs text-slate-500">
          Drivers see this on your listing and can sort by it. It goes up when you accept requests in time and
          keep the appointments you accept, and when you mark them honestly. Driver no-shows don&apos;t count against you.
        </p>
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
      {shop.agreement_accepted_at && (
        <p className="text-sm text-slate-600">
          <Link className="underline" href="/agreement">Service agreement</Link> approved{' '}
          {formatLongDay(shop.agreement_accepted_at, shop.time_zone)} (version {shop.agreement_version}).
        </p>
      )}
    </div>
  );
}
