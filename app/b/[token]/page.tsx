import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm } from '@/components/action-form';
import { AutoRefresh, Countdown } from '@/components/live';
import { SiteHeader } from '@/components/site-header';
import { withRole } from '@/lib/db';
import { formatPhone } from '@/lib/format';
import { salesTax, withTax } from '@/lib/tax';
import { bookingWhen, formatDateTime, formatTime, formatWhen, money, ymd } from '@/lib/time';
import { answerTimeChange, answerUpdate, cancelBooking, takeSuggestedTime } from './actions';

export const metadata = { title: 'Your booking · Squeeze-In', robots: { index: false } };

type Status = {
  status: string; start_at: Date; end_at: Date; expires_at: Date; requested_at: Date; job_id: string; job_name: string;
  job_category: string; shop_slug: string; shop_name: string; shop_phone: string; shop_address: string; shop_postal_code: string;
  is_dropoff: boolean; dropoff_until: Date | null;
};

type Extras = {
  call_first: boolean; ready_at: Date | null; cancelled_by: string | null; alt_times: Date[];
  rebooked_token: string | null; can_cancel: boolean;
};
type Update = {
  id: string; message: string; price_cents: number | null; needs_approval: boolean;
  response: 'approved' | 'declined' | null; responded_at: Date | null; created_at: Date; photo_ids: string[];
};

