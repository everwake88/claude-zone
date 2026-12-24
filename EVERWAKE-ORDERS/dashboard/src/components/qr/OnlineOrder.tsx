'use client';
import { Bike, ChevronLeft, LocateFixed, MapPin, Search, ShoppingBag, Store, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import type { NetworkBranch, NetworkZone, Mode } from '@/lib/network';

// Ordering online from the restaurant's own page (020): the same menu and
// cart as a QR code, plus where it goes — brought to an area or collected
// from a branch — and the address. The area decides the branch, the fee and
// the minimum; choosing one can move the customer to another branch's menu.
export interface OnlineInfo {
  slug: string; branch: string; delivery: boolean; pickup: boolean; listed: boolean; cover_url: string | null;
  about_ar: string | null; about_en: string | null; cuisines: string[]; branches: NetworkBranch[]; zones: NetworkZone[];
  confirm: 'whatsapp' | 'direct';
  // a cart an assistant put together, or a link that already says where
  start: { mode: Mode | null; area: string | null; cart: string | null; channel: string | null;
           lines: { code: string; quantity: number; choices?: { level: number; selected: string[] }[]; notes?: string }[] };
}
export interface Found { ok: boolean; anywhere?: boolean; zone?: string; branch?: string; fee?: number | null; min_order?: number | null; eta_min?: number | null; eta_max?: number | null }
export interface Where { mode: Mode; area: string; at: { lat: number; lng: number } | null; found: Found | null; looking: boolean }
export interface Address { street: string; building: string; floor: string; apartment: string; landmark: string }
export const emptyAddress: Address = { street: '', building: '', floor: '', apartment: '', landmark: '' };
type SheetType = ComponentType<{ children: ReactNode; onClose: () => void; footer?: ReactNode; label: string }>;

export const OW = {
  ar: {
    delivery: 'توصيل', pickup: 'استلام', to: 'التوصيل لـ', from: 'الاستلام من', change: 'غيّر', choose: 'اختار منطقتك', chooseSub: 'عشان نحسب التوصيل والوقت',
    fee: (f: string) => `التوصيل ${f}`, free: 'التوصيل مجاني', feeLater: 'الفرع هيأكد سعر التوصيل', mins: (a: number, b: number) => `${a}–${b} دقيقة`,
    out: (a: string) => `مش بنوصل لـ ${a} دلوقتي`, outHere: 'مش بنوصل لمكانك دلوقتي', outSub: 'اختار منطقة تانية أو استلم من الفرع', looking: 'بنشوف منطقتك…', here: 'مكانك الحالي',
    where: 'هتستلم طلبك فين؟', searchArea: 'اسم المنطقة', useHere: 'استخدم مكاني الحالي', locating: 'بنحدد مكانك…', denied: 'الموقع مقفول من إعدادات المتصفح. اكتب منطقتك.',
    tryIt: (t: string) => `شوف لو بنوصل لـ «${t}»`, noArea: 'المنطقة دي مش في القايمة', ready: (m: number) => `جاهز في حوالي ${m} دقيقة`, closed: 'مقفول دلوقتي', busy: 'عليه ضغط دلوقتي',
    map: 'الخريطة', details: 'العنوان', area: 'المنطقة', street: 'الشارع', building: 'العمارة', floor: 'الدور', apartment: 'الشقة', landmark: 'علامة مميزة',
    note: 'ملاحظة على الطلب', optional: 'اختياري', name: 'اسمك', phone: 'رقم موبايلك', phoneHint: 'المندوب هيكلمك عليه', phoneHintPickup: 'لو الفرع احتاج يكلمك',
    cash: 'كاش عند الاستلام', cashConfirm: 'بتأكد الطلب برسالة واتساب واحدة', cashDirect: 'ادفع لما طلبك يوصلك', cardSub: 'ادفع دلوقتي أونلاين',
    deliveryLine: 'التوصيل', min: (m: string) => `أقل طلب للتوصيل هنا ${m}`, missing: 'كمّل الخانات اللي باللون الأحمر', placeConfirm: 'كمّل وأكد على واتساب', placeCard: 'روح للدفع', place: 'اطلب دلوقتي',
    all: 'كل المطاعم', branches: 'الفروع', from_ai: 'الطلب ده جاي من المساعد بتاعك. راجعه وكمّل بياناتك.', gone: 'صنف من الطلب مبقاش موجود فشيلناه.', legal: 'الخصوصية', terms: 'الشروط', by: 'الطلب أونلاين من Everwake',
    errors: { PHONE: 'رقم الموبايل مش مظبوط', NAME: 'اكتب اسمك', ADDRESS: 'كمّل العنوان: المنطقة والشارع والعمارة', OUT_OF_ZONE: 'مش بنوصل للمنطقة دي', OTHER_BRANCH: 'المنطقة دي تبع فرع تاني، بنفتحلك منيو الفرع ده…',
              FEE_UNKNOWN: 'سعر التوصيل لمنطقتك لسه بيتأكد من الفرع، فاختار الدفع كاش', NO_DELIVERY: 'التوصيل مقفول دلوقتي', NO_PICKUP: 'الاستلام مقفول دلوقتي', TOO_MANY: 'عندك طلبات كتير مستنية تأكيد. أكدها الأول.',
              PAYMENT: 'اختار طريقة دفع تانية' } as Record<string, string>
  },
  en: {
    delivery: 'Delivery', pickup: 'Pickup', to: 'Delivering to', from: 'Collect from', change: 'Change', choose: 'Choose your area', chooseSub: 'To work out the delivery fee and time',
    fee: (f: string) => `Delivery ${f}`, free: 'Free delivery', feeLater: 'The branch confirms the delivery fee', mins: (a: number, b: number) => `${a}–${b} min`,
    out: (a: string) => `No delivery to ${a} right now`, outHere: 'No delivery to where you are right now', outSub: 'Pick another area, or collect from the branch', looking: 'Checking your area…', here: 'Your current location',
    where: 'Where do you want it?', searchArea: 'Area name', useHere: 'Use my current location', locating: 'Finding you…', denied: 'Location is blocked in your browser settings. Type your area instead.',
    tryIt: (t: string) => `Check if we deliver to “${t}”`, noArea: 'That area is not on the list', ready: (m: number) => `Ready in about ${m} min`, closed: 'Closed right now', busy: 'Very busy right now',
    map: 'Map', details: 'Address', area: 'Area', street: 'Street', building: 'Building', floor: 'Floor', apartment: 'Apartment', landmark: 'Landmark',
    note: 'Note about the order', optional: 'optional', name: 'Your name', phone: 'Your mobile', phoneHint: 'The driver will call you on it', phoneHintPickup: 'In case the branch needs to reach you',
    cash: 'Cash on arrival', cashConfirm: 'Confirm with one WhatsApp message', cashDirect: 'Pay when you get it', cardSub: 'Pay online now',
    deliveryLine: 'Delivery', min: (m: string) => `The minimum for delivery here is ${m}`, missing: 'Fill in the fields marked in red', placeConfirm: 'Continue to WhatsApp', placeCard: 'Go to payment', place: 'Place order',
    all: 'All restaurants', branches: 'Branches', from_ai: 'Your assistant put this order together. Check it, then add your details.', gone: 'A dish in this order is no longer on the menu, so we removed it.', legal: 'Privacy', terms: 'Terms', by: 'Online ordering by Everwake',
    errors: { PHONE: 'That mobile number doesn’t look right', NAME: 'Add your name', ADDRESS: 'Finish the address: area, street and building', OUT_OF_ZONE: 'We don’t deliver to that area', OTHER_BRANCH: 'Another branch covers that area. Opening its menu…',
              FEE_UNKNOWN: 'The branch still has to confirm the delivery fee for your area, so choose cash', NO_DELIVERY: 'Delivery is off right now', NO_PICKUP: 'Pickup is off right now', TOO_MANY: 'You have several orders waiting to be confirmed. Confirm those first.',
              PAYMENT: 'Choose another way to pay' } as Record<string, string>
  }
};
export type OnlineWords = typeof OW.ar;

// a zone's neighbourhoods in the language they are reading (the list also keeps the other spelling, for matching)
export const areasOf = (z: NetworkZone, lang: 'ar' | 'en') => {
  const mine = z.areas.filter(a => /[\u0600-\u06FF]/.test(a) === (lang === 'ar'));
  return mine.length ? mine : z.areas.length ? z.areas : [(lang === 'en' && z.name_en) || z.name_ar];
};
const norm = (t: string) => t.toLowerCase().replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[\u064B-\u0652\u0640]/g, '').trim();
const KEY = 'eat-where';

