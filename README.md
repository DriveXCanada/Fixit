# Squeeze-In

A web marketplace where Halifax-area auto repair shops post open bay time and drivers book it
online. Shops owe $4.99 per completed booking. **No money moves through the app**: drivers pay the
shop directly, and the owner bills shops outside the app using the admin monthly reports.
Stack: Next.js (App Router) and Postgres on Railway, deployed from GitHub; Twilio and Resend are
optional add-ons. Locations need no key (OpenStreetMap; see "Locations").

**Build status:** all of v1 from the handover (build order steps 1–9) is in place. Texts and
emails switch on when their keys are set (see below); until
then the product runs fully, with messages logged in the admin panel instead of sent.

## What's where

| Area | Pages |
|---|---|
| Public site | `/` search (postal code or area, date, job type) → `/search` results with tap-to-book times → `/s/<shop>` shop page → `/book` request form → `/b/<token>` status page (linked in every text) |
| Shop portal | `/shop/signup`, `/shop/login`, `/shop` overview, `/shop/requests` (accept / decline, countdown, live refresh), `/shop/bookings` (contacts after accepting; Completed / No-show), `/shop/jobs`, `/shop/availability`, `/shop/billing` (monthly totals, no payment), `/shop/profile` |
| Admin | `/admin` dashboard, `/admin/shops` (approve, pause, reactivate), `/admin/bookings` (search, status history), `/admin/reports` (per-shop monthly numbers, CSV downloads), `/admin/feedback` (no-show disputes first), `/admin/messages` (every text and email) |

Scheduled jobs run inside the app every minute (`lib/startup.ts`, `lib/jobs.ts`): expire
unanswered requests and text the driver; send the "How was your service?" text 2 hours after an
appointment. Both are safe to re-run. `POST /api/cron/run` with `Authorization: Bearer
$CRON_SECRET` triggers them from outside if you ever need to.

## Railway variables

| Variable | Needed? | What it does |
|---|---|---|
| `DATABASE_URL` | yes | A reference to `${{Postgres.DATABASE_URL}}`. The app applies migrations with it on start, and derives the restricted `squeezein_app` login from it. |
| `SQUEEZEIN_DATABASE` | optional | Database name for Squeeze-In's tables. Default: `squeezein` when the URL points at Railway's default `railway` database (created automatically, so other tables there are never touched); otherwise the URL's own database. |
| `APP_DB_PASSWORD` | optional | Overrides the derived password for `squeezein_app`. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | for the admin panel | Creates (or updates) this login as an admin on each start. Password 10+ characters. |
| `DEMO_DATA` | optional | `on` always loads demo shops; `off` never does. Unset: demo loads while there are no real active shops, until an admin removes it. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | for real texts | `TWILIO_FROM` is the Canadian number (+1902…) or a Messaging Service SID (MG…). Point the number's incoming-message webhook at `https://<domain>/api/twilio/inbound` for feedback replies. |
| `RESEND_API_KEY`, `EMAIL_FROM` | for real emails | `EMAIL_FROM` like `Squeeze-In <hello@yourdomain.ca>` on a domain verified in Resend. |
| `REQUEST_EXPIRY_MINUTES` | optional | How long shops have to answer (default 60). |
| `APP_URL` | optional | Public URL for links in texts. Defaults to Railway's public domain. |
| `DB_POOL_MAX` | optional | Database connections per app instance (default 10, max 50). Keep instances × this under the Postgres connection limit. |
| `NOMINATIM_URL` | optional | Address lookup server. Default: OpenStreetMap's free public one (1 lookup a second). For national traffic, point this at a paid or self-hosted Nominatim. |
| `HST_NUMBER` | optional | Your HST registration number. Once set, invoices add 14% HST and show the number; unset, invoices say no HST is charged. |

## Your admin login

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (10+ characters) in the Railway app service's Variables.
On the next start that login becomes an admin. Log in at `/shop/login` with it; admins land on
`/admin`. Changing `ADMIN_PASSWORD` and redeploying resets the password.

## Messages to shops

