# Squeeze-In

A web marketplace where Halifax-area auto repair shops post open bay time and drivers book it
online. Shops pay $4.99 per completed booking, invoiced monthly.
Stack: Next.js (App Router) deployed from GitHub to Railway, Supabase (Postgres, Auth, RLS), Twilio, Resend, Stripe.

This repo is at **build step 1**: Supabase tables, row-level security and seed data. The slot math,
search and invoicing rules from the handover notes are also in the database, so later steps
call them instead of re-implementing them.

## Privacy rule: driver contact is hidden until the shop accepts

This rule is enforced by the database, not the UI. A shop user signed in with the Supabase anon
key cannot read a driver's name, phone or email for a request the shop has not accepted,
whatever query they send.

| Piece | What it does |
|---|---|
| `booking_contacts` table | Name, phone and email live apart from `bookings`. RLS hides rows, not columns, so this split is what lets the rest of a request (job, vehicle, time, problem) stay readable. |
| RLS policy on `booking_contacts` | A shop member sees a contact row only for the shop's own bookings with status `confirmed`, `completed` or `no_show` (`private.contact_visible_to_shop`). |
| No write grants on `bookings` for shops | Status changes go through `accept_booking`, `decline_booking` and `mark_booking_outcome`, which allow only legal transitions. A shop cannot flip a declined or expired request to confirmed, or accept one past `expires_at` before the expiry job runs. |
| `shop_booking_inbox` view | `security_invoker`, so it runs under the caller's RLS. Contact columns are `NULL` until the booking is accepted, and `contact_visible` says which. |
| `public_token` not granted to shops | The token in the driver's status link isn't readable by shops. |
| Anon has no table access | The public site uses `public_shops`, `public_jobs`, `search_openings`, `available_start_times` and `get_booking_status(token)`, which return public data only. |
| Booking creation is server-only | `create_booking_request`, `expire_pending_bookings` and `generate_monthly_invoices` can only be called with the service role, from Next.js route handlers and cron jobs. |

The free-text `problem` field is visible before acceptance, so a driver could type a phone
number into it. The booking form should say not to.

The service role key bypasses RLS. Use it only in server code (route handlers, cron) and never
send contact fields from those paths to a shop before acceptance.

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
- **`admins`** table for the admin role.
- Money is stored in cents. The $4.99 rate is `private.booking_rate_cents()`, copied into each
  invoice's `rate_cents`.

## Layout

```
supabase/migrations/20261204000000_init_schema.sql  tables, grants, RLS, views, functions
supabase/seed.sql                                   3 fake HRM shops (1 paused), admin, staff, sample bookings
supabase/tests/database/*.test.sql                  pgTAP tests
scripts/test-db.sh                                  run all of the above on plain Postgres (no Docker)
scripts/supabase_stub.sql                           minimal auth/roles stand-in used by test-db.sh
```

## Running

With the Supabase CLI (Docker):

```sh
supabase init        # once, creates supabase/config.toml; keep the existing migrations
supabase start
supabase db reset    # applies migrations + seed
supabase test db
```

Without Docker, against a disposable Postgres 15+ that has `pgtap` installed:

```sh
DATABASE_URL=postgres://postgres:postgres@localhost:5432/squeezein_test scripts/test-db.sh
```

Seed logins (local only, password `password123`): `admin@example.com`,
`harbourview@example.com` (owner), `writer.harbourview@example.com` (staff),
`lakeside@example.com`, `basinroad@example.com` (paused shop).

## Open questions that touch the schema

- Pending expiry: `create_booking_request(..., p_expires_in => '60 minutes')`, capped at the
  appointment start. Change the default once 30 vs 60 minutes is decided.
- Driver cancellation: `cancelled` and `cancelled_at` exist, with no function yet. Cancelled
  bookings hide the contact.
- HST: pass `p_tax_rate => 0.15` to `generate_monthly_invoices` once registered.
