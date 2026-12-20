import { appUrl } from '@/lib/config';
import { withRole } from '@/lib/db';

// Private iCalendar feed of a shop's accepted bookings, for Google Calendar,
// Outlook or Apple Calendar ("subscribe by URL"). The secret token in the URL
// is the key; the owner can reset it from Profile. Only accepted bookings
// (where the shop already sees the driver's contact) are included.

const UUID = /^[0-9a-f-]{36}$/;

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (c) => `\\${c}`);
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// Lines longer than 75 octets must be folded.
const fold = (line: string) => line.match(/.{1,60}/g)!.join('\r\n ');

type Row = {
  id: string; start_at: Date; end_at: Date; status: string; job_name: string; is_dropoff: boolean;
  dropoff_until: Date | null; vehicle: string; problem: string | null; call_first: boolean;
  customer_name: string; customer_phone: string; shop_name: string; address: string;
};

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token: raw } = await params;
  const token = raw.replace(/\.ics$/, '');
  if (!UUID.test(token)) return new Response('not found', { status: 404 });
  const rows = await withRole('app_service', null, async (db) => {
    const { rows } = await db.query<Row>(
      `select b.id, b.start_at, b.end_at, b.status, j.name as job_name, b.is_dropoff, b.dropoff_until,
              concat_ws(' ', b.vehicle_year::text, b.vehicle_make, b.vehicle_model) as vehicle, b.problem, b.call_first,
              c.customer_name, c.customer_phone, s.name as shop_name, s.address_line || ', ' || s.city as address
         from public.shops s
         join public.bookings b on b.shop_id = s.id
         join public.jobs j on j.id = b.job_id
         join public.booking_contacts c on c.booking_id = b.id
        where s.calendar_token = $1
          and b.status in ('confirmed', 'completed', 'no_show')
          and b.start_at > now() - interval '30 days' and b.start_at < now() + interval '180 days'
        order by b.start_at`,
      [token],
    );
    return rows;
  });
  const exists = rows.length || await withRole('app_service', null, async (db) =>
    (await db.query('select 1 from public.shops where calendar_token = $1', [token])).rowCount);
  if (!exists) return new Response('not found', { status: 404 });

  const now = stamp(new Date());
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Squeeze-In//Bookings//EN', 'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${esc(`Squeeze-In: ${rows[0]?.shop_name ?? 'bookings'}`)}`,
  ];
  for (const b of rows) {
    const title = `${b.is_dropoff ? 'Drop-off: ' : ''}${b.job_name} · ${b.customer_name}${b.status === 'no_show' ? ' (no-show)' : ''}`;
    const desc = [
      `Driver: ${b.customer_name}, ${b.customer_phone}`,
      `Vehicle: ${b.vehicle || 'not given'}`,
      b.problem ? `Problem: ${b.problem}` : null,
      b.call_first ? 'Driver asked for a call before the visit.' : null,
      b.is_dropoff && b.dropoff_until ? `Drop-off window ends ${new Date(b.dropoff_until).toLocaleTimeString('en-CA', { timeZone: 'America/Halifax', hour: 'numeric', minute: '2-digit' })}` : null,
      `${appUrl()}/shop/bookings`,
    ].filter(Boolean).join('\n');
    lines.push(
      'BEGIN:VEVENT', `UID:${b.id}@squeeze-in`, `DTSTAMP:${now}`,
      `DTSTART:${stamp(new Date(b.start_at))}`,
      `DTEND:${stamp(new Date(b.is_dropoff && b.dropoff_until ? b.dropoff_until : b.end_at))}`,
      fold(`SUMMARY:${esc(title)}`), fold(`DESCRIPTION:${esc(desc)}`), fold(`LOCATION:${esc(b.address)}`),
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return new Response(lines.join('\r\n') + '\r\n', {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Content-Disposition': 'inline; filename="squeeze-in.ics"',
    },
  });
}
