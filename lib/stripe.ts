import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '@/lib/config';

async function stripe<T>(path: string, params: Record<string, string>): Promise<T> {
  const s = config.stripe();
  if (!s) throw new Error('Stripe is not configured');
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${s.key}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(data.error?.message ?? `Stripe HTTP ${res.status}`);
  return data;
}

/** A one-time card payment link for an invoice total. */
export async function createInvoicePaymentLink(
  invoiceId: string, description: string, totalCents: number,
): Promise<{ id: string; url: string }> {
  const price = await stripe<{ id: string }>('prices', {
    currency: 'cad',
    unit_amount: String(totalCents),
    'product_data[name]': description,
  });
  return stripe<{ id: string; url: string }>('payment_links', {
    'line_items[0][price]': price.id,
    'line_items[0][quantity]': '1',
    'metadata[invoice_id]': invoiceId,
    'restrictions[completed_sessions][limit]': '1',
  });
}

/** Verifies a Stripe-Signature header against the raw body. */
export function verifyStripeSignature(rawBody: string, header: string | null, secret: string): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(
    header.split(',').map((p) => p.split('=') as [string, string]).filter((p) => p.length === 2),
  );
  const t = parts.t;
  const signatures = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  if (!t || signatures.length === 0) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return signatures.some((s) => {
    const a = Buffer.from(s, 'hex');
    const b = Buffer.from(expected, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  });
}
