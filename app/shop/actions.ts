'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { dbErrorMessage, type ActionResult } from '@/lib/action-result';
import { AGREEMENT_VERSION } from '@/lib/agreement';
import {
  checkLogin,
  endSession,
  getCurrentUser,
  hashPassword,
  MIN_PASSWORD_LENGTH,
  parseLogin,
  passwordMatches,
  setOwnPassword,
  startSession,
} from '@/lib/auth';
import { withRole } from '@/lib/db';
import {
  normalizeEmail,
  normalizePhone,
  normalizePostalCode,
  provinceFromPostal,
  slugify,
  str,
} from '@/lib/format';
import { isAdmin } from '@/lib/admin';
import { demoOwnerEmail } from '@/lib/demo';
import { geocodeShop } from '@/lib/geo';
import { notifyAdminNewServiceType, notifyAdminOfShopReply, notifyAdminOfSignup, notifyConfirmed, notifyPaymentChangeRequested, notifyDeclined, notifyFeaturedRequested, notifyReady, notifyShopCancelled, notifyShopUpdate, notifyTimeChangedByShop, notifyTimeChangeProposed } from '@/lib/notify';
import { getPortalContext } from '@/lib/shop';
import { isPaymentMethod } from '@/lib/billing';
import { processLogo, processPhoto } from '@/lib/logo';
import { normalizeSocial, normalizeWebsite, readOpeningHours } from '@/lib/shop-page';
import { TERMS_VERSION } from '@/lib/terms';
import { clock, parsePrice } from '@/lib/time';
import { formatPhone as formatPhoneForEmail } from '@/lib/format';

// ---------------------------------------------------------------------------
// Profile fields shared by sign-up and the profile page
// ---------------------------------------------------------------------------
type ProfileInput = {
  name: string;
  address_line: string;
  city: string;
  province: string;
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
  const province = provinceFromPostal(postal_code) ?? 'NS';
  return { name, address_line, city, province, postal_code, phone, hours, makes_serviced, billing_email, notify_sms_phone };
}

// ---------------------------------------------------------------------------
// Sign up, log in, log out
// ---------------------------------------------------------------------------
function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > 72) return 'Use a password of 72 characters or fewer.';
  return null;
}

