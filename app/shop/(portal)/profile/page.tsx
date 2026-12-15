import { ActionForm } from '@/components/action-form';
import { ProfileFields } from '@/components/profile-fields';
import { appUrl } from '@/lib/config';
import { getPortalContext } from '@/lib/shop';
import { dropoffText, WEEKDAYS, weekdaysText } from '@/lib/time';
import { updateDropoff, updateProfile } from '../../actions';

export const metadata = { title: 'Profile · Squeeze-In' };

export default async function ProfilePage() {
  const { shop } = await getPortalContext();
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

      <section id="dropoff" className="card space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">Drop-off appointments</h2>
        <p className="text-sm text-slate-600">
          Let drivers drop their car off in the morning and leave it for the day. Drop-offs don&rsquo;t use your
          timed blocks: you choose how many cars a day you&rsquo;ll take, and drivers book a day instead of a time.
          Then, on the Jobs page, choose which jobs can be booked as a drop-off.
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
