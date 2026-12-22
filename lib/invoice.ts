import 'server-only';
import PDFDocument from 'pdfkit';
import {
  CARD_FEE_LABEL, hstNumber, INVOICE_DUE_DAYS, invoiceDates as invoiceDays, invoiceTotals, PAID_METHOD_NAME, PAYMENT_EMAIL,
  PAYMENT_METHOD_NAME, type InvoicePayment, type PaymentMethod,
} from '@/lib/billing';
import { withRole } from '@/lib/db';
import { formatPhone } from '@/lib/format';
import { formatMonth, HST_LABEL, money, monthKey } from '@/lib/time';

export type InvoiceData = {
  number: string;
  month: string; // YYYY-MM
  shop: {
    id: string; name: string; address_line: string; city: string; province: string; postal_code: string;
    billing_email: string; phone: string; has_logo: boolean;
  };
  payment_method: PaymentMethod | null;
  rate_cents: number;
  bookings: { start_at: string; job: string; vehicle: string | null; auto: boolean }[];
  featured: { half: 'full' | 'second'; price_cents: number } | null;
  unmarked: number;
  paid: InvoicePayment | null;
};

/** Invoice data plus the logo, read with the caller's own rights (shop member or admin). */
export async function loadInvoice(userId: string, shopId: string, month: string) {
  return withRole('app_authenticated', userId, async (db) => {
    const { rows: [r] } = await db.query<{ v: InvoiceData }>('select public.shop_invoice($1, $2::date) as v', [shopId, `${month}-01`]);
    const { rows: [logo] } = await db.query<{ mime: string; data: Buffer }>('select mime, data from public.shop_logo($1)', [shopId]);
    const { rows: [paid] } = await db.query<InvoicePayment>(
      `select to_char(paid_on, 'YYYY-MM-DD') as paid_on, amount_cents, method, note
         from public.invoice_payments where shop_id = $1 and month = $2::date`, [shopId, `${month}-01`]);
    return { data: { ...r.v, paid: paid ?? null }, logo: logo ?? null };
  });
}

const ORANGE = '#ff5a1f';
const INK = '#141414';
const GREY = '#5b6472';
const LINE = '#d9dde3';

const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Halifax', month: 'short', day: 'numeric', year: 'numeric' });
const shortFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Halifax', weekday: 'short', month: 'short', day: 'numeric' });

function invoiceDates(month: string) {
  const d = invoiceDays(month);
  return { issued: new Date(`${d.issued}T16:00:00Z`), due: new Date(`${d.due}T16:00:00Z`) };
}

export function invoiceIsFinal(month: string): boolean {
  return month < monthKey(0);
}

