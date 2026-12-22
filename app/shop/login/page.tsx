import Link from 'next/link';
import { BrandMark, Wordmark } from '@/components/brand';
import { redirect } from 'next/navigation';
import { ActionForm } from '@/components/action-form';
import { getCurrentUser } from '@/lib/auth';
import { demoShopLogins } from '@/lib/demo';
import { PAYMENT_EMAIL } from '@/lib/billing';
import { demoLogIn, logIn } from '../actions';

export const metadata = { title: 'Shop login · Squeeze-In' };

export default async function LoginPage() {
  if (await getCurrentUser()) redirect('/shop');
  // The demo buttons are a nice-to-have: never let them take the login page down.
  const demos = await demoShopLogins().catch((err) => {
    console.error('demo logins unavailable', err);
    return [];
  });
  return (
    <main className="mx-auto max-w-sm px-6 py-12">
      <Link href="/" className="mb-6 inline-flex items-center gap-2.5" aria-label="Squeeze-In home">
        <BrandMark size={36} />
        <Wordmark light={false} className="text-2xl" />
      </Link>
      <p className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-600">For shops</p>
      <h1 className="mt-1 mb-6 text-3xl">Log in</h1>
      <ActionForm action={logIn} submitLabel="Log in" pendingLabel="Logging in…">
        <label className="block">
          <span className="label">Email or mobile number</span>
          <input className="input" name="login" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} required />
        </label>
        <label className="block">
          <span className="label">Password</span>
          <input className="input" name="password" type="password" autoComplete="current-password" required />
        </label>
      </ActionForm>
      {demos.length > 0 && (
        <section className="mt-8 rounded-lg border border-dashed border-slate-300 p-4">
          <h2 className="font-semibold">Try a demo shop</h2>
          <p className="mb-3 text-sm text-slate-600">One click, no password. Demo shops hold made-up data only.</p>
          <div className="space-y-2">
            {demos.map((d) => (
              <ActionForm key={d.email} action={demoLogIn.bind(null, d.email.split('.demo@')[0])}
                          submitLabel={d.name.replace(' (demo)', '')} pendingLabel="Opening…"
                          variant="secondary" className="[&>button]:w-full" />
            ))}
          </div>
        </section>
      )}
      <p className="mt-4 text-sm text-slate-600">
        Forgot your password? Email {PAYMENT_EMAIL} or call us and we&apos;ll give you a temporary one.
      </p>
      <p className="mt-2 text-sm text-slate-600">
        New shop? <Link className="font-semibold underline" href="/shop/signup">Create an account</Link>
      </p>
    </main>
  );
}
