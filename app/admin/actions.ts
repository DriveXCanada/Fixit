'use server';

import { revalidatePath } from 'next/cache';
import { dbErrorMessage, type ActionResult } from '@/lib/action-result';
import { requireAdmin } from '@/lib/admin';
import { withRole } from '@/lib/db';
import { loadDemoData, removeDemoData } from '@/lib/demo';
import { runScheduledJobs } from '@/lib/jobs';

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
  return done(`Expired ${r.expired} request(s), sent ${r.feedbackTexts} feedback text(s).`);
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
