import 'server-only';
import { config } from '@/lib/config';
import { normalizePostalCode } from '@/lib/format';

export type Point = { lat: number; lng: number };

// Approximate centres of HRM postal areas (first three characters of the
// postal code). Good enough for "nearest first" and a distance in km; set
// MAPBOX_TOKEN for street-level geocoding of shop addresses.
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

/** Shop address → point. Mapbox when configured, else the postal area centre. */
export async function geocodeShop(address: string, city: string, postalCode: string): Promise<Point | null> {
  const token = config.mapboxToken();
  if (token) {
    try {
      const q = encodeURIComponent(`${address}, ${city}, NS ${postalCode}, Canada`);
      const res = await fetch(
        `https://api.mapbox.com/search/geocode/v6/forward?q=${q}&country=ca&limit=1&access_token=${token}`,
        { signal: AbortSignal.timeout(5000) },
      );
      if (res.ok) {
        const data = (await res.json()) as { features?: { geometry: { coordinates: [number, number] } }[] };
        const c = data.features?.[0]?.geometry.coordinates;
        if (c) return { lng: c[0], lat: c[1] };
      }
    } catch (err) {
      console.error('geocoding failed, using postal area', err);
    }
  }
  return FSA[postalCode.replace(/\s/g, '').slice(0, 3).toUpperCase()] ?? null;
}
