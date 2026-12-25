import { ActionForm } from '@/components/action-form';
import { requireAdmin } from '@/lib/admin';
import { Pill, SHOP_STATUS } from '@/lib/admin-ui';
import { withRole } from '@/lib/db';
import { formatPhone } from '@/lib/format';
import { LogoUpload } from '@/components/logo-upload';
import { PAYMENT_METHOD_NAME, type PaymentMethod } from '@/lib/billing';
import { taxName } from '@/lib/tax';
import { formatDateTime, formatMonth, money, monthKey, TIME_ZONES, zoneAbbr } from '@/lib/time';
import { adminDeleteShop, adminRemoveLogo, adminResetPassword, adminSetPaymentMethod, adminSetTimeZone, adminUploadLogo, setShopStatus } from '../actions';

type Row = {
  id: string; name: string; slug: string; city: string; province: string; time_zone: string; phone: string; billing_email: string; status: string;
  owner_email: string; created_at: Date; jobs: number; completed_this_month: number; completed_total: number;
  pending_requests: number; unmarked: number;
  agreement_version: string | null; agreement_accepted_at: Date | null;
  stars: string | null; rated_visits: number | null;
  must_change_password: boolean;
  logo_updated_at: Date | null; payment_method: PaymentMethod | null;
  payment_method_request: PaymentMethod | null; payment_method_requested_at: Date | null;
};

