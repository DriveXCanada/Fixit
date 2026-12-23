import 'server-only';
import { appUrl } from '@/lib/config';
import { withRole } from '@/lib/db';
import { serviceNames } from '@/lib/services';
import { geocodeShop } from '@/lib/geo';
import { sendSms } from '@/lib/messaging';
import { notifyAutoCompleted, notifyExpired, notifyFeedbackRequest, notifyReminder } from '@/lib/notify';
import { searchOpenings } from '@/lib/public-data';
import { formatLongDay } from '@/lib/time';

// Scheduled work. Each job is safe to run as often as you like; the app runs
// them every minute (lib/startup.ts), and /api/cron/run can trigger them too.

export async function expireRequests(): Promise<number> {
  const ids = await withRole('app_service', null, async (db) => {
    const { rows } = await db.query<{ booking_id: string }>('select booking_id from public.expire_pending_bookings()');
    return rows.map((r) => r.booking_id);
  });
  for (const id of ids) await notifyExpired(id);
  return ids.length;
}

/** "How was your service?" texts, 2+ hours after the appointment ended. */
export async function sendFeedbackRequests(): Promise<number> {
  const ids = await withRole('app_service', null, async (db) => {
    const { rows } = await db.query<{ id: string }>(
      `update public.bookings
          set feedback_sent_at = now()
        where feedback_sent_at is null
          and status in ('confirmed', 'completed', 'no_show')
          and end_at <= now() - interval '2 hours'
          and end_at > now() - interval '3 days'
        returning id`,
    );
    return rows.map((r) => r.id);
  });
  for (const id of ids) await notifyFeedbackRequest(id);
  return ids.length;
}

/**
 * Reminder texts for confirmed bookings:
 *  - "eve": the evening before (6–9:30pm, the shop's local time), if the appointment is 3+ hours away;
 *  - "soon": about 2 hours before a timed appointment (not before 7am local).
 * Skipped when the shop confirmed less than an hour ago (the confirmation text is enough).
 */
export async function sendReminders(): Promise<number> {
  const due = await withRole('app_service', null, async (db) => {
    const eve = await db.query<{ id: string }>(
      `update public.bookings b
          set reminder_eve_sent_at = now()
         from public.shops s
        where s.id = b.shop_id and b.status = 'confirmed' and b.reminder_eve_sent_at is null
          and b.start_at > now() + interval '3 hours'
          and b.responded_at < now() - interval '1 hour'
          and (b.start_at at time zone s.time_zone)::date = (now() at time zone s.time_zone)::date + 1
          and (now() at time zone s.time_zone)::time between '18:00' and '21:30'
        returning b.id`,
    );
    const soon = await db.query<{ id: string }>(
      `update public.bookings b
          set reminder_soon_sent_at = now()
         from public.shops s
        where s.id = b.shop_id and b.status = 'confirmed' and b.reminder_soon_sent_at is null and not b.is_dropoff
          and b.start_at between now() + interval '15 minutes' and now() + interval '2 hours'
          and b.responded_at < now() - interval '1 hour'
          and (now() at time zone s.time_zone)::time >= '07:00'
        returning b.id`,
    );
    return [...eve.rows.map((r) => [r.id, 'eve'] as const), ...soon.rows.map((r) => [r.id, 'soon'] as const)];
  });
  for (const [id, which] of due) await notifyReminder(id, which);
  return due.length;
}