export async function buildInvoicePdf(inv: InvoiceData, logo: { mime: string; data: Buffer } | null): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'LETTER', margin: 50, info: { Title: `Squeeze-In invoice ${inv.number}`, Author: 'Squeeze-In' } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const final = invoiceIsFinal(inv.month);
  const { issued, due } = invoiceDates(inv.month);
  const fees = inv.bookings.length * inv.rate_cents;
  const featured = inv.featured?.price_cents ?? 0;
  const t = invoiceTotals(fees + featured, inv.payment_method);
  const hst = hstNumber();
  const L = 50;
  const R = doc.page.width - 50;
  const W = R - L;

  // Header band
  doc.rect(0, 0, doc.page.width, 8).fill(ORANGE);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(24).text('SQUEEZE-IN', L, 40);
  doc.font('Helvetica').fontSize(9).fillColor(GREY).text('Last-minute bay time for Nova Scotia drivers', L, 68);
  doc.font('Helvetica').fontSize(9).text(PAYMENT_EMAIL, L, 80);
  if (hst) doc.text(`HST # ${hst}`, L, 92);

  doc.font('Helvetica-Bold').fontSize(22).fillColor(final ? INK : ORANGE)
    .text(final ? 'INVOICE' : 'DRAFT', L, 40, { width: W, align: 'right' });
  if (final && inv.paid) {
    doc.save().rotate(-12, { origin: [R - 290, 60] });
    doc.roundedRect(R - 350, 42, 130, 40, 6).lineWidth(3).strokeColor('#15803d').stroke();
    doc.fillColor('#15803d').font('Helvetica-Bold').fontSize(22).text('PAID', R - 350, 48, { width: 130, align: 'center' });
    doc.fontSize(8).text(`${dateFmt.format(new Date(`${inv.paid.paid_on}T16:00:00Z`))} · ${PAID_METHOD_NAME[inv.paid.method]}`, R - 350, 70, { width: 130, align: 'center' });
    doc.restore();
  }
  doc.font('Helvetica').fontSize(9).fillColor(GREY);
  const meta: [string, string][] = [
    ['Invoice #', inv.number],
    ['For', formatMonth(inv.month)],
    ['Invoice date', dateFmt.format(issued)],
    ['Due', dateFmt.format(due)],
  ];
  meta.forEach(([k, v], i) => {
    doc.fillColor(GREY).text(k, R - 220, 70 + i * 13, { width: 90, align: 'right' });
    doc.fillColor(INK).text(v, R - 120, 70 + i * 13, { width: 120, align: 'right' });
  });
  if (!final) {
    doc.fillColor(ORANGE).fontSize(8.5)
      .text('This month is not over yet: totals so far. The final invoice is ready on the 1st.', R - 360, 124, { width: 360, align: 'right' });
  }

  // Bill to (with the shop's logo)
  let y = 150;
  doc.moveTo(L, y).lineTo(R, y).strokeColor(LINE).lineWidth(1).stroke();
  y += 14;
  let textX = L;
  if (logo) {
    try {
      doc.image(logo.data, L, y, { fit: [64, 64], align: 'center', valign: 'center' });
      textX = L + 78;
    } catch { /* unreadable image: skip it */ }
  }
  doc.fillColor(GREY).font('Helvetica-Bold').fontSize(8).text('BILL TO', textX, y);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(12).text(inv.shop.name, textX, y + 12);
  doc.font('Helvetica').fontSize(9.5).fillColor(INK)
    .text(`${inv.shop.address_line}, ${inv.shop.city}, ${inv.shop.province} ${inv.shop.postal_code}`, textX, y + 29)
    .text(`${inv.shop.billing_email} · ${formatPhone(inv.shop.phone)}`, textX, y + 42);
  doc.fillColor(GREY).font('Helvetica-Bold').fontSize(8).text('PAYMENT METHOD', R - 160, y, { width: 160, align: 'right' });
  doc.fillColor(INK).font('Helvetica').fontSize(10)
    .text(inv.payment_method ? PAYMENT_METHOD_NAME[inv.payment_method] : 'Not chosen yet', R - 160, y + 12, { width: 160, align: 'right' });
  y += 84;

  // Line items
  const row = (label: string, amount: string, opts: { bold?: boolean; sub?: string; big?: boolean } = {}) => {
    doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(opts.big ? 13 : 10).fillColor(INK);
    doc.text(label, L + 8, y, { width: W - 140 });
    doc.text(amount, R - 130, y, { width: 122, align: 'right' });
    let h = opts.big ? 20 : 16;
    if (opts.sub) {
      doc.font('Helvetica').fontSize(8.5).fillColor(GREY).text(opts.sub, L + 8, y + 14, { width: W - 140 });
      h += 10;
    }
    y += h;
  };
  doc.rect(L, y, W, 20).fill('#f3f4f6');
  doc.fillColor(GREY).font('Helvetica-Bold').fontSize(8.5).text('DESCRIPTION', L + 8, y + 6).text('AMOUNT', R - 130, y + 6, { width: 122, align: 'right' });
  y += 30;
  row(`Completed bookings: ${inv.bookings.length} × ${money(inv.rate_cents)}`, money(fees),
    { sub: inv.bookings.length ? 'Listed on the next page.' : 'No completed bookings this month.' });
  if (inv.featured) {
    row(`Featured placement: ${inv.featured.half === 'full' ? 'full month' : 'second half of the month'}`, money(featured));
  }
  y += 4;
  doc.moveTo(R - 260, y).lineTo(R, y).strokeColor(LINE).stroke();
  y += 8;
  const right = (label: string, amount: string, bold = false, big = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(big ? 13 : 10).fillColor(INK);
    doc.text(label, R - 330, y, { width: 190, align: 'right' });
    doc.text(amount, R - 130, y, { width: 122, align: 'right' });
    y += big ? 22 : 16;
  };
  right('Subtotal', money(t.subtotal));
  if (hst) right(HST_LABEL, money(t.hst));
  if (t.cardFee) right(`Credit card fee (${CARD_FEE_LABEL})`, money(t.cardFee));
  y += 2;
  doc.rect(R - 340, y - 4, 340, 28).fill(INK);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(13)
    .text(!final ? 'Total so far (CAD)' : inv.paid ? 'Total paid (CAD)' : 'Total due (CAD)', R - 330, y + 3, { width: 190, align: 'right' })
    .text(money(t.total), R - 130, y + 3, { width: 122, align: 'right' });
  y += 44;
  if (!hst) {
    doc.fillColor(GREY).font('Helvetica').fontSize(8.5).text('No HST is charged on this invoice.', L, y - 12, { width: W, align: 'right' });
  }
  if (inv.unmarked > 0) {
    doc.fillColor(ORANGE).font('Helvetica-Bold').fontSize(9)
      .text(`${inv.unmarked} booking${inv.unmarked === 1 ? '' : 's'} this month ${inv.unmarked === 1 ? 'is' : 'are'} not marked yet and ${inv.unmarked === 1 ? 'is' : 'are'} not included above.`, L, y);
    y += 16;
  }

  // How to pay
  y += 6;
  const boxTop = y;
  const payLines: string[] = [];
  const ref = `Put ${inv.number} in the message.`;
  if (final && inv.paid) {
    payLines.push(`Paid on ${dateFmt.format(new Date(`${inv.paid.paid_on}T16:00:00Z`))} (${money(inv.paid.amount_cents)}, ${PAID_METHOD_NAME[inv.paid.method]}). Thank you!`);
  } else if (inv.payment_method === 'etransfer') {
    payLines.push(`Send an Interac e-Transfer of ${money(t.total)} to ${PAYMENT_EMAIL}. ${ref}`);
  } else if (inv.payment_method === 'card') {
    payLines.push(`We will charge ${money(t.total)} to the card you have on file with Squeeze-In, or email you a secure Square payment link. The total includes the ${CARD_FEE_LABEL} credit card fee.`);
    payLines.push(`To skip the card fee, ask us to switch you to Interac e-Transfer (${PAYMENT_EMAIL}).`);
  } else {
    payLines.push(`Interac e-Transfer: send ${money(t.total)} to ${PAYMENT_EMAIL}. ${ref}`);
    payLines.push(`Credit card: a ${CARD_FEE_LABEL} fee is added. Choose your payment method in the Squeeze-In shop portal.`);
  }
  if (!(final && inv.paid)) payLines.push(`Payment is due by ${dateFmt.format(due)}. Questions about this invoice: ${PAYMENT_EMAIL}, within ${INVOICE_DUE_DAYS} days of the invoice date.`);
  doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text(final && inv.paid ? 'Payment' : 'How to pay', L + 14, y + 12);
  y += 28;
  doc.font('Helvetica').fontSize(9.5);
  for (const p of payLines) {
    doc.fillColor(INK).text(p, L + 14, y, { width: W - 28 });
    y = doc.y + 5;
  }
  doc.roundedRect(L, boxTop, W, y - boxTop + 6, 6).lineWidth(1.5).strokeColor(ORANGE).stroke();

  // Booking list
  if (inv.bookings.length) {
    doc.addPage();
    y = 50;
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(14).text(`Completed bookings, ${formatMonth(inv.month)}`, L, y);
    doc.font('Helvetica').fontSize(9).fillColor(GREY).text(`${inv.shop.name} · Invoice ${inv.number}`, L, y + 18);
    y += 40;
    const head = () => {
      doc.rect(L, y, W, 18).fill('#f3f4f6');
      doc.fillColor(GREY).font('Helvetica-Bold').fontSize(8)
        .text('DATE', L + 8, y + 5).text('JOB', L + 110, y + 5).text('VEHICLE', L + 290, y + 5)
        .text('FEE', R - 70, y + 5, { width: 62, align: 'right' });
      y += 24;
    };
    head();
    for (const b of inv.bookings) {
      if (y > doc.page.height - 70) { doc.addPage(); y = 50; head(); }
      doc.font('Helvetica').fontSize(9).fillColor(INK)
        .text(shortFmt.format(new Date(b.start_at)), L + 8, y, { width: 100 })
        .text(b.job, L + 110, y, { width: 175, height: 12, lineBreak: false, ellipsis: true })
        .text(`${b.vehicle ?? ''}${b.auto ? ' · auto 10pm' : ''}`, L + 290, y, { width: W - 370, height: 12, lineBreak: false, ellipsis: true })
        .text(money(inv.rate_cents), R - 70, y, { width: 62, align: 'right' });
      y += 15;
    }
  }

  doc.end();
  return done;
}

export function invoiceFilename(inv: InvoiceData): string {
  return `Squeeze-In-invoice-${inv.month}-${inv.shop.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')}.pdf`;
}
