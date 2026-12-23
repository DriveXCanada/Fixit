import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { SiteHeader } from '@/components/site-header';
import { TermsNotice } from '@/components/terms';
import { config } from '@/lib/config';
import { dropoffSpots, dropoffWindow, jobWithShop } from '@/lib/public-data';
import { priceText } from '@/lib/tax';
import { dropoffText, formatLongDay, formatTime, isYmd, ymd } from '@/lib/time';
import { requestBooking, requestDropoff } from './actions';

export const metadata = { title: 'Request a booking · Squeeze-In' };

export default async function BookPage({ searchParams }: {
  searchParams: Promise<{ job?: string; start?: string; dropoff?: string }>;
}) {
  const { job: jobId, start, dropoff } = await searchParams;
  const job = jobId && /^[0-9a-f-]{36}$/.test(jobId) ? await jobWithShop(jobId) : null;
  // Drop-off: ?dropoff=YYYY-MM-DD. Timed: ?start=<ISO time>.
  const dropoffDate = isYmd(dropoff) && dropoff >= ymd(new Date(), job?.time_zone) ? dropoff : null;
  const spots = job && dropoffDate ? await dropoffSpots(job.id, dropoffDate) : 0;
  const win = job && dropoffDate && spots > 0 ? await dropoffWindow(job.shop_id, dropoffDate) : null;
  const startDate = !dropoffDate && start ? new Date(start) : null;
  const valid = job && (dropoffDate ? spots > 0 : startDate && !Number.isNaN(startDate.getTime()) && startDate > new Date());
  const action = !job ? null : dropoffDate
    ? requestDropoff.bind(null, job.id, dropoffDate)
    : requestBooking.bind(null, job.id, startDate?.toISOString() ?? '');
  const isDemo = job?.shop_slug.startsWith('demo-');

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-lg space-y-6 px-4 py-6">
        {!valid ? (
          <div className="card space-y-2">
            <p>{dropoffDate ? 'That drop-off day is full or no longer available.' : 'That time isn\u2019t available any more.'}</p>
            <Link href="/" className="font-semibold underline">Search again</Link>
          </div>
        ) : (
          <>
            <section className="card space-y-1">
              <p className="text-sm text-slate-500">You&apos;re requesting</p>
              <p className="text-lg font-semibold">{job.name}</p>
              {job.price_cents != null && (
                <p className="font-semibold">{priceText(job.price_cents, job.price_is_from, job.province)}
                  <span className="font-normal text-slate-500"> · listed price, you pay the shop directly</span></p>
              )}
              {dropoffDate ? (
                <>
                  <p><span className="mr-2 rounded bg-brand px-1.5 py-0.5 text-xs font-bold uppercase text-ink">Drop-off</span>
                    {formatLongDay(`${dropoffDate}T12:00:00Z`)}</p>
                  <p className="text-slate-700">{dropoffText(win?.d_from ?? job.dropoff_from, win?.d_until ?? job.dropoff_until, win?.d_ready_by ?? job.dropoff_ready_by)}.
                    Leave your car for the day; the shop texts if anything changes.</p>
                </>
              ) : (
                <p>{formatLongDay(startDate!, job.time_zone)} at {formatTime(startDate!, job.time_zone)}</p>
              )}
              <p className="text-slate-600">{job.shop_name} · {job.address}</p>
              <Link href={`/s/${job.shop_slug}`} className="text-sm underline">{dropoffDate ? 'Change day' : 'Change time'}</Link>
            </section>
            {isDemo && (
              <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
                This is a demo shop. Use made-up details; no texts are sent for demo bookings.
              </p>
            )}
            <ActionForm action={action!}
                        submitLabel="Send request" pendingLabel="Sending…">
              <label className="block">
                <span className="label">Your name</span>
                <input className="input" name="customer_name" autoComplete="name" required />
              </label>
              <label className="block">
                <span className="label">Mobile number</span>
                <input className="input" name="customer_phone" type="tel" autoComplete="tel" inputMode="tel" required />
                <span className="hint">We text you when the shop confirms. The shop sees it only after accepting.</span>
              </label>
              <label className="block">
                <span className="label">Email<span className="font-normal text-slate-500"> (optional)</span></span>
                <input className="input" name="customer_email" type="email" autoComplete="email" />
              </label>
              <fieldset>
                <legend className="label">Vehicle</legend>
                <div className="grid grid-cols-[5rem_1fr_1fr] gap-2">
                  <input className="input" name="vehicle_year" inputMode="numeric" placeholder="Year" aria-label="Year" maxLength={4} />
                  <input className="input" name="vehicle_make" placeholder="Make" aria-label="Make" />
                  <input className="input" name="vehicle_model" placeholder="Model" aria-label="Model" />
                </div>
              </fieldset>
              <label className="block">
                <span className="label">What&apos;s going on?<span className="font-normal text-slate-500"> (optional)</span></span>
                <textarea className="input" name="problem" rows={3} maxLength={1000}
                          placeholder="e.g. squealing when I brake. Please don't include your phone number here." />
              </label>
              <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                <input type="checkbox" name="call_first" className="mt-1 h-4 w-4" />
                <span><strong>Not sure what&apos;s wrong? Ask the shop to call me first.</strong> They&apos;ll call once they accept, to talk it through before you come in.</span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="sms_consent" className="mt-1 h-4 w-4" required />
                <span>I agree to get text messages from Squeeze-In about this booking, including one feedback text after the visit. Reply STOP to opt out.</span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="season_alerts" className="mt-1 h-4 w-4" />
                <span>
                  <span className="text-slate-500">Optional:</span> also text me when tire swap season opens (a few times a year).
                  Reply STOP anytime.
                </span>
              </label>
              <p className="text-xs text-slate-500">
                The shop has {config.requestExpiryMinutes()} minutes to accept, or the request expires and we text you.
              </p>
              <TermsNotice who="driver" action="Send request" />
            </ActionForm>
          </>
        )}
      </main>
    </>
  );
}
