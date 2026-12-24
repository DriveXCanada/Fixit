import 'server-only';
import { cache } from 'react';
import { withRole } from '@/lib/db';

// Service types drivers search by and shops file their jobs under. Shops can add
// new ones from their Jobs page; the admin manages them under Admin → Services.

export type ServiceType = { key: string; name: string; pending?: boolean };

/** Listed service types, in display order (once per request). */
export const serviceTypes = cache(async (): Promise<ServiceType[]> =>
  withRole('app_anon', null, async (db) =>
    (await db.query<ServiceType>('select key, name from public.service_types where active order by sort, lower(name)')).rows));

/** key → name for the listed types. */
export async function serviceNames(): Promise<Map<string, string>> {
  return new Map((await serviceTypes()).map((t) => [t.key, t.name]));
}

/** For a shop's Jobs page: listed types plus ones waiting for approval (read as the signed-in user). */
export async function serviceTypesForShop(userId: string): Promise<ServiceType[]> {
  return withRole('app_authenticated', userId, async (db) =>
    (await db.query<ServiceType>(
      'select key, name, pending from public.service_types where active or pending order by pending, sort, lower(name)')).rows);
}

export async function isServiceType(key: string): Promise<boolean> {
  return (await serviceNames()).has(key);
}
