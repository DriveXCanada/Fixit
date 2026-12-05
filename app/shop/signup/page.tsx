import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ActionForm } from '@/components/action-form';
import { ProfileFields } from '@/components/profile-fields';
import { getCurrentUser, MIN_PASSWORD_LENGTH } from '@/lib/auth';
import { signUp } from '../actions';

export const metadata = { title: 'Shop sign-up · Squeeze-In' };

export default async function SignUpPage() {
  if (await getCurrentUser()) redirect('/shop');
  return (
    <main className="mx-auto max-w-lg px-6 py-12">
      <p className="text-sm font-semibold uppercase tracking-wide text-slate-500">Squeeze-In for shops</p>
      <h1 className="mt-1 text-2xl font-bold">List your shop</h1>
      <p className="mt-2 mb-6 text-slate-600">
        Free to join. You pay $4.99 only for each booking you mark completed, billed monthly.
      </p>
      <ActionForm action={signUp} submitLabel="Create account" pendingLabel="Creating account…">
        <fieldset className="space-y-4">
          <legend className="mb-2 text-lg font-semibold">Your login</legend>
          <label className="block">
            <span className="label">Email</span>
            <input className="input" name="email" type="email" autoComplete="email" required />
          </label>
          <label className="block">
            <span className="label">Password</span>
            <input className="input" name="password" type="password" autoComplete="new-password"
                   minLength={MIN_PASSWORD_LENGTH} maxLength={72} required />
            <span className="hint">At least {MIN_PASSWORD_LENGTH} characters.</span>
          </label>
        </fieldset>
        <fieldset className="space-y-4 pt-2">
          <legend className="mb-2 text-lg font-semibold">Your shop</legend>
          <ProfileFields />
        </fieldset>
      </ActionForm>
      <p className="mt-6 text-sm text-slate-600">
        Already listed? <Link className="font-semibold underline" href="/shop/login">Log in</Link>
      </p>
    </main>
  );
}
