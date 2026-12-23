// A shop's public page details: about, links and weekly opening hours.
import { clock } from '@/lib/time';

/** ISO weekday ("1" = Monday … "7" = Sunday) → open and close, 24-hour "HH:MM". A missing day is closed. */
export type OpeningHours = Partial<Record<'1' | '2' | '3' | '4' | '5' | '6' | '7', { open: string; close: string }>>;
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

export type ShopLinks = { website: string | null; facebook: string | null; instagram: string | null; tiktok: string | null };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** "www.shop.ca" → "https://www.shop.ca"; null if it isn't a web address. */
export function normalizeWebsite(input: string): string | null | undefined {
  const s = input.trim();
  if (!s) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') || s.length > 300) return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}

/** A handle ("@shop", "shop") or profile link → the full https link on that site; undefined if it isn't one. */
export function normalizeSocial(site: 'facebook' | 'instagram' | 'tiktok', input: string): string | null | undefined {
  let s = input.trim();
  if (!s) return null;
  const host = { facebook: 'facebook.com', instagram: 'instagram.com', tiktok: 'tiktok.com' }[site];
  const m = new RegExp(`^(?:https?://)?(?:www\\.|m\\.)?(?:${host.replace('.', '\\.')}|fb\\.com)/(.+)$`, 'i').exec(s);
  if (m) s = m[1];
  else if (/[/.:]/.test(s.replace(/^@/, '').replace(/\./g, '')) || /^https?:/i.test(s)) return undefined;
  s = s.replace(/[?#].*$/, '').replace(/\/+$/, '');
  const handle = s.replace(/^@/, '');
  if (!handle || handle.length > 200 || !/^[\w.\-/]+$/.test(handle)) return undefined;
  if (site === 'tiktok') return `https://www.tiktok.com/@${handle}`;
  return `https://www.${host}/${handle}`;
}

/** Reads open_1/from_1/to_1 … from the form. Returns an error message for a bad day. */
export function readOpeningHours(form: FormData): OpeningHours | { error: string } {
  const out: OpeningHours = {};
  for (let d = 1; d <= 7; d++) {
    if (form.get(`open_${d}`) === null) continue;
    const open = String(form.get(`from_${d}`) ?? ''), close = String(form.get(`to_${d}`) ?? '');
    if (!TIME.test(open) || !TIME.test(close) || close <= open) {
      return { error: `Check ${DAY_NAMES[d - 1]}'s hours: closing must be after opening.` };
    }
    out[String(d) as keyof OpeningHours] = { open, close };
  }
  return out;
}

export function hasHours(h: OpeningHours | null | undefined): boolean {
  return !!h && Object.keys(h).length > 0;
}

/** Each day's hours, "8am–5pm" or "Closed". */
export function hoursByDay(h: OpeningHours): { day: string; iso: number; text: string }[] {
  return DAY_NAMES.map((day, i) => {
    const v = h[String(i + 1) as keyof OpeningHours];
    return { day, iso: i + 1, text: v ? `${clock(v.open)}–${clock(v.close)}` : 'Closed' };
  });
}

/** Open right now in the shop's time zone? Also the ISO weekday there today. */
export function openNow(h: OpeningHours, tz: string, now = new Date()): { open: boolean; today: number } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now);
  const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const today = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(wd) + 1;
  const t = `${parts.find((p) => p.type === 'hour')?.value}:${parts.find((p) => p.type === 'minute')?.value}`;
  const v = h[String(today) as keyof OpeningHours];
  return { open: !!v && t >= v.open && t < v.close, today };
}
