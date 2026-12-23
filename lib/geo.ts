import 'server-only';
import { appUrl } from '@/lib/config';
import { normalizePostalCode, PROVINCE_NAME, provinceFromPostal } from '@/lib/format';
import { withRole } from '@/lib/db';

export type Point = { lat: number; lng: number };

// Locations without any paid service or key:
//  - Shop addresses and driver-typed street addresses are looked up with
//    OpenStreetMap's free Nominatim service (no key; at most one request a
//    second, so lookups are queued and cached).
//  - Drivers can also share their phone's location ("Use my location").
//  - Postal codes and area names use the approximate centres below, which
//    need no lookup at all and are the fallback when Nominatim can't help.
// Approximate centres of HRM postal areas (first three characters of the postal code).
const FSA: Record<string, Point> = {
  B3H: { lat: 44.637, lng: -63.582 }, B3J: { lat: 44.648, lng: -63.575 }, B3K: { lat: 44.660, lng: -63.598 },
  B3L: { lat: 44.648, lng: -63.612 }, B3M: { lat: 44.665, lng: -63.645 }, B3N: { lat: 44.636, lng: -63.625 },
  B3P: { lat: 44.612, lng: -63.612 }, B3R: { lat: 44.600, lng: -63.600 }, B3S: { lat: 44.648, lng: -63.665 },
  B3T: { lat: 44.660, lng: -63.730 }, B3V: { lat: 44.560, lng: -63.700 }, B3Z: { lat: 44.680, lng: -63.870 },
  B4A: { lat: 44.730, lng: -63.660 }, B4B: { lat: 44.715, lng: -63.695 }, B4C: { lat: 44.770, lng: -63.680 },
  B4E: { lat: 44.790, lng: -63.700 }, B4G: { lat: 44.830, lng: -63.690 }, B2V: { lat: 44.672, lng: -63.490 },
  B2W: { lat: 44.660, lng: -63.525 }, B2X: { lat: 44.700, lng: -63.555 }, B2Y: { lat: 44.670, lng: -63.570 },
  B2Z: { lat: 44.640, lng: -63.420 }, B3A: { lat: 44.685, lng: -63.575 }, B3B: { lat: 44.705, lng: -63.580 },
  B3E: { lat: 44.740, lng: -63.310 }, B3G: { lat: 44.610, lng: -63.490 }, B2R: { lat: 44.810, lng: -63.615 },
  B2T: { lat: 44.910, lng: -63.540 },
};

export const AREAS: Record<string, Point> = {
  Halifax: { lat: 44.648, lng: -63.575 },
  'Halifax North End': FSA.B3K,
  'Halifax South End': FSA.B3H,
  'Clayton Park': FSA.B3M,
  Fairview: { lat: 44.660, lng: -63.625 },
  'Bayers Lake': FSA.B3S,
  Spryfield: FSA.B3P,
  Armdale: FSA.B3N,
  Timberlea: FSA.B3T,
  Tantallon: FSA.B3Z,
  Bedford: FSA.B4A,
  Sackville: FSA.B4C,
  'Fall River': FSA.B2R,
  Dartmouth: FSA.B2Y,
  Burnside: FSA.B3B,
  'Cole Harbour': FSA.B2V,
  'Eastern Passage': FSA.B3G,
  'Porters Lake': FSA.B3E,
};

/** A postal code or area name typed by a driver → a point, or null. */
export function locate(query: string): (Point & { label: string }) | null {
  const q = query.trim();
  if (!q) return null;
  const pc = normalizePostalCode(q) ?? (/^[a-z]\d[a-z]$/i.test(q) ? q.toUpperCase() : null);
  if (pc) {
    const p = FSA[pc.slice(0, 3)];
    return p ? { ...p, label: pc } : null;
  }
  const name = Object.keys(AREAS).find((a) => a.toLowerCase() === q.toLowerCase())
    ?? Object.keys(AREAS).find((a) => a.toLowerCase().startsWith(q.toLowerCase()));
  return name ? { ...AREAS[name], label: name } : null;
}

// Canada, roughly. Nova Scotia is kept for callers that ask.
const CANADA_BOX = { west: -141.1, south: 41.6, east: -52.5, north: 83.2 };
export const inCanada = (p: Point) =>
  p.lat >= CANADA_BOX.south && p.lat <= CANADA_BOX.north && p.lng >= CANADA_BOX.west && p.lng <= CANADA_BOX.east;
const NS_BOX = { west: -66.5, south: 43.3, east: -59.6, north: 47.1 };
export const inNovaScotia = (p: Point) =>
  p.lat >= NS_BOX.south && p.lat <= NS_BOX.north && p.lng >= NS_BOX.west && p.lng <= NS_BOX.east;

const nominatimUrl = () => (process.env.NOMINATIM_URL ?? 'https://nominatim.openstreetmap.org').replace(/\/+$/, '');
const cache = new Map<string, { p: Point | null; at: number }>();
let queue: Promise<unknown> = Promise.resolve();
let lastCall = 0;

