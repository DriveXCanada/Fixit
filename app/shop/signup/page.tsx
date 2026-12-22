import Link from 'next/link';
import { BrandMark, Wordmark } from '@/components/brand';
import { redirect } from 'next/navigation';
import { ActionForm } from '@/components/action-form';
import { ProfileFields } from '@/components/profile-fields';
import { PaymentMethodChoice } from '@/components/payment-method-choice';
import { AgreementText } from '@/components/agreement-text';
import { TermsNotice } from '@/components/terms';
import { getCurrentUser, MIN_PASSWORD_LENGTH } from '@/lib/auth';
import { signUp } from '../actions';

export const metadata = { title: 'Shop sign-up · Squeeze-In' };

export default async function SignUpPage() {
  if (await getCurrentUser()) redirect('/shop');
  return (
    <main className="mx-auto max-w-lg px-6 py-12">
      <Link href="/" className="mb-6 inline-flex items-center gap-2.5" aria-label="Squeeze-In home">
        <BrandMark size={36} />
        <Wordmark light={false} className="text-2xl" />
      </Link>
      <p className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-600">For shops</p>
      <h1 className="mt-1 text-3xl">List your shop</h1>
      <p className="mt-2 mb-6 text-slate-600">
        Free to join. You pay $4.99 only for each completed booking, invoiced monthly and due within 7 days.
        New shops are reviewed before they go live.
      </p>
      <ActionForm action={signUp} submitLabel="Approve agreement & submit for review" pendingLabel="Creating account…">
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
        <fieldset className="space-y-3 pt-2">
          <legend className="mb-2 text-lg font-semibold">How you&apos;ll pay your monthly invoice</legend>
          <PaymentMethodChoice />
          <p className="hint">This stays your payment method unless you ask us to change it.</p>
        </fieldset>
        <fieldset className="space-y-3 pt-2">
          <legend className="mb-2 text-lg font-semibold">Service agreement</legend>
          <AgreementText boxed />
          <label className="flex items-start gap-3 rounded-lg border border-slate-300 p-3">
            <input type="checkbox" name="agree" value="yes" required className="mt-1 h-5 w-5" />
            <span className="text-sm">
              <strong>I approve the service agreement.</strong> I have authority to bind this shop, I agree to deal fairly
              and honestly with drivers and Squeeze-In, and I agree to the fees and payment terms, including payment
              within 7 days of each invoice date.
            </span>
          </label>
        </fieldset>
        <TermsNotice who="shop" action="Approve agreement & submit for review" />
      </ActionForm>
      <p className="mt-6 text-sm text-slate-600">
        Already listed? <Link className="font-semibold underline" href="/shop/login">Log in</Link>
      </p>
    </main>
  );
}