Admin → **Message shops**: pick **Update**, **Question** or **New feature**, write a title and
message, choose **Live shops** or **Live shops and shops awaiting review**, and optionally email
a copy to each shop's billing email. Each shop gets it under **Messages** in the portal (with an
unread badge), as a 🔔 bell item and as a banner on its Overview. Shops can reply under any
message (a question opens the answer box); replies are private between you and that shop, and
you're emailed about each one. Under each sent message you see **Read by X of Y** (and which
shops haven't read it), every shop's replies with an **Answer** box (only that shop sees your
answer; it gets a bell item), and **Delete** to take the message back out of every portal. The
admin nav badge counts replies you haven't answered or marked seen. (The old **Messages** admin
page, the log of texts and emails sent, is now called **Sent log**.)

## Shop logins and passwords

At sign-up the shop picks its username: an **email address** or a **mobile number** (it still
gives a billing email for invoices). The login page takes either one. Passwords are 10+
characters, typed twice.

- **Change password:** Profile → Login & password (needs the current one). Other devices are
  logged out.
- **Reset (admin):** Admin → Shops → Password → **Reset with a temporary password**. The temporary
  password is shown on screen once; give it to the shop. They're logged out everywhere, and when
  they log in with it they must choose their own before they can use the portal.
- Forgot password: the login page tells shops to contact you, and you reset it as above.

## New shops and the service agreement

Sign-up shows the service agreement (`lib/agreement.ts`) and requires the "I approve the service
agreement" box; the server rejects sign-ups without it and stores the version, time and user.
New shops start as **Awaiting review**, hidden from drivers, and `ADMIN_EMAIL` gets a "New shop
to review" email (logged under Messages until Resend is set up). Approve them under Admin →
Shops. The database refuses to activate a shop that hasn't approved the agreement; shops that
signed up earlier see an approval box on their Overview. Change `AGREEMENT_VERSION` whenever the
wording changes. Have a lawyer review the wording before launch.

## Terms of Service (drivers and shops)

`/terms` holds both sets of terms (text in `lib/terms.ts`, version `TERMS_VERSION`). They say
Squeeze-In is scheduling software only and is not liable for bookings, the work or vehicles, and
that photos of vehicles (and, for shops, their premises and logo) may be used for marketing, with
licence plates and people blurred.

Next to each submit button is a notice ("By pressing … you agree…") and a **Read the terms**
button that opens them in place. Reading is optional; pressing the button is agreement:
- drivers: **Send request** (timed or drop-off), stored as `bookings.terms_version` / `terms_accepted_at`;
- shops: sign-up, approving the service agreement in the portal, and **Accept** on a request,
  stored as `shops.terms_version` / `terms_accepted_at` / `terms_accepted_by` (via `accept_shop_terms`).

Change `TERMS_VERSION` whenever the wording changes; shops then record the new version the next
time they accept a booking, and each new booking records the version the driver saw.

## Driver and shop tools

| Feature | Where | How it works |
|---|---|---|
| Reminder texts | automatic | Evening before (6–9:30pm) and ~2 hours before a timed booking, each with "Reply C to cancel" and the change/cancel link. Skipped if the shop confirmed under an hour ago. |
| Cancel / change | driver's status link, or reply **C** | `cancel_booking_by_driver`; the shop is texted/emailed and the time reopens. A cancelled booking hides the driver's contact again. |
| Suggest other times | Requests → "Decline or suggest another time" | Shop ticks up to 3 open times (`decline_booking_with_times`). The driver taps one on their link and it is booked as confirmed (`take_suggested_time`). |
| Car's ready | Bookings | `mark_booking_ready` texts the driver; their link shows a green "Your car is ready". |
| Updates with photos | Bookings → "Send the driver an update or photos" | Message, up to 6 photos (8 MB each, stored in Postgres), optional extra cost and "ask the driver to approve". The driver answers on their link; the shop gets a text/email. Photos are listed in Admin → Photos for marketing (blur plates and people first). |
| Call me first | booking form | `bookings.call_first`; shown to the shop with the phone number once accepted. |
| Waitlist | search with no results | Driver leaves a mobile number; checked every minute and texted once when an opening appears (`waitlist`). |
| Free now | shop Overview | Opens 1–4 hours from the next quarter hour, today. |
| Tire season alerts | home page, booking form, reply TIRES; Admin → Alerts | Drivers opt in themselves: the home-page form, an **unticked** box on the booking form, or replying TIRES to the invitation in their booking-confirmed text (sent only to drivers not already on the list). How each person opted in is kept (`season_alerts.consent_source`) as proof of consent. Agreeing to the terms never signs anyone up (CASL); you send the seasonal text from Admin → Alerts (at most once a week per person). STOP removes them. |
| Calendar feed | Profile → Bookings in your calendar | Private iCalendar link (`/api/calendar/<token>.ics`) of accepted bookings for Google, Outlook or iPhone. The owner can reset the link. |
| Running total | shop Overview | Completed visits this month × $4.99, with the 7-day payment note. |
| Google listing | Profile → Get booked from Google | Steps to add the shop's Squeeze-In link to its Google Business Profile. |
| Notification bell | every shop portal page; Profile → Alerts | New requests, driver texts, cancellations, approvals, suggested times taken and missed (expired) requests (`shop_notifications`). Checks every 15 s, shows the count in the tab title, refreshes the page lists, and plays a chime made in the browser (brighter for new requests) if **Turn on sound** is on for that device. Read state is per staff member. Titles never contain driver contact before acceptance. The owner picks which events also text the alert number (`shops.sms_events`); emails are unchanged. |
| Texts to the Squeeze-In number | Admin → Inbox; shop Bookings | Every incoming text is kept (`inbound_messages`), grouped by phone number, with the sender's bookings, and you can reply from the inbox. A text from a driver with a booking is linked to it and shown to that shop on the booking, and the shop is texted/emailed, **only once the shop has accepted** (RLS: `shop_can_read_inbound`). Before that, the Requests page only says that the driver has texted (`driver_text_count`). Everyone gets one automatic reply at most every 6 hours. Answers to the "how was your service?" text become feedback. |

