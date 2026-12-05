import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ActionForm } from '@/components/action-form';
import { getCurrentUser } from '@/lib/auth';
import { logIn } from '../actions';

export const metadata = { title: 'Shop login · Squeeze-In' };

export default async function LoginPage() {
  if (await getCurrentUser()) redirect('/shop');
  return (
    <main className="mx-auto max-w-sm px-6 py-12">
      <p className="text-sm font-semibold uppercase tracking-wide text-slate-500">Squeeze-In for shops</p>
      <h1 className="mt-1 mb-6 text-2xl font-bold">Log in</h1>
      <ActionForm action={logIn} submitLabel="Log in" pendingLabel="Logging in…">
        <label className="block">
          <span className="label">Email</span>
          <input className="input" name="email" type="email" autoComplete="email" required />
        </label>
        <label className="block">
          <span className="label">Password</span>
          <input className="input" name="password" type="password" autoComplete="current-password" required />
        </label>
      </ActionForm>
      <p className="mt-6 text-sm text-slate-600">
        New shop? <Link className="font-semibold underline" href="/shop/signup">Create an account</Link>
      </p>
    </main>
  );
}
