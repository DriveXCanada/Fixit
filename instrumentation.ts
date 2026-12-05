export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { ownerDatabaseUrl } = await import('./lib/db');
  if (!ownerDatabaseUrl()) {
    console.error('No database connection: add DATABASE_URL to the app service (reference to Postgres DATABASE_URL).');
    return;
  }
  const { startup } = await import('./lib/startup');
  await startup();
}
