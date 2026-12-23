// Input normalizers shared by forms. Each returns null when the input is invalid.

export function normalizePhone(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (!/^[2-9]\d{9}$/.test(ten)) return null;
  return `+1${ten}`;
}

export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return '';
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}

export function normalizePostalCode(input: string): string | null {
  const s = input.toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(s)) return null;
  return `${s.slice(0, 3)} ${s.slice(3)}`;
}

export function normalizeEmail(input: string): string | null {
  const s = input.trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? s : null;
}

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/g, '') || 'shop'
  );
}

export const JOB_CATEGORIES = {
  oil_change: 'Oil change',
  tires: 'Tires',
  brakes: 'Brakes',
  battery: 'Battery',
  diagnostic: 'Diagnostic',
  inspection: 'Inspection',
  other: 'Other',
} as const;
export type JobCategory = keyof typeof JOB_CATEGORIES;

export function isJobCategory(v: string): v is JobCategory {
  return Object.hasOwn(JOB_CATEGORIES, v);
}

export function str(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
}

/** Province or territory from a postal code's first letter (X: NT, except X0A–X0C: NU). */
export function provinceFromPostal(postal: string): string | null {
  const s = postal.toUpperCase().replace(/\s/g, '');
  if (/^X0[ABC]/.test(s)) return 'NU';
  return ({ A: 'NL', B: 'NS', C: 'PE', E: 'NB', G: 'QC', H: 'QC', J: 'QC', K: 'ON', L: 'ON', M: 'ON', N: 'ON', P: 'ON',
            R: 'MB', S: 'SK', T: 'AB', V: 'BC', X: 'NT', Y: 'YT' } as Record<string, string>)[s[0]] ?? null;
}

export const PROVINCE_NAME: Record<string, string> = {
  NL: 'Newfoundland and Labrador', NS: 'Nova Scotia', PE: 'Prince Edward Island', NB: 'New Brunswick', QC: 'Quebec',
  ON: 'Ontario', MB: 'Manitoba', SK: 'Saskatchewan', AB: 'Alberta', BC: 'British Columbia', YT: 'Yukon',
  NT: 'Northwest Territories', NU: 'Nunavut',
};

/** Provinces on Atlantic time like Halifax (the only time zone the app shows for now). */
export const ATLANTIC_TIME_PROVINCES = new Set(['NS', 'NB', 'PE']);