// Lookups prefer places near where shops are listed (so "Windsor" means Windsor NS while every
// shop is in Nova Scotia), and this area grows on its own as shops join elsewhere.
let preferBox: { box: string; at: number } | null = null;
async function preferredArea(): Promise<string> {
  if (preferBox && Date.now() - preferBox.at < 10 * 60_000) return preferBox.box;
  let box = `${NS_BOX.west},${NS_BOX.north},${NS_BOX.east},${NS_BOX.south}`;
  try {
    const r = await withRole('app_service', null, async (db) =>
      (await db.query<{ w: number; s: number; e: number; n: number }>(
        `select min(lng) - 1 as w, min(lat) - 1 as s, max(lng) + 1 as e, max(lat) + 1 as n
           from public.shops where status = 'active' and lat is not null`)).rows[0]);
    if (r?.w != null) box = `${r.w},${r.n},${r.e},${r.s}`;
  } catch { /* keep the default */ }
  preferBox = { box, at: Date.now() };
  return box;
}

const DAY = 86_400_000;
async function cachedLookup(key: string): Promise<{ p: Point | null } | null> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (hit.p ? 30 : 1) * DAY) return { p: hit.p };
  try {
    const row = await withRole('app_service', null, async (db) =>
      (await db.query<{ lat: number | null; lng: number | null; looked_up_at: Date }>(
        'select lat, lng, looked_up_at from public.geocode_cache where query = $1', [key])).rows[0]);
    if (row) {
      const p = row.lat != null && row.lng != null ? { lat: row.lat, lng: row.lng } : null;
      if (Date.now() - row.looked_up_at.getTime() < (p ? 90 : 1) * DAY) {
        cache.set(key, { p, at: Date.now() });
        return { p };
      }
    }
  } catch { /* the database cache is best-effort */ }
  return null;
}
async function remember(key: string, p: Point | null): Promise<void> {
  if (cache.size > 5000) cache.clear();
  cache.set(key, { p, at: Date.now() });
  await withRole('app_service', null, (db) =>
    db.query(`insert into public.geocode_cache (query, lat, lng) values ($1, $2, $3)
              on conflict (query) do update set lat = excluded.lat, lng = excluded.lng, looked_up_at = now()`,
      [key, p?.lat ?? null, p?.lng ?? null])).catch(() => {});
}

/**
 * Street address or place → point in Canada, using OpenStreetMap Nominatim
 * (or NOMINATIM_URL). Calls are queued at most one a second per instance and
 * cached in the database for every instance. Returns null when not found or
 * the service is unavailable.
 */
export async function geocodeAddress(query: string): Promise<Point | null> {
  const key = query.trim().toLowerCase().replace(/\s+/g, ' ');
  if (key.length < 4) return null;
  const known = await cachedLookup(key);
  if (known) return known.p;
  const run = async (): Promise<Point | null> => {
    const again = cache.get(key);
    if (again) return again.p;
    const wait = lastCall + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    const params = new URLSearchParams({ q: query, format: 'jsonv2', limit: '1', countrycodes: 'ca', viewbox: await preferredArea() });
    try {
      const res = await fetch(`${nominatimUrl()}/search?${params}`, {
        headers: { 'User-Agent': `Squeeze-In/1.0 (${appUrl()})`, 'Accept-Language': 'en-CA' },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { lat: string; lon: string }[];
      const p = data[0] ? { lat: Number(data[0].lat), lng: Number(data[0].lon) } : null;
      const ok = p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && inCanada(p) ? p : null;
      await remember(key, ok);
      return ok;
    } catch (err) {
      console.error('address lookup failed', (err as Error).message);
      return null;  // not cached: try again next time
    }
  };
  const result = queue.then(run, run);
  queue = result.catch(() => null);
  return result;
}

/**
 * Where a driver is searching from: their phone's location ("near" as
 * "lat,lng"), a postal code or area (no lookup needed), or a street address.
 */
export async function locatePlace(where: string, near?: string | null): Promise<(Point & { label: string }) | null> {
  const m = /^\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*$/.exec(near ?? '');
  if (m) {
    const p = { lat: Number(m[1]), lng: Number(m[2]) };
    if (inCanada(p)) return { ...p, label: 'your location' };
  }
  const quick = locate(where);
  if (quick) return quick;
  const q = where.trim();
  // A postal code outside the built-in list: look it up (the full code, then its first three characters).
  const pc = normalizePostalCode(q);
  if (pc) {
    const prov = PROVINCE_NAME[provinceFromPostal(pc) ?? ''] ?? '';
    const p = await geocodeAddress(`${pc}, ${prov}, Canada`) ?? await geocodeAddress(`${pc.slice(0, 3)}, ${prov}, Canada`);
    return p ? { ...p, label: pc } : null;
  }
  if (q.length < 3 || !/[a-z]/i.test(q)) return null;
  const p = await geocodeAddress(q);
  return p ? { ...p, label: q } : null;
}

/** Shop address → point and whether it is street-level. Falls back to the postal area centre. */
export async function geocodeShop(address: string, city: string, postalCode: string): Promise<(Point & { precise: boolean }) | null> {
  const province = PROVINCE_NAME[provinceFromPostal(postalCode) ?? ''] ?? 'Canada';
  const street = await geocodeAddress(`${address}, ${city}, ${province} ${postalCode}`)
    ?? await geocodeAddress(`${address}, ${city}, ${province}`);
  if (street) return { ...street, precise: true };
  const area = FSA[postalCode.replace(/\s/g, '').slice(0, 3).toUpperCase()]
    ?? await geocodeAddress(`${city}, ${province}`);
  return area ? { ...area, precise: false } : null;
}
