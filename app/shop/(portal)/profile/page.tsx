import { ActionForm } from '@/components/action-form';
import { ProfileFields } from '@/components/profile-fields';
import { ShopPageFields } from '@/components/shop-page-fields';
import { LogoUpload } from '@/components/logo-upload';
import { NewPasswordFields } from '@/components/login-fields';
import { appUrl } from '@/lib/config';
import { getPortalContext } from '@/lib/shop';
import { dropoffText, WEEKDAYS, weekdaysText } from '@/lib/time';
import { formatPhone } from '@/lib/format';
import { changePassword, removeLogo, resetCalendarLink, updateDropoff, updateProfile, updateShopPage, updateTextAlerts, uploadLogo } from '../../actions';

export const metadata = { title: 'Profile · Squeeze-In' };

export default async function ProfilePage() {
  const { user, shop } = await getPortalContext();
  if (!shop) return null;
  const isOwner = shop.role === 'owner';

  return (
    <div className="space-y-4">
      <h1 className="text-3xl">Shop profile</h1>
      {!isOwner && <p className="text-sm text-slate-600">Only the shop owner can change the profile.</p>}
      <div className="card">
        {isOwner ? (
          <ActionForm action={updateProfile} submitLabel="Save profile">
            <ProfileFields shop={shop} />
          </ActionForm>
        ) : (
          <div className="space-y-4"><ProfileFields shop={shop} disabled /></div>
        )}
      </div>

      <section id="page" className="card space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">Your shop page</h2>
        <p className="text-sm text-slate-600">
          What drivers see when they tap your shop: <a className="underline" href={`/s/${shop.slug}`} target="_blank">view your page</a>.
          Your services and prices come from <a className="underline" href="/shop/jobs">Jobs</a>.
        </p>
        {isOwner ? (
          <ActionForm action={updateShopPage} submitLabel="Save shop page" className="space-y-4">
            <ShopPageFields about={shop.about} links={shop} hours={shop.opening_hours ?? {}} />
          </ActionForm>
        ) : (
          <ShopPageFields about={shop.about} links={shop} hours={shop.opening_hours ?? {}} disabled />
        )}
      </section>

      <section id="password" className="card space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">Login &amp; password</h2>
        <p className="text-sm text-slate-600">
          You log in with <strong>{user.email ?? formatPhone(user.phone)}</strong>. To change that, contact Squeeze-In.
        </p>
        <ActionForm action={changePassword} submitLabel="Change password" pendingLabel="Saving…" resetOnSuccess className="space-y-3">
          <label className="block">
            <span className="label">Current password</span>
            <input className="input" name="current" type="password" autoComplete="current-password" required />
          </label>
          <NewPasswordFields label="New password" />
        </ActionForm>
      </section>

      <section id="logo" className="card space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">Logo</h2>
        <p className="text-sm text-slate-600">Shown on your listing, in search results and on your monthly invoices.</p>
        <LogoUpload shopId={shop.id} updatedAt={shop.logo_updated_at} name={shop.name} upload={uploadLogo} remove={removeLogo} disabled={!isOwner} />
      </section>

      <section id="alerts" className="card space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">Alerts</h2>
        <p className="text-sm text-slate-600">
          Everything shows in the 🔔 bell at the top of the portal. Open it and tap <strong>Turn on sound</strong> for a chime
          on this computer or tablet; it plays while the portal is open, even in a background tab.
        </p>
        <p className="text-sm text-slate-600">
          {shop.notify_sms_phone
            ? <>Also text <strong>{formatPhone(shop.notify_sms_phone)}</strong> for:</>
            : <>Add a mobile number for texts in the profile above, then choose what to be texted about:</>}
          {' '}(emails to {shop.billing_email} don&apos;t change.)
        </p>
        <ActionForm action={updateTextAlerts} submitLabel="Save alerts" className="space-y-3">
          <fieldset disabled={!isOwner} className="grid gap-2 sm:grid-cols-2">
            {([
              ['request', 'New booking requests'],
              ['driver_text', 'A driver texts about a booking'],
              ['cancelled', 'A driver cancels'],
              ['answered', 'A driver answers an update (approve / no)'],
              ['suggested', 'A driver takes a time you suggested'],
              ['expired', "A request expired before it was answered"],
            ] as const).map(([v, label]) => (
              <label key={v} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="events" value={v} defaultChecked={shop.sms_events.includes(v)} className="h-4 w-4" />
                {label}
              </label>
            ))}
          </fieldset>
        </ActionForm>
      </section>

      <section id="dropoff" className="card space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">Drop-off appointments</h2>
        <p className="text-sm text-slate-600">
          Let drivers drop their car off in the morning and leave it for the day. Drop-offs don&rsquo;t use your
          timed blocks: you choose how many cars a day you&rsquo;ll take, and drivers book a day instead of a time.
          Then, on the Jobs page, choose which jobs can be booked as a drop-off. To pick specific dates (or close a
          day, or change the times for one day), use <a className="underline" href="/shop/dropoffs">Drop-offs</a>.
        </p>
        <p className="text-sm font-semibold">
          {shop.dropoff_capacity > 0
            ? `On: up to ${shop.dropoff_capacity} car${shop.dropoff_capacity === 1 ? '' : 's'} a day, ${weekdaysText(shop.dropoff_days)}. ${dropoffText(shop.dropoff_from, shop.dropoff_until, shop.dropoff_ready_by)}.`
            : 'Off: drivers can only book timed appointments.'}
        </p>
        {isOwner && (
          <ActionForm action={updateDropoff} submitLabel="Save drop-off settings" variant="secondary">
            <div className="grid gap-3 sm:grid-cols-4">
              <label className="block">
                <span className="label">Cars per day</span>
                <input className="input" name="dropoff_capacity" type="number" min={0} max={50}
                       defaultValue={shop.dropoff_capacity} />
                <span className="hint">0 turns drop-offs off</span>
              </label>
              <label className="block">
                <span className="label">Drop off from</span>
                <input className="input" name="dropoff_from" type="time" defaultValue={shop.dropoff_from.slice(0, 5)} required />
              </label>
              <label className="block">
                <span className="label">Drop off until</span>
                <input className="input" name="dropoff_until" type="time" defaultValue={shop.dropoff_until.slice(0, 5)} required />
              </label>
              <label className="block">
                <span className="label">Ready for pickup by</span>
                <input className="input" name="dropoff_ready_by" type="time" defaultValue={shop.dropoff_ready_by.slice(0, 5)} required />
              </label>
            </div>
            <fieldset>
              <legend className="label">Days you take drop-offs</legend>
              <div className="flex flex-wrap gap-3">
                {WEEKDAYS.map((label, i) => (
                  <label key={label} className="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" name="dropoff_days" value={i + 1} className="h-4 w-4"
                           defaultChecked={shop.dropoff_days.includes(i + 1)} />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          </ActionForm>
        )}
      </section>

      <section id="calendar" className="card space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">Bookings in your calendar</h2>
        <p className="text-sm text-slate-600">
          Add this private link to Google Calendar, Outlook or your phone&apos;s calendar, and every booking you accept
          shows up there automatically (calendars refresh every few hours). Keep it private: it shows drivers&apos; names and phones.
        </p>
        <label className="block">
          <span className="label">Your calendar link</span>
          <input readOnly className="input font-mono text-xs" value={`${appUrl()}/api/calendar/${shop.calendar_token}.ics`} />
        </label>
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
          <li><strong>Google Calendar</strong> (on a computer): Other calendars → + → From URL → paste the link.</li>
          <li><strong>iPhone</strong>: Settings → Calendar → Accounts → Add Account → Other → Add Subscribed Calendar.</li>
          <li><strong>Outlook</strong>: Add calendar → Subscribe from web.</li>
        </ul>
        {isOwner && (
          <ActionForm action={resetCalendarLink} submitLabel="Make a new link (stops the old one)" pendingLabel="Resetting…" variant="secondary" />
        )}
      </section>

      <section id="google" className="card space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">Get booked from Google</h2>
        <p className="text-sm text-slate-600">
          Most drivers find shops on Google. Put your Squeeze-In link on your Google Business Profile so they can book from there:
        </p>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
          <li>Search Google for your shop name while signed in to the Google account that manages it, or open <span className="font-medium">business.google.com</span>.</li>
          <li>Choose <strong>Edit profile</strong> → <strong>Contact</strong> (or <strong>Bookings</strong>, if Google shows it for your shop).</li>
          <li>Add your booking link: <span className="break-all font-mono text-xs">{appUrl()}/s/{shop.slug}</span>. You can also set it as your <strong>Appointment link</strong>.</li>
          <li>Save. Google can take a few days to show it.</li>
        </ol>
        <p className="text-xs text-slate-500">Tip: also post the badge below on your website and Facebook page.</p>
      </section>

      <section className="card space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">Your &ldquo;Book us on Squeeze-In&rdquo; badge</h2>
        <p className="text-sm text-slate-600">
          Put this on your website, Facebook page or email signature. It links drivers straight to your booking page
          {shop.status !== 'active' && ' (it works once your shop is live)'}.
        </p>
        <a href={`/s/${shop.slug}`} className="inline-block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/book-us-on-squeeze-in-small.png" width={260} height={96} alt="Book us on Squeeze-In" />
        </a>
        <label className="block">
          <span className="label">Website code (copy and paste)</span>
          <textarea readOnly rows={3} className="input font-mono text-xs"
                    value={`<a href="${appUrl()}/s/${shop.slug}"><img src="${appUrl()}/brand/book-us-on-squeeze-in-small.png" width="260" alt="Book us on Squeeze-In"></a>`} />
        </label>
        <p className="text-sm">
          Your booking link: <a className="font-semibold underline" href={`/s/${shop.slug}`}>{appUrl()}/s/{shop.slug}</a> ·{' '}
          <a className="underline" href="/brand/book-us-on-squeeze-in.png" download>Download large badge</a>
        </p>
      </section>
    </div>
  );
}
