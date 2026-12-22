import { appDatabaseName, ownerDatabaseUrl, rawDatabaseUrl, withRole } from '@/lib/db';
import { lastMigrate } from '@/lib/startup';

export const dynamic = 'force-dynamic';

// Railway health check: proves the app can log in as squeezein_app and read
// public data as app_anon.
//
// /api/health?details=1 runs every check and says which one fails, for
// troubleshooting from a phone. It shows only yes/no for settings, never
// their values.
export async function GET(req: Request) {
  if (new URL(req.url).searchParams.has('details')) return details();
  try {
    const activeShops = await withRole('app_anon', null, async (db) => {
      const { rows } = await db.query<{ n: number }>('select count(*)::int as n from public.public_shops');
      return rows[0].n;
    });
    return Response.json({ ok: true, activeShops });
  } catch (err) {
    console.error('health check failed', err);
    return Response.json({ ok: false }, { status: 503 });
  }
}

const EXPECTED = [
  'public.admin_monthly_report(date)',       // 20261205020000
  'public.accept_shop_agreement(uuid,text)',  // 20261205030000
];

async function details() {
  const checks: Record<string, unknown> = {};
  const run = async (name: string, fn: () => Promise<unknown>) => {
    try {
      checks[name] = { ok: true, result: await fn() };
    } catch (err) {
      const e = err as { code?: string; message?: string };
      checks[name] = { ok: false, error: `${e.code ? `[${e.code}] ` : ''}${String(e.message ?? err).slice(0, 300)}` };
    }
  };

  const dbu = process.env.DATABASE_URL;
  const settings = {
    DATABASE_URL: dbu === undefined ? 'missing' : dbu.trim() === '' ? 'set but EMPTY (reference points nowhere)' : 'set',
    database_connection_found: !!ownerDatabaseUrl(),
    app_database: rawDatabaseUrl() ? appDatabaseName(rawDatabaseUrl()!) : null,
    // Names only, never values: shows what this service can see.
    database_variable_names: Object.keys(process.env).filter((k) => /^(DATABASE|PG|POSTGRES)/i.test(k)).sort(),
    railway_service: process.env.RAILWAY_SERVICE_NAME ?? null,
    APP_DB_PASSWORD_optional: !!process.env.APP_DB_PASSWORD,
    ADMIN_EMAIL: !!process.env.ADMIN_EMAIL,
    ADMIN_PASSWORD_10_plus_chars: (process.env.ADMIN_PASSWORD ?? '').length >= 10,
  };

  await run('public data (app_anon)', () => withRole('app_anon', null, async (db) =>
    (await db.query('select count(*)::int as n from public.public_shops')).rows[0].n));
  await run('server data (app_service)', () => withRole('app_service', null, async (db) =>
    (await db.query('select count(*)::int as shops from public.shops')).rows[0]));
  await run('admin logins', () => withRole('app_service', null, async (db) =>
    (await db.query('select count(*)::int as n from public.admins')).rows[0].n));
  await run('database up to date', () => withRole('app_anon', null, async (db) => {
    const { rows } = await db.query<{ f: string; ok: boolean }>(
      'select f, to_regprocedure(f) is not null as ok from unnest($1::text[]) f', [EXPECTED]);
    const missing = rows.filter((r) => !r.ok).map((r) => r.f);
    if (missing.length) throw new Error(`missing ${missing.join(', ')}: the migration has not run`);
    return true;
  }));
  // The database clock should match the app's: every saved time (requests, approvals, texts) comes from it.
  await run('database clock', () => withRole('app_anon', null, async (db) => {
    const r = (await db.query<{ db_now: Date; stmt_now: Date }>('select now() as db_now, clock_timestamp() as stmt_now')).rows[0];
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Halifax', dateStyle: 'medium', timeStyle: 'short' });
    const driftMin = Math.round((new Date(r.stmt_now).getTime() - Date.now()) / 60000);
    if (Math.abs(driftMin) > 2) throw new Error(`database clock is ${driftMin} minutes off the app server (${fmt.format(r.stmt_now)})`);
    return fmt.format(r.stmt_now);
  }));
  await run('Halifax time zone', async () =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Halifax', dateStyle: 'medium', timeStyle: 'short' }).format(new Date()));

  const ok = Object.values(checks).every((c) => (c as { ok: boolean }).ok);
  return Response.json({
    ok,
    version: (process.env.RAILWAY_GIT_COMMIT_SHA ?? 'unknown').slice(0, 7),
    settings,
    migration_on_start: lastMigrate(),
    checks,
  }, { headers: { 'Cache-Control': 'no-store' } });
}
