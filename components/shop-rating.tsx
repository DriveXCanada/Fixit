import type { ShopRating } from '@/lib/public-data';

const pct = (v: string | null) => (v == null ? null : `${Math.round(Number(v) * 100)}%`);

function Stars({ value }: { value: number }) {
  // Five stars, filled to the rating (e.g. 4.5 → four and a half).
  return (
    <span className="relative inline-block leading-none" aria-hidden>
      <span className="text-slate-300">★★★★★</span>
      <span className="absolute inset-0 overflow-hidden whitespace-nowrap text-amber-500" style={{ width: `${(value / 5) * 100}%` }}>
        ★★★★★
      </span>
    </span>
  );
}

/** Compact rating line for lists; `detail` adds what it is based on. */
export function ShopRatingBadge({ r, detail = false }: { r?: ShopRating; detail?: boolean }) {
  if (!r) return null;
  if (r.stars == null) {
    return (
      <p className="text-sm text-slate-600">
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">Pending rating</span>{' '}
        {r.completed_visits} of {r.visits_needed} visits so far
        {detail && <span className="block text-xs text-slate-500">Shops get a reliability rating after {r.visits_needed} completed visits.</span>}
      </p>
    );
  }
  const stars = Number(r.stars);
  return (
    <div className="text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <Stars value={stars} />
        <span className="font-semibold">{stars.toFixed(1)}</span>
        <span className="text-slate-600">reliability · {r.completed_visits} visits</span>
      </p>
      {detail && (
        <p className="mt-1 text-xs text-slate-500">
          {pct(r.answer_rate) && <>Accepts {pct(r.answer_rate)} of booking requests. </>}
          {pct(r.kept_rate) && <>Keeps {pct(r.kept_rate)} of accepted appointments. </>}
          Based on Squeeze-In bookings in the last 12 months.
        </p>
      )}
      <span className="sr-only">{stars.toFixed(1)} out of 5</span>
    </div>
  );
}
