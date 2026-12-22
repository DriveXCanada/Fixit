// All times shown to people are Halifax time.
export const TZ = 'America/Halifax';

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, ...opts });

const dayFmt = fmt({ weekday: 'short', month: 'short', day: 'numeric' });
const longDayFmt = fmt({ weekday: 'long', month: 'long', day: 'numeric' });
const timeFmt = fmt({ hour: 'numeric', minute: '2-digit', hour12: true });
const ymdFmt = fmt({ year: 'numeric', month: '2-digit', day: '2-digit' });
const monthFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', month: 'long', year: 'numeric' });

export const toDate = (d: Date | string) => (typeof d === 'string' ? new Date(d) : d);

/** 9:15 a.m. → "9:15am" */
export function formatTime(d: Date | string): string {
  return timeFmt.format(toDate(d)).replace(/\s*a\.?m\.?/i, 'am').replace(/\s*p\.?m\.?/i, 'pm').replace(':00', '');
}
/** "Mon, Dec 7" */
export function formatDay(d: Date | string): string {
  return dayFmt.format(toDate(d));
}
/** "Monday, December 7" */
export function formatLongDay(d: Date | string): string {
  return longDayFmt.format(toDate(d));
}
/** "Mon, Dec 7, 9:15am" */
export function formatDateTime(d: Date | string): string {
  return `${formatDay(d)}, ${formatTime(d)}`;
}
/** YYYY-MM-DD in Halifax */
export function ymd(d: Date | string = new Date()): string {
  return ymdFmt.format(toDate(d));
}
/** "November 2026" for a month (a YYYY-MM or YYYY-MM-DD, or a Date at month start) */
export function formatMonth(d: Date | string): string {
  const s = typeof d === 'string' ? d : d.toISOString();
  return monthFmt.format(new Date(`${s.slice(0, 7)}-01T12:00:00Z`));
}
/** YYYY-MM for the Halifax month `offset` months from now (0 = this month). */
export function monthKey(offset = 0): string {
  const [y, m] = ymd().split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + offset, 1));
  return d.toISOString().slice(0, 7);
}
export function isMonthKey(s: string | undefined | null): s is string {
  return !!s && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}
/** Shift a YYYY-MM key by n months. */
export function shiftMonth(key: string, n: number): string {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}
export function addDays(ymdStr: string, n: number): string {
  const d = new Date(`${ymdStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function isYmd(s: string | undefined | null): s is string {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`));
}

export function money(cents: number): string {
  return new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(cents / 100);
}

/**
 * Nova Scotia HST (14% since April 1, 2025). Shops enter prices before tax;
 * drivers see them with HST included. Change here if the rate changes.
 */
export const HST_RATE = 0.14;
export const HST_LABEL = `${Math.round(HST_RATE * 100)}% HST`;

/** A before-tax amount with HST added, to the cent. */
export function withHst(cents: number): number {
  return Math.round(cents * (1 + HST_RATE));
}

/** "$91.19 incl. HST" or "From $91.19 incl. HST" (from a $79.99 before-tax price); null when unpriced. */
export function priceText(cents: number | null | undefined, isFrom = false): string | null {
  if (cents == null) return null;
  return `${isFrom ? 'From ' : ''}${money(withHst(cents))} incl. HST`;
}

/** "79.99", "$79.99", "80" → cents. "" → null (no price). NaN when it isn't a price. */
export function parsePrice(input: string): number | null {
  const s = input.replace(/[$,\s]/g, '');
  if (!s) return null;
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.round(Number(s) * 100);
}

/** "07:30:00" (a Postgres time) → "7:30am"; "17:00" → "5pm". */
export function clock(t: string): string {
  const [h, m] = t.split(':').map(Number);
  const suffix = h < 12 ? 'am' : 'pm';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m ? `${h12}:${String(m).padStart(2, '0')}${suffix}` : `${h12}${suffix}`;
}

/** "Drop off 7:30–9am, ready by 5pm" from Postgres times or booking timestamps. */
export function dropoffText(from: string | Date, until: string | Date, readyBy: string | Date): string {
  const c = (v: string | Date) => (typeof v === 'string' ? clock(v) : formatTime(v));
  const [a, b] = [c(from), c(until)];
  // "7:30–9am" when both are am/pm alike
  const sameHalf = a.slice(-2) === b.slice(-2);
  return `Drop off ${sameHalf ? a.slice(0, -2) : a}–${b}, ready by ${c(readyBy)}`;
}

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
/** ISO weekday numbers (1 = Monday) → "Mon–Fri", "Mon–Sat", "Mon, Wed, Fri". */
export function weekdaysText(days: number[]): string {
  const d = [...new Set(days)].sort((x, y) => x - y);
  if (!d.length) return 'no days';
  const consecutive = d.every((v, i) => i === 0 || v === d[i - 1] + 1);
  if (consecutive && d.length > 2) return `${WEEKDAYS[d[0] - 1]}–${WEEKDAYS[d[d.length - 1] - 1]}`;
  return d.map((v) => WEEKDAYS[v - 1]).join(', ');
}

type WhenFields = { start_at: Date | string; end_at: Date | string; is_dropoff?: boolean; dropoff_until?: Date | string | null };
/** "Monday, December 7 at 9:15am", or for a drop-off "Monday, December 7 (drop-off): drop off 7:30–9am, ready by 5pm". */
export function bookingWhen(b: WhenFields): string {
  if (b.is_dropoff && b.dropoff_until) {
    return `${formatLongDay(b.start_at)} (drop-off): ${dropoffText(toDate(b.start_at), toDate(b.dropoff_until), toDate(b.end_at)).replace('Drop off', 'drop off')}`;
  }
  return `${formatLongDay(b.start_at)} at ${formatTime(b.start_at)}`;
}
/** Short form for texts: "Mon, Dec 7, 9:15am" or "Mon, Dec 7, drop off 7:30–9am, ready by 5pm". */
export function bookingWhenShort(b: WhenFields): string {
  if (b.is_dropoff && b.dropoff_until) {
    return `${formatDay(b.start_at)}, ${dropoffText(toDate(b.start_at), toDate(b.dropoff_until), toDate(b.end_at)).replace('Drop off', 'drop off')}`;
  }
  return formatDateTime(b.start_at);
}

/** "5:47pm" today, otherwise "Mon, Dec 21, 5:47pm", so an older time never reads as today's. */
export function formatWhen(d: Date | string): string {
  return ymd(d) === ymd() ? formatTime(d) : formatDateTime(d);
}
