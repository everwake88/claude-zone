import type { Metadata } from 'next';
import { EatSearch, type EatQuery } from '@/components/eat/EatSearch';
import { EW, type EatWords } from '@/components/eat/words';
import { brandVars } from '@/components/qr/brand';
import { bothLanguages, cuisineList, moneySign } from '@/lib/cuisines';
import { lalezar, readex } from '@/lib/fonts';
import { serverLang } from '@/lib/i18n-server';
import { networkSearch, siteUrl, type NetworkCard } from '@/lib/network';

export const dynamic = 'force-dynamic';
type Query = Record<string, string | undefined>;
const PAGE = 24;

export async function generateMetadata({ searchParams }: { searchParams: Promise<Query> }): Promise<Metadata> {
  const w = EW[await serverLang()];
  const q = await searchParams;
  return { title: w.metaTitle, description: w.metaSub, metadataBase: new URL(siteUrl()), alternates: { canonical: '/eat', languages: { ar: '/eat', en: '/eat?lang=en' } },
           robots: q.q || q.area || q.lat || q.page ? { index: false, follow: true } : undefined };
}

const num = (v?: string) => { const n = v ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
const fmt = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-US');

// The street of restaurants: each one is its own shop sign, in its colour and
// lettering, saying whether it is open and what it takes to bring it to them.
export default async function EatDirectory({ searchParams }: { searchParams: Promise<Query> }) {
  const lang = await serverLang();
  const w = EW[lang];
  const p = await searchParams;
  const now: EatQuery = { q: p.q?.slice(0, 80) || '', area: p.area?.slice(0, 120) || '', mode: p.mode === 'delivery' || p.mode === 'pickup' ? p.mode : '',
                          open: p.open === '1', lat: num(p.lat), lng: num(p.lng) };
  const page = Math.max(1, Math.min(200, Math.floor(num(p.page) || 1)));
  const near = !now.area && now.lat != null && now.lng != null;
  const { total, restaurants } = await networkSearch({
    terms: [...new Set(now.q.split(/[\s،,]+/).filter(Boolean).slice(0, 8).flatMap(bothLanguages))], area: now.area || null, ...(near ? { lat: now.lat!, lng: now.lng! } : {}),
    mode: now.mode || null, open_now: now.open, limit: PAGE, offset: (page - 1) * PAGE });
  const searched = !!(now.q || now.area || near || now.mode || now.open);
  const next = new URLSearchParams(Object.entries(p).filter(([k, v]) => v && k !== 'page') as [string, string][]);
  next.set('page', String(page + 1));
  const other = new URLSearchParams(Object.entries(p).filter(([k, v]) => v && k !== 'lang') as [string, string][]);
  other.set('lang', lang === 'ar' ? 'en' : 'ar');

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className={`qr-root ${lalezar.variable} ${readex.variable} flex min-h-screen flex-col`}>
      <header className="bg-[#0B222E] text-white">
        <div className="mx-auto max-w-6xl px-5 pb-10 pt-4 lg:px-8 lg:pb-14">
          <div className="flex items-center justify-between">
            <a href="/eat" className="flex min-h-11 items-center gap-2.5 text-lg font-semibold"><img src="/icon.svg" alt="" className="size-9 rounded-lg" /> Everwake</a>
            <a href={`/eat?${other}`} hrefLang={lang === 'ar' ? 'en' : 'ar'} className="flex min-h-11 items-center rounded-full px-3 font-medium underline underline-offset-4">{w.lang}</a>
          </div>
          <h1 className="board mt-10 text-balance text-[clamp(44px,8.4vw,104px)] lg:mt-16">{w.title}</h1>
          <p className="mt-4 max-w-[58ch] text-lg leading-relaxed">{w.sub}</p>
          <div className="mt-8 lg:mt-10"><EatSearch lang={lang} now={now} /></div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-5 pb-20 pt-10 lg:px-8 lg:pt-14">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h2 className="board text-[34px] lg:text-[44px]">{now.area ? w.listArea(now.area) : near ? w.listHere : w.listAll}</h2>
          {total > 0 && <p className="text-[#6E6A64]">{w.count(total)}</p>}
        </div>
        {restaurants.length ? (
          <ul className={`mt-6 grid gap-4 lg:gap-6 ${restaurants.length > 1 ? 'lg:grid-cols-2' : ''}`}>
            {restaurants.map(r => <li key={r.slug} className={`grid ${restaurants.length > 1 ? 'lg:last:odd:col-span-2' : ''}`}><ShopSign r={r} lang={lang} w={w} now={now} near={near} /></li>)}
          </ul>
        ) : (
          <div className="mt-6 rounded-[22px] bg-white px-6 py-12 lg:px-10">
            <p className="board text-[30px]">{searched ? w.noMatch : w.none}</p>
            <p className="mt-2 max-w-[52ch] leading-relaxed">{searched ? w.noMatchSub : w.noneSub}</p>
            {searched && <a href="/eat" className="mt-5 inline-flex h-12 items-center rounded-full bg-[#0B222E] px-6 font-semibold text-white">{w.clear}</a>}
          </div>
        )}
        {page * PAGE < total && <a href={`/eat?${next}`} className="mx-auto mt-10 flex h-14 w-fit items-center rounded-full bg-[#0B222E] px-8 text-lg font-semibold text-white">{w.more}</a>}
      </main>

      <footer className="bg-[#0B222E] text-white">
        <div className="mx-auto grid max-w-6xl gap-8 px-5 py-12 lg:grid-cols-[1fr_auto] lg:items-end lg:px-8">
          <div>
            <h2 className="board text-[34px]">{w.owner}</h2>
            <p className="mt-2 max-w-[52ch] leading-relaxed">{w.ownerSub}</p>
            <a href="https://www.everwake.tech/" className="mt-4 inline-flex min-h-11 items-center font-semibold text-[#D4A94B] underline underline-offset-4">{w.ownerLink}</a>
          </div>
          <p className="flex gap-6">
            <a href="/legal/privacy" className="flex min-h-11 items-center underline underline-offset-4">{w.privacy}</a>
            <a href="/legal/terms" className="flex min-h-11 items-center underline underline-offset-4">{w.terms}</a>
          </p>
        </div>
      </footer>
    </div>
  );
}

