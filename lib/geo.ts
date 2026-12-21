import 'server-only';
import { appUrl } from '@/lib/config';
import { normalizePostalCode } from '@/lib/format';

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

// Nova Scotia, roughly: lookups are limited to this box.
const NS_BOX = { west: -66.5, south: 43.3, east: -59.6, north: 47.1 };
export const inNovaScotia = (p: Point) =>
  p.lat >= NS_BOX.south && p.lat <= NS_BOX.north && p.lng >= NS_BOX.west && p.lng <= NS_BOX.east;

const nominatimUrl = () => (process.env.NOMINATIM_URL ?? 'https://nominatim.openstreetmap.org').replace(/\/+$/, '');
const cache = new Map<string, { p: Point | null; at: number }>();
let queue: Promise<unknown> = Promise.resolve();
let lastCall = 0;

/**
 * Street address → point, using OpenStreetMap Nominatim. Calls are queued at
 * most one a second (Nominatim's usage policy) and cached for a week.
 * Returns null when not found or the service is unavailable.
 */
export async function geocodeAddress(query: string): Promise<Point | null> {
  const key = query.trim().toLowerCase().replace(/\s+/g, ' ');
  if (key.length < 4) return null;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 7 * 86_400_000) return hit.p;
  const run = async (): Promise<Point | null> => {
    const wait = lastCall + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    const params = new URLSearchParams({
      q: query, format: 'jsonv2', limit: '1', countrycodes: 'ca', bounded: '1',
      viewbox: `${NS_BOX.west},${NS_BOX.north},${NS_BOX.east},${NS_BOX.south}`,
    });
    try {
      const res = await fetch(`${nominatimUrl()}/search?${params}`, {
        headers: { 'User-Agent': `Squeeze-In/1.0 (${appUrl()})`, 'Accept-Language': 'en-CA' },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { lat: string; lon: string }[];
      const p = data[0] ? { lat: Number(data[0].lat), lng: Number(data[0].lon) } : null;
      const ok = p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && inNovaScotia(p) ? p : null;
      if (cache.size > 2000) cache.clear();
      cache.set(key, { p: ok, at: Date.now() });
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
    if (inNovaScotia(p)) return { ...p, label: 'your location' };
  }
  const quick = locate(where);
  if (quick) return quick;
  const q = where.trim();
  if (q.length < 4 || !/[a-z]/i.test(q)) return null;
  const p = await geocodeAddress(/nova scotia|\bns\b/i.test(q) ? q : `${q}, Nova Scotia`);
  return p ? { ...p, label: q } : null;
}

/** Shop address → point and whether it is street-level. Falls back to the postal area centre. */
export async function geocodeShop(address: string, city: string, postalCode: string): Promise<(Point & { precise: boolean }) | null> {
  const street = await geocodeAddress(`${address}, ${city}, Nova Scotia ${postalCode}`)
    ?? await geocodeAddress(`${address}, ${city}, Nova Scotia`);
  if (street) return { ...street, precise: true };
  const area = FSA[postalCode.replace(/\s/g, '').slice(0, 3).toUpperCase()];
  return area ? { ...area, precise: false } : null;
}
