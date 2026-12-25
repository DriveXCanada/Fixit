import 'server-only';
import { appUrl } from '@/lib/config';
import { withRole } from '@/lib/db';
import { onSeasonList } from '@/lib/alerts';
import { formatPhone } from '@/lib/format';
import { sendEmail, sendSms } from '@/lib/messaging';
import { bookingWhenShort, formatDateTime, formatTime } from '@/lib/time';

// Texts and emails for each step of a booking. Runs as app_service: it reads
// the driver's contact to text them, but nothing here sends a driver's
// contact to a shop before acceptance.

type BookingInfo = {
  id: string;
  status: string;
  start_at: Date;
  end_at: Date;
  is_dropoff: boolean;
  dropoff_until: Date | null;
  expires_at: Date;
  public_token: string;
  vehicle: string;
  problem: string | null;
  job_name: string;
  shop_name: string;
  shop_slug: string;
  shop_phone: string;
  shop_address: string;
  notify_sms_phone: string | null;
  sms_events: string[];
  shop_id: string;
  billing_email: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  time_zone: string;
};

async function load(bookingId: string): Promise<BookingInfo | null> {
  return withRole('app_service', null, async (db) => {
    const { rows } = await db.query<BookingInfo>(
      `select b.id, b.status, b.start_at, b.end_at, b.is_dropoff, b.dropoff_until, b.expires_at, b.public_token,
              concat_ws(' ', b.vehicle_year::text, b.vehicle_make, b.vehicle_model) as vehicle,
              b.problem, j.name as job_name, s.name as shop_name, s.slug as shop_slug,
              s.phone as shop_phone,
              s.address_line || ', ' || s.city as shop_address,
              s.notify_sms_phone, s.sms_events, s.id as shop_id, s.billing_email, s.time_zone,
              c.customer_name, c.customer_phone, c.customer_email
         from public.bookings b
         join public.jobs j on j.id = b.job_id
         join public.shops s on s.id = b.shop_id
         join public.booking_contacts c on c.booking_id = b.id
        where b.id = $1`,
      [bookingId],
    );
    return rows[0] ?? null;
  });
}

type ShopEvent = 'request' | 'cancelled' | 'answered' | 'driver_text' | 'suggested' | 'expired';

/**
 * Puts an event in the shop's notification box (portal bell) and texts the
 * shop's alert number if the shop wants texts for this kind of event.
 * The title must not hold driver contact details unless the booking is accepted.
 */
async function toShop(b: BookingInfo, kind: ShopEvent, title: string, link: string, sms?: { text: string; kind: string }) {
  await withRole('app_service', null, (db) =>
    db.query('insert into public.shop_notifications (shop_id, booking_id, kind, title, link) values ($1, $2, $3, $4, $5)',
      [b.shop_id, b.id, kind, title.slice(0, 300), link]));
  if (sms && b.notify_sms_phone && b.sms_events.includes(kind)) {
    await sendSms(b.notify_sms_phone, sms.text, { bookingId: b.id, logOnly: isDemo(b), kind: sms.kind });
  }
}

const statusUrl = (b: BookingInfo) => `${appUrl()}/b/${b.public_token}`;
const isDemo = (b: BookingInfo) => b.shop_slug.startsWith('demo-');

export async function notifyRequestCreated(bookingId: string): Promise<void> {
  const b = await load(bookingId);
  if (!b) return;
  const meta = { bookingId: b.id, logOnly: isDemo(b) };
  const when = bookingWhenShort(b);
  const minutes = Math.max(1, Math.round((new Date(b.expires_at).getTime() - Date.now()) / 60_000));

  await sendSms(
    b.customer_phone,
    `Squeeze-In: your request for ${b.job_name} at ${b.shop_name} on ${when} was sent. ` +
      `We'll text you when the shop confirms. Status: ${statusUrl(b)}`,
    { ...meta, kind: 'request_received' },
  );

  // To the shop: job, vehicle, time and problem only. No driver contact.
  const shopText =
    `Squeeze-In: new request. ${b.job_name}, ${b.vehicle || 'vehicle not given'}, ${when}. ` +
    `Answer within ${minutes} min: ${appUrl()}/shop/requests`;
  await toShop(b, 'request', `New request: ${b.job_name}, ${when}${b.vehicle ? `, ${b.vehicle}` : ''}`, '/shop/requests',
    { text: shopText, kind: 'shop_new_request' });
  await sendEmail(
    b.billing_email,
    `New booking request: ${b.job_name}, ${when}`,
    [
      `You have a new Squeeze-In booking request.`,
      ``,
      `Job: ${b.job_name}`,
      `Vehicle: ${b.vehicle || 'not given'}`,
      `Requested time: ${when}`,
      `Problem: ${b.problem || 'not given'}`,
      ``,
      `Accept or decline by ${formatTime(b.expires_at, b.time_zone)} (${minutes} minutes), or the request expires:`,
      `${appUrl()}/shop/requests`,
      ``,
      `The driver's name and phone number appear once you accept.`,
    ].join('\n'),
    { ...meta, kind: 'shop_new_request' },
  );
}

