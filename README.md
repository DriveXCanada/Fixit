# Squeeze-In

A web marketplace where Halifax-area auto repair shops post open bay time and drivers book it
online. Shops pay $4.99 per completed booking, invoiced monthly.
Stack: Next.js (App Router) and Postgres on Railway, deployed from GitHub; Twilio, Resend, Stripe
and Mapbox are optional add-ons.

**Build status:** all of v1 from the handover (build order steps 1–9) is in place. Texts, emails,
card payments and street-level geocoding switch on when their keys are set (see below); until
then the product runs fully, with messages logged in the admin panel instead of sent.

## What's where

| Area | Pages |
|---|---|
| Public site | `/` search (postal code or area, date, job type) → `/search` results with tap-to-book times → `/s/<shop>` shop page → `/book` request form → `/b/<token>` status page (linked in every text) |
| Shop portal | `/shop/signup`, `/shop/login`, `/shop` overview, `/shop/requests` (accept / decline, countdown, live refresh), `/shop/bookings` (contacts after accepting; Completed / No-show), `/shop/jobs`, `/shop/availability`, `/shop/billing`, `/shop/profile` |
| Admin | `/admin` dashboard, `/admin/shops` (approve, pause, reactivate), `/admin/bookings` (search, status history), `/admin/invoices` (create, email, mark paid / overdue), `/admin/feedback` (no-show disputes first), `/admin/messages` (every text and email) |

Scheduled jobs run inside the app every minute (`lib/startup.ts`, `lib/jobs.ts`): expire
unanswered requests and text the driver; send the "How was your service?" text 2 hours after an
appointment; on the 1st, create and email last month's invoices; mark invoices overdue 30 days
after sending. All are safe to re-run. `POST /api/cron/run` with `Authorization: Bearer
$CRON_SECRET` triggers them from outside if you ever need to.

## Railway variables

| Variable | Needed? | What it does |
|---|---|---|
| `DATABASE_URL` | yes | `${{Postgres.DATABASE_URL}}`. Used for migrations only. |
| `APP_DB_PASSWORD` | yes | Password for the app's restricted `squeezein_app` login. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | for the admin panel | Creates (or updates) this login as an admin on each start. Password 10+ characters. |
| `E_TRANSFER_EMAIL` | recommended | Where shops send Interac e-Transfers; printed on invoices. |
| `DEMO_DATA` | optional | `on` always loads demo shops; `off` never does. Unset: demo loads while there are no real active shops, until an admin removes it. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | for real texts | `TWILIO_FROM` is the Canadian number (+1902…) or a Messaging Service SID (MG…). Point the number's incoming-message webhook at `https://<domain>/api/twilio/inbound` for feedback replies. |
| `RESEND_API_KEY`, `EMAIL_FROM` | for real emails | `EMAIL_FROM` like `Squeeze-In <hello@yourdomain.ca>` on a domain verified in Resend. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | for card payments | Each invoice gets a payment link. Add a webhook for `checkout.session.completed` at `https://<domain>/api/stripe/webhook`. |
| `MAPBOX_TOKEN` | optional | Street-level geocoding of shop addresses. Without it, distances use postal-area centres. |
| `TAX_RATE` | when HST-registered | `0.15` adds HST to new invoices. |
| `REQUEST_EXPIRY_MINUTES` | optional | How long shops have to answer (default 60). |
| `APP_URL` | optional | Public URL for links in texts. Defaults to Railway's public domain. |

## Demo data

Four demo shops ("(demo)" in the name, made-up addresses, 555-01xx numbers) with jobs, weekly open
time and bookings in every state, plus last month's invoices and a no-show dispute. The shop login
page shows one-click "Try a demo shop" buttons while demo data is loaded. Texts and emails for
demo bookings are only logged, never sent. Admin → Dashboard has **Reset demo data** (fresh
pending requests, which expire after about an hour) and **Remove demo data for launch**.

