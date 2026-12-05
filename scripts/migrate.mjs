// Applies db/migrations/*.sql in filename order, each once, each in its own
// transaction, and records them in public.schema_migrations.
//
//   DATABASE_URL     owner connection (Railway's Postgres DATABASE_URL). Used
//                    only here, never by the running app.
//   APP_DB_PASSWORD  optional: (re)sets the password of the squeezein_app
//                    login role that the app connects as.
//
// On Railway, run it as the app service's pre-deploy command: npm run migrate
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

if (process.env.RAILWAY_ENVIRONMENT_NAME && !process.env.APP_DB_PASSWORD) {
  console.error('APP_DB_PASSWORD is not set: the app could not log in. Add it to the service variables.');
  process.exit(1);
}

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

  if (process.env.APP_DB_PASSWORD) {
    const pw = client.escapeLiteral(process.env.APP_DB_PASSWORD);
    await client.query(`alter role squeezein_app login password ${pw}`);
    console.log('squeezein_app login password set');
  }
  console.log('migrations up to date');
} finally {
  await client.end();
}
