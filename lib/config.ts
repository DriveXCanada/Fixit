import 'server-only';

// Everything optional falls back to a working demo: messages are logged to
// the admin outbox instead of sent, and locations come from the postal-code table in lib/geo.ts.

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
  mapboxToken: () => process.env.MAPBOX_TOKEN ?? null,
  /** Minutes a shop has to answer a request. */
  requestExpiryMinutes: () => {
    const m = Number(process.env.REQUEST_EXPIRY_MINUTES ?? '60');
    return Number.isInteger(m) && m >= 10 && m <= 240 ? m : 60;
  },
  cronSecret: () => process.env.CRON_SECRET ?? null,
};
