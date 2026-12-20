import { requireAdmin } from '@/lib/admin';
import { withRole } from '@/lib/db';
import { formatDateTime } from '@/lib/time';

type Row = { id: string; created_at: Date; shop_name: string; job_name: string; vehicle: string; message: string };

export default async function AdminPhotos() {
  const admin = await requireAdmin();
  const rows = await withRole('app_authenticated', admin.id, async (db) =>
    (await db.query<Row>(
      `select p.id, p.created_at, s.name as shop_name, j.name as job_name,
              concat_ws(' ', b.vehicle_year::text, b.vehicle_make, b.vehicle_model) as vehicle, u.message
         from public.booking_photos p
         join public.booking_updates u on u.id = p.update_id
         join public.bookings b on b.id = p.booking_id
         join public.jobs j on j.id = b.job_id
         join public.shops s on s.id = p.shop_id
        order by p.created_at desc limit 120`)).rows);
  return (
    <div className="space-y-4">
      <h1 className="text-3xl">Photos</h1>
      <p className="text-sm text-slate-600">
        Photos shops sent to drivers. The Terms allow using them in Squeeze-In marketing: blur licence plates and any
        people first, and never show a driver&apos;s name or contact details.
      </p>
      {rows.length === 0 && <p className="text-sm text-slate-600">No photos yet.</p>}
      <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {rows.map((r) => (
          <li key={r.id} className="card space-y-2 p-3">
            <a href={`/api/photo/${r.id}`} download={`squeeze-in-${r.id}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/photo/${r.id}`} alt="" className="aspect-[4/3] w-full rounded object-cover" />
            </a>
            <p className="text-xs text-slate-600">{r.shop_name} · {r.job_name}{r.vehicle ? ` · ${r.vehicle}` : ''}</p>
            <p className="text-xs text-slate-500">{formatDateTime(r.created_at)}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
