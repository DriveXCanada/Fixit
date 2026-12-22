import 'server-only';
import { appUrl } from '@/lib/config';
import type pg from 'pg';
import { withRole } from '@/lib/db';

// Demo shops ("(demo)" in the name, slug starting "demo-") with jobs, weekly
// open time and bookings in every state, so the whole product can be clicked
// through before real shops sign up. Demo owners have no password; the login
// page offers one-click demo logins while demo data is loaded.
// Messages for demo bookings are only logged, never sent.

export const DEMO_PREFIX = 'demo-';

type DemoShop = {
  key: string;
  name: string;
  address: string;
  city: string;
  postal: string;
  lat: number;
  lng: number;
  phone: string;
  hours: string;
  makes: string[];
  bays: number;
  jobs: { key: string; name: string; category: string; minutes: number; price?: number; from?: boolean;
          mode?: 'timed' | 'dropoff' | 'both' }[];
  /** Drop-off cars per day (0 or missing = off) and ISO weekdays. */
  dropoff?: { cars: number; days: number[] };
};

const SHOPS: DemoShop[] = [
  {
    key: 'harbourview', name: 'Harbourview Auto (demo)', address: '1200 Demo Harbour Rd', city: 'Halifax',
    postal: 'B3K 1A1', lat: 44.661, lng: -63.597, phone: '+19025550101', hours: 'Mon–Fri 8–5, Sat 9–1',
    makes: ['Honda', 'Toyota', 'Mazda', 'Ford'], bays: 2, dropoff: { cars: 4, days: [1, 2, 3, 4, 5, 6] },
    jobs: [
      { key: 'tires', name: 'Tire swap (on rims)', category: 'tires', minutes: 30, price: 6999 },
      { key: 'oil', name: 'Oil change', category: 'oil_change', minutes: 45, price: 7999, mode: 'both' },
      { key: 'brakes', name: 'Brake inspection', category: 'brakes', minutes: 60, price: 4999, mode: 'both' },
      { key: 'diag', name: 'Check engine light diagnostic', category: 'diagnostic', minutes: 60, price: 11999, mode: 'both' },
    ],
  },
  {
    key: 'lakeside', name: 'Lakeside Tire & Service (demo)', address: '45 Demo Lake Dr', city: 'Dartmouth',
    postal: 'B2Y 1A1', lat: 44.672, lng: -63.567, phone: '+19025550102', hours: 'Mon–Sat 8–6',
    makes: [], bays: 3,
    jobs: [
      { key: 'tires', name: 'Tire swap (on rims)', category: 'tires', minutes: 30, price: 5999 },
      { key: 'mount', name: 'Tire mount & balance', category: 'tires', minutes: 60, price: 9999 },
      { key: 'battery', name: 'Battery test & replace', category: 'battery', minutes: 30, price: 2999, from: true },
    ],
  },
  {
    key: 'basin', name: 'Basin Road Garage (demo)', address: '300 Demo Basin Rd', city: 'Bedford',
    postal: 'B4A 1A1', lat: 44.729, lng: -63.659, phone: '+19025550103', hours: 'Mon–Fri 7:30–5',
    makes: ['Subaru', 'Hyundai', 'Kia'], bays: 2, dropoff: { cars: 3, days: [1, 2, 3, 4, 5] },
    jobs: [
      { key: 'oil', name: 'Synthetic oil change', category: 'oil_change', minutes: 45, price: 8999, from: true },
      { key: 'inspection', name: 'NS motor vehicle inspection', category: 'inspection', minutes: 90, mode: 'dropoff' },
      { key: 'brakes', name: 'Front brake pads', category: 'brakes', minutes: 120, price: 24999, from: true, mode: 'both' },
    ],
  },
  {
    key: 'clayton', name: 'Clayton Park Quick Lube (demo)', address: '88 Demo Parkway', city: 'Halifax',
    postal: 'B3M 1A1', lat: 44.664, lng: -63.646, phone: '+19025550104', hours: 'Mon–Sat 8–6',
    makes: [], bays: 3,
    jobs: [
      { key: 'oil', name: 'Express oil change', category: 'oil_change', minutes: 30, price: 6499 },
      { key: 'tires', name: 'Seasonal tire swap', category: 'tires', minutes: 30 },
    ],
  },
];

