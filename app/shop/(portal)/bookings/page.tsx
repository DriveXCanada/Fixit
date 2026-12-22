import { ActionForm } from '@/components/action-form';
import { BookingTools } from '@/components/booking-tools';
import { formatPhone } from '@/lib/format';
import { driverTextsFor, inbox, updatesFor, vehicleText, type InboxRow } from '@/lib/portal-data';
import { getPortalContext } from '@/lib/shop';
import { bookingWhenShort, formatDateTime, formatTime } from '@/lib/time';
import { markOutcome } from '../../actions';

export const metadata = { title: 'Bookings · Squeeze-In' };

const STATUS: Record<string, string> = {
  completed: 'Completed', no_show: 'No-show', declined: 'Declined', expired: 'Expired',
  cancelled: 'Cancelled', confirmed: 'Confirmed', pending: 'Pending',
};

function Flags({ r }: { r: InboxRow }) {
  return (
    <>
      {r.call_first && r.contact_visible && (
        <p className="rounded-md bg-amber-50 px-3 py-1.5 text-sm font-medium text-amber-900">
          📞 Driver asked for a call before the visit: <a className="underline" href={`tel:${r.customer_phone}`}>{formatPhone(r.customer_phone)}</a>
        </p>
      )}
      {r.rebooked_from && <p className="text-xs font-semibold uppercase tracking-wide text-brand-dark">Booked from a time you suggested</p>}
    </>
  );
}

function Contact({ r }: { r: InboxRow }) {
  if (!r.contact_visible) return <p className="text-sm text-slate-500">Driver details hidden</p>;
  return (
    <p className="text-sm">
      <span className="font-medium">{r.customer_name}</span>
      {' · '}
      <a className="underline" href={`tel:${r.customer_phone}`}>{formatPhone(r.customer_phone)}</a>
      {r.customer_email && <>{' · '}<a className="underline" href={`mailto:${r.customer_email}`}>{r.customer_email}</a></>}
    </p>
  );
}

export default async function BookingsPage({ searchParams }: { searchParams: Promise<{ accepted?: string }> }) {
  const { accepted } = await searchParams;
  const { user, shop } = await getPortalContext();
  if (!shop) return null;
  const [needs, upcoming, history] = await Promise.all([
    inbox(user.id, shop.id, 'needs_outcome', 'start_at'),
    inbox(user.id, shop.id, "status = 'confirmed' and not needs_outcome", 'start_at'),
    inbox(user.id, shop.id,
      "status in ('completed','no_show','declined','expired','cancelled') and start_at > now() - interval '60 days'",
      'start_at desc'),
  ]);
  const activeIds = [...needs, ...upcoming].map((r) => r.id);
  const [updates, texts] = await Promise.all([updatesFor(user.id, activeIds), driverTextsFor(user.id, activeIds)]);

  return (
    <div className="space-y-8">
      <h1 className="text-3xl">Bookings</h1>
      {accepted && (
        <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-green-900">
          Accepted. The driver has been texted a confirmation. Their contact details are below.
        </p>
      )}

      {needs.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-semibold">In the shop now, or to mark</h2>
          <p className="text-sm text-slate-600">
            Text the driver when their car is ready, send updates or photos, then mark each one. Completed bookings are
            billed $4.99. No-shows are not billed. Anything not marked by 10pm is marked completed automatically
            (you can still change it to no-show for 3 days).
          </p>
          {needs.map((r) => (
            <article key={r.id} data-booking={r.id} className="card space-y-2 border-blue-200">
              <p className="font-semibold">{r.is_dropoff && <span className="mr-1.5 rounded bg-brand px-1.5 py-0.5 text-xs font-bold uppercase text-ink">Drop-off</span>}{r.job_name} · {bookingWhenShort(r)}</p>
              <p className="text-sm text-slate-600">{vehicleText(r)}{r.problem ? ` · ${r.problem}` : ''}</p>
              <Contact r={r} />
              <Flags r={r} />
              <BookingTools r={r} updates={updates.get(r.id) ?? []} texts={texts.get(r.id) ?? []} />
              <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
                <span className="text-sm font-semibold">Did it happen?</span>
                <ActionForm action={markOutcome.bind(null, r.id, 'completed')} submitLabel="Completed" className="space-y-2" />
                <ActionForm action={markOutcome.bind(null, r.id, 'no_show')} submitLabel="No-show"
                            variant="secondary" className="space-y-2" />
              </div>
            </article>
          ))}
        </section>
      )}

      <section className="space-y-3">
        <h2 className="font-semibold">Upcoming</h2>
        {upcoming.length === 0 && <p className="text-sm text-slate-600">No upcoming bookings.</p>}
        {upcoming.map((r) => (
          <article key={r.id} data-booking={r.id} className={`card space-y-1 ${r.id === accepted ? 'border-green-400 ring-2 ring-green-200' : ''}`}>
            <p className="font-semibold">{r.is_dropoff && <span className="mr-1.5 rounded bg-brand px-1.5 py-0.5 text-xs font-bold uppercase text-ink">Drop-off</span>}{r.is_dropoff ? bookingWhenShort(r) : `${formatDateTime(r.start_at)}–${formatTime(r.end_at)}`} · {r.job_name}</p>
            <p className="text-sm text-slate-600">{vehicleText(r)}{r.problem ? ` · ${r.problem}` : ''}</p>
            <Contact r={r} />
            <Flags r={r} />
            <BookingTools r={r} updates={updates.get(r.id) ?? []} texts={texts.get(r.id) ?? []} />
          </article>
        ))}
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold">Last 60 days</h2>
        {history.length === 0 && <p className="text-sm text-slate-600">Nothing yet.</p>}
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {history.map((r) => (
            <li key={r.id} data-booking={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
              <span>{r.is_dropoff ? 'Drop-off ' : ''}{formatDateTime(r.start_at)} · {r.job_name}{r.contact_visible ? ` · ${r.customer_name}` : ''}
                {r.cancel_reason && <span className="block text-xs text-slate-500">Your note: &ldquo;{r.cancel_reason}&rdquo;</span>}</span>
              <span className="flex flex-wrap items-center gap-2">
                {r.status === 'completed' && r.auto_completed_at && Date.now() - new Date(r.auto_completed_at).getTime() < 3 * 86400000 && (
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