## Privacy rule: driver contact is hidden until the shop accepts

This rule is enforced by the database, not the UI. While a request runs as a signed-in shop
user, the database will not return a driver's name, phone or email for a booking the shop has not
accepted, whatever query the app sends.

### How the app talks to the database

The app connects as `squeezein_app`, a login role with **no privileges of its own**. Every
request runs in a transaction that first picks one role:

```sql
begin;
set local role app_authenticated;                        -- or app_anon / app_service
select set_config('app.user_id', '<signed-in user id>', true);
-- ... queries ...
commit;
```

| Role | Used for | Row-level security |
|---|---|---|
| `app_anon` | public site, status page | applies; no table access at all |
| `app_authenticated` | shop portal and admin panel, with `app.user_id` set from the session | applies |
| `app_service` | cron jobs, Twilio/Stripe webhooks, booking form submit, login | bypassed: server-side code only |

If code forgets to pick a role, queries fail with "permission denied" instead of seeing
everything. The owner connection (`DATABASE_URL`) is used only by `npm run migrate`.

| Piece | What it does |
|---|---|
| `booking_contacts` table | Name, phone and email live apart from `bookings`. RLS hides rows, not columns, so this split is what lets the rest of a request (job, vehicle, time, problem) stay readable. |
| RLS policy on `booking_contacts` | A shop member sees a contact row only for the shop's own bookings with status `confirmed`, `completed` or `no_show` (`private.contact_visible_to_shop`). |
| No write grants on `bookings` for shops | Status changes go through `accept_booking`, `decline_booking` and `mark_booking_outcome`, which allow only legal transitions. A shop cannot flip a declined or expired request to confirmed, or accept one past `expires_at` before the expiry job runs. |
| `shop_booking_inbox` view | `security_invoker`, so it runs under the caller's RLS. Contact columns are `NULL` until the booking is accepted, and `contact_visible` says which. |
| `public_token` not granted to shops | The token in the driver's status link isn't readable by shops. |
| Anon has no table access | The public site uses `public_shops`, `public_jobs`, `search_openings`, `available_start_times` and `get_booking_status(token)`, which return public data only. |
| Booking creation is server-only | `create_booking_request`, `expire_pending_bookings` and `generate_monthly_invoices` can only be called as `app_service`, from route handlers and cron jobs. |

The free-text `problem` field is visible before acceptance, so a driver could type a phone
number into it. The booking form should say not to.

`app_service` bypasses RLS. Use it only in jobs and webhooks, and never send contact fields
from those paths to a shop before acceptance.

## Database functions by screen

| Screen / job | Call |
|---|---|
| Public results | `search_openings(date, category, lat, lng, radius_km, max_times)` |
| Shop page times | `available_start_times(job_id, date)` |
| Booking form submit (server) | `create_booking_request(...)`: re-checks the slot under a per-shop lock |
| Status page | `get_booking_status(token)` |
| Requests inbox / bookings | `shop_booking_inbox` view; `accept_booking`, `decline_booking`, `mark_booking_outcome` |
| Shop billing | `shop_billing_tally` view, `invoices` |
| Cron, every 5 min | `expire_pending_bookings()`: returns the IDs to text |
| Cron, 1st of month | `generate_monthly_invoices(month, rate_cents, tax_rate)`: safe to re-run |
| Admin pause / reactivate | `admin_set_shop_status(shop_id, status)` |
| Admin feedback | `no_show_disputes` view, `feedback.served` |

Slot rule (per the handover): start times every 15 minutes, on the quarter hour, where the job
fits inside an availability block and the overlapping pending + confirmed bookings are fewer than
the block's bays. Pending requests past `expires_at` don't hold a bay. Availability block times
are Halifax wall-clock time.

## Changes from the handover data model

- **`booking_contacts`** holds `customer_name`, `customer_phone` and `customer_email` (plus
  `sms_consent_at` for CASL) instead of putting them on `bookings`. This is what makes the
  privacy rule enforceable with RLS.
