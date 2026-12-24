'use client';
import { LocateFixed, Search, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { EW } from './words';

export interface EatQuery { q: string; area: string; mode: '' | 'delivery' | 'pickup'; open: boolean; lat: number | null; lng: number | null }
const WHERE = 'eat-where';

// The search at the top of the directory. A plain form (it works before the
// page's script loads); with it, the switches answer at once and the area is
// remembered for the restaurant's page.
export function EatSearch({ lang, now }: { lang: 'ar' | 'en'; now: EatQuery }) {
  const w = EW[lang];
  const router = useRouter();
  const [busy, start] = useTransition();
  const form = useRef<HTMLFormElement>(null);
  const [area, setArea] = useState(now.area);
  const [geo, setGeo] = useState<'' | 'busy' | 'blocked'>('');
  const [at, setAt] = useState(now.lat != null && now.lng != null ? { lat: now.lat, lng: now.lng } : null);

  const go = (more: { at?: typeof at; area?: string } = {}) => {
    const f = new FormData(form.current!);
    const p = new URLSearchParams();
    const text = (k: string) => String(f.get(k) || '').trim();
    const point = more.at !== undefined ? more.at : at;
    const typed = more.area ?? area.trim();
    if (text('q')) p.set('q', text('q'));
    if (typed) p.set('area', typed); else if (point) { p.set('lat', String(point.lat)); p.set('lng', String(point.lng)); }
    if (text('mode')) p.set('mode', text('mode'));
    if (f.get('open')) p.set('open', '1');
    try {
      const was = JSON.parse(localStorage.getItem(WHERE) || '{}') || {};
      localStorage.setItem(WHERE, JSON.stringify({ ...was, area: typed, at: typed ? null : point, ...(text('mode') ? { mode: text('mode') } : {}) }));
    } catch { /* private mode */ }
    start(() => router.push(`/eat${p.size ? `?${p}` : ''}`, { scroll: false }));
  };
  // the area they gave a restaurant last time
  useEffect(() => {
    if (now.area || now.lat != null) return;
    try { const w0 = JSON.parse(localStorage.getItem(WHERE) || '{}'); if (w0?.area) setArea(w0.area); } catch { /* nothing kept */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const locate = () => {
    if (at) { setAt(null); go({ at: null }); return; }
    if (!navigator.geolocation) { setGeo('blocked'); return; }
    setGeo('busy');
    navigator.geolocation.getCurrentPosition(p => {
      const here = { lat: Math.round(p.coords.latitude * 1e4) / 1e4, lng: Math.round(p.coords.longitude * 1e4) / 1e4 };
      setGeo(''); setArea(''); setAt(here); go({ at: here, area: '' });
    }, () => setGeo('blocked'), { timeout: 12000 });
  };
  const field = 'h-14 w-full rounded-2xl bg-white px-4 text-base text-[#1D1C1A] outline-none placeholder:text-[#6E6A64] focus-visible:ring-4 focus-visible:ring-[#D4A94B]';

  return (
    <form ref={form} action="/eat" method="get" onSubmit={e => { e.preventDefault(); go(); }} aria-busy={busy} className="space-y-4">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3 md:grid-cols-[1fr_1.2fr_auto]">
        <label className="col-span-2 block md:col-span-1">
          <span className="mb-1.5 block text-sm font-medium">{w.area}</span>
          <span className="relative block">
            <input name="area" value={area} onChange={e => { setArea(e.target.value); if (at) setAt(null); }} placeholder={at ? w.nearOn : w.areaHint} dir={area ? 'auto' : undefined} autoComplete="address-level2" className={`${field} pe-14`} />
            <button type="button" onClick={locate} disabled={geo === 'busy'} aria-pressed={!!at} aria-label={at ? w.clear : w.near} title={at ? w.clear : w.near}
              className="absolute end-1.5 top-1.5 flex size-11 items-center justify-center rounded-xl text-[#0B222E] transition-transform duration-150 ease-out active:scale-[.94] disabled:opacity-50">
              {at ? <X className="size-5" aria-hidden /> : <LocateFixed className={`size-5 ${geo === 'busy' ? 'qr-breathe' : ''}`} aria-hidden />}
            </button>
          </span>
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">{w.want}</span>
          <input name="q" defaultValue={now.q} key={now.q} placeholder={w.wantHint} enterKeyHint="search" className={field} />
        </label>
        <button type="submit" className="flex h-14 items-center justify-center gap-2 rounded-2xl bg-[#D4A94B] px-5 text-lg md:px-8 font-semibold text-[#0B222E] transition-transform duration-150 ease-out active:scale-[.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
          <Search className="size-5" aria-hidden /> {w.find}
        </button>
      </div>
      {geo === 'blocked' && <p role="alert" className="text-sm font-medium text-[#FFD9A0]">{w.blocked}</p>}
      <div className="flex flex-wrap items-center gap-2" onChange={() => go()}>
        {(['', 'delivery', 'pickup'] as const).map(m => (
          <label key={m || 'any'} className="flex min-h-11 cursor-pointer items-center rounded-full bg-white/10 px-4 text-[15px] font-medium has-checked:bg-white has-checked:text-[#0B222E] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-[#D4A94B]">
            <input type="radio" name="mode" value={m} defaultChecked={now.mode === m} className="sr-only" />{m ? w[m] : w.any}
          </label>
        ))}
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 px-3 text-[15px] font-medium">
          <input type="checkbox" name="open" value="1" defaultChecked={now.open} className="size-5 accent-[#D4A94B]" />{w.openNow}
        </label>
      </div>
    </form>
  );
}
