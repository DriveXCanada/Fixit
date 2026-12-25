import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { requireAdmin } from '@/lib/admin';
import { config } from '@/lib/config';
import { withRole } from '@/lib/db';
import { demoShopLogins } from '@/lib/demo';
import { monthKey, money } from '@/lib/time';
import { adminSetAlertPhone, removeDemo, resetDemo, runJobsNow } from './actions';
import { adminAlertPhone } from '@/lib/notify';
import { formatPhone } from '@/lib/format';

type Stats = {
  active_shops: number; pending_shops: number; paused_shops: number;
  by_status: Record<string, number> | null; unmarked: number; completed_this_month: number; fee_this_month_cents: number;
  completed_last_month: number; fee_last_month_cents: number; featured_waiting: number;
  disputes: number;
};

export default async function AdminDashboard() {
  const admin = await requireAdmin();
  const s = await withRole('app_authenticated', admin.id, async (db) => {
    const { rows } = await db.query<Stats>(
      `select
         (select count(*)::int from public.shops where status = 'active') as active_shops,
         (select count(*)::int from public.shops where status = 'pending') as pending_shops,
         (select count(*)::int from public.shops where status = 'paused') as paused_shops,
         (select count(*)::int from public.featured_slots where status = 'requested') as featured_waiting,
         (select jsonb_object_agg(status, n) from (
            select status, count(*)::int as n from public.bookings
             where start_at >= date_trunc('month', now() at time zone 'America/Halifax') at time zone 'America/Halifax'
             group by status) x) as by_status,
         (select count(*)::int from public.bookings where status = 'confirmed' and start_at <= now()) as unmarked,
         (select sum(completed)::int from public.admin_monthly_report((now() at time zone 'America/Halifax')::date)) as completed_this_month,
         (select sum(total_cents)::int from public.admin_monthly_report((now() at time zone 'America/Halifax')::date)) as fee_this_month_cents,
         (select sum(completed)::int from public.admin_monthly_report(((now() at time zone 'America/Halifax') - interval '1 month')::date)) as completed_last_month,
         (select sum(total_cents)::int from public.admin_monthly_report(((now() at time zone 'America/Halifax') - interval '1 month')::date)) as fee_last_month_cents,
         (select count(*)::int from public.no_show_disputes) as disputes`,
    );
    return rows[0];
  });
  const demos = await demoShopLogins();
  const alertPhone = await adminAlertPhone();
  const lastMonth = monthKey(-1);
  const providers = [
    ['Texts (Twilio)', !!config.twilio(), 'texts are logged under Messages instead of sent'],
    ['Email (Resend)', !!config.resend(), 'emails are logged under Messages instead of sent'],
  ] as const;
  const statuses = ['pending', 'confirmed', 'completed', 'no_show', 'declined', 'expired', 'cancelled'];

  const Stat = ({ n, label, href }: { n: string | number; label: string; href?: string }) => {
    const body = (<><p className="text-2xl font-bold">{n}</p><p className="text-sm text-slate-600">{label}</p></>);
    return href ? <Link href={href} className="card hover:border-slate-400">{body}</Link> : <div className="card">{body}</div>;
  };

  return (
    <div className="space-y-8">
      <h1 className="text-3xl">Dashboard</h1>
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat n={s.active_shops} label="active shops" href="/admin/shops" />
        <Stat n={s.pending_shops} label="shops awaiting review" href="/admin/shops" />
        <Stat n={money(s.fee_this_month_cents ?? 0)} label={`to bill this month (${s.completed_this_month ?? 0} completed + featured)`} href="/admin/reports" />
        <Stat n={money(s.fee_last_month_cents ?? 0)} label={`to bill last month (${s.completed_last_month ?? 0} completed + featured)`} href={`/admin/reports?month=${lastMonth}`} />
        <Stat n={s.unmarked} label="past bookings not marked" href="/admin/bookings?status=confirmed" />
        <Stat n={s.disputes} label="no-show disputes" href="/admin/feedback" />
        <Stat n={s.featured_waiting} label="featured requests waiting" href="/admin/featured" />
        <Stat n={s.paused_shops} label="paused shops" href="/admin/shops" />
      </section>

      <section>
        <h2 className="mb-2 font-semibold">Bookings this month</h2>
        <div className="flex flex-wrap gap-2">
          {statuses.map((st) => (
            <Link key={st} href={`/admin/bookings?status=${st}`} className="card px-3 py-2 text-sm hover:border-slate-400">
              <span className="font-bold">{s.by_status?.[st] ?? 0}</span> {st.replace('_', '-')}
            </Link>
          ))}
        </div>
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">Scheduled jobs</h2>
        <p className="text-sm text-slate-600">
          Every minute the app expires unanswered requests and sends feedback texts 2 hours after appointments.
        </p>
        <ActionForm action={runJobsNow} submitLabel="Run them now" pendingLabel="Running…" variant="secondary" />
      </section>

      <section className="card space-y-2">
        <h2 className="font-semibold">Connected services</h2>
        <ul className="text-sm">
          {providers.map(([label, on, fallback]) => (
            <li key={label}>{on ? '✅' : '⚪️'} {label}{on ? '' : `: not set up, so ${fallback}`}</li>
          ))}
        </ul>
      </section>

      <section id="alerts" className="card space-y-3">
        <h2 className="font-semibold">Text me when a shop applies</h2>
        <p className="text-sm text-slate-600">
          {alertPhone ? <>New shop sign-ups are texted to <strong>{formatPhone(alertPhone)}</strong>, with a link to approve them.</>
            : 'Get a text with a link to approve whenever a new shop signs up (you still get the email too).'}
          {!config.twilio() && ' Texts are only logged until Twilio is set up.'}
        </p>
        <ActionForm action={adminSetAlertPhone} submitLabel="Save" pendingLabel="Saving…" className="flex flex-wrap items-end gap-2">
          <label className="block grow"><span className="label">Your mobile number (leave empty to turn texts off)</span>
            <input className="input" name="phone" type="tel" inputMode="tel" autoComplete="tel" defaultValue={alertPhone ? formatPhone(alertPhone) : ''} /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="test" value="1" defaultChecked={!alertPhone} /> Send me a test text</label>
        </ActionForm>
      </section>

      <section className="card space-y-3 border-dashed">
        <h2 className="font-semibold">Demo data</h2>
        {demos.length ? (
          <>
            <p className="text-sm text-slate-600">
              {demos.length} demo shops are loaded and visible on the public site. Shop logins: use the
              &quot;Try a demo shop&quot; buttons on the <Link className="underline" href="/shop/login">shop login page</Link>.
              Reset to get fresh pending requests (they expire after about an hour).
            </p>
            <div className="flex flex-wrap gap-2">
              <ActionForm action={resetDemo} submitLabel="Reset demo data" pendingLabel="Resetting…" variant="secondary" />
              <ActionForm action={removeDemo} submitLabel="Remove demo data for launch" pendingLabel="Removing…" variant="danger" />
            </div>
          </>
        ) : (
          <p className="text-sm text-slate-600">
            Demo data has been removed for launch and won&apos;t come back on its own. Test shops can be deleted under
            Shops → &quot;Delete this shop permanently&quot;.
          </p>
        )}
      </section>
    </div>
  );
}
