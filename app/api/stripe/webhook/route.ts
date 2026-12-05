import { config } from '@/lib/config';
import { withRole } from '@/lib/db';
import { verifyStripeSignature } from '@/lib/stripe';

// Stripe webhook (event: checkout.session.completed) at
// https://<domain>/api/stripe/webhook. Marks the invoice behind a paid
// payment link as paid by card.

export async function POST(req: Request) {
  const secret = config.stripeWebhookSecret();
  if (!secret) return new Response('not configured', { status: 404 });
  const raw = await req.text();
  if (!verifyStripeSignature(raw, req.headers.get('stripe-signature'), secret)) {
    return new Response('bad signature', { status: 400 });
  }
  const event = JSON.parse(raw) as {
    type: string;
    data: { object: { payment_link?: string | null; payment_status?: string; metadata?: Record<string, string> } };
  };
  if (event.type === 'checkout.session.completed' && event.data.object.payment_status === 'paid') {
    const link = event.data.object.payment_link;
    if (link) {
      await withRole('app_service', null, (db) =>
        db.query(
          `update public.invoices set status = 'paid', paid_via = 'card', paid_at = now()
            where stripe_payment_link_id = $1 and status <> 'paid'`,
          [link],
        ),
      );
    }
  }
  return Response.json({ received: true });
}
