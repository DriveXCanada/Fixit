// Times are shown in the shop's own time zone (shops.time_zone); every
// formatter takes it as `tz`. TZ (Halifax) is Squeeze-In's own business clock:
// billing months, featured periods and admin-only times.
export const TZ = 'America/Halifax';

const fmtCache = new Map<string, Intl.DateTimeFormat>();
const fmt = (tz: string | null | undefined, key: string, opts: Intl.DateTimeFormatOptions) => {
  const zone = tz || TZ;
  const k = `${zone}|${key}`;
  let f = fmtCache.get(k);
  if (!f) { f = new Intl.DateTimeFormat('en-CA', { timeZone: zone, ...opts }); fmtCache.set(k, f); }
  return f;
};
const monthFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', month: 'long', year: 'numeric' });

export const toDate = (d: Date | string) => (typeof d === 'string' ? new Date(d) : d);

/** 9:15 a.m. → "9:15am" */
export function formatTime(d: Date | string, tz?: string | null): string {
  return fmt(tz, 't', { hour: 'numeric', minute: '2-digit', hour12: true }).format(toDate(d))
    .replace(/\s*a\.?m\.?/i, 'am').replace(/\s*p\.?m\.?/i, 'pm').replace(':00', '');
}
/** "Mon, Dec 7" */
export function formatDay(d: Date | string, tz?: string | null): string {
  return fmt(tz, 'd', { weekday: 'short', month: 'short', day: 'numeric' }).format(toDate(d));
}
/** "Monday, December 7" */
export function formatLongDay(d: Date | string, tz?: string | null): string {
  return fmt(tz, 'ld', { weekday: 'long', month: 'long', day: 'numeric' }).format(toDate(d));
}
/** "Mon, Dec 7, 9:15am" */
export function formatDateTime(d: Date | string, tz?: string | null): string {
  return `${formatDay(d, tz)}, ${formatTime(d, tz)}`;
}
/** YYYY-MM-DD in the given time zone (Halifax by default) */
export function ymd(d: Date | string = new Date(), tz?: string | null): string {
  return fmt(tz, 'ymd', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(toDate(d));
}
/** 24-hour "HH:MM" in the given time zone. */
export function clock24(d: Date | string, tz?: string | null): string {
  return fmt(tz, 'h23', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(toDate(d));
}
/** Short zone name at that moment, e.g. "PST", "AST", "NDT". */
export function zoneAbbr(tz: string | null | undefined, d: Date | string = new Date()): string {
  const parts = fmt(tz, 'z', { timeZoneName: 'short' }).formatToParts(toDate(d));
  return parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
}
/** Plain-language zone names for the time zones shops can be in. */
export const TIME_ZONES: Record<string, string> = {
  'America/St_Johns': 'Newfoundland time',
  'America/Halifax': 'Atlantic time (Halifax)',
  'America/Moncton': 'Atlantic time (Moncton)',
  'America/Glace_Bay': 'Atlantic time (Cape Breton)',
  'America/Goose_Bay': 'Atlantic time (Labrador)',
  'America/Toronto': 'Eastern time',
  'America/Atikokan': 'Eastern standard time, no DST (Atikokan)',
  'America/Winnipeg': 'Central time',
  'America/Regina': 'Saskatchewan (Central standard, no DST)',
  'America/Swift_Current': 'Saskatchewan (Swift Current)',
  'America/Edmonton': 'Mountain time',
  'America/Creston': 'Mountain standard, no DST (Creston)',
  'America/Dawson_Creek': 'Mountain standard, no DST (Dawson Creek)',
  'America/Fort_Nelson': 'Mountain standard, no DST (Fort Nelson)',
  'America/Vancouver': 'Pacific time',
  'America/Whitehorse': 'Yukon time',
  'America/Dawson': 'Yukon time (Dawson)',
  'America/Inuvik': 'Mountain time (Inuvik)',
  'America/Iqaluit': 'Eastern time (Iqaluit)',
  'America/Rankin_Inlet': 'Central time (Rankin Inlet)',
  'America/Cambridge_Bay': 'Mountain time (Cambridge Bay)',
};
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
export function dropoffText(from: string | Date, until: string | Date, readyBy: string | Date, tz?: string | null): string {
  const c = (v: string | Date) => (typeof v === 'string' ? clock(v) : formatTime(v, tz));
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

type WhenFields = {
  start_at: Date | string; end_at: Date | string; is_dropoff?: boolean; dropoff_until?: Date | string | null;
  /** The shop's time zone (Halifax if missing). */
  time_zone?: string | null;
};
/** "Monday, December 7 at 9:15am", or for a drop-off "Monday, December 7 (drop-off): drop off 7:30–9am, ready by 5pm". */
export function bookingWhen(b: WhenFields): string {
  if (b.is_dropoff && b.dropoff_until) {
    return `${formatLongDay(b.start_at, b.time_zone)} (drop-off): ${dropoffText(toDate(b.start_at), toDate(b.dropoff_until), toDate(b.end_at), b.time_zone).replace('Drop off', 'drop off')}`;
  }
  return `${formatLongDay(b.start_at, b.time_zone)} at ${formatTime(b.start_at, b.time_zone)}`;
}
/** Short form for texts: "Mon, Dec 7, 9:15am" or "Mon, Dec 7, drop off 7:30–9am, ready by 5pm". */
export function bookingWhenShort(b: WhenFields): string {
  if (b.is_dropoff && b.dropoff_until) {
    return `${formatDay(b.start_at, b.time_zone)}, ${dropoffText(toDate(b.start_at), toDate(b.dropoff_until), toDate(b.end_at), b.time_zone).replace('Drop off', 'drop off')}`;
  }
  return formatDateTime(b.start_at, b.time_zone);
}

/** "5:47pm" today, otherwise "Mon, Dec 21, 5:47pm", so an older time never reads as today's. */
export function formatWhen(d: Date | string, tz?: string | null): string {
  return ymd(d, tz) === ymd(new Date(), tz) ? formatTime(d, tz) : formatDateTime(d, tz);
}

/** " PST" after a time when the shop isn't on Halifax time (for admin pages that list many shops); "" otherwise. */
export function zoneNote(tz: string | null | undefined, d: Date | string = new Date()): string {
  return tz && tz !== TZ ? ` ${zoneAbbr(tz, d)}` : '';
}
