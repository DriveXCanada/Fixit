// How shops pay their monthly Squeeze-In invoice, and the invoice math.
// Nothing here takes payment: e-transfers go to PAYMENT_EMAIL, and card
// payments are taken in Square by the owner.

import { HST_RATE } from '@/lib/time';

export type PaymentMethod = 'etransfer' | 'card';

export const PAYMENT_EMAIL = 'info@drivexcanada.com';
export const CARD_FEE_RATE = 0.03;
export const CARD_FEE_LABEL = `${Math.round(CARD_FEE_RATE * 100)}%`;
export const INVOICE_DUE_DAYS = 7;

export const PAYMENT_METHOD_NAME: Record<PaymentMethod, string> = {
  etransfer: 'Interac e-Transfer',
  card: 'Credit card',
};

/** Squeeze-In's HST registration number. HST is added to invoices only once this is set. */
export function hstNumber(): string | null {
  return process.env.HST_NUMBER?.trim() || null;
}

export type InvoiceTotals = { subtotal: number; hst: number; cardFee: number; total: number };

/** subtotal (fees + featured) → HST (if registered) → 3% card fee on the taxed amount for card payers. */
export function invoiceTotals(subtotalCents: number, method: PaymentMethod | null): InvoiceTotals {
  const hst = hstNumber() ? Math.round(subtotalCents * HST_RATE) : 0;
  const cardFee = method === 'card' ? Math.round((subtotalCents + hst) * CARD_FEE_RATE) : 0;
  return { subtotal: subtotalCents, hst, cardFee, total: subtotalCents + hst + cardFee };
}

export function isPaymentMethod(v: unknown): v is PaymentMethod {
  return v === 'etransfer' || v === 'card';
}

/** Invoices are dated the 1st of the following month and due INVOICE_DUE_DAYS later (YYYY-MM-DD, Halifax). */
export function invoiceDates(month: string): { issued: string; due: string } {
  const [y, m] = month.split('-').map(Number);
  const issued = new Date(Date.UTC(y, m, 1));
  const due = new Date(issued.getTime() + INVOICE_DUE_DAYS * 86400000);
  return { issued: issued.toISOString().slice(0, 10), due: due.toISOString().slice(0, 10) };
}

export type InvoicePayment = { paid_on: string; amount_cents: number; method: 'etransfer' | 'card' | 'other'; note: string | null };

export type InvoiceStatus =
  | { kind: 'draft' } | { kind: 'nothing' } | { kind: 'paid'; paid_on: string }
  | { kind: 'due'; due: string } | { kind: 'overdue'; due: string };

/** today: Halifax YYYY-MM-DD; thisMonth: Halifax YYYY-MM. */
export function invoiceStatus(month: string, totalCents: number, paid: InvoicePayment | null | undefined,
                              today: string, thisMonth: string): InvoiceStatus {
  if (month >= thisMonth) return { kind: 'draft' };
  if (paid) return { kind: 'paid', paid_on: paid.paid_on };
  if (totalCents <= 0) return { kind: 'nothing' };
  const { due } = invoiceDates(month);
  return today > due ? { kind: 'overdue', due } : { kind: 'due', due };
}

export const PAID_METHOD_NAME: Record<InvoicePayment['method'], string> = { etransfer: 'e-Transfer', card: 'card', other: 'other' };
