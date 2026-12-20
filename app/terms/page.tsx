import { SiteHeader } from '@/components/site-header';
import { TermsText } from '@/components/terms';

export const metadata = { title: 'Terms of Service · Squeeze-In' };

export default function TermsPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-2xl space-y-10 px-6 py-10">
        <h1 className="text-3xl">Terms of Service</h1>
        <p className="text-sm text-slate-600">
          <a className="underline" href="#drivers">For drivers</a> · <a className="underline" href="#shops">For shops</a>
        </p>
        <section id="drivers" className="scroll-mt-6"><TermsText who="driver" /></section>
        <section id="shops" className="scroll-mt-6"><TermsText who="shop" /></section>
      </main>
    </>
  );
}
