'use server';

import type { ActionResult } from '@/lib/action-result';
import { withRole } from '@/lib/db';
import { isJobCategory, JOB_CATEGORIES, normalizePhone, str } from '@/lib/format';
import { locatePlace } from '@/lib/geo';
import { sendSms } from '@/lib/messaging';
import { formatLongDay, isYmd, ymd } from '@/lib/time';

// Driver sign-ups for texts: a one-off waitlist for a day, and seasonal alerts.

export async function joinWaitlist(where: string, near: string, date: string, type: string, form: FormData): Promise<ActionResult> {
  const phone = normalizePhone(str(form, 'phone'));
  const place = await locatePlace(where, near);
  if (!phone) return { error: 'Enter a 10-digit mobile number.' };
  if (form.get('consent') === null) return { error: 'Please agree to get the text.' };
  if (!place || !isYmd(date) || date < ymd() || !isJobCategory(type)) return { error: 'Search again and try once more.' };
  try {
    await withRole('app_service', null, async (db) => {
      const { rows } = await db.query<{ n: number }>(
        'select count(*)::int as n from public.waitlist where phone = $1 and notified_at is null', [phone]);
      if (rows[0].n >= 5) throw Object.assign(new Error('too many'), { tooMany: true });
      await db.query(
        `insert into public.waitlist (phone, category, date, where_text, lat, lng, consent_at)
         values ($1, $2, $3, $4, $5, $6, now())
         on conflict (phone, category, date) do update set notified_at = null, where_text = excluded.where_text,
                     lat = excluded.lat, lng = excluded.lng, consent_at = now()`,
        [phone, type, date, place.label.slice(0, 60), place.lat, place.lng],
      );
    });
  } catch (err) {
    if ((err as { tooMany?: boolean }).tooMany) return { error: "You're already waiting on 5 days. We'll text you when one opens." };
    console.error(err);
    return { error: 'Something went wrong. Please try again.' };
  }
  await sendSms(phone,
    `Squeeze-In: you're on the list. We'll text you once if a shop near ${place.label === 'your location' ? 'you' : place.label} opens time for ` +
      `${JOB_CATEGORIES[type].toLowerCase()} on ${formatLongDay(`${date}T12:00:00Z`)}. Reply STOP to opt out.`,
    { kind: 'waitlist_joined' });
  return { message: "You're on the list. We'll text you if something opens up." };
}

export async function joinSeasonAlert(form: FormData): Promise<ActionResult> {
  const phone = normalizePhone(str(form, 'phone'));
  const postal = str(form, 'postal_code').slice(0, 60) || null;
  if (!phone) return { error: 'Enter a 10-digit mobile number.' };
  if (form.get('consent') === null) return { error: 'Please agree to get the texts.' };
  await withRole('app_service', null, (db) =>
    db.query(
      `insert into public.season_alerts (phone, postal_code, category, consent_at)
       values ($1, $2, 'tires', now())
       on conflict (phone, category) do update
         set postal_code = coalesce(excluded.postal_code, public.season_alerts.postal_code),
             consent_at = now(), unsubscribed_at = null`,
      [phone, postal],
    ));
  await sendSms(phone,
    'Squeeze-In: you\'re signed up for tire season alerts. We\'ll text you in spring and fall when shops open ' +
      'tire swap times. Reply STOP to opt out.',
    { kind: 'season_joined' });
  return { message: "You're signed up. We'll text you when tire swap season opens." };
}
