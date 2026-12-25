'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Activity, BadgeCheck, BarChart3, BedDouble, Bot, Bus, Building2, ChevronDown, ClipboardList, FileText, HandHeart, Landmark, LayoutDashboard, Luggage, Map as MapIcon, Megaphone, Menu, MessagesSquare, MoonStar, PackageOpen, Plane, Plug, Presentation, Search, Settings, ShieldCheck, Sparkles, Target, UsersRound, UtensilsCrossed, Wallet, X } from 'lucide-react';
import { useT } from './client';

const ICONS = { today: LayoutDashboard, live: Activity, inbox: MessagesSquare, customers: UsersRound, leads: Target, bookings: Luggage, packages: PackageOpen, hotels: BedDouble, flights: Plane, transport: Bus, dining: UtensilsCrossed, tours: MapIcon, extras: BadgeCheck, umrah: MoonStar, requests: HandHeart, documents: FileText, payments: Wallet, suppliers: Building2, tasks: ClipboardList, marketing: Megaphone, agents: Bot, analytics: BarChart3, reports: Presentation, settings: Settings, integrations: Plug, team: ShieldCheck, platform: Landmark };
export type NavLink = { href: string; icon: keyof typeof ICONS; label: string; n?: number };
export type NavGroup = { key: string; label: string; items: NavLink[] };

