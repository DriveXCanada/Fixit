-- Local development seed: 3 fake HRM shops (two active, one paused), one
-- admin, one staff member, weekly availability and sample bookings in each
-- state. All logins use the password "password123".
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
  ('10000000-0000-4000-8000-000000000003'::uuid, 'basinroad@example.com'),
  ('10000000-0000-4000-8000-000000000004'::uuid, 'writer.harbourview@example.com')
) as u (id, email);

insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at)
select u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'email', u.email), 'email', now()
from auth.users u
where u.email like '%@example.com';

insert into public.admins (user_id) values ('a0000000-0000-4000-8000-000000000001');

-- ---------------------------------------------------------------------------
-- Shops (the insert trigger adds each owner to shop_users)
-- ---------------------------------------------------------------------------
insert into public.shops (id, owner_user_id, slug, name, address_line, city, province, postal_code,
  lat, lng, phone, hours, makes_serviced, billing_email, notify_sms_phone, status)
values
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
   'harbourview-auto', 'Harbourview Auto (fake)', '100 Example St', 'Halifax', 'NS', 'B3K 1A1',
   44.6620, -63.5980, '+19025550101', 'Mon-Fri 8-5', '{Honda,Toyota,Ford,Mazda}',
   'billing+harbourview@example.com', '+19025550111', 'active'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002',
   'lakeside-tire', 'Lakeside Tire & Service (fake)', '200 Sample Ave', 'Dartmouth', 'NS', 'B2Y 1A1',
   44.6710, -63.5670, '+19025550102', 'Mon-Fri 8-5, Sat 9-1', '{}',
   'lakeside@example.com', '+19025550112', 'active'),
  ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003',
   'basin-road-garage', 'Basin Road Garage (fake)', '300 Placeholder Rd', 'Bedford', 'NS', 'B4A 1A1',
   44.7310, -63.6560, '+19025550103', 'Mon-Fri 9-5', '{Subaru,Hyundai,Kia}',
   'basinroad@example.com', null, 'paused');

insert into public.shop_users (user_id, shop_id, role) values
  ('10000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000001', 'staff');

-- ---------------------------------------------------------------------------
-- Jobs
-- ---------------------------------------------------------------------------
insert into public.jobs (id, shop_id, name, category, duration_minutes) values
  ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Tire swap (on rims)', 'tires', 30),
  ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'Oil change', 'oil_change', 45),
  ('30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', 'Brake inspection', 'brakes', 60),
  ('30000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000002', 'Tire swap (on rims)', 'tires', 30),
  ('30000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000002', 'Tire mount & balance', 'tires', 60),
  ('30000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000003', 'Oil change', 'oil_change', 45);

-- ---------------------------------------------------------------------------
-- Availability: weekly repeating weekday blocks starting this week, plus a
-- one-off Saturday morning at Lakeside.
-- ---------------------------------------------------------------------------
insert into public.availability_blocks (shop_id, date, start_time, end_time, bays, repeat_weekly)
select s.id, d::date, time '08:00', time '17:00',
       case s.slug when 'lakeside-tire' then 3 else 2 end, true
from public.shops s
cross join generate_series(
  date_trunc('week', now() at time zone 'America/Halifax'),
  date_trunc('week', now() at time zone 'America/Halifax') + interval '4 days',
  interval '1 day') as d;

insert into public.availability_blocks (shop_id, date, start_time, end_time, bays)
values ('20000000-0000-4000-8000-000000000002',
        (date_trunc('week', now() at time zone 'America/Halifax') + interval '12 days')::date,
        time '09:00', time '13:00', 2);

-- ---------------------------------------------------------------------------
-- Bookings in each state, with contacts. Shops see the contact only for
-- confirmed / completed / no_show.
-- ---------------------------------------------------------------------------
insert into public.bookings (id, shop_id, job_id, start_at, end_at, status, requested_at, expires_at,
  vehicle_year, vehicle_make, vehicle_model, problem, responded_at, completed_at, no_show_at)
values
  ('40000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001',
   date_trunc('hour', now()) + interval '1 day', date_trunc('hour', now()) + interval '1 day 30 minutes',
   'pending', now() - interval '10 minutes', now() + interval '50 minutes',
   2019, 'Honda', 'Civic', 'Winters are in the trunk.', null, null, null),
  ('40000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002',
   date_trunc('hour', now()) + interval '2 days', date_trunc('hour', now()) + interval '2 days 45 minutes',
   'confirmed', now() - interval '2 hours', now() - interval '1 hour',
   2021, 'Toyota', 'RAV4', 'Oil change light is on.', now() - interval '90 minutes', null, null),
  ('40000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001',
   date_trunc('hour', now()) + interval '3 days', date_trunc('hour', now()) + interval '3 days 30 minutes',
   'expired', now() - interval '3 hours', now() - interval '2 hours',
   2015, 'Ford', 'Escape', null, null, null, null),
  ('40000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000003',
   date_trunc('hour', now()) + interval '1 day', date_trunc('hour', now()) + interval '1 day 1 hour',
   'declined', now() - interval '4 hours', now() - interval '3 hours',
   2012, 'Mazda', '3', 'Grinding noise when braking.', now() - interval '3 hours 30 minutes', null, null),
  ('40000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000004',
   date_trunc('hour', now()) - interval '7 days', date_trunc('hour', now()) - interval '7 days' + interval '30 minutes',
   'completed', now() - interval '8 days', now() - interval '8 days' + interval '1 hour',
   2018, 'Subaru', 'Outback', null, now() - interval '8 days', now() - interval '7 days', null),
  ('40000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000005',
   date_trunc('hour', now()) - interval '5 days', date_trunc('hour', now()) - interval '5 days' + interval '1 hour',
   'no_show', now() - interval '6 days', now() - interval '6 days' + interval '1 hour',
   2020, 'Hyundai', 'Kona', 'Vibration at highway speed.', now() - interval '6 days', null, now() - interval '5 days'),
  ('40000000-0000-4000-8000-000000000007', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000004',
   date_trunc('hour', now()) + interval '1 day', date_trunc('hour', now()) + interval '1 day 30 minutes',
   'pending', now() - interval '5 minutes', now() + interval '25 minutes',
   2017, 'Kia', 'Soul', null, null, null, null);

insert into public.booking_contacts (booking_id, customer_name, customer_phone, customer_email, sms_consent_at) values
  ('40000000-0000-4000-8000-000000000001', 'Sam Example',    '+19025550121', 'sam@example.com',    now()),
  ('40000000-0000-4000-8000-000000000002', 'Priya Example',  '+19025550122', 'priya@example.com',  now()),
  ('40000000-0000-4000-8000-000000000003', 'Alex Example',   '+19025550123', null,                 now()),
  ('40000000-0000-4000-8000-000000000004', 'Jordan Example', '+19025550124', 'jordan@example.com', now()),
  ('40000000-0000-4000-8000-000000000005', 'Morgan Example', '+19025550125', 'morgan@example.com', now()),
  ('40000000-0000-4000-8000-000000000006', 'Casey Example',  '+19025550126', null,                 now()),
  ('40000000-0000-4000-8000-000000000007', 'Riley Example',  '+19025550127', null,                 now());

-- Driver says they were served on a booking the shop marked no-show:
-- shows up in public.no_show_disputes.
insert into public.feedback (booking_id, reply_text, served) values
  ('40000000-0000-4000-8000-000000000005', 'Great, quick swap. Thanks!', 'yes'),
  ('40000000-0000-4000-8000-000000000006', 'I was there at 10, they did the balance.', 'yes');
