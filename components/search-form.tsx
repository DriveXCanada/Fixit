import { AREAS } from '@/lib/geo';
import { JOB_CATEGORIES } from '@/lib/format';

export function SearchForm({ where = '', date, type = '', today, compact = false }: {
  where?: string; date: string; type?: string; today: string; compact?: boolean;
}) {
  return (
    <form action="/search" method="get" className={compact ? 'grid gap-3 sm:grid-cols-4 sm:items-end' : 'space-y-4'}>
      <label className="block">
        <span className="label">Postal code or area</span>
        <input className="input" name="where" defaultValue={where} list="areas" placeholder="B3H 1A1 or Dartmouth"
               autoComplete="postal-code" required />
        <datalist id="areas">{Object.keys(AREAS).map((a) => <option key={a} value={a} />)}</datalist>
      </label>
      <label className="block">
        <span className="label">Date</span>
        <input className="input" name="date" type="date" min={today} defaultValue={date} required />
      </label>
      <label className="block">
        <span className="label">What do you need?</span>
        <select className="input" name="type" defaultValue={type} required>
          <option value="" disabled>Choose a job…</option>
          {Object.entries(JOB_CATEGORIES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      <button className={`btn btn-primary ${compact ? '' : 'w-full'}`}>Find openings</button>
    </form>
  );
}
