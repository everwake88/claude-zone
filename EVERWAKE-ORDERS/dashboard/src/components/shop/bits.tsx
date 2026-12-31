'use client';
import { Package, ScanBarcode, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cx } from '@/lib/format';
import { useLang, useT } from '@/lib/i18n';
import { amount, byBarcode, useSearch, type ShelfItem, type ShelfState } from '@/lib/shop';
import { Scanner } from './Scanner';

// Pieces the supermarket's pages share

export const itemName = (i: { name_ar: string; name_en?: string | null }, lang: string) => (lang === 'en' && i.name_en) || i.name_ar;

export function Thumb({ src, className = 'size-10' }: { src?: string | null; className?: string }) {
  return src ? <img src={src} alt="" loading="lazy" className={cx('shrink-0 rounded-lg bg-white object-contain', className)} />
    : <span className={cx('flex shrink-0 items-center justify-center rounded-lg bg-paper-sunk text-muted/70', className)}><Package className="size-1/2" strokeWidth={1.5} aria-hidden /></span>;
}

export const STATE: Record<ShelfState, { label: string; dot: string; text: string }> = {
  out: { label: 'Finished', dot: 'bg-critical', text: 'text-critical' },
  low: { label: 'Running low', dot: 'bg-[#D08A1D]', text: 'text-caution' },
  ok: { label: 'Enough', dot: 'bg-positive', text: 'text-ink' },
  new: { label: 'Not counted yet', dot: 'bg-ink/20', text: 'text-muted' }
};

// The shelf, seen from the front: how full it is, with a notch where "running low" starts.
export function Shelf({ item, low }: { item: Pick<ShelfItem, 'left' | 'state' | 'low_at'>; low: number }) {
  if (item.state === 'new' || item.left == null) return <span className="block h-1.5 w-20 rounded-full border border-dashed border-ink/25" aria-hidden />;
  const at = item.low_at ?? low, full = Math.max(at * 4, item.left, 1);
  return (
    <span className="relative block h-1.5 w-20 overflow-hidden rounded-full bg-ink/10" aria-hidden>
      <span className={cx('absolute inset-y-0 start-0 rounded-full', STATE[item.state].dot)} style={{ width: `${Math.max(item.left > 0 ? 5 : 0, (item.left / full) * 100)}%` }} />
      {at > 0 && <span className="absolute inset-y-0 w-0.5 bg-white" style={{ insetInlineStart: `${(at / full) * 100}%` }} />}
    </span>
  );
}

export function SearchBox({ value, onChange, placeholder, onScan, className, autoFocus }: {
  value: string; onChange: (v: string) => void; placeholder: string; onScan?: () => void; className?: string; autoFocus?: boolean;
}) {
  const t = useT();
  return (
    <div className={cx('relative', className)}>
      <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <input type="search" dir="auto" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} autoFocus={autoFocus} enterKeyHint="search"
        className={cx('h-11 w-full rounded-[var(--ui-field-radius)] border border-hairline bg-white ps-9 text-sm text-ink placeholder:text-muted/80 hover:border-ink/25 focus:border-gold focus:outline-none focus:ring-4 focus:ring-gold/15 [&::-webkit-search-cancel-button]:hidden', onScan ? 'pe-14' : 'pe-3')} />
      {onScan && <button type="button" onClick={onScan} title={t('Scan a barcode')} aria-label={t('Scan a barcode')}
        className="absolute end-0 top-0 flex h-11 w-12 items-center justify-center rounded-[var(--ui-field-radius)] text-ink hover:bg-paper active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60"><ScanBarcode className="size-5" aria-hidden /></button>}
    </div>
  );
}

// Finding one product by name, by typing its barcode, or with the camera; a USB scanner types the number and presses Enter
export function FindProduct({ items, onPick, hint, open: startOpen = false }: { items: ShelfItem[]; onPick: (i: ShelfItem) => void; hint?: ReactNode; open?: boolean }) {
  const { t, lang } = useLang();
  const [q, setQ] = useState('');
  const [camera, setCamera] = useState(startOpen);
  const [missing, setMissing] = useState('');
  const find = useMemo(() => byBarcode(items), [items]);
  const found = useSearch(items, q).slice(0, 6);
  const pick = (i: ShelfItem) => { onPick(i); setQ(''); setMissing(''); };
  const scanned = (code: string) => { const i = find(code); if (i) pick(i); else setMissing(code); return !!i; };
  return (
    <div className="space-y-2">
      {camera && <Scanner className="h-52" onScan={scanned} onClose={() => setCamera(false)} />}
      <form onSubmit={e => { e.preventDefault(); if (!q.trim()) return; const i = find(q) || (found.length ? found[0] : undefined); if (i) pick(i); else setMissing(q); }}>
        <SearchBox value={q} onChange={v => { setQ(v); setMissing(''); }} placeholder={t('Find a product by name or barcode')} onScan={camera ? undefined : () => setCamera(true)} />
      </form>
      {missing && <p role="alert" className="text-sm text-critical">{t('No product has the barcode {code}. Add it in Products first.', { code: missing })}</p>}
      {q.trim() && found.length > 0 && (
        <ul className="overflow-hidden rounded-[var(--ui-radius-inner)] border border-hairline bg-white">
          {found.map(i => (
            <li key={i.id} className="border-b border-hairline/70 last:border-0">
              <button type="button" onClick={() => pick(i)} className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-start hover:bg-paper focus-visible:bg-paper focus-visible:outline-none">
                <Thumb src={i.photo} className="size-8" />
                <span className="min-w-0 flex-1 truncate text-sm text-ink" dir="auto">{itemName(i, lang)}</span>
                <span className="shrink-0 text-xs text-muted">{i.left == null ? t('not counted') : t('{q} left', { q: amount(i.left, i.unit, t) })}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {q.trim() && !found.length && !missing && <p className="text-sm text-muted">{t('No product with this name.')}</p>}
      {hint && !q && !missing && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

// long lists show a part, and more when its end comes near: thousands of rows would slow a phone down
export function useWindowed(total: number, key: string, step = 60) {
  const [n, setN] = useState(step);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => setN(step), [key, step]);
  useEffect(() => {
    const el = end.current;
    if (!el || n >= total) return;
    const io = new IntersectionObserver(e => { if (e[0].isIntersecting) setN(x => x + step); }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [n, total, step]);
  return { n, end: <div ref={end} aria-hidden className="h-px" /> };
}