- **`jobs.category`** (oil change, tires, brakes, battery, diagnostic, inspection, other) lets the
  home page's job-type search work across shops' own job names.
- **`shops.status`** has a third value, `pending`: new sign-ups stay off the public site until an
  admin activates them. Otherwise anyone could sign up as a "shop", accept requests and collect
  drivers' phone numbers.
- **`bookings.invoice_id`** records which invoice billed each booking. That keeps re-runs
  idempotent, and a booking marked completed after the 1st goes on the next invoice.
- **`admins`** table for the admin role, and **`users`** (email, bcrypt `password_hash`) for shop
  and admin logins. Drivers have no accounts. The password hash is readable only as `app_service`.
- Money is stored in cents. The $4.99 rate is `private.booking_rate_cents()`, copied into each
  invoice's `rate_cents`.

## Layout

```
app/                       pages: public site, /shop portal, /admin, /api (health, cron, Twilio, Stripe)
lib/db.ts                  withRole(): the only way app code queries the database
lib/auth.ts                login, sessions
lib/notify.ts, messaging.ts  texts and emails (sent, or logged without a provider)
lib/jobs.ts, startup.ts    scheduled jobs, admin bootstrap, demo loading
lib/invoices.ts, stripe.ts invoice emails and card payment links
lib/demo.ts                demo data
db/migrations/*.sql        schema: tables, roles, grants, RLS, views, functions
db/seed.sql                LOCAL ONLY test data (known passwords)
db/tests/*.test.sql        pgTAP tests
scripts/migrate.mjs        applies new migrations once each (Railway pre-deploy)
railway.json               build, pre-deploy migrate, start, health check
```

## Running locally

Needs Node 20+ and a local Postgres 15+ with `pgtap` installed:

```sh
npm install
DATABASE_URL=postgres://postgres:postgres@localhost:5432/squeezein_test npm run test:db   # schema tests
DATABASE_URL=postgres://postgres:postgres@localhost:5432/squeezein_dev APP_DB_PASSWORD=dev-password \
  ADMIN_EMAIL=you@example.com ADMIN_PASSWORD=dev-password-1 npm run migrate
DATABASE_URL=... APP_DB_PASSWORD=dev-password ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run dev
```

## Deploying on Railway

Railway builds the app from GitHub and runs `npm run migrate` before each deploy
(`railway.json`), so the database schema is applied from inside Railway. One-time setup:

1. In the Railway project (which already has the PostgreSQL service): **New → GitHub Repo →
   drivexcanada/fixit**.
2. In the new service's **Variables**, add:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (a reference; use your Postgres service's name)
   - `APP_DB_PASSWORD` = a long random string, letters and digits only
   - `ADMIN_EMAIL` and `ADMIN_PASSWORD` for your admin login (see the variables table above)
3. Deploy. The pre-deploy log shows `applying 20261204000000_init_schema.sql ... ok`, and
   `/api/health` returns `{"ok":true,...}` (`activeShops` counts demo shops too).
4. Under **Settings → Networking**, generate a domain to open the site.

Every push to the deployed branch redeploys and applies any new migrations. **Never load
`db/seed.sql` on Railway**: it creates fake logins with a known password, including an admin.

The app connects as `squeezein_app` (`lib/db.ts` builds that connection from `DATABASE_URL` and
`APP_DB_PASSWORD`). The owner `DATABASE_URL` is in the service's variables for the migration
step; app code must only query through `withRole()`.

## Open questions that touch the schema

- Pending expiry: 60 minutes, capped at the appointment start. Set `REQUEST_EXPIRY_MINUTES` once
  30 vs 60 is decided.
- Driver cancellation: `cancelled` and `cancelled_at` exist, with no screen yet. Cancelled
  bookings hide the contact.
- Bookings need 30 minutes' lead time (in `available_start_times`), so a shop can answer first.
- HST: set `TAX_RATE=0.15` once registered.
