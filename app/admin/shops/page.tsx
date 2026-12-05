import { ActionForm } from '@/components/action-form';
import { requireAdmin } from '@/lib/admin';
import { Pill, SHOP_STATUS } from '@/lib/admin-ui';
import { withRole } from '@/lib/db';
import { formatPhone } from '@/lib/format';
import { formatDateTime, money } from '@/lib/time';
import { setShopStatus } from '../actions';

type Row = {
  id: string; name: string; slug: string; city: string; phone: string; billing_email: string; status: string;
  owner_email: string; created_at: Date; jobs: number; completed_this_month: number; completed_total: number;
  pending_requests: number; unmarked: number;
  agreement_version: string | null; agreement_accepted_at: Date | null;
  stars: string | null; rated_visits: number | null;
};

export default async function AdminShops() {
  const admin = await requireAdmin();
  const shops = await withRole('app_authenticated', admin.id, async (db) => {
    const { rows } = await db.query<Row>(
      `select s.id, s.name, s.slug, s.city, s.phone, s.billing_email, s.status, u.email as owner_email, s.created_at,
              s.agreement_version, s.agreement_accepted_at,
              r.stars, r.completed_visits as rated_visits,
              (select count(*)::int from public.jobs j where j.shop_id = s.id and j.active) as jobs,
              (select count(*)::int from public.bookings b where b.shop_id = s.id and b.status = 'completed'
                 and b.start_at >= date_trunc('month', now() at time zone 'America/Halifax') at time zone 'America/Halifax') as completed_this_month,
              (select count(*)::int from public.bookings b where b.shop_id = s.id and b.status = 'completed') as completed_total,
              (select count(*)::int from public.bookings b where b.shop_id = s.id and b.status = 'pending' and b.expires_at > now()) as pending_requests,
              (select count(*)::int from public.bookings b where b.shop_id = s.id and b.status = 'confirmed' and b.start_at <= now()) as unmarked
         from public.shops s join public.users u on u.id = s.owner_user_id
         left join public.shop_ratings r on r.shop_id = s.id
        order by case s.status when 'pending' then 0 when 'active' then 1 else 2 end, s.name`,
    );
    return rows;
  });

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Shops ({shops.length})</h1>
      {shops.map((s) => (
        <article key={s.id} className="card space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <a href={`/s/${s.slug}`} className="text-lg font-semibold hover:underline">{s.name}</a>
              <p className="text-sm text-slate-600">{s.city} · {formatPhone(s.phone)} · login {s.owner_email} · billing {s.billing_email}</p>
            </div>
            <Pill status={s.status} map={SHOP_STATUS} />
          </div>
          <p className="text-sm">
            {s.jobs} jobs · {s.completed_this_month} completed this month · {s.completed_total} completed all-time ·{' '}
            {s.pending_requests} pending · <span className={s.unmarked ? 'font-semibold text-red-700' : ''}>{s.unmarked} unmarked</span> ·{' '}
            {money(s.completed_this_month * 499)} this month ·{' '}
            {s.status !== 'active' ? 'no rating while not live'
              : s.stars != null ? <span className="font-semibold">★ {Number(s.stars).toFixed(1)}</span>
              : `rating pending (${s.rated_visits ?? 0} of 10 visits)`}
          </p>
          <p className="text-sm">
            Signed up {formatDateTime(s.created_at)} ·{' '}
            {s.agreement_accepted_at
              ? <span className="text-green-700">Service agreement approved {formatDateTime(s.agreement_accepted_at)} (v{s.agreement_version})</span>
              : <span className="font-semibold text-red-700">Service agreement not approved yet</span>}
          </p>
          <div className="flex gap-2">
            {s.status !== 'active' && s.agreement_accepted_at && (
              <ActionForm action={setShopStatus.bind(null, s.id, 'active')} className=""
                          submitLabel={s.status === 'pending' ? 'Approve & activate' : 'Reactivate'} pendingLabel="Saving…" />
            )}
            {s.status === 'active' && (
              <ActionForm action={setShopStatus.bind(null, s.id, 'paused')} className="" submitLabel="Pause" pendingLabel="Saving…" variant="danger" />
            )}
          </div>
        </article>
      ))}
    </div>
  );
}
