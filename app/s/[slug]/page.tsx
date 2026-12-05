import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ShopRatingBadge } from '@/components/shop-rating';
import { SiteHeader } from '@/components/site-header';
import { formatPhone } from '@/lib/format';
import { ratingsFor, shopBySlug, startTimes } from '@/lib/public-data';
import { addDays, formatLongDay, formatTime, isYmd, ymd } from '@/lib/time';

export default async function ShopPage({
  params, searchParams,
}: { params: Promise<{ slug: string }>; searchParams: Promise<{ date?: string; job?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const data = await shopBySlug(slug);
  if (!data) notFound();
  const { shop, jobs } = data;
  const today = ymd();
  const date = isYmd(sp.date) && sp.date >= today ? sp.date : today;
  const job = jobs.find((j) => j.id === sp.job) ?? jobs[0];
  const times = job ? await startTimes(job.id, date) : [];
  const rating = (await ratingsFor([shop.id])).get(shop.id);
  const href = (d: string) => `/s/${slug}?${new URLSearchParams({ date: d, ...(job ? { job: job.id } : {}) })}`;

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-6">
        <section>
          <h1 className="text-2xl font-bold">{shop.name}</h1>
          <div className="my-2"><ShopRatingBadge r={rating} detail /></div>
          <p className="text-slate-600">{shop.address_line}, {shop.city}, {shop.province} {shop.postal_code}</p>
          <p className="text-slate-600"><a className="underline" href={`tel:${shop.phone}`}>{formatPhone(shop.phone)}</a></p>
          {shop.hours && <p className="mt-2 text-sm"><span className="font-medium">Hours:</span> {shop.hours}</p>}
          <p className="text-sm"><span className="font-medium">Makes:</span> {shop.makes_serviced.length ? shop.makes_serviced.join(', ') : 'All makes'}</p>
        </section>

        <section className="card space-y-4">
          <h2 className="font-semibold">Book a time</h2>
          <form method="get" className="grid gap-3 sm:grid-cols-3 sm:items-end">
            <label className="block">
              <span className="label">Job</span>
              <select className="input" name="job" defaultValue={job?.id}>
                {jobs.map((j) => <option key={j.id} value={j.id}>{j.name} (about {j.duration_minutes} min)</option>)}
              </select>
            </label>
            <label className="block">
              <span className="label">Date</span>
              <input className="input" type="date" name="date" min={today} defaultValue={date} />
            </label>
            <button className="btn btn-secondary">Show times</button>
          </form>
          <div className="flex items-baseline justify-between">
            <p className="font-medium">{formatLongDay(`${date}T12:00:00Z`)}</p>
            <div className="flex gap-3 text-sm">
              {date > today && <Link className="underline" href={href(addDays(date, -1))}>← Earlier</Link>}
              <Link className="underline" href={href(addDays(date, 1))}>Next day →</Link>
            </div>
          </div>
          {!job && <p className="text-sm text-slate-600">This shop hasn&apos;t listed any jobs yet.</p>}
          {job && times.length === 0 && <p className="text-sm text-slate-600">No open times that day.</p>}
          <div className="flex flex-wrap gap-2">
            {job && times.map((t) => (
              <Link key={new Date(t).toISOString()} className="btn btn-secondary min-h-10 px-3 py-1 text-sm"
                    href={`/book?${new URLSearchParams({ job: job.id, start: new Date(t).toISOString() })}`}>
                {formatTime(t)}
              </Link>
            ))}
          </div>
        </section>

        <section>
          <h2 className="mb-2 font-semibold">Services</h2>
          <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {jobs.map((j) => (
              <li key={j.id} className="flex justify-between px-4 py-2 text-sm">
                <span>{j.name}</span><span className="text-slate-500">about {j.duration_minutes} min</span>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}
