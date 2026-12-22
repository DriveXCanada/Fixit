'use server';

import { revalidatePath } from 'next/cache';
import { dbErrorMessage, type ActionResult } from '@/lib/action-result';
import { requireAdmin } from '@/lib/admin';
import { withRole } from '@/lib/db';
import { loadDemoData, removeDemoData } from '@/lib/demo';
import { runScheduledJobs } from '@/lib/jobs';
import { normalizePhone, str } from '@/lib/format';
import { notifyFeaturedDecided, sendAdminReply } from '@/lib/notify';
import { sendSms } from '@/lib/messaging';

const done = (message?: string): ActionResult => {
  revalidatePath('/admin', 'layout');
  return message ? { message } : {};
};

export async function setShopStatus(shopId: string, status: 'active' | 'paused'): Promise<ActionResult> {
  const admin = await requireAdmin();
  if (status !== 'active' && status !== 'paused') return { error: 'Unknown status.' };
  try {
    await withRole('app_authenticated', admin.id, (db) => db.query('select public.admin_set_shop_status($1, $2)', [shopId, status]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  return done();
}

export async function setServed(feedbackId: string, served: 'yes' | 'no' | 'unknown'): Promise<ActionResult> {
  const admin = await requireAdmin();
  if (!['yes', 'no', 'unknown'].includes(served)) return { error: 'Unknown value.' };
  await withRole('app_authenticated', admin.id, (db) =>
    db.query('update public.feedback set served = $2 where id = $1', [feedbackId, served]));
  return done();
}

export async function runJobsNow(): Promise<ActionResult> {
  await requireAdmin();
  const r = await runScheduledJobs();
  if (!r) return { message: 'Jobs are already running. Try again in a moment.' };
  return done(`Expired ${r.expired} request(s), sent ${r.feedbackTexts} feedback text(s), ${r.reminders} reminder(s), ${r.waitlist} waitlist text(s).`);
}

export async function resetDemo(): Promise<ActionResult> {
  await requireAdmin();
  await loadDemoData();
  return done('Demo data reset: fresh requests and bookings.');
}

export async function removeDemo(): Promise<ActionResult> {
  await requireAdmin();
  await removeDemoData();
  return done('Demo data removed. It will not load again.');
}

/** Texts every active tire-season subscriber (not texted in the last 7 days). */
export async function sendSeasonAlert(form: FormData): Promise<ActionResult> {
  await requireAdmin();
  const message = str(form, 'message').slice(0, 320);
  if (message.length < 10) return { error: 'Write the text to send.' };
  if (!/stop/i.test(message)) return { error: 'Include "Reply STOP to opt out." in the text.' };
  const phones = await withRole('app_service', null, async (db) =>
    (await db.query<{ phone: string }>(
      `update public.season_alerts set last_sent_at = now()
        where unsubscribed_at is null and (last_sent_at is null or last_sent_at < now() - interval '7 days')
        returning phone`,
    )).rows.map((r) => r.phone));
  for (const p of phones) await sendSms(p, message, { kind: 'season_alert' });
  return done(phones.length ? `Sent to ${phones.length} subscriber(s).` : 'Nobody to send to (everyone was texted in the last 7 days).');
}

export async function replyToText(phone: string, bookingId: string | null, form: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const to = normalizePhone(phone);
  const message = str(form, 'message').slice(0, 600);
  if (!to) return { error: 'That phone number is not valid.' };
  if (message.length < 2) return { error: 'Write a message.' };
  await sendAdminReply(to, message, bookingId);
  await withRole('app_authenticated', admin.id, (db) =>
    db.query('update public.inbound_messages set read_at = now() where from_phone = $1 and read_at is null', [to]));
  return done('Sent.');
}

export async function markTextsRead(phone: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  await withRole('app_authenticated', admin.id, (db) =>
    db.query('update public.inbound_messages set read_at = now() where from_phone = $1 and read_at is null', [phone]));
  return done('Marked as read.');
}

export async function decideFeatured(id: string, decision: 'approve' | 'decline' | 'cancel'): Promise<ActionResult> {
  const admin = await requireAdmin();
  if (!['approve', 'decline', 'cancel'].includes(decision)) return { error: 'Unknown decision.' };
  try {
    await withRole('app_authenticated', admin.id, (db) => db.query('select public.admin_decide_featured($1, $2)', [id, decision]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  await notifyFeaturedDecided(id, decision);
  return done(decision === 'approve' ? "Approved. It is on that month's bill." : decision === 'decline' ? 'Declined.' : 'Cancelled and taken off the bill.');
}
