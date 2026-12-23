import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { InvoiceStatusPill } from '@/components/invoice-status';
import { requireAdmin } from '@/lib/admin';
import {
  invoiceStatus, invoiceTotals, PAID_METHOD_NAME, PAYMENT_METHOD_NAME, type InvoicePayment, type PaymentMethod,
} from '@/lib/billing';
import { withRole } from '@/lib/db';
import { monthlyReport } from '@/lib/reports';
import { formatMonth, isMonthKey, monthKey, money, shiftMonth, ymd } from '@/lib/time';
import { markInvoicePaid, markInvoiceUnpaid } from '../actions';

export const metadata = { title: 'Invoices · Squeeze-In admin' };

type Unpaid = { shop_id: string; shop_name: string; month: string; subtotal_cents: number; payment_method: PaymentMethod | null; billing_email: string; province: string };

function PaidForm({ shopId, month, due, method }: { shopId: string; month: string; due: number; method: PaymentMethod | null }) {
  return (
    <details className="text-sm">
      <summary className="btn btn-primary min-h-9 cursor-pointer list-none px-3 py-1 text-sm [&::-webkit-details-marker]:hidden">Mark paid</summary>
      <ActionForm action={markInvoicePaid.bind(null, shopId, month)} submitLabel="Save as paid" pendingLabel="Saving…"
                  className="mt-2 space-y-2 rounded-md border border-slate-200 bg-white p-3">
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="block"><span className="label">Paid on</span>
            <input className="input" type="date" name="paid_on" defaultValue={ymd()} max={ymd()} required /></label>
          <label className="block"><span className="label">Amount ($)</span>
            <input className="input" name="amount" inputMode="decimal" defaultValue={(due / 100).toFixed(2)} required /></label>
          <label className="block"><span className="label">How</span>
            <select className="input" name="method" defaultValue={method ?? 'etransfer'}>
              <option value="etransfer">e-Transfer</option><option value="card">Card (Square)</option><option value="other">Other</option>
            </select></label>
        </div>
        <label className="block"><span className="label">Note <span className="font-normal text-slate-500">(optional)</span></span>
          <input className="input" name="note" maxLength={300} placeholder="e.g. e-Transfer ref C1A2B3" /></label>
      </ActionForm>
    </details>
  );
}

export default async function AdminInvoices({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const admin = await requireAdmin();
  const sp = await searchParams;
  const thisMonth = monthKey(0);
  const month = isMonthKey(sp.month) && sp.month < thisMonth ? sp.month : monthKey(-1);
  const today = ymd();

  const [unpaid, rows, payments] = await Promise.all([
    withRole('app_authenticated', admin.id, async (db) =>
      (await db.query<Unpaid>(`select u.shop_id, u.shop_name, to_char(u.month, 'YYYY-MM') as month, u.subtotal_cents, u.payment_method, u.billing_email, s.province
                                 from public.admin_unpaid_invoices() u join public.shops s on s.id = u.shop_id`)).rows),
    monthlyReport(admin.id, month),
    withRole('app_authenticated', admin.id, async (db) =>
      (await db.query<InvoicePayment & { shop_id: string }>(
        `select shop_id, to_char(paid_on, 'YYYY-MM-DD') as paid_on, amount_cents, method, note
           from public.invoice_payments where month = $1::date`, [`${month}-01`])).rows),
  ]);
  const paidBy = new Map(payments.map((p) => [p.shop_id, p]));
  const owed = unpaid.map((u) => ({ ...u, due: invoiceTotals(u.subtotal_cents, u.payment_method, u.province).total }))
    .map((u) => ({ ...u, status: invoiceStatus(u.month, u.due, null, today, thisMonth) }));
  const overdue = owed.filter((u) => u.status.kind === 'overdue');
  const outstanding = owed.reduce((n, u) => n + u.due, 0);
  const monthRows = rows.filter((r) => r.total_cents > 0 || paidBy.has(r.shop_id));

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl">Invoices</h1>
        <p className="mt-1 text-sm text-slate-600">
          Mark each shop&apos;s invoice paid when the e-Transfer arrives or you charge their card in Square. Invoices are dated
          the 1st and due 7 days later. Shops see Paid / Unpaid on their Monthly totals, and paid invoices get a PAID stamp.
        </p>
      </div>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="card"><p className="text-2xl font-bold">{money(outstanding)}</p><p className="text-sm text-slate-600">outstanding ({owed.length} invoice{owed.length === 1 ? '' : 's'})</p></div>
        <div className="card"><p className={`text-2xl font-bold ${overdue.length ? 'text-red-700' : ''}`}>{overdue.length}</p><p className="text-sm text-slate-600">overdue</p></div>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">Not paid yet</h2>
        {owed.length === 0 && <p className="text-sm text-slate-500">Every finished invoice is marked paid.</p>}
        <ul className="space-y-2">
          {owed.map((u) => (
            <li key={`${u.shop_id}-${u.month}`} className={`card flex flex-wrap items-start justify-between gap-3 ${u.status.kind === 'overdue' ? 'border-red-300' : ''}`}>
              <div className="space-y-1">
                <p className="font-semibold">{u.shop_name} · {formatMonth(u.month)}</p>
                <p className="text-sm text-slate-600">
                  {money(u.due)} · {u.payment_method ? PAYMENT_METHOD_NAME[u.payment_method] : 'no method chosen'} · {u.billing_email}
                </p>
                <p className="flex flex-wrap items-center gap-3 text-sm">
                  <InvoiceStatusPill s={u.status} />
                  <a className="underline" href={`/admin/invoice/${u.shop_id}/${u.month}?view=1`} target="_blank">Invoice PDF</a>
                </p>
              </div>
              <PaidForm shopId={u.shop_id} month={u.month} due={u.due} method={u.payment_method} />
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-xl uppercase tracking-wide">{formatMonth(month)}</h2>
          <div className="flex gap-2 text-sm">
            <Link className="btn btn-secondary" href={`/admin/invoices?month=${shiftMonth(month, -1)}`}>← Earlier</Link>
            {shiftMonth(month, 1) < thisMonth && <Link className="btn btn-secondary" href={`/admin/invoices?month=${shiftMonth(month, 1)}`}>Later →</Link>}
          </div>
        </div>
        {monthRows.length === 0 && <p className="text-sm text-slate-500">No invoices for this month.</p>}
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {monthRows.map((r) => {
            const paid = paidBy.get(r.shop_id) ?? null;
            const s = invoiceStatus(month, r.due_cents, paid, today, thisMonth);
            return (
              <li key={r.shop_id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="space-y-1">
                  <span className="block font-medium">{r.shop_name}</span>
                  <span className="block text-slate-600">
                    {money(r.due_cents)} due
                    {paid && <> · paid {money(paid.amount_cents)} by {PAID_METHOD_NAME[paid.method]}{paid.note ? ` · “${paid.note}”` : ''}</>}
                    {' · '}<a className="underline" href={`/admin/invoice/${r.shop_id}/${month}?view=1`} target="_blank">PDF</a>
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  <InvoiceStatusPill s={s} paid={paid} />
                  {paid
                    ? <ActionForm action={markInvoiceUnpaid.bind(null, r.shop_id, month)} submitLabel="Mark unpaid" variant="secondary" pendingLabel="…" className="" />
                    : r.due_cents > 0 && <PaidForm shopId={r.shop_id} month={month} due={r.due_cents} method={r.payment_method} />}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
