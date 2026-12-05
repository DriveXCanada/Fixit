import { config } from '@/lib/config';
import { withRole } from '@/lib/db';
import { getPortalContext } from '@/lib/shop';
import { formatMonth, money } from '@/lib/time';

export const metadata = { title: 'Billing · Squeeze-In' };

type Invoice = {
  id: string; month: string; completed_count: number; total_cents: number; tax_cents: number;
  status: string; stripe_payment_link: string | null; paid_at: Date | null;
};

export default async function BillingPage() {
  const { user, shop } = await getPortalContext();
  if (!shop) return null;
  const { tally, invoices } = await withRole('app_authenticated', user.id, async (db) => {
    const t = await db.query<{ unbilled_completed: number; unbilled_cents_before_tax: number; unpaid_invoices_cents: number }>(
      'select unbilled_completed, unbilled_cents_before_tax, unpaid_invoices_cents from public.shop_billing_tally where shop_id = $1',
      [shop.id],
    );
    const i = await db.query<Invoice>(
      `select id, to_char(month, 'YYYY-MM-DD') as month, completed_count, total_cents, tax_cents, status,
              stripe_payment_link, paid_at
         from public.invoices where shop_id = $1 and status <> 'draft' order by month desc`,
      [shop.id],
    );
    return { tally: t.rows[0], invoices: i.rows };
  });
  const etransfer = config.etransferEmail();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Billing</h1>
        <p className="mt-1 text-sm text-slate-600">
          $4.99 for each booking you mark completed, invoiced on the 1st of each month. Nothing else.
        </p>
      </div>
      <section className="grid grid-cols-2 gap-3">
        <div className="card">
          <p className="text-3xl font-bold">{tally?.unbilled_completed ?? 0}</p>
          <p className="text-sm text-slate-600">completed, not yet invoiced</p>
        </div>
        <div className="card">
          <p className="text-3xl font-bold">{money(tally?.unbilled_cents_before_tax ?? 0)}</p>
          <p className="text-sm text-slate-600">on your next invoice{config.taxRate() ? ', before HST' : ''}</p>
        </div>
      </section>
      {!!tally?.unpaid_invoices_cents && (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Unpaid invoices: <strong>{money(tally.unpaid_invoices_cents)}</strong>.
          {etransfer && <> Pay by Interac e-Transfer to <strong>{etransfer}</strong>, or by card using the link below.</>}
        </p>
      )}
      <section className="space-y-2">
        <h2 className="font-semibold">Invoices</h2>
        {invoices.length === 0 && <p className="text-sm text-slate-600">No invoices yet.</p>}
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {invoices.map((inv) => (
            <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <div>
                <p className="font-medium">{formatMonth(inv.month)}</p>
                <p className="text-sm text-slate-600">
                  {inv.completed_count} completed · {money(inv.total_cents)}{inv.tax_cents ? ' incl. HST' : ''}
                </p>
              </div>
              <div className="flex items-center gap-3">
                {inv.status !== 'paid' && inv.stripe_payment_link && (
                  <a href={inv.stripe_payment_link} className="btn btn-primary" target="_blank" rel="noreferrer">Pay by card</a>
                )}
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                  inv.status === 'paid' ? 'bg-green-100 text-green-800'
                  : inv.status === 'overdue' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'}`}>
                  {inv.status === 'sent' ? 'Owing' : inv.status[0].toUpperCase() + inv.status.slice(1)}
                </span>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
