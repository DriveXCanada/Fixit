import pg from 'pg';

// The app connects as squeezein_app, a login role with no privileges of its
// own. Every query runs inside withRole(), which picks the database role for
// the request; row-level security then decides what that request may see.
//
// Connection: APP_DATABASE_URL if set, otherwise DATABASE_URL with the user
// and password swapped for squeezein_app / APP_DB_PASSWORD.

export type DbRole = 'app_anon' | 'app_authenticated' | 'app_service';

function appConnectionString(): string {
  if (process.env.APP_DATABASE_URL) return process.env.APP_DATABASE_URL;
  const base = process.env.DATABASE_URL;
  const password = process.env.APP_DB_PASSWORD;
  if (!base || !password) throw new Error('Set APP_DATABASE_URL, or DATABASE_URL and APP_DB_PASSWORD');
  const url = new URL(base);
  url.username = 'squeezein_app';
  url.password = password;
  return url.toString();
}

const globalForPool = globalThis as unknown as { squeezeInPool?: pg.Pool };

function pool(): pg.Pool {
  globalForPool.squeezeInPool ??= new pg.Pool({ connectionString: appConnectionString(), max: 10 });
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
  const client = await pool().connect();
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
