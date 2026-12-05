import Link from 'next/link';

export function SiteHeader() {
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
        <Link href="/" className="text-lg font-bold">Squeeze-In</Link>
        <Link href="/shop/login" className="text-sm font-medium text-slate-600 underline">For shops</Link>
      </div>
    </header>
  );
}