Replying **C** and the inbox need the Twilio incoming-message webhook (see Railway variables). Without Twilio,
every text above is recorded in Admin → Messages instead of sent.

## Shop booking tools: cancel, move, done early, 10pm auto-complete

The Bookings page has **In the shop** (cars checked in), **Still to mark** (earlier days, if any),
**Today** and **Coming up** (grouped by day), then the last 60 days. Each booking card shows its
status, the driver with Call / Text buttons, and one main button for the next step:

- **Car's here: begin** checks the car in, up to 3 days before the booking (early drop-offs). The
  driver's page then says the shop has the car. A checked-in car can't be marked a no-show (undo the
  check-in under More options if it was a mistake).
- **Done: text the driver it's ready** marks it completed and texts the driver. It works any time
  for a checked-in car, or on the day of the booking.
- **No-show** appears once the time has passed and the car isn't checked in.

Everything else is under **More options**:

- **Cancel booking:** the shop gives a reason, which is texted to the driver (with the shop's phone
  and a link to find another time). Cancelled bookings aren't billed, and the shop stops seeing the
  driver's contact details (the privacy rule only shows contact for confirmed / completed / no-show).
- **Change the time**, two ways. **The driver asked for this** (called or came in): it changes
  right away and the driver is texted the new time (recorded as asked by phone). **Ask the driver
  first:** the shop picks a new date and time (for a drop-off, a new day; that day's
  drop-off window and pickup time are used). The driver gets a text and accepts or keeps their time
  on their booking page, or by replying **YES** / **NO**. Nothing changes until they accept; if they
  don't answer before either time arrives, the original stands. The shop sees "waiting for the
  driver" and can withdraw it. When accepted, reminders are re-sent for the new time.
- **Done (even early):** any time on the appointment day, **✓ Done: mark completed & text the
  driver** marks it completed and sends the "your car is ready" text. "Car's ready" alone also works
  any time that day.
- **10pm auto-complete:** from 10pm Halifax time, accepted bookings that started and weren't marked
  become **completed** (billed). Earlier days that were never marked are completed too. The shop gets
  a bell note and, for 3 days, a **Change to no-show** button on those bookings (`auto_complete_bookings`,
  `auto_completed_at`).

## Locations (no key needed)

- **Drivers** search by postal code or area (instant, built-in postal-area centres), by street
  address, or with **📍 Use my location** (the phone's position, rounded to about 100 m, passed as
  `near=lat,lng`).
- **Street addresses** (shops' and drivers') are looked up with OpenStreetMap's free Nominatim
  service, limited to Nova Scotia, queued at one request a second and cached for a week
  (`lib/geo.ts`). If it can't find an address, the postal-area centre is used.
- **Existing shops** placed only by postal area are retried in the background, one shop a minute,
  at most weekly each (`shops.location_source`, `location_checked_at`).
