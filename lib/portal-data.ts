import 'server-only';
import { withRole } from '@/lib/db';

export type InboxRow = {
  id: string;
  /** The shop's time zone and province. */
  time_zone: string;
  province: string;
  job_name: string;
  status: string;
  start_at: Date;
  end_at: Date;
  requested_at: Date;
  expires_at: Date;
  vehicle_year: number | null;
  vehicle_make: string | null;
  vehicle_model: string | null;
  problem: string | null;
  responded_at: Date | null;
  completed_at: Date | null;
  no_show_at: Date | null;
  needs_outcome: boolean;
  contact_visible: boolean;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  is_dropoff: boolean;
  dropoff_until: Date | null;
  job_id: string;
  call_first: boolean;
  ready_at: Date | null;
  cancelled_by: string | null;
  alt_times: Date[];
  rebooked_from: string | null;
  cancel_reason: string | null;
  auto_completed_at: Date | null;
  change_id: string | null;
  change_start_at: Date | null;
  change_end_at: Date | null;
  is_today_or_past: boolean;
  checked_in_at: Date | null;
};

export type ShopUpdate = {
  id: string; booking_id: string; message: string; price_cents: number | null; needs_approval: boolean;
  response: 'approved' | 'declined' | null; responded_at: Date | null; created_at: Date; photo_ids: string[];
};

/** Updates the shop has sent, with photo ids, for the given bookings (read under RLS). */
export async function updatesFor(userId: string, bookingIds: string[]): Promise<Map<string, ShopUpdate[]>> {
  const map = new Map<string, ShopUpdate[]>();
  if (!bookingIds.length) return map;
  const rows = await withRole('app_authenticated', userId, async (db) =>
    (await db.query<ShopUpdate>(
      `select u.id, u.booking_id, u.message, u.price_cents, u.needs_approval, u.response, u.responded_at, u.created_at,
              coalesce((select array_agg(p.id order by p.created_at) from public.booking_photos p where p.update_id = u.id), '{}') as photo_ids
         from public.booking_updates u where u.booking_id = any($1::uuid[]) order by u.created_at`,
      [bookingIds],
    )).rows);
  for (const r of rows) map.set(r.booking_id, [...(map.get(r.booking_id) ?? []), r]);
  return map;
}

/** Reads the inbox view as the signed-in user: contact columns are NULL until accepted. */
export async function inbox(userId: string, shopId: string, where: string, order = 'start_at'): Promise<InboxRow[]> {
  return withRole('app_authenticated', userId, async (db) => {
    const { rows } = await db.query<InboxRow>(
      `select id, job_name, status, start_at, end_at, requested_at, expires_at, vehicle_year, vehicle_make,
              vehicle_model, problem, responded_at, completed_at, no_show_at, needs_outcome, contact_visible,
              customer_name, customer_phone, customer_email, is_dropoff, dropoff_until,
              job_id, call_first, ready_at, cancelled_by, alt_times, rebooked_from,
              cancel_reason, auto_completed_at, change_id, change_start_at, change_end_at, checked_in_at,
              (start_at at time zone sh.time_zone)::date <= (now() at time zone sh.time_zone)::date as is_today_or_past,
              sh.time_zone, sh.province
         from public.shop_booking_inbox
         cross join (select time_zone, province from public.shops where id = $1) sh
        where shop_id = $1 and (${where})
        order by ${order}`,
      [shopId],
    );
    return rows;
  });
}

export async function portalCounts(userId: string, shopId: string) {
  return withRole('app_authenticated', userId, async (db) => {
    const { rows } = await db.query<{ pending: number; needs_outcome: number }>(
      `select count(*) filter (where status = 'pending' and expires_at > now())::int as pending,
              count(*) filter (where needs_outcome)::int as needs_outcome
         from public.shop_booking_inbox where shop_id = $1`,
      [shopId],
    );
    return rows[0];
  });
}

export const vehicleText = (r: Pick<InboxRow, 'vehicle_year' | 'vehicle_make' | 'vehicle_model'>) =>
  [r.vehicle_year, r.vehicle_make, r.vehicle_model].filter(Boolean).join(' ') || 'Vehicle not given';

export type DriverText = { id: string; booking_id: string; body: string; created_at: Date };

/** Texts drivers sent to the Squeeze-In number about these bookings. RLS returns them only once accepted. */
export async function driverTextsFor(userId: string, bookingIds: string[]): Promise<Map<string, DriverText[]>> {
  const map = new Map<string, DriverText[]>();
  if (!bookingIds.length) return map;
  const rows = await withRole('app_authenticated', userId, async (db) =>
    (await db.query<DriverText>(
      `select id, booking_id, body, created_at from public.inbound_messages
        where booking_id = any($1::uuid[]) and kind = 'question' order by created_at`,
      [bookingIds],
    )).rows);
  for (const r of rows) map.set(r.booking_id, [...(map.get(r.booking_id) ?? []), r]);
  return map;
}

/** For requests not yet accepted: how many texts are waiting, without their content. */
export async function heldTextCounts(userId: string, bookingIds: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (!bookingIds.length) return map;
  const rows = await withRole('app_authenticated', userId, async (db) =>
    (await db.query<{ id: string; n: number }>(
      'select id, public.driver_text_count(id) as n from unnest($1::uuid[]) as id', [bookingIds])).rows);
  for (const r of rows) if (r.n > 0) map.set(r.id, r.n);
  return map;
}

export type ShopNotification = { id: string; kind: string; title: string; link: string; created_at: string; unread: boolean };

/** The signed-in member's notification box: latest 30 for their shop, and how many are new to them. */
export async function notificationsFor(userId: string): Promise<{ unread: number; items: ShopNotification[] } | null> {
  return withRole('app_authenticated', userId, async (db) => {
    const { rows: [me] } = await db.query<{ shop_id: string; seen: Date }>(
      `select shop_id, notifications_seen_at as seen from public.shop_users where user_id = $1 order by created_at limit 1`, [userId]);
    if (!me) return null;
    const { rows } = await db.query<ShopNotification>(
      `select id, kind, title, link, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at,
              created_at > $2 as unread
         from public.shop_notifications where shop_id = $1 order by created_at desc limit 30`,
      [me.shop_id, me.seen]);
    const { rows: [c] } = await db.query<{ n: number }>(
      'select count(*)::int as n from public.shop_notifications where shop_id = $1 and created_at > $2', [me.shop_id, me.seen]);
    return { unread: c.n, items: rows };
  });
}
