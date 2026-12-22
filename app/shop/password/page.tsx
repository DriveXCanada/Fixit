import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ActionForm } from '@/components/action-form';
import { BrandMark, Wordmark } from '@/components/brand';
import { NewPasswordFields } from '@/components/login-fields';
import { getCurrentUser } from '@/lib/auth';
import { setNewPassword } from '../actions';

export const metadata = { title: 'Choose a new password · Squeeze-In' };

/** Shown after logging in with a temporary password from Squeeze-In. */
export default async function NewPasswordPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/shop/login');
  if (!user.must_change_password) redirect('/shop');
  return (
    <main className="mx-auto max-w-md px-6 py-12">
      <Link href="/" className="mb-6 inline-flex items-center gap-2.5" aria-label="Squeeze-In home">
        <BrandMark size={36} />
        <Wordmark light={false} className="text-2xl" />
      </Link>
      <h1 className="mt-1 text-3xl">Choose a new password</h1>
      <p className="mt-2 mb-6 text-slate-600">You logged in with a temporary password. Pick your own to continue.</p>
      <ActionForm action={setNewPassword} submitLabel="Save and continue" pendingLabel="Saving…">
        <NewPasswordFields label="New password" />
      </ActionForm>
    </main>
  );
}