- **Shop pages** show an OpenStreetMap map and Google / Apple Maps directions buttons.
- `NOMINATIM_URL` (optional) points lookups at another Nominatim server.

## Job prices

Shops can add an optional pre-tax price to each job (`jobs.price_cents`), as a set price or a
starting price (`price_is_from`, shown as "From $…"). Prices show in search results, on the shop
page and on the booking form **with 14% Nova Scotia HST included** (a $79.99 price shows as "$91.19 incl. HST"; rate in `HST_RATE`, `lib/time.ts`); unpriced jobs say "Price on request". Search
can sort by **Lowest price** (unpriced shops last). The app takes no payment: drivers pay the shop.

## Drop-off appointments

Drivers can drop the car off in the morning and leave it for the day instead of booking a time.

- **Shop owner, Profile → Drop-off appointments:** cars per day (0 = off), the drop-off window
  (default 7:30–9:00am), a ready-for-pickup time (default 5pm), and which weekdays.
- **Drop-offs page (portal):** pick specific dates, one at a time or a range (optionally only
  certain weekdays), each with its own cars, drop-off window and pickup time. A date set here
  always wins over the weekly schedule: it can open a day the shop doesn't normally take drop-offs,
  change the times for one day, or **Close day**. **Use weekly** puts a date back on the weekly
  schedule. Shops that only want picked dates set weekly cars per day to 0. Staff can manage dates
  too (`dropoff_dates`, row-level security: own shop only). Drivers see the next drop-off days on
  the shop page, and search and booking show that date's times.
- **When the car is done**, even early in the day, the shop taps **Car's ready: text the driver** on
  the booking and the driver gets a text.
- **Jobs page:** each job is booked "at a set time" (default), "at a set time, or drop off for
  the day", or "drop off for the day only".
- **Drivers** see an orange **Drop-off** button in search and on the shop page (with "N left" when
  2 or fewer remain), pick the day, and send the request. A request expires after the usual 60
  minutes or when the drop-off window closes, whichever is first.
- Drop-offs don't use the timed bays. Each day takes up to the shop's car limit, counting accepted
  and still-waiting drop-off requests (`dropoff_spots_left`, `create_dropoff_request`).
- The shop sees a **DROP-OFF** tag. Driver contact stays hidden until the shop accepts, the same as
  timed bookings (same `booking_contacts` row-level security). A drop-off only needs a
  "completed / no-show" outcome after its drop-off window ends.

## Reliability rating (stars)

Each live shop gets 1.0–5.0 stars, computed in the database (`shop_ratings` view) from its own
bookings over the last 12 months: half from how often it accepts requests (vs. declining or
letting them expire), half from how often it keeps accepted appointments (completed, or a driver
no-show the driver doesn't dispute) vs. breaking them (left unmarked 2+ days, a no-show the driver
says was served, or "completed" when the driver says they weren't served). Driver no-shows don't
count against the shop. Until a shop has **10 completed visits** it shows **Pending rating** with
its progress. Drivers see stars on search results and shop pages and can sort by
"Most reliable"; shops see theirs on Overview; admins see it on Shops.

## Services and shop pages

- **Service types** (what drivers pick under "What do you need?") live in the `service_types` table,
  not a fixed list. A shop can suggest a new one on its Jobs page ("Not in the list? Add a new service
  type"); if a type with that name already exists (or is already waiting), that one is used. A new
  type waits for your approval: you're emailed (ADMIN_EMAIL), the Services menu shows a badge, and
  **Admin → Services → Waiting for your approval** lets you approve it (tidying the name) or
  decline it and move its jobs to an existing type. The shop gets a 🧰 bell note either way. Until
  then drivers can't search for it, but the job can still be booked from the shop's page. A shop
  can suggest up to 5 new types a day. **Admin → Services** lists every type with how many
  live shops offer it and who added it: add one, rename, reorder, hide it from drivers, or merge a
  duplicate into another type (its jobs and waiting drivers move over). "Other" can't be hidden.
- **Shop pages** (`/s/<slug>`, opened by tapping a shop in search): logo, rating, address and
  phone, website and Facebook / Instagram / TikTok buttons, an "about" blurb, day-by-day opening
  hours with "Open now" / "Closed now" in the shop's time zone, makes serviced, drop-off days, the
  map, booking, and services and prices grouped by type. Shops fill these in under Profile → Your
  shop page; links can be typed as `@handle` or a full link and are tidied into a proper https link.

## Scaling

- **Several app instances are fine.** Railway can run more than one replica: the every-minute
  jobs take a lease in the database (`job_leases`), so only one instance runs them each minute;
  sessions, caches and rate limits live in Postgres, not in memory.
- **Search** only works out open times for shops inside the search radius (a bounding box on the
  indexed shop location), not every shop in the country. With 3,000 shops across Canada a Halifax
  search took about 57 ms, against 1.8 s before.
- **Address lookups** are cached in the database (`geocode_cache`, 90 days; misses 1 day) and
  shared by every instance. They cover all of Canada, preferring places near where shops are
  listed (so "Windsor" means Windsor NS while every shop is in Nova Scotia). Postal codes outside
  the built-in Halifax list are looked up too.
- **Booking photos** are shrunk to 1600px JPEG before they're stored (and their metadata, such as
  GPS, is removed). Logos are 600px. Both are still stored in Postgres; at large volume, move them
  to object storage.
- **Province** is set from the postal code at sign-up and on profile changes.
- **Time zones.** Each shop has a time zone (`shops.time_zone`), set from its province when it
  signs up or changes its postal code; Admin → Shops → **Change time zone** sets it for places that
  differ from their province's usual zone (NW Ontario, Labrador, Creston BC, Lloydminster and so
  on). Open times, "today", the 10pm auto-complete, reminder hours (6–9:30pm the evening before,
  not before 7am), texts, emails, calendar feeds, invoices and billing months all use the shop's
  zone. Search uses the time zone of the nearest shop for "today". Your own clock (which month's
  invoices are final, featured periods, admin times) stays Halifax time; admin pages add the zone
  (e.g. "PST") after another shop's appointment times.
