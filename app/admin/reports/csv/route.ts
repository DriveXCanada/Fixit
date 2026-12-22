import { requireAdmin } from '@/lib/admin';
import { monthlyBookings, monthlyReport, toCsv, totals } from '@/lib/reports';
import { isMonthKey, monthKey, TZ } from '@/lib/time';

export const dynamic = 'force-dynamic';

const dollars = (cents: number) => (cents / 100).toFixed(2);
const local = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});

export async function GET(req: Request) {
  const admin = await requireAdmin();
  const url = new URL(req.url);
  const m = url.searchParams.get('month');
  const month = isMonthKey(m) ? m : monthKey();
  const detail = url.searchParams.get('detail') === '1';

  let csv: string;
  let name: string;
  if (detail) {
    const rows = await monthlyBookings(admin.id, month);
    csv = toCsv(
      ['month', 'appointment (Halifax)', 'shop', 'job', 'status', 'driver says served', 'amount'],
      rows.map((r) => [
        month, local.format(r.start_at).replace(',', ''), r.shop_name, r.job_name,
        r.status === 'no_show' ? 'no-show' : r.status, r.disputed ? 'yes' : '', r.status === 'completed' ? '4.99' : '0.00',
      ]),
    );
    name = `squeeze-in-bookings-${month}.csv`;
  } else {
    const rows = (await monthlyReport(admin.id, month)).filter((r) => r.requests > 0 || r.featured_cents > 0);
    const t = totals(rows);
    csv = toCsv(
      ['month', 'shop', 'billing email', 'shop status', 'completed', 'rate', 'bookings amount', 'featured', 'featured amount',
        'total to bill', 'pays by', 'HST', 'card fee', 'total due', 'no-shows', 'disputed no-shows',
        'not marked yet', 'declined', 'expired', 'cancelled', 'requests'],
      [
        ...rows.map((r) => [
          month, r.shop_name, r.billing_email, r.shop_status, r.completed, dollars(r.rate_cents), dollars(r.fee_cents),
          r.featured === 'full' ? 'full month' : r.featured === 'second' ? 'second half' : '', dollars(r.featured_cents), dollars(r.total_cents),
          r.payment_method === 'card' ? 'credit card' : r.payment_method === 'etransfer' ? 'e-transfer' : '',
          dollars(r.hst_cents), dollars(r.card_fee_cents), dollars(r.due_cents),
          r.no_show, r.disputes, r.unmarked, r.declined, r.expired, r.cancelled, r.requests,
        ]),
        [month, 'TOTAL', '', '', t.completed, '', dollars(t.fee_cents), t.featured, dollars(t.featured_cents), dollars(t.total_cents), '', dollars(t.hst_cents), dollars(t.card_fee_cents), dollars(t.due_cents), t.no_show, t.disputes, t.unmarked,
          t.declined, t.expired, t.cancelled, t.requests],
      ],
    );
    name = `squeeze-in-shop-totals-${month}.csv`;
  }
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
    },
  });
}