function ShopSign({ r, lang, w, now, near }: { r: NetworkCard; lang: 'ar' | 'en'; w: EatWords; now: EatQuery; near: boolean }) {
  const d = r.delivery_here;
  const money = (n: number) => `${fmt(n)}\u00a0${moneySign(r.currency_symbol, r.currency, lang)}`;
  const asked = !!now.area || near;
  const km = r.branches[0]?.km;
  const facts = [
    asked && d?.ok ? (d.fee == null ? w.feeLater : Number(d.fee) === 0 ? w.free : w.fee(money(Number(d.fee)))) : null,
    asked && d?.ok && d.eta_min != null && d.eta_max != null ? w.mins(d.eta_min, d.eta_max) : null,
    asked && !d?.ok && r.pickup ? w.pickupOnly : null,
    near && km != null ? w.km(Number(km)) : null,
    !asked ? [r.delivery && w.delivery, r.pickup && w.pickup].filter(Boolean).join(' · ') : null,
    !r.dishes.length && !asked && r.min_price ? w.from(money(Number(r.min_price))) : null
  ].filter(Boolean) as string[];
  const to = new URLSearchParams({ ...(now.area ? { area: now.area } : {}), ...(now.mode ? { mode: now.mode } : {}), ...(d?.ok && d.branch_code ? { branch: d.branch_code } : {}) });
  return (
    <a href={`/eat/${r.slug}${to.size ? `?${to}` : ''}`} style={brandVars(r.color)}
      className="group grid min-h-56 grid-cols-[minmax(0,1fr)_38%] overflow-hidden rounded-[22px] bg-[var(--sign)] text-[var(--sign-on)] transition-transform duration-150 ease-out active:scale-[.99] focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-[#0B222E] lg:min-h-64">
      <span className="flex flex-col justify-between gap-5 p-5 lg:p-7">
        <span>
          <span className="board block text-[38px] lg:text-[48px]">{(lang === 'en' && r.name_en) || r.name_ar}</span>
          {r.cuisines.length > 0 && <span className="mt-1.5 block">{cuisineList(r.cuisines.slice(0, 3), lang)}</span>}
          {r.dishes.length > 0 && (
            <span className="mt-3 block space-y-0.5 text-[15px]">
              {r.dishes.slice(0, 3).map(x => <span key={x.name_ar} className="flex justify-between gap-3"><span className="truncate">{(lang === 'en' && x.name_en) || x.name_ar}</span>{x.price != null && <span className="shrink-0 font-semibold tabular-nums">{money(Number(x.price))}</span>}</span>)}
            </span>
          )}
        </span>
        <span className="block text-[15px] leading-relaxed">
          <span className="block font-semibold">{r.open ? w.open : r.branches.some(b => b.state === 'busy') ? w.busy : w.closed}{r.rating ? ` · ★ ${r.rating.stars} (${r.rating.count})` : ''}</span>
          {facts.length > 0 && <span className="block">{facts.join(' · ')}</span>}
        </span>
      </span>
      {r.cover_url
        ? <span className="relative overflow-hidden"><img src={r.cover_url} alt="" loading="lazy" className={`absolute inset-0 size-full object-cover transition-transform duration-500 ease-[cubic-bezier(.23,1,.32,1)] motion-safe:[@media(hover:hover)]:group-hover:scale-[1.04] ${r.open ? '' : 'grayscale'}`} /></span>
        : <span className="flex items-center justify-center bg-[var(--brand-wash)]">{r.logo_url ? <img src={r.logo_url} alt="" className="size-24 rounded-2xl object-cover" /> : <span aria-hidden className="board text-[96px] text-[var(--brand-deep)]">{((lang === 'en' && r.name_en) || r.name_ar).slice(0, 1)}</span>}</span>}
    </a>
  );
}
