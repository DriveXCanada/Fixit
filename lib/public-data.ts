import 'server-only';
import { withRole } from '@/lib/db';
import type { OpeningHours } from '@/lib/shop-page';

export type Opening = {
  shop_id: string; shop_slug: string; shop_name: string; address: string; distance_km: number | null;
  job_id: string; job_name: string; duration_minutes: number; start_times: Date[];
  price_cents: number | null; price_is_from: boolean;
  dropoff_spots: number; dropoff_from: string; dropoff_until: string; dropoff_ready_by: string;
  time_zone: string; province: string;
};

export async function searchOpenings(
  date: string, category: string, lat: number | null, lng: number | null, radiusKm = 40, maxTimes = 6,
): Promise<Opening[]> {
  return withRole('app_anon', null, async (db) => {
    const { rows } = await db.query<Opening>(
      `select o.*, p.time_zone, p.province
         from public.search_openings($1::date, $2::text, $3, $4, $5, $6) o
         join public.public_shops p on p.id = o.shop_id`,
      [date, category, lat, lng, radiusKm, maxTimes],
    );
    return rows;
  });
}

export type PublicShop = {
  id: string; slug: string; name: string; address_line: string; city: string; province: string;
  postal_code: string; phone: string; hours: string | null; makes_serviced: string[];
  offers_dropoff: boolean; dropoff_from: string; dropoff_until: string; dropoff_ready_by: string; dropoff_days: number[];
  lat: number | null; lng: number | null; logo_updated_at: Date | null; time_zone: string;
  about: string | null; website: string | null; facebook: string | null; instagram: string | null; tiktok: string | null;
  opening_hours: OpeningHours;
};
export type PublicJob = {
  id: string; shop_id: string; name: string; category: string; duration_minutes: number;
  price_cents: number | null; price_is_from: boolean; booking_mode: 'timed' | 'dropoff' | 'both';
};

export async function shopBySlug(slug: string): Promise<{ shop: PublicShop; jobs: PublicJob[] } | null> {
  return withRole('app_anon', null, async (db) => {
    const s = await db.query<PublicShop>(
      `select id, slug, name, address_line, city, province, postal_code, phone, hours, makes_serviced,
              offers_dropoff, dropoff_from, dropoff_until, dropoff_ready_by, dropoff_days, lat, lng, logo_updated_at, time_zone,
              about, website, facebook, instagram, tiktok, opening_hours
         from public.public_shops where slug = $1`, [slug]);
    if (!s.rows[0]) return null;
    const j = await db.query<PublicJob>(
      'select id, shop_id, name, category, duration_minutes, price_cents, price_is_from, booking_mode from public.public_jobs where shop_id = $1 order by name',
      [s.rows[0].id]);
    return { shop: s.rows[0], jobs: j.rows };
  });
}

export async function startTimes(jobId: string, date: string): Promise<Date[]> {
  return withRole('app_anon', null, async (db) => {
    const { rows } = await db.query<{ t: Date }>('select t from public.available_start_times($1, $2::date) t', [jobId, date]);
    return rows.map((r) => r.t);
  });
}

export async function jobWithShop(jobId: string) {
  return withRole('app_anon', null, async (db) => {
    const { rows } = await db.query<PublicJob & {
      shop_name: string; shop_slug: string; address: string; time_zone: string; province: string;
      dropoff_from: string; dropoff_until: string; dropoff_ready_by: string;
    }>(
      `select j.id, j.shop_id, j.name, j.category, j.duration_minutes, j.price_cents, j.price_is_from, j.booking_mode,
              s.dropoff_from, s.dropoff_until, s.dropoff_ready_by, s.time_zone, s.province, s.name as shop_name, s.slug as shop_slug,
              s.address_line || ', ' || s.city as address
         from public.public_jobs j join public.public_shops s on s.id = j.shop_id where j.id = $1`,
      [jobId]);
    return rows[0] ?? null;
  });
}

export type ShopRating = {
  shop_id: string; completed_visits: number; visits_needed: number;
  answer_rate: string | null; kept_rate: string | null; stars: string | null;
};

/** Reliability ratings for the given shops (active shops only). */
export async function ratingsFor(shopIds: string[]): Promise<Map<string, ShopRating>> {
  if (!shopIds.length) return new Map();
  return withRole('app_anon', null, async (db) => {
    const { rows } = await db.query<ShopRating>(
      'select * from public.shop_ratings where shop_id = any($1::uuid[])', [shopIds]);
    return new Map(rows.map((r) => [r.shop_id, r]));
  });
}

/** Drop-off spots left for a job on a date (0 when the shop doesn't offer drop-off then). */
export async function dropoffSpots(jobId: string, date: string): Promise<number> {
  return withRole('app_anon', null, async (db) => {
    const { rows } = await db.query<{ n: number }>('select public.dropoff_spots_left($1, $2::date) as n', [jobId, date]);
    return rows[0]?.n ?? 0;
  });
}

export type DropoffWindow = { d_from: string; d_until: string; d_ready_by: string };
export type UpcomingDropoff = DropoffWindow & { date: string; spots: number };

/** The drop-off window a shop uses on a date (dates the shop picked can differ from its weekly times). */
export async function dropoffWindow(shopId: string, date: string): Promise<DropoffWindow | null> {
  return withRole('app_anon', null, async (db) =>
    (await db.query<DropoffWindow>(
      `select d_from::text, d_until::text, d_ready_by::text from public.dropoff_window($1, $2::date)`, [shopId, date])).rows[0] ?? null);
}

/** A shop's next days with drop-off spots. */
export async function upcomingDropoffs(shopId: string, days = 21): Promise<UpcomingDropoff[]> {
  return withRole('app_anon', null, async (db) =>
    (await db.query<UpcomingDropoff>(
      `select to_char(date, 'YYYY-MM-DD') as date, spots, d_from::text, d_until::text, d_ready_by::text
         from public.upcoming_dropoff_days($1, $2)`, [shopId, days])).rows);
}

/** shop id → logo version, for live shops that have a logo. */
export async function logosFor(shopIds: string[]): Promise<Map<string, Date>> {
  if (!shopIds.length) return new Map();
  return withRole('app_anon', null, async (db) => {
    const { rows } = await db.query<{ id: string; logo_updated_at: Date }>(
      'select id, logo_updated_at from public.public_shops where id = any($1::uuid[]) and logo_updated_at is not null', [shopIds]);
    return new Map(rows.map((r) => [r.id, r.logo_updated_at]));
  });
}

/** The time zone drivers searching near a point are in (the nearest live shop's). */
export async function timeZoneNear(lat: number, lng: number): Promise<string> {
  return withRole('app_anon', null, async (db) =>
    (await db.query<{ tz: string }>('select public.time_zone_near($1, $2) as tz', [lat, lng])).rows[0]?.tz ?? 'America/Halifax');
}
