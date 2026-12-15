import 'server-only';
import { appUrl } from '@/lib/config';
import { withRole } from '@/lib/db';
import { sendEmail, sendSms } from '@/lib/messaging';
import { bookingWhenShort, formatTime } from '@/lib/time';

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
  billing_email: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
};

async function load(bookingId: string): Promise<BookingInfo | null> {
  return withRole('app_service', null, async (db) => {
    const { rows } = await db.query<BookingInfo>(
      `select b.id, b.status, b.start_at, b.end_at, b.is_dropoff, b.dropoff_until, b.expires_at, b.public_token,
              concat_ws(' ', b.vehicle_year::text, b.vehicle_make, b.vehicle_model) as vehicle,
              b.problem, j.name as job_name, s.name as shop_name, s.slug as shop_slug,
              s.phone as shop_phone,
              s.address_line || ', ' || s.city as shop_address,
              s.notify_sms_phone, s.billing_email,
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
  if (b.notify_sms_phone) {
    await sendSms(b.notify_sms_phone, shopText, { ...meta, kind: 'shop_new_request' });
  }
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
      `Accept or decline by ${formatTime(b.expires_at)} (${minutes} minutes), or the request expires:`,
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
  await sendSms(
    b.customer_phone,
    `Confirmed: ${b.job_name} at ${b.shop_name}, ${b.shop_address}, ${when}. ` +
      `Shop phone ${b.shop_phone}. Details: ${statusUrl(b)}`,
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

export async function notifyDeclined(bookingId: string): Promise<void> {
  const b = await load(bookingId);
  if (!b) return;
  await sendSms(
    b.customer_phone,
    `Squeeze-In: ${b.shop_name} can't take your ${bookingWhenShort(b)} request. ` +
      `Find another time: ${statusUrl(b)}`,
    { bookingId: b.id, logOnly: isDemo(b), kind: 'declined' },
  );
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
export async function notifyAdminOfSignup(shopName: string, ownerEmail: string, city: string): Promise<void> {
  const admin = process.env.ADMIN_EMAIL?.trim();
  if (!admin) return;
  try {
    await sendEmail(
      admin,
      `New shop to review: ${shopName}`,
      `${shopName} (${city}) signed up with ${ownerEmail} and approved the service agreement.\n\n` +
        `Review and approve it here: ${appUrl()}/admin/shops`,
      { kind: 'shop_signup' },
    );
  } catch (err) {
    console.error('admin sign-up email failed', err);
  }
}