export async function notifyConfirmed(bookingId: string): Promise<void> {
  const b = await load(bookingId);
  if (!b) return;
  const meta = { bookingId: b.id, logOnly: isDemo(b), kind: 'confirmed' };
  const when = bookingWhenShort(b);
  // Invite (not sign up) drivers who aren't on the tire list: they opt in by replying TIRES.
  const invite = (await onSeasonList(b.customer_phone)) ? '' : ' Want a heads-up when tire season opens? Reply TIRES.';
  await sendSms(
    b.customer_phone,
    `Confirmed: ${b.job_name} at ${b.shop_name}, ${b.shop_address}, ${when}. ` +
      `Shop phone ${b.shop_phone}. Details: ${statusUrl(b)}${invite}`,
    meta,
  );
  if (b.customer_email) {
    await sendEmail(
      b.customer_email,
      `Confirmed: ${b.job_name} at ${b.shop_name}, ${when}`,
      [
        `Hi ${b.customer_name},`,
        ``,
        `${b.shop_name} confirmed your booking.`,
        ``,
        `${b.job_name}`,
        `${when}`,
        `${b.shop_address}`,
        `Shop phone: ${b.shop_phone}`,
        ``,
        `Booking details: ${statusUrl(b)}`,
        ``,
        `Squeeze-In`,
      ].join('\n'),
      meta,
    );
  }
}

export async function notifyDeclined(bookingId: string, suggested: Date[] = []): Promise<void> {
  const b = await load(bookingId);
  if (!b) return;
  const offer = suggested.length
    ? ` They can do ${suggested.map((t) => formatDateTime(t, b.time_zone)).join(' or ')}. Tap to take one: ${statusUrl(b)}`
    : ` Find another time: ${statusUrl(b)}`;
  await sendSms(
    b.customer_phone,
    `Squeeze-In: ${b.shop_name} can't take your ${bookingWhenShort(b)} request.${offer}`,
    { bookingId: b.id, logOnly: isDemo(b), kind: suggested.length ? 'declined_with_times' : 'declined' },
  );
}

/** Driver took a time the shop suggested: confirm to the driver, tell the shop. */
export async function notifyTookSuggestedTime(newBookingId: string): Promise<void> {
  await notifyConfirmed(newBookingId);
  const b = await load(newBookingId);
  if (!b) return;
  const meta = { bookingId: b.id, logOnly: isDemo(b), kind: 'shop_took_suggested' };
  const text = `Squeeze-In: the driver took your suggested time. ${b.job_name}, ${b.vehicle || 'vehicle not given'}, ` +
    `${bookingWhenShort(b)}. It's confirmed: ${appUrl()}/shop/bookings`;
  await toShop(b, 'suggested', `Booked from your suggested time: ${b.job_name}, ${bookingWhenShort(b)}`, '/shop/bookings',
    { text, kind: meta.kind });
  await sendEmail(b.billing_email, `Booked from your suggested time: ${b.job_name}, ${bookingWhenShort(b)}`,
    `${text}\n\nDriver: ${b.customer_name}, ${b.customer_phone}`, meta);
}

/** Reminder the evening before ('eve') or ~2 hours before ('soon'). */
export async function notifyReminder(bookingId: string, which: 'eve' | 'soon'): Promise<void> {
  const b = await load(bookingId);
  if (!b) return;
  const lead = which === 'eve' ? 'Reminder for tomorrow' : 'Reminder: coming up soon';
  await sendSms(
    b.customer_phone,
    `Squeeze-In: ${lead}. ${b.job_name} at ${b.shop_name}, ${b.shop_address}, ${bookingWhenShort(b)}. ` +
      `Can't make it? Reply C to cancel, or change it: ${statusUrl(b)}`,
    { bookingId: b.id, logOnly: isDemo(b), kind: `reminder_${which}` },
  );
}

