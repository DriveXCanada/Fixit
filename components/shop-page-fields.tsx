import { DAY_NAMES, type OpeningHours, type ShopLinks } from '@/lib/shop-page';

/** About, links and opening hours for a shop's public page. */
export function ShopPageFields({ about, links, hours, disabled }: {
  about: string | null; links: ShopLinks; hours: OpeningHours; disabled?: boolean;
}) {
  const link = (name: keyof ShopLinks, label: string, placeholder: string) => (
    <label className="block">
      <span className="label">{label} <span className="font-normal text-slate-500">(optional)</span></span>
      <input className="input" name={name} defaultValue={links[name] ?? ''} placeholder={placeholder} maxLength={300} disabled={disabled} />
    </label>
  );
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="label">About your shop <span className="font-normal text-slate-500">(optional)</span></span>
        <textarea className="input" name="about" rows={3} maxLength={1000} defaultValue={about ?? ''} disabled={disabled}
                  placeholder="Family-run since 1998. Licensed technicians, all makes, free courtesy check with every oil change." />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        {link('website', 'Website', 'www.yourshop.ca')}
        {link('facebook', 'Facebook', 'facebook.com/yourshop or @yourshop')}
        {link('instagram', 'Instagram', '@yourshop')}
        {link('tiktok', 'TikTok', '@yourshop')}
      </div>
      <fieldset>
        <legend className="label">Opening hours</legend>
        <p className="hint mb-2">Untick days you&apos;re closed. Drivers see these on your page, with &ldquo;Open now&rdquo; or &ldquo;Closed now&rdquo;.</p>
        <div className="space-y-2">
          {DAY_NAMES.map((day, i) => {
            const d = String(i + 1) as keyof OpeningHours;
            const v = hours[d];
            return (
              <div key={day} className="flex flex-wrap items-center gap-2">
                <label className="flex w-32 items-center gap-2 text-sm font-medium">
                  <input type="checkbox" name={`open_${d}`} defaultChecked={!!v || (!Object.keys(hours).length && i < 5)} className="h-4 w-4" disabled={disabled} />
                  {day}
                </label>
                <input className="input w-32" type="time" name={`from_${d}`} defaultValue={v?.open ?? '08:00'} disabled={disabled} aria-label={`${day} opens`} />
                <span className="text-sm text-slate-500">to</span>
                <input className="input w-32" type="time" name={`to_${d}`} defaultValue={v?.close ?? '17:00'} disabled={disabled} aria-label={`${day} closes`} />
              </div>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}
