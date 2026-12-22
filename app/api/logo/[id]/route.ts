import { getCurrentUser } from '@/lib/auth';
import { withRole } from '@/lib/db';

// A shop's logo: public for live shops; the shop itself and the admin can always see it.
const UUID = /^[0-9a-f-]{36}$/;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return new Response('not found', { status: 404 });
  const user = await getCurrentUser();
  const logo = await withRole(user ? 'app_authenticated' : 'app_anon', user?.id ?? null, async (db) =>
    (await db.query<{ mime: string; data: Buffer }>('select mime, data from public.shop_logo($1)', [id])).rows[0]);
  if (!logo) return new Response('not found', { status: 404 });
  return new Response(new Uint8Array(logo.data), {
    headers: {
      'Content-Type': logo.mime,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