export const demoOwnerEmail = (key: string) => `${key}.demo@example.com`;

const DRIVERS = [
  ['Sam Rivera', 'sam.demo@example.com'], ['Priya Nair', 'priya.demo@example.com'],
  ['Alex MacDonald', null], ['Jordan Boudreau', 'jordan.demo@example.com'],
  ['Morgan Chen', 'morgan.demo@example.com'], ['Casey Fraser', null],
  ['Riley Thompson', 'riley.demo@example.com'], ['Taylor Arsenault', null],
  ['Jamie Clarke', 'jamie.demo@example.com'], ['Drew Leblanc', null],
  ['Avery Murphy', 'avery.demo@example.com'], ['Quinn Doucette', null],
] as const;

const VEHICLES: [number, string, string][] = [
  [2019, 'Honda', 'Civic'], [2021, 'Toyota', 'RAV4'], [2015, 'Ford', 'Escape'], [2012, 'Mazda', '3'],
  [2018, 'Subaru', 'Outback'], [2020, 'Hyundai', 'Kona'], [2017, 'Kia', 'Soul'], [2022, 'Toyota', 'Corolla'],
  [2016, 'Honda', 'CR-V'], [2014, 'Chevrolet', 'Cruze'], [2023, 'Ford', 'F-150'], [2019, 'Nissan', 'Rogue'],
];

export async function demoLoaded(): Promise<boolean> {
  return withRole('app_service', null, async (db) => {
    const r = await db.query("select 1 from public.shops where slug like 'demo-%' limit 1");
    return (r.rowCount ?? 0) > 0;
  });
}

export async function demoShopLogins(): Promise<{ email: string; name: string }[]> {
  return withRole('app_service', null, async (db) => {
    const { rows } = await db.query<{ email: string; name: string }>(
      `select u.email, s.name from public.shops s join public.users u on u.id = s.owner_user_id
        where s.slug like 'demo-%' order by s.name`,
    );
    return rows;
  });
}

async function deleteDemo(db: pg.PoolClient): Promise<void> {
  await db.query(
    `delete from public.outbound_messages
      where booking_id in (select b.id from public.bookings b join public.shops s on s.id = b.shop_id where s.slug like 'demo-%')`,
  );
  await db.query(`delete from public.bookings where shop_id in (select id from public.shops where slug like 'demo-%')`);
  await db.query(`delete from public.shops where slug like 'demo-%'`);
  await db.query(`delete from public.users where email like '%.demo@example.com'`);
  // Demo alert sign-ups use fictional 555-01xx numbers.
  await db.query(`delete from public.waitlist where phone like '+1902555019%'`);
  await db.query(`delete from public.inbound_messages where from_phone like '+190255501%'`);
  await db.query(`delete from public.outbound_messages where to_address like '+190255501%'`);
  await db.query(`delete from public.season_alerts where phone like '+1902555019%'`);
}

/** Removes all demo data and stops it loading again on restart. */
export async function removeDemoData(): Promise<void> {
  await withRole('app_service', null, async (db) => {
    await deleteDemo(db);
    await db.query(
      `insert into public.app_settings (key, value) values ('demo_removed', 'true')
       on conflict (key) do update set value = 'true', updated_at = now()`,
    );
  });
}

