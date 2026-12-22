import { isAdmin } from '@/lib/admin';
import { getCurrentUser } from '@/lib/auth';
import { buildInvoicePdf, invoiceFilename, loadInvoice } from '@/lib/invoice';

// Any shop's invoice for a month (admin only; shop_invoice() checks).
const UUID = /^[0-9a-f-]{36}$/;

export async function GET(req: Request, { params }: { params: Promise<{ shop: string; month: string }> }) {
  const { shop, month } = await params;
  if (!UUID.test(shop) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return new Response('not found', { status: 404 });
  const user = await getCurrentUser();
  if (!user || !(await isAdmin(user.id))) return new Response('not found', { status: 404 });
  const { data, logo } = await loadInvoice(user.id, shop, month);
  const pdf = await buildInvoicePdf(data, logo);
  return new Response(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${new URL(req.url).searchParams.has('view') ? 'inline' : 'attachment'}; filename="${invoiceFilename(data)}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
