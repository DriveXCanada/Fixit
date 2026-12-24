import Link from 'next/link';
import { Logo } from '@/components/brand';
import { requireAdmin } from '@/lib/admin';
import { withRole } from '@/lib/db';
import { logOut } from '../shop/actions';

export const metadata = { title: 'Admin · Squeeze-In', robots: { index: false } };

const NAV = [
  ['/admin', 'Dashboard'], ['/admin/shops', 'Shops'], ['/admin/services', 'Services'], ['/admin/bookings', 'Bookings'],
  ['/admin/reports', 'Monthly reports'], ['/admin/invoices', 'Invoices'], ['/admin/inbox', 'Inbox'], ['/admin/shop-messages', 'Message shops'], ['/admin/feedback', 'Feedback'], ['/admin/messages', 'Sent log'],
  ['/admin/featured', 'Featured'], ['/admin/alerts', 'Alerts'], ['/admin/photos', 'Photos'],
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin();
  const { unread, featured, overdue, replies, services } = await withRole('app_authenticated', admin.id, async (db) =>
    (await db.query<{ unread: number; featured: number; overdue: number; replies: number; services: number }>(
      `select (select count(*)::int from public.inbound_messages where read_at is null) as unread,
              (select count(*)::int from public.featured_slots where status = 'requested') as featured,
              (select count(*)::int from public.admin_unpaid_invoices() u
                where (u.month + interval '1 month 7 days')::date < (now() at time zone 'America/Halifax')::date) as overdue,
              (select count(*)::int from public.shop_message_replies where not from_admin and admin_read_at is null) as replies,
              (select count(*)::int from public.service_types where pending) as services`)).rows[0]);
  const badges: Record<string, number> = { '/admin/inbox': unread, '/admin/featured': featured, '/admin/invoices': overdue, '/admin/shop-messages': replies, '/admin/services': services };
  return (
    <div className="min-h-dvh bg-slate-50">
      <header className="border-b-4 border-brand bg-ink text-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
          <div className="space-y-1">
            <Logo href="/admin" size={30} tag="Admin" />
            <p className="text-xs text-steel">{admin.email}</p>
          </div>
          <form action={logOut}><button className="text-sm underline">Log out</button></form>
        </div>
        <nav className="mx-auto flex max-w-5xl gap-1 overflow-x-auto px-2 pb-2">
          {NAV.map(([href, label]) => (
            <Link key={href} href={href} className="whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium text-slate-200 hover:bg-ink-soft hover:text-white">
              {label}
              {badges[href] > 0 && (
                <span className="ml-1.5 rounded-full bg-brand px-1.5 py-0.5 text-xs font-bold text-ink">{badges[href]}</span>
              )}
            </Link>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
    </div>
  );
}
