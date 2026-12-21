import 'server-only';
import type { PoolClient } from 'pg';
import { withRole } from '@/lib/db';

export type ConsentSource = 'signup_form' | 'booking_form' | 'sms_reply';

/**
 * Adds a number to the tire season list (or re-subscribes it). Only call this
 * after the driver's own opt-in: a ticked, unticked-by-default box or their
 * own TIRES reply. Never from the terms of service or a booking alone.
 */
export async function subscribeSeasonAlerts(phone: string, source: ConsentSource, postal: string | null = null, db?: PoolClient) {
  const run = (c: PoolClient) => c.query(
    `insert into public.season_alerts (phone, postal_code, category, consent_at, consent_source)
     values ($1, $2, 'tires', now(), $3)
     on conflict (phone, category) do update
       set postal_code = coalesce(excluded.postal_code, public.season_alerts.postal_code),
           consent_at = now(), consent_source = excluded.consent_source, unsubscribed_at = null`,
    [phone, postal, source]);
  if (db) await run(db);
  else await withRole('app_service', null, run);
}

/** Whether the number is already on the tire season list (and hasn't opted out). */
export async function onSeasonList(phone: string): Promise<boolean> {
  return withRole('app_service', null, async (db) =>
    !!(await db.query(
      `select 1 from public.season_alerts where phone = $1 and category = 'tires' and unsubscribed_at is null`, [phone])).rowCount);
}
