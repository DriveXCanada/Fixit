import 'server-only';
import { invoiceTotals, type PaymentMethod } from '@/lib/billing';
import { withRole } from '@/lib/db';

// Monthly numbers for the owner to bill shops from. Nothing here takes payment.

export type ReportRow = {
  shop_id: string; shop_name: string; shop_status: string; billing_email: string;
  requests: number; completed: number; no_show: number; declined: number; expired: number; cancelled: number;
  unmarked: number; disputes: number; rate_cents: number; fee_cents: number;
  featured: string | null; featured_cents: number; total_cents: number;
  payment_method: PaymentMethod | null; province: string; time_zone: string;
  tax_name: string; hst_cents: number; card_fee_cents: number; due_cents: number; // added here from invoiceTotals()
};

export type ReportBooking = {
  start_at: Date; time_zone: string; shop_name: string; job_name: string; status: string; disputed: boolean;
};

const monthStart = (key: string) => `${key}-01`;

export async function monthlyReport(adminId: string, key: string): Promise<ReportRow[]> {
  return withRole('app_authenticated', adminId, async (db) => {
    const { rows } = await db.query<ReportRow>('select r.*, s.province, s.time_zone from public.admin_monthly_report($1::date) r join public.shops s on s.id = r.shop_id order by r.shop_name', [monthStart(key)]);
    return rows.map((r) => {
      const t = invoiceTotals(r.total_cents, r.payment_method, r.province);
      return { ...r, tax_name: t.taxName, hst_cents: t.hst, card_fee_cents: t.cardFee, due_cents: t.total };
    });
  });
}

/** Completed and no-show bookings for the month, one line each (no driver contact details). */
export async function monthlyBookings(adminId: string, key: string): Promise<ReportBooking[]> {
  return withRole('app_authenticated', adminId, async (db) => {
    const { rows } = await db.query<ReportBooking>(
      `select b.start_at, s.time_zone, s.name as shop_name, j.name as job_name, b.status,
              (b.status = 'no_show' and exists (select 1 from public.feedback f where f.booking_id = b.id and f.served = 'yes')) as disputed
         from public.bookings b
         join public.shops s on s.id = b.shop_id
         join public.jobs j on j.id = b.job_id
        where b.status in ('completed', 'no_show')
          and b.start_at >= ($1::date)::timestamp at time zone s.time_zone
          and b.start_at < ($1::date + interval '1 month')::timestamp at time zone s.time_zone
        order by s.name, b.start_at`,
      [monthStart(key)],
    );
    return rows;
  });
}

export function totals(rows: ReportRow[]) {
  const sum = (k: keyof ReportRow) => rows.reduce((n, r) => n + (r[k] as number), 0);
  return {
    requests: sum('requests'), completed: sum('completed'), no_show: sum('no_show'), declined: sum('declined'),
    expired: sum('expired'), cancelled: sum('cancelled'), unmarked: sum('unmarked'), disputes: sum('disputes'),
    fee_cents: sum('fee_cents'), featured_cents: sum('featured_cents'), total_cents: sum('total_cents'),
    hst_cents: sum('hst_cents'), card_fee_cents: sum('card_fee_cents'), due_cents: sum('due_cents'),
    featured: rows.filter((r) => r.featured).length,
  };
}

function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // keep spreadsheets from running it as a formula
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toCsv(header: string[], lines: unknown[][]): string {
  return [header, ...lines].map((l) => l.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
