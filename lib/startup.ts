import 'server-only';
import { spawn } from 'node:child_process';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { hashPassword } from '@/lib/auth';
import { withRole } from '@/lib/db';
import { demoLoaded, loadDemoData } from '@/lib/demo';
import { normalizeEmail } from '@/lib/format';
import { runScheduledJobs } from '@/lib/jobs';

// Runs once when the server starts (instrumentation.ts).

/** ADMIN_EMAIL + ADMIN_PASSWORD → that login exists, has that password, and is an admin. */
async function ensureAdmin(): Promise<void> {
  const email = normalizeEmail(process.env.ADMIN_EMAIL ?? '');
  const password = process.env.ADMIN_PASSWORD ?? '';
  if (!email || password.length < 10) {
    console.warn('ADMIN_EMAIL / ADMIN_PASSWORD (10+ characters) not set: no admin login.');
    return;
  }
  const existing = await withRole('app_service', null, async (db) => {
    const { rows } = await db.query<{ id: string; password_hash: string | null }>(
      'select id, password_hash from public.users where email = $1', [email]);
    return rows[0] ?? null;
  });
  const samePassword = existing?.password_hash ? await bcrypt.compare(password, existing.password_hash) : false;
  const hash = samePassword ? existing!.password_hash : await hashPassword(password);
  await withRole('app_service', null, async (db) => {
    const { rows: [u] } = await db.query<{ id: string }>(
      `insert into public.users (email, password_hash) values ($1, $2)
       on conflict (email) do update set password_hash = excluded.password_hash
       returning id`,
      [email, hash],
    );
    await db.query('insert into public.admins (user_id) values ($1) on conflict do nothing', [u.id]);
  });
  console.log(`admin login ready: ${email}`);
}

/**
 * DEMO_DATA=on loads demo data; off never does. Unset: loads it while the
 * site has no real active shops, unless an admin has removed it before.
 */
async function maybeLoadDemo(): Promise<void> {
  const mode = (process.env.DEMO_DATA ?? '').toLowerCase();
  if (mode === 'off') return;
  if (await demoLoaded()) return;
  const { removed, realShops } = await withRole('app_service', null, async (db) => {
    const { rows: [r] } = await db.query<{ removed: boolean; real_shops: number }>(
      `select exists (select 1 from public.app_settings where key = 'demo_removed') as removed,
              (select count(*)::int from public.shops where status = 'active' and slug not like 'demo-%') as real_shops`,
    );
    return { removed: r.removed, realShops: r.real_shops };
  });
  if (mode !== 'on' && (removed || realShops > 0)) return;
  await loadDemoData();
  console.log('demo data loaded');
}

/**
 * Applies any new migrations (scripts/migrate.mjs, safe to run repeatedly and
 * concurrently). Railway's pre-deploy step does this too; running it here as
 * well means the database is set up even if that step isn't configured.
 */
function migrate(): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(process.cwd(), 'scripts', 'migrate.mjs')], { stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`migrate exited with ${code}`))));
  });
}

let started = false;

export async function startup(): Promise<void> {
  if (started) return;
  started = true;
  try {
    await migrate();
  } catch (err) {
    console.error('database migration failed', err);
  }
  try {
    await ensureAdmin();
    await maybeLoadDemo();
  } catch (err) {
    console.error('startup task failed', err);
  }
  const tick = async () => {
    try {
      const r = await runScheduledJobs();
      if (r && Object.values(r).some((v) => v > 0)) console.log('scheduled jobs', r);
    } catch (err) {
      console.error('scheduled jobs failed', err);
    }
  };
  setTimeout(tick, 5_000);
  setInterval(tick, 60_000).unref();
}
