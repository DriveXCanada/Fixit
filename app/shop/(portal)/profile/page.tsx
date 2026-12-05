import { ActionForm } from '@/components/action-form';
import { ProfileFields } from '@/components/profile-fields';
import { appUrl } from '@/lib/config';
import { getPortalContext } from '@/lib/shop';
import { updateProfile } from '../../actions';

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
