'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { markNotificationsSeen } from '@/app/shop/actions';
import type { ShopNotification } from '@/lib/portal-data';

type Data = { unread: number; items: ShopNotification[] };

const ICON: Record<string, string> = {
  request: '🔔', driver_text: '💬', answered: '✅', cancelled: '❌', suggested: '📅', expired: '⏰', featured: '★', auto_completed: '🌙', billing: '💳', announcement: '📣', service_type: '🧰',
};
const SOUND_KEY = 'squeezein-sound';
const POLL_MS = 15_000;

function ago(iso: string, now: number): string {
  const min = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: 'America/Halifax' });
}

/** A short chime made in the browser (no sound file). New requests get a brighter, louder two-note chime. */
function chime(ctx: AudioContext, loud: boolean) {
  const notes = loud ? [659.25, 880, 1318.5] : [880];
  const start = ctx.currentTime + 0.02;
  notes.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const t = start + i * 0.16;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(loud ? 0.35 : 0.15, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.65);
  });
}

/**
 * Portal bell: new requests, driver texts, cancellations, approvals. Checks
 * every 15 seconds, shows the count in the tab title, and plays a chime when
 * something new arrives if sound is turned on for this device.
 */
export function NotificationBell({ initial }: { initial: Data }) {
  const router = useRouter();
  const [data, setData] = useState<Data>(initial);
  const [open, setOpen] = useState(false);
  const [sound, setSound] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const known = useRef(new Set(initial.items.map((i) => i.id)));
  const ctx = useRef<AudioContext | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  const audio = useCallback((): AudioContext | null => {
    if (!ctx.current) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx.current = new AC();
    }
    return ctx.current;
  }, []);

  // Sound setting is remembered per device.
  useEffect(() => {
    const on = localStorage.getItem(SOUND_KEY) === 'on';
    setSound(on);
    if (!on) return;
    // Browsers only allow sound after a click on the page: unlock on the first one.
    const unlock = () => { void audio()?.resume().then(() => setBlocked(false)); };
    const c = audio();
    if (c && c.state !== 'running') setBlocked(true);
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  }, [audio]);

  // Tab title: "(2) Requests · Squeeze-In".
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s*/, '');
    document.title = data.unread ? `(${data.unread}) ${base}` : base;
  }, [data.unread]);

  // Poll for new events.
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      try {
        const res = await fetch('/api/shop/notifications', { cache: 'no-store' });
        if (!res.ok || stopped) return;
        const next = (await res.json()) as Data;
        const fresh = next.items.filter((i) => !known.current.has(i.id));
        next.items.forEach((i) => known.current.add(i.id));
        setData(next);
        setNow(Date.now());
        if (fresh.length) {
          router.refresh();  // update the page's lists and badges too
          if (localStorage.getItem(SOUND_KEY) === 'on') {
            const c = audio();
            if (c && c.state === 'running') chime(c, fresh.some((i) => i.kind === 'request'));
            else setBlocked(true);
          }
        }
      } catch { /* offline: try again next time */ }
    };
    const id = setInterval(tick, POLL_MS);
    return () => { stopped = true; clearInterval(id); };
  }, [audio, router]);

  // Close the panel on outside click / Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    setNow(Date.now());
    if (next && data.unread) {
      // Opening the box marks everything read for this person; the highlights stay until it closes.
      void markNotificationsSeen();
      setData((d) => ({ ...d, unread: 0 }));
    }
    if (!next) setData((d) => ({ ...d, items: d.items.map((i) => ({ ...i, unread: false })) }));
  };

  const toggleSound = async () => {
    const on = !sound;
    setSound(on);
    localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
    if (on) {
      const c = audio();
      if (c) { await c.resume(); chime(c, true); }  // play it once so they know what it sounds like
      setBlocked(false);
    }
  };

  return (
    <div ref={panel} className="relative">
      <button type="button" onClick={toggle} aria-expanded={open}
              aria-label={data.unread ? `Notifications, ${data.unread} new` : 'Notifications'}
              className="relative rounded-md p-1.5 text-white hover:bg-ink-soft">
        <svg aria-hidden viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {data.unread > 0 && (
          <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-brand px-1 text-center text-xs font-bold leading-5 text-ink">
            {data.unread > 99 ? '99+' : data.unread}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed inset-x-2 top-16 z-50 overflow-hidden sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-96 rounded-lg border border-slate-200 bg-white text-ink shadow-xl">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-2">
            <p className="font-semibold">Notifications</p>
            <button type="button" onClick={toggleSound}
                    className={`rounded-full px-2.5 py-1 text-xs font-semibold ${sound ? 'bg-brand text-ink' : 'bg-slate-100 text-slate-700'}`}
                    aria-pressed={sound} title={sound ? 'Tap to turn the chime off on this device' : 'Chime on this device when something comes in'}>
              {sound ? '🔊 Sound on' : '🔈 Turn on sound'}
            </button>
          </div>
          {sound && blocked && (
            <p className="border-b border-slate-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
              Your browser needs one click on this page before it can play sound.
            </p>
          )}
          {data.items.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-slate-600">Nothing yet. New requests will show up here.</p>
          ) : (
            <ul className="max-h-[60vh] divide-y divide-slate-100 overflow-y-auto">
              {data.items.map((n) => (
                <li key={n.id}>
                  <Link href={n.link} onClick={() => setOpen(false)}
                        className={`flex gap-3 px-4 py-3 text-sm hover:bg-slate-50 ${n.unread ? 'bg-brand-tint' : ''}`}>
                    <span aria-hidden className="text-base">{ICON[n.kind] ?? '•'}</span>
                    <span className="min-w-0 flex-1">
                      <span className={n.unread ? 'font-semibold' : ''}>{n.title}</span>
                      <span className="block text-xs text-slate-500">{ago(n.created_at, now)}</span>
                    </span>
                    {n.unread && <span aria-label="new" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand" />}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <p className="border-t border-slate-200 px-4 py-2 text-xs text-slate-500">
            Keep this page open and we&apos;ll {sound ? 'chime' : 'update the count'} when something comes in.
            Texts and emails still go out as set in <Link href="/shop/profile#alerts" className="underline" onClick={() => setOpen(false)}>Profile</Link>.
          </p>
        </div>
      )}
    </div>
  );
}
