-- Local development seed: 3 fake HRM shops, one admin, and sample bookings
-- in every interesting state. All logins use the password "password123".
-- Names, emails (example.com) and phone numbers (555-01xx) are fictional.

-- ---------------------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token,
  email_change, email_change_token_new, created_at, updated_at
)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
       extensions.crypt('password123', extensions.gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}', '{}', '', '', '', '', now(), now()
from (values
  ('a0000000-0000-4000-8000-000000000001'::uuid, 'admin@example.com'),
  ('10000000-0000-4000-8000-000000000001'::uuid, 'harbourview@example.com'),
  ('10000000-0000-4000-8000-000000000002'::uuid, 'lakeside@example.com'),
  ('10000000-0000-4000-8000-000000000003'::uuid, 'basinroad@example.com')
) as u (id, email);

insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at)
select u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'email', u.email), 'email', now()
from auth.users u
where u.id in (
  'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003'
);

insert into public.admins (user_id) values ('a0000000-0000-4000-8000-000000000001');

-- ---------------------------------------------------------------------------
-- Shops (two active, one paused)
-- ---------------------------------------------------------------------------
insert into public.shops (id, owner_id, slug, name, description, public_phone,
  address_line, city, province, postal_code, lat, lng,
  notify_email, notify_sms_phone, billing_email, status)
values
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
   'harbourview-auto', 'Harbourview Auto (fake)', 'Tires, brakes and oil changes in the North End.',
   '+19025550101', '100 Example St', 'Halifax', 'NS', 'B3K 1A1', 44.6620, -63.5980,
   'harbourview@example.com', '+19025550111', 'billing+harbourview@example.com', 'active'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002',
   'lakeside-tire', 'Lakeside Tire & Service (fake)', 'Seasonal tire swaps and storage.',
   '+19025550102', '200 Sample Ave', 'Dartmouth', 'NS', 'B2Y 1A1', 44.6710, -63.5670,
   'lakeside@example.com', '+19025550112', null, 'active'),
  ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003',
   'basin-road-garage', 'Basin Road Garage (fake)', 'General repair. Currently paused.',
   '+19025550103', '300 Placeholder Rd', 'Bedford', 'NS', 'B4A 1A1', 44.7310, -63.6560,
   'basinroad@example.com', null, null, 'paused');

-- ---------------------------------------------------------------------------
-- Jobs
-- ---------------------------------------------------------------------------
insert into public.jobs (id, shop_id, name, duration_minutes, price_from_cents) values
  ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Tire swap (on rims)', 30, 6000),
  ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'Oil change', 45, 8900),
  ('30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', 'Brake inspection', 60, null),
  ('30000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000002', 'Tire swap (on rims)', 30, 5500),
  ('30000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000002', 'Tire mount & balance', 60, 11000),
  ('30000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000003', 'Oil change', 45, 7900);

-- ---------------------------------------------------------------------------
-- Availability: weekdays 8:00-17:00 Halifax time for the next 14 days
-- ---------------------------------------------------------------------------
insert into public.availability_blocks (shop_id, starts_at, ends_at, bays)
select s.id,
       (d::date + time '08:00') at time zone 'America/Halifax',
       (d::date + time '17:00') at time zone 'America/Halifax',
       case s.slug when 'lakeside-tire' then 3 else 2 end
from public.shops s
cross join generate_series(current_date, current_date + 13, interval '1 day') as d
where extract(isodow from d) < 6;

-- ---------------------------------------------------------------------------
-- Bookings in each state, with contacts. Only the confirmed / completed /
-- no_show ones are visible to the shop.
-- ---------------------------------------------------------------------------
insert into public.bookings (id, shop_id, job_id, starts_at, ends_at, status, expires_at,
  driver_first_name, vehicle_year, vehicle_make, vehicle_model, notes, responded_at, outcome_at)
values
  ('40000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001',
   date_trunc('hour', now()) + interval '1 day', date_trunc('hour', now()) + interval '1 day 30 minutes',
   'pending', now() + interval '45 minutes', 'Sam', 2019, 'Honda', 'Civic', 'Winters are in the trunk.', null, null),
  ('40000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002',
   date_trunc('hour', now()) + interval '2 days', date_trunc('hour', now()) + interval '2 days 45 minutes',
   'confirmed', now() - interval '1 hour', 'Priya', 2021, 'Toyota', 'RAV4', null, now() - interval '90 minutes', null),
  ('40000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001',
   date_trunc('hour', now()) + interval '3 days', date_trunc('hour', now()) + interval '3 days 30 minutes',
   'expired', now() - interval '2 hours', 'Alex', 2015, 'Ford', 'Escape', null, null, null),
  ('40000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000003',
   date_trunc('hour', now()) + interval '1 day', date_trunc('hour', now()) + interval '1 day 1 hour',
   'declined', now() - interval '3 hours', 'Jordan', 2012, 'Mazda', '3', null, now() - interval '3 hours', null),
  ('40000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000004',
   date_trunc('hour', now()) - interval '7 days', date_trunc('hour', now()) - interval '7 days' + interval '30 minutes',
   'completed', now() - interval '8 days', 'Morgan', 2018, 'Subaru', 'Outback', null, now() - interval '8 days', now() - interval '7 days'),
  ('40000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000005',
   date_trunc('hour', now()) + interval '1 day', date_trunc('hour', now()) + interval '1 day 1 hour',
   'pending', now() + interval '30 minutes', 'Casey', 2020, 'Hyundai', 'Kona', null, null, null);

insert into public.booking_contacts (booking_id, full_name, phone, email, sms_consent_at) values
  ('40000000-0000-4000-8000-000000000001', 'Sam Example',    '+19025550121', 'sam@example.com',    now()),
  ('40000000-0000-4000-8000-000000000002', 'Priya Example',  '+19025550122', 'priya@example.com',  now()),
  ('40000000-0000-4000-8000-000000000003', 'Alex Example',   '+19025550123', null,                 now()),
  ('40000000-0000-4000-8000-000000000004', 'Jordan Example', '+19025550124', 'jordan@example.com', now()),
  ('40000000-0000-4000-8000-000000000005', 'Morgan Example', '+19025550125', 'morgan@example.com', now()),
  ('40000000-0000-4000-8000-000000000006', 'Casey Example',  '+19025550126', null,                 now());
