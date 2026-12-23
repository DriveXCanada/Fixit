import { ActionForm } from '@/components/action-form';
import { requireAdmin } from '@/lib/admin';
import { appUrl } from '@/lib/config';
import { withRole } from '@/lib/db';
import { formatPhone } from '@/lib/format';
import { serviceNames } from '@/lib/services';
import { formatDateTime, formatLongDay } from '@/lib/time';
import { sendSeasonAlert } from '../actions';

export default async function AdminAlerts() {
  const names = await serviceNames();
  const admin = await requireAdmin();
  const { season, waiting } = await withRole('app_authenticated', admin.id, async (db) => {
    const season = (await db.query<{ active: number; total: number; last_sent: Date | null; form: number; booking: number; sms: number }>(
      `select count(*) filter (where unsubscribed_at is null)::int as active, count(*)::int as total,
              max(last_sent_at) as last_sent,
              count(*) filter (where unsubscribed_at is null and consent_source = 'signup_form')::int as form,
              count(*) filter (where unsubscribed_at is null and consent_source = 'booking_form')::int as booking,
              count(*) filter (where unsubscribed_at is null and consent_source = 'sms_reply')::int as sms
         from public.season_alerts`)).rows[0];
    const waiting = (await db.query<{ phone: string; category: string; date: string; where_text: string; notified_at: Date | null }>(
      `select phone, category, to_char(date, 'YYYY-MM-DD') as date, where_text, notified_at from public.waitlist order by date, created_at limit 100`)).rows;
    return { season, waiting };
  });
  const draft = `Squeeze-In: tire swap season is here! Halifax-area shops have open times now. Book in a minute: ${appUrl()}/search?type=tires Reply STOP to opt out.`;

  return (
    <div className="space-y-8">
      <h1 className="text-3xl">Alerts</h1>
      <section className="card space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">Tire season alerts</h2>
        <p><span className="text-3xl font-bold">{season.active}</span> <span className="text-slate-600">active subscribers ({season.total - season.active} opted out)</span></p>
        <p className="text-sm text-slate-600">
          Signed up from the home page: {season.form} · ticked the box when booking: {season.booking} · replied TIRES: {season.sms}
        </p>
        {season.last_sent && <p className="text-sm text-slate-600">Last sent {formatDateTime(season.last_sent)}.</p>}
        <p className="text-sm text-slate-600">
          Send this when shops start posting tire swap time (usually late March and October). Each person gets it at most once a week.
        </p>
        <ActionForm action={sendSeasonAlert} submitLabel={`Text ${season.active} subscriber${season.active === 1 ? '' : 's'}`} pendingLabel="Sending…">
          <textarea className="input" name="message" rows={3} maxLength={320} defaultValue={draft} />
        </ActionForm>
      </section>
      <section className="space-y-2">
        <h2 className="font-display text-xl uppercase tracking-wide">Waitlist</h2>
        <p className="text-sm text-slate-600">Drivers who found no openings. They get one text when an opening appears for their day, job type and area.</p>
        {waiting.length === 0 ? <p className="text-sm text-slate-600">Nobody waiting.</p> : (
          <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white text-sm">
            {waiting.map((w, i) => (
              <li key={i} className="flex flex-wrap justify-between gap-2 px-4 py-2">
                <span>{formatLongDay(`${w.date}T12:00:00Z`)} · {names.get(w.category) ?? w.category} near {w.where_text} · {formatPhone(w.phone)}</span>
                <span className={w.notified_at ? 'text-green-700' : 'text-slate-500'}>{w.notified_at ? `Texted ${formatDateTime(w.notified_at)}` : 'Waiting'}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