const ALSO: Record<string, string[]> = { '/leads': ['/offers'] };
const here = (path: string, href: string): boolean => (href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`) || (ALSO[href] ?? []).some((x) => here(path, x)));

export function SideNav({ groups }: { groups: NavGroup[] }) {
  const path = usePathname();
  const [shut, setShut] = useState<string[]>([]);
  useEffect(() => { try { setShut(JSON.parse(localStorage.getItem('nav-shut') ?? '[]')); } catch { /* first visit */ } }, []);
  const flip = (k: string, open: boolean) => setShut((s) => { const n = open ? s.filter((x) => x !== k) : [...new Set([...s, k])]; localStorage.setItem('nav-shut', JSON.stringify(n)); return n; });
  return (
    <nav className="flex-1 min-h-0 overflow-y-auto px-2.5 pb-4 grid content-start gap-2.5" style={{ scrollbarWidth: 'thin' }}>
      {groups.map((g) => (
        <details key={g.key} className="nav-group" open={!shut.includes(g.key) || g.items.some((i) => here(path, i.href))} onToggle={(e) => flip(g.key, e.currentTarget.open)}>
          <summary>{g.label}<ChevronDown aria-hidden="true" /></summary>
          {g.items.map((i) => { const I = ICONS[i.icon]; return <Link key={i.href} href={i.href} className="nav-item" aria-current={here(path, i.href) ? 'page' : undefined}><I aria-hidden="true" /><span className="flex-1 truncate">{i.label}</span>{i.n ? <span className="count">{i.n}</span> : null}</Link>; })}
        </details>
      ))}
    </nav>
  );
}

/** on a phone: the five places used all day, and everything else one tap away */
export function TabBar({ items, groups, foot }: { items: NavLink[]; groups: NavGroup[]; foot: ReactNode }) {
  const path = usePathname(); const t = useT(); const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.close(); }, [path]);
  return (<>
    <nav className="tabbar no-print">
      {items.map((i) => { const I = ICONS[i.icon]; return <Link key={i.href} href={i.href} aria-current={here(path, i.href) ? 'page' : undefined}><I aria-hidden="true" />{i.label}{i.n ? <span className="count">{i.n}</span> : null}</Link>; })}
      <button type="button" onClick={() => ref.current?.showModal()}><Menu aria-hidden="true" />{t('More', 'المزيد')}</button>
    </nav>
    <dialog ref={ref} className="drawer !bg-frame" onMouseDown={(e) => { if (e.target === ref.current) ref.current?.close(); }}>
      <div className="drawer-in"><header><h2>{t('All pages', 'كل الصفحات')}</h2><button type="button" className="icon-btn" onClick={() => ref.current?.close()} aria-label={t('Close', 'إغلاق')}><X /></button></header>
        <SideNav groups={groups} /><div className="p-3 border-t border-line-2">{foot}</div></div>
    </dialog>
  </>);
}

type Hit = { href: string; kind: string; title: string; sub: string };
/** search everything: Ctrl or ⌘ K, arrows, Enter. No animation: it is opened hundreds of times a day. */
export function Palette({ pages }: { pages: NavLink[] }) {
  const t = useT(); const router = useRouter(); const ref = useRef<HTMLDialogElement>(null); const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState(''); const [hits, setHits] = useState<Hit[]>([]); const [at, setAt] = useState(0); const [busy, setBusy] = useState(false);
  const open = () => { ref.current?.showModal(); input.current?.select(); };
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (ref.current?.open) ref.current.close(); else open(); } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  useEffect(() => {
    const words = q.trim(); if (words.length < 2) { setHits([]); setBusy(false); return; }
    const c = new AbortController(); setBusy(true);
    const id = setTimeout(async () => { try { const r = await fetch(`/api/search?q=${encodeURIComponent(words)}`, { signal: c.signal }); setHits(await r.json()); setAt(0); setBusy(false); } catch { /* typed again */ } }, 160);
    return () => { clearTimeout(id); c.abort(); };
  }, [q]);
  const here2 = q.trim().toLowerCase();
  const list: Hit[] = [...pages.filter((p) => !here2 || p.label.toLowerCase().includes(here2)).slice(0, here2 ? 4 : 8).map((p) => ({ href: p.href, kind: t('Page', 'صفحة'), title: p.label, sub: '' })), ...hits];
  const go = (h?: Hit) => { if (!h) return; ref.current?.close(); router.push(h.href); };
  return (<>
    <button type="button" onClick={open} className="hidden md:flex items-center gap-2 h-[34px] w-full max-w-[420px] px-3 rounded-lg bg-white/75 border border-[#d3dddf] text-muted text-[13.5px]"><Search className="w-4 h-4" aria-hidden="true" /><span className="flex-1 text-start truncate">{t('Find a customer, booking, offer or hotel', 'ابحث عن عميل أو حجز أو عرض أو فندق')}</span><kbd className="font-sans text-[12px] ltr">Ctrl K</kbd></button>
    <button type="button" onClick={open} className="icon-btn md:hidden" aria-label={t('Search', 'بحث')}><Search /></button>
    <dialog ref={ref} className="m-0 mx-auto mt-[12dvh] w-[min(600px,94vw)] max-w-none rounded-2xl p-0 border border-line-2 shadow-[0_24px_70px_rgb(11_34_46/0.28)] backdrop:bg-ink/30" onMouseDown={(e) => { if (e.target === ref.current) ref.current?.close(); }}>
      <div className="flex items-center gap-2.5 px-4 border-b border-line"><Search className="w-[18px] h-[18px] text-muted" aria-hidden="true" />
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} className="flex-1 h-[52px] bg-transparent outline-none text-[15px]" placeholder={t('Name, phone, booking number, hotel…', 'اسم، تليفون، رقم حجز، فندق…')} aria-label={t('Search', 'بحث')}
          onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setAt((n) => Math.min(n + 1, list.length - 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => Math.max(n - 1, 0)); } else if (e.key === 'Enter') { e.preventDefault(); go(list[at]); } }} /></div>
      <div className="max-h-[52dvh] overflow-y-auto p-2">
        {list.map((h, i) => <button key={h.href + i} type="button" onMouseMove={() => setAt(i)} onClick={() => go(h)} className={`w-full text-start flex items-center gap-3 px-3 py-2 rounded-lg ${i === at ? 'bg-well' : ''}`}><span className="flex-1 min-w-0"><span className="block truncate">{h.title}</span>{h.sub && <span className="sub truncate">{h.sub}</span>}</span><span className="text-[12px] text-muted">{h.kind}</span></button>)}
        {!list.length && <p className="px-3 py-6 text-center text-muted">{busy ? t('Searching…', 'جارٍ البحث…') : t('Nothing with those words. Try a phone number or a booking number.', 'لا نتائج. جرّب رقم تليفون أو رقم حجز.')}</p>}
      </div>
    </dialog>
  </>);
}
