import { PAID_METHOD_NAME, type InvoicePayment, type InvoiceStatus } from '@/lib/billing';
import { formatDay } from '@/lib/time';

const day = (ymd: string) => formatDay(`${ymd}T12:00:00Z`);

export function InvoiceStatusPill({ s, paid }: { s: InvoiceStatus; paid?: InvoicePayment | null }) {
  const [text, cls] =
    s.kind === 'paid' ? [`✓ Paid ${day(s.paid_on)}${paid ? ` · ${PAID_METHOD_NAME[paid.method]}` : ''}`, 'bg-green-100 text-green-800']
    : s.kind === 'overdue' ? [`Overdue · was due ${day(s.due)}`, 'bg-red-100 text-red-800']
    : s.kind === 'due' ? [`Unpaid · due ${day(s.due)}`, 'bg-amber-100 text-amber-800']
    : s.kind === 'nothing' ? ['Nothing owed', 'bg-slate-100 text-slate-600']
    : ['Month in progress', 'bg-slate-100 text-slate-600'];
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}>{text}</span>;
}
