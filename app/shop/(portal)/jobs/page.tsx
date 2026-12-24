import { ActionForm } from '@/components/action-form';
import { withRole } from '@/lib/db';
import { serviceTypesForShop, type ServiceType } from '@/lib/services';
import { getPortalContext } from '@/lib/shop';
import { priceText, taxName } from '@/lib/tax';
import { createJob, removeJob, updateJob } from '../../actions';

export const metadata = { title: 'Jobs · Squeeze-In' };

type Job = {
  id: string; name: string; category: string; duration_minutes: number; active: boolean;
  price_cents: number | null; price_is_from: boolean; booking_mode: 'timed' | 'dropoff' | 'both';
};

function JobFields({ job, dropoffOn, province, services }: { job?: Job; dropoffOn: boolean; province: string; services: ServiceType[] }) {
  return (
    <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
      <label className="block">
        <span className="label">Job name</span>
        <input className="input" name="name" defaultValue={job?.name} placeholder="Oil change" required />
      </label>
      <label className="block">
        <span className="label">Service type</span>
        <select className="input" name="category" defaultValue={job?.category ?? ''}>
          <option value="">Choose…</option>
          {services.map((s) => <option key={s.key} value={s.key}>{s.name}{s.pending ? ' (waiting for approval)' : ''}</option>)}
          {job && !services.some((s) => s.key === job.category) && <option value={job.category}>{job.category.replace(/_/g, ' ')} (retired)</option>}
        </select>
        <span className="hint">
          {job && services.find((s) => s.key === job.category)?.pending
            ? 'Waiting for Squeeze-In to approve this type. Drivers can still book it from your shop page.'
            : 'What drivers pick when they search.'}
        </span>
      </label>
      <label className="block">
        <span className="label">Minutes</span>
        <input className="input" name="duration_minutes" type="number" inputMode="numeric"
               min={15} max={480} step={5} defaultValue={job?.duration_minutes ?? 60} required />
      </label>
    </div>
    <label className="block sm:max-w-md">
      <span className="label">Not in the list? Add a new service type <span className="font-normal text-slate-500">(optional)</span></span>
      <input className="input" name="new_category" maxLength={40} placeholder="e.g. Wheel alignment" />
      <span className="hint">Squeeze-In gives it a quick approval, then drivers can search for it. If it&apos;s already in the list, we use that one.</span>
    </label>
    <div className="grid gap-3 sm:grid-cols-[1fr_2fr] sm:items-end">
      <label className="block">
        <span className="label">Price before tax <span className="font-normal text-slate-500">(optional)</span></span>
        <span className="relative block">
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-500">$</span>
          <input className="input pl-7" name="price" inputMode="decimal" placeholder="79.99"
                 defaultValue={job?.price_cents != null ? (job.price_cents / 100).toFixed(2) : ''} />
        </span>
        <span className="hint">
          {job?.price_cents != null
            ? <>Drivers see <strong>{priceText(job.price_cents, job.price_is_from, province)}</strong> ({taxName(province)} added for them).</>
            : <>Drivers see it with {taxName(province)} added, e.g. $79.99 shows as {priceText(7999, false, province)}.</>}
        </span>
      </label>
      <label className="flex items-center gap-2 pb-2 text-sm">
        <input type="checkbox" name="price_is_from" defaultChecked={job?.price_is_from} className="h-4 w-4" />
        Starting price (shown as &ldquo;From $…&rdquo;, final cost may be higher)
      </label>
    </div>
    <label className="block sm:max-w-md">
      <span className="label">How drivers book this job</span>
      <select className="input" name="booking_mode" defaultValue={job?.booking_mode ?? 'timed'}>
        <option value="timed">At a set time</option>
        <option value="both">At a set time, or drop off for the day</option>
        <option value="dropoff">Drop off for the day only</option>
      </select>
      {!dropoffOn && job?.booking_mode && job.booking_mode !== 'timed' && (
        <span className="hint text-brand-dark">Drop-offs are off for your shop. Pick drop-off days under Drop-offs.</span>
      )}
    </label>
    </div>
  );
}

export default async function JobsPage() {
  const { user, shop } = await getPortalContext();
  if (!shop) return null;
  const services = await serviceTypesForShop(user.id);

  const jobs = await withRole('app_authenticated', user.id, async (db) => {
    const { rows } = await db.query<Job>(
      `select id, name, category, duration_minutes, active, price_cents, price_is_from, booking_mode from public.jobs
        where shop_id = $1 order by active desc, name`,
      [shop.id],
    );
    return rows;
  });
  const hasDates = await withRole('app_authenticated', user.id, async (db) =>
    (await db.query(`select 1 from public.dropoff_dates where shop_id = $1 and capacity > 0
                       and date >= (now() at time zone (select z.time_zone from public.shops z where z.id = $1))::date limit 1`, [shop.id])).rowCount);
  const dropoffOn = (shop.dropoff_capacity > 0 && shop.dropoff_days.length > 0) || !!hasDates;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Jobs</h1>
        <p className="mt-1 text-sm text-slate-600">
          Drivers pick one of these when booking. The estimated time decides which start times fit
          in your open blocks. Adding a before-tax price is optional; drivers see it with sales tax included in search, and
          drivers can sort by lowest price.
        </p>
        <p className="mt-1 text-sm text-slate-600">
          {dropoffOn
            ? 'Drop-offs are on. Set a job to "drop off for the day" to let drivers leave the car in the morning.'
            : <>Want drivers to drop the car off in the morning and leave it for the day? Pick drop-off days under <a className="underline" href="/shop/dropoffs">Drop-offs</a>.</>}
        </p>
      </div>

      <section className="card">
        <h2 className="mb-3 font-semibold">Add a job</h2>
        <ActionForm action={createJob} submitLabel="Add job" pendingLabel="Adding…" resetOnSuccess>
          <JobFields dropoffOn={dropoffOn} province={shop.province} services={services} />
        </ActionForm>
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">Your jobs ({jobs.length})</h2>
        {jobs.length === 0 && <p className="text-sm text-slate-600">No jobs yet.</p>}
        {jobs.map((job) => (
          <div key={job.id} className={`card ${job.active ? '' : 'opacity-70'}`}>
            <ActionForm action={updateJob.bind(null, job.id)} submitLabel="Save" variant="secondary">
              <JobFields job={job} dropoffOn={dropoffOn} province={shop.province} services={services} />
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="active" defaultChecked={job.active} className="h-4 w-4" />
                Offered to drivers
              </label>
            </ActionForm>
            <ActionForm action={removeJob.bind(null, job.id)} submitLabel="Remove" pendingLabel="Removing…"
                        variant="danger" className="mt-2">
              <span className="hint">Jobs with past bookings are hidden instead of deleted.</span>
            </ActionForm>
          </div>
        ))}
      </section>
    </div>
  );
}
