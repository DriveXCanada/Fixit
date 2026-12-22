import { ActionForm } from '@/components/action-form';
import type { DriverText, InboxRow, ShopUpdate } from '@/lib/portal-data';
import { formatDateTime, formatTime, money, withHst } from '@/lib/time';
import { markReady, sendUpdate } from '@/app/shop/actions';

/** Shop tools on an accepted booking: "car's ready", and updates with photos / approval. */
export function BookingTools({ r, updates, texts = [] }: { r: InboxRow; updates: ShopUpdate[]; texts?: DriverText[] }) {
  const started = new Date(r.start_at) <= new Date();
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
              <p><span className="text-slate-500">{formatTime(u.created_at)} · You sent:</span> {u.message}</p>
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
                  {u.response === 'approved' ? `✓ Driver approved at ${formatTime(u.responded_at!)}`
                    : u.response === 'declined' ? `✗ Driver said no at ${formatTime(u.responded_at!)}`
                    : 'Waiting for the driver to answer…'}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-start gap-2">
        {r.ready_at ? (
          <p className="rounded-md bg-green-50 px-3 py-2 text-sm font-semibold text-green-800">✓ Driver told it&apos;s ready ({formatTime(r.ready_at)})</p>
        ) : started ? (
          <ActionForm action={markReady.bind(null, r.id)} submitLabel="Car's ready: text the driver"
                      pendingLabel="Texting…" className="space-y-2" />
        ) : null}
      </div>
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
