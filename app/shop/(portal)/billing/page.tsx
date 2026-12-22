import { ActionForm } from '@/components/action-form';
import { InvoiceStatusPill } from '@/components/invoice-status';
import { PaymentMethodChoice } from '@/components/payment-method-choice';
import {
  CARD_FEE_LABEL, hstNumber, invoiceStatus, invoiceTotals, PAYMENT_EMAIL, PAYMENT_METHOD_NAME, type InvoicePayment, type PaymentMethod,
} from '@/lib/billing';
import { withRole } from '@/lib/db';
import { getPortalContext } from '@/lib/shop';
import { formatDateTime, formatMonth, HST_LABEL, money, monthKey, ymd } from '@/lib/time';
import { choosePaymentMethod, requestPaymentMethodChange } from '../../actions';

export const metadata = { title: 'Monthly totals · Squeeze-In' };

type Month = { month: string; completed: number; no_show: number; unmarked: number; featured_half: string | null; featured_cents: number };

export default async function MonthlyTotalsPage({ searchParams }: { searchParams: Promise<{ method?: string }> }) {
  const { method: saved } = await searchParams;
  const { user, shop } = await getPortalContext();
  if (!shop) return null;
  const months = await withRole('app_authenticated', user.id, async (db) => {
    const { rows } = await db.query<Month>(
      `with m as (
         select generate_series(
                  date_trunc('month', now() at time zone 'America/Halifax') - interval '5 months',
                  date_trunc('month', now() at time zone 'America/Halifax'),
                  interval '1 month') as m
       )
       select to_char(m.m, 'YYYY-MM') as month,
              count(*) filter (where b.status = 'completed')::int as completed,
              count(*) filter (where b.status = 'no_show')::int as no_show,
              count(*) filter (where b.status = 'confirmed' and b.start_at <= now())::int as unmarked,
              (select f.half from public.featured_slots f where f.shop_id = $1 and f.month = m.m::date and f.status = 'approved') as featured_half,
              coalesce((select f.price_cents from public.featured_slots f where f.shop_id = $1 and f.month = m.m::date and f.status = 'approved'), 0)::int as featured_cents
         from m
         left join public.bookings b
           on b.shop_id = $1
          and b.start_at >= m.m at time zone 'America/Halifax'
          and b.start_at < (m.m + interval '1 month') at time zone 'America/Halifax'
        group by m.m
        order by m.m desc`,
      [shop.id],
    );
    return rows;
  });

  const payments = await withRole('app_authenticated', user.id, async (db) =>
    new Map((await db.query<InvoicePayment & { month: string }>(
      `select to_char(month, 'YYYY-MM') as month, to_char(paid_on, 'YYYY-MM-DD') as paid_on, amount_cents, method, note
         from public.invoice_payments where shop_id = $1`, [shop.id])).rows.map((p) => [p.month, p])));
  const today = ymd();
  const thisMonth = monthKey(0);
  const method = shop.payment_method;
  const other: PaymentMethod = method === 'card' ? 'etransfer' : 'card';
  const owner = shop.role === 'owner';
  const hst = hstNumber();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Monthly totals &amp; invoices</h1>
        <p className="mt-1 text-sm text-slate-600">
          Squeeze-In charges $4.99 for each booking you mark completed, plus any featured placement we approved for that
          month. Customers pay you directly; we invoice you on the 1st of each month, due within 7 days. Download any
          month&apos;s invoice below.
        </p>
      </div>

      {saved === 'saved' && (
        <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-green-900">
          Saved. This is how you will pay each monthly invoice. To change it later, use the button below and we&apos;ll switch it for you.
        </p>
      )}
      <section className="card space-y-3" id="payment">
        <h2 className="text-lg font-semibold">How you pay</h2>
        {!method ? (
          owner ? (
            <ActionForm action={choosePaymentMethod} submitLabel="Save payment method" pendingLabel="Saving…" className="space-y-3">
              <p className="text-sm text-slate-600">Choose how you&apos;ll pay your monthly invoice. After this, it can be changed on request.</p>
              <PaymentMethodChoice />
            </ActionForm>
          ) : <p className="text-sm">The shop owner hasn&apos;t chosen a payment method yet.</p>
        ) : (
          <>
            <p className="text-lg font-semibold">{PAYMENT_METHOD_NAME[method]}{method === 'card' && <span className="text-sm font-normal text-slate-600"> · {CARD_FEE_LABEL} card fee added to each invoice</span>}</p>
            <p className="text-sm text-slate-700">
              {method === 'etransfer'
                ? <>Each month, send an Interac e-Transfer for the invoice total to <strong>{PAYMENT_EMAIL}</strong> with the invoice number in the message.</>
                : <>Each month we charge the invoice total to the card you have on file with us, or email you a secure Square payment link. Switching to e-Transfer saves the {CARD_FEE_LABEL} fee.</>}
            </p>
            {shop.payment_method_request ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <span>You asked to switch to <strong>{PAYMENT_METHOD_NAME[shop.payment_method_request]}</strong>
                  {shop.payment_method_requested_at && <> on {formatDateTime(shop.payment_method_requested_at)}</>}. We&apos;ll let you know once it&apos;s changed.</span>
                {owner && <ActionForm action={requestPaymentMethodChange.bind(null, null)} submitLabel="Withdraw" variant="secondary" pendingLabel="…" className="space-y-1" />}
              </div>
            ) : owner && (
              <ActionForm action={requestPaymentMethodChange.bind(null, other)} variant="secondary" pendingLabel="Sending…" className="space-y-1"
                          submitLabel={other === 'etransfer' ? 'Ask to switch to e-Transfer (no fee)' : `Ask to switch to credit card (${CARD_FEE_LABEL} fee)`} />
            )}
          </>
        )}
      </section>
      <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
        {months.map((m, i) => (
          <li key={m.month} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div>
              <p className="font-medium">{formatMonth(m.month)}{i === 0 ? ' (so far)' : ''}</p>
              <p className="text-sm text-slate-600">
                {m.completed} completed · {m.no_show} no-show{m.no_show === 1 ? '' : 's'}
                {m.unmarked > 0 && <span className="font-semibold text-amber-700"> · {m.unmarked} still to mark</span>}
              </p>
              {m.featured_half && (
                <p className="text-sm text-slate-600">
                  ★ Featured ({m.featured_half === 'full' ? 'full month' : 'second half'}): {money(m.featured_cents)}
                  {' '}+ {m.completed} × $4.99 = {money(m.completed * 499)}
                </p>
              )}
            </div>
            <div className="text-right">
              {(() => {
                const t = invoiceTotals(m.completed * 499 + m.featured_cents, method);
                return (
                  <>
                    <p className="text-lg font-semibold">{money(t.total)}</p>
                    <InvoiceStatusPill s={invoiceStatus(m.month, t.total, payments.get(m.month), today, thisMonth)} paid={payments.get(m.month)} />
                    {(t.hst > 0 || t.cardFee > 0) && (
                      <p className="text-xs text-slate-500">
                        {money(t.subtotal)}{t.hst > 0 && ` + ${money(t.hst)} ${HST_LABEL}`}{t.cardFee > 0 && ` + ${money(t.cardFee)} card fee`}
                      </p>
                    )}
                  </>
                );
              })()}
              <a className="text-sm font-semibold text-brand-dark underline" href={`/shop/invoice/${m.month}`} download>
                {i === 0 ? 'Download draft (PDF)' : 'Download invoice (PDF)'}
              </a>
            </div>
          </li>
        ))}
      </ul>
      <p className="text-sm text-slate-600">
        Mark each booking Completed or No-show on the Bookings page after the appointment so these totals are right.
        {!hst && ' No HST is charged on Squeeze-In invoices at this time.'}
      </p>
    </div>
  );
}
