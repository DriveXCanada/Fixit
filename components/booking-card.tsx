import { ActionForm } from '@/components/action-form';
import { formatPhone } from '@/lib/format';
import type { DriverText, InboxRow, ShopUpdate } from '@/lib/portal-data';
import { vehicleText } from '@/lib/portal-data';
import { salesTax, withTax } from '@/lib/tax';
import { addDays, bookingWhenShort, clock24, dropoffText, formatDay, formatTime, formatWhen, money, ymd } from '@/lib/time';
import {
  cancelBookingByShop, checkInBooking, finishBooking, markOutcome, proposeNewTime, sendUpdate, withdrawTimeChange,
} from '@/app/shop/actions';


/** "9am–10am" or "Drop off 7:30–9am, ready by 5pm" */
export function slotText(r: InboxRow): string {
  return r.is_dropoff && r.dropoff_until ? dropoffText(r.start_at, r.dropoff_until, r.end_at, r.time_zone) : `${formatTime(r.start_at, r.time_zone)}–${formatTime(r.end_at, r.time_zone)}`;
}

function Chip({ r }: { r: InboxRow }) {
  const now = new Date();
  const [text, cls] =
    r.ready_at ? ['✓ Ready for pickup', 'bg-green-100 text-green-800']
    : r.checked_in_at ? [`🔧 In the shop since ${formatWhen(r.checked_in_at, r.time_zone)}`, 'bg-blue-100 text-blue-800']
    : r.change_id ? ['⏳ Waiting on the driver', 'bg-amber-100 text-amber-800']
    : new Date(r.start_at) <= now ? ['Not checked in yet', 'bg-amber-100 text-amber-800']
    : ymd(r.start_at, r.time_zone) === ymd(new Date(), r.time_zone) ? ['Today', 'bg-brand-tint text-brand-dark']
    : ['Booked', 'bg-slate-100 text-slate-700'];
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${cls}`}>{text}</span>;
}

/** One accepted booking, with the next step as the main button and everything else under "More options". */
export function BookingCard({ r, updates, texts = [], highlight = false, showDate = false }: {
  r: InboxRow; updates: ShopUpdate[]; texts?: DriverText[]; highlight?: boolean; showDate?: boolean;
}) {
  const now = new Date();
  const started = new Date(r.start_at) <= now;
  const notStarted = new Date(r.dropoff_until ?? r.start_at) > now;
  const checkedIn = !!r.checked_in_at;
  const canCheckIn = ymd(r.start_at, r.time_zone) <= addDays(ymd(new Date(), r.time_zone), 3);
  const canFinish = checkedIn || r.is_today_or_past;

  return (
    <article data-booking={r.id}
             className={`card space-y-3 ${checkedIn ? 'border-blue-300' : ''} ${highlight ? 'border-green-400 ring-2 ring-green-200' : ''}`}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-lg font-semibold leading-snug">
            {r.is_dropoff && <span className="mr-1.5 rounded bg-brand px-1.5 py-0.5 align-middle text-xs font-bold uppercase text-ink">Drop-off</span>}
            {showDate && <span>{formatDay(r.start_at, r.time_zone)} · </span>}{slotText(r)}
          </p>
          <p className="text-sm text-slate-700">{r.job_name} · {vehicleText(r)}</p>
        </div>
        <Chip r={r} />
      </header>

      {r.problem && <p className="text-sm text-slate-600">&ldquo;{r.problem}&rdquo;</p>}

      {r.contact_visible && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{r.customer_name}</span>
          <a className="btn btn-secondary min-h-9 px-3 py-1 text-sm" href={`tel:${r.customer_phone}`}>📞 Call</a>
          <a className="btn btn-secondary min-h-9 px-3 py-1 text-sm" href={`sms:${r.customer_phone}`}>💬 Text</a>
          <span className="text-slate-500">{formatPhone(r.customer_phone)}</span>
        </div>
      )}

      {r.call_first && <p className="rounded-md bg-amber-50 px-3 py-1.5 text-sm font-medium text-amber-900">📞 Driver asked for a call before the visit</p>}
      {r.rebooked_from && <p className="text-xs font-semibold uppercase tracking-wide text-brand-dark">Booked from a time you suggested</p>}

      {r.change_id && r.change_start_at && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span>You asked to move this to <strong>{bookingWhenShort({ is_dropoff: r.is_dropoff, start_at: r.change_start_at, end_at: r.change_end_at!, dropoff_until: null, time_zone: r.time_zone })}</strong>.
            Until the driver accepts, the time above stands.</span>
          <ActionForm action={withdrawTimeChange.bind(null, r.change_id)} submitLabel="Withdraw" variant="secondary" pendingLabel="…" className="space-y-1" />
        </div>
      )}

      {texts.length > 0 && (
        <div className="space-y-1 rounded-md border border-brand/40 bg-brand-tint px-3 py-2 text-sm">
          <p className="font-semibold">💬 The driver texted Squeeze-In</p>
          <ul className="space-y-1">
            {texts.map((t) => <li key={t.id}><span className="text-slate-500">{formatWhen(t.created_at, r.time_zone)}:</span> &ldquo;{t.body}&rdquo;</li>)}
          </ul>
        </div>
      )}

      {updates.length > 0 && (
        <ul className="space-y-2">
          {updates.map((u) => (
            <li key={u.id} className="rounded-md bg-slate-50 px-3 py-2 text-sm">
              <p><span className="text-slate-500">{formatWhen(u.created_at, r.time_zone)} · You sent:</span> {u.message}</p>
              {u.photo_ids.length > 0 && (
                <div className="mt-2 flex gap-2">
                  {u.photo_ids.map((id) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={id} src={`/api/photo/${id}`} alt="" className="h-14 w-20 rounded border border-slate-200 object-cover" />
                  ))}
                </div>
              )}
              {u.price_cents != null && <p className="mt-1">Extra: {money(u.price_cents)} + {salesTax(r.province).label} ({money(withTax(u.price_cents, r.province))} incl. {salesTax(r.province).label}, as the driver sees it)</p>}
              {u.needs_approval && (
                <p className={`mt-1 font-semibold ${u.response === 'approved' ? 'text-green-700' : u.response === 'declined' ? 'text-red-700' : 'text-amber-700'}`}>
                  {u.response === 'approved' ? `✓ Driver approved at ${formatWhen(u.responded_at!, r.time_zone)}`
                    : u.response === 'declined' ? `✗ Driver said no at ${formatWhen(u.responded_at!, r.time_zone)}`
                    : 'Waiting for the driver to answer…'}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* The next step */}
      <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
        {!checkedIn && canCheckIn && (
          <ActionForm action={checkInBooking.bind(null, r.id, false)} submitLabel="🔧 Car's here: begin" pendingLabel="Saving…" className="space-y-1" />
        )}
        {canFinish && (
          <ActionForm action={finishBooking.bind(null, r.id)}
                      submitLabel={r.ready_at ? '✓ Mark completed' : "✓ Done: text the driver it's ready"}
                      variant={checkedIn ? 'primary' : 'secondary'} pendingLabel="Saving…" className="space-y-1" />
        )}
        {started && !checkedIn && (
          <ActionForm action={markOutcome.bind(null, r.id, 'no_show')} submitLabel="No-show" variant="secondary" pendingLabel="…" className="space-y-1" />
        )}
        {!checkedIn && !canCheckIn && <span className="text-sm text-slate-500">You can check the car in from 3 days before.</span>}
      </div>

      <details className="group rounded-md border border-slate-200">
        <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
          More options: change time, send update, cancel
          <span className="text-slate-400 transition group-open:rotate-180">▾</span>
        </summary>
        <div className="space-y-4 border-t border-slate-200 px-3 py-3">
          {notStarted && !checkedIn && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">Change the time</h3>
              <ActionForm action={proposeNewTime.bind(null, r.id)} submitLabel="Save new time" pendingLabel="Saving…" className="space-y-3">
                <fieldset className="space-y-1 text-sm">
                  <label className="flex items-start gap-2">
                    <input type="radio" name="mode" value="now" defaultChecked className="mt-1 h-4 w-4" />
                    <span><strong>The driver asked for this</strong> (called or came in): change it now and text them the new time.</span>
                  </label>
                  <label className="flex items-start gap-2">
                    <input type="radio" name="mode" value="ask" className="mt-1 h-4 w-4" />
                    <span><strong>Ask the driver first:</strong> they get a text to accept (or reply YES / NO). Nothing changes until they accept.</span>
                  </label>
                </fieldset>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="label">{r.is_dropoff ? 'New drop-off day' : 'New date'}</span>
                    <input className="input" type="date" name="date" min={ymd(new Date(), r.time_zone)} defaultValue={ymd(r.start_at, r.time_zone)} required />
                  </label>
                  {!r.is_dropoff && (
                    <label className="block">
                      <span className="label">New start time</span>
                      <input className="input" type="time" name="time" step={300} defaultValue={clock24(r.start_at, r.time_zone)} required />
                    </label>
                  )}
                </div>
                <label className="block">
                  <span className="label">Note <span className="font-normal text-slate-500">(optional, included in the text)</span></span>
                  <input className="input" name="note" maxLength={300} placeholder="e.g. Your part arrives Thursday" />
                </label>
              </ActionForm>
            </section>
          )}

          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Send the driver an update or photos</h3>
            <ActionForm action={sendUpdate.bind(null, r.id)} submitLabel="Send to driver" pendingLabel="Sending…" resetOnSuccess className="space-y-3">
              <textarea className="input" name="message" rows={3} maxLength={1000} required aria-label="Message"
                        placeholder="e.g. Your front pads are down to 2mm and the rotors are scored. See photos." />
              <label className="block">
                <span className="label">Photos <span className="font-normal text-slate-500">(optional, up to 6)</span></span>
                <input className="input" name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple capture="environment" />
                <span className="hint">Photos may be used in Squeeze-In marketing with plates and people blurred (see the Terms).</span>
              </label>
              <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
                <label className="block">
                  <span className="label">Extra cost before tax <span className="font-normal text-slate-500">(optional)</span></span>
                  <span className="relative block">
                    <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-500">$</span>
                    <input className="input pl-7" name="price" inputMode="decimal" placeholder="180.00" />
                  </span>
                </label>
                <label className="flex items-center gap-2 pb-2 text-sm">
                  <input type="checkbox" name="needs_approval" className="h-4 w-4" />
                  Ask the driver to approve before we go ahead
                </label>
              </div>
            </ActionForm>
          </section>

          {checkedIn && (
            <section className="flex flex-wrap items-center gap-2">
              <span className="text-sm">Checked in by mistake?</span>
              <ActionForm action={checkInBooking.bind(null, r.id, true)} submitLabel="Undo check-in" variant="secondary" pendingLabel="…" className="space-y-1" />
            </section>
          )}

          {!checkedIn && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-red-700">Cancel this booking</h3>
              <ActionForm action={cancelBookingByShop.bind(null, r.id)} submitLabel="Cancel and text the driver" variant="danger" pendingLabel="Cancelling…" className="space-y-2">
                <input className="input" name="reason" maxLength={300} required aria-label="Reason (sent to the driver)"
                       placeholder="Reason, sent to the driver (e.g. Our hoist is down today, sorry)" />
                <p className="text-xs text-slate-500">Cancelled bookings aren&apos;t billed. After cancelling you won&apos;t see the driver&apos;s details.</p>
              </ActionForm>
            </section>
          )}
        </div>
      </details>
    </article>
  );
}