/** Driver cancelled: tell the driver it's done, and the shop that the time is open again. */
export async function notifyDriverCancelled(bookingId: string): Promise<void> {
  const b = await load(bookingId);
  if (!b) return;
  const meta = { bookingId: b.id, logOnly: isDemo(b) };
  await sendSms(b.customer_phone,
    `Squeeze-In: your ${b.job_name} at ${b.shop_name}, ${bookingWhenShort(b)}, is cancelled. ` +
      `Book another time any time: ${appUrl()}/s/${b.shop_slug}`,
    { ...meta, kind: 'driver_cancelled' });
  const text = `Squeeze-In: a driver cancelled. ${b.job_name}, ${b.vehicle || 'vehicle not given'}, ${bookingWhenShort(b)}. ` +
    `That time is open for booking again.`;
  await toShop(b, 'cancelled', `A driver cancelled: ${b.job_name}, ${bookingWhenShort(b)}`, '/shop/bookings',
    { text, kind: 'shop_driver_cancelled' });
  await sendEmail(b.billing_email, `Cancelled by the driver: ${b.job_name}, ${bookingWhenShort(b)}`, text,
    { ...meta, kind: 'shop_driver_cancelled' });
}

export async function notifyReady(bookingId: string): Promise<void> {
  const b = await load(bookingId);
  if (!b) return;
  await sendSms(b.customer_phone,
    `Squeeze-In: your car is ready for pickup at ${b.shop_name}, ${b.shop_address}. Shop phone ${b.shop_phone}.`,
    { bookingId: b.id, logOnly: isDemo(b), kind: 'car_ready' });
}

export async function notifyShopUpdate(bookingId: string, message: string, needsApproval: boolean, photos: number): Promise<void> {
  const b = await load(bookingId);
  if (!b) return;
  const pics = photos ? ` (${photos} photo${photos === 1 ? '' : 's'})` : '';
  const ask = needsApproval ? ' They need your OK before going ahead:' : ' See it here:';
  await sendSms(b.customer_phone,
    `Squeeze-In: update from ${b.shop_name} about your ${b.vehicle || 'car'}${pics}: "${message.slice(0, 160)}"${ask} ${statusUrl(b)}`,
    { bookingId: b.id, logOnly: isDemo(b), kind: needsApproval ? 'update_approval' : 'update' });
}

export async function notifyUpdateAnswered(bookingId: string, response: 'approved' | 'declined'): Promise<void> {
  const b = await load(bookingId);
  if (!b) return;
  const meta = { bookingId: b.id, logOnly: isDemo(b), kind: 'shop_update_answered' };
  const text = `Squeeze-In: ${b.customer_name} ${response === 'approved' ? 'APPROVED' : 'said NO to'} the work you asked about ` +
    `on the ${b.vehicle || 'car'} (${b.job_name}). ${appUrl()}/shop/bookings`;
  await toShop(b, 'answered',
    `Driver ${response === 'approved' ? 'approved' : 'said no to'} the extra work: ${b.vehicle || b.job_name}`, '/shop/bookings',
    { text, kind: meta.kind });
  await sendEmail(b.billing_email, `Driver ${response === 'approved' ? 'approved' : 'declined'} your update: ${b.vehicle || b.job_name}`, text, meta);
}

export async function notifyExpired(bookingId: string): Promise<void> {
  const b = await load(bookingId);
  if (!b) return;
  await sendSms(
    b.customer_phone,
    `Squeeze-In: ${b.shop_name} didn't answer your ${bookingWhenShort(b)} request in time, ` +
      `so it has been cancelled. Find another time: ${statusUrl(b)}`,
    { bookingId: b.id, logOnly: isDemo(b), kind: 'expired' },
  );
  await toShop(b, 'expired', `Missed request (expired): ${b.job_name}, ${bookingWhenShort(b)}`, '/shop/bookings',
    { text: `Squeeze-In: a request expired before anyone answered. ${b.job_name}, ${bookingWhenShort(b)}.`, kind: 'shop_expired' });
}

