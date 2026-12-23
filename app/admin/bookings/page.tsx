import { requireAdmin } from '@/lib/admin';
import { BOOKING_STATUS, Pill } from '@/lib/admin-ui';
import { withRole } from '@/lib/db';
import { formatPhone } from '@/lib/format';
import { bookingWhenShort, formatDateTime, zoneNote } from '@/lib/time';

type Row = { time_zone: string;
  id: string; status: string; start_at: Date; end_at: Date; is_dropoff: boolean; dropoff_until: Date | null; requested_at: Date; responded_at: Date | null; expires_at: Date;
  completed_at: Date | null; no_show_at: Date | null; cancelled_at: Date | null; feedback_sent_at: Date | null;
  shop_name: string; job_name: string; vehicle: string; problem: string | null;
  customer_name: string; customer_phone: string;
};

export default async function AdminBookings({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const admin = await requireAdmin();
  const { q = '', status = '' } = await searchParams;
  const st = Object.hasOwn(BOOKING_STATUS, status) ? status : '';
  const rows = await withRole('app_authenticated', admin.id, async (db) => {
    const { rows } = await db.query<Row>(
      `select b.id, b.status, b.start_at, b.end_at, b.is_dropoff, b.dropoff_until, b.requested_at, b.responded_at, b.expires_at, b.completed_at, b.no_show_at,
              b.cancelled_at, b.feedback_sent_at, s.name as shop_name, s.time_zone, j.name as job_name,
              concat_ws(' ', b.vehicle_year::text, b.vehicle_make, b.vehicle_model) as vehicle, b.problem,
              c.customer_name, c.customer_phone
         from public.bookings b
         join public.shops s on s.id = b.shop_id
         join public.jobs j on j.id = b.job_id
         left join public.booking_contacts c on c.booking_id = b.id
        where ($1 = '' or b.status = $1::public.booking_status)
          and ($2 = '' or s.name ilike '%' || $2 || '%' or c.customer_name ilike '%' || $2 || '%'
               or c.customer_phone like '%' || regexp_replace($2, '\\D', '', 'g') || '%' and regexp_replace($2, '\\D', '', 'g') <> '')
        order by b.start_at desc
        limit 200`,
      [st, q.trim().slice(0, 80)],
    );
    return rows;
  });

  const history = (r: Row) => [
    ['requested', r.requested_at],
    [r.status === 'declined' ? 'declined' : 'accepted', r.responded_at],
    ['expired', r.status === 'expired' ? r.expires_at : null],
    ['completed', r.completed_at], ['no-show', r.no_show_at], ['cancelled', r.cancelled_at],
    ['feedback text', r.feedback_sent_at],
  ].filter(([, t]) => t) as [string, Date][];

  return (
    <div className="space-y-4">
      <h1 className="text-3xl">Bookings</h1>
      <form className="flex flex-wrap gap-2">
        <input className="input max-w-xs" name="q" defaultValue={q} placeholder="Shop, driver name or phone" />
        <select className="input max-w-[12rem]" name="status" defaultValue={st}>
          <option value="">All statuses</option>
          {Object.entries(BOOKING_STATUS).map(([v, [l]]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <button className="btn btn-secondary">Search</button>
      </form>
      <p className="text-sm text-slate-600">{rows.length}{rows.length === 200 ? '+' : ''} bookings</p>
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id} className="card space-y-1 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{bookingWhenShort(r)}{zoneNote(r.time_zone, r.start_at)} · {r.shop_name} · {r.job_name}</span>
              <Pill status={r.status} />
            </div>
            <p className="text-slate-600">{r.customer_name} · {formatPhone(r.customer_phone)} · {r.vehicle || 'no vehicle'}{r.problem ? ` · “${r.problem}”` : ''}</p>
            <p className="text-xs text-slate-500">{history(r).map(([l, t]) => `${l} ${formatDateTime(t)}`).join(' → ')}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
