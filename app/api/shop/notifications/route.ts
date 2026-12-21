import { getCurrentUser } from '@/lib/auth';
import { notificationsFor } from '@/lib/portal-data';

// Polled by the portal bell every 15 seconds. Signed-in shop members only;
// rows are read under RLS as that member.
export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'signed out' }, { status: 401 });
  const data = await notificationsFor(user.id);
  if (!data) return Response.json({ error: 'no shop' }, { status: 404 });
  return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
}
