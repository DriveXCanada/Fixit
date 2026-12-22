import Link from 'next/link';
import { joinWaitlist } from '@/app/alerts/actions';
import { ActionForm } from '@/components/action-form';
import { ShopRatingBadge } from '@/components/shop-rating';
import { SearchForm } from '@/components/search-form';
import { SiteHeader } from '@/components/site-header';
import { isJobCategory, JOB_CATEGORIES } from '@/lib/format';
import { locatePlace } from '@/lib/geo';
import { ratingsFor, searchOpenings, type Opening } from '@/lib/public-data';
import { addDays, dropoffText, formatLongDay, formatTime, isYmd, priceText, ymd } from '@/lib/time';

export const metadata = { title: 'Openings · Squeeze-In' };

type Params = { where?: string; near?: string; date?: string; type?: string; sort?: string };

export default async function SearchPage({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams;
  const today = ymd();
  const date = isYmd(p.date) && p.date >= today ? p.date : today;
  const where = (p.where ?? '').slice(0, 60);
  const type = p.type && isJobCategory(p.type) ? p.type : '';
  const near = /^-?\d{1,2}\.\d{1,4},-?\d{1,3}\.\d{1,4}$/.test(p.near ?? '') ? p.near! : '';
  const place = await locatePlace(where, near);

  let error: string | null = null;
  let results: Opening[] = [];
  if (!type) error = 'Choose what you need done.';
  else if (!place) error = "We couldn't find that place. Try a Nova Scotia postal code like B3H 1A1, a street address, an area like Dartmouth, or Use my location.";
  else results = await searchOpenings(date, type, place.lat, place.lng);

  // Group job rows by shop.
  const shops = new Map<string, { o: Opening; jobs: Opening[] }>();
  for (const r of results) {
    const s = shops.get(r.shop_id) ?? { o: r, jobs: [] };
    s.jobs.push(r);
    shops.set(r.shop_id, s);
  }
  const sort = p.sort === 'rating' || p.sort === 'price' ? p.sort : 'near';
  const ratings = await ratingsFor([...shops.keys()]);
  const list = [...shops.values()];
  if (sort === 'rating') {
    // Rated shops first, best first; then pending ones; nearest first within a tie.
    const key = (id: string) => { const r = ratings.get(id); return r?.stars != null ? Number(r.stars) : -1; };
    list.sort((a, b) => key(b.o.shop_id) - key(a.o.shop_id) || (a.o.distance_km ?? 0) - (b.o.distance_km ?? 0));
  }
  if (sort === 'price') {
    // Cheapest listed price first; shops that haven't listed a price go last.
    const low = (jobs: Opening[]) => Math.min(...jobs.map((j) => j.price_cents ?? Infinity));
    list.sort((a, b) => low(a.jobs) - low(b.jobs) || (a.o.distance_km ?? 0) - (b.o.distance_km ?? 0));
  }
  const qs = (d: string, s: string = sort) =>
    `/search?${new URLSearchParams({ where, ...(near ? { near } : {}), date: d, type, ...(s !== 'near' ? { sort: s } : {}) })}`;

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-6">
        <div className="card"><SearchForm where={where} near={near} date={date} type={type} today={today} compact /></div>

        {error ? (
          <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-red-800">{error}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h1 className="text-2xl">
                {JOB_CATEGORIES[type as keyof typeof JOB_CATEGORIES]} near {place!.label === 'your location' ? 'you' : place!.label} · {formatLongDay(`${date}T12:00:00Z`)}
              </h1>
              <div className="flex gap-3 text-sm">
                {date > today && <Link className="underline" href={qs(addDays(date, -1))}>← Earlier day</Link>}
                <Link className="underline" href={qs(addDays(date, 1))}>Next day →</Link>
              </div>
            </div>
            {shops.size === 0 && (
              <div className="card space-y-2">
                <p className="font-medium">No openings that day.</p>
                <p className="text-sm text-slate-600">
                  Shops add open time as their day changes. <Link className="underline" href={qs(addDays(date, 1))}>Try the next day</Link>.
                </p>
              </div>
            )}
            {shops.size === 0 && place && type && (
              <div id="waitlist" className="card space-y-3 border-brand">
                <h2 className="font-display text-xl uppercase tracking-wide">Text me if something opens up</h2>
                <p className="text-sm text-slate-600">
                  Shops often free up time during the day. We&apos;ll text you once if a shop near {place.label === 'your location' ? 'you' : place.label} opens time for
                  {' '}{JOB_CATEGORIES[type].toLowerCase()} on {formatLongDay(`${date}T12:00:00Z`)}.
                </p>
                <ActionForm action={joinWaitlist.bind(null, where, near, date, type)} submitLabel="Join the waitlist" pendingLabel="Adding…">
                  <label className="block">
                    <span className="label">Mobile number</span>
                    <input className="input" name="phone" type="tel" inputMode="tel" autoComplete="tel" required />
                  </label>
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" name="consent" className="mt-1 h-4 w-4" required />
                    <span>Text me about openings for this day. Reply STOP to opt out.</span>
                  </label>
                </ActionForm>
              </div>
            )}
            {shops.size > 1 && (
              <p className="flex items-center gap-2 text-sm">
                <span className="text-slate-600">Sort:</span>
                {sort === 'near' ? <span className="font-semibold">Nearest</span> : <Link className="underline" href={qs(date, 'near')}>Nearest</Link>}
                <span aria-hidden>·</span>
                {sort === 'rating' ? <span className="font-semibold">Most reliable</span> : <Link className="underline" href={qs(date, 'rating')}>Most reliable</Link>}
                <span aria-hidden>·</span>
                {sort === 'price' ? <span className="font-semibold">Lowest price</span> : <Link className="underline" href={qs(date, 'price')}>Lowest price</Link>}
              </p>
            )}
            <ul className="space-y-4">
              {list.map(({ o, jobs }) => (
                <li key={o.shop_id} className="card space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <Link href={`/s/${o.shop_slug}?date=${date}`} className="text-lg font-semibold underline-offset-2 hover:underline">
                      {o.shop_name}
                    </Link>
                    {o.distance_km != null && <span className="text-sm text-slate-600">{o.distance_km.toFixed(1)} km</span>}
                  </div>
                  <p className="text-sm text-slate-600">{o.address}</p>
                  <ShopRatingBadge r={ratings.get(o.shop_id)} />
                  {jobs.map((j) => (
                    <div key={j.job_id}>
                      <p className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 text-sm font-medium">
                        <span>{j.job_name} <span className="font-normal text-slate-500">· about {j.duration_minutes} min</span></span>
                        {priceText(j.price_cents, j.price_is_from)
                          ? <span className="whitespace-nowrap font-semibold text-ink">{priceText(j.price_cents, j.price_is_from)}</span>
                          : <span className="font-normal text-slate-500">Price on request</span>}
                      </p>
                      {j.dropoff_spots > 0 && (
                        <Link href={`/book?${new URLSearchParams({ job: j.job_id, dropoff: date })}`}
                              className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border-2 border-brand bg-brand-tint px-3 py-2 text-sm hover:bg-white">
                          <span>
                            <span className="mr-2 rounded bg-brand px-1.5 py-0.5 text-xs font-bold uppercase text-ink">Drop-off</span>
                            {dropoffText(j.dropoff_from, j.dropoff_until, j.dropoff_ready_by)}
                          </span>
                          <span className="font-semibold">{j.dropoff_spots <= 2 ? `${j.dropoff_spots} left · ` : ''}Book →</span>
                        </Link>
                      )}
                      {j.start_times.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {j.start_times.map((t) => (
                          <Link key={new Date(t).toISOString()}
                                href={`/book?${new URLSearchParams({ job: j.job_id, start: new Date(t).toISOString() })}`}
                                className="btn btn-secondary min-h-10 px-3 py-1 text-sm">
                            {formatTime(t)}
                          </Link>
                        ))}
                        <Link href={`/s/${o.shop_slug}?${new URLSearchParams({ date, job: j.job_id })}`}
                              className="self-center text-sm underline">More times</Link>
                      </div>
                      )}
                    </div>
                  ))}
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="text-xs text-slate-500">Locations from © <a className="underline" href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors.</p>
      </main>
    </>
  );
}
