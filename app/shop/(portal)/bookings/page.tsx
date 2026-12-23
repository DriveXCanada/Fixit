import { ActionForm } from '@/components/action-form';
import { BookingCard } from '@/components/booking-card';
import { driverTextsFor, inbox, updatesFor, type InboxRow } from '@/lib/portal-data';
import { getPortalContext } from '@/lib/shop';
import { addDays, formatDateTime, formatLongDay, ymd } from '@/lib/time';
import { markOutcome } from '../../actions';

export const metadata = { title: 'Bookings · Squeeze-In' };

const STATUS: Record<string, string> = {
  completed: 'Completed', no_show: 'No-show', declined: 'Declined', expired: 'Expired',
  cancelled: 'Cancelled', confirmed: 'Confirmed', pending: 'Pending',
};

function Section({ title, hint, count, children }: { title: string; hint?: string; count: number; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="font-display text-xl uppercase tracking-wide">
          {title} <span className="ml-1 rounded-full bg-slate-200 px-2 py-0.5 align-middle font-sans text-sm font-semibold normal-case text-slate-700">{count}</span>
        </h2>
        {hint && <p className="text-sm text-slate-600">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

export default async function BookingsPage({ searchParams }: { searchParams: Promise<{ accepted?: string }> }) {
  const { accepted } = await searchParams;
  const { user, shop } = await getPortalContext();
  if (!shop) return null;
  const [active, history] = await Promise.all([
    inbox(user.id, shop.id, "status = 'confirmed'", 'start_at'),
    inbox(user.id, shop.id,
      "status in ('completed','no_show','declined','expired','cancelled') and start_at > now() - interval '60 days'",
      'start_at desc'),
  ]);
  const ids = active.map((r) => r.id);
  const [updates, texts] = await Promise.all([updatesFor(user.id, ids), driverTextsFor(user.id, ids)]);

  const today = ymd(new Date(), shop.time_zone);
  const inShop = active.filter((r) => r.checked_in_at);
  const todays = active.filter((r) => !r.checked_in_at && ymd(r.start_at, shop.time_zone) === today);
  const overdue = active.filter((r) => !r.checked_in_at && ymd(r.start_at, shop.time_zone) < today);
  const later = active.filter((r) => !r.checked_in_at && ymd(r.start_at, shop.time_zone) > today);
  const byDay = new Map<string, InboxRow[]>();
  for (const r of later) byDay.set(ymd(r.start_at, shop.time_zone), [...(byDay.get(ymd(r.start_at, shop.time_zone)) ?? []), r]);
  const dayLabel = (d: string) =>
    `${d === addDays(today, 1) ? 'Tomorrow · ' : ''}${formatLongDay(`${d}T12:00:00Z`)}`;
  const card = (r: InboxRow, showDate = false) => (
    <BookingCard key={r.id} r={r} updates={updates.get(r.id) ?? []} texts={texts.get(r.id) ?? []}
                 highlight={r.id === accepted} showDate={showDate} />
  );

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-3xl">Bookings</h1>
        <p className="text-sm text-slate-600">
          When a car arrives (even a day or two early) tap <strong>Car&apos;s here: begin</strong>. When it&apos;s finished,
          tap <strong>Done</strong> and the driver gets a text. Time changes, updates and cancelling are under{' '}
          <strong>More options</strong> on each booking. Anything not marked by 10pm is marked completed automatically.
        </p>
      </div>
      {accepted && (
        <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-green-900">
          Accepted. The driver has been texted a confirmation. Their contact details are below.
        </p>
      )}

      <Section title="In the shop" count={inShop.length} hint="Cars you've checked in. Tap Done when each one is finished.">
        {inShop.length === 0
          ? <p className="text-sm text-slate-500">No cars checked in right now.</p>
          : inShop.map((r) => card(r, ymd(r.start_at, shop.time_zone) !== today))}
      </Section>

      {overdue.length > 0 && (
        <Section title="Still to mark" count={overdue.length}
                 hint="Earlier bookings nobody marked. Mark each as done or no-show; otherwise they're marked completed automatically.">
          {overdue.map((r) => card(r, true))}
        </Section>
      )}

      <Section title="Today" count={todays.length}>
        {todays.length === 0
          ? <p className="text-sm text-slate-500">Nothing else booked for today.</p>
          : todays.map((r) => card(r))}
      </Section>

      <Section title="Coming up" count={later.length}>
        {later.length === 0 && <p className="text-sm text-slate-500">No upcoming bookings.</p>}
        {[...byDay.entries()].map(([d, rows]) => (
          <div key={d} className="space-y-3">
            <h3 className="sticky top-0 z-10 -mx-1 bg-slate-50/95 px-1 py-1 text-sm font-semibold uppercase tracking-wide text-slate-600">{dayLabel(d)}</h3>
            {rows.map((r) => card(r))}
          </div>
        ))}
      </Section>

      <section className="space-y-2">
        <h2 className="font-semibold">Last 60 days</h2>
        {history.length === 0 && <p className="text-sm text-slate-600">Nothing yet.</p>}
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {history.map((r) => (
            <li key={r.id} data-booking={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
              <span>{r.is_dropoff ? 'Drop-off ' : ''}{formatDateTime(r.start_at, shop.time_zone)} · {r.job_name}{r.contact_visible ? ` · ${r.customer_name}` : ''}
                {r.cancel_reason && <span className="block text-xs text-slate-500">Your note: &ldquo;{r.cancel_reason}&rdquo;</span>}</span>
              <span className="flex flex-wrap items-center gap-2">
                {r.status === 'completed' && r.auto_completed_at && !r.checked_in_at && Date.now() - new Date(r.auto_completed_at).getTime() < 3 * 86400000 && (
                  <ActionForm action={markOutcome.bind(null, r.id, 'no_show')} submitLabel="Change to no-show"
                              variant="secondary" pendingLabel="…" className="space-y-1" />
                )}
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                  r.status === 'completed' ? 'bg-green-100 text-green-800'
                  : r.status === 'no_show' ? 'bg-red-100 text-red-800' : 'bg-slate-100 text-slate-700'}`}>
                  {r.status === 'cancelled' && r.cancelled_by === 'driver' ? 'Cancelled by driver'
                    : r.status === 'cancelled' && r.cancelled_by === 'shop' ? 'Cancelled by you'
                    : r.status === 'completed' && r.auto_completed_at ? 'Completed (auto, 10pm)'
                    : STATUS[r.status] ?? r.status}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
