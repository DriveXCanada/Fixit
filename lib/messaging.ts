import 'server-only';
import { config } from '@/lib/config';
import { withRole } from '@/lib/db';

// Sends a text or email when the provider is configured, and records every
// message in outbound_messages (admin → Messages). Without a provider, or for
// demo bookings and 555-01xx numbers, the message is only logged.

type Meta = { kind: string; bookingId?: string | null; invoiceId?: string | null; logOnly?: boolean };

const FICTIONAL = /^\+1\d{3}55501\d{2}$/;

async function record(
  channel: 'sms' | 'email', to: string, subject: string | null, body: string, meta: Meta,
  status: 'logged' | 'sent' | 'failed', providerId: string | null, error: string | null,
) {
  await withRole('app_service', null, (db) =>
    db.query(
      `insert into public.outbound_messages
         (channel, kind, to_address, subject, body, booking_id, invoice_id, status, provider_id, error)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [channel, meta.kind, to, subject, body, meta.bookingId ?? null, meta.invoiceId ?? null, status, providerId, error],
    ),
  );
}

export async function sendSms(to: string, body: string, meta: Meta): Promise<void> {
  const twilio = config.twilio();
  if (!twilio || meta.logOnly || FICTIONAL.test(to)) {
    await record('sms', to, null, body, meta, 'logged', null, null);
    return;
  }
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twilio.sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${twilio.sid}:${twilio.token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(
        twilio.from.startsWith('MG')
          ? { To: to, MessagingServiceSid: twilio.from, Body: body }
          : { To: to, From: twilio.from, Body: body },
      ),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as { sid?: string; message?: string };
    if (!res.ok) throw new Error(data.message ?? `Twilio HTTP ${res.status}`);
    await record('sms', to, null, body, meta, 'sent', data.sid ?? null, null);
  } catch (err) {
    console.error('sms failed', err);
    await record('sms', to, null, body, meta, 'failed', null, String((err as Error).message ?? err));
  }
}

export async function sendEmail(to: string, subject: string, body: string, meta: Meta): Promise<void> {
  const resend = config.resend();
  if (!resend || meta.logOnly || to.endsWith('@example.com')) {
    await record('email', to, subject, body, meta, 'logged', null, null);
    return;
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${resend.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: resend.from, to: [to], subject, text: body }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok) throw new Error(data.message ?? `Resend HTTP ${res.status}`);
    await record('email', to, subject, body, meta, 'sent', data.id ?? null, null);
  } catch (err) {
    console.error('email failed', err);
    await record('email', to, subject, body, meta, 'failed', null, String((err as Error).message ?? err));
  }
}