export async function signUp(form: FormData): Promise<ActionResult> {
  // The login is one of: an email address or a mobile number (the shop picks).
  const loginKind = str(form, 'login_kind') === 'phone' ? 'phone' : 'email';
  const login = loginKind === 'phone' ? normalizePhone(str(form, 'login_phone')) : normalizeEmail(str(form, 'login_email'));
  if (!login) return { error: loginKind === 'phone' ? 'Enter a valid 10-digit mobile number to log in with.' : 'Enter a valid email address to log in with.' };
  const email = loginKind === 'email' ? login : null;
  const loginPhone = loginKind === 'phone' ? login : null;
  const password = String(form.get('password') ?? '');
  if (password !== String(form.get('password2') ?? password)) return { error: "The two passwords don't match." };
  const pwErr = passwordProblem(password);
  if (pwErr) return { error: pwErr };
  const profile = readProfile(form);
  if ('error' in profile) return profile;
  const paymentMethod = str(form, 'payment_method');
  if (!isPaymentMethod(paymentMethod)) return { error: 'Choose how you will pay your monthly invoice.' };
  if (form.get('agree') !== 'yes') return { error: 'Please read and approve the service agreement to continue.' };

  const passwordHash = await hashPassword(password);
  const point = await geocodeShop(profile.address_line, profile.city, profile.postal_code);
  let userId: string;
  try {
    // New user + shop in one transaction. Runs as app_service because the
    // user does not exist (and so cannot be "signed in") until it commits.
    userId = await withRole('app_service', null, async (db) => {
      const taken = await db.query('select 1 from public.users where email = $1 or phone = $2', [email, loginPhone]);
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
        'insert into public.users (email, phone, password_hash, password_changed_at) values ($1, $2, $3, now()) returning id',
        [email, loginPhone, passwordHash],
      );
      const id = rows[0].id;
      // status defaults to 'pending'; the insert trigger makes this user the owner.
      await db.query(
        `insert into public.shops (owner_user_id, slug, name, address_line, city, postal_code, phone,
                                   hours, makes_serviced, billing_email, notify_sms_phone, lat, lng,
                                   agreement_version, agreement_accepted_at, agreement_accepted_by,
                                   terms_version, terms_accepted_at, terms_accepted_by, location_source, location_checked_at,
                                   payment_method, payment_method_set_at, province)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, now(), $1, $15, now(), $1, $16, now(), $17, now(), $18)`,
        [id, slug, profile.name, profile.address_line, profile.city, profile.postal_code,
         profile.phone, profile.hours, profile.makes_serviced, profile.billing_email,
         profile.notify_sms_phone, point?.lat ?? null, point?.lng ?? null, AGREEMENT_VERSION, TERMS_VERSION,
         point ? (point.precise ? 'address' : 'postal') : null, paymentMethod, profile.province],
      );
      return id;
    });
  } catch (err) {
    if ((err as { emailTaken?: boolean }).emailTaken || (err as { code?: string }).code === '23505') {
      return { error: `An account with that ${loginKind === 'phone' ? 'mobile number' : 'email'} already exists. Log in instead.` };
    }
    return { error: dbErrorMessage(err) };
  }

  await notifyAdminOfSignup(profile.name, email ?? formatPhoneForEmail(loginPhone!), profile.city, paymentMethod);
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
  const login = str(form, 'login') || str(form, 'email');
  const password = String(form.get('password') ?? '');
  if (!login || !password) return { error: 'Enter your email or mobile number, and your password.' };
  if (!parseLogin(login)) return { error: 'Enter the email address or 10-digit mobile number you log in with.' };

  const result = await checkLogin(login, password);
  if (result === 'locked') return { error: 'Too many failed attempts. Try again in 15 minutes.' };
  if (!result) return { error: 'That login or password is incorrect.' };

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

