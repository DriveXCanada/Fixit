'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

/** Re-fetches the page's server data every `seconds` (new requests, status changes). */
export function AutoRefresh({ seconds = 30 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return null;
}

/** "23 min left" until `to`, updating live. */
export function Countdown({ to }: { to: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);
  if (now === null) return null;
  const mins = Math.ceil((new Date(to).getTime() - now) / 60_000);
  if (mins <= 0) return <span className="font-semibold text-red-700">Expired</span>;
  return (
    <span className={`font-semibold ${mins <= 10 ? 'text-red-700' : 'text-amber-700'}`}>
      {mins} min left to answer
    </span>
  );
}
