import { timingSafeEqual } from 'node:crypto';
import { config } from '@/lib/config';
import { runScheduledJobs } from '@/lib/jobs';

// Optional: the app already runs these every minute. Set CRON_SECRET to
// allow an external scheduler to trigger them with
//   POST /api/cron/run   Authorization: Bearer <CRON_SECRET>
export async function POST(req: Request) {
  const secret = config.cronSecret();
  const given = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!secret || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) {
    return new Response('unauthorized', { status: 401 });
  }
  const result = await runScheduledJobs(true);
  return Response.json({ ok: true, result });
}
