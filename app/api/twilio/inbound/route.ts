import { createHmac, timingSafeEqual } from 'node:crypto';
import { appUrl, config } from '@/lib/config';
import { withRole } from '@/lib/db';
import { classifyServed } from '@/lib/feedback';
import { normalizePhone } from '@/lib/format';

// Twilio "A message comes in" webhook: point the number's messaging webhook
// at https://<domain>/api/twilio/inbound (HTTP POST). Replies are stored as
// feedback on the driver's most recent booking that got a feedback text.

const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';

function validSignature(url: string, params: URLSearchParams, signature: string | null, token: string): boolean {
  if (!signature) return false;
  const data = url + [...params.keys()].sort().map((k) => k + params.get(k)).join('');
  const expected = createHmac('sha1', token).update(data).digest('base64');
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  const twilio = config.twilio();
  if (!twilio) return new Response('not configured', { status: 404 });
  const raw = await req.text();
  const params = new URLSearchParams(raw);
  if (!validSignature(`${appUrl()}/api/twilio/inbound`, params, req.headers.get('x-twilio-signature'), twilio.token)) {
    return new Response('bad signature', { status: 403 });
  }

  const from = normalizePhone(params.get('From') ?? '');
  const body = (params.get('Body') ?? '').trim().slice(0, 1600);
  if (from && body && !/^(stop|start|unstop|help|cancel|end|quit|unsubscribe)$/i.test(body)) {
    await withRole('app_service', null, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select b.id from public.bookings b join public.booking_contacts c on c.booking_id = b.id
          where c.customer_phone = $1 and b.feedback_sent_at is not null
            and b.feedback_sent_at > now() - interval '30 days'
          order by b.feedback_sent_at desc limit 1`,
        [from],
      );
      if (rows[0]) {
        await db.query('insert into public.feedback (booking_id, reply_text, served) values ($1, $2, $3)',
          [rows[0].id, body, classifyServed(body)]);
      }
    });
  }
  return new Response(EMPTY_TWIML, { headers: { 'Content-Type': 'text/xml' } });
}