export async function notifyFeedbackRequest(bookingId: string): Promise<void> {
  const b = await load(bookingId);
  if (!b) return;
  await sendSms(
    b.customer_phone,
    `Squeeze-In: how was your service at ${b.shop_name}? Reply YES if you were served, ` +
      `NO if not, and add anything you'd like to tell us.`,
    { bookingId: b.id, logOnly: isDemo(b), kind: 'feedback_request' },
  );
}

/** Email the admin (ADMIN_EMAIL) that a new shop is waiting for review. Never blocks sign-up. */
export async function notifyAdminOfSignup(shopName: string, ownerEmail: string, city: string, paymentMethod?: string): Promise<void> {
  const admin = process.env.ADMIN_EMAIL?.trim();
  if (!admin) return;
  try {
    await sendEmail(
      admin,
      `New shop to review: ${shopName}`,
      `${shopName} (${city}) signed up with ${ownerEmail} and approved the service agreement.\n` +
        (paymentMethod ? `They will pay by ${paymentMethod === 'card' ? 'credit card (3% fee). Send them a Square link to save a card on file.' : 'Interac e-Transfer.'}\n` : '') + '\n' +
        `Review and approve it here: ${appUrl()}/admin/shops`,
      { kind: 'shop_signup' },
    );
  } catch (err) {
    console.error('admin sign-up email failed', err);
  }
  try {
    const phone = await adminAlertPhone();
    if (phone) {
      await sendSms(phone, `Squeeze-In: new shop to approve: ${shopName} (${city}). Review it: ${appUrl()}/admin/shops`,
        { kind: 'shop_signup_text' });
    }
  } catch (err) {
    console.error('admin sign-up text failed', err);
  }
}

/** The number the admin gets "new shop to approve" texts at (Admin dashboard → Text me when a shop applies). */
export async function adminAlertPhone(): Promise<string | null> {
  return withRole('app_service', null, async (db) =>
    (await db.query<{ phone: string | null }>(
      "select value->>'phone' as phone from public.app_settings where key = 'admin_alert_phone'")).rows[0]?.phone ?? null);
}

const CONTACT_VISIBLE = ['confirmed', 'completed', 'no_show'];

/**
 * A driver texted the Squeeze-In number about this booking. The shop gets the
 * text only once the booking is accepted (the driver's number is already
 * visible to them then); before that it waits in the admin inbox and shows on
 * the booking after acceptance.
 */
export async function notifyShopOfDriverText(bookingId: string, body: string): Promise<boolean> {
  const b = await load(bookingId);
  if (!b) return false;
  if (!CONTACT_VISIBLE.includes(b.status)) {
    // Not accepted yet: the bell says a text is waiting, nothing more.
    if (b.status === 'pending') {
      await toShop(b, 'driver_text', `A driver texted about their request (${b.job_name}, ${bookingWhenShort(b)}). Accept it to read it.`,
        '/shop/requests');
    }
    return false;
  }
  const meta = { bookingId: b.id, logOnly: isDemo(b), kind: 'shop_driver_text' };
  const text = `Squeeze-In: the driver for ${b.job_name}, ${b.vehicle || 'vehicle not given'}, ${bookingWhenShort(b)} texted: ` +
    `"${body.slice(0, 400)}" Reply to ${b.customer_name} at ${formatPhone(b.customer_phone)}.`;
  await toShop(b, 'driver_text', `${b.customer_name} texted about ${b.job_name}, ${bookingWhenShort(b)}: "${body.slice(0, 120)}"`,
    '/shop/bookings', { text, kind: meta.kind });
  await sendEmail(b.billing_email, `Text from your driver: ${b.job_name}, ${bookingWhenShort(b)}`, text, meta);
  return true;
}

/** Automatic answer to a driver's text. With a booking it names the shop; without one it explains the number. */
export async function autoReplyToText(to: string, bookingId: string | null): Promise<void> {
  const b = bookingId ? await load(bookingId) : null;
  if (!b) {
    await sendSms(to,
      "Squeeze-In: thanks for your text! This number sends booking texts and isn't watched all the time. " +
        `For a booking, tap the link in your booking text or call the shop. Book a time: ${appUrl()} Reply C to cancel a booking.`,
      { kind: 'auto_reply' });
    return;
  }
  const meta = { bookingId: b.id, logOnly: isDemo(b), kind: 'auto_reply' };
  const urgent = `For anything urgent, call ${b.shop_name} at ${formatPhone(b.shop_phone)}.`;
  const body = CONTACT_VISIBLE.includes(b.status)
    ? `Squeeze-In: thanks, we've passed your message to ${b.shop_name}. ${urgent}`
    : `Squeeze-In: thanks. ${b.shop_name} hasn't confirmed your booking yet; they'll see your message once they do. ` +
      `${urgent} Reply C to cancel.`;
  await sendSms(to, body, meta);
}

