import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ShopRatingBadge } from '@/components/shop-rating';
import { ShopLogo } from '@/components/shop-logo';
import { FeaturedBadge } from '@/components/featured-badge';
import { ShopMap } from '@/components/shop-map';
import { featuredNow } from '@/lib/featured';
import { SiteHeader } from '@/components/site-header';
import { formatPhone } from '@/lib/format';
import { dropoffSpots, dropoffWindow, ratingsFor, shopBySlug, startTimes, upcomingDropoffs } from '@/lib/public-data';
import { serviceNames } from '@/lib/services';
import { hasHours, hoursByDay, openNow } from '@/lib/shop-page';
import { priceText, taxName } from '@/lib/tax';
import { addDays, dropoffText, formatDay, formatLongDay, formatTime, isYmd, ymd } from '@/lib/time';

export default async function ShopPage({
  params, searchParams,
}: { params: Promise<{ slug: string }>; searchParams: Promise<{ date?: string; job?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const data = await shopBySlug(slug);
  if (!data) notFound();
  const { shop, jobs } = data;
  const today = ymd(new Date(), shop.time_zone);
  const date = isYmd(sp.date) && sp.date >= today ? sp.date : today;
  const job = jobs.find((j) => j.id === sp.job) ?? jobs[0];
  const times = job && job.booking_mode !== 'dropoff' ? await startTimes(job.id, date) : [];
  const spots = job && job.booking_mode !== 'timed' ? await dropoffSpots(job.id, date) : 0;
  const [win, upcoming] = await Promise.all([
    spots > 0 ? dropoffWindow(shop.id, date) : null,
    shop.offers_dropoff ? upcomingDropoffs(shop.id) : [],
  ]);
  const rating = (await ratingsFor([shop.id])).get(shop.id);
  const names = await serviceNames();
  const weekly = hasHours(shop.opening_hours) ? hoursByDay(shop.opening_hours) : null;
  const now = weekly ? openNow(shop.opening_hours, shop.time_zone) : null;
  const links = ([['website', 'Website', '🌐'], ['facebook', 'Facebook', 'f'], ['instagram', 'Instagram', '◎'], ['tiktok', 'TikTok', '♪']] as const)
    .filter(([k]) => shop[k]).map(([k, label, icon]) => ({ href: shop[k]!, label, icon }));
  const groups = new Map<string, typeof jobs>();
  for (const j of jobs) groups.set(j.category, [...(groups.get(j.category) ?? []), j]);
  const keys = [...names.keys()];
  const order = (k: string) => (keys.includes(k) ? keys.indexOf(k) : keys.length);
  const isFeatured = (await featuredNow()).has(shop.id);
  const href = (d: string) => `/s/${slug}?${new URLSearchParams({ date: d, ...(job ? { job: job.id } : {}) })}`;

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-6">
        <section>
          <div className="flex items-center gap-4">
            <ShopLogo shopId={shop.id} updatedAt={shop.logo_updated_at} name={shop.name} size={72} />
            <div>
              {isFeatured && <div className="mb-1"><FeaturedBadge /></div>}
              <h1 className="text-3xl">{shop.name}</h1>
            </div>
          </div>
          <div className="my-2"><ShopRatingBadge r={rating} detail /></div>
          <p className="text-slate-600">{shop.address_line}, {shop.city}, {shop.province} {shop.postal_code}</p>
          <p className="text-slate-600"><a className="underline" href={`tel:${shop.phone}`}>{formatPhone(shop.phone)}</a></p>
          {links.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {links.map((l) => (
                <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer nofollow ugc"
                   className="btn btn-secondary min-h-10 px-3 py-1 text-sm"><span aria-hidden className="mr-1.5 font-bold">{l.icon}</span>{l.label}</a>
              ))}
            </div>
          )}
          {shop.about && <p className="mt-3 whitespace-pre-line">{shop.about}</p>}
          {weekly ? (
            <div className="mt-3 text-sm">
              <p className="font-medium">
                Hours{' '}
                <span className={`ml-1 rounded px-1.5 py-0.5 text-xs font-semibold ${now!.open ? 'bg-green-100 text-green-800' : 'bg-slate-200 text-slate-700'}`}>
                  {now!.open ? 'Open now' : 'Closed now'}</span>
              </p>
              <table className="mt-1">
                <tbody>
                  {weekly.map((d) => (
                    <tr key={d.day} className={d.iso === now!.today ? 'font-semibold' : ''}>
                      <td className="pr-4">{d.day}</td><td className={d.text === 'Closed' ? 'text-slate-500' : ''}>{d.text}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {shop.hours && <p className="mt-1 text-slate-600">{shop.hours}</p>}
            </div>
          ) : shop.hours && <p className="mt-2 text-sm"><span className="font-medium">Hours:</span> {shop.hours}</p>}
          <p className="text-sm"><span className="font-medium">Makes:</span> {shop.makes_serviced.length ? shop.makes_serviced.join(', ') : 'All makes'}</p>
          {upcoming.length > 0 && (
            <div className="mt-2 text-sm">
              <span className="font-medium">Drop-off days:</span>{' '}
              {upcoming.slice(0, 8).map((u, i) => (
                <span key={u.date}>{i > 0 && ', '}
                  <Link className="underline" href={`/s/${slug}?${new URLSearchParams({ date: u.date, ...(job ? { job: job.id } : {}) })}`}>
                    {formatDay(`${u.date}T12:00:00Z`)}</Link>
                </span>
              ))}
              {upcoming.length > 8 && ' and more'}. Leave your car in the morning, pick it up at the end of the day.
            </div>
          )}
          <div className="mt-4">
            <ShopMap name={shop.name} lat={shop.lat} lng={shop.lng}
                     address={`${shop.address_line}, ${shop.city}, ${shop.province} ${shop.postal_code}`} />
          </div>
        </section>

        <section className="card space-y-4">
          <h2 className="font-semibold">Book a time</h2>
          <form method="get" className="grid gap-3 sm:grid-cols-3 sm:items-end">
            <label className="block">
              <span className="label">Job</span>
              <select className="input" name="job" defaultValue={job?.id}>
                {jobs.map((j) => <option key={j.id} value={j.id}>{j.name} ({j.booking_mode === 'dropoff' ? 'drop-off' : `about ${j.duration_minutes} min`}{priceText(j.price_cents, j.price_is_from, shop.province) ? `, ${priceText(j.price_cents, j.price_is_from, shop.province)}` : ''})</option>)}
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
          {job && spots > 0 && (
            <Link href={`/book?${new URLSearchParams({ job: job.id, dropoff: date })}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border-2 border-brand bg-brand-tint px-3 py-3 text-sm hover:bg-white">
              <span>
                <span className="mr-2 rounded bg-brand px-1.5 py-0.5 text-xs font-bold uppercase text-ink">Drop-off</span>
                {dropoffText(win?.d_from ?? shop.dropoff_from, win?.d_until ?? shop.dropoff_until, win?.d_ready_by ?? shop.dropoff_ready_by)}
              </span>
              <span className="font-semibold">{spots <= 2 ? `${spots} left · ` : ''}Book drop-off →</span>
            </Link>
          )}
          {job && times.length === 0 && spots === 0 && (
            <p className="text-sm text-slate-600">
              {job.booking_mode === 'dropoff' ? 'No drop-off spots that day.' : 'No open times that day.'}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {job && times.map((t) => (
              <Link key={new Date(t).toISOString()} className="btn btn-secondary min-h-10 px-3 py-1 text-sm"
                    href={`/book?${new URLSearchParams({ job: job.id, start: new Date(t).toISOString() })}`}>
                {formatTime(t, shop.time_zone)}
              </Link>
            ))}
          </div>
        </section>

        <section>
          <h2 className="mb-2 font-semibold">Services &amp; prices</h2>
          <p className="mb-2 text-xs text-slate-500">Prices include {taxName(shop.province)} and are set by the shop. You pay the shop directly.</p>
          {[...groups.entries()].sort(([x], [y]) => order(x) - order(y)).map(([cat, list]) => (
          <div key={cat} className="mb-3">
          <h3 className="mb-1 text-sm font-semibold uppercase tracking-wide text-slate-500">{names.get(cat) ?? 'Other'}</h3>
          <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {list.map((j) => (
              <li key={j.id} className="flex justify-between px-4 py-2 text-sm">
                <span>{j.name} <span className="text-slate-500">· {j.booking_mode === 'dropoff' ? 'drop-off' : `about ${j.duration_minutes} min`}{j.booking_mode === 'both' && shop.offers_dropoff ? ' or drop-off' : ''}</span></span>
                <span className={`whitespace-nowrap ${j.price_cents != null ? 'font-semibold' : 'text-slate-500'}`}>{priceText(j.price_cents, j.price_is_from, shop.province) ?? 'Price on request'}</span>
              </li>
            ))}
          </ul>
          </div>
          ))}
          {jobs.length === 0 && <p className="text-sm text-slate-500">This shop hasn&apos;t listed its services yet.</p>}
        </section>
      </main>
    </>
  );
}