// where the order goes: remembered on this phone across restaurants
export function useWhere(online: OnlineInfo | undefined) {
  const first: Mode = online?.delivery ? 'delivery' : 'pickup';
  const [where, setState] = useState<Where>({ mode: online?.start.mode || first, area: online?.start.area || '', at: null, found: null, looking: false });
  const allowed = useCallback((m: Mode) => !!online && (m === 'delivery' ? online.delivery : online.pickup), [online]);

  const look = useCallback(async (mode: Mode, area: string, at: Where['at']) => {
    if (!online) return;
    const need = mode === 'delivery' && !!(area || at);
    setState({ mode, area, at, found: null, looking: need });
    try { localStorage.setItem(KEY, JSON.stringify({ mode, area, at })); } catch { /* private mode */ }
    if (!need) return;
    const q = new URLSearchParams({ slug: online.slug, ...(area ? { area } : {}), ...(at ? { lat: String(at.lat), lng: String(at.lng) } : {}) });
    const f = await fetch(`/api/eat/where?${q}`).then(r => r.json()).catch(() => null) as Found | null;
    // another branch covers them: its menu, its prices
    if (f?.ok && f.branch && f.branch !== online.branch) { goBranch(online.slug, f.branch); return; }
    setState({ mode, area, at, found: f || { ok: false }, looking: false });
  }, [online]);

  useEffect(() => {
    if (!online) return;
    let was: { mode?: Mode; area?: string; at?: Where['at'] } = {};
    try { was = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { /* nothing kept */ }
    const mode = online.start.mode && allowed(online.start.mode) ? online.start.mode : was.mode && allowed(was.mode) ? was.mode : first;
    const area = online.start.area ?? was.area ?? '';
    void look(mode, area, online.start.area ? null : was.at || null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online?.slug, online?.branch]);
  return { where, look };
}
export function goBranch(slug: string, branch: string) {
  const u = new URL(window.location.href);
  u.pathname = `/eat/${slug}`;
  u.searchParams.set('branch', branch);
  window.location.replace(u.toString());
}

function ModeSwitch({ mode, online, o, onMode }: { mode: Mode; online: OnlineInfo; o: OnlineWords; onMode: (m: Mode) => void }) {
  if (!online.delivery || !online.pickup) return null;
  return (
    <div role="radiogroup" aria-label={o.where} className="relative grid grid-cols-2 rounded-full bg-[#E6E7E3] p-1">
      <span aria-hidden className={`absolute inset-y-1 start-1 w-[calc(50%-4px)] rounded-full bg-white shadow-[0_1px_3px_rgba(29,28,26,.16)] transition-transform duration-200 ease-[cubic-bezier(.77,0,.175,1)]
        ${mode === 'pickup' ? 'ltr:translate-x-full rtl:-translate-x-full' : ''}`} />
      {([['delivery', Bike], ['pickup', ShoppingBag]] as const).map(([m, Icon]) => (
        <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => onMode(m)}
          className="relative flex h-11 items-center justify-center gap-2 rounded-full text-[15px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--brand-deep)]">
          <Icon className="size-[18px]" aria-hidden /> {o[m]}
        </button>
      ))}
    </div>
  );
}

const branchName = (b: NetworkBranch, lang: 'ar' | 'en') => (lang === 'en' && b.name_en) || b.name_ar;
const zoneName = (online: OnlineInfo, name: string | undefined, lang: 'ar' | 'en') => {
  const z = online.zones.find(x => x.name_ar === name); return (lang === 'en' && z?.name_en) || name || '';
};
export const areaLabel = (w: Where, online: OnlineInfo, lang: 'ar' | 'en') => w.area || zoneName(online, w.found?.zone, lang) || (w.at ? OW[lang].here : '');

// the ticket stub under the restaurant's name: where it goes, how long, how much
export function WhereTicket({ where, online, lang, sym, fmt, prep, onOpen, onMode, blocked }: {
  where: Where; online: OnlineInfo; lang: 'ar' | 'en'; sym: string; fmt: (n: number) => string; prep: number; onOpen: () => void; onMode: (m: Mode) => void; blocked: ReactNode }) {
  const o = OW[lang];
  const f = where.found;
  const here = online.branches.find(b => b.code === online.branch);
  const facts: string[] = [];
  if (where.mode === 'delivery' && f?.ok) {
    if (f.fee != null) facts.push(Number(f.fee) === 0 ? o.free : o.fee(`${fmt(Number(f.fee))} ${sym}`)); else if (!f.anywhere) facts.push(o.feeLater);
    if (f.eta_min != null && f.eta_max != null) facts.push(o.mins(f.eta_min, f.eta_max));
  }
  const label = areaLabel(where, online, lang);
  const title = where.mode === 'pickup' ? `${o.from} ${here ? branchName(here, lang) : ''}`
    : where.looking ? o.looking : f && !f.ok ? (label ? o.out(label) : o.outHere) : label ? `${o.to} ${label}` : o.choose;
  const sub = where.mode === 'pickup' ? o.ready(prep) : f && !f.ok ? o.outSub : facts.length ? facts.join(' · ') : label ? '' : o.chooseSub;
  return (
    <div className="space-y-3">
      <div className="ticket flex items-stretch rounded-2xl bg-white shadow-[0_10px_30px_rgba(29,28,26,.12)]">
        <div className="flex w-20 shrink-0 items-center justify-center text-[var(--brand-deep)]">
          {where.mode === 'pickup' ? <Store className="size-8" aria-hidden /> : <Bike className="size-9" aria-hidden />}
        </div>
        <div className="my-3 border-s-2 border-dashed border-[#E2E1DC]" />
        <div className="min-w-0 flex-1 px-4 py-4" aria-live="polite">
          {blocked || <>
            <p className={`font-semibold leading-snug ${f && !f.ok && where.mode === 'delivery' ? 'text-[#B4232A]' : ''}`}>{title}</p>
            {sub && <p className="mt-1 text-sm text-[#6E6A64]">{sub}</p>}
          </>}
        </div>
        {(where.mode === 'delivery' || online.branches.length > 1) && (
          <button type="button" onClick={onOpen}
            className="m-3 h-11 shrink-0 self-center rounded-full bg-[var(--brand-wash)] px-4 text-sm font-semibold text-[var(--brand-deep)] transition-transform duration-150 ease-out active:scale-[.97]">
            {where.mode === 'delivery' && !label ? o.area : o.change}
          </button>
        )}
      </div>
      <ModeSwitch mode={where.mode} online={online} o={o} onMode={onMode} />
    </div>
  );
}

// choosing the area, or the branch to collect from
export function WhereSheet({ Sheet, where, online, lang, sym, fmt, onClose, look }: {
  Sheet: SheetType; where: Where; online: OnlineInfo; lang: 'ar' | 'en'; sym: string; fmt: (n: number) => string; onClose: () => void;
  look: (m: Mode, area: string, at: Where['at']) => void }) {
  const o = OW[lang];
  const [mode, setMode] = useState<Mode>(where.mode);
  const [text, setText] = useState('');
  const [geo, setGeo] = useState<'' | 'busy' | 'denied'>('');
  const areas = useMemo(() => {
    const seen = new Set<string>();
    return online.zones.flatMap(z => areasOf(z, lang).map(a => ({ a, z })))
      .filter(x => { const k = norm(x.a); if (!k || seen.has(k)) return false; seen.add(k); return true; })
      .sort((x, y) => x.a.localeCompare(y.a, lang));
  }, [online.zones, lang]);
  const q = norm(text);
  const shown = q ? areas.filter(x => norm(x.a).includes(q) || x.z.areas.some(a => norm(a).includes(q))) : areas;
  const pick = (area: string, at: Where['at'] = null) => { look('delivery', area.replace(/(^|\s)[a-z]/g, c => c.toUpperCase()), at); onClose(); };
  const locate = () => {
    if (!navigator.geolocation) { setGeo('denied'); return; }
    setGeo('busy');
    navigator.geolocation.getCurrentPosition(p => pick('', { lat: p.coords.latitude, lng: p.coords.longitude }), () => setGeo('denied'), { enableHighAccuracy: true, timeout: 12000 });
  };
  return (
    <Sheet onClose={onClose} label={o.where}>
      <div className="space-y-4 px-4 pb-8 pt-7">
        <div className="flex items-start justify-between gap-3 px-1">
          <h3 className="board text-[32px]">{o.where}</h3>
          <button type="button" onClick={onClose} aria-label={lang === 'ar' ? 'اقفل' : 'Close'} className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white"><X className="size-5" aria-hidden /></button>
        </div>
        <ModeSwitch mode={mode} online={online} o={o} onMode={setMode} />
        {mode === 'delivery' ? (
          <>
            <form onSubmit={e => { e.preventDefault(); if (text.trim()) pick(text.trim()); }}>
              <label className="relative block">
                <span className="sr-only">{o.searchArea}</span>
                <Search className="pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2 text-[#6E6A64]" aria-hidden />
                <input value={text} onChange={e => setText(e.target.value)} placeholder={o.searchArea} dir="auto" enterKeyHint="search" autoComplete="address-level2"
                  className="h-13 w-full rounded-2xl border-2 border-[#ECEBE7] bg-white pe-4 ps-12 text-base outline-none placeholder:text-[#6E6A64] focus:border-[var(--brand)]" />
              </label>
            </form>
            <button type="button" onClick={locate} disabled={geo === 'busy'}
              className="flex h-13 w-full items-center gap-3 rounded-2xl bg-white px-4 font-semibold text-[var(--brand-deep)] transition-transform duration-150 ease-out active:scale-[.98] disabled:opacity-60">
              <LocateFixed className="size-5" aria-hidden /> {geo === 'busy' ? o.locating : o.useHere}
            </button>
            {geo === 'denied' && <p role="alert" className="px-1 text-sm text-[#B4232A]">{o.denied}</p>}
            {shown.length > 0 && (
              <ul className="divide-y divide-[#ECEBE7] overflow-hidden rounded-2xl bg-white">
                {shown.map(({ a, z }) => (
                  <li key={a}>
                    <button type="button" onClick={() => pick(a)} className="flex min-h-13 w-full items-center gap-3 px-4 py-3 text-start active:bg-[var(--brand-wash)]">
                      <MapPin className="size-4 shrink-0 text-[#6E6A64]" aria-hidden />
                      <span className="min-w-0 flex-1 font-medium capitalize" dir="auto">{a}</span>
                      <span className="shrink-0 text-sm text-[#6E6A64]">
                        {[z.fee == null ? null : Number(z.fee) === 0 ? o.free : `${fmt(Number(z.fee))} ${sym}`, z.eta_min != null && z.eta_max != null ? o.mins(z.eta_min, z.eta_max) : null].filter(Boolean).join(' · ')}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {text.trim().length > 2 && (
              <div className="rounded-2xl bg-white p-4">
                {!shown.length && areas.length > 0 && <p className="mb-2 text-sm text-[#6E6A64]">{o.noArea}</p>}
                <button type="button" onClick={() => pick(text.trim())} className="min-h-11 text-start font-semibold text-[var(--brand-deep)] underline decoration-dashed underline-offset-4">{o.tryIt(text.trim())}</button>
              </div>
            )}
          </>
        ) : (
          <ul className="space-y-2.5">
            {online.branches.filter(b => b.pickup).map(b => {
              const on = b.code === online.branch;
              const shut = b.state === 'closed' || b.state === 'not_accepting';
              return (
                <li key={b.code} className={`flex items-stretch rounded-2xl border-2 bg-white ${on ? 'border-[var(--brand)]' : 'border-transparent'}`}>
                  <button type="button" aria-pressed={on} onClick={() => { look('pickup', where.area, where.at); if (!on) goBranch(online.slug, b.code); onClose(); }}
                    className="min-w-0 flex-1 p-4 text-start">
                    <span className="block font-semibold">{branchName(b, lang)}</span>
                    {(b.address_ar || b.address_en) && <span className="mt-0.5 block text-sm text-[#6E6A64]" dir="auto">{(lang === 'en' && b.address_en) || b.address_ar}</span>}
                    <span className={`mt-1 block text-sm font-medium ${shut ? 'text-[#B4232A]' : 'text-[#1F7A52]'}`}>{shut ? `${o.closed}${b.hours_text_ar && lang === 'ar' ? ` · ${b.hours_text_ar}` : ''}` : b.state === 'busy' ? o.busy : o.ready(b.prep_minutes)}</span>
                  </button>
                  {b.maps_url && <a href={b.maps_url} target="_blank" rel="noreferrer" className="flex w-16 items-center justify-center text-sm font-semibold text-[var(--brand-deep)] underline underline-offset-4">{o.map}</a>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Sheet>
  );
}

// the address and who it is for: required fields say so when they are left empty
export function DetailsFields({ where, online, lang, address, setAddress, name, setName, phone, setPhone, bad, onWhere }: {
  where: Where; online: OnlineInfo; lang: 'ar' | 'en'; address: Address; setAddress: (a: Address) => void; name: string; setName: (s: string) => void;
  phone: string; setPhone: (s: string) => void; bad: Set<string>; onWhere: () => void }) {
  const o = OW[lang];
  const field = (k: string) => `h-12 w-full rounded-2xl border-2 bg-white px-3.5 text-base outline-none focus:border-[var(--brand)] ${bad.has(k) ? 'border-[#B4232A]' : 'border-[#ECEBE7]'}`;
  const put = (k: keyof Address) => (e: { target: { value: string } }) => setAddress({ ...address, [k]: e.target.value });
  const input = (k: keyof Address, more: object = {}, optional = false) => (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">{o[k]} {optional && <span className="font-normal text-[#6E6A64]">({o.optional})</span>}</span>
      <input id={`eat-${k}`} value={address[k]} onChange={put(k)} dir="auto" aria-invalid={bad.has(k)} className={field(k)} {...more} />
    </label>
  );
  const label = areaLabel(where, online, lang);
  return (
    <div className="space-y-5">
      {where.mode === 'delivery' && (
        <fieldset>
          <legend className="mb-2 text-[17px] font-semibold">{o.details}</legend>
          <button type="button" id="eat-area" onClick={onWhere}
            className={`mb-3 flex min-h-13 w-full items-center gap-3 rounded-2xl border-2 bg-white px-3.5 py-2 text-start ${bad.has('area') ? 'border-[#B4232A]' : 'border-[#ECEBE7]'}`}>
            <MapPin className="size-5 shrink-0 text-[var(--brand-deep)]" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-xs text-[#6E6A64]">{o.area}</span>
              <span className="block truncate font-semibold" dir="auto">{label || o.choose}</span>
            </span>
            <span className="text-sm font-semibold text-[var(--brand-deep)]">{label ? o.change : ''}</span>
            {!label && <ChevronLeft className="size-5 text-[#6E6A64] ltr:rotate-180" aria-hidden />}
          </button>
          <div className="grid grid-cols-6 gap-3">
            <div className="col-span-4">{input('street', { autoComplete: 'address-line1' })}</div>
            <div className="col-span-2">{input('building')}</div>
            <div className="col-span-3">{input('floor', {}, true)}</div>
            <div className="col-span-3">{input('apartment', {}, true)}</div>
            <div className="col-span-6">{input('landmark', {}, true)}</div>
          </div>
        </fieldset>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">{o.name}</span>
          <input id="eat-name" value={name} onChange={e => setName(e.target.value)} dir="auto" autoComplete="name" aria-invalid={bad.has('name')} className={field('name')} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">{o.phone}</span>
          <input id="eat-phone" value={phone} onChange={e => setPhone(e.target.value)} type="tel" inputMode="tel" dir="ltr" autoComplete="tel" aria-invalid={bad.has('phone')} aria-describedby="eat-phone-hint" className={field('phone')} />
          <span id="eat-phone-hint" className="mt-1 block text-xs text-[#6E6A64]">{where.mode === 'delivery' ? o.phoneHint : o.phoneHintPickup}</span>
        </label>
      </div>
    </div>
  );
}
