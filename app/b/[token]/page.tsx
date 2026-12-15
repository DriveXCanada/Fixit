import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AutoRefresh, Countdown } from '@/components/live';
import { SiteHeader } from '@/components/site-header';
import { withRole } from '@/lib/db';
import { formatPhone } from '@/lib/format';
import { bookingWhen, ymd } from '@/lib/time';

export const metadata = { title: 'Your booking · Squeeze-In', robots: { index: false } };

type Status = {
  status: string; start_at: Date; end_at: Date; expires_at: Date; requested_at: Date; job_id: string; job_name: string;
  job_category: string; shop_slug: string; shop_name: string; shop_phone: string; shop_address: string; shop_postal_code: string;
  is_dropoff: boolean; dropoff_until: Date | null;
};

export default async function StatusPage({
  params, searchParams,
}: { params: Promise<{ token: string }>; searchParams: Promise<{ sent?: string }> }) {
  const { token } = await params;
  const { sent } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(token)) notFound();
  const b = await withRole('app_anon', null, async (db) => {
    const { rows } = await db.query<Status>('select * from public.get_booking_status($1)', [token]);
    return rows[0];
  });
  if (!b) notFound();

  const pending = b.status === 'pending' && new Date(b.expires_at) > new Date();
  const again = `/search?${new URLSearchParams({ where: b.shop_postal_code, date: ymd(b.start_at) < ymd() ? ymd() : ymd(b.start_at), type: b.job_category })}`;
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

  return (
    <>
      <SiteHeader />
      {pending && <AutoRefresh seconds={20} />}
      <main className="mx-auto max-w-lg space-y-4 px-4 py-6">
        <div className={`rounded-lg px-4 py-4 ${tone}`}>
          <h1 className="text-3xl">{title}</h1>
          {pending && (
            <p className="mt-1">
              {sent ? "Request sent. We'll text you when the shop confirms." : 'Waiting for the shop to confirm.'}{' '}
              <Countdown to={new Date(b.expires_at).toISOString()} />
            </p>
          )}
        </div>
        <section className="card space-y-1">
          <p className="text-lg font-semibold">{b.job_name}</p>
          <p>{when}</p>
          {b.is_dropoff && b.status === 'confirmed' && (
            <p className="text-sm text-slate-600">Bring your keys to the front counter during the drop-off window. The shop will contact you when it&apos;s ready.</p>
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
        {(['declined', 'expired', 'cancelled'].includes(b.status) || (b.status === 'pending' && !pending)) && (
          <Link href={again} className="btn btn-primary w-full">Find another time</Link>
        )}
        <p className="text-xs text-slate-500">Keep this link: it&apos;s in your texts too.</p>
      </main>
    </>
  );
}
