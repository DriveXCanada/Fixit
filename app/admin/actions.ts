'use server';

import { revalidatePath } from 'next/cache';
import { dbErrorMessage, type ActionResult } from '@/lib/action-result';
import { requireAdmin } from '@/lib/admin';
import { withRole } from '@/lib/db';
import { loadDemoData, removeDemoData } from '@/lib/demo';
import { generateAndSendInvoices, sendInvoice } from '@/lib/invoices';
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

export async function markInvoicePaid(invoiceId: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  try {
    await withRole('app_authenticated', admin.id, (db) =>
      db.query(`update public.invoices set status = 'paid', paid_via = 'etransfer', paid_at = now()
                 where id = $1 and status <> 'paid'`, [invoiceId]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  return done();
}

export async function markInvoiceOverdue(invoiceId: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  await withRole('app_authenticated', admin.id, (db) =>
    db.query(`update public.invoices set status = 'overdue' where id = $1 and status = 'sent'`, [invoiceId]));
  return done();
}

export async function resendInvoice(invoiceId: string): Promise<ActionResult> {
  await requireAdmin();
  await sendInvoice(invoiceId);
  return done('Invoice emailed.');
}

export async function generateInvoicesNow(): Promise<ActionResult> {
  await requireAdmin();
  try {
    const n = await generateAndSendInvoices();
    return done(n ? `Created and sent ${n} invoice${n === 1 ? '' : 's'} for last month.` : 'No new invoices: every shop with completed bookings last month already has one.');
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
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
  return done(`Expired ${r.expired} request(s), sent ${r.feedbackTexts} feedback text(s), created ${r.invoices} invoice(s), marked ${r.overdue} overdue.`);
}

export async function resetDemo(): Promise<ActionResult> {
  await requireAdmin();
  await loadDemoData();
  return done('Demo data reset: fresh requests, bookings and invoices.');
}

export async function removeDemo(): Promise<ActionResult> {
  await requireAdmin();
  await removeDemoData();
  return done('Demo data removed. It will not load again.');
}
