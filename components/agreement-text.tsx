import { AGREEMENT_SECTIONS, AGREEMENT_TITLE, AGREEMENT_VERSION } from '@/lib/agreement';

export function AgreementText({ boxed = false }: { boxed?: boolean }) {
  return (
    <div className={boxed ? 'max-h-72 overflow-y-auto rounded-lg border border-slate-300 bg-slate-50 p-4 text-sm' : 'text-sm'}
         tabIndex={boxed ? 0 : undefined} aria-label={boxed ? AGREEMENT_TITLE : undefined}>
      <h3 className="font-bold">{AGREEMENT_TITLE}</h3>
      <p className="mb-3 text-xs text-slate-500">Version {AGREEMENT_VERSION}</p>
      {AGREEMENT_SECTIONS.map((s) => (
        <section key={s.heading} className="mb-3">
          <h4 className="font-semibold">{s.heading}</h4>
          {s.body.map((p, i) => <p key={i} className="mt-1 text-slate-700">{p}</p>)}
        </section>
      ))}
    </div>
  );
}
