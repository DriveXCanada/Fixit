import { getCurrentUser } from '@/lib/auth';
import { withRole } from '@/lib/db';

// Serves a booking photo. Drivers use ?t=<status-link token>; signed-in shop
// members and admins are checked by row-level security on booking_photos.

const UUID = /^[0-9a-f-]{36}$/;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return new Response('not found', { status: 404 });
  const token = new URL(req.url).searchParams.get('t');
  let photo: { content_type: string; bytes: Buffer } | undefined;
  if (token && UUID.test(token)) {
    photo = await withRole('app_anon', null, async (db) =>
      (await db.query('select content_type, bytes from public.booking_photo_for_token($1, $2)', [token, id])).rows[0]);
  } else {
    const user = await getCurrentUser();
    if (user) {
      photo = await withRole('app_authenticated', user.id, async (db) =>
        (await db.query('select content_type, bytes from public.booking_photos where id = $1', [id])).rows[0]);
    }
  }
  if (!photo) return new Response('not found', { status: 404 });
  return new Response(new Uint8Array(photo.bytes), {
    headers: {
      'Content-Type': photo.content_type,
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
    },
  });
}
