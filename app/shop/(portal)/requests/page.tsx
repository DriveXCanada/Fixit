import { ActionForm } from '@/components/action-form';
import { AutoRefresh, Countdown } from '@/components/live';
import { TermsNotice } from '@/components/terms';
import { inbox, vehicleText } from '@/lib/portal-data';
import { getPortalContext } from '@/lib/shop';
import { bookingWhenShort, formatDateTime, formatTime } from '@/lib/time';
import { acceptRequest, declineRequest } from '../../actions';

export const metadata = { title: 'Requests · Squeeze-In' };

export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ declined?: string }> }) {
  const { declined } = await searchParams;
  const { user, shop } = await getPortalContext();
  if (!shop) return null;
  const rows = await inbox(user.id, shop.id, "status = 'pending' and expires_at > now()", 'expires_at');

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
          Declined. The driver has been texted to pick another time.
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
            <dt className="text-slate-500">When</dt><dd className="font-medium">{r.is_dropoff && <span className="mr-1.5 rounded bg-brand px-1.5 py-0.5 text-xs font-bold uppercase text-ink">Drop-off</span>}{r.is_dropoff ? bookingWhenShort(r) : `${formatDateTime(r.start_at)}–${formatTime(r.end_at)}`}</dd>
            <dt className="text-slate-500">Vehicle</dt><dd>{vehicleText(r)}</dd>
            <dt className="text-slate-500">Problem</dt><dd>{r.problem || '—'}</dd>
            <dt className="text-slate-500">Driver</dt><dd className="text-slate-500">Shown after you accept</dd>
          </dl>
          <div className="flex flex-wrap gap-2">
            <ActionForm action={acceptRequest.bind(null, r.id)} submitLabel="Accept" pendingLabel="Accepting…" className="space-y-2" />
            <ActionForm action={declineRequest.bind(null, r.id)} submitLabel="Decline" pendingLabel="Declining…"
                        variant="secondary" className="space-y-2" />
          </div>
        </article>
      ))}
    </div>
  );
}
