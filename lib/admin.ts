import 'server-only';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getCurrentUser, requireUser, type CurrentUser } from '@/lib/auth';
import { withRole } from '@/lib/db';

export async function isAdmin(userId: string): Promise<boolean> {
  return withRole('app_authenticated', userId, async (db) => {
    const r = await db.query('select 1 from public.admins where user_id = $1', [userId]);
    return (r.rowCount ?? 0) > 0;
  });
}

/** The signed-in admin; anyone else gets a 404. */
export const requireAdmin = cache(async (): Promise<CurrentUser> => {
  const user = await requireUser();
  if (!(await isAdmin(user.id))) notFound();
  return user;
});

export async function currentUserIsAdmin(): Promise<boolean> {
  const user = await getCurrentUser();
  return user ? isAdmin(user.id) : false;
}
