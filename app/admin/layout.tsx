import Link from 'next/link';
import { Logo } from '@/components/brand';
import { requireAdmin } from '@/lib/admin';
import { logOut } from '../shop/actions';

export const metadata = { title: 'Admin · Squeeze-In', robots: { index: false } };

const NAV = [
  ['/admin', 'Dashboard'], ['/admin/shops', 'Shops'], ['/admin/bookings', 'Bookings'],
  ['/admin/reports', 'Monthly reports'], ['/admin/feedback', 'Feedback'], ['/admin/messages', 'Messages'],
  ['/admin/alerts', 'Alerts'], ['/admin/photos', 'Photos'],
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin();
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
            </Link>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
    </div>
  );
}
