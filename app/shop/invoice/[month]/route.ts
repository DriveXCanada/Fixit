import { getCurrentUser } from '@/lib/auth';
import { withRole } from '@/lib/db';
import { buildInvoicePdf, invoiceFilename, loadInvoice } from '@/lib/invoice';

// The signed-in shop's own invoice for a month, as a PDF.
export async function GET(_req: Request, { params }: { params: Promise<{ month: string }> }) {
  const { month } = await params;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return new Response('not found', { status: 404 });
  const user = await getCurrentUser();
  if (!user) return Response.redirect(new URL('/shop/login', _req.url), 303);
  const shopId = await withRole('app_authenticated', user.id, async (db) =>
    (await db.query<{ shop_id: string }>('select shop_id from public.shop_users where user_id = $1 order by created_at limit 1', [user.id])).rows[0]?.shop_id);
  if (!shopId) return new Response('not found', { status: 404 });
  const { data, logo } = await loadInvoice(user.id, shopId, month);
  const pdf = await buildInvoicePdf(data, logo);
  return new Response(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${invoiceFilename(data)}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