export default async function AdminShops({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  const admin = await requireAdmin();
  const { deleted } = await searchParams;
  const shops = await withRole('app_authenticated', admin.id, async (db) => {
    const { rows } = await db.query<Row>(
      `select s.id, s.name, s.slug, s.city, s.province, s.time_zone, s.phone, s.billing_email, s.status, coalesce(u.email, u.phone) as owner_email, u.must_change_password, s.created_at,
              s.agreement_version, s.agreement_accepted_at,
              s.logo_updated_at, s.payment_method, s.payment_method_request, s.payment_method_requested_at,
              r.stars, r.completed_visits as rated_visits,
              (select count(*)::int from public.jobs j where j.shop_id = s.id and j.active) as jobs,
              (select count(*)::int from public.bookings b where b.shop_id = s.id and b.status = 'completed'
                 and b.start_at >= date_trunc('month', now() at time zone 'America/Halifax') at time zone 'America/Halifax') as completed_this_month,
              (select count(*)::int from public.bookings b where b.shop_id = s.id and b.status = 'completed') as completed_total,
              (select count(*)::int from public.bookings b where b.shop_id = s.id and b.status = 'pending' and b.expires_at > now()) as pending_requests,
              (select count(*)::int from public.bookings b where b.shop_id = s.id and b.status = 'confirmed' and b.start_at <= now()) as unmarked
         from public.shops s join public.users u on u.id = s.owner_user_id
         left join public.shop_ratings r on r.shop_id = s.id
        order by (s.payment_method_request is not null) desc, case s.status when 'pending' then 0 when 'active' then 1 else 2 end, s.name`,
    );
    return rows;
  });

  const lastMonth = monthKey(-1);
  const thisMonth = monthKey(0);
  const requests = shops.filter((s) => s.payment_method_request).length;
  return (
    <div className="space-y-4">
      <h1 className="text-3xl">Shops ({shops.length})</h1>
      {deleted && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Deleted {deleted} and everything that belonged to it.</p>}
      {requests > 0 && (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-amber-900">
          {requests} payment method change {requests === 1 ? 'request is' : 'requests are'} waiting (at the top).
        </p>
      )}
      {shops.map((s) => (
        <article key={s.id} className="card space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <a href={`/s/${s.slug}`} className="text-lg font-semibold hover:underline">{s.name}</a>
              <p className="text-sm text-slate-600">{s.city}, {s.province} · {formatPhone(s.phone)} · login {s.owner_email.startsWith('+') ? formatPhone(s.owner_email) : s.owner_email} · billing {s.billing_email}</p>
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
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span>Time: <strong>{TIME_ZONES[s.time_zone] ?? s.time_zone}</strong> ({zoneAbbr(s.time_zone)}) · Driver prices include {taxName(s.province)}</span>
            <details>
              <summary className="cursor-pointer underline">Change time zone</summary>
              <ActionForm action={adminSetTimeZone.bind(null, s.id)} submitLabel="Save time zone" pendingLabel="Saving…" variant="secondary"
                          className="mt-2 flex flex-wrap items-end gap-2">
                <select className="input w-auto" name="time_zone" defaultValue={s.time_zone}>
                  {Object.entries(TIME_ZONES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </ActionForm>
            </details>
          </div>
          {s.province === 'QC' && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
              ⚠ Quebec shop: Squeeze-In is English only for now, and Quebec&apos;s language law (Bill 96) requires French for
              businesses serving Quebec drivers. Hold off approving until a French version is added. (No card fee is charged
              to Quebec shops, since card surcharges aren&apos;t allowed there.)
            </p>
          )}
          <p className="text-sm">
            Signed up {formatDateTime(s.created_at)} ·{' '}
            {s.agreement_accepted_at
              ? <span className="text-green-700">Service agreement approved {formatDateTime(s.agreement_accepted_at)} (v{s.agreement_version})</span>
              : <span className="font-semibold text-red-700">Service agreement not approved yet</span>}
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md bg-slate-50 px-3 py-2 text-sm">
            <span>
              Pays by{' '}
              {s.payment_method
                ? <strong>{PAYMENT_METHOD_NAME[s.payment_method]}{s.payment_method === 'card' ? ' (+3%)' : ''}</strong>
                : <strong className="text-red-700">not chosen yet</strong>}
            </span>
            {s.payment_method_request ? (
              <span className="flex flex-wrap items-center gap-2 font-semibold text-amber-800">
                Asked to switch to {PAYMENT_METHOD_NAME[s.payment_method_request]}
                {s.payment_method_requested_at && ` (${formatDateTime(s.payment_method_requested_at)})`}:
                <ActionForm action={adminSetPaymentMethod.bind(null, s.id, s.payment_method_request)} submitLabel="Approve" pendingLabel="…" className="" />
                <ActionForm action={adminSetPaymentMethod.bind(null, s.id, null)} submitLabel="Decline" variant="secondary" pendingLabel="…" className="" />
              </span>
            ) : (
              <ActionForm action={adminSetPaymentMethod.bind(null, s.id, s.payment_method === 'card' ? 'etransfer' : 'card')} variant="secondary" pendingLabel="…" className=""
                          submitLabel={s.payment_method === 'card' ? 'Set to e-Transfer' : 'Set to credit card'} />
            )}
            <span className="flex flex-wrap gap-3">
              Invoices:
              <a className="underline" href={`/admin/invoice/${s.id}/${lastMonth}?view=1`} target="_blank">{formatMonth(lastMonth)}</a>
              <a className="underline" href={`/admin/invoice/${s.id}/${thisMonth}?view=1`} target="_blank">{formatMonth(thisMonth)} (draft)</a>
            </span>
          </div>
          {!s.slug.startsWith('demo-') && (
            <details>
              <summary className="cursor-pointer text-sm underline">
                Password{s.must_change_password && <span className="ml-1 font-semibold text-amber-700">(temporary password not changed yet)</span>}
              </summary>
              <div className="mt-2 space-y-1 text-sm">
                <p className="text-slate-600">Makes a temporary password and shows it here once. The owner is logged out and picks a new password when they log in with it.</p>
                <ActionForm action={adminResetPassword.bind(null, s.id)} submitLabel="Reset with a temporary password" variant="secondary" pendingLabel="Resetting…" className="space-y-2" />
              </div>
            </details>
          )}
          <details>
            <summary className="cursor-pointer text-sm underline">Logo</summary>
            <div className="mt-2">
              <LogoUpload shopId={s.id} updatedAt={s.logo_updated_at} name={s.name}
                          upload={adminUploadLogo.bind(null, s.id)} remove={adminRemoveLogo.bind(null, s.id)} />
            </div>
          </details>
          <div className="flex gap-2">
            {s.status !== 'active' && s.agreement_accepted_at && (
              <ActionForm action={setShopStatus.bind(null, s.id, 'active')} className=""
                          submitLabel={s.status === 'pending' ? 'Approve & activate' : 'Reactivate'} pendingLabel="Saving…" />
            )}
            {s.status === 'active' && (
              <ActionForm action={setShopStatus.bind(null, s.id, 'paused')} className="" submitLabel="Pause" pendingLabel="Saving…" variant="danger" />
            )}
          </div>
          <details className="text-sm">
            <summary className="cursor-pointer text-red-700 underline">Delete this shop permanently</summary>
            <p className="mt-2 text-slate-600">
              For test shops. Removes the shop, its jobs, bookings, invoices, logo and logins. This can&apos;t be undone.
              To take a real shop off the site, pause it instead.
            </p>
            <ActionForm action={adminDeleteShop.bind(null, s.id)} submitLabel="Delete permanently" pendingLabel="Deleting…" variant="danger"
                        className="mt-2 flex flex-wrap items-end gap-2">
              <label className="block grow"><span className="label">Type <strong>{s.name}</strong> to confirm</span>
                <input className="input" name="confirm_name" autoComplete="off" required /></label>
            </ActionForm>
          </details>
        </article>
      ))}
    </div>
  );
}