- **Sales tax by province** (`lib/tax.ts`): drivers see prices with their shop's province's tax:
  HST (NS 14%, NB/NL/PE 15%, ON 13%), GST + PST (BC 12%, MB 12%, SK 11%), GST + QST (QC 14.975%)
  or GST (AB and the territories, 5%). Your invoices to shops (once `HST_NUMBER` is set) add the
  GST/HST for the shop's province: the HST rate in HST provinces, 5% GST elsewhere. No card fee is
  added for Quebec shops (surcharges aren't allowed there). Check the rates with your accountant;
  they're in one table.
- **Still to do before Quebec:** a French version (Bill 96). Admin → Shops warns on Quebec shops.

## Troubleshooting

`/api/health?details=1` shows which part is failing (database login, roles, migrations, admin
login, settings present yes/no) and the deployed commit. It never shows secret values.

## Monthly reports (for billing shops yourself)

Admin → **Monthly reports** shows, per shop for any month: completed bookings and the amount at
$4.99 each, no-shows, no-shows the driver disputes, past bookings the shop hasn't marked yet,
declined, expired and total requests. Two CSV downloads: shop totals (one row per shop plus a
total) and a booking list (one row per completed or no-show booking, no driver contact details).
Shops see their own monthly totals under **Monthly totals** in the portal.
Approved featured placements are added to the shop's row (Featured and Total columns, also in
the CSV) and to the shop's own Monthly totals.

## Invoices, payment methods and logos

**Payment method.** At sign-up each shop picks how it pays the monthly invoice: **Interac
e-Transfer** to info@drivexcanada.com (marked recommended, no fee, pre-selected) or **credit card**
(3% fee added to the invoice). Shops that joined before this are asked on their Overview. After
that, the shop can only *ask* to switch (Monthly totals → "Ask to switch…"); you get an email and
the request waits at the top of Admin → Shops with **Approve** / **Decline**. You can also set a
shop's method directly there. The shop is told either way (bell and email).

**Invoices.** Each month's invoice is a PDF the shop downloads from **Monthly totals** (the current
month is marked DRAFT). It's dated the 1st of the next month, due in 7 days, numbered
`SQ-YYYYMM-XXXXXX`, and lists completed bookings at $4.99, any featured placement, HST (only if
`HST_NUMBER` is set), the 3% card fee for card payers, and how to pay. You can open any shop's
invoice from Admin → Shops or Admin → Monthly reports (PDF column). The reports page and CSV also
show each shop's method, HST, card fee and total due.

