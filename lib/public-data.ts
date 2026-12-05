import 'server-only';
import { withRole } from '@/lib/db';

export type Opening = {
  shop_id: string; shop_slug: string; shop_name: string; address: string; distance_km: number | null;
  job_id: string; job_name: string; duration_minutes: number; start_times: Date[];
  price_cents: number | null; price_is_from: boolean;
};

export async function searchOpenings(
  date: string, category: string, lat: number | null, lng: number | null, radiusKm = 40, maxTimes = 6,
): Promise<Opening[]> {
  return withRole('app_anon', null, async (db) => {
    const { rows } = await db.query<Opening>(
      'select * from public.search_openings($1::date, $2::public.job_category, $3, $4, $5, $6)',
      [date, category, lat, lng, radiusKm, maxTimes],
    );
    return rows;
  });
}

export type PublicShop = {
  id: string; slug: string; name: string; address_line: string; city: string; province: string;
  postal_code: string; phone: string; hours: string | null; makes_serviced: string[];
};
export type PublicJob = {
  id: string; shop_id: string; name: string; category: string; duration_minutes: number;
  price_cents: number | null; price_is_from: boolean;
};

export async function shopBySlug(slug: string): Promise<{ shop: PublicShop; jobs: PublicJob[] } | null> {
  return withRole('app_anon', null, async (db) => {
    const s = await db.query<PublicShop>(
      `select id, slug, name, address_line, city, province, postal_code, phone, hours, makes_serviced
         from public.public_shops where slug = $1`, [slug]);
    if (!s.rows[0]) return null;
    const j = await db.query<PublicJob>(
      'select id, shop_id, name, category, duration_minutes, price_cents, price_is_from from public.public_jobs where shop_id = $1 order by name',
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
    const { rows } = await db.query<PublicJob & { shop_name: string; shop_slug: string; address: string }>(
      `select j.id, j.shop_id, j.name, j.category, j.duration_minutes, j.price_cents, j.price_is_from, s.name as shop_name, s.slug as shop_slug,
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
