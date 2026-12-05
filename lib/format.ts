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
