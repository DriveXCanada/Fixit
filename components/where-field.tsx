'use client';

import { useRef, useState } from 'react';

/**
 * "Postal code, address or area" with a "Use my location" button. The phone's
 * position goes in the hidden "near" field (rounded to about 100 m) and the
 * form is submitted; typing a place clears it.
 */
export function WhereField({ where, near, areas }: { where: string; near: string; areas: string[] }) {
  const [nearValue, setNear] = useState(near);
  const [status, setStatus] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const useMyLocation = () => {
    if (!('geolocation' in navigator)) { setStatus("This browser can't share its location. Type a postal code instead."); return; }
    setStatus('Finding you…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const v = `${pos.coords.latitude.toFixed(3)},${pos.coords.longitude.toFixed(3)}`;
        setNear(v);
        if (input.current) input.current.value = 'My location';
        setStatus(null);
        const form = input.current?.form;
        const hidden = form?.querySelector<HTMLInputElement>('input[name=near]');
        if (hidden) hidden.value = v;
        form?.requestSubmit();
      },
      (err) => setStatus(err.code === err.PERMISSION_DENIED
        ? 'Location is turned off for this site. Type a postal code or address instead.'
        : "We couldn't get your location. Type a postal code or address instead."),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  };

  return (
    <div className="block">
      <label htmlFor="where" className="label">Postal code, address or area</label>
      <input id="where" ref={input} className="input" name="where" defaultValue={where} list="areas"
             placeholder="B3H 1A1, 123 Main St or Dartmouth" autoComplete="street-address" required
             onInput={() => setNear('')} />
      <datalist id="areas">{areas.map((a) => <option key={a} value={a} />)}</datalist>
      <input type="hidden" name="near" value={nearValue} />
      <button type="button" onClick={useMyLocation} className="mt-1 text-sm font-semibold text-brand-dark underline">
        📍 Use my location
      </button>
      {status && <p role="status" className="mt-1 text-sm text-slate-600">{status}</p>}
    </div>
  );
}
