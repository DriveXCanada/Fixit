import Link from 'next/link';
import {
  DRIVER_TERMS, DRIVER_TERMS_TITLE, SHOP_TERMS, SHOP_TERMS_TITLE, TERMS_VERSION,
} from '@/lib/terms';

type Who = 'driver' | 'shop';

export function TermsText({ who }: { who: Who }) {
  const [title, sections] = who === 'driver' ? [DRIVER_TERMS_TITLE, DRIVER_TERMS] : [SHOP_TERMS_TITLE, SHOP_TERMS];
  return (
    <div className="text-sm">
      <h3 className="font-bold">{title}</h3>
      <p className="mb-3 text-xs text-slate-500">Version {TERMS_VERSION}</p>
      {sections.map((s) => (
        <section key={s.heading} className="mb-3">
          <h4 className="font-semibold">{s.heading}</h4>
          {s.body.map((p, i) => <p key={i} className="mt-1 text-slate-700">{p}</p>)}
        </section>
      ))}
    </div>
  );
}

/**
 * Notice shown right above a submit button: pressing the button means agreeing.
 * The terms open in place with the button; reading them is optional.
 */
export function TermsNotice({ who, action }: { who: Who; action: string }) {
  return (
    <div className="terms-notice text-sm text-slate-700">
      <p>
        By pressing <strong>{action}</strong>, you agree to the Squeeze-In{' '}
        {who === 'driver' ? 'Terms of Service' : 'Terms of Service for Shops'}, including that Squeeze-In is
        scheduling software only and is not liable for the booking or the work, and that photos of
        {who === 'driver' ? ' your vehicle' : ' vehicles and your shop'} may be used for marketing.
      </p>
      <details className="mt-2 group">
        <summary className="btn btn-secondary inline-flex cursor-pointer list-none px-3 py-1.5 text-sm [&::-webkit-details-marker]:hidden">
          <span className="group-open:hidden">Read the terms</span>
          <span className="hidden group-open:inline">Hide the terms</span>
        </summary>
        <div className="mt-2 max-h-72 overflow-y-auto rounded-lg border border-slate-300 bg-slate-50 p-4" tabIndex={0}>
          <TermsText who={who} />
          <p className="text-xs">
            <Link className="underline" href={`/terms#${who === 'driver' ? 'drivers' : 'shops'}`} target="_blank">
              Open in a new tab
            </Link>
          </p>
        </div>
      </details>
    </div>
  );
}
