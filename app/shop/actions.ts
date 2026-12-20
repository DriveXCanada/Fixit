'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { dbErrorMessage, type ActionResult } from '@/lib/action-result';
import { AGREEMENT_VERSION } from '@/lib/agreement';
import {
  checkLogin,
  endSession,
  hashPassword,
  MIN_PASSWORD_LENGTH,
  startSession,
} from '@/lib/auth';
import { withRole } from '@/lib/db';
import {
  isJobCategory,
  normalizeEmail,
  normalizePhone,
  normalizePostalCode,
  slugify,
  str,
} from '@/lib/format';
import { isAdmin } from '@/lib/admin';
import { demoOwnerEmail } from '@/lib/demo';
import { geocodeShop } from '@/lib/geo';
import { notifyAdminOfSignup, notifyConfirmed, notifyDeclined } from '@/lib/notify';
import { getPortalContext } from '@/lib/shop';
import { TERMS_VERSION } from '@/lib/terms';
import { parsePrice } from '@/lib/time';

// ---------------------------------------------------------------------------
// Profile fields shared by sign-up and the profile page
// ---------------------------------------------------------------------------
type ProfileInput = {
  name: string;
  address_line: string;
  city: string;
  postal_code: string;
  phone: string;
  hours: string | null;
  makes_serviced: string[];
  billing_email: string;
  notify_sms_phone: string | null;
};

function readProfile(form: FormData): ProfileInput | { error: string } {
  const name = str(form, 'name');
  const address_line = str(form, 'address_line');
  const city = str(form, 'city');
  const postal_code = normalizePostalCode(str(form, 'postal_code'));
  const phone = normalizePhone(str(form, 'phone'));
  const billing_email = normalizeEmail(str(form, 'billing_email'));
  const smsRaw = str(form, 'notify_sms_phone');
  const notify_sms_phone = smsRaw ? normalizePhone(smsRaw) : null;
  const hours = str(form, 'hours') || null;
  const makes_serviced = str(form, 'makes_serviced')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean)
    .slice(0, 50);

  if (name.length < 2 || name.length > 120) return { error: 'Enter the shop name.' };
  if (!address_line || !city) return { error: 'Enter the street address and city.' };
  if (!postal_code) return { error: 'Enter a valid postal code, like B3H 1A1.' };
  if (!phone) return { error: 'Enter a valid 10-digit shop phone number.' };
  if (!billing_email) return { error: 'Enter a valid billing email.' };
  if (smsRaw && !notify_sms_phone) return { error: 'Enter a valid 10-digit mobile number for alerts, or leave it blank.' };
  if (hours && hours.length > 500) return { error: 'Hours must be 500 characters or fewer.' };
  return { name, address_line, city, postal_code, phone, hours, makes_serviced, billing_email, notify_sms_phone };
}

// ---------------------------------------------------------------------------
// Sign up, log in, log out
// ---------------------------------------------------------------------------
export async function signUp(form: FormData): Promise<ActionResult> {
  const email = normalizeEmail(str(form, 'email'));
  const password = String(form.get('password') ?? '');
  if (!email) return { error: 'Enter a valid email address.' };
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { error: `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.` };
  }
  if (password.length > 72) return { error: 'Use a password of 72 characters or fewer.' };
  const profile = readProfile(form);
  if ('error' in profile) return profile;
  if (form.get('agree') !== 'yes') return { error: 'Please read and approve the service agreement to continue.' };

  const passwordHash = await hashPassword(password);
  const point = await geocodeShop(profile.address_line, profile.city, profile.postal_code);
  let userId: string;
  try {
    // New user + shop in one transaction. Runs as app_service because the
    // user does not exist (and so cannot be "signed in") until it commits.
    userId = await withRole('app_service', null, async (db) => {
      const taken = await db.query('select 1 from public.users where email = $1', [email]);
      if (taken.rowCount) throw Object.assign(new Error('email taken'), { emailTaken: true });

      const base = slugify(profile.name);
      const { rows: slugRows } = await db.query<{ slug: string }>(
        `select slug from public.shops where slug = $1 or slug like $1 || '-%'`,
        [base],
      );
      const used = new Set(slugRows.map((r) => r.slug));
      let slug = base;
      for (let i = 2; used.has(slug); i++) slug = `${base}-${i}`;

      const { rows } = await db.query<{ id: string }>(
        'insert into public.users (email, password_hash) values ($1, $2) returning id',
        [email, passwordHash],
      );
      const id = rows[0].id;
      // status defaults to 'pending'; the insert trigger makes this user the owner.
      await db.query(
        `insert into public.shops (owner_user_id, slug, name, address_line, city, postal_code, phone,
                                   hours, makes_serviced, billing_email, notify_sms_phone, lat, lng,
                                   agreement_version, agreement_accepted_at, agreement_accepted_by,
                                   terms_version, terms_accepted_at, terms_accepted_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, now(), $1, $15, now(), $1)`,
        [id, slug, profile.name, profile.address_line, profile.city, profile.postal_code,
         profile.phone, profile.hours, profile.makes_serviced, profile.billing_email,
         profile.notify_sms_phone, point?.lat ?? null, point?.lng ?? null, AGREEMENT_VERSION, TERMS_VERSION],
      );
      return id;
    });
  } catch (err) {
    if ((err as { emailTaken?: boolean }).emailTaken || (err as { code?: string }).code === '23505') {
      return { error: 'An account with that email already exists. Log in instead.' };
    }
    return { error: dbErrorMessage(err) };
  }

  await notifyAdminOfSignup(profile.name, email, profile.city);
  await startSession(userId);
  redirect('/shop');
}

