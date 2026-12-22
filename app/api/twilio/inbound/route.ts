import { createHmac, timingSafeEqual } from 'node:crypto';
import { appUrl, config } from '@/lib/config';
import { subscribeSeasonAlerts } from '@/lib/alerts';
import { withRole } from '@/lib/db';
import { classifyServed } from '@/lib/feedback';
import { normalizePhone } from '@/lib/format';
import { autoReplyToText, notifyDriverCancelled, notifyShopOfDriverText, notifyTimeChangeAnswered } from '@/lib/notify';

// Twilio "A message comes in" webhook: point the number's messaging webhook
// at https://<domain>/api/twilio/inbound (HTTP POST).
//
// Every text is kept in inbound_messages (admin → Inbox). "C" cancels the
// next booking, STOP takes the number off alert lists, an answer to the
// feedback text is stored as feedback, and anything else is a question:
// linked to the sender's booking, passed to the shop once it has accepted,
// and answered automatically.

const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';
const xml = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
const twiml = (message?: string) => new Response(
  message ? `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${xml(message)}</Message></Response>` : EMPTY_TWIML,
  { headers: { 'Content-Type': 'text/xml' } });

/** "C": cancel the driver's next upcoming booking. Returns the reply text. */
async function cancelNext(from: string): Promise<{ reply: string; bookingId: string | null }> {
  const token = await withRole('app_service', null, async (db) => {
    const { rows } = await db.query<{ public_token: string }>(
      `select b.public_token from public.bookings b join public.booking_contacts c on c.booking_id = b.id
        where c.customer_phone = $1 and b.status in ('pending', 'confirmed')
          and coalesce(b.dropoff_until, b.start_at) > now()
        order by b.start_at limit 1`,
      [from],
    );
    return rows[0]?.public_token ?? null;
  });
  if (!token) return { reply: "Squeeze-In: we couldn't find an upcoming booking to cancel for this number.", bookingId: null };
  const id = await withRole('app_service', null, async (db) =>
    (await db.query<{ id: string }>('select public.cancel_booking_by_driver($1) as id', [token])).rows[0].id);
  await notifyDriverCancelled(id);
  return { reply: '', bookingId: id };  // notifyDriverCancelled already texted the confirmation
}

