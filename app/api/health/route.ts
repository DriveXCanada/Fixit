import { withRole } from '@/lib/db';

export const dynamic = 'force-dynamic';

// Railway health check: proves the app can log in as squeezein_app and read
// public data as app_anon.
export async function GET() {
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