/** Replaces any demo data with a fresh set, timed relative to now. */
export async function loadDemoData(): Promise<void> {
  await withRole('app_service', null, async (db) => {
    await deleteDemo(db);
    await db.query(`delete from public.app_settings where key = 'demo_removed'`);

    // Halifax-local helpers computed in the database.
    const { rows: [t] } = await db.query<{ today: string; month_start: Date; week_monday: string }>(
      `select to_char((now() at time zone 'America/Halifax')::date, 'YYYY-MM-DD') as today,
              date_trunc('month', now() at time zone 'America/Halifax') at time zone 'America/Halifax' as month_start,
              to_char(date_trunc('week', now() at time zone 'America/Halifax'), 'YYYY-MM-DD') as week_monday`,
    );
    const at = async (dayOffset: number, hhmm: string): Promise<Date> => {
      const { rows } = await db.query<{ ts: Date }>(
        `select (($1::date + $2::int) + $3::time) at time zone 'America/Halifax' as ts`,
        [t.today, dayOffset, hhmm],
      );
      return rows[0].ts;
    };
    // A weekday at least `min` days ahead (skips Sunday, when demo shops are closed).
    const openDay = async (min: number): Promise<number> => {
      for (let d = min; d < min + 7; d++) {
        const { rows } = await db.query<{ dow: number }>('select extract(isodow from $1::date + $2::int)::int as dow', [t.today, d]);
        if (rows[0].dow !== 7) return d;
      }
      return min;
    };

    const ids: Record<string, { shop: string; jobs: Record<string, string> }> = {};
    for (const s of SHOPS) {
      const { rows: [u] } = await db.query<{ id: string }>(
        'insert into public.users (email, password_hash) values ($1, null) returning id',
        [demoOwnerEmail(s.key)],
      );
      const { rows: [shop] } = await db.query<{ id: string }>(
        `insert into public.shops (owner_user_id, slug, name, address_line, city, province, postal_code, lat, lng,
                                   phone, hours, makes_serviced, billing_email, notify_sms_phone, status,
                                   agreement_version, agreement_accepted_at, agreement_accepted_by,
                                   dropoff_capacity, dropoff_days)
         values ($1, $2, $3, $4, $5, 'NS', $6, $7, $8, $9, $10, $11, $12, $9, 'active', 'demo', now(), $1, $13, $14)
         returning id`,
        [u.id, `${DEMO_PREFIX}${s.key}`, s.name, s.address, s.city, s.postal, s.lat, s.lng, s.phone, s.hours, s.makes,
         demoOwnerEmail(s.key), s.dropoff?.cars ?? 0, s.dropoff?.days ?? [1, 2, 3, 4, 5]],
      );
      const jobs: Record<string, string> = {};
      for (const j of s.jobs) {
        const { rows: [job] } = await db.query<{ id: string }>(
          `insert into public.jobs (shop_id, name, category, duration_minutes, price_cents, price_is_from, booking_mode)
           values ($1, $2, $3, $4, $5, $6, $7) returning id`,
          [shop.id, j.name, j.category, j.minutes, j.price ?? null, j.from ?? false, j.mode ?? 'timed'],
        );
        jobs[j.key] = job.id;
      }
      // Weekly: Mon–Fri 8–5 and Saturday 9–1, starting this week.
      for (let i = 0; i < 6; i++) {
        await db.query(
          `insert into public.availability_blocks (shop_id, date, start_time, end_time, bays, repeat_weekly)
           values ($1, $2::date + $3::int, $4, $5, $6, true)`,
          [shop.id, t.week_monday, i, i < 5 ? '08:00' : '09:00', i < 5 ? '17:00' : '13:00', s.bays],
        );
      }
      ids[s.key] = { shop: shop.id, jobs };
    }

    let n = 0;
    const lastMonth = async (daysBefore: number, hhmm: string) => {
      const { rows } = await db.query<{ ts: Date }>(
        `select (($1::timestamptz at time zone 'America/Halifax')::date - $2::int + $3::time) at time zone 'America/Halifax' as ts`,
        [t.month_start, daysBefore, hhmm],
      );
      return rows[0].ts;
    };
    const thisMonthPast = async (hoursAgo: number) => {
      const candidate = new Date(Date.now() - hoursAgo * 3_600_000);
      return candidate > t.month_start ? candidate : new Date(t.month_start.getTime() + 60_000);
    };

    const add = async (
      shopKey: string, jobKey: string, start: Date, status: string,
      opts: { expiresInMin?: number; problem?: string; feedback?: [string, 'yes' | 'no' | 'unknown'];
              dropoff?: { until: Date; readyBy: Date } } = {},
    ) => {
      const shop = SHOPS.find((s) => s.key === shopKey)!;
      const minutes = shop.jobs.find((j) => j.key === jobKey)!.minutes;
      const [name, email] = DRIVERS[n % DRIVERS.length];
      const [year, make, model] = VEHICLES[n % VEHICLES.length];
      const phone = `+190255501${String(20 + (n % 80)).padStart(2, '0')}`;
      n++;
      const end = opts.dropoff?.readyBy ?? new Date(start.getTime() + minutes * 60_000);
      const requested = status === 'pending' ? new Date(Date.now() - 5 * 60_000) : new Date(start.getTime() - 26 * 3_600_000);
      const expires = status === 'pending'
        ? new Date(Date.now() + (opts.expiresInMin ?? 45) * 60_000)
        : new Date(requested.getTime() + 60 * 60_000);
      const responded = ['confirmed', 'declined', 'completed', 'no_show'].includes(status)
        ? new Date(requested.getTime() + 12 * 60_000) : null;
      const past = end.getTime() < Date.now();
      const { rows: [b] } = await db.query<{ id: string }>(
        `insert into public.bookings (shop_id, job_id, start_at, end_at, status, vehicle_year, vehicle_make, vehicle_model,
                                      problem, requested_at, expires_at, responded_at, completed_at, no_show_at, feedback_sent_at,
                                      is_dropoff, dropoff_until)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) returning id`,
        [ids[shopKey].shop, ids[shopKey].jobs[jobKey], start, end, status, year, make, model, opts.problem ?? null,
         requested, expires, responded,
         status === 'completed' ? end : null, status === 'no_show' ? end : null,
         past ? new Date(end.getTime() + 2 * 3_600_000) : null,
         !!opts.dropoff, opts.dropoff?.until ?? null],
      );
      await db.query(
        `insert into public.booking_contacts (booking_id, customer_name, customer_phone, customer_email, sms_consent_at)
         values ($1, $2, $3, $4, $5)`,
        [b.id, name, phone, email, requested],
      );
      if (opts.feedback) {
        await db.query('insert into public.feedback (booking_id, reply_text, served, received_at) values ($1, $2, $3, $4)',
          [b.id, opts.feedback[0], opts.feedback[1], new Date(end.getTime() + 3 * 3_600_000)]);
      }
      return b.id;
    };

    const d1 = await openDay(1);
    const d2 = await openDay(d1 + 1);

    // Harbourview: the main demo shop, with something in every state.
    const lateDriver = await add('harbourview', 'tires', await at(d1, '10:00'), 'pending', { expiresInMin: 55, problem: 'Winter tires are on rims in the trunk.' });
    await add('harbourview', 'brakes', await at(d2, '13:30'), 'pending', { expiresInMin: 35, problem: 'Squealing from the front when braking.' });
    await add('harbourview', 'oil', await at(d1, '14:00'), 'confirmed', { problem: 'Oil change light came on.' });
    await add('harbourview', 'diag', await at(d2, '09:00'), 'confirmed', { problem: 'Check engine light, car runs fine.' });
    await add('harbourview', 'tires', await thisMonthPast(26), 'confirmed');

    // In the shop right now: asked for a call first, and the shop has asked to approve extra work.
    const inShop = await add('harbourview', 'brakes', new Date(Math.floor((Date.now() - 50 * 60_000) / 900_000) * 900_000), 'confirmed',
      { problem: 'Grinding noise from the front, not sure what it is.' });
    await db.query(`update public.bookings set call_first = true, responded_at = now() - interval '1 day',
                    feedback_sent_at = now() where id = $1`, [inShop]);
    await db.query(
      `insert into public.booking_updates (booking_id, shop_id, message, price_cents, needs_approval, created_at)
       values ($1, $2, 'Front pads are down to 2mm and the rotors are scored. We recommend pads and rotors today.', 18000, true,
               now() - interval '10 minutes')`,
      [inShop, ids.harbourview.shop]);
    // Declined, with two other times offered to the driver.
    const offered = await add('harbourview', 'oil', await at(d1, '08:00'), 'declined', { problem: 'Oil change and a top-up.' });
    await db.query(`update public.bookings set alt_times = array[$2::timestamptz, $3::timestamptz] where id = $1`,
      [offered, await at(d1, '13:00'), await at(d2, '10:30')]);
    // A driver who cancelled from their link.
    const cancelled = await add('harbourview', 'tires', await at(d2, '11:00'), 'confirmed');
    await db.query(`update public.bookings set status = 'cancelled', cancelled_at = now() - interval '2 hours',
                    cancelled_by = 'driver' where id = $1`, [cancelled]);
    // Texts drivers sent to the Squeeze-In number (admin Inbox; the shop sees the accepted one).
    const demoText = async (bookingId: string | null, phone: string | null, body: string, kind: string, minutesAgo: number) => {
      await db.query(
        `insert into public.inbound_messages (from_phone, body, kind, booking_id, auto_replied, created_at)
         values (coalesce($1, (select customer_phone from public.booking_contacts where booking_id = $2)), $3, $4, $2, true,
                 now() - make_interval(mins => $5))`,
        [phone, bookingId, body, kind, minutesAgo]);
    };
    await demoText(inShop, null, 'Hi, while it is in could you also look at the wiper blades? They streak.', 'question', 20);
    await demoText(lateDriver, null, 'Might be 10 minutes late tomorrow, sorry!', 'question', 3);
    await demoText(null, '+19025550195', 'Do you guys do oil changes in Bedford on Saturdays?', 'other', 90);
    await db.query(
      `insert into public.outbound_messages (channel, kind, to_address, body, status, created_at)
       values ('sms', 'auto_reply', '+19025550195', $1, 'logged', now() - interval '89 minutes')`,
      ["Squeeze-In: thanks for your text! This number sends booking texts and isn't watched all the time. " +
        'For a booking, tap the link in your booking text or call the shop. Book a time: ' + appUrl() + ' Reply C to cancel a booking.']);
    // The Harbourview bell: two new, the rest already read. Titles come from the bookings themselves.
    const note = async (bookingId: string, kind: string, title: string, link: string, minutesAgo: number) => {
      await db.query(
        `insert into public.shop_notifications (shop_id, booking_id, kind, title, link, created_at)
         select b.shop_id, b.id, $2,
                replace(replace(replace($3, '{job}', j.name), '{vehicle}', concat_ws(' ', b.vehicle_year::text, b.vehicle_make, b.vehicle_model)),
                        '{first}', split_part(c.customer_name, ' ', 1)),
                $4, now() - make_interval(mins => $5)
           from public.bookings b join public.jobs j on j.id = b.job_id join public.booking_contacts c on c.booking_id = b.id
          where b.id = $1`,
        [bookingId, kind, title, link, minutesAgo]);
    };
    await note(cancelled, 'cancelled', 'A driver cancelled: {job}, {vehicle}', '/shop/bookings', 120);
    await note(inShop, 'request', 'New request: {job}, {vehicle}', '/shop/requests', 26 * 60);
    await note(inShop, 'driver_text', '{first} texted about {job}: "Hi, while it is in could you also look at the wiper blades?"', '/shop/bookings', 20);
    await note(lateDriver, 'request', 'New request: {job}, {vehicle}', '/shop/requests', 5);
    await note(lateDriver, 'driver_text', 'A driver texted about their request ({job}). Accept it to read it.', '/shop/requests', 3);
    await db.query(`update public.shop_users set notifications_seen_at = now() - interval '10 minutes' where shop_id = $1`,
      [ids.harbourview.shop]);
    // Featured: Harbourview this month (approved), Lakeside asking for next month's second half.
    await db.query(
      `insert into public.featured_slots (shop_id, month, half, price_cents, status, requested_at, decided_at)
       values ($1, date_trunc('month', now() at time zone 'America/Halifax')::date, 'full', 7999, 'approved',
               now() - interval '20 days', now() - interval '19 days'),
              ($2, (date_trunc('month', now() at time zone 'America/Halifax') + interval '1 month')::date, 'second', 4999, 'requested',
               now() - interval '2 hours', null)`,
      [ids.harbourview.shop, ids.lakeside.shop]);
    // Payment methods: Harbourview pays by e-transfer; Lakeside by card and asking to switch.
    await db.query(`update public.shops set payment_method = 'etransfer', payment_method_set_at = now() - interval '30 days' where id = $1`,
      [ids.harbourview.shop]);
    await db.query(`update public.shops set payment_method = 'card', payment_method_set_at = now() - interval '30 days',
                           payment_method_request = 'etransfer', payment_method_requested_at = now() - interval '1 hour' where id = $1`,
      [ids.lakeside.shop]);
    // Alert sign-ups for the admin Alerts page.
    for (const [i, postal] of ['B3H 1A1', 'B2Y 3K4', 'B4A 2C8'].entries()) {
      await db.query(`insert into public.season_alerts (phone, postal_code, consent_at) values ($1, $2, now() - interval '3 days')
                      on conflict do nothing`, [`+190255501${90 + i}`, postal]);
    }
    await db.query(
      `insert into public.waitlist (phone, category, date, where_text, lat, lng, consent_at)
       values ('+19025550193', 'inspection', $1::date, 'Dartmouth', 44.672, -63.567, now()) on conflict do nothing`,
      [t.today]);
    await add('harbourview', 'oil', await thisMonthPast(50), 'completed', { feedback: ['Quick and friendly, thanks!', 'yes'] });
    await add('harbourview', 'tires', await thisMonthPast(75), 'completed');
    await add('harbourview', 'brakes', await at(d1, '11:00'), 'declined', { problem: 'Grinding noise.' });
    await add('harbourview', 'oil', await at(d2, '15:00'), 'expired');
    await add('harbourview', 'tires', await lastMonth(12, '09:30'), 'completed');
    await add('harbourview', 'oil', await lastMonth(9, '11:00'), 'completed', { feedback: ['Great service.', 'yes'] });
    await add('harbourview', 'brakes', await lastMonth(6, '14:00'), 'completed');
    await add('harbourview', 'tires', await lastMonth(4, '10:00'), 'no_show',
      { feedback: ['I was there at 10 and they did my tires. Not a no-show!', 'yes'] });

    // Lakeside
    // Harbourview drop-offs: drop off 7:30–9, ready by 5.
    const dropoff = async (day: number) => ({ until: await at(day, '09:00'), readyBy: await at(day, '17:00') });
    await add('harbourview', 'diag', await at(d1, '07:30'), 'pending',
      { expiresInMin: 40, problem: 'Engine light on. I can leave it all day.', dropoff: await dropoff(d1) });
    await add('harbourview', 'brakes', await at(d2, '07:30'), 'confirmed',
      { problem: 'Brakes feel soft. Dropping off before work.', dropoff: await dropoff(d2) });
    await add('harbourview', 'oil', await lastMonth(10, '07:30'), 'completed', {
      dropoff: { until: await lastMonth(10, '09:00'), readyBy: await lastMonth(10, '17:00') },
    });

    await add('lakeside', 'mount', await at(d1, '15:00'), 'pending', { expiresInMin: 50, problem: 'New tires bought online, need mounting.' });
    await add('lakeside', 'tires', await at(d1, '09:00'), 'confirmed');
    await add('lakeside', 'battery', await thisMonthPast(30), 'completed', { feedback: ['All good', 'yes'] });
    await add('lakeside', 'tires', await lastMonth(15, '09:00'), 'completed');
    await add('lakeside', 'tires', await lastMonth(8, '13:00'), 'completed');

    // Basin Road and Clayton Park
    await add('basin', 'inspection', await at(d2, '10:00'), 'confirmed');
    await add('basin', 'oil', await lastMonth(10, '08:00'), 'completed');
    await add('clayton', 'oil', await thisMonthPast(28), 'completed');

    // Older history (2-5 months back) so the two main demo shops have 10+
    // completed visits and a star rating; Basin and Clayton stay "pending".
    const monthsAgo = (i: number) => lastMonth(35 + i * 9, i % 2 ? '10:00' : '14:00');
    const hv = ['oil', 'tires', 'brakes', 'oil', 'diag', 'tires', 'oil', 'brakes'];
    for (let i = 0; i < hv.length; i++) await add('harbourview', hv[i], await monthsAgo(i), 'completed');
    await add('harbourview', 'diag', await monthsAgo(3), 'declined');
    const ls = ['tires', 'battery', 'mount', 'tires', 'tires', 'battery', 'mount', 'tires', 'tires'];
    for (let i = 0; i < ls.length; i++) await add('lakeside', ls[i], await monthsAgo(i), 'completed');
    await add('lakeside', 'tires', await monthsAgo(1), 'completed', { feedback: ['They never touched my car', 'no'] });
    await add('lakeside', 'battery', await monthsAgo(2), 'expired');
    await add('lakeside', 'tires', await monthsAgo(4), 'expired');
    await add('lakeside', 'mount', await monthsAgo(5), 'declined');
  });
}
