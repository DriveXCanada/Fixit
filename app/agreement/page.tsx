import { AgreementText } from '@/components/agreement-text';
import { SiteHeader } from '@/components/site-header';
import { AGREEMENT_TITLE } from '@/lib/agreement';

export const metadata = { title: `${AGREEMENT_TITLE} · Squeeze-In` };

export default function AgreementPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-2xl px-6 py-10">
        <AgreementText />
      </main>
    </>
  );
}
