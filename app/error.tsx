'use client';

import Link from 'next/link';

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto max-w-md px-6 py-16 text-center">
      <h1 className="text-2xl font-bold">Something went wrong</h1>
      <p className="mt-2 text-slate-600">This page couldn&apos;t load. Please try again in a moment.</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <button onClick={reset} className="btn btn-primary">Try again</button>
        <Link href="/" className="btn btn-secondary">Home</Link>
        <Link href="/shop/login" className="btn btn-secondary">Log in</Link>
      </div>
      <p className="mt-8 text-xs text-slate-500">
        Site owner: open <a className="underline" href="/api/health?details=1">/api/health?details=1</a> to see what is failing.
        {error.digest && <> Error code {error.digest}.</>}
      </p>
    </main>
  );
}
