import Link from 'next/link';

/** The Squeeze-In mark (dark app icon). */
export function BrandMark({ size = 36, className = '' }: { size?: number; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/brand/icon-dark-96.png" width={size} height={size} alt="" className={`rounded-[22%] ${className}`} />;
}

/** "SQUEEZE-IN" wordmark: white (or ink) with the orange "-IN". */
export function Wordmark({ className = '', light = true }: { className?: string; light?: boolean }) {
  return (
    <span className={`font-display uppercase leading-none tracking-wide ${light ? 'text-white' : 'text-ink'} ${className}`}>
      Squeeze<span className="text-brand">-In</span>
    </span>
  );
}

/** Logo lockup linking home. */
export function Logo({ href = '/', size = 34, tag }: { href?: string; size?: number; tag?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2.5" aria-label="Squeeze-In home">
      <BrandMark size={size} />
      <Wordmark className="text-2xl" />
      {tag && <span className="rounded bg-brand px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-ink">{tag}</span>}
    </Link>
  );
}
