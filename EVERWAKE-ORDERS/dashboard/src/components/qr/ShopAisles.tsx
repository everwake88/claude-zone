'use client';
import { ArrowLeft, Package, Search, X } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useWindowed } from '@/components/shop/windowed';
import { useSearch } from '@/lib/shop';
import type { QrItem, QrMenuData } from './QrMenu';

// A supermarket's shelves on the customer's phone (021): the search is always at hand, the sections are
// tiles, and one section opens at a time. There are thousands of products, so a list draws only the part
// near the screen. The phone's back button goes from a section back to the tiles.
const W = {
  ar: {
    search: 'دور على أي صنف', clear: 'امسح', aisles: 'الأقسام', all: 'الكل', next: 'القسم اللي بعده', soldOut: 'خلص',
    left: (q: string) => `فاضل ${q} بس`, allOfIt: 'ده كل اللي عندنا', results: (q: string) => `نتايج «${q}»`,
    none: (q: string) => `مفيش حاجة باسم «${q}»`, noneSub: 'جرب كلمة أقصر، أو دور في الأقسام.', empty: 'الأصناف هتظهر هنا قريب.'
  },
  en: {
    search: 'Search for any product', clear: 'Clear', aisles: 'Sections', all: 'All', next: 'Next section', soldOut: 'Sold out',
    left: (q: string) => `Only ${q} left`, allOfIt: 'That’s all we have', results: (q: string) => `Results for “${q}”`,
    none: (q: string) => `Nothing called “${q}”`, noneSub: 'Try a shorter word, or look through the sections.', empty: 'The products will show here soon.'
  }
};
export interface ShelfTools {
  nameOf: (i: QrItem) => string; count: (n: number) => string; amount: (n: number, unit: string) => string;
  price: (i: QrItem) => ReactNode; add: (i: QrItem) => ReactNode;          // the price, and the "+" that becomes − 2 +
  open: (i: QrItem) => void; inBag: (i: QrItem) => string; full: (i: QrItem) => boolean;
}

