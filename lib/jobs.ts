import 'server-only';
import { withRole } from '@/lib/db';
import { notifyExpired, notifyFeedbackRequest } from '@/lib/notify';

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

let running = false;

/** Runs every job once. Skips if a run is already in progress in this process. */
export async function runScheduledJobs(): Promise<Record<string, number> | null> {
  if (running) return null;
  running = true;
  try {
    return {
      expired: await expireRequests(),
      feedbackTexts: await sendFeedbackRequests(),
    };
  } finally {
    running = false;
  }
}