**Marking invoices paid.** Admin → **Invoices** lists every finished invoice not marked paid
(oldest first, overdue in red; the nav badge counts overdue ones), with the total outstanding.
**Mark paid** records the date, amount (filled in with the amount due), how (e-Transfer, card or
other) and an optional note such as the e-Transfer reference. Below that, any month's invoices
for every shop, with **Mark unpaid** to undo. Shops see Paid / Unpaid / Overdue on each month of
their Monthly totals, and a paid invoice's PDF gets a PAID stamp. Demo shops are left out of the
unpaid list.

**Card payments.** No card details are taken by this app. Charge card shops in Square: send a
Square invoice or payment link; when the shop pays it they can save the card on file in Square,
and you charge that card each month from the Square Dashboard.

**Logos.** The shop owner uploads one on Profile → Logo, or you do it from Admin → Shops → Logo.
JPEG, PNG or WebP up to 8 MB; it's shrunk to 600px PNG (transparency kept). It shows on the shop
page, in search results and on the shop's invoices. A pending shop's logo isn't public.

## Featured shops

Shops request a feature in the portal under **Get featured** (owner only, active shops only):
**full month $79.99** (1st to the end) or **second half $49.99** (15th to the end), for this month
or any of the next three. No proration: a full month approved on the 6th is still $79.99; the full
month of the current month can only be requested until the 14th, after that only the second half.
At most **5 approved per month** (both kinds count), enforced in the database
(`request_featured`, `admin_decide_featured`); the price is set by the database, not the browser.

You approve or decline under Admin → **Featured** (a badge shows waiting requests; you also get an
email at `ADMIN_EMAIL`). The shop gets a bell notification and an email. Once approved, the charge
is on that month's report automatically; **Cancel** takes it off again.

While a feature is running (from the period start, or the approval day if later, to the end of the
month) the shop is shown first in search results within 40 km, in every sort, with a
**★ Featured** label and an orange border. On a day it has no openings it is still listed at the
top with a link to its page. The label is always shown, so drivers can tell it is paid placement.

## Demo data

Four demo shops ("(demo)" in the name, made-up addresses, 555-01xx numbers) with jobs, weekly open
time and bookings in every state (this month and last), plus a no-show dispute. The shop login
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
| `app_service` | cron jobs, Twilio webhook, booking form submit, login | bypassed: server-side code only |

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
| Booking creation is server-only | `create_booking_request` and `expire_pending_bookings` can only be called as `app_service`, from route handlers and cron jobs. `admin_monthly_report` refuses anyone who isn't an admin. |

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
| Shop monthly totals | the shop's own `bookings` rows (RLS) |
| Admin monthly report | `admin_monthly_report(month)` |
| Cron, every 5 min | `expire_pending_bookings()`: returns the IDs to text |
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
- **`admins`** table for the admin role, and **`users`** (email, bcrypt `password_hash`) for shop
  and admin logins. Drivers have no accounts. The password hash is readable only as `app_service`.
- **No invoices table.** The handover's monthly invoices, e-transfer and Stripe payments were
  removed (migration `20261205020000`): the owner bills shops directly. The report counts by
  appointment date with current statuses, so a booking marked completed after the month ends
  still shows in its appointment's month; check "Not marked" before billing.
- The $4.99 rate is `private.booking_rate_cents()` (in cents).

## Branding

Brand black `#141414`, safety orange `#FF5A1F`, white, steel grey `#B3ACA5` (Tailwind tokens
`ink`, `brand`, `steel` in `app/globals.css`). Headings use Anton (uppercase), body text Open Sans,
both self-hosted via `@fontsource`. Primary buttons are orange with black text (passes contrast).
Logo files are in `public/brand/`; `app/icon.png`, `apple-icon.png` and `opengraph-image.png`
give the browser tab icon, home-screen icon and link previews. Shops get a "Book us on
Squeeze-In" badge with copy-paste website code on their Profile page.

## Layout

```
app/                       pages: public site, /shop portal, /admin, /api (health, cron, Twilio)
lib/db.ts                  withRole(): the only way app code queries the database
lib/auth.ts                login, sessions
lib/notify.ts, messaging.ts  texts and emails (sent, or logged without a provider)
lib/jobs.ts, startup.ts    scheduled jobs, admin bootstrap, demo loading
lib/reports.ts             monthly report and CSV export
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
- HST: not handled in the app; add it on your own invoices to shops if registered.
