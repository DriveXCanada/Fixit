'use server';

import { redirect } from 'next/navigation';
import type { ActionResult } from '@/lib/action-result';
import { subscribeSeasonAlerts } from '@/lib/alerts';
import { config } from '@/lib/config';
import { withRole } from '@/lib/db';
import { normalizeEmail, normalizePhone, str } from '@/lib/format';
import { notifyRequestCreated } from '@/lib/notify';
import { TERMS_VERSION } from '@/lib/terms';
import { isYmd } from '@/lib/time';
import type { PoolClient } from 'pg';

type Details = {
  name: string; phone: string; email: string | null; year: number | null;
  make: string | null; model: string | null; problem: string | null; callFirst: boolean; seasonAlerts: boolean;
};

function readDetails(form: FormData): Details | { error: string } {
  const name = str(form, 'customer_name');
  const phone = normalizePhone(str(form, 'customer_phone'));
  const emailRaw = str(form, 'customer_email');
  const email = emailRaw ? normalizeEmail(emailRaw) : null;
  const yearRaw = str(form, 'vehicle_year');
  const year = yearRaw ? Number(yearRaw) : null;
  if (name.length < 2 || name.length > 120) return { error: 'Enter your name.' };
  if (!phone) return { error: 'Enter a 10-digit mobile number so we can text you.' };
  if (emailRaw && !email) return { error: 'That email address looks wrong. Fix it or leave it blank.' };
  if (year !== null && (!Number.isInteger(year) || year < 1950 || year > 2100)) return { error: 'Enter a valid vehicle year.' };
  if (form.get('sms_consent') === null) return { error: 'Please agree to receive texts about this booking.' };
  return {
    name, phone, email, year,
    make: str(form, 'vehicle_make').slice(0, 40) || null,
    model: str(form, 'vehicle_model').slice(0, 60) || null,
    problem: str(form, 'problem').slice(0, 1000) || null,
    callFirst: form.get('call_first') !== null,
    // Separate, unticked box: its own opt-in, not part of the terms.
    seasonAlerts: form.get('season_alerts') !== null,
  };
}

/** Creates the request (timed or drop-off), texts everyone, and goes to the status page. */
async function submit(d: Details, create: (db: PoolClient) => Promise<{ booking_id: string; public_token: string }>,
                      takenMessage: string): Promise<ActionResult> {
  let created: { booking_id: string; public_token: string };
  try {
    created = await withRole('app_service', null, async (db) => {
      const recent = await db.query<{ n: number }>(
        `select count(*)::int as n from public.bookings b join public.booking_contacts c on c.booking_id = b.id
          where c.customer_phone = $1 and b.status = 'pending' and b.requested_at > now() - interval '1 hour'`,
        [d.phone],
      );
      if (recent.rows[0].n >= 3) throw Object.assign(new Error('too many'), { tooMany: true });
      const made = await create(db);
      // Pressing "Send request" next to the terms notice is the driver's agreement.
      await db.query(
        'update public.bookings set terms_version = $2, terms_accepted_at = now(), call_first = $3 where id = $1',
        [made.booking_id, TERMS_VERSION, d.callFirst]);
      if (d.seasonAlerts) await subscribeSeasonAlerts(d.phone, 'booking_form', null, db);
      return made;
    });
  } catch (err) {
    const e = err as { tooMany?: boolean; code?: string; message?: string };
    if (e.tooMany) return { error: 'You already have 3 requests waiting. Wait for a shop to answer first.' };
    if (e.code === 'P0001' || e.code === 'P0002') return { error: takenMessage };
    console.error(err);
    return { error: 'Something went wrong. Please try again.' };
  }
  await notifyRequestCreated(created.booking_id);
  redirect(`/b/${created.public_token}?sent=1`);
}

export async function requestBooking(jobId: string, startIso: string, form: FormData): Promise<ActionResult> {
  const d = readDetails(form);
  if ('error' in d) return d;
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return { error: 'That time is not valid. Go back and pick a time.' };
  return submit(d, async (db) => (await db.query<{ booking_id: string; public_token: string }>(
    `select booking_id, public_token from public.create_booking_request(
       $1, $2, $3, $4, $5, now(), $6::smallint, $7, $8, $9, make_interval(mins => $10))`,
    [jobId, start, d.name, d.phone, d.email, d.year, d.make, d.model, d.problem, config.requestExpiryMinutes()],
  )).rows[0], 'Sorry, that time was just taken. Go back and pick another.');
}

export async function requestDropoff(jobId: string, date: string, form: FormData): Promise<ActionResult> {
  const d = readDetails(form);
  if ('error' in d) return d;
  if (!isYmd(date)) return { error: 'That day is not valid. Go back and pick a day.' };
  return submit(d, async (db) => (await db.query<{ booking_id: string; public_token: string }>(
    `select booking_id, public_token from public.create_dropoff_request(
       $1, $2::date, $3, $4, $5, now(), $6::smallint, $7, $8, $9, make_interval(mins => $10))`,
    [jobId, date, d.name, d.phone, d.email, d.year, d.make, d.model, d.problem, config.requestExpiryMinutes()],
  )).rows[0], 'Sorry, the last drop-off spot that day was just taken. Go back and pick another day.');
}
