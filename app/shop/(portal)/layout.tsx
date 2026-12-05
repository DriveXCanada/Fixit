import Link from 'next/link';
import { currentUserIsAdmin } from '@/lib/admin';
import { portalCounts } from '@/lib/portal-data';
import { getPortalContext } from '@/lib/shop';
import { logOut } from '../actions';

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const { user, shop } = await getPortalContext();
  const counts = shop ? await portalCounts(user.id, shop.id) : null;
  const admin = await currentUserIsAdmin();

  const nav = [
    { href: '/shop', label: 'Overview' },
    { href: '/shop/requests', label: 'Requests', badge: counts?.pending },
    { href: '/shop/bookings', label: 'Bookings', badge: counts?.needs_outcome },
    { href: '/shop/jobs', label: 'Jobs' },
    { href: '/shop/availability', label: 'Availability' },
    { href: '/shop/billing', label: 'Monthly totals' },
    { href: '/shop/profile', label: 'Profile' },
  ];

  return (
    <div className="min-h-dvh bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Squeeze-In</p>
            <p className="truncate font-semibold">{shop?.name ?? user.email}</p>
          </div>
          <div className="flex items-center gap-4">
            {admin && <Link href="/admin" className="text-sm font-medium text-slate-600 underline">Admin</Link>}
            <form action={logOut}>
              <button className="text-sm font-medium text-slate-600 underline">Log out</button>
            </form>
          </div>
        </div>
        {shop && (
          <nav className="mx-auto flex max-w-3xl gap-1 overflow-x-auto px-2 pb-2">
            {nav.map((n) => (
              <Link key={n.href} href={n.href}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">
                {n.label}
                {!!n.badge && (
                  <span className="rounded-full bg-red-600 px-1.5 text-xs font-bold text-white">{n.badge}</span>
                )}
              </Link>
            ))}
          </nav>
        )}
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6">
        {shop ? (
          <>
            {shop.status === 'pending' && (
              <p className="mb-6 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
                Your shop is waiting for review. Set up your jobs and open times now; drivers will see
                them once Squeeze-In activates your shop.
              </p>
            )}
            {shop.status === 'paused' && (
              <p className="mb-6 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-900">
                Your shop is paused and hidden from drivers. Contact Squeeze-In to reactivate it.
              </p>
            )}
            {!!counts?.needs_outcome && (
              <p className="mb-6 rounded-lg bg-blue-50 px-4 py-3 text-sm text-blue-900">
                {counts.needs_outcome} past {counts.needs_outcome === 1 ? 'booking needs' : 'bookings need'} marking
                as completed or no-show. <Link href="/shop/bookings" className="font-semibold underline">Mark them</Link>
              </p>
            )}
            {children}
          </>
        ) : (
          <div className="card space-y-2">
            <p>This login isn&apos;t linked to a shop.</p>
            {admin && <Link href="/admin" className="font-semibold underline">Go to the admin panel</Link>}
          </div>
        )}
      </main>
    </div>
  );
}
