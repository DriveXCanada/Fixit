import 'server-only';

// Everything optional falls back to a working demo: messages are logged to
// the admin outbox instead of sent, and locations come from the postal-code table in lib/geo.ts.

/**
 * Tidies a typed-in APP_URL: removes spaces and quotes, repairs "https:" / "https:/" /
 * a missing scheme, and drops any path. Returns null if it still isn't a valid URL.
 */
export function cleanAppUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  let v = raw.trim().replace(/^['"]|['"]$/g, '').replace(/\s+/g, '');
  if (!v) return null;
  v = v.replace(/^(https?):\/*/i, (_m, scheme: string) => `${scheme.toLowerCase()}://`);
  if (!/^https?:\/\//i.test(v)) v = `https://${v}`;
  try {
    const u = new URL(v);
    if (!u.hostname.includes('.') && u.hostname !== 'localhost') return null;
    return u.origin;
  } catch {
    return null;
  }
}

export function appUrl(): string {
  const fromEnv = cleanAppUrl(process.env.APP_URL);
  if (fromEnv) return fromEnv;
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