function validSignature(url: string, params: URLSearchParams, signature: string | null, token: string): boolean {
  if (!signature) return false;
  const data = url + [...params.keys()].sort().map((k) => k + params.get(k)).join('');
  const expected = createHmac('sha1', token).update(data).digest('base64');
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

type Kind = 'cancel' | 'stop' | 'feedback' | 'question' | 'other' | 'alerts' | 'reschedule';

async function record(from: string, body: string, kind: Kind, bookingId: string | null, sid: string | null): Promise<string> {
  return withRole('app_service', null, async (db) =>
    (await db.query<{ id: string }>(
      `insert into public.inbound_messages (from_phone, body, kind, booking_id, twilio_sid)
       values ($1, $2, $3, $4, $5) on conflict (twilio_sid) do nothing returning id`,
      [from, body, kind, bookingId, sid],
    )).rows[0]?.id ?? '');
}

/** The booking a text is most likely about: the next one coming up, else one from the last week. */
async function bookingFor(from: string): Promise<{ id: string; status: string } | null> {
  return withRole('app_service', null, async (db) => {
    const { rows } = await db.query<{ id: string; status: string }>(
      `(select b.id, b.status::text from public.bookings b join public.booking_contacts c on c.booking_id = b.id
         where c.customer_phone = $1 and b.status in ('pending', 'confirmed')
           and greatest(b.end_at, coalesce(b.dropoff_until, b.end_at)) > now() - interval '2 hours'
         order by b.start_at limit 1)
       union all
       (select b.id, b.status::text from public.bookings b join public.booking_contacts c on c.booking_id = b.id
         where c.customer_phone = $1 and b.status in ('confirmed', 'completed', 'no_show')
           and b.start_at > now() - interval '7 days'
         order by b.start_at desc limit 1)
       limit 1`,
      [from],
    );
    return rows[0] ?? null;
  });
}

/** A reply to "how was your service?": the last text we sent this number was the feedback text. */
async function feedbackBooking(from: string): Promise<string | null> {
  return withRole('app_service', null, async (db) => {
    const { rows } = await db.query<{ booking_id: string | null; kind: string }>(
      `select m.booking_id, m.kind from public.outbound_messages m
        where m.channel = 'sms' and m.to_address = $1 and m.created_at > now() - interval '30 days'
          and m.kind not in ('auto_reply', 'admin_reply')
        order by m.created_at desc limit 1`,
      [from],
    );
    return rows[0]?.kind === 'feedback_request' ? rows[0].booking_id : null;
  });
}

/** At most one automatic reply per number every 6 hours, so two auto-responders can't loop. */
async function mayAutoReply(from: string): Promise<boolean> {
  return withRole('app_service', null, async (db) =>
    !(await db.query(
      `select 1 from public.inbound_messages where from_phone = $1 and auto_replied and created_at > now() - interval '6 hours'`,
      [from],
    )).rowCount);
}

async function handleText(from: string, body: string, sid: string | null): Promise<void> {
  const fb = await feedbackBooking(from);
  if (fb) {
    const id = await record(from, body, 'feedback', fb, sid);
    if (!id) return;
    await withRole('app_service', null, (db) =>
      db.query('insert into public.feedback (booking_id, reply_text, served) values ($1, $2, $3)', [fb, body, classifyServed(body)]));
    return;
  }
  const booking = await bookingFor(from);
  const reply = await mayAutoReply(from);
  const id = await record(from, body, booking ? 'question' : 'other', booking?.id ?? null, sid);
  if (!id) return;  // Twilio retried a text we already have
  if (booking) await notifyShopOfDriverText(booking.id, body);
  if (reply) {
    await withRole('app_service', null, (db) =>
      db.query('update public.inbound_messages set auto_replied = true where id = $1', [id]));
    await autoReplyToText(from, booking?.id ?? null);
  }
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
  const sid = params.get('MessageSid') || params.get('SmsSid') || null;
  if (!from || !body) return twiml();
  if (sid) {
    const seen = await withRole('app_service', null, async (db) =>
      (await db.query('select 1 from public.inbound_messages where twilio_sid = $1', [sid])).rowCount);
    if (seen) return twiml();
  }

  if (/^c$/i.test(body)) {
    try {
      const { reply, bookingId } = await cancelNext(from);
      await record(from, body, 'cancel', bookingId, sid);
      return twiml(reply || undefined);
    } catch (err) {
      console.error('sms cancel failed', err);
      await record(from, body, 'cancel', null, sid);
      return twiml('Squeeze-In: that booking can no longer be cancelled by text. Please call the shop.');
    }
  }
  if (/^(stop|stopall|end|quit|unsubscribe|cancel)$/i.test(body)) {
    // Twilio blocks further texts itself; also take them off our alert lists.
    await withRole('app_service', null, async (db) => {
      await db.query('update public.season_alerts set unsubscribed_at = now() where phone = $1 and unsubscribed_at is null', [from]);
      await db.query('delete from public.waitlist where phone = $1', [from]);
    });
    await record(from, body, 'stop', null, sid);
    return twiml();
  }
  if (/^tires?[.!]?$/i.test(body)) {
    // The driver's own opt-in, in reply to the invitation in their booking-confirmed text.
    await subscribeSeasonAlerts(from, 'sms_reply');
    await record(from, body, 'alerts', null, sid);
    return twiml("Squeeze-In: you're on the tire season list. We'll text you in spring and fall when shops open " +
      'tire swap times. Reply STOP to opt out.');
  }
  const yesNo = body.match(/^(yes|y|ok|no|n)[.!]?$/i);
  if (yesNo) {
    // An answer to the shop's request to move a booking (the newest open one for this number).
    const change = await withRole('app_service', null, async (db) =>
      (await db.query<{ id: string; booking_id: string }>(
        `select t.id, t.booking_id from public.booking_time_changes t
           join public.bookings b on b.id = t.booking_id
           join public.booking_contacts c on c.booking_id = b.id
          where c.customer_phone = $1 and t.status = 'proposed' and t.expires_at > now() and b.status = 'confirmed'
          order by t.created_at desc limit 1`, [from])).rows[0]);
    if (change) {
      const accept = /^(yes|y|ok)/i.test(yesNo[1]);
      await record(from, body, 'reschedule', change.booking_id, sid);
      try {
        await withRole('app_service', null, (db) => db.query('select public.answer_time_change($1, $2, $3)', [change.id, accept, 'sms']));
        await notifyTimeChangeAnswered(change.id);  // texts the driver the confirmation
      } catch (err) {
        console.error('sms time change answer failed', err);
        return twiml('Squeeze-In: that change is no longer open. Please call the shop.');
      }
      return twiml();
    }
  }
  if (/^(start|unstop|help|info|yes)$/i.test(body) && !(await feedbackBooking(from))) {
    // Twilio answers START / HELP itself.
    await record(from, body, 'other', null, sid);
    return twiml();
  }
  try {
    await handleText(from, body, sid);
  } catch (err) {
    console.error('inbound text failed', err);
  }
  return twiml();
}
