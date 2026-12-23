import { ActionForm } from '@/components/action-form';
import { requireAdmin } from '@/lib/admin';
import { Pill } from '@/lib/admin-ui';
import { withRole } from '@/lib/db';
import { formatDateTime, zoneNote } from '@/lib/time';
import { setServed } from '../actions';

type Row = {
  time_zone: string;
  id: string; reply_text: string; served: string; received_at: Date; booking_status: string; start_at: Date;
  shop_name: string; customer_name: string; dispute: boolean;
};

export default async function AdminFeedback() {
  const admin = await requireAdmin();
  const rows = await withRole('app_authenticated', admin.id, async (db) => {
    const { rows } = await db.query<Row>(
      `select f.id, f.reply_text, f.served, f.received_at, b.status as booking_status, b.start_at, s.name as shop_name, s.time_zone,
              c.customer_name, (b.status = 'no_show' and f.served = 'yes') as dispute
         from public.feedback f
         join public.bookings b on b.id = f.booking_id
         join public.shops s on s.id = b.shop_id
         left join public.booking_contacts c on c.booking_id = b.id
        order by (b.status = 'no_show' and f.served = 'yes') desc, f.received_at desc
        limit 300`,
    );
    return rows;
  });
  const SERVED: Record<string, [string, string]> = {
    yes: ['Says served', 'bg-green-100 text-green-800'], no: ['Says not served', 'bg-red-100 text-red-800'],
    unknown: ['Unclear', 'bg-slate-100 text-slate-700'],
  };

  return (
    <div className="space-y-4">
      <h1 className="text-3xl">Feedback</h1>
      <p className="text-sm text-slate-600">
        Driver replies to the post-visit text. Bookings a shop marked no-show where the driver says they were
        served are flagged first: possible under-reporting.
      </p>
      {rows.length === 0 && <p className="text-sm text-slate-600">No replies yet.</p>}
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id} className={`card space-y-2 ${r.dispute ? 'border-red-300 bg-red-50' : ''}`}>
            {r.dispute && <p className="text-xs font-bold uppercase text-red-700">No-show dispute</p>}
            <p className="font-medium">“{r.reply_text}”</p>
            <p className="text-sm text-slate-600">
              {r.customer_name} · {r.shop_name} · {formatDateTime(r.start_at, r.time_zone)}{zoneNote(r.time_zone, r.start_at)} · shop marked <Pill status={r.booking_status} /> · {formatDateTime(r.received_at)}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Pill status={r.served} map={SERVED} />
              {(['yes', 'no', 'unknown'] as const).filter((v) => v !== r.served).map((v) => (
                <ActionForm key={v} action={setServed.bind(null, r.id, v)} className="" variant="secondary"
                            submitLabel={`Mark “${SERVED[v][0].toLowerCase()}”`} pendingLabel="Saving…" />
              ))}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
