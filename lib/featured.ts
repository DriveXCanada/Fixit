import 'server-only';
import { withRole } from '@/lib/db';
import { formatMonth, shiftMonth, ymd } from '@/lib/time';

// Featured shops: shown first (with a "Featured" badge) in search results
// near them. Full month (1st–end) $79.99, second half (15th–end) $49.99, no
// proration. 5 per month. Prices and limits are enforced in the database;
// these are for display.

export const FEATURED_LIMIT = 5;
export const FEATURED_PRICE = { full: 7999, second: 4999 } as const;
export type Half = keyof typeof FEATURED_PRICE;

export type FeaturedOption = { month: string; half: Half; label: string; dates: string; price_cents: number; started: boolean };

const lastDay = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
const short = (month: string) => formatMonth(month).split(' ')[0].slice(0, 3);

/** What a shop can request today: this month (full only until the 14th) and the next three. */
export function featuredOptions(today = ymd()): FeaturedOption[] {
  const thisMonth = today.slice(0, 7);
  const day = Number(today.slice(8, 10));
  const out: FeaturedOption[] = [];
  for (let i = 0; i < 4; i++) {
    const key = shiftMonth(thisMonth, i);
    const m = `${key}-01`;
    const end = lastDay(key);
    if (i > 0 || day <= 14) {
      out.push({ month: m, half: 'full', label: 'Full month', dates: `${short(key)} 1–${end}`, price_cents: FEATURED_PRICE.full, started: i === 0 && day > 1 });
    }
    out.push({ month: m, half: 'second', label: 'Second half', dates: `${short(key)} 15–${end}`, price_cents: FEATURED_PRICE.second, started: i === 0 && day > 15 });
  }
  return out;
}

export const periodText = (month: string, half: string) => {
  const key = month.slice(0, 7);
  return `${formatMonth(key)}, ${half === 'full' ? `full month (${short(key)} 1–${lastDay(key)})` : `second half (${short(key)} 15–${lastDay(key)})`}`;
};

/** Spots left for each of the next four months, keyed YYYY-MM-01. */
export async function spotsLeft(userId: string, months: string[]): Promise<Map<string, number>> {
  const rows = await withRole('app_authenticated', userId, async (db) =>
    (await db.query<{ m: string; n: number }>(
      `select to_char(m, 'YYYY-MM-DD') as m, public.featured_spots_left(m) as n from unnest($1::date[]) m`, [months])).rows);
  return new Map(rows.map((r) => [r.m, r.n]));
}

/** Shop ids featured right now. */
export async function featuredNow(): Promise<Set<string>> {
  return withRole('app_anon', null, async (db) =>
    new Set((await db.query<{ id: string }>('select id from public.featured_shop_ids_now() id')).rows.map((r) => r.id)));
}

export type FeaturedNearby = { id: string; slug: string; name: string; address: string; distance_km: number };

/** Featured shops within the search radius, nearest first (to show even on days they have no openings). */
export async function featuredNear(lat: number, lng: number, radiusKm = 40): Promise<FeaturedNearby[]> {
  return withRole('app_anon', null, async (db) =>
    (await db.query<FeaturedNearby>(
      `select * from (
         select s.id, s.slug, s.name, s.address_line || ', ' || s.city as address,
                (6371 * 2 * asin(sqrt(power(sin(radians(s.lat - $1) / 2), 2)
                  + cos(radians($1)) * cos(radians(s.lat)) * power(sin(radians(s.lng - $2) / 2), 2))))::float8 as distance_km
           from public.public_shops s
          where s.id in (select public.featured_shop_ids_now()) and s.lat is not null
       ) x where distance_km <= $3 order by distance_km`,
      [lat, lng, radiusKm])).rows);
}
