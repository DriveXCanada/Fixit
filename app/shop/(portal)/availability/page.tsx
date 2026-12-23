import { ActionForm } from '@/components/action-form';
import { withRole } from '@/lib/db';
import { getPortalContext } from '@/lib/shop';
import { createBlock, deleteBlock } from '../../actions';

export const metadata = { title: 'Availability · Squeeze-In' };

type Block = {
  id: string;
  date: string;
  weekday: string;
  start_time: string;
  end_time: string;
  bays: number;
  repeat_weekly: boolean;
};

function time12(t: string): string {
  const [h, m] = t.split(':').map(Number);
  const suffix = h < 12 ? 'am' : 'pm';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m ? `${h12}:${String(m).padStart(2, '0')}${suffix}` : `${h12}${suffix}`;
}

export default async function AvailabilityPage() {
  const { user, shop } = await getPortalContext();
  if (!shop) return null;

  const { blocks, today } = await withRole('app_authenticated', user.id, async (db) => {
    const { rows } = await db.query<Block>(
      `select id, to_char(date, 'YYYY-MM-DD') as date, to_char(date, 'FMDay') as weekday,
              to_char(start_time, 'HH24:MI') as start_time, to_char(end_time, 'HH24:MI') as end_time,
              bays, repeat_weekly
         from public.availability_blocks
        where shop_id = $1
          and (repeat_weekly or date >= (now() at time zone (select z.time_zone from public.shops z where z.id = $1))::date)
        order by repeat_weekly desc, extract(isodow from date), date, start_time`,
      [shop.id],
    );
    const t = await db.query<{ today: string }>(
      "select to_char((now() at time zone (select z.time_zone from public.shops z where z.id = $1))::date, 'YYYY-MM-DD') as today", [shop.id],
    );
    return { blocks: rows, today: t.rows[0].today };
  });

  const weekly = blocks.filter((b) => b.repeat_weekly);
  const oneOff = blocks.filter((b) => !b.repeat_weekly);

  const list = (items: Block[], title: string) => (
    <section className="space-y-2">
      <h2 className="font-semibold">{title}</h2>
      {items.length === 0 && <p className="text-sm text-slate-600">None.</p>}
      {items.map((b) => (
        <div key={b.id} className="card flex items-center justify-between gap-3">
          <div>
            <p className="font-medium">
              {b.repeat_weekly ? `Every ${b.weekday}` : `${b.weekday} ${b.date}`}, {time12(b.start_time)}–{time12(b.end_time)}
            </p>
            <p className="text-sm text-slate-600">
              {b.bays} {b.bays === 1 ? 'bay' : 'bays'}{b.repeat_weekly ? ` · from ${b.date}` : ''}
            </p>
          </div>
          <ActionForm action={deleteBlock.bind(null, b.id)} submitLabel="Delete" pendingLabel="Deleting…"
                      variant="danger" className="shrink-0" />
        </div>
      ))}
    </section>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Availability</h1>
        <p className="mt-1 text-sm text-slate-600">
          Post the times you have open bays. Drivers can request any start time where the job fits,
          up to the number of bays. Times are your shop's local time.
        </p>
      </div>

      <section className="card">
        <h2 className="mb-3 font-semibold">Add open time</h2>
        <ActionForm action={createBlock} submitLabel="Add block" pendingLabel="Adding…">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="col-span-2 block sm:col-span-1">
              <span className="label">Date</span>
              <input className="input" name="date" type="date" min={today} defaultValue={today} required />
            </label>
            <label className="block">
              <span className="label">Start</span>
              <input className="input" name="start_time" type="time" step={900} defaultValue="08:00" required />
            </label>
            <label className="block">
              <span className="label">End</span>
              <input className="input" name="end_time" type="time" step={900} defaultValue="17:00" required />
            </label>
            <label className="col-span-2 block sm:col-span-1">
              <span className="label">Bays</span>
              <input className="input" name="bays" type="number" inputMode="numeric" min={1} max={20} defaultValue={1} required />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="repeat_weekly" className="h-4 w-4" />
            Repeat every week on this weekday
          </label>
        </ActionForm>
      </section>

      {list(weekly, 'Weekly')}
      {list(oneOff, 'One-off dates')}
    </div>
  );
}
