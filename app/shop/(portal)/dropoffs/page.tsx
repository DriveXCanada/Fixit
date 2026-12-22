import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { withRole } from '@/lib/db';
import { getPortalContext } from '@/lib/shop';
import { clock, formatLongDay } from '@/lib/time';
import { setDropoffDates, setDropoffDay } from '../../actions';

export const metadata = { title: 'Drop-off days · Squeeze-In' };

type Day = {
  date: string; source: 'date' | 'closed' | 'weekly' | 'none';
  capacity: number; d_from: string | null; d_until: string | null; d_ready_by: string | null; booked: number;
};

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default async function DropoffDaysPage() {
  const { user, shop } = await getPortalContext();
  if (!shop) return null;
  const days = await withRole('app_authenticated', user.id, async (db) =>
    (await db.query<Day>(
      `select to_char(g, 'YYYY-MM-DD') as date,
              case when d.shop_id is not null and d.capacity > 0 then 'date'
                   when d.shop_id is not null then 'closed'
                   when s.dropoff_capacity > 0 and extract(isodow from g)::smallint = any (s.dropoff_days) then 'weekly'
                   else 'none' end as source,
              coalesce(d.capacity, case when extract(isodow from g)::smallint = any (s.dropoff_days) then s.dropoff_capacity else 0 end)::int as capacity,
              to_char(coalesce(d.d_from, s.dropoff_from), 'HH24:MI') as d_from,
              to_char(coalesce(d.d_until, s.dropoff_until), 'HH24:MI') as d_until,
              to_char(coalesce(d.d_ready_by, s.dropoff_ready_by), 'HH24:MI') as d_ready_by,
              (select count(*)::int from public.bookings b
                where b.shop_id = s.id and b.is_dropoff and b.status in ('pending', 'confirmed', 'completed')
                  and (b.start_at at time zone 'America/Halifax')::date = g::date) as booked
         from public.shops s
         cross join generate_series((now() at time zone 'America/Halifax')::date,
                                    (now() at time zone 'America/Halifax')::date + 41, interval '1 day') g
         left join public.dropoff_dates d on d.shop_id = s.id and d.date = g::date
        where s.id = $1
        order by g`, [shop.id])).rows);
  const today = days[0]?.date ?? '';
  const hasDropoffJob = await withRole('app_authenticated', user.id, async (db) =>
    (await db.query(`select 1 from public.jobs where shop_id = $1 and active and booking_mode in ('dropoff', 'both') limit 1`, [shop.id])).rowCount);
  const time = (t: string | null) => (t ? clock(t) : '');

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-3xl">Drop-off days</h1>
        <p className="text-slate-700">
          Pick the dates you&apos;ll take drop-offs. Drivers leave the car in the morning window and pick it up at the end
          of the day. When it&apos;s done, tap <strong>Car&apos;s ready: text the driver</strong> on the booking (even if
          it&apos;s early) and they get a text.
        </p>
        <p className="text-sm text-slate-600">
          Your weekly drop-off schedule is on <Link className="underline" href="/shop/profile#dropoff">Profile</Link>{' '}
          (set cars per day to 0 there if you only want the dates you pick here). A date you set here always wins over the weekly schedule.
        </p>
        {!hasDropoffJob && (
          <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
            None of your jobs can be booked as a drop-off yet. On <Link className="underline" href="/shop/jobs">Jobs</Link>,
            set a job to &ldquo;drop off for the day&rdquo; so drivers can book these days.
          </p>
        )}
      </div>

      <section className="card space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">Open drop-off dates</h2>
        <ActionForm action={setDropoffDates} submitLabel="Open these dates" pendingLabel="Saving…">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="label">Date</span>
              <input className="input" type="date" name="date_from" min={today} defaultValue={today} required />
            </label>
            <label className="block">
              <span className="label">Through<span className="font-normal text-slate-500"> (optional, for a range)</span></span>
              <input className="input" type="date" name="date_to" min={today} />
            </label>
          </div>
          <fieldset>
            <legend className="label">In a range, only these weekdays<span className="font-normal text-slate-500"> (none ticked = every day)</span></legend>
            <div className="flex flex-wrap gap-3">
              {WEEKDAYS.map((w, i) => (
                <label key={w} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" name="weekdays" value={i + 1} className="h-4 w-4" /> {w}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="block">
              <span className="label">Cars that day</span>
              <input className="input" type="number" name="capacity" min={1} max={50} defaultValue={shop.dropoff_capacity || 2} required />
            </label>
            <label className="block">
              <span className="label">Drop off from</span>
              <input className="input" type="time" name="d_from" defaultValue={shop.dropoff_from.slice(0, 5)} required />
            </label>
            <label className="block">
              <span className="label">Drop off until</span>
              <input className="input" type="time" name="d_until" defaultValue={shop.dropoff_until.slice(0, 5)} required />
            </label>
            <label className="block">
              <span className="label">Pick up by</span>
              <input className="input" type="time" name="d_ready_by" defaultValue={shop.dropoff_ready_by.slice(0, 5)} required />
            </label>
          </div>
        </ActionForm>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold">Next 6 weeks</h2>
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {days.map((d) => {
            const open = d.source === 'date' || d.source === 'weekly';
            return (
              <li key={d.date} className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm ${open ? '' : 'text-slate-500'}`}>
                <span className="min-w-0">
                  <span className="font-medium text-ink">{formatLongDay(`${d.date}T12:00:00Z`)}</span>
                  {open ? (
                    <span className="block">
                      <span className="font-semibold text-ink">{d.booked} of {d.capacity} cars</span> · drop off {time(d.d_from)}–{time(d.d_until)}, pick up by {time(d.d_ready_by)}
                      <span className="ml-1 text-xs text-slate-500">({d.source === 'date' ? 'this date' : 'weekly'})</span>
                    </span>
                  ) : (
                    <span className="block">{d.source === 'closed' ? 'Closed for drop-offs (this date)' : 'No drop-offs'}
                      {d.booked > 0 && <span className="font-semibold text-amber-700"> · {d.booked} already booked</span>}</span>
                  )}
                </span>
                <span className="flex gap-2">
                  {open && (
                    <ActionForm action={setDropoffDay.bind(null, d.date, 'close')} submitLabel="Close day" variant="secondary" pendingLabel="…" className="space-y-1" />
                  )}
                  {(d.source === 'date' || d.source === 'closed') && (
                    <ActionForm action={setDropoffDay.bind(null, d.date, 'weekly')} submitLabel="Use weekly" variant="secondary" pendingLabel="…" className="space-y-1" />
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-slate-500">Closing a day stops new drop-off requests; cars already booked that day stay booked.</p>
      </section>
    </div>
  );
}