export default async function StatusPage({
  params, searchParams,
}: { params: Promise<{ token: string }>; searchParams: Promise<{ sent?: string; moved?: string; kept?: string }> }) {
  const { token } = await params;
  const { sent, moved, kept } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(token)) notFound();
  const b = await withRole('app_anon', null, async (db) => {
    const { rows } = await db.query<Status>('select * from public.get_booking_status($1)', [token]);
    if (!rows[0]) return null;
    const local = (await db.query<{ time_zone: string; province: string }>(
      'select time_zone, province from public.booking_shop_local($1)', [token])).rows[0];
    return { ...rows[0], time_zone: local?.time_zone ?? 'America/Halifax', province: local?.province ?? 'NS' };
  });
  if (!b) notFound();
  const [extras, updates, change, cancelReason, checkedIn] = await withRole('app_anon', null, async (db) => Promise.all([
    db.query<Extras>('select * from public.booking_extras($1)', [token]).then((r) => r.rows[0]),
    db.query<Update>('select * from public.booking_updates_for_token($1)', [token]).then((r) => r.rows),
    db.query<{ id: string; new_start_at: Date; new_end_at: Date; new_dropoff_until: Date | null; note: string | null }>(
      'select * from public.open_time_change_for_token($1)', [token]).then((r) => r.rows[0] ?? null),
    db.query<{ r: string | null }>('select public.cancel_reason_for_token($1) as r', [token]).then((r) => r.rows[0]?.r ?? null),
    db.query<{ t: Date | null }>('select public.checked_in_for_token($1) as t', [token]).then((r) => r.rows[0]?.t ?? null),
  ]));
  const suggested = (extras.alt_times ?? []).filter((t) => new Date(t) > new Date());

  const pending = b.status === 'pending' && new Date(b.expires_at) > new Date();
  const again = `/search?${new URLSearchParams({ where: b.shop_postal_code, date: ymd(b.start_at, b.time_zone) < ymd(new Date(), b.time_zone) ? ymd(new Date(), b.time_zone) : ymd(b.start_at, b.time_zone), type: b.job_category })}`;
  const when = bookingWhen(b);

  const headline: Record<string, [string, string]> = {
    pending: ['Request sent', 'bg-amber-50 text-amber-900'],
    confirmed: ['Confirmed', 'bg-green-50 text-green-900'],
    declined: ["The shop can't take this one", 'bg-red-50 text-red-900'],
    expired: ["The shop didn't answer in time", 'bg-red-50 text-red-900'],
    cancelled: ['Cancelled', 'bg-slate-100 text-slate-800'],
    completed: ['Done. Thanks for using Squeeze-In', 'bg-slate-100 text-slate-800'],
    no_show: ['Marked as missed', 'bg-slate-100 text-slate-800'],
  };
  const [title, tone] = headline[pending ? 'pending' : b.status === 'pending' ? 'expired' : b.status] ?? ['Booking', ''];
  const heading = b.status === 'cancelled' && extras.cancelled_by === 'driver' ? 'You cancelled this booking'
    : b.status === 'cancelled' && extras.cancelled_by === 'shop' ? 'The shop cancelled this booking'
    : b.status === 'declined' && extras.rebooked_token ? 'Moved to another time' : title;

  return (
    <>
      <SiteHeader />
      {pending && <AutoRefresh seconds={20} />}
      <main className="mx-auto max-w-lg space-y-4 px-4 py-6">
        <div className={`rounded-lg px-4 py-4 ${tone}`}>
          <h1 className="text-3xl">{heading}</h1>
          {pending && (
            <p className="mt-1">
              {sent ? "Request sent. We'll text you when the shop confirms." : 'Waiting for the shop to confirm.'}{' '}
              <Countdown to={new Date(b.expires_at).toISOString()} />
            </p>
          )}
        </div>
        {(moved || kept) && b.status === 'confirmed' && !change && (
          <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-green-900">
            {moved ? 'Done. Your booking has moved to the new time below. The shop has been told.' : 'Got it. You keep your original time. The shop has been told.'}
          </p>
        )}
        {cancelReason && b.status === 'cancelled' && (
          <div className="card space-y-2">
            <p>Their note: &ldquo;{cancelReason}&rdquo;</p>
            <p className="text-sm">Sorry about that. Questions? <a className="underline" href={`tel:${b.shop_phone}`}>Call {formatPhone(b.shop_phone)}</a>.</p>
            <Link href={again} className="btn btn-primary">Find another time</Link>
          </div>
        )}
        {change && (
          <section className="card space-y-3 border-brand ring-2 ring-brand-tint">
            <h2 className="font-display text-xl uppercase tracking-wide">The shop asks to move your booking</h2>
            <p>From <strong>{when}</strong></p>
            <p>To <strong>{bookingWhen({ is_dropoff: b.is_dropoff, start_at: change.new_start_at, end_at: change.new_end_at, dropoff_until: change.new_dropoff_until, time_zone: b.time_zone })}</strong></p>
            {change.note && <p className="text-slate-700">&ldquo;{change.note}&rdquo;</p>}
            <div className="flex flex-wrap gap-2">
              <ActionForm action={answerTimeChange.bind(null, token, change.id, true)} submitLabel="Accept the new time" pendingLabel="Saving…" className="space-y-2" />
              <ActionForm action={answerTimeChange.bind(null, token, change.id, false)} submitLabel="Keep my original time" variant="secondary" pendingLabel="Saving…" className="space-y-2" />
            </div>
            <p className="text-xs text-slate-500">You can also reply YES or NO to our text. If you don&apos;t answer, your original time stays.</p>
          </section>
        )}
        {checkedIn && !extras.ready_at && (
          <p role="status" className="rounded-lg bg-blue-50 px-4 py-3 text-blue-900">
            🔧 {b.shop_name} has your car (checked in {formatWhen(checkedIn, b.time_zone)}). We&apos;ll text you when it&apos;s ready.
          </p>
        )}
        {extras.ready_at && ['confirmed', 'completed'].includes(b.status) && (
          <div role="status" className="rounded-lg bg-green-600 px-4 py-4 text-white">
            <p className="font-display text-2xl uppercase tracking-wide">Your car is ready</p>
            <p>Ready for pickup since {formatWhen(extras.ready_at, b.time_zone)}. Call {formatPhone(b.shop_phone)} if you need anything.</p>
          </div>
        )}
        <section className="card space-y-1">
          <p className="text-lg font-semibold">{b.job_name}</p>
          <p>{when}</p>
          {b.is_dropoff && b.status === 'confirmed' && (
            <p className="text-sm text-slate-600">Bring your keys to the front counter during the drop-off window. The shop will contact you when it&apos;s ready.</p>
          )}
          {extras.call_first && ['pending', 'confirmed'].includes(b.status) && (
            <p className="text-sm text-slate-600">You asked the shop to call you before the appointment.</p>
          )}
          <p className="font-medium">{b.shop_name}</p>
          <p className="text-slate-600">{b.shop_address}</p>
          {b.status === 'confirmed' && (
            <div className="flex flex-wrap gap-3 pt-2 text-sm">
              <a className="underline" href={`tel:${b.shop_phone}`}>Call {formatPhone(b.shop_phone)}</a>
              <a className="underline" target="_blank" rel="noreferrer"
                 href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.shop_address)}`}>Directions</a>
            </div>
          )}
        </section>
        {updates.length > 0 && (
          <section className="space-y-3">
            <h2 className="font-display text-xl uppercase tracking-wide">Updates from the shop</h2>
            {updates.map((u) => (
              <article key={u.id} className={`card space-y-3 ${u.needs_approval && !u.response ? 'border-brand ring-2 ring-brand-tint' : ''}`}>
                <p className="text-xs text-slate-500">{formatDateTime(u.created_at, b.time_zone)}</p>
                <p className="whitespace-pre-line">{u.message}</p>
                {u.photo_ids.length > 0 && (
                  <div className="grid grid-cols-2 gap-2">
                    {u.photo_ids.map((pid) => (
                      <a key={pid} href={`/api/photo/${pid}?t=${token}`} target="_blank" rel="noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/api/photo/${pid}?t=${token}`} alt="Photo from the shop"
                             className="aspect-[4/3] w-full rounded-md border border-slate-200 object-cover" />
                      </a>
                    ))}
                  </div>
                )}
                {u.price_cents != null && <p className="font-semibold">Extra cost: {money(withTax(u.price_cents, b.province))} incl. {salesTax(b.province).label} <span className="font-normal text-slate-500">({money(u.price_cents)} + {salesTax(b.province).label})</span></p>}
                {u.needs_approval && !u.response && (
                  <div className="flex flex-wrap gap-2">
                    <ActionForm action={answerUpdate.bind(null, token, u.id, 'approved')} submitLabel="Yes, go ahead"
                                pendingLabel="Sending…" className="space-y-2" />
                    <ActionForm action={answerUpdate.bind(null, token, u.id, 'declined')} submitLabel="No thanks"
                                pendingLabel="Sending…" variant="secondary" className="space-y-2" />
                  </div>
                )}
                {u.response && (
                  <p className={`text-sm font-semibold ${u.response === 'approved' ? 'text-green-700' : 'text-slate-700'}`}>
                    You {u.response === 'approved' ? 'approved this' : 'said no to this'} at {formatWhen(u.responded_at!, b.time_zone)}.
                  </p>
                )}
              </article>
            ))}
          </section>
        )}
        {b.status === 'declined' && extras.rebooked_token && (
          <Link href={`/b/${extras.rebooked_token}`} className="btn btn-primary w-full">You took another time: see your booking</Link>
        )}
        {b.status === 'declined' && !extras.rebooked_token && suggested.length > 0 && (
          <section className="card space-y-3 border-brand">
            <h2 className="font-semibold">{b.shop_name} suggested other times</h2>
            <p className="text-sm text-slate-600">Tap one to book it. The shop already said yes, so it&apos;s confirmed straight away.</p>
            <div className="flex flex-wrap gap-2">
              {suggested.map((t) => (
                <ActionForm key={new Date(t).toISOString()} action={takeSuggestedTime.bind(null, token, new Date(t).toISOString())}
                            submitLabel={formatDateTime(t, b.time_zone)} pendingLabel="Booking…" className="space-y-2" />
              ))}
            </div>
          </section>
        )}
        {(['declined', 'expired', 'cancelled'].includes(b.status) || (b.status === 'pending' && !pending)) && !extras.rebooked_token && (
          <Link href={again} className={`btn w-full ${suggested.length ? 'btn-secondary' : 'btn-primary'}`}>Find another time</Link>
        )}
        {extras.can_cancel && (pending || b.status === 'confirmed') && (
          <details className="card group">
            <summary className="cursor-pointer list-none font-semibold [&::-webkit-details-marker]:hidden">
              Can&apos;t make it? <span className="font-normal underline">Change or cancel</span>
            </summary>
            <div className="mt-3 space-y-3">
              <p className="text-sm text-slate-600">
                Letting the shop know frees the time for someone else. You can also reply C to any of our texts to cancel.
              </p>
              <div className="flex flex-wrap gap-2">
                <ActionForm action={cancelBooking.bind(null, token, 'rebook')} submitLabel="Pick a new time"
                            pendingLabel="Cancelling…" className="space-y-2" />
                <ActionForm action={cancelBooking.bind(null, token, 'stay')} submitLabel="Cancel booking"
                            pendingLabel="Cancelling…" variant="danger" className="space-y-2" />
              </div>
            </div>
          </details>
        )}
        <p className="text-xs text-slate-500">Keep this link: it&apos;s in your texts too.</p>
      </main>
    </>
  );
}