export async function acceptAgreement(): Promise<ActionResult> {
  const { user, shop } = await getPortalContext();
  if (!shop) return { error: 'No shop found.' };
  try {
    await withRole('app_authenticated', user.id, async (db) => {
      await db.query('select public.accept_shop_agreement($1, $2)', [shop.id, AGREEMENT_VERSION]);
      await db.query('select public.accept_shop_terms($1, $2)', [shop.id, TERMS_VERSION]);
    });
  } catch (err) {
    if ((err as { code?: string }).code === '42501') return { error: 'Only the shop owner can approve the agreement.' };
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/shop', 'layout');
  return { message: 'Thanks, the service agreement is approved.' };
}

export async function logIn(form: FormData): Promise<ActionResult> {
  const email = normalizeEmail(str(form, 'email'));
  const password = String(form.get('password') ?? '');
  if (!email || !password) return { error: 'Enter your email and password.' };

  const result = await checkLogin(email, password);
  if (result === 'locked') return { error: 'Too many failed attempts. Try again in 15 minutes.' };
  if (!result) return { error: 'Email or password is incorrect.' };

  await startSession(result);
  redirect((await isAdmin(result)) ? '/admin' : '/shop');
}

/** One-click login to a demo shop. Only demo owners (no password) qualify. */
export async function demoLogIn(key: string): Promise<ActionResult> {
  const id = await withRole('app_service', null, async (db) => {
    const { rows } = await db.query<{ id: string }>(
      `select u.id from public.users u join public.shops s on s.owner_user_id = u.id
        where u.email = $1 and s.slug like 'demo-%' and u.password_hash is null`,
      [demoOwnerEmail(key)],
    );
    return rows[0]?.id ?? null;
  });
  if (!id) return { error: 'Demo data is not loaded.' };
  await startSession(id);
  redirect('/shop');
}

export async function logOut(): Promise<void> {
  await endSession();
  redirect('/shop/login');
}

// ---------------------------------------------------------------------------
// Portal actions. Every query runs as app_authenticated with the signed-in
// user's id, so RLS decides what each one may touch.
// ---------------------------------------------------------------------------
async function portal() {
  const { user, shop } = await getPortalContext();
  if (!shop) throw new Error('no shop for this user');
  return { user, shop };
}

export async function updateProfile(form: FormData): Promise<ActionResult> {
  const { user, shop } = await portal();
  if (shop.role !== 'owner') return { error: 'Only the shop owner can edit the profile.' };
  const profile = readProfile(form);
  if ('error' in profile) return profile;
  const point = await geocodeShop(profile.address_line, profile.city, profile.postal_code);

  try {
    const updated = await withRole('app_authenticated', user.id, (db) =>
      db.query(
        `update public.shops
            set name = $2, address_line = $3, city = $4, postal_code = $5, phone = $6, hours = $7,
                makes_serviced = $8, billing_email = $9, notify_sms_phone = $10,
                lat = coalesce($11, lat), lng = coalesce($12, lng)
          where id = $1`,
        [shop.id, profile.name, profile.address_line, profile.city, profile.postal_code,
         profile.phone, profile.hours, profile.makes_serviced, profile.billing_email,
         profile.notify_sms_phone, point?.lat ?? null, point?.lng ?? null],
      ),
    );
    if (!updated.rowCount) return { error: 'Only the shop owner can edit the profile.' };
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/shop', 'layout');
  return { message: 'Profile saved.' };
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export async function updateDropoff(form: FormData): Promise<ActionResult> {
  const { user, shop } = await portal();
  if (shop.role !== 'owner') return { error: 'Only the shop owner can change drop-off settings.' };
  const capacity = Number(str(form, 'dropoff_capacity') || '0');
  if (!Number.isInteger(capacity) || capacity < 0 || capacity > 50) {
    return { error: 'Cars per day must be a whole number from 0 to 50.' };
  }
  const from = str(form, 'dropoff_from');
  const until = str(form, 'dropoff_until');
  const readyBy = str(form, 'dropoff_ready_by');
  if (![from, until, readyBy].every((t) => TIME_RE.test(t))) return { error: 'Enter all three times.' };
  if (!(from < until && until < readyBy)) {
    return { error: 'Drop-off must start before it ends, and cars must be ready after drop-off closes.' };
  }
  const days = [...new Set(form.getAll('dropoff_days').map(Number))]
    .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
    .sort((a, b) => a - b);
  if (capacity > 0 && days.length === 0) return { error: 'Pick at least one day for drop-offs.' };
  try {
    const r = await withRole('app_authenticated', user.id, (db) =>
      db.query(
        `update public.shops
            set dropoff_capacity = $2, dropoff_from = $3, dropoff_until = $4, dropoff_ready_by = $5,
                dropoff_days = $6
          where id = $1`,
        [shop.id, capacity, from, until, readyBy, days],
      ),
    );
    if (!r.rowCount) return { error: 'Only the shop owner can change drop-off settings.' };
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/shop', 'layout');
  return { message: capacity > 0 ? 'Drop-off settings saved.' : 'Drop-offs turned off.' };
}

function readJob(form: FormData) {
  const name = str(form, 'name');
  const category = str(form, 'category');
  const duration = Number(str(form, 'duration_minutes'));
  if (name.length < 2 || name.length > 120) return { error: 'Enter a job name.' } as const;
  if (!isJobCategory(category)) return { error: 'Pick a job type.' } as const;
  if (!Number.isInteger(duration) || duration < 15 || duration > 480) {
    return { error: 'Duration must be between 15 and 480 minutes.' } as const;
  }
  const price = parsePrice(str(form, 'price'));
  if (Number.isNaN(price) || (price != null && price > 10_000_000)) {
    return { error: 'Enter the price as a number, like 79.99, or leave it blank.' } as const;
  }
  const priceIsFrom = price != null && form.get('price_is_from') !== null;
  const mode = str(form, 'booking_mode') || 'timed';
  if (!['timed', 'dropoff', 'both'].includes(mode)) return { error: 'Pick how drivers book this job.' } as const;
  return { name, category, duration, price, priceIsFrom, mode, active: form.get('active') !== null };
}

export async function createJob(form: FormData): Promise<ActionResult> {
  const { user, shop } = await portal();
  const job = readJob(form);
  if ('error' in job) return { error: job.error };
  try {
    await withRole('app_authenticated', user.id, (db) =>
      db.query(
        `insert into public.jobs (shop_id, name, category, duration_minutes, price_cents, price_is_from, booking_mode)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [shop.id, job.name, job.category, job.duration, job.price, job.priceIsFrom, job.mode],
      ),
    );
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/shop', 'layout');
  return { message: `Added “${job.name}”.` };
}

export async function updateJob(jobId: string, form: FormData): Promise<ActionResult> {
  const { user } = await portal();
  const job = readJob(form);
  if ('error' in job) return { error: job.error };
  try {
    const r = await withRole('app_authenticated', user.id, (db) =>
      db.query(
        `update public.jobs set name = $2, category = $3, duration_minutes = $4, active = $5,
                                price_cents = $6, price_is_from = $7, booking_mode = $8
          where id = $1`,
        [jobId, job.name, job.category, job.duration, job.active, job.price, job.priceIsFrom, job.mode],
      ),
    );
    if (!r.rowCount) return { error: 'Job not found.' };
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/shop', 'layout');
  return { message: 'Saved.' };
}

export async function removeJob(jobId: string): Promise<ActionResult> {
  const { user } = await portal();
  try {
    await withRole('app_authenticated', user.id, async (db) => {
      // Jobs with bookings must stay for history and billing: hide them instead.
      const used = await db.query('select 1 from public.bookings where job_id = $1 limit 1', [jobId]);
      if (used.rowCount) {
        await db.query('update public.jobs set active = false where id = $1', [jobId]);
      } else {
        await db.query('delete from public.jobs where id = $1', [jobId]);
      }
    });
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/shop', 'layout');
  return {};
}

export async function createBlock(form: FormData): Promise<ActionResult> {
  const { user, shop } = await portal();
  const date = str(form, 'date');
  const start = str(form, 'start_time');
  const end = str(form, 'end_time');
  const bays = Number(str(form, 'bays'));
  const repeat = form.get('repeat_weekly') !== null;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'Pick a date.' };
  if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) return { error: 'Pick start and end times.' };
  if (end <= start) return { error: 'End time must be after start time.' };
  if (!Number.isInteger(bays) || bays < 1 || bays > 20) return { error: 'Bays must be between 1 and 20.' };

  try {
    await withRole('app_authenticated', user.id, async (db) => {
      const { rows } = await db.query<{ past: boolean }>(
        "select $1::date < (now() at time zone 'America/Halifax')::date as past",
        [date],
      );
      if (rows[0].past) throw Object.assign(new Error('past'), { past: true });
      await db.query(
        `insert into public.availability_blocks (shop_id, date, start_time, end_time, bays, repeat_weekly)
         values ($1, $2, $3, $4, $5, $6)`,
        [shop.id, date, start, end, bays, repeat],
      );
    });
  } catch (err) {
    if ((err as { past?: boolean }).past) return { error: 'That date has already passed.' };
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/shop', 'layout');
  return { message: repeat ? 'Weekly block added.' : 'Block added.' };
}

export async function deleteBlock(blockId: string): Promise<ActionResult> {
  const { user } = await portal();
  try {
    await withRole('app_authenticated', user.id, (db) =>
      db.query('delete from public.availability_blocks where id = $1', [blockId]),
    );
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/shop', 'layout');
  return {};
}

// ---------------------------------------------------------------------------
// Requests and bookings
// ---------------------------------------------------------------------------
function bookingError(err: unknown): string {
  const e = err as { code?: string; message?: string };
  if (e?.code === 'P0001' || e?.code === 'P0002') {
    if (e.message?.includes('expired')) return 'This request has expired.';
    if (e.message?.includes('not started')) return "The appointment time hasn't arrived yet.";
    if (e.message?.includes('not found')) return 'Booking not found.';
    return 'This booking has already been answered.';
  }
  return dbErrorMessage(err);
}

export async function acceptRequest(bookingId: string): Promise<ActionResult> {
  const { user, shop } = await portal();
  try {
    await withRole('app_authenticated', user.id, async (db) => {
      await db.query('select public.accept_booking($1)', [bookingId]);
      // Pressing Accept next to the terms notice is the shop's agreement (no-op if already on this version).
      await db.query('select public.accept_shop_terms($1, $2)', [shop.id, TERMS_VERSION]);
    });
  } catch (err) {
    revalidatePath('/shop', 'layout');
    return { error: bookingError(err) };
  }
  await notifyConfirmed(bookingId);
  revalidatePath('/shop', 'layout');
  redirect(`/shop/bookings?accepted=${bookingId}`);
}

export async function declineRequest(bookingId: string): Promise<ActionResult> {
  const { user } = await portal();
  try {
    await withRole('app_authenticated', user.id, (db) => db.query('select public.decline_booking($1)', [bookingId]));
  } catch (err) {
    revalidatePath('/shop', 'layout');
    return { error: bookingError(err) };
  }
  await notifyDeclined(bookingId);
  revalidatePath('/shop', 'layout');
  redirect('/shop/requests?declined=1');
}

export async function markOutcome(bookingId: string, outcome: 'completed' | 'no_show'): Promise<ActionResult> {
  const { user } = await portal();
  if (outcome !== 'completed' && outcome !== 'no_show') return { error: 'Unknown outcome.' };
  try {
    await withRole('app_authenticated', user.id, (db) =>
      db.query('select public.mark_booking_outcome($1, $2)', [bookingId, outcome]),
    );
  } catch (err) {
    return { error: bookingError(err) };
  }
  revalidatePath('/shop', 'layout');
  return {};
}
