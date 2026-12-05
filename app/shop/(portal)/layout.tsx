import Link from 'next/link';
import { getPortalContext } from '@/lib/shop';
import { logOut } from '../actions';

const NAV = [
  { href: '/shop', label: 'Overview' },
  { href: '/shop/jobs', label: 'Jobs' },
  { href: '/shop/availability', label: 'Availability' },
  { href: '/shop/profile', label: 'Profile' },
];

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const { user, shop } = await getPortalContext();

  return (
    <div className="min-h-dvh bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Squeeze-In</p>
            <p className="truncate font-semibold">{shop?.name ?? user.email}</p>
          </div>
          <form action={logOut}>
            <button className="text-sm font-medium text-slate-600 underline">Log out</button>
          </form>
        </div>
        {shop && (
          <nav className="mx-auto flex max-w-3xl gap-1 overflow-x-auto px-2 pb-2">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href}
                    className="whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">
                {n.label}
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
            {children}
          </>
        ) : (
          <p className="card">This login isn&apos;t linked to a shop.</p>
        )}
      </main>
    </div>
  );
}
