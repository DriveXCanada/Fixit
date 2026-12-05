import Link from 'next/link';

export default function Home() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-semibold uppercase tracking-wide text-slate-500">Squeeze-In</p>
      <h1 className="text-4xl font-bold leading-tight">Need a mechanic today?</h1>
      <p className="text-lg text-slate-600">
        Halifax shops post their open bay time here, and you book it online. No phoning around.
      </p>
      <p className="rounded-lg bg-slate-100 px-4 py-3 text-slate-700">Opening soon in HRM.</p>
      <p className="text-sm text-slate-600">
        Run a shop? <Link href="/shop/signup" className="font-semibold underline">List it free</Link> or{' '}
        <Link href="/shop/login" className="font-semibold underline">log in</Link>.
      </p>
    </main>
  );
}
