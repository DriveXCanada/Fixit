import 'server-only';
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
  jobs: { key: string; name: string; category: string; minutes: number }[];
};

const SHOPS: DemoShop[] = [
  {
    key: 'harbourview', name: 'Harbourview Auto (demo)', address: '1200 Demo Harbour Rd', city: 'Halifax',
    postal: 'B3K 1A1', lat: 44.661, lng: -63.597, phone: '+19025550101', hours: 'Mon–Fri 8–5, Sat 9–1',
    makes: ['Honda', 'Toyota', 'Mazda', 'Ford'], bays: 2,
    jobs: [
      { key: 'tires', name: 'Tire swap (on rims)', category: 'tires', minutes: 30 },
      { key: 'oil', name: 'Oil change', category: 'oil_change', minutes: 45 },
      { key: 'brakes', name: 'Brake inspection', category: 'brakes', minutes: 60 },
      { key: 'diag', name: 'Check engine light diagnostic', category: 'diagnostic', minutes: 60 },
    ],
  },
  {
    key: 'lakeside', name: 'Lakeside Tire & Service (demo)', address: '45 Demo Lake Dr', city: 'Dartmouth',
    postal: 'B2Y 1A1', lat: 44.672, lng: -63.567, phone: '+19025550102', hours: 'Mon–Sat 8–6',
    makes: [], bays: 3,
    jobs: [
      { key: 'tires', name: 'Tire swap (on rims)', category: 'tires', minutes: 30 },
      { key: 'mount', name: 'Tire mount & balance', category: 'tires', minutes: 60 },
      { key: 'battery', name: 'Battery test & replace', category: 'battery', minutes: 30 },
    ],
  },
  {
    key: 'basin', name: 'Basin Road Garage (demo)', address: '300 Demo Basin Rd', city: 'Bedford',
    postal: 'B4A 1A1', lat: 44.729, lng: -63.659, phone: '+19025550103', hours: 'Mon–Fri 7:30–5',
    makes: ['Subaru', 'Hyundai', 'Kia'], bays: 2,
    jobs: [
      { key: 'oil', name: 'Synthetic oil change', category: 'oil_change', minutes: 45 },
      { key: 'inspection', name: 'NS motor vehicle inspection', category: 'inspection', minutes: 90 },
      { key: 'brakes', name: 'Front brake pads', category: 'brakes', minutes: 120 },
    ],
  },
  {
    key: 'clayton', name: 'Clayton Park Quick Lube (demo)', address: '88 Demo Parkway', city: 'Halifax',
    postal: 'B3M 1A1', lat: 44.664, lng: -63.646, phone: '+19025550104', hours: 'Mon–Sat 8–6',
    makes: [], bays: 3,
    jobs: [
      { key: 'oil', name: 'Express oil change', category: 'oil_change', minutes: 30 },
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
      where booking_id in (select b.id from public.bookings b join public.shops s on s.id = b.shop_id where s.slug like 'demo-%')
         or invoice_id in (select i.id from public.invoices i join public.shops s on s.id = i.shop_id where s.slug like 'demo-%')`,
  );
  await db.query(`delete from public.invoices where shop_id in (select id from public.shops where slug like 'demo-%')`);
  await db.query(`delete from public.bookings where shop_id in (select id from public.shops where slug like 'demo-%')`);
  await db.query(`delete from public.shops where slug like 'demo-%'`);
  await db.query(`delete from public.users where email like '%.demo@example.com'`);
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
                                   phone, hours, makes_serviced, billing_email, notify_sms_phone, status)
         values ($1, $2, $3, $4, $5, 'NS', $6, $7, $8, $9, $10, $11, $12, $9, 'active') returning id`,
        [u.id, `${DEMO_PREFIX}${s.key}`, s.name, s.address, s.city, s.postal, s.lat, s.lng, s.phone, s.hours, s.makes,
         demoOwnerEmail(s.key)],
      );
      const jobs: Record<string, string> = {};
      for (const j of s.jobs) {
        const { rows: [job] } = await db.query<{ id: string }>(
          'insert into public.jobs (shop_id, name, category, duration_minutes) values ($1, $2, $3, $4) returning id',
          [shop.id, j.name, j.category, j.minutes],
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
      opts: { expiresInMin?: number; problem?: string; feedback?: [string, 'yes' | 'no' | 'unknown'] } = {},
    ) => {
      const shop = SHOPS.find((s) => s.key === shopKey)!;
      const minutes = shop.jobs.find((j) => j.key === jobKey)!.minutes;
      const [name, email] = DRIVERS[n % DRIVERS.length];
      const [year, make, model] = VEHICLES[n % VEHICLES.length];
      const phone = `+190255501${String(20 + (n % 80)).padStart(2, '0')}`;
      n++;
      const end = new Date(start.getTime() + minutes * 60_000);
      const requested = status === 'pending' ? new Date(Date.now() - 5 * 60_000) : new Date(start.getTime() - 26 * 3_600_000);
      const expires = status === 'pending'
        ? new Date(Date.now() + (opts.expiresInMin ?? 45) * 60_000)
        : new Date(requested.getTime() + 60 * 60_000);
      const responded = ['confirmed', 'declined', 'completed', 'no_show'].includes(status)
        ? new Date(requested.getTime() + 12 * 60_000) : null;
      const past = end.getTime() < Date.now();
      const { rows: [b] } = await db.query<{ id: string }>(
        `insert into public.bookings (shop_id, job_id, start_at, end_at, status, vehicle_year, vehicle_make, vehicle_model,
                                      problem, requested_at, expires_at, responded_at, completed_at, no_show_at, feedback_sent_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id`,
        [ids[shopKey].shop, ids[shopKey].jobs[jobKey], start, end, status, year, make, model, opts.problem ?? null,
         requested, expires, responded,
         status === 'completed' ? end : null, status === 'no_show' ? end : null,
         past ? new Date(end.getTime() + 2 * 3_600_000) : null],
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
    await add('harbourview', 'tires', await at(d1, '10:00'), 'pending', { expiresInMin: 55, problem: 'Winter tires are on rims in the trunk.' });
    await add('harbourview', 'brakes', await at(d2, '13:30'), 'pending', { expiresInMin: 35, problem: 'Squealing from the front when braking.' });
    await add('harbourview', 'oil', await at(d1, '14:00'), 'confirmed', { problem: 'Oil change light came on.' });
    await add('harbourview', 'diag', await at(d2, '09:00'), 'confirmed', { problem: 'Check engine light, car runs fine.' });
    await add('harbourview', 'tires', await thisMonthPast(26), 'confirmed');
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
    await add('lakeside', 'mount', await at(d1, '15:00'), 'pending', { expiresInMin: 50, problem: 'New tires bought online, need mounting.' });
    await add('lakeside', 'tires', await at(d1, '09:00'), 'confirmed');
    await add('lakeside', 'battery', await thisMonthPast(30), 'completed', { feedback: ['All good', 'yes'] });
    await add('lakeside', 'tires', await lastMonth(15, '09:00'), 'completed');
    await add('lakeside', 'tires', await lastMonth(8, '13:00'), 'completed');

    // Basin Road and Clayton Park
    await add('basin', 'inspection', await at(d2, '10:00'), 'confirmed');
    await add('basin', 'oil', await lastMonth(10, '08:00'), 'completed');
    await add('clayton', 'oil', await thisMonthPast(28), 'completed');

    // Last month's invoices: Harbourview sent (owing), Lakeside paid by e-transfer.
    // Built directly (not with generate_monthly_invoices) so real shops are never touched.
    const { rows: invoices } = await db.query<{ invoice_id: string; shop_id: string }>(
      `with counts as (
         select b.shop_id, count(*)::int as n
           from public.bookings b join public.shops s on s.id = b.shop_id
          where s.slug like 'demo-%' and b.status = 'completed' and b.invoice_id is null and b.start_at < $1
          group by b.shop_id
       )
       insert into public.invoices (shop_id, month, completed_count, rate_cents, subtotal_cents, total_cents)
       select shop_id, date_trunc('month', ($1::timestamptz at time zone 'America/Halifax') - interval '1 day')::date,
              n, private.booking_rate_cents(), n * private.booking_rate_cents(), n * private.booking_rate_cents()
         from counts
       returning id as invoice_id, shop_id`,
      [t.month_start],
    );
    for (const inv of invoices) {
      await db.query(
        `update public.bookings set invoice_id = $1
          where shop_id = $2 and status = 'completed' and invoice_id is null and start_at < $3`,
        [inv.invoice_id, inv.shop_id, t.month_start],
      );
      const paid = inv.shop_id === ids.lakeside.shop;
      await db.query(
        `update public.invoices
            set status = $2::text::public.invoice_status, sent_at = $3::timestamptz + interval '2 hours',
                paid_via = case when $2::text = 'paid' then 'etransfer'::public.payment_method end,
                paid_at = case when $2::text = 'paid' then $3::timestamptz + interval '3 days' end
          where id = $1`,
        [inv.invoice_id, paid ? 'paid' : 'sent', t.month_start],
      );
    }
  });
}
