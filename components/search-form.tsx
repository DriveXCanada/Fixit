import { WhereField } from '@/components/where-field';
import { AREAS } from '@/lib/geo';
import type { ServiceType } from '@/lib/services';

export function SearchForm({ where = '', near = '', date, type = '', today, compact = false, services }: {
  where?: string; near?: string; date: string; type?: string; today: string; compact?: boolean; services: ServiceType[];
}) {
  return (
    <form action="/search" method="get" className={compact ? 'grid gap-3 sm:grid-cols-4 sm:items-start' : 'space-y-4'}>
      <WhereField where={where} near={near} areas={Object.keys(AREAS)} />
      <label className="block">
        <span className="label">Date</span>
        <input className="input" name="date" type="date" min={today} defaultValue={date} required />
      </label>
      <label className="block">
        <span className="label">What do you need?</span>
        <select className="input" name="type" defaultValue={type} required>
          <option value="" disabled>Choose a job…</option>
          {services.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
        </select>
      </label>
      <button className={`btn btn-primary ${compact ? '' : 'w-full'}`}>Find openings</button>
    </form>
  );
}
