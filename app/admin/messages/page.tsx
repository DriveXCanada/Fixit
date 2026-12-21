import { requireAdmin } from '@/lib/admin';
import { config } from '@/lib/config';
import { withRole } from '@/lib/db';
import { formatPhone } from '@/lib/format';
import { formatDateTime } from '@/lib/time';

type Row = {
  id: string; channel: string; kind: string; to_address: string; subject: string | null; body: string;
  status: string; error: string | null; created_at: Date;
};

const KIND: Record<string, string> = {
  request_received: 'Driver: request sent', shop_new_request: 'Shop: new request', confirmed: 'Driver: confirmed',
  declined: 'Driver: declined', expired: 'Driver: expired', feedback_request: 'Driver: feedback text', invoice: 'Shop: invoice (old)',
  declined_with_times: 'Driver: declined, other times offered', shop_took_suggested: 'Shop: driver took suggested time',
  reminder_eve: 'Driver: reminder (evening before)', reminder_soon: 'Driver: reminder (2 hours)',
  driver_cancelled: 'Driver: cancelled', shop_driver_cancelled: 'Shop: driver cancelled', car_ready: "Driver: car's ready",
  update: 'Driver: shop update', update_approval: 'Driver: approval request', shop_update_answered: 'Shop: driver answered',
  waitlist_joined: 'Driver: joined waitlist', waitlist_opening: 'Driver: waitlist opening',
  season_joined: 'Driver: joined tire alerts', season_alert: 'Driver: tire season alert', shop_signup: 'Admin: new shop',
  shop_driver_text: 'Shop: driver texted', auto_reply: 'Driver: automatic reply', admin_reply: 'Driver: your reply',
};

export default async function AdminMessages() {
  const admin = await requireAdmin();
  const rows = await withRole('app_authenticated', admin.id, async (db) => {
    const { rows } = await db.query<Row>(
      `select id, channel, kind, to_address, subject, body, status, error, created_at
         from public.outbound_messages order by created_at desc limit 200`,
    );
    return rows;
  });

  return (
    <div className="space-y-4">
      <h1 className="text-3xl">Messages</h1>
      <p className="text-sm text-slate-600">
        Every text and email the app sends. Texts people send to the Squeeze-In number are in the Inbox. {!config.twilio() || !config.resend()
          ? 'Texts and emails without a connected provider (and all demo messages) are logged here instead of sent.'
          : 'Demo messages are logged here and never sent.'}
      </p>
      {rows.length === 0 && <p className="text-sm text-slate-600">Nothing yet.</p>}
      <ul className="space-y-2">
        {rows.map((m) => (
          <li key={m.id} className="card space-y-1 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {m.channel === 'sms' ? '💬' : '✉️'} {KIND[m.kind] ?? m.kind} → {m.channel === 'sms' ? formatPhone(m.to_address) : m.to_address}
              </span>
              <span className={`text-xs font-semibold ${m.status === 'failed' ? 'text-red-700' : m.status === 'sent' ? 'text-green-700' : 'text-slate-500'}`}>
                {m.status === 'logged' ? 'logged, not sent' : m.status} · {formatDateTime(m.created_at)}
              </span>
            </div>
            {m.subject && <p className="font-medium">{m.subject}</p>}
            <p className="whitespace-pre-wrap text-slate-700">{m.body}</p>
            {m.error && <p className="text-red-700">{m.error}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
