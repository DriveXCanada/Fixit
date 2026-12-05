import Link from 'next/link';
import { Logo } from '@/components/brand';

export function SiteHeader() {
  return (
    <header className="border-b-4 border-brand bg-ink">
      <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
        <Logo />
        <Link href="/shop/login" className="text-sm font-semibold text-steel hover:text-white">For shops</Link>
      </div>
    </header>
  );
}
