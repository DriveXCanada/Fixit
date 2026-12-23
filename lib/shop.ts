import 'server-only';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { requireUser, type CurrentUser } from '@/lib/auth';
import { withRole } from '@/lib/db';
import type { OpeningHours } from '@/lib/shop-page';

export type Shop = {
  id: string;
  slug: string;
  name: string;
  address_line: string;
  city: string;
  province: string;
  time_zone: string;
  postal_code: string;
  phone: string;
  hours: string | null;
  makes_serviced: string[];
  billing_email: string;
  notify_sms_phone: string | null;
  status: 'pending' | 'active' | 'paused';
  role: 'owner' | 'staff';
  agreement_version: string | null;
  agreement_accepted_at: Date | null;
  dropoff_capacity: number;
  dropoff_from: string;
  dropoff_until: string;
  dropoff_ready_by: string;
  dropoff_days: number[];
  calendar_token: string;
  sms_events: string[];
  logo_updated_at: Date | null;
  payment_method: 'etransfer' | 'card' | null;
  payment_method_request: 'etransfer' | 'card' | null;
  payment_method_requested_at: Date | null;
  about: string | null;
  website: string | null;
  facebook: string | null;
  instagram: string | null;
  tiktok: string | null;
  opening_hours: OpeningHours;
};

export type PortalContext = { user: CurrentUser; shop: Shop | null };

/** Signed-in user and their shop (read under RLS as that user). Redirects to login if signed out. */
export const getPortalContext = cache(async (): Promise<PortalContext> => {
  const user = await requireUser();
  if (user.must_change_password) redirect('/shop/password');
  const shop = await withRole('app_authenticated', user.id, async (db) => {
    const { rows } = await db.query<Shop>(
      `select s.id, s.slug, s.name, s.address_line, s.city, s.province, s.time_zone, s.postal_code, s.phone,
              s.hours, s.makes_serviced, s.billing_email, s.notify_sms_phone, s.status, su.role,
              s.agreement_version, s.agreement_accepted_at,
              s.dropoff_capacity, s.dropoff_from::text, s.dropoff_until::text, s.dropoff_ready_by::text,
              s.dropoff_days, s.calendar_token, s.sms_events,
              s.logo_updated_at, s.payment_method, s.payment_method_request, s.payment_method_requested_at,
              s.about, s.website, s.facebook, s.instagram, s.tiktok, s.opening_hours
         from public.shops s
         join public.shop_users su on su.shop_id = s.id and su.user_id = $1
        order by su.created_at
        limit 1`,
      [user.id],
    );
    return rows[0] ?? null;
  });
  return { user, shop };
});
