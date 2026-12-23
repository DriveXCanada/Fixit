import { createHash } from 'node:crypto';
import pg from 'pg';

// The app connects as squeezein_app, a login role with no privileges of its
// own. Every query runs inside withRole(), which picks the database role for
// the request; row-level security then decides what that request may see.
//
// Connection: APP_DATABASE_URL if set, otherwise DATABASE_URL with the user
// swapped for squeezein_app. Its password is APP_DB_PASSWORD if set, else
// derived from the owner password in DATABASE_URL (scripts/migrate.mjs sets
// the same one), so DATABASE_URL is the only variable Railway needs.

export type DbRole = 'app_anon' | 'app_authenticated' | 'app_service';

/**
 * The owner connection string. DATABASE_URL normally; if a reference was
 * added under another name, Railway's other Postgres variables work too.
 */
export function rawDatabaseUrl(): string | null {
  const e = process.env;
  for (const v of [e.DATABASE_URL, e.DATABASE_PRIVATE_URL, e.POSTGRES_URL, e.DATABASE_PUBLIC_URL]) {
    if (v && v.trim()) return v.trim();
  }
  if (e.PGHOST && e.PGUSER) {
    const u = new URL('postgresql://localhost');
    u.hostname = e.PGHOST;
    u.port = e.PGPORT || '5432';
    u.username = e.PGUSER;
    u.password = e.PGPASSWORD || '';
    u.pathname = `/${e.PGDATABASE || 'railway'}`;
    return u.toString();
  }
  return null;
}

/**
 * Railway's Postgres comes with one database, "railway", which may already
 * hold other tables. Squeeze-In keeps its own database, "squeezein", on the
 * same server (scripts/migrate.mjs creates it). Any other database name in
 * the URL (local development, tests) is used as given. SQUEEZEIN_DATABASE
 * overrides the name.
 */
export function appDatabaseName(raw: string): string {
  const current = decodeURIComponent(new URL(raw).pathname.replace(/^\//, ''));
  return process.env.SQUEEZEIN_DATABASE || (current === 'railway' || current === '' ? 'squeezein' : current);
}

export function ownerDatabaseUrl(): string | null {
  const raw = rawDatabaseUrl();
  if (!raw) return null;
  const u = new URL(raw);
  u.pathname = `/${encodeURIComponent(appDatabaseName(raw))}`;
  return u.toString();
}

function appConnectionString(): string {
  if (process.env.APP_DATABASE_URL) return process.env.APP_DATABASE_URL;
  const base = ownerDatabaseUrl();
  if (!base) {
    throw new Error(process.env.DATABASE_URL === ''
      ? 'DATABASE_URL is set but empty: its reference points at a service name that does not exist. '
        + 'Edit it and pick your Postgres service from the list.'
      : 'DATABASE_URL is not set on the app service. In Railway: app service -> Variables -> New Variable -> '
        + 'Add Reference -> your Postgres service -> DATABASE_URL, then click Deploy to apply.');
  }
  const url = new URL(base);
  const password = process.env.APP_DB_PASSWORD || derivedAppPassword(base);
  url.username = 'squeezein_app';
  url.password = password;
  return url.toString();
}

/** Same derivation as scripts/migrate.mjs. Anyone who can read it already has the owner login. */
export function derivedAppPassword(ownerUrl: string): string {
  const owner = decodeURIComponent(new URL(ownerUrl).password);
  return createHash('sha256').update(`squeezein_app:${owner}`).digest('hex');
}

const globalForPool = globalThis as unknown as { squeezeInPool?: pg.Pool; squeezeInRepairAt?: number };

/**
 * If the app login's password doesn't match (28P01), reset it with the owner
 * connection, as scripts/migrate.mjs would. At most once a minute.
 */
async function repairAppLogin(): Promise<boolean> {
  const now = Date.now();
  if (globalForPool.squeezeInRepairAt && now - globalForPool.squeezeInRepairAt < 60_000) return false;
  globalForPool.squeezeInRepairAt = now;
  const owner = ownerDatabaseUrl();
  if (!owner || process.env.APP_DATABASE_URL) return false;
  const client = new pg.Client({ connectionString: owner });
  try {
    await client.connect();
    const exists = await client.query("select 1 from pg_roles where rolname = 'squeezein_app'");
    if (!exists.rowCount) {
      console.error('squeezein_app role is missing: the database migrations have not run');
      return false;
    }
    const pw = client.escapeLiteral(process.env.APP_DB_PASSWORD || derivedAppPassword(owner));
    await client.query(`alter role squeezein_app with login password ${pw}`);
    console.log('reset the squeezein_app login password');
    await globalForPool.squeezeInPool?.end().catch(() => {});
    globalForPool.squeezeInPool = undefined;
    return true;
  } catch (err) {
    console.error('could not repair the squeezein_app login', err);
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}

async function connect(): Promise<pg.PoolClient> {
  try {
    return await pool().connect();
  } catch (err) {
    if ((err as { code?: string }).code === '28P01' && (await repairAppLogin())) return pool().connect();
    throw err;
  }
}

function pool(): pg.Pool {
  globalForPool.squeezeInPool ??= new pg.Pool({ connectionString: appConnectionString(), max: Math.min(Math.max(Number(process.env.DB_POOL_MAX) || 10, 2), 50) });
  return globalForPool.squeezeInPool;
}

const ROLES: readonly DbRole[] = ['app_anon', 'app_authenticated', 'app_service'];

export async function withRole<T>(
  role: DbRole,
  userId: string | null,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  if (!ROLES.includes(role)) throw new Error(`unknown role ${role}`);
  if (role === 'app_authenticated' && !userId) throw new Error('app_authenticated needs a user id');
  const client = await connect();
  try {
    await client.query('begin');
    await client.query(`set local role ${role}`);
    await client.query("select set_config('app.user_id', $1, true)", [userId ?? '']);
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
