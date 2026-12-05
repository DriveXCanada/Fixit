import 'server-only';
import { appUrl, config } from '@/lib/config';
import { withRole } from '@/lib/db';
import { sendEmail } from '@/lib/messaging';
import { createInvoicePaymentLink } from '@/lib/stripe';
import { formatMonth, money } from '@/lib/time';

type InvoiceRow = {
  id: string;
  month: string;
  completed_count: number;
  rate_cents: number;
  subtotal_cents: number;
  tax_cents: number;
  total_cents: number;
  status: string;
  stripe_payment_link: string | null;
  shop_name: string;
  shop_slug: string;
  billing_email: string;
};

/** Creates last month's invoices (idempotent) and emails each new one. */
export async function generateAndSendInvoices(month?: string): Promise<number> {
  const created = await withRole('app_service', null, async (db) => {
    const { rows } = await db.query<{ invoice_id: string }>(
      `select invoice_id from public.generate_monthly_invoices(
         coalesce($1::date, (date_trunc('month', now() at time zone 'America/Halifax') - interval '1 month')::date),
         private.booking_rate_cents(), $2::numeric)`,
      [month ?? null, config.taxRate()],
    );
    return rows.map((r) => r.invoice_id);
  });
  for (const id of created) await sendInvoice(id);
  return created.length;
}

/** Adds a card payment link when Stripe is set up, emails the shop, marks it sent. */
export async function sendInvoice(invoiceId: string): Promise<void> {
  const inv = await withRole('app_service', null, async (db) => {
    const { rows } = await db.query<InvoiceRow>(
      `select i.id, to_char(i.month, 'YYYY-MM-DD') as month, i.completed_count, i.rate_cents,
              i.subtotal_cents, i.tax_cents, i.total_cents, i.status, i.stripe_payment_link,
              s.name as shop_name, s.slug as shop_slug, s.billing_email
         from public.invoices i join public.shops s on s.id = i.shop_id
        where i.id = $1`,
      [invoiceId],
    );
    return rows[0];
  });
  if (!inv || inv.status === 'paid') return;
  const monthName = formatMonth(inv.month);

  let link = inv.stripe_payment_link;
  if (!link && config.stripe() && inv.total_cents > 0 && !inv.shop_slug.startsWith('demo-')) {
    try {
      const pl = await createInvoicePaymentLink(inv.id, `Squeeze-In ${monthName}: ${inv.shop_name}`, inv.total_cents);
      link = pl.url;
      await withRole('app_service', null, (db) =>
        db.query('update public.invoices set stripe_payment_link = $2, stripe_payment_link_id = $3 where id = $1',
          [inv.id, pl.url, pl.id]),
      );
    } catch (err) {
      console.error('stripe payment link failed', err);
    }
  }

  const etransfer = config.etransferEmail();
  const lines = [
    `Squeeze-In invoice for ${monthName}`,
    ``,
    `${inv.shop_name}`,
    `Completed bookings: ${inv.completed_count} x ${money(inv.rate_cents)} = ${money(inv.subtotal_cents)}`,
    ...(inv.tax_cents ? [`HST: ${money(inv.tax_cents)}`] : []),
    `Total: ${money(inv.total_cents)}`,
    ``,
    `How to pay:`,
    ...(etransfer ? [`- Interac e-Transfer to ${etransfer}. Put "${inv.shop_name} ${monthName}" in the message.`] : []),
    ...(link ? [`- Pay by card: ${link}`] : []),
    ...(!etransfer && !link ? [`- Reply to this email and we'll send payment details.`] : []),
    ``,
    `See your bookings and past invoices: ${appUrl()}/shop/billing`,
  ];
  await sendEmail(inv.billing_email, `Squeeze-In invoice, ${monthName}: ${money(inv.total_cents)}`, lines.join('\n'), {
    kind: 'invoice',
    invoiceId: inv.id,
    logOnly: inv.shop_slug.startsWith('demo-'),
  });
  await withRole('app_service', null, (db) =>
    db.query(
      `update public.invoices set status = case when status = 'draft' then 'sent'::public.invoice_status else status end,
              sent_at = now() where id = $1`,
      [inv.id],
    ),
  );
}