const fromHash = () => { const m = /^#section-(\d+)$/.exec(window.location.hash); return m ? Number(m[1]) : null; };

export function ShopAisles({ data, lang, tools }: { data: QrMenuData; lang: 'ar' | 'en'; tools: ShelfTools }) {
  const w = W[lang];
  const cats = data.categories;
  const [aisle, setAisle] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const asked = useDeferredValue(q.trim());
  const top = useRef<HTMLDivElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const all = useMemo(() => cats.flatMap(c => c.items), [cats]);
  const found = useSearch(all, asked);
  // with one section there is nothing to choose between
  const now = cats.length === 1 ? 0 : aisle != null && cats[aisle] ? aisle : null;
  const shown = useMemo(() => {
    const list = asked ? found : now != null ? cats[now].items : [];
    return [...list.filter(i => i.available), ...list.filter(i => !i.available)];   // what is finished goes last
  }, [asked, found, now, cats]);
  const { n, end } = useWindowed(shown.length, `${asked}|${now}`, 24);
  const label = (c: QrMenuData['categories'][number]) => (lang === 'en' && c.name_en) || c.name_ar || '—';

  useEffect(() => {
    const read = () => { setAisle(fromHash()); setQ(''); moved.current = true; };
    if (fromHash() != null) read();
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, []);
  const go = (i: number | null) => {
    setQ(''); setAisle(i); moved.current = true;
    if (i !== fromHash()) window.history.pushState(null, '', `${window.location.pathname}${window.location.search}${i == null ? '' : `#section-${i}`}`);
  };
  // a new list starts at its beginning, and its tab comes into view
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    top.current?.scrollIntoView({ block: 'start' });
    const row = chips.current, on = row?.querySelector('[aria-current]');
    if (row && on) { const a = row.getBoundingClientRect(), b = on.getBoundingClientRect(); row.scrollBy({ left: b.left + b.width / 2 - (a.left + a.width / 2) }); }
  }, [aisle, q]);
  const typing = (v: string) => { if (!q) top.current?.scrollIntoView({ block: 'start' }); setQ(v); };

  const card = (i: QrItem) => {
    const bag = tools.inBag(i);
    return (
      <li key={i.code} className={`relative flex flex-col rounded-[20px] bg-white p-2.5 shadow-[0_1px_0_#E2E1DC] ${i.available ? '' : 'opacity-60'}`}>
        <button type="button" disabled={!i.available} onClick={() => tools.open(i)}
          className="flex flex-1 flex-col rounded-2xl text-start transition-transform duration-150 ease-out active:scale-[.985] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-deep)]">
          <span className="relative block aspect-square w-full">
            {i.photo ? <img src={i.photo} alt="" loading="lazy" decoding="async" className={`size-full object-contain p-1.5 ${i.available ? '' : 'grayscale'}`} />
              : <span className="flex size-full items-center justify-center rounded-2xl bg-[#F1F2EF] text-[#A5A29B]"><Package className="size-10" strokeWidth={1.4} aria-hidden /></span>}
            {!i.available && <span className="absolute inset-x-0 top-1 mx-auto w-fit rounded-full bg-[#1D1C1A] px-3 py-0.5 text-xs font-semibold text-white">{w.soldOut}</span>}
            {bag && <span key={bag} className="qr-pop absolute start-0 top-0 flex h-7 min-w-7 items-center justify-center rounded-full bg-[var(--brand)] px-2 text-xs font-bold text-[var(--brand-on)]">{bag}</span>}
          </span>
          <span className="mt-2 line-clamp-2 min-h-[2.75em] text-[15px] font-medium leading-snug" dir="auto">{tools.nameOf(i)}</span>
          <span className="mt-1 block text-[var(--brand-deep)]">{tools.price(i)}</span>
          {i.available && i.left != null && (tools.full(i) || i.left <= 5) && (
            <span className="mt-1 block text-[13px] font-medium text-[#8A5A0B]">{tools.full(i) ? w.allOfIt : w.left(tools.amount(i.left, i.unit))}</span>
          )}
        </button>
        {/* beside the picture's corner, where the thumb is; outside the button that opens the product */}
        {i.available && <span className="absolute inset-x-2.5 top-2.5 aspect-square pointer-events-none"><span className="pointer-events-auto absolute bottom-0 end-0">{tools.add(i)}</span></span>}
      </li>
    );
  };

  return (
    <>
      <div ref={top} className="mt-4" />
      <div className="sticky top-0 z-10 bg-[#F1F2EF]/[.97] pb-3 pt-3 backdrop-blur-md">
        <form role="search" className="px-4" onSubmit={e => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); }}>
          <label className="relative block">
            <span className="sr-only">{w.search}</span>
            <Search className="pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2 text-[#6E6A64]" aria-hidden />
            <input type="search" value={q} onChange={e => typing(e.target.value)} placeholder={w.search} dir="auto" enterKeyHint="search" autoComplete="off"
              className="h-13 w-full rounded-2xl border-2 border-[#E2E1DC] bg-white pe-12 ps-12 text-base outline-none placeholder:text-[#6E6A64] focus:border-[var(--brand)] rtl:text-right [&::-webkit-search-cancel-button]:hidden" />
            {q && <button type="button" onClick={() => setQ('')} aria-label={w.clear} className="absolute end-1 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center text-[#6E6A64]"><X className="size-5" aria-hidden /></button>}
          </label>
        </form>
        {cats.length > 1 && now != null && (
          <div ref={chips} role="navigation" aria-label={w.aisles} className="no-bar mt-3 flex gap-2 overflow-x-auto px-4">
            {[null, ...cats.map((_, i) => i)].map(i => (
              <button key={i ?? 'all'} type="button" aria-current={!q && i === now ? 'true' : undefined} onClick={() => go(i)}
                className={`flex h-11 shrink-0 items-center rounded-full px-4 text-[15px] font-medium transition-colors duration-150 ${!q && i === now ? 'bg-[#1D1C1A] text-white' : 'bg-white text-[#1D1C1A] shadow-[0_1px_0_#E2E1DC]'}`}>
                {i == null ? w.all : label(cats[i])}
              </button>
            ))}
          </div>
        )}
      </div>

      {asked || now != null ? (
        <section className="min-h-[calc(100dvh-5rem)] px-4 pt-2" aria-live={asked ? 'polite' : undefined}>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="board min-w-0 text-[30px]" dir="auto">{asked ? (shown.length ? w.results(asked) : w.none(asked)) : label(cats[now!])}</h2>
            {shown.length > 0 && <span className="shrink-0 text-sm text-[#6E6A64]">{tools.count(shown.length)}</span>}
          </div>
          {shown.length > 0
            ? <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">{shown.slice(0, n).map(card)}</ul>
            : asked && <p className="mt-2 text-[#6E6A64]">{w.noneSub}</p>}
          {end}
          {!asked && now != null && n >= shown.length && cats[now + 1] && (
            <button type="button" onClick={() => go(now + 1)}
              className="mt-5 flex min-h-16 w-full items-center justify-between gap-3 rounded-[20px] bg-white px-5 text-start transition-transform duration-150 ease-out active:scale-[.985]">
              <span><span className="block text-sm text-[#6E6A64]">{w.next}</span><span className="block font-semibold">{label(cats[now + 1])}</span></span>
              <ArrowLeft className="size-5 text-[var(--brand-deep)] ltr:rotate-180" aria-hidden />
            </button>
          )}
        </section>
      ) : cats.length === 0 ? <p className="px-4 pt-6 text-[#6E6A64]">{w.empty}</p> : (
        <section className="px-4 pt-2">
          <h2 className="board text-[30px]">{w.aisles}</h2>
          <ul className="mt-3 grid grid-cols-3 gap-2.5 sm:grid-cols-4 xl:grid-cols-5">
            {cats.map((c, i) => { const face = c.items.find(x => x.photo && x.available) || c.items.find(x => x.photo); return (
              <li key={i}>
                <button type="button" onClick={() => go(i)}
                  className="flex h-full w-full flex-col items-center rounded-[20px] bg-white p-2.5 pb-3 text-center shadow-[0_1px_0_#E2E1DC] transition-transform duration-150 ease-out active:scale-[.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-deep)]">
                  <span className="block aspect-square w-full">
                    {face ? <img src={face.photo!} alt="" loading="lazy" decoding="async" className="size-full object-contain p-1" />
                      : <span className="flex size-full items-center justify-center rounded-2xl bg-[var(--brand-wash)] text-[var(--brand-deep)]"><Package className="size-8" strokeWidth={1.4} aria-hidden /></span>}
                  </span>
                  <span className="mt-2 line-clamp-2 text-[15px] font-semibold leading-snug">{label(c)}</span>
                  <span className="mt-0.5 text-[13px] text-[#6E6A64]">{tools.count(c.items.length)}</span>
                </button>
              </li>
            ); })}
          </ul>
        </section>
      )}
    </>
  );
}
