export const BOOKING_STATUS: Record<string, [string, string]> = {
  pending: ['Pending', 'bg-amber-100 text-amber-800'],
  confirmed: ['Confirmed', 'bg-blue-100 text-blue-800'],
  completed: ['Completed', 'bg-green-100 text-green-800'],
  no_show: ['No-show', 'bg-red-100 text-red-800'],
  declined: ['Declined', 'bg-slate-100 text-slate-700'],
  expired: ['Expired', 'bg-slate-100 text-slate-700'],
  cancelled: ['Cancelled', 'bg-slate-100 text-slate-700'],
};

export function Pill({ status, map = BOOKING_STATUS }: { status: string; map?: Record<string, [string, string]> }) {
  const [label, cls] = map[status] ?? [status, 'bg-slate-100 text-slate-700'];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}>{label}</span>;
}

export const SHOP_STATUS: Record<string, [string, string]> = {
  pending: ['Awaiting review', 'bg-amber-100 text-amber-800'],
  active: ['Active', 'bg-green-100 text-green-800'],
  paused: ['Paused', 'bg-red-100 text-red-800'],
};

export const INVOICE_STATUS: Record<string, [string, string]> = {
  draft: ['Draft', 'bg-slate-100 text-slate-700'],
  sent: ['Sent', 'bg-amber-100 text-amber-800'],
  paid: ['Paid', 'bg-green-100 text-green-800'],
  overdue: ['Overdue', 'bg-red-100 text-red-800'],
};
