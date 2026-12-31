'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useT } from './client';

type Hit = { id: string; title: string; sub: string };
/** find a customer by name or phone, or type a new one: the form gets customer_id, or customer_name and customer_phone */
export function CustomerPicker({ value }: { value?: Hit | null }) {
  const t = useT(); const id = useId(); const [picked, setPicked] = useState<Hit | null>(value ?? null); const [q, setQ] = useState(''); const [hits, setHits] = useState<Hit[]>([]); const [open, setOpen] = useState(false); const [at, setAt] = useState(-1); const box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (q.trim().length < 2) { setHits([]); return; } const c = new AbortController(); const k = setTimeout(async () => { try { const r = await fetch(`/api/search?kind=customers&q=${encodeURIComponent(q)}`, { signal: c.signal }); setHits(await r.json()); setAt(-1); } catch { /* typed again */ } }, 160); return () => { clearTimeout(k); c.abort(); }; }, [q]);
  if (picked) return (
    <div className="field"><span className="label">{t('Customer', 'العميل')}</span><div className="flex items-center justify-between gap-2 min-h-[36px] rounded-lg bg-well px-3 py-1.5"><input type="hidden" name="customer_id" value={picked.id} /><span className="min-w-0 truncate"><bdi className="font-medium">{picked.title}</bdi> <bdi className="text-muted text-[13px] ltr">{picked.sub}</bdi></span><button type="button" className="icon-btn sm" aria-label={t('Choose another customer', 'اختيار عميل آخر')} onClick={() => { setPicked(null); setQ(''); setTimeout(() => box.current?.focus(), 0); }}><X /></button></div></div>);
  const pick = (h: Hit) => { setPicked(h); setOpen(false); };
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div className="field relative"><label htmlFor={id}>{t('Customer', 'العميل')}</label>
        <input ref={box} id={id} name="customer_name" className="input" autoComplete="off" value={q} required placeholder={t('Name or phone', 'الاسم أو التليفون')} role="combobox" aria-expanded={open && hits.length > 0} aria-controls={`${id}-l`} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setAt((n) => Math.min(n + 1, hits.length - 1)); } if (e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => Math.max(n - 1, 0)); } if (e.key === 'Enter' && at >= 0) { e.preventDefault(); pick(hits[at]); } if (e.key === 'Escape') setOpen(false); }} />
        {open && hits.length > 0 && <ul id={`${id}-l`} role="listbox" className="absolute top-full inset-x-0 z-20 mt-1 bg-white border border-line-2 rounded-xl p-1 shadow-[0_12px_32px_rgb(11_34_46/0.16)] max-h-60 overflow-y-auto">{hits.map((h, i) => <li key={h.id} role="option" aria-selected={i === at} className={`px-3 py-2 rounded-lg cursor-pointer ${i === at ? 'bg-well' : ''}`} onMouseMove={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); pick(h); }}><bdi className="block font-medium">{h.title}</bdi><bdi className="sub ltr">{h.sub}</bdi></li>)}</ul>}</div>
      <div className="field"><label htmlFor={`${id}-p`}>{t('Phone, if they are new', 'التليفون لو عميل جديد')}</label><input id={`${id}-p`} name="customer_phone" type="tel" className="input ltr" placeholder="01012345678" /></div>
    </div>);
}
