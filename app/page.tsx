import Link from 'next/link';
import { BrandMark, Wordmark } from '@/components/brand';
import { SearchForm } from '@/components/search-form';
import { ymd } from '@/lib/time';

export const dynamic = 'force-dynamic';

const STEPS = [
  ['Search', 'Enter your postal code and what you need done.'],
  ['Pick a time', 'See which shops near you have an open bay, today or this week.'],
  ['Get confirmed', 'The shop accepts and you get a text. No phoning around.'],
];

export default function Home() {
  const today = ymd();
  return (
    <div className="min-h-dvh bg-ink">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-6 pt-6">
        <Link href="/" className="inline-flex items-center gap-3" aria-label="Squeeze-In home">
          <BrandMark size={40} />
          <Wordmark className="text-3xl" />
        </Link>
        <Link href="/shop/login" className="text-sm font-semibold text-steel hover:text-white">Shop login</Link>
      </header>

      <main>
        <section className="mx-auto grid max-w-5xl gap-10 px-6 pb-16 pt-10 md:grid-cols-2 md:items-center md:pt-16">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.25em] text-steel">Halifax · Dartmouth · Bedford</p>
            <h1 className="mt-3 text-5xl text-white md:text-7xl">
              Need a mechanic <span className="text-brand">today?</span>
            </h1>
            <p className="mt-5 max-w-md text-lg text-slate-300">
              Local shops post their open bay time. You pick a slot and book it in under a minute.
            </p>
          </div>
          <div className="rounded-xl border-t-4 border-brand bg-white p-5 shadow-2xl shadow-black/40">
            <SearchForm date={today} today={today} />
          </div>
        </section>

        <section className="bg-white">
          <ol className="mx-auto grid max-w-5xl gap-6 px-6 py-12 sm:grid-cols-3">
            {STEPS.map(([title, body], i) => (
              <li key={title} className="flex gap-4">
                <span className="font-display text-4xl leading-none text-brand">{i + 1}</span>
                <div>
                  <h2 className="font-display text-xl uppercase tracking-wide">{title}</h2>
                  <p className="mt-1 text-slate-600">{body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="border-t-4 border-brand bg-ink">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-10">
            <div>
              <h2 className="font-display text-3xl uppercase text-white">Run a shop?</h2>
              <p className="mt-1 text-slate-300">Fill empty bay time. Free to join, $4.99 only when a booking is completed.</p>
            </div>
            <div className="flex gap-3">
              <Link href="/shop/signup" className="btn btn-primary">List your shop</Link>
              <Link href="/shop/login" className="btn border border-white/30 text-white hover:bg-white/10">Shop login</Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-ink pb-8 text-center text-xs text-steel">
        <Link href="/agreement" className="hover:text-white">Shop service agreement</Link>
        <p className="mt-2">
          A <a href="https://drivexcanada.com" className="font-bold text-white/80 hover:text-white">DriveX</a> product
        </p>
      </footer>
    </div>
  );
}