/** The admin answering a driver's text from the inbox. */
export async function sendAdminReply(to: string, message: string, bookingId: string | null): Promise<void> {
  const b = bookingId ? await load(bookingId) : null;
  await sendSms(to, `Squeeze-In: ${message}`, { kind: 'admin_reply', bookingId: b?.id ?? null, logOnly: b ? isDemo(b) : false });
}

type FeaturedInfo = { id: string; shop_id: string; shop_name: string; slug: string; billing_email: string; month: string; half: string; price_cents: number };
async function loadFeatured(id: string): Promise<FeaturedInfo | null> {
  return withRole('app_service', null, async (db) =>
    (await db.query<FeaturedInfo>(
      `select f.id, f.shop_id, s.name as shop_name, s.slug, s.billing_email, to_char(f.month, 'YYYY-MM-DD') as month, f.half, f.price_cents
         from public.featured_slots f join public.shops s on s.id = f.shop_id where f.id = $1`, [id])).rows[0] ?? null);
}
function featuredPeriod(f: FeaturedInfo): string {
  const [y, m] = f.month.split('-').map(Number);
  const end = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const name = new Date(Date.UTC(y, m - 1, 15)).toLocaleString('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return f.half === 'full' ? `${name} (full month, 1–${end})` : `${name} (second half, 15–${end})`;
}
const dollars = (c: number) => '$' + (c / 100).toFixed(2);

/** A shop asked to be featured: email the admin. */
export async function notifyFeaturedRequested(id: string): Promise<void> {
  const f = await loadFeatured(id);
  const admin = process.env.ADMIN_EMAIL?.trim();
  if (!f || !admin) return;
  await sendEmail(admin, `Featured request: ${f.shop_name}, ${featuredPeriod(f)}`,
    `${f.shop_name} asked to be featured for ${featuredPeriod(f)} at ${dollars(f.price_cents)}.\n\n` +
      `Approve or decline: ${appUrl()}/admin/featured`,
    { kind: 'featured_requested', logOnly: f.slug.startsWith('demo-') });
}

/** The admin decided: tell the shop (bell and email). */
export async function notifyFeaturedDecided(id: string, decision: 'approve' | 'decline' | 'cancel'): Promise<void> {
  const f = await loadFeatured(id);
  if (!f) return;
  const title = decision === 'approve'
    ? `You're featured for ${featuredPeriod(f)}. ${dollars(f.price_cents)} is added to that month's bill.`
    : decision === 'decline'
      ? `Your featured request for ${featuredPeriod(f)} wasn't approved. You won't be billed.`
      : `Your feature for ${featuredPeriod(f)} was cancelled. You won't be billed for it.`;
  await withRole('app_service', null, (db) =>
    db.query(`insert into public.shop_notifications (shop_id, kind, title, link) values ($1, 'featured', $2, '/shop/featured')`,
      [f.shop_id, title]));
  await sendEmail(f.billing_email, decision === 'approve' ? `You're featured on Squeeze-In: ${featuredPeriod(f)}` : 'Your Squeeze-In featured request',
    `${title}\n\nDetails: ${appUrl()}/shop/featured`,
    { kind: `featured_${decision}`, logOnly: f.slug.startsWith('demo-') });
}

/** The shop cancelled an accepted booking: text the driver with the reason. */
export async function notifyShopCancelled(bookingId: string, reason: string): Promise<void> {
  const b = await load(bookingId);
  if (!b) return;
  await sendSms(b.customer_phone,
    `Squeeze-In: sorry, ${b.shop_name} had to cancel your ${b.job_name} on ${bookingWhenShort(b)}. ` +
      `Their note: "${reason.slice(0, 160)}". Questions? Call them at ${b.shop_phone}. Find another time: ${appUrl()}/search`,
    { bookingId: b.id, logOnly: isDemo(b), kind: 'shop_cancelled' });
}

type ChangeInfo = { id: string; booking_id: string; new_start_at: Date; new_end_at: Date; new_dropoff_until: Date | null; note: string | null; status: string };
async function loadChange(id: string): Promise<ChangeInfo | null> {
  return withRole('app_service', null, async (db) =>
    (await db.query<ChangeInfo>(
      'select id, booking_id, new_start_at, new_end_at, new_dropoff_until, note, status from public.booking_time_changes where id = $1', [id])).rows[0] ?? null);
}
const proposedWhen = (b: BookingInfo, c: ChangeInfo) =>
  bookingWhenShort({ ...b, start_at: c.new_start_at, end_at: c.new_end_at, dropoff_until: c.new_dropoff_until });

/** The shop asked to move a booking: ask the driver (link, or reply YES / NO). */
export async function notifyTimeChangeProposed(changeId: string): Promise<void> {
  const c = await loadChange(changeId);
  const b = c && await load(c.booking_id);
  if (!c || !b) return;
  await sendSms(b.customer_phone,
    `Squeeze-In: ${b.shop_name} asks to move your ${b.job_name} from ${bookingWhenShort(b)} to ${proposedWhen(b, c)}.` +
      `${c.note ? ` "${c.note.slice(0, 120)}"` : ''} Reply YES to accept or NO to keep your time, or answer here: ${statusUrl(b)}`,
    { bookingId: b.id, logOnly: isDemo(b), kind: 'time_change_proposed' });
}

/** The driver answered a time change: tell the shop (bell, and text if it wants answers by text) and confirm to the driver. */
export async function notifyTimeChangeAnswered(changeId: string): Promise<void> {
  const c = await loadChange(changeId);
  const b = c && await load(c.booking_id);
  if (!c || !b) return;
  const accepted = c.status === 'accepted';
  const title = accepted
    ? `${b.customer_name} accepted the new time: ${b.job_name}, now ${bookingWhenShort(b)}`
    : `${b.customer_name} kept the original time: ${b.job_name}, ${bookingWhenShort(b)}`;
  await toShop(b, 'answered', title, '/shop/bookings', { text: `Squeeze-In: ${title}. ${appUrl()}/shop/bookings`, kind: 'shop_time_change_answered' });
  await sendSms(b.customer_phone,
    accepted
      ? `Squeeze-In: done. Your ${b.job_name} at ${b.shop_name} is now ${bookingWhenShort(b)}. ${statusUrl(b)}`
      : `Squeeze-In: got it. Your ${b.job_name} at ${b.shop_name} stays at ${bookingWhenShort(b)}. The shop has been told.`,
    { bookingId: b.id, logOnly: isDemo(b), kind: accepted ? 'time_change_accepted' : 'time_change_declined' });
}

/** 10pm: unmarked bookings were completed automatically. */
export async function notifyAutoCompleted(shopId: string, n: number): Promise<void> {
  await withRole('app_service', null, (db) =>
    db.query(`insert into public.shop_notifications (shop_id, kind, title, link) values ($1, 'auto_completed', $2, '/shop/bookings')`,
      [shopId, `${n} booking${n === 1 ? ' was' : 's were'} marked completed automatically at 10pm. If a driver didn't show, change it to No-show within 3 days.`]));
}

/** The shop moved a booking at the driver's request (phone or in person): confirm the new time to the driver. */
export async function notifyTimeChangedByShop(bookingId: string): Promise<void> {
  const b = await load(bookingId);
  if (!b) return;
  await sendSms(b.customer_phone,
    `Squeeze-In: as you arranged with ${b.shop_name}, your ${b.job_name} is now ${bookingWhenShort(b)}. ` +
      `Details or cancel: ${statusUrl(b)}`,
    { bookingId: b.id, logOnly: isDemo(b), kind: 'time_changed_by_shop' });
}

async function loadShopBasics(shopId: string) {
  return withRole('app_service', null, async (db) =>
    (await db.query<{ name: string; slug: string; billing_email: string; payment_method: string | null; payment_method_request: string | null }>(
      'select name, slug, billing_email, payment_method, payment_method_request from public.shops where id = $1', [shopId])).rows[0]);
}
const METHOD_TEXT: Record<string, string> = { etransfer: 'Interac e-Transfer', card: 'credit card (3% fee)' };

/** A shop asked to switch how it pays: email the admin. */
export async function notifyPaymentChangeRequested(shopId: string): Promise<void> {
  const s = await loadShopBasics(shopId);
  const admin = process.env.ADMIN_EMAIL?.trim();
  if (!s?.payment_method_request || !admin) return;
  await sendEmail(admin, `Payment method change: ${s.name}`,
    `${s.name} asked to switch from ${METHOD_TEXT[s.payment_method ?? ''] ?? 'none'} to ${METHOD_TEXT[s.payment_method_request]}.\n\n` +
      `Approve or decline: ${appUrl()}/admin/shops`,
    { kind: 'payment_change_requested', logOnly: s.slug.startsWith('demo-') });
}

/** The admin approved or declined the change (or set it): tell the shop. */
export async function notifyPaymentMethodDecided(shopId: string, approved: boolean, asked: string | null): Promise<void> {
  const s = await loadShopBasics(shopId);
  if (!s) return;
  const title = approved
    ? `Your invoices will now be paid by ${METHOD_TEXT[s.payment_method ?? ''] ?? s.payment_method}.`
    : `Your request to pay by ${METHOD_TEXT[asked ?? ''] ?? asked} wasn't approved. Your payment method stays ${METHOD_TEXT[s.payment_method ?? ''] ?? 'the same'}.`;
  await withRole('app_service', null, (db) =>
    db.query(`insert into public.shop_notifications (shop_id, kind, title, link) values ($1, 'billing', $2, '/shop/billing')`,
      [shopId, title]));
  await sendEmail(s.billing_email, 'Your Squeeze-In payment method', `${title}\n\nDetails: ${appUrl()}/shop/billing`,
    { kind: approved ? 'payment_method_changed' : 'payment_change_declined', logOnly: s.slug.startsWith('demo-') });
}

/** Optional email copy of a message from Squeeze-In to each shop that received it. */
export async function emailShopMessage(messageId: string): Promise<number> {
  const rows = await withRole('app_service', null, async (db) =>
    (await db.query<{ billing_email: string; slug: string; title: string; body: string }>(
      `select s.billing_email, s.slug, m.title, m.body
         from public.shop_message_recipients r join public.shops s on s.id = r.shop_id join public.shop_messages m on m.id = r.message_id
        where r.message_id = $1`, [messageId])).rows);
  for (const r of rows) {
    await sendEmail(r.billing_email, `Squeeze-In: ${r.title}`,
      `${r.body}\n\nRead or reply in your shop portal: ${appUrl()}/shop/messages`,
      { kind: 'shop_message', logOnly: r.slug.startsWith('demo-') });
  }
  return rows.length;
}

/** A shop replied to a message: email the admin. */
export async function notifyAdminOfShopReply(messageId: string, shopId: string, body: string): Promise<void> {
  const admin = process.env.ADMIN_EMAIL?.trim();
  if (!admin) return;
  const r = await withRole('app_service', null, async (db) =>
    (await db.query<{ name: string; slug: string; title: string }>(
      'select s.name, s.slug, m.title from public.shops s, public.shop_messages m where s.id = $1 and m.id = $2', [shopId, messageId])).rows[0]);
  if (!r) return;
  await sendEmail(admin, `${r.name} replied: ${r.title}`, `${r.name} wrote:\n\n${body}\n\nAnswer here: ${appUrl()}/admin/shop-messages#m-${messageId}`,
    { kind: 'shop_message_reply', logOnly: r.slug.startsWith('demo-') });
}

/** Email the admin that a shop suggested a new service type (approve or decline under Admin → Services). */
export async function notifyAdminNewServiceType(key: string): Promise<void> {
  const admin = process.env.ADMIN_EMAIL?.trim();
  if (!admin) return;
  const r = await withRole('app_service', null, async (db) =>
    (await db.query<{ name: string; shop_name: string; slug: string }>(
      `select t.name, s.name as shop_name, s.slug from public.service_types t join public.shops s on s.id = t.added_by_shop
        where t.key = $1`, [key])).rows[0]);
  if (!r) return;
  await sendEmail(admin, `New service type to approve: ${r.name}`,
    `${r.shop_name} suggested a new service type: "${r.name}".\n\nApprove it (you can tidy the name) or decline it and move their job to an existing type: ${appUrl()}/admin/services#pending`,
    { kind: 'service_type_suggested', logOnly: r.slug.startsWith('demo-') });
}