/** About, website, social links and opening hours for the shop's public page. */
export async function updateShopPage(form: FormData): Promise<ActionResult> {
  const { user, shop } = await portal();
  if (shop.role !== 'owner') return { error: 'Only the shop owner can edit the shop page.' };
  const about = str(form, 'about').slice(0, 1000) || null;
  const website = normalizeWebsite(str(form, 'website'));
  if (website === undefined) return { error: 'Enter your website like www.yourshop.ca, or leave it blank.' };
  const social: Record<'facebook' | 'instagram' | 'tiktok', string | null> = { facebook: null, instagram: null, tiktok: null };
  for (const site of ['facebook', 'instagram', 'tiktok'] as const) {
    const v = normalizeSocial(site, str(form, site));
    if (v === undefined) return { error: `Enter your ${site === 'tiktok' ? 'TikTok' : site[0].toUpperCase() + site.slice(1)} as @yourshop or a ${site}.com link, or leave it blank.` };
    social[site] = v;
  }
  const hours = readOpeningHours(form);
  if ('error' in hours) return hours;
  try {
    await withRole('app_authenticated', user.id, (db) =>
      db.query(`update public.shops set about = $2, website = $3, facebook = $4, instagram = $5, tiktok = $6, opening_hours = $7
                 where id = $1`, [shop.id, about, website, social.facebook, social.instagram, social.tiktok, JSON.stringify(hours)]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/shop', 'layout');
  revalidatePath(`/s/${shop.slug}`);
  return { message: 'Shop page saved.' };
}

export async function updateProfile(form: FormData): Promise<ActionResult> {
  const { user, shop } = await portal();
  if (shop.role !== 'owner') return { error: 'Only the shop owner can edit the profile.' };
  const profile = readProfile(form);
  if ('error' in profile) return profile;
  const moved = profile.address_line !== shop.address_line || profile.city !== shop.city || profile.postal_code !== shop.postal_code;
  // Same address: keep the point (and let the background job refine a postal-area one).
  const point = moved ? await geocodeShop(profile.address_line, profile.city, profile.postal_code) : null;

  try {
    const updated = await withRole('app_authenticated', user.id, (db) =>
      db.query(
        `update public.shops
            set name = $2, address_line = $3, city = $4, postal_code = $5, phone = $6, hours = $7,
                makes_serviced = $8, billing_email = $9, notify_sms_phone = $10,
                lat = coalesce($11, lat), lng = coalesce($12, lng), province = $13
          where id = $1`,
        [shop.id, profile.name, profile.address_line, profile.city, profile.postal_code,
         profile.phone, profile.hours, profile.makes_serviced, profile.billing_email,
         profile.notify_sms_phone, point?.lat ?? null, point?.lng ?? null, profile.province],
      ),
    );
    if (!updated.rowCount) return { error: 'Only the shop owner can edit the profile.' };
    if (moved) {
      await withRole('app_service', null, (db) =>
        db.query('update public.shops set location_source = $2, location_checked_at = now() where id = $1',
          [shop.id, point ? (point.precise ? 'address' : 'postal') : null]));
    }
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
  const newCategory = str(form, 'new_category').replace(/\s+/g, ' ');
  const duration = Number(str(form, 'duration_minutes'));
  if (name.length < 2 || name.length > 120) return { error: 'Enter a job name.' } as const;
  if (!category && !newCategory) return { error: 'Pick a service type, or type a new one.' } as const;
  if (newCategory && (newCategory.length < 2 || newCategory.length > 40)) return { error: 'New service types must be 2 to 40 characters.' } as const;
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
  return { name, category, newCategory, duration, price, priceIsFrom, mode, active: form.get('active') !== null };
}

type Db = { query: <R = { key: string }>(q: string, v: unknown[]) => Promise<{ rows: R[] }> };
type Picked = { key: string; pending: boolean; name: string; isNew: boolean };

/** The job's service type: the one picked, or a new one the shop typed (suggested for approval, or reused if it exists). */
async function jobCategory(db: Db, shopId: string, job: { category: string; newCategory: string }): Promise<Picked> {
  const key = job.newCategory
    ? (await db.query<{ key: string }>('select public.add_service_type($1, $2) as key', [shopId, job.newCategory])).rows[0].key
    : job.category;
  const t = (await db.query<{ pending: boolean; name: string; is_new: boolean }>(
    `select pending, name, (added_by_shop = $2 and created_at > now() - interval '1 minute') as is_new
       from public.service_types where key = $1`, [key, shopId])).rows[0];
  return { key, pending: !!t?.pending, name: t?.name ?? key, isNew: !!t?.is_new && !!job.newCategory };
}

const pendingNote = (p: Picked) => p.pending
  ? ` "${p.name}" was sent to Squeeze-In for a quick approval. Your job is saved and shows in search under it once it's approved.`
  : '';

export async function createJob(form: FormData): Promise<ActionResult> {
  const { user, shop } = await portal();
  const job = readJob(form);
  if ('error' in job) return { error: job.error };
  let picked: Picked;
  try {
    picked = await withRole('app_authenticated', user.id, async (db) => {
      const p = await jobCategory(db as unknown as Db, shop.id, job);
      await db.query(
        `insert into public.jobs (shop_id, name, category, duration_minutes, price_cents, price_is_from, booking_mode)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [shop.id, job.name, p.key, job.duration, job.price, job.priceIsFrom, job.mode]);
      return p;
    });
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  if (picked.isNew && picked.pending) await notifyAdminNewServiceType(picked.key);
  revalidatePath('/shop', 'layout');
  return { message: `Added “${job.name}”.${pendingNote(picked)}` };
}

export async function updateJob(jobId: string, form: FormData): Promise<ActionResult> {
  const { user, shop } = await portal();
  const job = readJob(form);
  if ('error' in job) return { error: job.error };
  let picked: Picked | null;
  try {
    picked = await withRole('app_authenticated', user.id, async (db) => {
      const p = await jobCategory(db as unknown as Db, shop.id, job);
      const r = await db.query(
        `update public.jobs set name = $2, category = $3, duration_minutes = $4, active = $5,
                                price_cents = $6, price_is_from = $7, booking_mode = $8
          where id = $1`,
        [jobId, job.name, p.key, job.duration, job.active, job.price, job.priceIsFrom, job.mode]);
      return r.rowCount ? p : null;
    });
    if (!picked) return { error: 'Job not found.' };
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  if (picked.isNew && picked.pending) await notifyAdminNewServiceType(picked.key);
  revalidatePath('/shop', 'layout');
  return { message: `Saved.${pendingNote(picked)}` };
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
        'select $1::date < (now() at time zone (select z.time_zone from public.shops z where z.id = $2))::date as past',
        [date, shop.id],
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

export async function declineRequest(bookingId: string, form?: FormData): Promise<ActionResult> {
  const { user } = await portal();
  const times = [...new Set((form?.getAll('alt') ?? []).map(String))]
    .map((v) => new Date(v)).filter((d) => !Number.isNaN(d.getTime()) && d > new Date())
    .sort((x, y) => x.getTime() - y.getTime());
  if (times.length > 3) return { error: 'Pick up to 3 other times.' };
  try {
    await withRole('app_authenticated', user.id, (db) =>
      db.query('select public.decline_booking_with_times($1, $2::timestamptz[])', [bookingId, times]));
  } catch (err) {
    revalidatePath('/shop', 'layout');
    return { error: bookingError(err) };
  }
  await notifyDeclined(bookingId, times);
  revalidatePath('/shop', 'layout');
  redirect(`/shop/requests?declined=${times.length ? 'suggested' : '1'}`);
}

export async function markReady(bookingId: string): Promise<ActionResult> {
  const { user } = await portal();
  try {
    await withRole('app_authenticated', user.id, (db) => db.query('select public.mark_booking_ready($1)', [bookingId]));
  } catch (err) {
    const e = err as { code?: string; message?: string };
    if (e.code === 'P0001') {
      return { error: e.message?.includes('already') ? 'Already marked ready.' : "You can mark it ready once the appointment has started." };
    }
    return { error: bookingError(err) };
  }
  await notifyReady(bookingId);
  revalidatePath('/shop', 'layout');
  return { message: 'The driver has been texted that their car is ready.' };
}

const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

export async function sendUpdate(bookingId: string, form: FormData): Promise<ActionResult> {
  const { user } = await portal();
  const message = str(form, 'message').slice(0, 1000);
  if (message.length < 2) return { error: 'Write a short note for the driver.' };
  const needsApproval = form.get('needs_approval') !== null;
  const price = parsePrice(str(form, 'price'));
  if (Number.isNaN(price) || (price != null && price > 10_000_000)) return { error: 'Enter the extra cost as a number, like 120, or leave it blank.' };
  const files = form.getAll('photos').filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > 6) return { error: 'Add up to 6 photos.' };
  for (const f of files) {
    if (!PHOTO_TYPES.has(f.type)) return { error: `"${f.name}" isn't a JPEG, PNG or WebP photo.` };
    if (f.size > MAX_PHOTO_BYTES) return { error: `"${f.name}" is over 8 MB. Use a smaller photo.` };
  }
  const photos: Buffer[] = [];
  for (const f of files) {
    const p = await processPhoto(f);
    if (!p) return { error: `We couldn't read "${f.name}". Try a different photo.` };
    photos.push(p);
  }
  try {
    await withRole('app_authenticated', user.id, async (db) => {
      const { rows: [u] } = await db.query<{ id: string }>(
        'select public.add_booking_update($1, $2, $3, $4) as id', [bookingId, message, price, needsApproval]);
      for (const p of photos) {
        await db.query('select public.add_booking_photo($1, $2, $3)', [u.id, 'image/jpeg', p]);
      }
    });
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === 'P0001') return { error: 'Updates can only be sent for bookings you have accepted.' };
    return { error: bookingError(err) };
  }
  await notifyShopUpdate(bookingId, message, needsApproval, files.length);
  revalidatePath('/shop', 'layout');
  return { message: needsApproval ? 'Sent. You\'ll get a text and email when the driver answers.' : 'Sent to the driver.' };
}

/** "Free now": open N bays from the next quarter hour for a few hours, today only. */
export async function postFreeNow(form: FormData): Promise<ActionResult> {
  const { user, shop } = await portal();
  const hours = Number(str(form, 'hours') || '2');
  const bays = Number(str(form, 'bays') || '1');
  if (![1, 2, 3, 4].includes(hours)) return { error: 'Pick 1 to 4 hours.' };
  if (!Number.isInteger(bays) || bays < 1 || bays > 20) return { error: 'Bays must be 1 to 20.' };
  try {
    const r = await withRole('app_authenticated', user.id, (db) =>
      db.query<{ start_time: string; end_time: string }>(
        `with t as (
           select (now() at time zone (select z.time_zone from public.shops z where z.id = $1)) as local_now
         ), s as (
           select local_now::date as d,
                  (date_trunc('hour', local_now) + ceil(extract(minute from local_now) / 15) * interval '15 minutes')::time as st
             from t
         )
         insert into public.availability_blocks (shop_id, date, start_time, end_time, bays, repeat_weekly)
         select $1, s.d, s.st,
                case when s.st > time '23:45' - make_interval(hours => $2) then time '23:45'
                     else s.st + make_interval(hours => $2) end,
                $3, false
           from s, t
          where t.local_now::time < time '22:30'
         returning to_char(start_time, 'HH24:MI') as start_time, to_char(end_time, 'HH24:MI') as end_time`,
        [shop.id, hours, bays]),
    );
    if (!r.rowCount) return { error: "It's too late in the day to open more time." };
    revalidatePath('/shop', 'layout');
    const { start_time, end_time } = r.rows[0];
    return { message: `Done. Drivers can now book ${clock(start_time)}–${clock(end_time)} today, and anyone on the waitlist will be texted.` };
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
}

export async function resetCalendarLink(): Promise<ActionResult> {
  const { user, shop } = await portal();
  if (shop.role !== 'owner') return { error: 'Only the shop owner can reset the calendar link.' };
  await withRole('app_authenticated', user.id, (db) =>
    db.query('update public.shops set calendar_token = gen_random_uuid() where id = $1', [shop.id]));
  revalidatePath('/shop', 'layout');
  return { message: 'New link made. The old one has stopped working: add the new one to your calendar.' };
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

export async function markNotificationsSeen(): Promise<void> {
  const { user, shop } = await portal();
  await withRole('app_authenticated', user.id, (db) => db.query('select public.mark_shop_notifications_seen($1)', [shop.id]));
}

const SMS_EVENTS = ['request', 'cancelled', 'answered', 'driver_text', 'suggested', 'expired'];

export async function updateTextAlerts(form: FormData): Promise<ActionResult> {
  const { user, shop } = await portal();
  if (shop.role !== 'owner') return { error: 'Only the shop owner can change text alerts.' };
  const events = form.getAll('events').map(String).filter((e) => SMS_EVENTS.includes(e));
  const updated = await withRole('app_authenticated', user.id, (db) =>
    db.query('update public.shops set sms_events = $2 where id = $1', [shop.id, events]));
  if (!updated.rowCount) return { error: 'Only the shop owner can change text alerts.' };
  revalidatePath('/shop/profile');
  return { message: 'Text alerts saved.' };
}

export async function requestFeatured(month: string, half: string): Promise<ActionResult> {
  const { user, shop } = await portal();
  if (shop.role !== 'owner') return { error: 'Only the shop owner can request a feature.' };
  if (!/^\d{4}-\d{2}-01$/.test(month) || (half !== 'full' && half !== 'second')) return { error: 'Choose a period.' };
  let id: string;
  try {
    id = await withRole('app_authenticated', user.id, async (db) =>
      (await db.query<{ id: string }>('select public.request_featured($1, $2::date, $3) as id', [shop.id, month, half])).rows[0].id);
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  await notifyFeaturedRequested(id);
  revalidatePath('/shop/featured');
  return { message: "Request sent. We'll let you know here once it's approved." };
}

export async function cancelFeaturedRequest(id: string): Promise<ActionResult> {
  const { user } = await portal();
  try {
    await withRole('app_authenticated', user.id, (db) => db.query('select public.cancel_featured_request($1)', [id]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/shop/featured');
  return { message: 'Request withdrawn.' };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Open (or change) drop-offs on one date or a range of dates, with that day's cars, window and pickup time. */
export async function setDropoffDates(form: FormData): Promise<ActionResult> {
  const { user, shop } = await portal();
  const first = str(form, 'date_from');
  const last = str(form, 'date_to') || first;
  if (!DATE_RE.test(first) || !DATE_RE.test(last)) return { error: 'Pick a date.' };
  if (last < first) return { error: 'The end date is before the start date.' };
  if ((Date.parse(last) - Date.parse(first)) / 86400000 > 120) return { error: 'Pick a range of 4 months or less.' };
  const capacity = Number(str(form, 'capacity') || '0');
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 50) return { error: 'Cars that day must be a whole number from 1 to 50.' };
  const from = str(form, 'd_from'), until = str(form, 'd_until'), ready = str(form, 'd_ready_by');
  if (![from, until, ready].every((t) => TIME_RE.test(t))) return { error: 'Enter the drop-off times.' };
  if (!(from < until && until < ready)) {
    return { error: 'The drop-off window must end after it starts, and pickup must be after the window closes.' };
  }
  const weekdays = [...new Set(form.getAll('weekdays').map(Number))].filter((d) => d >= 1 && d <= 7);
  let n: number;
  try {
    n = await withRole('app_authenticated', user.id, async (db) => {
      const { rowCount } = await db.query(
        `insert into public.dropoff_dates (shop_id, date, capacity, d_from, d_until, d_ready_by)
         select $1, g::date, $4, $5, $6, $7
           from generate_series($2::date, $3::date, interval '1 day') g
          where g::date >= (now() at time zone (select z.time_zone from public.shops z where z.id = $1))::date
            and (cardinality($8::int[]) = 0 or extract(isodow from g)::int = any ($8::int[]))
         on conflict (shop_id, date) do update
           set capacity = excluded.capacity, d_from = excluded.d_from, d_until = excluded.d_until,
               d_ready_by = excluded.d_ready_by, updated_at = now()`,
        [shop.id, first, last, capacity, from, until, ready, weekdays]);
      return rowCount ?? 0;
    });
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/shop/dropoffs');
  return n ? { message: `Drop-offs open on ${n} day${n === 1 ? '' : 's'}.` } : { error: 'No days matched (past dates are skipped).' };
}

/** Close drop-offs on one date (even a weekly day), or put a date back on the weekly schedule. */
export async function setDropoffDay(date: string, mode: 'close' | 'weekly'): Promise<ActionResult> {
  const { user, shop } = await portal();
  if (!DATE_RE.test(date)) return { error: 'Bad date.' };
  try {
    await withRole('app_authenticated', user.id, (db) => mode === 'close'
      ? db.query(
          `insert into public.dropoff_dates (shop_id, date, capacity) values ($1, $2, 0)
           on conflict (shop_id, date) do update set capacity = 0, updated_at = now()`, [shop.id, date])
      : db.query('delete from public.dropoff_dates where shop_id = $1 and date = $2', [shop.id, date]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/shop/dropoffs');
  return {};
}

/** Shop cancels an accepted booking; the driver is texted the reason. */
export async function cancelBookingByShop(bookingId: string, form: FormData): Promise<ActionResult> {
  const { user } = await portal();
  const reason = str(form, 'reason');
  if (!reason) return { error: "Tell the driver why you're cancelling." };
  try {
    await withRole('app_authenticated', user.id, (db) => db.query('select public.cancel_booking_by_shop($1, $2)', [bookingId, reason]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  await notifyShopCancelled(bookingId, reason);
  revalidatePath('/shop', 'layout');
  return { message: 'Cancelled. The driver has been texted.' };
}

/** Shop asks the driver to move a booking (new date and time, or a new day for a drop-off). */
export async function proposeNewTime(bookingId: string, form: FormData): Promise<ActionResult> {
  const { user } = await portal();
  const date = str(form, 'date');
  const time = str(form, 'time') || '12:00';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !TIME_RE.test(time)) return { error: 'Pick the new date and time.' };
  if (str(form, 'mode') === 'now') {
    // The driver asked for this (phone, in person): change it now and text them the new time.
    try {
      await withRole('app_authenticated', user.id, (db) =>
        db.query(`select public.change_booking_time($1, ($2::date + $3::time) at time zone (select z.time_zone from public.shops z join public.bookings bk on bk.shop_id = z.id where bk.id = $1), $4)`,
          [bookingId, date, time, str(form, 'note') || null]));
    } catch (err) {
      return { error: dbErrorMessage(err) };
    }
    await notifyTimeChangedByShop(bookingId);
    revalidatePath('/shop', 'layout');
    return { message: 'Time changed. The driver has been texted the new time.' };
  }
  let id: string;
  try {
    id = await withRole('app_authenticated', user.id, async (db) =>
      (await db.query<{ id: string }>(
        `select public.propose_time_change($1, ($2::date + $3::time) at time zone (select z.time_zone from public.shops z join public.bookings bk on bk.shop_id = z.id where bk.id = $1), $4) as id`,
        [bookingId, date, time, str(form, 'note') || null])).rows[0].id);
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  await notifyTimeChangeProposed(id);
  revalidatePath('/shop/bookings');
  return { message: "Sent. The driver has been texted; the booking changes only if they accept." };
}

export async function withdrawTimeChange(changeId: string): Promise<ActionResult> {
  const { user } = await portal();
  try {
    await withRole('app_authenticated', user.id, (db) => db.query('select public.withdraw_time_change($1)', [changeId]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/shop/bookings');
  return { message: 'Withdrawn. The booking keeps its original time.' };
}

/** Done (even early in the day): mark completed and, unless already done, text the driver it's ready. */
export async function finishBooking(bookingId: string): Promise<ActionResult> {
  const { user } = await portal();
  let texted = false;
  try {
    texted = await withRole('app_authenticated', user.id, async (db) => {
      const ready = (await db.query<{ ready_at: Date | null }>('select ready_at from public.shop_booking_inbox where id = $1', [bookingId])).rows[0];
      if (!ready) throw Object.assign(new Error('booking not found'), { code: 'P0002' });
      if (!ready.ready_at) await db.query('select public.mark_booking_ready($1)', [bookingId]);
      await db.query('select public.mark_booking_outcome($1, $2)', [bookingId, 'completed']);
      return !ready.ready_at;
    });
  } catch (err) {
    return { error: bookingError(err) };
  }
  if (texted) await notifyReady(bookingId);
  revalidatePath('/shop', 'layout');
  return { message: texted ? "Marked completed. The driver has been texted that it's ready." : 'Marked completed.' };
}

/** "Car's here": check the car in (even a day or two early), or undo it. */
export async function checkInBooking(bookingId: string, undo = false): Promise<ActionResult> {
  const { user } = await portal();
  try {
    await withRole('app_authenticated', user.id, (db) => db.query('select public.check_in_booking($1, $2)', [bookingId, undo]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/shop', 'layout');
  return {};
}

// ---------------------------------------------------------------------------
// Logo and payment method
// ---------------------------------------------------------------------------
export async function uploadLogo(form: FormData): Promise<ActionResult> {
  const { user, shop } = await portal();
  if (shop.role !== 'owner') return { error: 'Only the shop owner can change the logo.' };
  const file = form.get('logo');
  if (!(file instanceof File) || file.size === 0) return { error: 'Choose an image file for your logo.' };
  const logo = await processLogo(file);
  if ('error' in logo) return logo;
  try {
    await withRole('app_authenticated', user.id, (db) =>
      db.query('select public.set_shop_logo($1, $2, $3)', [shop.id, logo.mime, logo.data]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/', 'layout');
  return { message: 'Logo saved. It shows on your listing and your invoices.' };
}

export async function removeLogo(): Promise<ActionResult> {
  const { user, shop } = await portal();
  if (shop.role !== 'owner') return { error: 'Only the shop owner can change the logo.' };
  try {
    await withRole('app_authenticated', user.id, (db) => db.query('select public.remove_shop_logo($1)', [shop.id]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/', 'layout');
  return { message: 'Logo removed.' };
}

/** First choice of payment method (shops that joined before this existed). */
export async function choosePaymentMethod(form: FormData): Promise<ActionResult> {
  const { user, shop } = await portal();
  if (shop.role !== 'owner') return { error: 'Only the shop owner can choose how the shop pays.' };
  const method = str(form, 'payment_method');
  if (!isPaymentMethod(method)) return { error: 'Pick e-transfer or credit card.' };
  try {
    await withRole('app_authenticated', user.id, (db) => db.query('select public.choose_payment_method($1, $2)', [shop.id, method]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  revalidatePath('/shop', 'layout');
  redirect('/shop/billing?method=saved#payment');
}

/** Ask Squeeze-In to switch the payment method, or withdraw the request (method = null). */
export async function requestPaymentMethodChange(method: 'etransfer' | 'card' | null): Promise<ActionResult> {
  const { user, shop } = await portal();
  if (shop.role !== 'owner') return { error: 'Only the shop owner can change how the shop pays.' };
  if (method !== null && !isPaymentMethod(method)) return { error: 'Pick e-transfer or credit card.' };
  try {
    await withRole('app_authenticated', user.id, (db) =>
      db.query('select public.request_payment_method_change($1, $2)', [shop.id, method]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  if (method) await notifyPaymentChangeRequested(shop.id);
  revalidatePath('/shop', 'layout');
  return { message: method ? 'Request sent. We will let you know when it is changed.' : 'Request withdrawn.' };
}

// ---------------------------------------------------------------------------
// Passwords
// ---------------------------------------------------------------------------
/** Profile → change password (needs the current one). */
export async function changePassword(form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) redirect('/shop/login');
  const current = String(form.get('current') ?? '');
  const next = String(form.get('password') ?? '');
  if (next !== String(form.get('password2') ?? '')) return { error: "The two new passwords don't match." };
  const pwErr = passwordProblem(next);
  if (pwErr) return { error: pwErr };
  if (!(await passwordMatches(user.id, current))) return { error: 'Your current password is incorrect.' };
  if (current === next) return { error: 'Choose a password different from your current one.' };
  await setOwnPassword(user.id, next);
  return { message: 'Password changed. Other devices have been logged out.' };
}

/** After a temporary password: pick a new one (no current password needed; they just used the temporary one). */
export async function setNewPassword(form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) redirect('/shop/login');
  const next = String(form.get('password') ?? '');
  if (next !== String(form.get('password2') ?? '')) return { error: "The two passwords don't match." };
  const pwErr = passwordProblem(next);
  if (pwErr) return { error: pwErr };
  if (await passwordMatches(user.id, next)) return { error: 'Choose a new password, not the temporary one.' };
  await setOwnPassword(user.id, next);
  redirect((await isAdmin(user.id)) ? '/admin' : '/shop');
}

// ---------------------------------------------------------------------------
// Messages from Squeeze-In
// ---------------------------------------------------------------------------
export async function replyToMessage(messageId: string, form: FormData): Promise<ActionResult> {
  const { user, shop } = await portal();
  const body = str(form, 'body').slice(0, 2000);
  if (body.length < 1) return { error: 'Write your reply first.' };
  try {
    await withRole('app_authenticated', user.id, (db) =>
      db.query('select public.reply_to_shop_message($1, $2, $3)', [messageId, shop.id, body]));
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
  await notifyAdminOfShopReply(messageId, shop.id, body);
  revalidatePath('/shop/messages');
  return { message: 'Sent to Squeeze-In.' };
}
