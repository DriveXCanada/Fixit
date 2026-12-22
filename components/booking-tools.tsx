import { ActionForm } from '@/components/action-form';
import type { DriverText, InboxRow, ShopUpdate } from '@/lib/portal-data';
import { bookingWhenShort, formatDateTime, formatWhen, money, withHst, ymd } from '@/lib/time';
import { cancelBookingByShop, finishBooking, markReady, proposeNewTime, sendUpdate, withdrawTimeChange } from '@/app/shop/actions';

/** Shop tools on an accepted booking: "car's ready", and updates with photos / approval. */
export function BookingTools({ r, updates, texts = [] }: { r: InboxRow; updates: ShopUpdate[]; texts?: DriverText[] }) {
  const today = r.is_today_or_past;
  const notStarted = new Date(r.dropoff_until ?? r.start_at) > new Date();
  const halifaxTime = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Halifax', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return (
    <div className="space-y-3 border-t border-slate-200 pt-3">
      {texts.length > 0 && (
        <div className="space-y-2 rounded-md border border-brand/40 bg-brand-tint px-3 py-2 text-sm">
          <p className="font-semibold">💬 The driver texted Squeeze-In about this booking</p>
          <ul className="space-y-1">
            {texts.map((t) => (
              <li key={t.id}><span className="text-slate-500">{formatDateTime(t.created_at)}:</span> &ldquo;{t.body}&rdquo;</li>
            ))}
          </ul>
          {r.customer_phone && (
            <p className="text-slate-600">
              Reply from your phone: <a className="font-semibold underline" href={`sms:${r.customer_phone}`}>text</a> or{' '}
              <a className="font-semibold underline" href={`tel:${r.customer_phone}`}>call</a> the driver.
            </p>
          )}
        </div>
      )}
      {updates.length > 0 && (
        <ul className="space-y-2">
          {updates.map((u) => (
            <li key={u.id} className="rounded-md bg-slate-50 px-3 py-2 text-sm">
              <p><span className="text-slate-500">{formatWhen(u.created_at)} · You sent:</span> {u.message}</p>
              {u.photo_ids.length > 0 && (
                <div className="mt-2 flex gap-2">
                  {u.photo_ids.map((id) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={id} src={`/api/photo/${id}`} alt="" className="h-14 w-20 rounded border border-slate-200 object-cover" />
                  ))}
                </div>
              )}
              {u.price_cents != null && <p className="mt-1">Extra: {money(u.price_cents)} + HST ({money(withHst(u.price_cents))} incl. HST, as the driver sees it)</p>}
              {u.needs_approval && (
                <p className={`mt-1 font-semibold ${u.response === 'approved' ? 'text-green-700' : u.response === 'declined' ? 'text-red-700' : 'text-amber-700'}`}>
                  {u.response === 'approved' ? `✓ Driver approved at ${formatWhen(u.responded_at!)}`
                    : u.response === 'declined' ? `✗ Driver said no at ${formatWhen(u.responded_at!)}`
                    : 'Waiting for the driver to answer…'}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {r.change_id && r.change_start_at && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span>⏳ You asked to move this to <strong>{bookingWhenShort({ is_dropoff: r.is_dropoff, start_at: r.change_start_at, end_at: r.change_end_at!, dropoff_until: null })}</strong>. Waiting for the driver; until they accept, the original time stands.</span>
          <ActionForm action={withdrawTimeChange.bind(null, r.change_id)} submitLabel="Withdraw" variant="secondary" pendingLabel="…" className="space-y-1" />
        </div>
      )}
      <div className="flex flex-wrap items-start gap-2">
        {r.ready_at ? (
          <p className="rounded-md bg-green-50 px-3 py-2 text-sm font-semibold text-green-800">✓ Driver told it&apos;s ready ({formatWhen(r.ready_at)})</p>
        ) : today ? (
          <ActionForm action={markReady.bind(null, r.id)} submitLabel="Car's ready: text the driver"
                      variant="secondary" pendingLabel="Texting…" className="space-y-2" />
        ) : null}
        {today && !r.needs_outcome && (
          <ActionForm action={finishBooking.bind(null, r.id)}
                      submitLabel={r.ready_at ? '✓ Done: mark completed' : "✓ Done: mark completed & text the driver"}
                      pendingLabel="Saving…" className="space-y-2" />
        )}
      </div>
      {notStarted && (
        <div className="flex flex-wrap gap-2">
          <details className="group">
            <summary className="btn btn-secondary inline-flex cursor-pointer list-none text-sm [&::-webkit-details-marker]:hidden">
              {r.change_id ? 'Suggest a different time' : 'Change the time'}
            </summary>
            <ActionForm action={proposeNewTime.bind(null, r.id)} submitLabel="Ask the driver" pendingLabel="Sending…" className="mt-3 space-y-3">
              <p className="text-sm text-slate-600">
                The driver gets a text and can accept (link or reply YES) or keep their time (reply NO). Nothing changes until they accept.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="label">{r.is_dropoff ? 'New drop-off day' : 'New date'}</span>
                  <input className="input" type="date" name="date" min={ymd()} defaultValue={ymd(r.start_at)} required />
                </label>
                {!r.is_dropoff && (
                  <label className="block">
                    <span className="label">New start time</span>
                    <input className="input" type="time" name="time" step={900} defaultValue={halifaxTime.format(new Date(r.start_at))} required />
                  </label>
                )}
              </div>
              <label className="block">
                <span className="label">Note to the driver <span className="font-normal text-slate-500">(optional)</span></span>
                <input className="input" name="note" maxLength={300} placeholder="e.g. Your part arrives Thursday" />
              </label>
            </ActionForm>
          </details>
          <details className="group">
            <summary className="btn btn-secondary inline-flex cursor-pointer list-none text-sm text-red-700 [&::-webkit-details-marker]:hidden">
              Cancel booking
            </summary>
            <ActionForm action={cancelBookingByShop.bind(null, r.id)} submitLabel="Cancel and text the driver" pendingLabel="Cancelling…" className="mt-3 space-y-3">
              <label className="block">
                <span className="label">Why? (sent to the driver)</span>
                <input className="input" name="reason" maxLength={300} required placeholder="e.g. Our hoist is down today, sorry" />
              </label>
              <p className="text-xs text-slate-500">Cancelled bookings aren&apos;t billed. Once cancelled you won&apos;t see the driver&apos;s details any more.</p>
            </ActionForm>
          </details>
        </div>
      )}
      <details className="group">
        <summary className="btn btn-secondary inline-flex cursor-pointer list-none text-sm [&::-webkit-details-marker]:hidden">
          Send the driver an update or photos
        </summary>
        <ActionForm action={sendUpdate.bind(null, r.id)} submitLabel="Send to driver" pendingLabel="Sending…"
                    resetOnSuccess className="mt-3 space-y-3">
          <label className="block">
            <span className="label">Message</span>
            <textarea className="input" name="message" rows={3} maxLength={1000} required
                      placeholder="e.g. Your front pads are down to 2mm and the rotors are scored. See photos." />
          </label>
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
      </details>
    </div>
  );
}
