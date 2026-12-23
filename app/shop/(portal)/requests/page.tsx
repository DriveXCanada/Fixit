import { ActionForm } from '@/components/action-form';
import { AutoRefresh, Countdown } from '@/components/live';
import { TermsNotice } from '@/components/terms';
import { heldTextCounts, inbox, vehicleText } from '@/lib/portal-data';
import { startTimes } from '@/lib/public-data';
import { getPortalContext } from '@/lib/shop';
import { addDays, bookingWhenShort, formatDateTime, formatDay, formatTime, ymd } from '@/lib/time';
import { acceptRequest, declineRequest } from '../../actions';

export const metadata = { title: 'Requests · Squeeze-In' };

export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ declined?: string }> }) {
  const { declined } = await searchParams;
  const { user, shop } = await getPortalContext();
  if (!shop) return null;
  const rows = await inbox(user.id, shop.id, "status = 'pending' and expires_at > now()", 'expires_at');
  const held = await heldTextCounts(user.id, rows.map((r) => r.id));
  // Other open times to offer when declining: same day and the next two days.
  const options = new Map<string, Date[]>();
  for (const r of rows) {
    if (r.is_dropoff) continue;
    const day = ymd(r.start_at, r.time_zone);
    const days = await Promise.all([0, 1, 2].map((n) => startTimes(r.job_id, addDays(day, n))));
    // Spread across each day: at least 90 minutes apart, up to 4 per day.
    const spread = (ts: Date[]) => ts
      .filter((t) => t.getTime() !== new Date(r.start_at).getTime())
      .reduce<Date[]>((kept, t) => (kept.length < 4 && (!kept.length || t.getTime() - kept[kept.length - 1].getTime() >= 90 * 60_000) ? [...kept, t] : kept), []);
    options.set(r.id, days.flatMap(spread));
  }

  return (
    <div className="space-y-4">
      <AutoRefresh seconds={30} />
      <div>
        <h1 className="text-3xl">Requests</h1>
        <p className="mt-1 text-sm text-slate-600">
          Accept or decline before the timer runs out. You&apos;ll see the driver&apos;s name and phone
          once you accept. This page updates on its own.
        </p>
      </div>
      {rows.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
          <TermsNotice who="shop" action="Accept" />
        </div>
      )}
      {declined && (
        <p role="status" className="rounded-lg bg-slate-100 px-4 py-3 text-slate-800">
          {declined === 'suggested' ? 'Declined. The driver has been texted your suggested times.' : 'Declined. The driver has been texted to pick another time.'}
        </p>
      )}
      {rows.length === 0 && <p className="card text-slate-600">No pending requests right now.</p>}
      {rows.map((r) => (
        <article key={r.id} className="card space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold">{r.job_name}</h2>
            <Countdown to={new Date(r.expires_at).toISOString()} />
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-slate-500">When</dt><dd className="font-medium">{r.is_dropoff && <span className="mr-1.5 rounded bg-brand px-1.5 py-0.5 text-xs font-bold uppercase text-ink">Drop-off</span>}{r.is_dropoff ? bookingWhenShort(r) : `${formatDateTime(r.start_at, r.time_zone)}–${formatTime(r.end_at, r.time_zone)}`}</dd>
            <dt className="text-slate-500">Vehicle</dt><dd>{vehicleText(r)}</dd>
            <dt className="text-slate-500">Problem</dt><dd>{r.problem || '—'}</dd>
            <dt className="text-slate-500">Driver</dt><dd className="text-slate-500">Shown after you accept</dd>
          </dl>
          {r.call_first && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
              📞 The driver isn&apos;t sure what&apos;s wrong and asked you to call them after you accept.
            </p>
          )}
          {held.get(r.id) && (
            <p className="rounded-md bg-brand-tint px-3 py-2 text-sm font-medium">
              💬 The driver sent {held.get(r.id) === 1 ? 'a text' : `${held.get(r.id)} texts`} about this booking. You&apos;ll see
              {held.get(r.id) === 1 ? ' it' : ' them'} once you accept.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <ActionForm action={acceptRequest.bind(null, r.id)} submitLabel="Accept" pendingLabel="Accepting…" className="space-y-2" />
          </div>
          <details className="group rounded-lg border border-slate-200 px-3 py-2">
            <summary className="cursor-pointer list-none text-sm font-semibold [&::-webkit-details-marker]:hidden">
              Can&apos;t do this time? <span className="font-normal underline">Decline or suggest another time</span>
            </summary>
            <ActionForm action={declineRequest.bind(null, r.id)} submitLabel="Decline" pendingLabel="Declining…"
                        variant="secondary" className="mt-3 space-y-3">
              {(options.get(r.id) ?? []).length > 0 ? (
                <fieldset>
                  <legend className="text-sm text-slate-600">
                    Tick up to 3 times you can do instead. The driver can take one with a tap, and it&apos;s booked as confirmed.
                  </legend>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {(options.get(r.id) ?? []).map((t) => (
                      <label key={t.toISOString()} className="flex items-center gap-1.5 rounded-md border border-slate-300 px-2 py-1 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand-tint">
                        <input type="checkbox" name="alt" value={t.toISOString()} className="h-4 w-4" />
                        {formatDay(t, r.time_zone)} {formatTime(t, r.time_zone)}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <p className="text-sm text-slate-600">{r.is_dropoff ? 'The driver will be texted to pick another day.' : 'No other open times in the next few days. The driver will be texted to pick another time.'}</p>
              )}
            </ActionForm>
          </details>
        </article>
      ))}
    </div>
  );
}
