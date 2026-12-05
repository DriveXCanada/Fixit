import 'server-only';

// Everything optional falls back to a working demo: messages are logged to
// the admin outbox instead of sent, invoices go out without a card link, and
// locations come from the postal-code table in lib/geo.ts.

export function appUrl(): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
  if (process.env.RAILWAY_PUBLIC_DOMAIN) return `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`;
  return `http://localhost:${process.env.PORT ?? 3000}`;
}

export const config = {
  twilio: () =>
    process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM
      ? { sid: process.env.TWILIO_ACCOUNT_SID, token: process.env.TWILIO_AUTH_TOKEN, from: process.env.TWILIO_FROM }
      : null,
  resend: () =>
    process.env.RESEND_API_KEY && process.env.EMAIL_FROM
      ? { key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM }
      : null,
  stripe: () => (process.env.STRIPE_SECRET_KEY ? { key: process.env.STRIPE_SECRET_KEY } : null),
  stripeWebhookSecret: () => process.env.STRIPE_WEBHOOK_SECRET ?? null,
  mapboxToken: () => process.env.MAPBOX_TOKEN ?? null,
  etransferEmail: () => process.env.E_TRANSFER_EMAIL ?? null,
  /** HST as a fraction, e.g. 0.15. 0 until registered. */
  taxRate: () => {
    const r = Number(process.env.TAX_RATE ?? '0');
    return Number.isFinite(r) && r >= 0 && r < 1 ? r : 0;
  },
  /** Minutes a shop has to answer a request. */
  requestExpiryMinutes: () => {
    const m = Number(process.env.REQUEST_EXPIRY_MINUTES ?? '60');
    return Number.isInteger(m) && m >= 10 && m <= 240 ? m : 60;
  },
  cronSecret: () => process.env.CRON_SECRET ?? null,
};
