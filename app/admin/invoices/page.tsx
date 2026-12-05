import { ActionForm } from '@/components/action-form';
import { requireAdmin } from '@/lib/admin';
import { INVOICE_STATUS, Pill } from '@/lib/admin-ui';
import { withRole } from '@/lib/db';
import { formatDateTime, formatMonth, money } from '@/lib/time';
import { generateInvoicesNow, markInvoiceOverdue, markInvoicePaid, resendInvoice } from '../actions';

type Row = {
  id: string; month: string; shop_name: string; completed_count: number; rate_cents: number; subtotal_cents: number;
  tax_cents: number; total_cents: number; status: string; paid_via: string | null; paid_at: Date | null;
  sent_at: Date | null; stripe_payment_link: string | null; overdue_days: number | null;
};

export default async function AdminInvoices() {
  const admin = await requireAdmin();
  const rows = await withRole('app_authenticated', admin.id, async (db) => {
    const { rows } = await db.query<Row>(
      `select i.id, to_char(i.month, 'YYYY-MM-DD') as month, s.name as shop_name, i.completed_count, i.rate_cents,
              i.subtotal_cents, i.tax_cents, i.total_cents, i.status, i.paid_via, i.paid_at, i.sent_at, i.stripe_payment_link,
              case when i.status in ('sent','overdue') then extract(day from now() - i.sent_at)::int end as overdue_days
         from public.invoices i join public.shops s on s.id = i.shop_id
        order by case i.status when 'overdue' then 0 when 'sent' then 1 when 'draft' then 2 else 3 end, i.month desc, s.name`,
    );
    return rows;
  });

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Invoices</h1>
      <div className="card space-y-2">
        <p className="text-sm text-slate-600">
          Invoices for last month are created and emailed automatically on the 1st. Shops paying by card are
          marked paid automatically; mark e-transfers paid here.
        </p>
        <ActionForm action={generateInvoicesNow} submitLabel="Create last month's invoices now" pendingLabel="Creating…" variant="secondary" />
      </div>
      {rows.length === 0 && <p className="text-sm text-slate-600">No invoices yet.</p>}
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id} className="card space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{r.shop_name} · {formatMonth(r.month)}</span>
              <Pill status={r.status} map={INVOICE_STATUS} />
            </div>
            <p className="text-sm">
              {r.completed_count} × {money(r.rate_cents)} = {money(r.subtotal_cents)}
              {r.tax_cents ? ` + HST ${money(r.tax_cents)}` : ''} → <strong>{money(r.total_cents)}</strong>
            </p>
            <p className="text-xs text-slate-500">
              {r.sent_at && `Sent ${formatDateTime(r.sent_at)}`}
              {r.overdue_days != null && ` · ${r.overdue_days} days ago`}
              {r.paid_at && ` · Paid ${formatDateTime(r.paid_at)} by ${r.paid_via === 'card' ? 'card' : 'e-transfer'}`}
              {r.stripe_payment_link && <> · <a className="underline" href={r.stripe_payment_link}>card link</a></>}
            </p>
            {r.status !== 'paid' && (
              <div className="flex flex-wrap gap-2">
                <ActionForm action={markInvoicePaid.bind(null, r.id)} className="" submitLabel="Mark paid (e-transfer)" pendingLabel="Saving…" />
                <ActionForm action={resendInvoice.bind(null, r.id)} className="" submitLabel={r.sent_at ? 'Email again' : 'Send'} pendingLabel="Sending…" variant="secondary" />
                {r.status === 'sent' && (
                  <ActionForm action={markInvoiceOverdue.bind(null, r.id)} className="" submitLabel="Mark overdue" pendingLabel="Saving…" variant="danger" />
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
