/** OpenStreetMap embed (free, no key) with directions links. */
export function ShopMap({ name, address, lat, lng }: { name: string; address: string; lat: number | null; lng: number | null }) {
  const dest = encodeURIComponent(address);
  const google = `https://www.google.com/maps/dir/?api=1&destination=${dest}`;
  const apple = `https://maps.apple.com/?daddr=${dest}`;
  const box = lat != null && lng != null
    ? [lng - 0.008, lat - 0.004, lng + 0.008, lat + 0.004].map((n) => n.toFixed(5)).join(',')
    : null;
  return (
    <div className="space-y-2">
      {box && (
        <iframe
          title={`Map showing ${name}`}
          className="h-56 w-full rounded-lg border border-slate-200"
          loading="lazy"
          referrerPolicy="no-referrer"
          src={`https://www.openstreetmap.org/export/embed.html?bbox=${box}&layer=mapnik&marker=${lat!.toFixed(5)},${lng!.toFixed(5)}`}
        />
      )}
      <div className="flex flex-wrap gap-2">
        <a className="btn btn-secondary text-sm" href={google} target="_blank" rel="noreferrer">Directions (Google Maps)</a>
        <a className="btn btn-secondary text-sm" href={apple} target="_blank" rel="noreferrer">Directions (Apple Maps)</a>
      </div>
    </div>
  );
}
