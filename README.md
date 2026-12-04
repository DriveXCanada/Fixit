# Fixit

Booking loop and monthly billing for auto repair shops in HRM.
Stack: Next.js (App Router) on Vercel, Supabase (Postgres, Auth, RLS), Twilio, Resend, Stripe.

This repo is at **build step 1**: Supabase tables, row-level security and seed data.

## Privacy rule: driver contact is hidden until the shop accepts

This rule is enforced by the database, not the UI. A shop with its own login and the
Supabase anon key cannot read a driver's name, phone or email for a request it has not
accepted, whatever query it sends.

| Piece | What it does |
|---|---|
| `booking_contacts` table | Contact details live apart from `bookings`. RLS hides rows, not columns, so this split is what lets the rest of a request stay readable. |
| RLS policy on `booking_contacts` | A shop sees a contact row only for its own bookings with status `confirmed`, `completed` or `no_show` (`private.contact_visible_to_shop`). |
| No write grants on `bookings` for shops | Status changes go through `accept_booking`, `decline_booking` and `mark_booking_outcome`, which allow only legal transitions. A shop cannot flip a declined or expired request to confirmed, or accept one past `expires_at` before the expiry job runs. |
| `shop_booking_inbox` view | `security_invoker`, so it runs under the caller's RLS. Contact columns are `NULL` until the booking is accepted, and `contact_visible` says which. |
| `public_token` not granted to shops | The token in the driver's status link isn't readable by shops. |
| Anon has no table access | The public site reads `public_shops` / `public_jobs` (public columns of active shops only) and `get_booking_status(token)`. |
| Booking creation is server-only | `create_booking_request` and `expire_pending_bookings` can only be called with the service role, from Next.js route handlers and cron jobs. |

Known gap: the free-text `notes` field is visible before acceptance, so a driver could type a
phone number into it. The booking form should warn against that or strip it.

The service role key bypasses RLS. Use it only in server code (route handlers, cron) and never
send contact fields from those paths to a shop before acceptance.

## Layout

```
supabase/migrations/20261204000000_init_schema.sql  tables, grants, RLS, views, functions
supabase/seed.sql                                   3 fake HRM shops (1 paused), admin, sample bookings
supabase/tests/database/contact_hiding.test.sql     pgTAP tests for the rule and access paths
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
DATABASE_URL=postgres://postgres:postgres@localhost:5432/fixit_test scripts/test-db.sh
```

Seed logins (local only, password `password123`): `admin@example.com`,
`harbourview@example.com`, `lakeside@example.com`, `basinroad@example.com`.

## Decisions left open in the schema

- Pending expiry: `create_booking_request(..., p_expires_in => '60 minutes')`, capped at the
  appointment start. Change the default once 30 vs 60 minutes is decided.
- Driver cancellation: `cancelled` exists and hides contact. Whether a shop keeps contact
  after a late cancel of a confirmed booking is still an open question.