/** Waitlist: text each driver once when an opening appears for their day, job type and area. */
export async function checkWaitlist(): Promise<number> {
  const entries = await withRole('app_service', null, async (db) => {
    await db.query(`delete from public.waitlist where date < (now() at time zone 'America/Vancouver')::date`);
    const { rows } = await db.query<{
      id: string; phone: string; category: string; date: string; where_text: string; lat: number; lng: number;
    }>(
      `select id, phone, category, to_char(date, 'YYYY-MM-DD') as date, where_text, lat, lng
         from public.waitlist where notified_at is null order by created_at limit 100`,
    );
    return rows;
  });
  let sent = 0;
  for (const w of entries) {
    const found = await searchOpenings(w.date, w.category, w.lat, w.lng, 40, 1);
    if (!found.length) continue;
    const claimed = await withRole('app_service', null, (db) =>
      db.query('update public.waitlist set notified_at = now() where id = $1 and notified_at is null', [w.id]));
    if (!claimed.rowCount) continue;
    const link = `${appUrl()}/search?${new URLSearchParams({ where: w.where_text, ...(w.where_text === 'your location' ? { near: `${Number(w.lat).toFixed(3)},${Number(w.lng).toFixed(3)}` } : {}), date: w.date, type: w.category })}`;
    await sendSms(w.phone,
      `Squeeze-In: an opening just came up for ${((await serviceNames()).get(w.category) ?? 'service').toLowerCase()} on ` +
        `${formatLongDay(`${w.date}T12:00:00Z`)} near ${w.where_text === 'your location' ? 'you' : w.where_text}. Grab it before it's gone: ${link}`,
      { kind: 'waitlist_opening' });
    sent++;
  }
  return sent;
}

let running = false;

/** Runs every job once. Skips if a run is already in progress in this process. */
/**
 * Shops placed only by postal area (or never looked up): try the street
 * address again, one shop a minute, each at most once a week. Demo shops keep
 * their hand-placed points.
 */
async function refineShopLocations(): Promise<number> {
  const shop = await withRole('app_service', null, async (db) =>
    (await db.query<{ id: string; address_line: string; city: string; postal_code: string }>(
      `select id, address_line, city, postal_code from public.shops
        where slug not like 'demo-%' and coalesce(location_source, 'postal') = 'postal'
          and (location_checked_at is null or location_checked_at < now() - interval '7 days')
        order by location_checked_at nulls first limit 1`)).rows[0]);
  if (!shop) return 0;
  const point = await geocodeShop(shop.address_line, shop.city, shop.postal_code);
  await withRole('app_service', null, (db) =>
    db.query(
      `update public.shops set location_checked_at = now(),
              location_source = case when $2 then 'address' else 'postal' end,
              lat = case when $2 then $3 else coalesce(lat, $3) end,
              lng = case when $2 then $4 else coalesce(lng, $4) end
        where id = $1`,
      [shop.id, !!point?.precise, point?.lat ?? null, point?.lng ?? null]));
  return point?.precise ? 1 : 0;
}

/** From 10pm in each shop's time zone: accepted bookings nobody marked become completed (the shop can switch to no-show for 3 days). */
export async function autoComplete(): Promise<number> {
  const rows = await withRole('app_service', null, async (db) =>
    (await db.query<{ shop_id: string; n: number }>('select shop_id, n from public.auto_complete_bookings()')).rows);
  for (const r of rows) await notifyAutoCompleted(r.shop_id, r.n);
  return rows.reduce((a, r) => a + r.n, 0);
}

const INSTANCE = `${process.env.RAILWAY_REPLICA_ID ?? process.env.HOSTNAME ?? 'app'}-${process.pid}`;

/** Only one app instance runs the jobs each minute: the one that takes the lease. */
async function takeLease(): Promise<boolean> {
  return withRole('app_service', null, async (db) =>
    ((await db.query(
      `update public.job_leases set holder = $1, held_until = now() + interval '50 seconds'
        where name = 'scheduled' and (held_until < now() or holder = $1)`, [INSTANCE])).rowCount ?? 0) > 0);
}

/** force: run now even if another instance holds this minute's lease (admin "run now", external cron). */
export async function runScheduledJobs(force = false): Promise<Record<string, number> | null> {
  if (running) return null;
  running = true;
  try {
    if (!force && !(await takeLease())) return null;
    return {
      expired: await expireRequests(),
      feedbackTexts: await sendFeedbackRequests(),
      reminders: await sendReminders(),
      waitlist: await checkWaitlist(),
      autoCompleted: await autoComplete(),
      locations: await refineShopLocations().catch((err) => { console.error('location refine failed', err); return 0; }),
    };
  } finally {
    running = false;
  }
}
