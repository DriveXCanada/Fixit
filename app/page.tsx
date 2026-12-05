import Link from 'next/link';
import { SearchForm } from '@/components/search-form';
import { ymd } from '@/lib/time';

export const dynamic = 'force-dynamic';

export default function Home() {
  const today = ymd();
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-6 px-6 py-12">
      <div>
        <p className="text-sm font-semibold uppercase tracking-wide text-slate-500">Squeeze-In · Halifax</p>
        <h1 className="mt-2 text-4xl font-bold leading-tight">Need a mechanic today?</h1>
        <p className="mt-3 text-lg text-slate-600">
          See which shops near you have an open bay, pick a time and request it. No phoning around.
        </p>
      </div>
      <div className="card shadow-sm">
        <SearchForm date={today} today={today} />
      </div>
      <p className="text-sm text-slate-600">
        Run a shop? <Link href="/shop/signup" className="font-semibold underline">List it free</Link> ·{' '}
        <Link href="/shop/login" className="font-semibold underline">Shop login</Link>
      </p>
    </main>
  );
}
