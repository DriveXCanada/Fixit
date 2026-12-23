import { ActionForm } from '@/components/action-form';
import { requireAdmin } from '@/lib/admin';
import { withRole } from '@/lib/db';
import { formatDateTime } from '@/lib/time';
import { adminAddService, adminMergeService, adminUpdateService } from '../actions';

export const metadata = { title: 'Services · Squeeze-In admin' };

type Row = {
  key: string; name: string; active: boolean; sort: number; created_at: Date;
  added_by_shop_name: string | null; jobs: number; live_shops: number;
};

export default async function AdminServices({ searchParams }: { searchParams: Promise<{ merged?: string }> }) {
  const admin = await requireAdmin();
  const { merged } = await searchParams;
  const rows = await withRole('app_authenticated', admin.id, async (db) =>
    (await db.query<Row>(
      `select t.key, t.name, t.active, t.sort, t.created_at, s.name as added_by_shop_name,
              (select count(*)::int from public.jobs j where j.category = t.key and j.active) as jobs,
              (select count(distinct j.shop_id)::int from public.jobs j join public.shops sh on sh.id = j.shop_id
                where j.category = t.key and j.active and sh.status = 'active') as live_shops
         from public.service_types t
         left join public.shops s on s.id = t.added_by_shop
        order by t.active desc, t.sort, lower(t.name)`)).rows);
  const listed = rows.filter((r) => r.active);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Services</h1>
        <p className="mt-1 text-sm text-slate-600">
          The list drivers pick from when they search, and shops file their jobs under. Shops can add a type from their Jobs
          page and it&apos;s listed right away; tidy up here: rename, reorder, hide, or merge duplicates (merging moves every
          job and waiting driver to the other type).
        </p>
      </div>
      {merged != null && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Merged. {merged} job{merged === '1' ? '' : 's'} moved.</p>}

      <section className="card">
        <h2 className="mb-2 font-semibold">Add a service type</h2>
        <ActionForm action={adminAddService} submitLabel="Add" pendingLabel="Adding…" resetOnSuccess className="flex flex-wrap items-end gap-2">
          <label className="block grow"><span className="label">Name</span>
            <input className="input" name="name" maxLength={40} required placeholder="e.g. Wheel alignment" /></label>
        </ActionForm>
      </section>

      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.key} id={`t-${r.key}`} className={`card space-y-2 ${r.active ? '' : 'opacity-70'}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-semibold">{r.name} {!r.active && <span className="ml-1 rounded bg-slate-200 px-1.5 py-0.5 text-xs">Hidden</span>}</p>
              <p className="text-xs text-slate-500">
                {r.live_shops} live shop{r.live_shops === 1 ? '' : 's'} · {r.jobs} job{r.jobs === 1 ? '' : 's'} ·{' '}
                {r.added_by_shop_name ? `added by ${r.added_by_shop_name}, ${formatDateTime(r.created_at)}` : 'added by Squeeze-In'}
              </p>
            </div>
            <ActionForm action={adminUpdateService.bind(null, r.key)} submitLabel="Save" pendingLabel="Saving…" variant="secondary"
                        className="flex flex-wrap items-end gap-2">
              <label className="block grow"><span className="label">Name</span>
                <input className="input" name="name" defaultValue={r.name} maxLength={40} required /></label>
              <label className="block w-24"><span className="label">Order</span>
                <input className="input" name="sort" type="number" min={0} max={10000} defaultValue={r.sort} /></label>
              <label className="flex items-center gap-2 pb-2 text-sm">
                <input type="checkbox" name="active" defaultChecked={r.active} disabled={r.key === 'other'} className="h-4 w-4" />
                Listed for drivers
                {r.key === 'other' && <input type="hidden" name="active" value="on" />}
              </label>
            </ActionForm>
            {r.key !== 'other' && (
              <details className="text-sm">
                <summary className="cursor-pointer underline">Merge into another type</summary>
                <ActionForm action={adminMergeService.bind(null, r.key)} submitLabel={`Merge "${r.name}"`} pendingLabel="Merging…" variant="danger"
                            className="mt-2 flex flex-wrap items-end gap-2">
                  <label className="block"><span className="label">Move its jobs to</span>
                    <select className="input" name="into" required defaultValue="">
                      <option value="" disabled>Choose…</option>
                      {listed.filter((t) => t.key !== r.key).map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
                    </select></label>
                </ActionForm>
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
