// Applies db/migrations/*.sql in filename order, each once, each in its own
// transaction, and records them in public.schema_migrations.
//
//   DATABASE_URL     owner connection (Railway's Postgres DATABASE_URL). Used
//                    only here, never by the running app.
//   APP_DB_PASSWORD  optional: the password for the squeezein_app login role
//                    the app connects as. If unset, it is derived from the
//                    owner password in DATABASE_URL (same as lib/db.ts).
//
// On Railway, run it as the app service's pre-deploy command: npm run migrate
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import pg from 'pg';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');
// Same lookups as rawDatabaseUrl() / appDatabaseName() in lib/db.ts.
function rawDatabaseUrl() {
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
const raw = rawDatabaseUrl();
if (!raw) {
  console.error('DATABASE_URL is not set: add it to the app service as a reference to the Postgres DATABASE_URL');
  process.exit(1);
}
const current = decodeURIComponent(new URL(raw).pathname.replace(/^\//, ''));
const dbName = process.env.SQUEEZEIN_DATABASE || (current === 'railway' || current === '' ? 'squeezein' : current);
const target = new URL(raw);
target.pathname = `/${encodeURIComponent(dbName)}`;
const url = target.toString();

// Create Squeeze-In's own database on the server if it isn't there yet.
if (dbName !== current) {
  const admin = new pg.Client({ connectionString: raw });
  await admin.connect();
  try {
    const { rowCount } = await admin.query('select 1 from pg_database where datname = $1', [dbName]);
    if (!rowCount) {
      await admin.query(`create database ${admin.escapeIdentifier(dbName)}`);
      console.log(`created database ${dbName}`);
    }
  } catch (err) {
    if (err.code !== '42P04') throw err; // created by a concurrent run
  } finally {
    await admin.end();
  }
}

const appPassword = process.env.APP_DB_PASSWORD
  || createHash('sha256').update(`squeezein_app:${decodeURIComponent(new URL(url).password)}`).digest('hex');

const client = new pg.Client({ connectionString: url });
await client.connect();

try {
  // One deploy at a time.
  await client.query('select pg_advisory_lock(727274)');
  await client.query(`create table if not exists public.schema_migrations (
    version text primary key,
    applied_at timestamptz not null default now()
  )`);
  await client.query('revoke all on public.schema_migrations from public');

  const applied = new Set(
    (await client.query('select version from public.schema_migrations')).rows.map((r) => r.version),
  );
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await readFile(path.join(dir, file), 'utf8');
    process.stdout.write(`applying ${file} ... `);
    try {
      await client.query('begin');
      await client.query(sql);
      await client.query('insert into public.schema_migrations (version) values ($1)', [file]);
      await client.query('commit');
      console.log('ok');
    } catch (err) {
      await client.query('rollback');
      console.log('FAILED');
      throw err;
    }
  }

  await client.query(`alter role squeezein_app login password ${client.escapeLiteral(appPassword)}`);
  console.log('squeezein_app login password set');
  console.log('migrations up to date');
} finally {
  await client.end();
}
