import { ActionForm } from '@/components/action-form';
import { ProfileFields } from '@/components/profile-fields';
import { getPortalContext } from '@/lib/shop';
import { updateProfile } from '../../actions';

export const metadata = { title: 'Profile · Squeeze-In' };

export default async function ProfilePage() {
  const { shop } = await getPortalContext();
  if (!shop) return null;
  const isOwner = shop.role === 'owner';

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Shop profile</h1>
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
    </div>
  );
}
