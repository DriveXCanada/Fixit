import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { withRole } from '@/lib/db';

// Login for shop users and admins: an email or a mobile number, plus a password. Sessions are random
// tokens in an httpOnly cookie; the database keeps only their sha256.
// All reads and writes here run as app_service, which is server-only.

const COOKIE = 'sq_session';
const SESSION_DAYS = 30;
const MAX_FAILURES = 10; // per login name per 15 minutes
const BCRYPT_COST = 12;

export const MIN_PASSWORD_LENGTH = 10;

export type CurrentUser = { id: string; email: string | null; phone: string | null; must_change_password: boolean };

/** "name@shop.ca" or a 10-digit number → which column to look in, normalized. Null if it's neither. */
export function parseLogin(input: string): { kind: 'email' | 'phone'; value: string } | null {
  const t = input.trim();
  if (t.includes('@')) {
    const e = t.toLowerCase();
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? { kind: 'email', value: e } : null;
  }
  const digits = t.replace(/\D/g, '');
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  return /^[2-9]\d{9}$/.test(ten) ? { kind: 'phone', value: `+1${ten}` } : null;
}

/** A readable temporary password, e.g. "K7QM-3XRP-9WTD" (no 0/O/1/I/L). */
export function tempPassword(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(12);
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]);
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}`;
}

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

/** Checks the password for an email or mobile number. Returns the user id, 'locked' after too many failures, or null. */
export async function checkLogin(login: string, password: string): Promise<string | 'locked' | null> {
  const who = parseLogin(login);
  const key = who?.value ?? login.trim().toLowerCase().slice(0, 200);
  return withRole('app_service', null, async (db) => {
    const { rows: fails } = await db.query<{ n: number }>(
      `select count(*)::int as n from public.login_failures
        where email = $1 and failed_at > now() - interval '15 minutes'`,
      [key],
    );
    if (fails[0].n >= MAX_FAILURES) return 'locked';

    const { rows } = who
      ? await db.query<{ id: string; password_hash: string | null }>(
          `select id, password_hash from public.users where ${who.kind === 'email' ? 'email' : 'phone'} = $1`, [who.value])
      : { rows: [] as { id: string; password_hash: string | null }[] };
    const user = rows[0];
    const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
    if (user?.password_hash && ok) {
      await db.query('delete from public.login_failures where email = $1', [key]);
      return user.id;
    }
    await db.query('insert into public.login_failures (email) values ($1)', [key]);
    await db.query("delete from public.login_failures where failed_at < now() - interval '1 day'");
    return null;
  });
}

/** Does this password match the user's current one? */
export async function passwordMatches(userId: string, password: string): Promise<boolean> {
  const hash = await withRole('app_service', null, async (db) =>
    (await db.query<{ h: string | null }>('select password_hash as h from public.users where id = $1', [userId])).rows[0]?.h ?? null);
  return bcrypt.compare(password, hash ?? DUMMY_HASH).then((ok) => ok && !!hash);
}

/** Set a new password the user chose: clears the temporary flag and signs out their other devices. */
export async function setOwnPassword(userId: string, password: string): Promise<void> {
  const hash = await hashPassword(password);
  const token = (await cookies()).get(COOKIE)?.value ?? '';
  await withRole('app_service', null, async (db) => {
    await db.query(
      'update public.users set password_hash = $2, must_change_password = false, password_changed_at = now() where id = $1',
      [userId, hash]);
    await db.query('delete from public.sessions where user_id = $1 and token_hash <> $2', [userId, sha256(token)]);
  });
}

/** Admin reset: a temporary password that must be changed at the next login. Signs the user out everywhere. */
export async function setTemporaryPassword(userId: string): Promise<string> {
  const temp = tempPassword();
  const hash = await hashPassword(temp);
  await withRole('app_service', null, async (db) => {
    const { rows: [u] } = await db.query<{ email: string | null; phone: string | null }>(
      'update public.users set password_hash = $2, must_change_password = true, password_changed_at = now() where id = $1 returning email, phone',
      [userId, hash]);
    await db.query('delete from public.sessions where user_id = $1', [userId]);
    await db.query('delete from public.login_failures where email = any($1::text[])', [[u?.email, u?.phone].filter(Boolean)]);
  });
  return temp;
}

/** The signed-in user for this request, or null. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const rows = await withRole('app_service', null, async (db) => {
    const r = await db.query<CurrentUser>(
      `select u.id, u.email, u.phone, u.must_change_password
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
