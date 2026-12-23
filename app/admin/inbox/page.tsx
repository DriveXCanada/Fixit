import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { requireAdmin } from '@/lib/admin';
import { Pill } from '@/lib/admin-ui';
import { withRole } from '@/lib/db';
import { formatPhone, normalizePhone } from '@/lib/format';
import { bookingWhenShort, formatDateTime, zoneNote } from '@/lib/time';
import { markTextsRead, replyToText } from '../actions';

export const metadata = { title: 'Inbox · Squeeze-In admin' };

const KIND: Record<string, [string, string]> = {
  question: ['About a booking', 'bg-blue-100 text-blue-800'],
  other: ['No booking', 'bg-slate-100 text-slate-700'],
  feedback: ['Feedback', 'bg-green-100 text-green-800'],
  cancel: ['Cancelled (C)', 'bg-amber-100 text-amber-800'],
  stop: ['Opted out (STOP)', 'bg-red-100 text-red-800'],
  alerts: ['Joined tire alerts (TIRES)', 'bg-green-100 text-green-800'],
  reschedule: ['Answered a time change (YES/NO)', 'bg-blue-100 text-blue-800'],
};

type Convo = { phone: string; last_at: Date; last_body: string; unread: number; total: number; name: string | null };
type Item = { id: string; dir: 'in' | 'out'; body: string; kind: string; status: string | null; at: Date; booking_id: string | null; read_at: Date | null };
type Booking = {
  time_zone: string;
  id: string; status: string; start_at: Date; end_at: Date; is_dropoff: boolean; dropoff_until: Date | null;
  shop_name: string; job_name: string; vehicle: string; customer_name: string;
};

export default async function AdminInbox({ searchParams }: { searchParams: Promise<{ phone?: string }> }) {
  const admin = await requireAdmin();
  const { phone: raw } = await searchParams;
  const phone = raw ? normalizePhone(raw) : null;

  if (!phone) {
    const convos = await withRole('app_authenticated', admin.id, async (db) =>
      (await db.query<Convo>(
        `select m.from_phone as phone, max(m.created_at) as last_at,
                (array_agg(m.body order by m.created_at desc))[1] as last_body,
                count(*) filter (where m.read_at is null)::int as unread, count(*)::int as total,
                (select c.customer_name from public.booking_contacts c join public.bookings b on b.id = c.booking_id
                  where c.customer_phone = m.from_phone order by b.start_at desc limit 1) as name
           from public.inbound_messages m group by m.from_phone order by max(m.created_at) desc limit 200`,
      )).rows);
    return (
      <div className="space-y-4">
        <h1 className="text-3xl">Inbox</h1>
        <p className="text-sm text-slate-600">
          Texts people sent to the Squeeze-In number. Texts about a booking are also shown to that shop once it has accepted
          the booking. Everyone gets one automatic reply (at most every 6 hours).
        </p>
        {convos.length === 0 && <p className="text-sm text-slate-600">No texts yet.</p>}
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {convos.map((c) => (
            <li key={c.phone}>
              <Link href={`/admin/inbox?phone=${encodeURIComponent(c.phone)}`} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 hover:bg-slate-50">
                <span className="min-w-0 flex-1">
                  <span className={c.unread ? 'font-bold' : 'font-medium'}>{c.name ?? formatPhone(c.phone)}</span>
                  {c.name && <span className="text-sm text-slate-500"> · {formatPhone(c.phone)}</span>}
                  {c.unread > 0 && <span className="ml-2 rounded-full bg-brand px-2 py-0.5 text-xs font-bold text-ink">{c.unread} new</span>}
                  <span className="block truncate text-sm text-slate-600">{c.last_body}</span>
                </span>
                <span className="text-xs text-slate-500">{formatDateTime(c.last_at)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const { items, bookings } = await withRole('app_authenticated', admin.id, async (db) => {
    const items = (await db.query<Item>(
      `select * from (
         select id, 'in' as dir, body, kind, null as status, created_at as at, booking_id, read_at from public.inbound_messages where from_phone = $1
         union all
         select id, 'out', body, kind, status::text, created_at, booking_id, null from public.outbound_messages
          where channel = 'sms' and to_address = $1
       ) x order by at desc limit 100`,
      [phone],
    )).rows.reverse();
    const bookings = (await db.query<Booking>(
      `select b.id, b.status::text, b.start_at, b.end_at, b.is_dropoff, b.dropoff_until, s.name as shop_name, s.time_zone, j.name as job_name,
              concat_ws(' ', b.vehicle_year::text, b.vehicle_make, b.vehicle_model) as vehicle, c.customer_name
         from public.bookings b join public.booking_contacts c on c.booking_id = b.id
         join public.shops s on s.id = b.shop_id join public.jobs j on j.id = b.job_id
        where c.customer_phone = $1 order by b.start_at desc limit 5`,
      [phone],
    )).rows;
    return { items, bookings };
  });
  const latestBooking = [...items].reverse().find((i) => i.dir === 'in' && i.booking_id)?.booking_id ?? null;
  const unread = items.some((i) => i.dir === 'in' && !i.read_at);

  return (
    <div className="space-y-4">
      <Link href="/admin/inbox" className="text-sm underline">← All texts</Link>
      <h1 className="text-3xl">{bookings[0]?.customer_name ?? formatPhone(phone)}</h1>
      {bookings[0] && <p className="text-sm text-slate-600">{formatPhone(phone)}</p>}

      {bookings.length > 0 && (
        <section className="card space-y-2 text-sm">
          <h2 className="font-semibold">Their bookings</h2>
          <ul className="space-y-1">
            {bookings.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-2">
                <Pill status={b.status} />
                <span>{b.shop_name} · {b.job_name} · {bookingWhenShort(b)}{zoneNote(b.time_zone, b.start_at)}{b.vehicle ? ` · ${b.vehicle}` : ''}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ul className="space-y-2">
        {items.map((m) => (
          <li key={`${m.dir}-${m.id}`} className={`flex ${m.dir === 'in' ? 'justify-start' : 'justify-end'}`}>
            <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${m.dir === 'in' ? 'border border-slate-200 bg-white' : 'bg-ink text-white'}`}>
              <p className="whitespace-pre-wrap">{m.body}</p>
              <p className={`mt-1 text-xs ${m.dir === 'in' ? 'text-slate-500' : 'text-steel'}`}>
                {formatDateTime(m.at)}
                {m.dir === 'in' && KIND[m.kind] && <> · {KIND[m.kind][0]}</>}
                {m.dir === 'in' && !m.read_at && <span className="ml-1 font-bold text-brand-dark">· new</span>}
                {m.dir === 'out' && <> · {m.kind.replace(/_/g, ' ')}{m.status && m.status !== 'sent' ? ` (${m.status === 'logged' ? 'logged, not sent' : m.status})` : ''}</>}
              </p>
            </div>
          </li>
        ))}
      </ul>

      <section className="card space-y-3">
        <h2 className="font-semibold">Reply</h2>
        <ActionForm action={replyToText.bind(null, phone, latestBooking)} submitLabel="Send text" pendingLabel="Sending…" resetOnSuccess>
          <label className="block">
            <span className="label">Message <span className="font-normal text-slate-500">(starts with &ldquo;Squeeze-In:&rdquo;)</span></span>
            <textarea className="input" name="message" rows={3} maxLength={600} required />
          </label>
        </ActionForm>
        {unread && (
          <ActionForm action={markTextsRead.bind(null, phone)} submitLabel="Mark as read" variant="secondary" className="space-y-2" />
        )}
      </section>
    </div>
  );
}
