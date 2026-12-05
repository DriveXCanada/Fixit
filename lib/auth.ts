import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { withRole } from '@/lib/db';

// Email + password login for shop users and admins. Sessions are random
// tokens in an httpOnly cookie; the database keeps only their sha256.
// All reads and writes here run as app_service, which is server-only.

const COOKIE = 'sq_session';
const SESSION_DAYS = 30;
const MAX_FAILURES = 10; // per email per 15 minutes
const BCRYPT_COST = 12;

export const MIN_PASSWORD_LENGTH = 10;

export type CurrentUser = { id: string; email: string };

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

// Used to make failed lookups take as long as real ones.
const DUMMY_HASH = '$2b$12$v7qcqkSMN2v20Bdz.22lZu9rWvWOBqeuLl/gObrgoSHga4euXLXIK';

export async function startSession(userId: string): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await withRole('app_service', null, async (db) => {
    await db.query('delete from public.sessions where expires_at < now()');
    await db.query(
      'insert into public.sessions (user_id, token_hash, expires_at) values ($1, $2, $3)',
      [userId, sha256(token), expires],
    );
  });
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires,
  });
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) {
    await withRole('app_service', null, (db) =>
      db.query('delete from public.sessions where token_hash = $1', [sha256(token)]),
    );
  }
  jar.delete(COOKIE);
}

/** Checks the password. Returns the user id, 'locked' after too many failures, or null. */
export async function checkLogin(email: string, password: string): Promise<string | 'locked' | null> {
  return withRole('app_service', null, async (db) => {
    const { rows: fails } = await db.query<{ n: number }>(
      `select count(*)::int as n from public.login_failures
        where email = $1 and failed_at > now() - interval '15 minutes'`,
      [email],
    );
    if (fails[0].n >= MAX_FAILURES) return 'locked';

    const { rows } = await db.query<{ id: string; password_hash: string | null }>(
      'select id, password_hash from public.users where email = $1',
      [email],
    );
    const user = rows[0];
    const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
    if (user?.password_hash && ok) {
      await db.query('delete from public.login_failures where email = $1', [email]);
      return user.id;
    }
    await db.query('insert into public.login_failures (email) values ($1)', [email]);
    await db.query("delete from public.login_failures where failed_at < now() - interval '1 day'");
    return null;
  });
}

/** The signed-in user for this request, or null. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const rows = await withRole('app_service', null, async (db) => {
    const r = await db.query<CurrentUser>(
      `select u.id, u.email
         from public.sessions s join public.users u on u.id = s.user_id
        where s.token_hash = $1 and s.expires_at > now()`,
      [sha256(token)],
    );
    return r.rows;
  });
  return rows[0] ?? null;
});

export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect('/shop/login');
  return user;
}
