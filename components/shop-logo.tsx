import { logoUrl } from '@/lib/logo-url';

/** A shop's logo in a white rounded box, or nothing if it has none. */
export function ShopLogo({ shopId, updatedAt, name, size = 48 }: {
  shopId: string; updatedAt: Date | string | null | undefined; name: string; size?: number;
}) {
  const url = logoUrl(shopId, updatedAt);
  if (!url) return null;
  return (
    <span className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white"
          style={{ width: size, height: size }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={`${name} logo`} width={size} height={size} loading="lazy" className="h-full w-full object-contain p-0.5" />
    </span>
  );
}
