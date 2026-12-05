'use server';

import { redirect } from 'next/navigation';
import type { ActionResult } from '@/lib/action-result';
import { config } from '@/lib/config';
import { withRole } from '@/lib/db';
import { normalizeEmail, normalizePhone, str } from '@/lib/format';
import { notifyRequestCreated } from '@/lib/notify';

export async function requestBooking(jobId: string, startIso: string, form: FormData): Promise<ActionResult> {
  const name = str(form, 'customer_name');
  const phone = normalizePhone(str(form, 'customer_phone'));
  const emailRaw = str(form, 'customer_email');
  const email = emailRaw ? normalizeEmail(emailRaw) : null;
  const yearRaw = str(form, 'vehicle_year');
  const year = yearRaw ? Number(yearRaw) : null;
  const make = str(form, 'vehicle_make').slice(0, 40) || null;
  const model = str(form, 'vehicle_model').slice(0, 60) || null;
  const problem = str(form, 'problem').slice(0, 1000) || null;
  const start = new Date(startIso);

  if (name.length < 2 || name.length > 120) return { error: 'Enter your name.' };
  if (!phone) return { error: 'Enter a 10-digit mobile number so we can text you.' };
  if (emailRaw && !email) return { error: 'That email address looks wrong. Fix it or leave it blank.' };
  if (year !== null && (!Number.isInteger(year) || year < 1950 || year > 2100)) return { error: 'Enter a valid vehicle year.' };
  if (form.get('sms_consent') === null) return { error: 'Please agree to receive texts about this booking.' };
  if (Number.isNaN(start.getTime())) return { error: 'That time is not valid. Go back and pick a time.' };

  let created: { booking_id: string; public_token: string };
  try {
    created = await withRole('app_service', null, async (db) => {
      const recent = await db.query<{ n: number }>(
        `select count(*)::int as n from public.bookings b join public.booking_contacts c on c.booking_id = b.id
          where c.customer_phone = $1 and b.status = 'pending' and b.requested_at > now() - interval '1 hour'`,
        [phone],
      );
      if (recent.rows[0].n >= 3) throw Object.assign(new Error('too many'), { tooMany: true });
      const { rows } = await db.query<{ booking_id: string; public_token: string }>(
        `select booking_id, public_token from public.create_booking_request(
           $1, $2, $3, $4, $5, now(), $6::smallint, $7, $8, $9, make_interval(mins => $10))`,
        [jobId, start, name, phone, email, year, make, model, problem, config.requestExpiryMinutes()],
      );
      return rows[0];
    });
  } catch (err) {
    const e = err as { tooMany?: boolean; code?: string; message?: string };
    if (e.tooMany) return { error: 'You already have 3 requests waiting. Wait for a shop to answer first.' };
    if (e.code === 'P0001' || e.code === 'P0002') return { error: 'Sorry, that time was just taken. Go back and pick another.' };
    console.error(err);
    return { error: 'Something went wrong. Please try again.' };
  }

  await notifyRequestCreated(created.booking_id);
  redirect(`/b/${created.public_token}?sent=1`);
}
