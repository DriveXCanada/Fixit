'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { dbErrorMessage, type ActionResult } from '@/lib/action-result';
import { requireAdmin } from '@/lib/admin';
import { setTemporaryPassword } from '@/lib/auth';
import { formatPhone } from '@/lib/format';
import { withRole } from '@/lib/db';
import { loadDemoData, removeDemoData } from '@/lib/demo';
import { runScheduledJobs } from '@/lib/jobs';
import { normalizePhone, str } from '@/lib/format';
import { emailShopMessage, notifyFeaturedDecided, notifyPaymentMethodDecided, sendAdminReply } from '@/lib/notify';
import { isPaymentMethod } from '@/lib/billing';
import { processLogo } from '@/lib/logo';
import { sendSms } from '@/lib/messaging';
import { TIME_ZONES } from '@/lib/time';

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
  const r = await runScheduledJobs(true);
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
  revalidatePath('/admin', 'layout');
  redirect(`/admin/featured?done=${decision}`);
}

export async function adminUploadLogo(shopId: string, form: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const file = form.get('logo');
  if (!(file instanceof File) || file.size === 0) return { error: 'Choose an image file for the logo.' };
  const logo = await processLogo(file);
  if ('error' in logo) return logo;
  try {
    await withRole('app_authenticated', admin.id, (db) => db.query('select public.set_shop_logo($1, $2, $3)', [shopId, logo.mime, logo.data]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/', 'layout');
  return { message: 'Logo saved.' };
}

export async function adminRemoveLogo(shopId: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  try {
    await withRole('app_authenticated', admin.id, (db) => db.query('select public.remove_shop_logo($1)', [shopId]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/', 'layout');
  return { message: 'Logo removed.' };
}

/** Approve the shop's requested change (method = the request), decline it (null), or set the method directly. */
export async function adminSetPaymentMethod(shopId: string, method: 'etransfer' | 'card' | null): Promise<ActionResult> {
  const admin = await requireAdmin();
  if (method !== null && !isPaymentMethod(method)) return { error: 'Unknown payment method.' };
  let asked: string | null = null;
  try {
    asked = await withRole('app_authenticated', admin.id, async (db) => {
      const { rows: [r] } = await db.query<{ req: string | null; cur: string | null }>(
        'select payment_method_request as req, payment_method as cur from public.shops where id = $1', [shopId]);
      await db.query('select public.admin_set_payment_method($1, $2)', [shopId, method]);
      return r?.req ?? null;
    });
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  await notifyPaymentMethodDecided(shopId, method !== null, asked);
  return done(method === null ? 'Declined. The shop has been told.' : 'Payment method changed. The shop has been told.');
}

/** Set a shop's time zone (for places that differ from their province's usual zone). */
export async function adminSetTimeZone(shopId: string, form: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const tz = String(form.get('time_zone') ?? '');
  if (!Object.hasOwn(TIME_ZONES, tz)) return { error: 'Pick a time zone.' };
  try {
    await withRole('app_authenticated', admin.id, (db) => db.query('select public.admin_set_shop_time_zone($1, $2)', [shopId, tz]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  return done(`Time zone set to ${TIME_ZONES[tz]}.`);
}

/** Give the shop owner a temporary password (shown here once); they must pick a new one when they log in. */
export async function adminResetPassword(shopId: string): Promise<ActionResult> {
  await requireAdmin();
  const owner = await withRole('app_service', null, async (db) =>
    (await db.query<{ id: string; email: string | null; phone: string | null; slug: string }>(
      `select u.id, u.email, u.phone, s.slug from public.shops s join public.users u on u.id = s.owner_user_id where s.id = $1`,
      [shopId])).rows[0]);
  if (!owner) return { error: 'Shop not found.' };
  if (owner.slug.startsWith('demo-')) return { error: "Demo shops don't have passwords." };
  const temp = await setTemporaryPassword(owner.id);
  return done(`Temporary password for ${owner.email ?? formatPhone(owner.phone)}: ${temp}. ` +
    "Give it to them; they'll choose their own when they log in. They've been logged out everywhere.");
}

/** Mark a shop's invoice for a finished month as paid (date, amount, how). */
export async function markInvoicePaid(shopId: string, month: string, form: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  if (!/^\d{4}-\d{2}$/.test(month)) return { error: 'Unknown month.' };
  const paidOn = str(form, 'paid_on');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) return { error: 'Enter the date it was paid.' };
  const amount = Math.round(Number(str(form, 'amount').replace(/[$,\s]/g, '')) * 100);
  if (!Number.isFinite(amount) || amount < 0 || amount > 100_000_000) return { error: 'Enter the amount paid, like 89.97.' };
  const method = str(form, 'method');
  if (!['etransfer', 'card', 'other'].includes(method)) return { error: 'Pick how it was paid.' };
  try {
    await withRole('app_authenticated', admin.id, (db) =>
      db.query('select public.admin_mark_invoice_paid($1, $2::date, $3::date, $4, $5, $6)',
        [shopId, `${month}-01`, paidOn, amount, method, str(form, 'note').slice(0, 300) || null]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  return done('Marked paid.');
}

export async function markInvoiceUnpaid(shopId: string, month: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  try {
    await withRole('app_authenticated', admin.id, (db) =>
      db.query('select public.admin_mark_invoice_unpaid($1, $2::date)', [shopId, `${month}-01`]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  return done('Marked unpaid.');
}

/** Send a message to shops' portals (and optionally by email). */
export async function sendShopMessage(form: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const kind = str(form, 'kind');
  const title = str(form, 'title').slice(0, 120);
  const body = String(form.get('body') ?? '').trim().slice(0, 5000);
  const audience = str(form, 'audience') === 'all' ? 'all' : 'active';
  const email = form.get('email') !== null;
  if (!['update', 'question', 'feature'].includes(kind)) return { error: 'Pick what kind of message this is.' };
  if (title.length < 2) return { error: 'Give the message a short title.' };
  if (body.length < 2) return { error: 'Write the message.' };
  let id: string;
  try {
    id = await withRole('app_authenticated', admin.id, async (db) =>
      (await db.query<{ id: string }>('select public.admin_send_shop_message($1, $2, $3, $4, $5) as id',
        [kind, title, body, audience, email])).rows[0].id);
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  if (email) await emailShopMessage(id);
  redirect(`/admin/shop-messages?sent=1#m-${id}`);
}

export async function deleteShopMessage(id: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  await withRole('app_authenticated', admin.id, (db) => db.query('select public.admin_delete_shop_message($1)', [id]));
  return done('Deleted. Shops no longer see it.');
}

export async function answerShop(messageId: string, shopId: string, form: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const body = str(form, 'body').slice(0, 2000);
  if (!body) return { error: 'Write your answer first.' };
  try {
    await withRole('app_authenticated', admin.id, (db) => db.query('select public.admin_answer_shop($1, $2, $3)', [messageId, shopId, body]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  return done('Sent. Only this shop sees your answer.');
}

export async function markRepliesRead(messageId: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  await withRole('app_authenticated', admin.id, (db) => db.query('select public.admin_mark_replies_read($1)', [messageId]));
  return done();
}

// ---------------------------------------------------------------------------
// Service types
// ---------------------------------------------------------------------------
export async function adminAddService(form: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const name = str(form, 'name');
  try {
    await withRole('app_authenticated', admin.id, (db) => db.query('select public.admin_add_service_type($1)', [name]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/', 'layout');
  return { message: `Added "${name}". Drivers can pick it now, and shops can file jobs under it.` };
}

export async function adminUpdateService(key: string, form: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  try {
    await withRole('app_authenticated', admin.id, (db) =>
      db.query('select public.admin_update_service_type($1, $2, $3, $4)',
        [key, str(form, 'name'), form.get('active') !== null, Number(str(form, 'sort')) || 100]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/', 'layout');
  return { message: 'Saved.' };
}

export async function adminMergeService(key: string, form: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const into = str(form, 'into');
  let n = 0;
  try {
    n = await withRole('app_authenticated', admin.id, async (db) =>
      (await db.query<{ n: number }>('select public.admin_merge_service_type($1, $2) as n', [key, into])).rows[0].n);
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/', 'layout');
  redirect(`/admin/services?merged=${n}`);
}

export async function adminApproveService(key: string, form: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  try {
    await withRole('app_authenticated', admin.id, (db) => db.query('select public.admin_approve_service_type($1, $2)', [key, str(form, 'name')]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/', 'layout');
  redirect('/admin/services?approved=1');
}

export async function adminDeclineService(key: string, form: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  try {
    await withRole('app_authenticated', admin.id, (db) => db.query('select public.admin_decline_service_type($1, $2)', [key, str(form, 'into')]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/', 'layout');
  redirect('/admin/services?declined=1');
}

export async function adminDeleteShop(shopId: string, form: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  let name: string;
  try {
    name = await withRole('app_authenticated', admin.id, async (db) =>
      (await db.query<{ name: string }>('select public.admin_delete_shop($1, $2) as name', [shopId, str(form, 'confirm_name')])).rows[0].name);
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/', 'layout');
  redirect(`/admin/shops?deleted=${encodeURIComponent(name)}`);
}

export async function adminSetAlertPhone(form: FormData): Promise<ActionResult> {
  await requireAdmin();
  const raw = str(form, 'phone');
  const phone = raw ? normalizePhone(raw) : null;
  if (raw && !phone) return { error: 'Enter a 10-digit phone number, like 902 555 0123.' };
  await withRole('app_service', null, (db) => phone
    ? db.query(`insert into public.app_settings (key, value) values ('admin_alert_phone', jsonb_build_object('phone', $1::text))
                on conflict (key) do update set value = excluded.value, updated_at = now()`, [phone])
    : db.query("delete from public.app_settings where key = 'admin_alert_phone'"));
  if (phone && form.get('test') === '1') {
    await sendSms(phone, 'Squeeze-In: test text. You\'ll get a text like this when a new shop applies.', { kind: 'shop_signup_text' });
    return done('Saved, and a test text is on its way.');
  }
  return done(phone ? 'Saved. You\'ll get a text when a shop applies.' : 'Texts turned off.');
}
