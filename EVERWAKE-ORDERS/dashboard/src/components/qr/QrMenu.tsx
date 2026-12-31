'use client';
import { ArrowRight, Banknote, Bike, Check, Clock, CreditCard, Gift, Languages, Minus, Plus, MapPin, Phone, ShoppingBag, ShoppingBasket, Star, Ticket, Trash2, UtensilsCrossed, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { lalezar, readex } from '@/lib/fonts';
import { cuisineList, moneySign } from '@/lib/cuisines';
import type { Short } from '@/lib/pricing';
import { brandVars } from './brand';
import { kgText } from './kg';
import { DetailsFields, OW, WhereSheet, WhereTicket, areaLabel, emptyAddress, goBranch, useWhere, type Address, type OnlineInfo, type Where } from './OnlineOrder';
import { ShopAisles, type ShelfTools } from './ShopAisles';
import { GiftCoupon, loadReward, rewardKey, usableNow, WelcomeSheet, type FriendLink, type Retention, type SavedReward } from './QrWelcome';

// The branch's menu on the customer's phone, from a QR code on the counter
// or a table. They pick dishes and choices, then pay by card or cash at the
// counter. Prices here are a preview: the server prices the cart again.
//
// The look is the order ticket: the restaurant's own colour, its name and
// prices in menu-board lettering, a ticket stub saying where they sit and
// when it will be ready, and a receipt for the cart. Motion only answers
// the customer: a dish flies into the cart, the total counts up, a missing
// choice shakes.
export interface QrOption { name: string; name_en?: string | null; price: number | null; extra_charge?: boolean }
export interface QrLevel { level: number; label_ar: string; label_en?: string | null; required: boolean; min: number | null; max: number | null; options: QrOption[] }
export interface QrItem {
  code: string; name: string; name_en: string | null; desc: string | null; price: number | null; unit: string;
  qty_step: number | null; min_qty: number | null; signature: boolean; available: boolean; photo: string | null; levels: QrLevel[];
  left?: number | null;                  // a supermarket's product with few left (021)
}
export interface QrMenuData {
  ok: boolean; error?: string;
  restaurant: { kind?: 'restaurant' | 'supermarket'; name_ar: string; name_en: string | null; currency_symbol: string; currency?: string; language: string; logo_url: string | null; color: string | null };
  branch: { id: string; code: string; name_ar: string; name_en: string | null; state: string; busy_reason: string | null; hours_text_ar: string | null;
            prep_minutes: number; vat_percent: number | null; price_note_ar: string | null };
  table: string | null;
  pay: { card: boolean; cash: boolean };
  categories: { id: string | null; name_ar: string | null; name_en: string | null; items: QrItem[] }[];
  offers: { title_ar: string; title_en: string | null; description_ar: string | null; every_nth_order: number | null }[];
  pairs: Record<string, string[]>;
  retention?: Retention | null;          // the welcome gift, how "ready" reaches them (019)
}
interface Line { key: string; code: string; quantity: number; choices: { level: number; selected: string[] }[]; notes: string }
interface Quote {
  ok: boolean; error?: string; detail?: string; subtotal: number; discount_total: number; vat: number | null; total: number;
  offers: { id: string; title: string; amount: number }[]; gifts: { name: string; quantity: number; unit: string }[];
  reward?: { ok: boolean; code: string; error?: string; title_ar?: string; title_en?: string | null; min_subtotal?: number | null;
             usable_on?: string; expired_on?: string } | null;
  short?: Short[];                       // more than the shelf holds (a supermarket)
  delivery?: { fee: number | null; known: boolean; min_order: number | null; out: boolean } | null;   // an online order brought to them
}

// Arabic counts the way they are said: صنف واحد، صنفين، 3 أصناف، 11 صنف
const arCount = (n: number) => n === 1 ? 'صنف واحد' : n === 2 ? 'صنفين' : n <= 10 ? `${n} أصناف` : `${n} صنف`;
const W = {
  ar: {
    table: 'ترابيزة', bringIt: 'هنجيبهولك لحد الترابيزة', counter: 'استلام من الكاشير', counterSub: 'هننادي رقمك أول ما يجهز',
    ready: (m: number) => `جاهز في حوالي ${m} دقيقة`, closed: 'الفرع مقفول دلوقتي', busy: 'الفرع عليه ضغط ومش واخد طلبات جديدة دلوقتي',
    soldOut: 'خلص', favourites: 'أشهر أكلاتنا', items: (n: number) => arCount(n), every: (n: number) => `كل ${n} طلبات`,
    add: 'ضيف للطلب', choose: (l: string) => `اختار ${l}`, required: 'لازم تختار', optional: 'اختياري', upTo: (n: number) => `لحد ${n}`,
    notes: 'ملاحظة للمطبخ', notesHint: 'من غير بصل، حار زيادة…', yourOrder: 'طلبك', see: 'شوف طلبك', count: (n: number) => arCount(n),
    name: 'اسمك', phone: 'رقم موبايلك', optionalField: 'اختياري', phoneHint: 'عشان الإيصال ونقاط المكافآت', pay: 'هتدفع إزاي؟', payFirst: 'اختار طريقة الدفع الأول',
    card: 'كارت أو محفظة', cardSub: 'ادفع دلوقتي من موبايلك', cash: 'كاش', cashSub: 'ادفع للكاشير وقوله رقمك',
    place: 'ابعت الطلب', total: 'الإجمالي', vat: (p: number) => `الأسعار من غير ضريبة ${p}%`, empty: 'لسه مفيش حاجة في طلبك',
    subtotal: 'الأصناف', vatLine: 'ضريبة', gift: 'هدية', goesWith: 'بيتطلب معاه غالباً', addIt: 'ضيفه', perKg: 'الكيلو', sending: 'بنبعت طلبك…',
    langSwitch: 'English', close: 'اقفل', remove: 'شيله من الطلب', fav: 'من أشهر أكلاتنا', less: 'أقل', more: 'زوّد',
    claimGift: 'هدية ليك — دوس وخدها', haveCode: 'عندك كود هدية؟', codeLabel: 'كود الهدية', apply: 'استخدمه', removeCode: 'شيل الكود',
    codeOn: (t: string) => `الكود اتطبق: ${t}`,
    codeErrors: { NOT_FOUND: 'الكود ده مش صحيح', USED: 'الكود ده اتستخدم قبل كده', OFFER_OFF: 'العرض ده مبقاش متاح',
                  EXPIRED: (d?: string) => d ? `الكود خلص يوم ${d}` : 'الكود خلص', NOT_YET: (d?: string) => d ? `الكود يشتغل من ${d}` : 'الكود لسه مبدأش',
                  NOT_APPLIED: (m?: number | null) => m ? `الكود محتاج طلب بـ ${m} على الأقل` : 'في عرض أحسن متطبق على طلبك — الكود هيفضل معاك' },
    errors: { SOLD_OUT: 'صنف خلص من شوية: ', CHOICE_MISSING: 'محتاج تختار: ', BRANCH_CLOSED: 'الفرع مقفول دلوقتي', BRANCH_BUSY: 'الفرع مش واخد طلبات دلوقتي',
              NOT_ON_MENU: 'صنف مش متاح دلوقتي', DINE_IN_ONLY: 'الصنف ده للأكل في المكان بس: ', default: 'الطلب موصلش، جرّب تاني' } as Record<string, string>
  },
  en: {
    table: 'Table', bringIt: 'We bring it to your table', counter: 'Pick up at the counter', counterSub: 'We call your number when it is ready',
    ready: (m: number) => `Ready in about ${m} min`, closed: 'The branch is closed right now', busy: 'The branch is too busy for new orders right now',
    soldOut: 'Sold out', favourites: 'House favourites', items: (n: number) => `${n} dishes`, every: (n: number) => `Every ${n} orders`,
    add: 'Add to order', choose: (l: string) => `Choose ${l}`, required: 'Required', optional: 'Optional', upTo: (n: number) => `Up to ${n}`,
    notes: 'Note for the kitchen', notesHint: 'No onions, extra spicy…', yourOrder: 'Your order', see: 'View order', count: (n: number) => n === 1 ? '1 item' : `${n} items`,
    name: 'Your name', phone: 'Your mobile', optionalField: 'optional', phoneHint: 'For the receipt and reward points', pay: 'How will you pay?', payFirst: 'Choose how to pay first',
    card: 'Card or wallet', cardSub: 'Pay now on your phone', cash: 'Cash', cashSub: 'Pay at the counter with your number',
    place: 'Send order', total: 'Total', vat: (p: number) => `Prices exclude ${p}% VAT`, empty: 'Nothing in your order yet',
    subtotal: 'Items', vatLine: 'VAT', gift: 'Free', goesWith: 'Often ordered with it', addIt: 'Add', perKg: 'kg', sending: 'Sending your order…',
    langSwitch: 'عربي', close: 'Close', remove: 'Remove from order', fav: 'A house favourite', less: 'Fewer', more: 'More',
    claimGift: 'A gift for you — tap to claim', haveCode: 'Have a gift code?', codeLabel: 'Gift code', apply: 'Use it', removeCode: 'Remove code',
    codeOn: (t: string) => `Code applied: ${t}`,
    codeErrors: { NOT_FOUND: 'That code isn’t right', USED: 'That code has already been used', OFFER_OFF: 'That offer has ended',
                  EXPIRED: (d?: string) => d ? `That code ended on ${d}` : 'That code has ended', NOT_YET: (d?: string) => d ? `That code works from ${d}` : 'That code hasn’t started yet',
                  NOT_APPLIED: (m?: number | null) => m ? `That code needs an order of at least ${m}` : 'A better offer already applies — you keep the code' },
    errors: { SOLD_OUT: 'Just sold out: ', CHOICE_MISSING: 'Please choose: ', BRANCH_CLOSED: 'The branch is closed right now', BRANCH_BUSY: 'The branch is not taking orders right now',
              NOT_ON_MENU: 'A dish is not available right now', DINE_IN_ONLY: 'Only served at a table: ', default: 'The order did not go through. Try again.' } as Record<string, string>
  }
};
type Words = typeof W.ar;
// a supermarket (021) says some of it differently
const SHOP: Record<'ar' | 'en', Partial<Words> & { gone: string; branchMoves: string; only: (n: string, q: string) => string; out: (n: string) => string; allOfIt: string; noteHint: string }> = {
  ar: {
    notes: 'ملاحظة على الصنف', notesHint: 'لو مش موجود ابعتوا نوع تاني…', noteHint: 'لو حاجة خلصت كلموني، أو ابعتوا بديل…', empty: 'لسه مفيش حاجة في السلة', yourOrder: 'السلة', see: 'شوف السلة', add: 'ضيف للسلة', remove: 'شيله من السلة',
    phoneHint: 'عشان لو احتاجنا نكلمك', gone: 'فيه صنف من السلة مبقاش متاح، فشيلناه.', branchMoves: 'المنطقة دي تبع فرع تاني، بنفتحلك أصنافه…', allOfIt: 'ده كل اللي عندنا',
    only: (n, q) => `فاضل ${q} بس من ${n}، فعدلنا الكمية.`, out: n => `${n} خلص، فشيلناه من السلة.`
  },
  en: {
    items: n => n === 1 ? '1 product' : `${n} products`, notes: 'Note about this product', notesHint: 'If it’s out, send another brand…', noteHint: 'If something is out, call me or send another brand…', empty: 'Nothing in your basket yet',
    yourOrder: 'Your basket', see: 'View basket', add: 'Add to basket', remove: 'Remove from basket', phoneHint: 'In case we need to call you',
    gone: 'A product in your basket is no longer sold, so we removed it.', branchMoves: 'Another branch covers that area. Opening its products…', allOfIt: 'That’s all we have',
    only: (n, q) => `Only ${q} of ${n} left, so we changed the quantity.`, out: n => `${n} just sold out, so we removed it.`
  }
};
const fmt = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-US');
const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const buzz = (ms = 12) => { try { navigator.vibrate?.(ms); } catch { /* not offered */ } };
// what the customer can choose here (a choice priced only at the branch is left out)
const levelsOf = (i: QrItem) => i.levels.map(l => ({ ...l, options: l.options.filter(o => !o.extra_charge) })).filter(l => l.options.length);
// a dish with nothing to choose goes straight into the order
const isSimple = (i: QrItem) => i.unit !== 'kg' && levelsOf(i).length === 0;

// a number that counts to its new value instead of jumping
function useTween(value: number, ms = 450) {
  const [v, setV] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const a = from.current, b = value;
    if (a === b) return;
    if (reduced()) { from.current = b; setV(b); return; }
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms), x = a + (b - a) * (1 - Math.pow(1 - k, 3));
      from.current = x; setV(x);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return Math.abs(v - value) < 0.005 ? value : Math.round(v);
}

export { brandVars };

// With `online` it is the restaurant's own ordering page (020): the same menu
// and cart, brought to an address or collected from the branch.
export function QrMenu({ data, code, initialLang, online, rating }: { data: QrMenuData; code: string; initialLang?: 'ar' | 'en'; online?: OnlineInfo;
                                                               rating?: { stars: number; count: number } | null }) {
  const [lang, setLangState] = useState<'ar' | 'en'>(initialLang || (data.restaurant.language === 'en' ? 'en' : 'ar'));
  // remembered for the order page too (its alerts, rating and friend card), and the next visit
  const setLang = (l: 'ar' | 'en') => {
    setLangState(l);
    try { for (const p of ['/q', '/eat']) document.cookie = `qr_lang=${l}; path=${p}; max-age=31536000; samesite=lax`; } catch { /* cookies off */ }
  };
  const shop = data.restaurant.kind === 'supermarket';
  const w: Words = shop ? { ...W[lang], ...SHOP[lang] } : W[lang];
  const o = shop ? { ...OW[lang], gone: SHOP[lang].gone } : OW[lang];
  const { where, look } = useWhere(online);
  const [whereOpen, setWhereOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const sym = moneySign(data.restaurant.currency_symbol, data.restaurant.currency, lang);
  const items = useMemo(() => new Map(data.categories.flatMap(c => c.items).map(i => [i.code, i])), [data]);
  const [lines, setLines] = useState<Line[]>([]);
  const [open, setOpen] = useState<QrItem | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [suggest, setSuggest] = useState<QrItem | null>(null);
  const [cat, setCat] = useState(0);
  const cartRef = useRef<HTMLButtonElement>(null);
  const bubbleRef = useRef<HTMLSpanElement>(null);
  const sideRef = useRef<HTMLHeadingElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const chipRefs = useRef<(HTMLAnchorElement | null)[]>([]);
  const closed = ['closed', 'not_accepting'].includes(data.branch.state);
  const busy = data.branch.state === 'busy';
  const nameOf = (i: { name: string; name_en: string | null }) => (lang === 'en' && i.name_en) || i.name;

  // the cart survives a refresh (this phone only); online it also follows them to another branch of the
  // restaurant, and an assistant's cart opens straight away. A dish this branch doesn't have is left out, and said.
  const cartKey = online ? 'eat-cart-' + online.slug : 'qr-cart-' + code;
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let kept: Line[] = [];
    try { kept = JSON.parse(localStorage.getItem(cartKey) || '[]') || []; } catch { /* private mode */ }
    const token = online?.start.cart;
    let first = false;
    if (token) {
      try { first = sessionStorage.getItem('eat-opened') !== token; sessionStorage.setItem('eat-opened', token); } catch { first = true; }
      if (first) kept = online.start.lines.map(l => ({ key: crypto.randomUUID(), code: l.code, quantity: l.quantity, choices: l.choices || [], notes: l.notes || '' }));
    }
    const here = online ? kept.filter(l => items.get(l.code)?.available) : kept;
    setLines(here);
    setLoaded(true);
    if (online && here.length < kept.length) setNotice(o.gone);
    if (first && here.length) { setNotice(here.length < kept.length ? `${o.from_ai} ${o.gone}` : o.from_ai); setCartOpen(true); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartKey]);
  useEffect(() => { if (loaded) try { localStorage.setItem(cartKey, JSON.stringify(lines)); } catch { /* private mode */ } }, [lines, cartKey, loaded]);

  // the welcome gift: the guest's code if this phone has one; the gift (or a
  // friend's, from their link) before the menu if not — once per visit
  const [reward, setReward] = useState<SavedReward | null>(null);
  const [friend, setFriend] = useState<FriendLink | null>(null);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const welcome = data.retention?.welcome || null;
  const laterKey = 'qr-gift-later-' + data.branch.id;
  useEffect(() => {
    const mine = loadReward(data.branch.id);
    setReward(mine);
    let later = false;
    try { later = sessionStorage.getItem(laterKey) === '1'; } catch { /* private mode */ }
    const ref = new URLSearchParams(window.location.search).get('ref');
    let gone = false;
    if (ref && !mine) {
      fetch(`/api/q/${code}/welcome?ref=${encodeURIComponent(ref)}`).then(r => r.json()).then((f: FriendLink) => {
        if (gone) return;
        if (f?.ok) { setFriend(f); setWelcomeOpen(true); } else if (welcome && !later && !online) setWelcomeOpen(true);
      }).catch(() => null);
    } else if (welcome && !mine && !later && !online) {   // online the gift waits as a coupon above the menu
      const t = setTimeout(() => !gone && setWelcomeOpen(true), 500);
      return () => { gone = true; clearTimeout(t); };
    }
    return () => { gone = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, data.branch.id]);
  const closeWelcome = () => { setWelcomeOpen(false); try { sessionStorage.setItem(laterKey, '1'); } catch { /* private mode */ } };

  // a sheet open: the page behind stays still
  useEffect(() => {
    document.body.style.overflow = open || cartOpen || welcomeOpen || whereOpen ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [open, cartOpen, welcomeOpen, whereOpen]);
  // the suggestion steps aside by itself
  useEffect(() => { if (!suggest) return; const t = setTimeout(() => setSuggest(null), 9000); return () => clearTimeout(t); }, [suggest]);

  // the category the customer is reading lights up, and its tab slides into view
  useEffect(() => {
    const els = data.categories.map((_, i) => document.getElementById(`cat-${i}`)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver(entries => {
      const top = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (top) setCat(Number(top.target.id.slice(4)));
    }, { rootMargin: '-120px 0px -60% 0px' });
    els.forEach(e => io.observe(e));
    return () => io.disconnect();
  }, [data.categories]);
  useEffect(() => {
    const nav = navRef.current, chip = chipRefs.current[cat];
    if (!nav || !chip) return;
    const n = nav.getBoundingClientRect(), c = chip.getBoundingClientRect();
    nav.scrollBy({ left: c.left + c.width / 2 - (n.left + n.width / 2), behavior: reduced() ? 'auto' : 'smooth' });
  }, [cat]);

  const linePrice = useCallback((l: Line) => {
    const i = items.get(l.code); if (!i) return 0;
    const adds = l.choices.reduce((s, c) => s + c.selected.reduce((x, n) => x + Number(i.levels.find(v => v.level === c.level)?.options.find(o => o.name === n)?.price || 0), 0), 0);
    return (Number(i.price || 0) + adds) * l.quantity;
  }, [items]);
  const count = lines.reduce((s, l) => s + (items.get(l.code)?.unit === 'kg' ? 1 : l.quantity), 0);
  const total = lines.reduce((s, l) => s + linePrice(l), 0);
  const shownTotal = useTween(total);
  const inCart = (c: string) => lines.filter(l => l.code === c).reduce((s, l) => s + (items.get(c)?.unit === 'kg' ? 1 : l.quantity), 0);
  const plainLine = (c: string) => lines.find(l => l.code === c && !l.choices.length && !l.notes);

  // the dish flies from where it was tapped into the order bar, which answers with a bump
  const fly = (from: Element | null, photo: string | null) => {
    const bar = cartRef.current;
    const land = () => {
      bar?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.05)' }, { transform: 'scale(1)' }], { duration: 340, easing: 'ease-out' });
      bubbleRef.current?.animate([{ transform: 'scale(.5)' }, { transform: 'scale(1.3)' }, { transform: 'scale(1)' }], { duration: 360, easing: 'cubic-bezier(.3,1.6,.5,1)' });
    };
    if (!from || reduced()) { land(); return; }
    const a = from.getBoundingClientRect();
    // the bar at the bottom of a phone, the basket beside the products on a computer
    const side = sideRef.current?.getBoundingClientRect();
    const b = side?.width ? { left: side.left, top: side.top, width: 40, height: side.height } : bubbleRef.current && lines.length ? bubbleRef.current.getBoundingClientRect() : { left: innerWidth / 2 - 20, top: innerHeight - 56, width: 40, height: 40 };
    const dot = document.createElement('div');
    const size = 46;
    Object.assign(dot.style, {
      position: 'fixed', left: `${a.left + a.width / 2 - size / 2}px`, top: `${a.top + a.height / 2 - size / 2}px`, width: `${size}px`, height: `${size}px`,
      borderRadius: '50%', zIndex: '60', pointerEvents: 'none', boxShadow: '0 8px 20px rgba(0,0,0,.25)', border: '3px solid #fff',
      background: photo ? `center / cover url("${photo}")` : 'var(--brand)'
    });
    (document.querySelector('.qr-root') || document.body).appendChild(dot);
    const dx = b.left + b.width / 2 - (a.left + a.width / 2), dy = b.top + b.height / 2 - (a.top + a.height / 2);
    dot.animate([
      { transform: 'translate(0,0) scale(1)' },
      { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 90}px) scale(.85)`, offset: 0.45 },
      { transform: `translate(${dx}px, ${dy}px) scale(.3)`, opacity: 0.7 }
    ], { duration: 640, easing: 'cubic-bezier(.45,0,.55,1)' }).onfinish = () => { dot.remove(); land(); };
  };

  const suggestAfter = (c: string) => {
    const next = (data.pairs[c] || []).map(x => items.get(x)).find(x => x && x.available && x.code !== c && !lines.some(y => y.code === x.code));
    setSuggest(next || null);
  };
  const addLine = (l: Line, from: Element | null) => {
    const i = items.get(l.code);
    setLines(ls => {
      const same = !l.choices.length && !l.notes && ls.find(x => x.code === l.code && !x.choices.length && !x.notes);
      return same ? ls.map(x => x === same ? { ...x, quantity: Math.round((x.quantity + l.quantity) * 100) / 100 } : x) : [...ls, l];
    });
    buzz();
    fly(from, i?.photo || null);
    suggestAfter(l.code);
  };
  // a supermarket never lets the basket hold more than the shelf does
  const inBasket = (c: string) => lines.filter(l => l.code === c).reduce((s, l) => s + l.quantity, 0);
  const isFull = (i: QrItem) => i.left != null && inBasket(i.code) + (i.unit === 'kg' ? Number(i.qty_step || 0.25) : 1) > i.left + 1e-6;
  const fitShelf = (short: Short[]) => {
    const left = new Map(short.map(x => [x.code, x.left]));
    const said = short.map(x => {
      const i = items.get(x.code), step = i?.unit === 'kg' ? Number(i.qty_step || 0.25) : 1, name = i ? nameOf(i) : x.name;
      const fits = Math.floor(x.left / step + 1e-6) * step;
      left.set(x.code, fits);
      return fits > 0 ? SHOP[lang].only(name, i?.unit === 'kg' ? kgText(fits, lang) : String(fits)) : SHOP[lang].out(name);
    }).join(' ');
    setLines(ls => ls.flatMap(l => {
      const room = left.get(l.code);
      if (room == null) return [l];
      const quantity = Math.min(l.quantity, room);
      left.set(l.code, Math.round((room - quantity) * 1000) / 1000);
      return quantity > 0 ? [{ ...l, quantity }] : [];
    }));
    setNotice(said);
    return said;
  };
  const quickAdd = (i: QrItem, from: Element | null) => addLine({ key: crypto.randomUUID(), code: i.code, quantity: 1, choices: [], notes: '' }, from);
  const quickLess = (i: QrItem) => {
    buzz(8);
    setLines(ls => {
      const p = ls.find(x => x.code === i.code && !x.choices.length && !x.notes);
      if (!p) return ls;
      return p.quantity <= 1 ? ls.filter(x => x !== p) : ls.map(x => x === p ? { ...x, quantity: x.quantity - 1 } : x);
    });
  };
  const tapAdd = (i: QrItem, el: Element) => { if (isSimple(i)) quickAdd(i, el); else setOpen(i); };

  const favourites = data.categories.flatMap(c => c.items).filter(i => i.signature && i.available);
  const allCount = items.size;
  const tools: ShelfTools = {
    nameOf, count: w.items, open: setOpen, full: isFull, amount: (n, unit) => unit === 'kg' ? kgText(n, lang) : String(n), price: i => priceTag(i),
    inBag: i => isSimple(i) || !inCart(i.code) ? '' : i.unit === 'kg' ? kgText(Math.round(inBasket(i.code) * 1000) / 1000, lang) : String(inCart(i.code)),
    add: i => <AddControl name={nameOf(i)} w={w} qty={plainLine(i.code)?.quantity || 0} simple={isSimple(i)} inCart={inCart(i.code)} full={isFull(i)} onAdd={el => tapAdd(i, el)} onLess={() => quickLess(i)} />
  };
  const priceTag = (i: QrItem, size = 'text-[22px]') => i.price == null ? null : (
    <span className="flex items-baseline gap-1">
      <span className={`board ${size}`}>{fmt(i.price)}</span>
      <span className="text-sm font-medium">{sym}</span>
      {i.unit === 'kg' && <span className="text-xs text-[#6E6A64]">/ {w.perKg}</span>}
    </span>
  );

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} style={brandVars(data.restaurant.color)}
         className={`qr-root ${lalezar.variable} ${readex.variable} min-h-screen pb-32 ${online ? 'lg:pb-16' : ''}`}>
      <div className={`mx-auto max-w-lg ${online ? 'lg:max-w-none' : ''}`}>
        {/* the restaurant, and the stub: where they sit and when it will be ready */}
        {online ? (
          <header className="relative overflow-hidden bg-[var(--brand-deep)] text-white">
            {online.cover_url && <img src={online.cover_url} alt="" className="absolute inset-0 size-full object-cover" />}
            {online.cover_url && <span aria-hidden className="absolute inset-0 bg-[linear-gradient(to_top,rgba(16,15,14,.86),rgba(16,15,14,.5)_55%,rgba(16,15,14,.42))]" />}
            <div className="relative mx-auto max-w-6xl px-5 pb-16 pt-4 lg:px-8 lg:pb-20">
              <div className="flex items-center justify-between gap-3">
                {online.listed
                  ? <a href="/eat" className="flex h-11 items-center gap-1.5 rounded-full text-sm font-medium focus-visible:outline-2 focus-visible:outline-current">
                      <ArrowRight className="size-4 ltr:rotate-180" aria-hidden /> {o.all}
                    </a>
                  : <span />}
                <button type="button" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
                  className="flex h-11 items-center gap-1.5 rounded-full bg-black/35 px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current">
                  <Languages className="size-4" aria-hidden /> {w.langSwitch}
                </button>
              </div>
              <div className={`flex items-end gap-4 ${shop ? 'mt-5 lg:mt-14' : 'mt-10 lg:mt-24'}`}>
                {data.restaurant.logo_url && <img src={data.restaurant.logo_url} alt="" className="size-16 shrink-0 rounded-2xl bg-white object-cover lg:size-24" />}
                <div className="min-w-0">
                  <h1 className="board text-[44px] lg:text-[72px]">{(lang === 'en' && data.restaurant.name_en) || data.restaurant.name_ar}</h1>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px]">
                    {rating && <span className="flex items-center gap-1 font-semibold"><Star className="size-4 fill-current" aria-hidden /> {rating.stars} <span className="font-normal opacity-85">({rating.count})</span></span>}
                    {online.cuisines.length > 0 && <span>{cuisineList(online.cuisines, lang)}</span>}
                  </p>
                </div>
              </div>
              {((lang === 'en' && online.about_en) || online.about_ar) && (
                <p className="mt-3 max-w-[60ch] leading-relaxed" dir="auto">{(lang === 'en' && online.about_en) || online.about_ar}</p>
              )}
            </div>
          </header>
        ) : (
          <header className="bg-[var(--brand)] px-5 pb-16 pt-5 text-[var(--brand-on)]">
            <div className="flex items-center justify-between">
              {data.restaurant.logo_url
                ? <img src={data.restaurant.logo_url} alt="" className="size-14 rounded-2xl bg-white object-cover shadow-[0_6px_16px_rgba(0,0,0,.18)]" />
                : <span />}
              <button onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
                className="flex h-10 items-center gap-1.5 rounded-full bg-black/15 px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current">
                <Languages className="size-4" aria-hidden /> {w.langSwitch}
              </button>
            </div>
            <h1 className="board mt-5 text-[44px]">{(lang === 'en' && data.restaurant.name_en) || data.restaurant.name_ar}</h1>
            <p className="mt-1 text-[15px] opacity-85">{(lang === 'en' && data.branch.name_en) || data.branch.name_ar}</p>
          </header>
        )}

        <div className={online ? 'mx-auto max-w-6xl lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-8 lg:px-8' : 'contents'}>
        <div className={online ? 'relative z-[1] -mt-11 min-w-0 px-4 lg:col-start-2 lg:row-start-1 lg:-mt-12 lg:px-0' : 'relative z-[1] -mt-11 px-4'}>
          {online ? (
            <div className="lg:sticky lg:top-6 lg:space-y-4">
              <WhereTicket where={where} online={online} lang={lang} sym={sym} fmt={fmt} prep={data.branch.prep_minutes || 20} onOpen={() => setWhereOpen(true)}
                onMode={m => { look(m, where.area, where.at); if (m === 'delivery' && !where.area && !where.at) setWhereOpen(true); }}
                blocked={closed || busy ? <>
                  <p className="font-semibold text-[#B4232A]">{closed ? w.closed : w.busy}</p>
                  {closed && data.branch.hours_text_ar && <p className="mt-1 text-sm text-[#6E6A64]">{data.branch.hours_text_ar}</p>}
                </> : null} />
              {/* on a computer the order stays beside the menu */}
              <section aria-label={w.yourOrder} className="hidden rounded-2xl bg-white p-5 lg:block">
                <h2 ref={sideRef} className="board text-[28px]">{w.yourOrder}</h2>
                {lines.length === 0 ? <p className="mt-3 text-[#6E6A64]">{w.empty}</p> : <>
                  <ul className="mt-3 max-h-[38vh] space-y-2.5 overflow-y-auto">
                    {lines.map(l => { const i = items.get(l.code); return i && (
                      <li key={l.key} className="flex items-start gap-2.5 text-[15px]">
                        <span className="min-w-7 font-semibold tabular-nums text-[var(--brand-deep)]">{i.unit === 'kg' ? kgText(l.quantity, lang) : `${l.quantity}×`}</span>
                        <span className="min-w-0 flex-1">{nameOf(i)}{l.choices.length > 0 && <span className="block text-sm text-[#6E6A64]">{l.choices.flatMap(c => c.selected).join('، ')}</span>}</span>
                        <span className="shrink-0 tabular-nums">{fmt(linePrice(l))}&nbsp;{sym}</span>
                      </li>
                    ); })}
                  </ul>
                  <button type="button" onClick={() => { setCartOpen(true); setSuggest(null); }}
                    className="mt-5 flex h-14 w-full items-center justify-between rounded-[18px] bg-[var(--brand)] px-5 font-semibold text-[var(--brand-on)] transition-transform duration-150 ease-out active:scale-[.98]">
                    <span>{w.see}</span><span className="board text-2xl">{fmt(shownTotal)}<span className="ms-1 font-[family-name:var(--font-qr)] text-sm">{sym}</span></span>
                  </button>
                </>}
              </section>
            </div>
          ) : (
          <div className="ticket flex items-stretch rounded-2xl bg-white shadow-[0_10px_30px_rgba(29,28,26,.12)]">
            <div className="flex w-28 shrink-0 flex-col items-center justify-center px-3 py-4 text-[var(--brand-deep)]">
              {data.table
                ? <><span className="text-xs font-medium text-[#6E6A64]">{w.table}</span><span className="board text-[52px]">{data.table}</span></>
                : <ShoppingBag className="size-10" aria-hidden />}
            </div>
            <div className="my-3 border-s-2 border-dashed border-[#E2E1DC]" />
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5 px-4 py-4">
              {closed || busy ? (
                <>
                  <p className="font-semibold text-[#B4232A]">{closed ? w.closed : w.busy}</p>
                  {closed && data.branch.hours_text_ar && <p className="text-sm text-[#6E6A64]">{data.branch.hours_text_ar}</p>}
                </>
              ) : (
                <>
                  <p className="font-semibold">{data.table ? w.bringIt : w.counter}</p>
                  <p className="flex items-center gap-1.5 text-sm text-[#6E6A64]"><Clock className="size-4 shrink-0" aria-hidden /> {w.ready(data.branch.prep_minutes || 15)}</p>
                  <p className="flex items-center gap-2 text-sm text-[#6E6A64]">
                    {data.pay.cash && <span className="flex items-center gap-1"><Banknote className="size-4" aria-hidden /> {w.cash}</span>}
                    {data.pay.card && <span className="flex items-center gap-1"><CreditCard className="size-4" aria-hidden /> {w.card}</span>}
                  </p>
                </>
              )}
            </div>
          </div>
          )}
        </div>

        <div className={online ? 'min-w-0 lg:col-start-1 lg:row-start-1 lg:-mx-4' : 'contents'}>
        {/* offers, as coupons — the guest's own gift first */}
        {(data.offers.length > 0 || reward || (welcome && !reward)) && (
          <div className="no-bar mt-5 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4">
            {reward && <GiftCoupon reward={reward} lang={lang} onOpen={lines.length ? () => { setCartOpen(true); setSuggest(null); } : undefined} />}
            {welcome && !reward && (
              <button type="button" onClick={() => setWelcomeOpen(true)}
                className="flex w-[78%] max-w-72 shrink-0 snap-start gap-3 rounded-2xl bg-[var(--brand)] p-3.5 text-start text-[var(--brand-on)] transition-transform duration-150 ease-out active:scale-[.98]">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--brand-on)] text-[var(--brand)]"><Gift className="size-5" aria-hidden /></span>
                <span className="min-w-0">
                  <span className="block font-semibold leading-snug">{(lang === 'en' && welcome.title_en) || welcome.title_ar}</span>
                  <span className="mt-0.5 block text-xs opacity-90">{w.claimGift}</span>
                </span>
              </button>
            )}
            {data.offers.map((o, i) => (
              <div key={i} className={`flex shrink-0 snap-start items-center gap-3 rounded-2xl border-2 border-dashed border-[var(--brand)] bg-[var(--brand-wash)] p-3.5 ${data.offers.length === 1 && !reward && !welcome ? 'w-full sm:w-auto sm:pe-6' : 'w-[78%] max-w-72'}`}>
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--brand)] text-[var(--brand-on)]">
                  {o.every_nth_order ? <Gift className="size-5" aria-hidden /> : <Ticket className="size-5" aria-hidden />}
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold text-balance leading-snug text-[var(--brand-deep)]">{(lang === 'en' && o.title_en) || o.title_ar}</span>
                  {(o.description_ar || o.every_nth_order) && (
                    <span className="mt-0.5 line-clamp-2 block text-xs text-[#6E6A64]">{o.every_nth_order ? w.every(o.every_nth_order) : o.description_ar}</span>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* a supermarket: its search and sections; a restaurant: its categories, the one being read is filled */}
        {shop && <ShopAisles data={data} lang={lang} tools={tools} />}
        {!shop && <nav ref={navRef} aria-label="Menu" className="no-bar sticky top-0 z-10 mt-4 flex gap-2 overflow-x-auto bg-[#F1F2EF]/[.97] px-4 py-3 backdrop-blur-md">
          {data.categories.map((c, i) => (
            <a key={i} ref={el => { chipRefs.current[i] = el; }} href={`#cat-${i}`} aria-current={cat === i ? 'true' : undefined}
               onClick={e => { e.preventDefault(); setCat(i); document.getElementById(`cat-${i}`)?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth' }); }}
               className={`flex h-10 shrink-0 items-center rounded-full px-4 text-[15px] font-medium transition-colors duration-200
                 ${cat === i ? 'bg-[#1D1C1A] text-white' : 'bg-white text-[#1D1C1A] shadow-[0_1px_0_#E2E1DC]'}`}>
              {(lang === 'en' && c.name_en) || c.name_ar || '—'}
            </a>
          ))}
        </nav>}

        <main className="px-4">
          {!shop && favourites.length >= 2 && allCount > 6 && (
            <section className="pt-3">
              <h2 className="board text-[28px]">{w.favourites}</h2>
              <div className="no-bar -mx-4 mt-3 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-1">
                {favourites.map(i => (
                  <div key={i.code} role="button" tabIndex={0} onClick={() => setOpen(i)} onKeyDown={e => e.key === 'Enter' && setOpen(i)}
                    className="relative h-64 w-52 shrink-0 snap-start overflow-hidden rounded-[22px] bg-[var(--brand-deep)] text-white transition-transform duration-150 active:scale-[.98]">
                    {i.photo
                      ? <img src={i.photo} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />
                      : <span className="board absolute inset-0 flex items-center justify-center text-[96px] text-white/20">{nameOf(i).slice(0, 1)}</span>}
                    <span className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                    <span className="absolute inset-x-0 bottom-0 p-3.5">
                      <span className="board block text-[24px] drop-shadow">{nameOf(i)}</span>
                      <span className="mt-1.5 flex items-center justify-between">
                        {priceTag(i, 'text-[22px]')}
                        <AddControl name={nameOf(i)} w={w} qty={plainLine(i.code)?.quantity || 0} simple={isSimple(i)} inCart={inCart(i.code)}
                          onAdd={el => tapAdd(i, el)} onLess={() => quickLess(i)} light />
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {!shop && data.categories.map((c, ci) => (
            <section key={ci} id={`cat-${ci}`} className="scroll-mt-16 pt-7">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="board text-[30px]">{(lang === 'en' && c.name_en) || c.name_ar}</h2>
                <span className="text-sm text-[#6E6A64]">{w.items(c.items.length)}</span>
              </div>
              <div className={online ? 'mt-3 grid gap-3 xl:grid-cols-2' : 'mt-3 space-y-3'}>
                {c.items.map(i => (
                  <div key={i.code} role="button" tabIndex={i.available ? 0 : -1} aria-disabled={!i.available}
                    onClick={() => i.available && setOpen(i)} onKeyDown={e => e.key === 'Enter' && i.available && setOpen(i)}
                    className={`flex gap-3.5 rounded-[22px] bg-white p-3 shadow-[0_1px_0_#E2E1DC] transition-transform duration-150
                      ${i.available ? 'cursor-pointer active:scale-[.985]' : 'opacity-60'}`}>
                    <span className="relative size-[104px] shrink-0">
                      {i.photo
                        ? <img src={i.photo} alt="" loading="lazy" className={`size-full rounded-2xl object-cover ${i.available ? '' : 'grayscale'}`} />
                        : <span className="board flex size-full items-center justify-center rounded-2xl bg-[var(--brand-wash)] text-[46px] text-[var(--brand-deep)]">{nameOf(i).slice(0, 1)}</span>}
                      {!i.available && <span className="absolute inset-x-2 bottom-2 rounded-full bg-[#1D1C1A] py-0.5 text-center text-xs font-semibold text-white">{w.soldOut}</span>}
                      {inCart(i.code) > 0 && !isSimple(i) && (
                        <span key={inCart(i.code)} className="qr-pop absolute -end-1.5 -top-1.5 flex size-7 items-center justify-center rounded-full border-2 border-white bg-[var(--brand)] text-xs font-bold text-[var(--brand-on)]">
                          {inCart(i.code)}
                        </span>
                      )}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex items-start gap-1.5 text-[16.5px] font-semibold leading-snug">
                        {nameOf(i)}
                        {i.signature && <Star className="mt-1 size-3.5 shrink-0 fill-[var(--brand)] text-[var(--brand)]" aria-label={w.fav} />}
                      </span>
                      {i.desc && <span className="mt-1 line-clamp-2 text-[13px] leading-relaxed text-[#6E6A64]">{i.desc}</span>}
                      <span className="mt-auto flex items-end justify-between pt-2">
                        {priceTag(i)}
                        {i.available && <AddControl name={nameOf(i)} w={w} qty={plainLine(i.code)?.quantity || 0} simple={isSimple(i)} inCart={inCart(i.code)}
                                          onAdd={el => tapAdd(i, el)} onLess={() => quickLess(i)} />}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ))}
          {data.branch.vat_percent != null && <p className="pt-8 text-center text-xs text-[#6E6A64]">{w.vat(data.branch.vat_percent)}</p>}
          {online && (
            <section className="pt-12">
              <h2 className="board text-[30px]">{o.branches}</h2>
              <ul className="mt-3 grid gap-3 xl:grid-cols-2">
                {online.branches.map(b => (
                  <li key={b.code} className="rounded-[22px] bg-white p-4">
                    <p className="font-semibold">{(lang === 'en' && b.name_en) || b.name_ar}</p>
                    {(b.address_ar || b.address_en) && <p className="mt-1 text-sm leading-relaxed" dir="auto">{(lang === 'en' && b.address_en) || b.address_ar}</p>}
                    {b.hours_text_ar && <p className="mt-1 text-sm text-[#6E6A64]" dir="auto">{b.hours_text_ar}</p>}
                    <p className="mt-2 flex flex-wrap gap-x-5 text-sm font-semibold text-[var(--brand-deep)]">
                      {b.maps_url && <a href={b.maps_url} target="_blank" rel="noreferrer" className="flex min-h-11 items-center gap-1.5 underline underline-offset-4"><MapPin className="size-4" aria-hidden /> {o.map}</a>}
                      {b.phone && <a href={`tel:${b.phone}`} dir="ltr" className="flex min-h-11 items-center gap-1.5 underline underline-offset-4"><Phone className="size-4" aria-hidden /> {b.phone}</a>}
                    </p>
                  </li>
                ))}
              </ul>
              <p className="flex flex-wrap items-center gap-x-5 pt-10 text-sm text-[#6E6A64]">
                <span>{o.by}</span>
                <a href="/legal/privacy" className="flex min-h-11 items-center underline underline-offset-4">{o.legal}</a>
                <a href="/legal/terms" className="flex min-h-11 items-center underline underline-offset-4">{o.terms}</a>
              </p>
            </section>
          )}
        </main>
        </div>
        </div>
      </div>

      {/* the order bar: what is in it and what it costs, always within thumb reach */}
      <div inert={!lines.length || cartOpen}
           className={`fixed inset-x-0 bottom-0 z-20 mx-auto max-w-lg px-3 ${online ? 'lg:hidden' : ''} pb-[max(12px,env(safe-area-inset-bottom))] transition-transform duration-300
                       ${lines.length && !cartOpen ? 'translate-y-0' : 'pointer-events-none translate-y-[140%]'}`}>
        {suggest && !open && (
          <div className="qr-rise mb-2 flex items-center gap-3 rounded-2xl bg-white p-2.5 shadow-[0_10px_30px_rgba(29,28,26,.18)]">
            {suggest.photo
              ? <img src={suggest.photo} alt="" className="size-12 rounded-xl object-cover" />
              : <span className="board flex size-12 items-center justify-center rounded-xl bg-[var(--brand-wash)] text-2xl text-[var(--brand-deep)]">{nameOf(suggest).slice(0, 1)}</span>}
            <span className="min-w-0 flex-1">
              <span className="block text-xs text-[#6E6A64]">{w.goesWith}</span>
              <span className="block truncate font-semibold">{nameOf(suggest)}</span>
            </span>
            <button onClick={e => { const s = suggest; setSuggest(null); if (isSimple(s)) quickAdd(s, e.currentTarget); else setOpen(s); }}
              className="h-10 rounded-full bg-[var(--brand)] px-4 text-sm font-semibold text-[var(--brand-on)]">
              {w.addIt} {suggest.price != null && <>· {fmt(suggest.price)}&nbsp;{sym}</>}
            </button>
            <button onClick={() => setSuggest(null)} aria-label={w.close} className="flex size-10 items-center justify-center text-[#6E6A64]"><X className="size-4" /></button>
          </div>
        )}
        <button ref={cartRef} onClick={() => { setCartOpen(true); setSuggest(null); }}
          className="flex h-16 w-full items-center gap-3 rounded-[20px] bg-[var(--brand)] px-3 text-[var(--brand-on)] shadow-[0_12px_28px_-8px_var(--brand)]">
          <span ref={bubbleRef} className="board flex size-10 items-center justify-center rounded-full bg-[var(--brand-on)] text-xl text-[var(--brand)]">{count}</span>
          <span className="flex-1 text-start">
            <span className="block font-semibold leading-tight">{w.see}</span>
            <span className="block text-xs opacity-80">{w.count(count)}</span>
          </span>
          <span className="board text-[26px]">{fmt(shownTotal)}<span className="ms-1 font-[family-name:var(--font-qr)] text-sm">{sym}</span></span>
        </button>
      </div>

      {open && <ItemSheet item={open} w={w} lang={lang} sym={sym} shop={shop} most={open.left == null ? shop ? 200 : 50 : Math.max(0, open.left - inBasket(open.code))} onClose={() => setOpen(null)}
                          onAdd={(l, el) => { setOpen(null); addLine(l, el); }} />}
      {cartOpen && (
        <CartSheet data={data} code={code} w={w} lang={lang} lines={lines} setLines={setLines} items={items} linePrice={linePrice}
                   total={total} sym={sym} blocked={closed || busy} onClose={() => { setCartOpen(false); setNotice(''); }} reward={reward}
                   online={online} where={where} onWhere={() => setWhereOpen(true)} onMode={m => look(m, where.area, where.at)} notice={notice} cartKey={cartKey}
                   shop={shop} isFull={isFull} fitShelf={fitShelf} />
      )}
      {online && whereOpen && <WhereSheet Sheet={Sheet} where={where} online={online} lang={lang} sym={sym} fmt={fmt} onClose={() => setWhereOpen(false)} look={look} />}
      {welcomeOpen && (welcome || friend) && (
        <WelcomeSheet Sheet={Sheet} lang={lang} code={code} branchId={data.branch.id} gift={welcome} friend={friend}
                      onClose={closeWelcome} onClaimed={r => setReward(r)} />
      )}
    </div>
  );
}

// "+" on a dish; for a dish with nothing to choose it becomes − 2 + in place
function AddControl({ name, w, qty, simple, inCart, onAdd, onLess, light, full }: {
  name: string; w: Words; qty: number; simple: boolean; inCart: number; onAdd: (el: Element) => void; onLess: () => void; light?: boolean; full?: boolean;
}) {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  if (simple && qty > 0) {
    return (
      <span onClick={stop} className="flex h-10 items-center rounded-full bg-[var(--brand)] text-[var(--brand-on)]">
        <button onClick={onLess} aria-label={w.less} className="flex size-10 items-center justify-center"><Minus className="size-4" /></button>
        <span key={qty} className="board qr-pop min-w-5 text-center text-xl">{qty}</span>
        <button onClick={e => onAdd(e.currentTarget)} disabled={full} aria-label={w.more} className="flex size-10 items-center justify-center disabled:opacity-40"><Plus className="size-4" /></button>
      </span>
    );
  }
  return (
    <button onClick={e => { stop(e); onAdd(e.currentTarget); }} disabled={full} aria-label={`+ ${name}`}
      className={`flex size-10 disabled:opacity-40 shrink-0 items-center justify-center rounded-full transition-transform duration-150 active:scale-90
        ${light ? 'bg-white text-[#1D1C1A]' : 'bg-[var(--brand)] text-[var(--brand-on)]'} ${inCart && !simple ? 'ring-2 ring-[var(--brand)] ring-offset-2' : ''}`}>
      <Plus className="size-5" />
    </button>
  );
}

function Sheet({ children, onClose, footer, label }: { children: ReactNode; onClose: () => void; footer?: ReactNode; label: string }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center lg:items-center" role="dialog" aria-modal="true" aria-label={label}>
      <div className="qr-backdrop absolute inset-0 bg-[#1D1C1A]/55" onClick={onClose} />
      <div className="qr-sheet relative flex max-h-[94vh] w-full max-w-lg flex-col overflow-hidden rounded-t-[28px] bg-[#F1F2EF] lg:max-h-[88vh] lg:rounded-[28px]">
        <div className="flex-1 overflow-y-auto overscroll-contain">{children}</div>
        {footer && <div className="border-t border-[#E2E1DC] bg-white px-4 pb-[max(14px,env(safe-area-inset-bottom))] pt-3">{footer}</div>}
      </div>
    </div>
  );
}

function ItemSheet({ item, w, lang, sym, onClose, onAdd, shop, most }:
  { item: QrItem; w: Words; lang: 'ar' | 'en'; sym: string; shop: boolean; most: number; onClose: () => void; onAdd: (l: Line, from: Element | null) => void }) {
  const kg = item.unit === 'kg';
  const step = kg ? Number(item.qty_step || 0.25) : 1;
  const least = kg ? Math.max(step, Number(item.min_qty || step)) : 1;
  const top = Math.floor(most / step + 1e-6) * step;      // as many as there are
  const [q, setQ] = useState(Math.max(least, Math.min(top, kg ? Math.max(Number(item.min_qty || 0.5), step, shop ? 1 : 0) : 1)));
  const [sel, setSel] = useState<Record<number, string[]>>({});
  const [notes, setNotes] = useState('');
  const levelRefs = useRef<Record<number, HTMLFieldSetElement | null>>({});
  const levels = levelsOf(item);
  const label = (l: { label_ar: string; label_en?: string | null }) => (lang === 'en' && l.label_en) || l.label_ar;
  const missing = levels.filter(l => l.required && (sel[l.level] || []).length < Math.max(1, Number(l.min || 1)));
  const adds = levels.reduce((s, l) => s + (sel[l.level] || []).reduce((x, n) => x + Number(l.options.find(o => o.name === n)?.price || 0), 0), 0);
  const price = useTween((Number(item.price || 0) + adds) * q, 300);
  const single = (l: QrLevel) => l.max === 1 || (l.required && (l.max || 1) === 1);
  const toggle = (l: QrLevel, name: string) => { buzz(6); setSel(s => {
    const cur = s[l.level] || [];
    if (single(l)) return { ...s, [l.level]: [name] };
    if (cur.includes(name)) return { ...s, [l.level]: cur.filter(x => x !== name) };
    if (l.max && cur.length >= l.max) return s;
    return { ...s, [l.level]: [...cur, name] };
  }); };
  // a choice still missing: take them to it and nudge it
  const submit = (el: Element) => {
    if (missing.length) {
      const f = levelRefs.current[missing[0].level];
      f?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'center' });
      if (f && !reduced()) f.animate([{ transform: 'none' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-4px)' }, { transform: 'none' }], { duration: 400 });
      buzz(30);
      return;
    }
    onAdd({ key: crypto.randomUUID(), code: item.code, quantity: q, notes: notes.trim(),
            choices: Object.entries(sel).filter(([, v]) => v.length).map(([k, v]) => ({ level: Number(k), selected: v })) }, el);
  };
  const name = (lang === 'en' && item.name_en) || item.name;

  return (
    <Sheet onClose={onClose} label={name} footer={
      <div className="flex items-center gap-3">
        <div className="flex h-14 items-center rounded-full bg-[#F1F2EF]">
          <button onClick={() => { buzz(6); setQ(x => Math.max(least, Math.round((x - step) * 100) / 100)); }} aria-label={w.less} className="flex size-12 items-center justify-center"><Minus className="size-5" /></button>
          <span className={`${kg ? 'min-w-20 text-base font-semibold' : 'board min-w-8 text-2xl'} text-center`}>{kg ? kgText(q, lang) : q}</span>
          <button onClick={() => { buzz(6); setQ(x => Math.max(least, Math.min(top, Math.round((x + step) * 100) / 100))); }} disabled={q + step > top + 1e-6} aria-label={w.more} className="flex size-12 items-center justify-center disabled:opacity-35"><Plus className="size-5" /></button>
        </div>
        <button onClick={e => submit(e.currentTarget)} disabled={top < least}
          className={`flex h-14 flex-1 items-center justify-between gap-2 rounded-[18px] px-5 font-semibold transition-colors duration-200
            disabled:opacity-60 ${missing.length ? 'bg-[#1D1C1A]/10 text-[#1D1C1A]' : 'bg-[var(--brand)] text-[var(--brand-on)]'}`}>
          <span className="truncate">{top < least ? SHOP[lang].allOfIt : missing.length ? w.choose(label(missing[0])) : w.add}</span>
          <span className="board shrink-0 text-2xl">{fmt(price)}<span className="ms-1 font-[family-name:var(--font-qr)] text-sm">{sym}</span></span>
        </button>
      </div>
    }>
      <div className="relative">
        {item.photo
          ? <img src={item.photo} alt="" className={shop ? 'h-72 w-full bg-white object-contain p-6' : 'h-64 w-full object-cover'} />
          : <div className="board flex h-40 items-center justify-center bg-[var(--brand-wash)] text-[96px] text-[var(--brand-deep)]">{name.slice(0, 1)}</div>}
        <button onClick={onClose} aria-label={w.close} className="absolute end-3 top-4 flex size-11 items-center justify-center rounded-full bg-white/95 shadow"><X className="size-5" /></button>
      </div>
      <div className="space-y-5 px-5 pb-6 pt-5">
        <div>
          <h3 className="board text-[34px]">{name}</h3>
          {item.desc && <p className="mt-2 leading-relaxed text-[#6E6A64]">{item.desc}</p>}
          {item.price != null && (
            <p className="mt-2 flex items-baseline gap-1 text-[var(--brand-deep)]">
              <span className="board text-2xl">{fmt(item.price)}</span><span className="text-sm">{sym}</span>
              {kg && <span className="text-sm text-[#6E6A64]">/ {w.perKg}</span>}
            </p>
          )}
        </div>
        {levels.map(l => {
          const multi = !single(l);
          return (
            <fieldset key={l.level} ref={el => { levelRefs.current[l.level] = el; }} className="rounded-[20px] bg-white p-4">
              <legend className="sr-only">{label(l)}</legend>
              <div className="mb-3 flex items-center justify-between gap-2" aria-hidden>
                <span className="text-[17px] font-semibold">{label(l)}</span>
                <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${l.required ? 'bg-[var(--brand-wash)] text-[var(--brand-deep)]' : 'bg-[#F1F2EF] text-[#6E6A64]'}`}>
                  {l.required ? w.required : l.max && l.max > 1 ? w.upTo(l.max) : w.optional}
                </span>
              </div>
              <div className="space-y-2">
                {l.options.map(o => {
                  const on = (sel[l.level] || []).includes(o.name);
                  return (
                    <button key={o.name} role={multi ? 'checkbox' : 'radio'} aria-checked={on} onClick={() => toggle(l, o.name)}
                      className={`flex min-h-12 w-full items-center gap-3 rounded-2xl border-2 px-3.5 py-2.5 text-start transition-colors duration-150
                        ${on ? 'border-[var(--brand)] bg-[var(--brand-wash)]' : 'border-[#ECEBE7] bg-white'}`}>
                      <span className={`flex size-6 shrink-0 items-center justify-center border-2 transition-colors duration-150 ${multi ? 'rounded-md' : 'rounded-full'}
                        ${on ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-on)]' : 'border-[#CFCDC7]'}`}>
                        {on && <Check className="qr-pop size-4" strokeWidth={3} />}
                      </span>
                      <span className="flex-1">{(lang === 'en' && o.name_en) || o.name}</span>
                      {!!o.price && <span className="text-sm font-medium text-[#6E6A64]">+{fmt(o.price)}&nbsp;{sym}</span>}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          );
        })}
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">{w.notes} <span className="font-normal text-[#6E6A64]">({w.optional})</span></span>
          <textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder={w.notesHint} dir="auto" rows={2}
                    className="w-full rounded-2xl border-2 border-[#ECEBE7] bg-white px-3.5 py-2.5 text-[15px] outline-none focus:border-[var(--brand)]" />
        </label>
      </div>
    </Sheet>
  );
}

function CartSheet({ data, code, w, lang, lines, setLines, items, linePrice, total, sym, blocked, onClose, reward, online, where, onWhere, notice, cartKey, shop, isFull, fitShelf }: {
  shop: boolean; isFull: (i: QrItem) => boolean; fitShelf: (short: Short[]) => string;
  data: QrMenuData; code: string; w: Words; lang: 'ar' | 'en'; lines: Line[]; setLines: (f: (l: Line[]) => Line[]) => void; items: Map<string, QrItem>;
  linePrice: (l: Line) => number; total: number; sym: string; blocked: boolean; onClose: () => void; reward: SavedReward | null;
  online?: OnlineInfo; where: Where; onWhere: () => void; onMode: (m: 'delivery' | 'pickup') => void; notice: string; cartKey: string }) {
  const o = shop ? { ...OW[lang], errors: { ...OW[lang].errors, OTHER_BRANCH: SHOP[lang].branchMoves } } : OW[lang];
  const delivering = !!online && where.mode === 'delivery';
  const [address, setAddress] = useState<Address>(emptyAddress);
  const [tried, setTried] = useState(false);
  const [note, setNote] = useState('');
  const endpoint = online ? `/api/eat/${code}/checkout` : `/api/q/${code}/checkout`;
  const going = online ? { fulfilment: where.mode, address: { area: areaLabel(where, online, lang), ...address }, location: where.at, cart: online.start.cart || undefined, notes: note } : {};
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [method, setMethod] = useState<'card' | 'cash' | null>(data.pay.card && !data.pay.cash ? 'card' : data.pay.cash && !data.pay.card ? 'cash' : null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [short, setShort] = useState('');       // the last one went to somebody else: said beside the button until they press again
  const [quote, setQuote] = useState<Quote | null>(null);
  const payRef = useRef<HTMLFieldSetElement>(null);
  // a gift code: the guest's own one is used by itself when it works today
  const [giftOpen, setGiftOpen] = useState(false);
  const [giftInput, setGiftInput] = useState('');
  const [giftCode, setGiftCode] = useState('');
  useEffect(() => { try { setName(localStorage.getItem('qr-name') || ''); setPhone(localStorage.getItem('qr-phone') || '');
    setAddress({ ...emptyAddress, ...JSON.parse(localStorage.getItem('eat-address') || '{}') }); } catch { /* private mode */ } }, []);
  useEffect(() => {
    if (reward && usableNow(reward)) { setGiftOpen(true); setGiftInput(reward.code); setGiftCode(reward.code); }
  }, [reward]);
  const request = lines.map(l => ({ code: l.code, quantity: l.quantity, choices: l.choices, notes: l.notes }));
  const asked = JSON.stringify(request) + phone + '|' + giftCode + (online ? `|${where.mode}|${where.area}|${where.at?.lat ?? ''}|${where.found?.ok ?? ''}` : '');
  const errorText = (j: { error?: string; detail?: string; min_order?: number }) => online && j.error === 'BELOW_MINIMUM' ? o.min(`${fmt(j.min_order || 0)} ${sym}`)
    : online && o.errors[j.error || ''] ? o.errors[j.error || ''] : (w.errors[j.error || ''] || w.errors.default) + (j.detail && w.errors[j.error || ''] ? j.detail : '');
  // the server's price for this cart (offers, loyalty, VAT): what the button charges
  useEffect(() => {
    if (!lines.length) { setQuote(null); return; }
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: ctl.signal,
        body: JSON.stringify({ items: request, phone, quote: true, reward: giftCode || undefined, ...going }) })
        .then(r => r.json()).then((j: Quote) => {
          if (j.short?.length) { setShort(fitShelf(j.short)); return; }      // the basket changes, and is priced again
          setQuote(j.ok ? j : null); setErr(j.ok ? '' : errorText(j)); })
        .catch(() => null);
    }, 350);
    return () => { clearTimeout(timer); ctl.abort(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, code]);
  const charge = useTween(quote?.total ?? total);
  const least = delivering && quote?.delivery?.min_order != null && quote.subtotal < Number(quote.delivery.min_order) ? Number(quote.delivery.min_order) : null;

  // what is still missing from the details; marked once they have tried, and unmarked as it is filled
  const empty = online ? [
    ...(delivering ? [!going.address?.area && 'area', !address.street.trim() && 'street', !address.building.trim() && 'building'] : []),
    !name.trim() && 'name', phone.replace(/\D/g, '').length < 10 && 'phone'
  ].filter(Boolean) as string[] : [];
  const bad = new Set(tried ? empty : []);
  const complete = !empty.length;
  useEffect(() => { if (complete && tried) setErr(''); }, [complete, tried]);

  const place = async () => {
    if (online) {
      setTried(true);
      if (empty.length) {
        const el = document.getElementById('eat-' + empty[0]);
        el?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'center' });
        el?.focus({ preventScroll: true });
        buzz(30); setErr(empty.length === 1 && empty[0] === 'phone' && phone ? o.errors.PHONE : o.missing);
        return;
      }
      if (delivering && where.found && !where.found.ok) { setErr(o.errors.OUT_OF_ZONE); onWhere(); return; }
      if (least != null) { setErr(o.min(`${fmt(least)} ${sym}`)); return; }
    }
    if (!method) {
      payRef.current?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'center' });
      if (!reduced()) payRef.current?.animate([{ transform: 'none' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'none' }], { duration: 380 });
      buzz(30); setErr(w.payFirst);
      return;
    }
    setBusy(true); setErr(''); setShort('');
    try { localStorage.setItem('qr-name', name); localStorage.setItem('qr-phone', phone); if (delivering) localStorage.setItem('eat-address', JSON.stringify(address)); } catch { /* private mode */ }
    const res = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: request, method, name, phone, reward: giftCode || undefined, ...going }) }).catch(() => null);
    const j = await res?.json().catch(() => ({})) as { min_order?: number; branch?: string; ok?: boolean; token?: string; pay_url?: string; pay_error?: string; error?: string; detail?: string; short?: Short[] };
    if (!j?.ok || !j.token) {
      if (j?.short?.length) { buzz(30); setShort(fitShelf(j.short)); } else setErr(errorText(j || {}));
      setBusy(false);
      if (online && j?.error === 'OTHER_BRANCH' && j.branch) setTimeout(() => goBranch(online.slug, j.branch!), 1400);
      return;
    }
    try {
      localStorage.removeItem(cartKey);
      // the gift went into this order: it is used (cancelled, it comes back on its own)
      if (quote?.reward?.ok && reward && quote.reward.code === reward.code) localStorage.removeItem(rewardKey(data.branch.id));
    } catch { /* private mode */ }
    if (j.pay_url) { window.location.href = j.pay_url; return; }
    window.location.href = `/q/t/${j.token}${j.pay_error ? '?pay=failed' : ''}`;
  };
  const qtyStep = (l: Line, d: 1 | -1) => { buzz(6); setLines(ls => ls.map(x => {
    if (x.key !== l.key) return x;
    const i = items.get(x.code); const step = i?.unit === 'kg' ? Number(i.qty_step || 0.25) : 1;
    return { ...x, quantity: Math.max(step, Math.round((x.quantity + d * step) * 100) / 100) };
  })); };
  const methods = [
    data.pay.card && { key: 'card' as const, icon: CreditCard, title: w.card, sub: online ? o.cardSub : w.cardSub },
    data.pay.cash && { key: 'cash' as const, icon: Banknote, title: online ? o.cash : w.cash, sub: online ? (online.confirm === 'whatsapp' ? o.cashConfirm : o.cashDirect) : w.cashSub }
  ].filter(Boolean) as { key: 'card' | 'cash'; icon: typeof CreditCard; title: string; sub: string }[];
  const field = 'h-12 w-full rounded-2xl border-2 border-[#ECEBE7] bg-white px-3.5 text-[15px] outline-none focus:border-[var(--brand)]';

  return (
    <Sheet onClose={onClose} label={w.yourOrder} footer={lines.length > 0 && (<>
      {(err || short) && <p role="alert" className="mb-3 text-sm font-medium leading-relaxed text-[#B4232A]">{err || short}</p>}
      <button onClick={place} disabled={busy || blocked}
        className="flex h-16 w-full items-center justify-between rounded-[20px] bg-[var(--brand)] px-5 text-[var(--brand-on)] disabled:opacity-50">
        <span className="text-lg font-semibold">{blocked ? (data.branch.state === 'busy' ? w.busy : w.closed) : busy ? w.sending : !online ? w.place : method === 'card' ? o.placeCard : method === 'cash' && online.confirm === 'whatsapp' ? o.placeConfirm : o.place}</span>
        <span className="board text-[28px]">{fmt(charge)}<span className="ms-1 font-[family-name:var(--font-qr)] text-sm">{sym}</span></span>
      </button>
    </>)}>
      <div className="flex items-center justify-between px-5 pb-3 pt-7">
        <h3 className="board text-[34px]">{w.yourOrder}</h3>
        <button onClick={onClose} aria-label={w.close} className="flex size-11 items-center justify-center rounded-full bg-white"><X className="size-5" /></button>
      </div>

      {notice && !(short && lines.length) && <p className="mx-4 mb-3 rounded-2xl bg-[var(--brand-wash)] px-4 py-3 text-[15px] leading-relaxed text-[var(--brand-deep)]">{notice}</p>}

      {/* the receipt */}
      <div className="mx-4 rounded-b-[20px] bg-white pb-4 pt-5 torn">
        {lines.length === 0 && (
          <p className="flex flex-col items-center gap-2 px-5 py-8 text-[#6E6A64]">{shop ? <ShoppingBasket className="size-8" aria-hidden /> : <UtensilsCrossed className="size-8" aria-hidden />} {w.empty}</p>
        )}
        <ul className="divide-y divide-dashed divide-[#E2E1DC] px-4">
          {lines.map(l => {
            const i = items.get(l.code); if (!i) return null;
            const names = l.choices.flatMap(c => c.selected);
            return (
              <li key={l.key} className="py-3">
                <div className="flex items-start gap-3">
                  <span className="board min-w-9 text-[22px] text-[var(--brand-deep)]">{i.unit === 'kg' ? '' : `${l.quantity}×`}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{(lang === 'en' && i.name_en) || i.name}</span>
                    {i.unit === 'kg' && <span className="block text-sm text-[var(--brand-deep)]">{kgText(l.quantity, lang)}</span>}
                    {names.length > 0 && <span className="block text-sm text-[#6E6A64]">{names.join('، ')}</span>}
                    {l.notes && <span className="block text-sm italic text-[#6E6A64]" dir="auto">{l.notes}</span>}
                  </span>
                  <span className="shrink-0 font-semibold">{fmt(linePrice(l))}&nbsp;{sym}</span>
                </div>
                <div className="mt-2 flex items-center justify-end gap-1">
                  {i.left != null && isFull(i) && <span className="me-auto text-[13px] font-medium text-[#8A5A0B]">{SHOP[lang].allOfIt}</span>}
                  <button onClick={() => { buzz(10); setLines(ls => ls.filter(x => x.key !== l.key)); }} aria-label={w.remove}
                    className="flex size-10 items-center justify-center rounded-full text-[#6E6A64]"><Trash2 className="size-4" /></button>
                  <span className="flex h-10 items-center rounded-full bg-[#F1F2EF]">
                    <button onClick={() => qtyStep(l, -1)} aria-label={w.less} className="flex size-10 items-center justify-center"><Minus className="size-4" /></button>
                    <span className="min-w-8 text-center text-sm font-semibold">{i.unit === 'kg' ? kgText(l.quantity, lang) : l.quantity}</span>
                    <button onClick={() => qtyStep(l, 1)} disabled={isFull(i)} aria-label={w.more} className="flex size-10 items-center justify-center disabled:opacity-35"><Plus className="size-4" /></button>
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
        {quote && lines.length > 0 && (
          <dl className="mx-4 mt-1 space-y-1.5 border-t-2 border-dashed border-[#E2E1DC] pt-3 text-[15px]">
            {(quote.discount_total > 0 || quote.vat != null || quote.gifts.length > 0 || delivering) && (
              <div className="flex justify-between"><dt className="text-[#6E6A64]">{w.subtotal}</dt><dd>{fmt(quote.subtotal)}&nbsp;{sym}</dd></div>
            )}
            {quote.offers.filter(o => o.amount > 0).map(o => (
              <div key={o.id} className="flex justify-between gap-3 text-[#1F7A52]"><dt className="flex items-center gap-1.5"><Ticket className="size-4 shrink-0" aria-hidden /> {(lang === 'en' && data.offers.find(x => x.title_ar === o.title)?.title_en) || o.title}</dt><dd>−{fmt(o.amount)}&nbsp;{sym}</dd></div>
            ))}
            {quote.gifts.map(g => (
              <div key={g.name} className="flex justify-between gap-3 text-[#1F7A52]"><dt className="flex items-center gap-1.5"><Gift className="size-4 shrink-0" aria-hidden /> {g.name}</dt><dd>{w.gift}</dd></div>
            ))}
            {quote.vat != null && <div className="flex justify-between"><dt className="text-[#6E6A64]">{w.vatLine} {data.branch.vat_percent}%</dt><dd>{fmt(quote.vat)}&nbsp;{sym}</dd></div>}
            {delivering && (
              <div className="flex justify-between gap-3">
                <dt className="flex items-center gap-1.5 text-[#6E6A64]"><Bike className="size-4 shrink-0" aria-hidden /> {o.deliveryLine}</dt>
                <dd>{quote.delivery?.fee == null ? <span className="text-sm text-[#6E6A64]">{going.address?.area || where.at ? o.feeLater : o.chooseSub}</span>
                     : Number(quote.delivery.fee) === 0 ? <span className="text-[#1F7A52]">{o.free}</span> : <>{fmt(Number(quote.delivery.fee))}&nbsp;{sym}</>}</dd>
              </div>
            )}
            <div className="flex items-baseline justify-between pt-1"><dt className="font-semibold">{w.total}</dt><dd className="board text-[28px]">{fmt(quote.total)}<span className="ms-1 font-[family-name:var(--font-qr)] text-sm">{sym}</span></dd></div>
          </dl>
        )}
        {least != null && <p className="mx-4 mt-3 rounded-2xl bg-[#FBF2E2] px-4 py-3 text-sm font-medium text-[#7A5310]">{o.min(`${fmt(least)} ${sym}`)}</p>}
      </div>

      {lines.length > 0 && (
        <div className="space-y-5 px-4 pb-6 pt-6">
          {/* a gift code: the welcome gift, a friend's gift */}
          {!giftOpen ? (
            <button type="button" onClick={() => setGiftOpen(true)}
              className="flex h-11 items-center gap-2 rounded-full px-1 text-[15px] font-semibold text-[var(--brand-deep)] underline decoration-dashed underline-offset-4">
              <Ticket className="size-4" aria-hidden /> {w.haveCode}
            </button>
          ) : (() => {
            const rw = giftCode && quote?.reward && quote.reward.code === giftCode.toUpperCase() ? quote.reward : null;
            const e = w.codeErrors;
            const why = rw && !rw.ok ? (rw.error === 'EXPIRED' ? e.EXPIRED(rw.expired_on) : rw.error === 'NOT_YET' ? e.NOT_YET(rw.usable_on)
              : rw.error === 'NOT_APPLIED' ? e.NOT_APPLIED(rw.min_subtotal) : rw.error === 'USED' ? e.USED : rw.error === 'OFFER_OFF' ? e.OFFER_OFF : e.NOT_FOUND) : '';
            return (
              <div>
                <label htmlFor="qr-gift" className="mb-1.5 block text-sm font-medium">{w.codeLabel}</label>
                <form className="flex gap-2" onSubmit={ev => { ev.preventDefault(); buzz(6); setGiftCode(giftInput.trim().toUpperCase()); }}>
                  <input id="qr-gift" value={giftInput} onChange={ev => setGiftInput(ev.target.value.toUpperCase())} dir="ltr" maxLength={12}
                    autoCapitalize="characters" autoComplete="off" spellCheck={false} aria-describedby={rw ? 'qr-gift-state' : undefined}
                    aria-invalid={!!rw && !rw.ok}
                    className={`${field} flex-1 font-semibold tracking-[0.08em] ${rw && !rw.ok ? 'border-[#B4232A]' : ''}`} />
                  <button type="submit" disabled={!giftInput.trim()}
                    className="h-12 shrink-0 rounded-2xl bg-[#1D1C1A] px-5 font-semibold text-white transition-transform duration-150 ease-out active:scale-[.97] disabled:opacity-40">
                    {w.apply}
                  </button>
                </form>
                {rw && (rw.ok ? (
                  <p id="qr-gift-state" className="mt-2 flex items-center justify-between gap-2 text-sm font-medium text-[#1F7A52]">
                    <span className="flex items-center gap-1.5"><Check className="size-4 shrink-0" strokeWidth={3} aria-hidden /> {w.codeOn((lang === 'en' && rw.title_en) || rw.title_ar || '')}</span>
                    <button type="button" onClick={() => { setGiftCode(''); setGiftInput(''); }} className="h-9 shrink-0 px-1 text-[#6E6A64] underline underline-offset-2">{w.removeCode}</button>
                  </p>
                ) : <p id="qr-gift-state" role="alert" className="mt-2 text-sm font-medium text-[#B4232A]">{why}</p>)}
              </div>
            );
          })()}
          {online ? <>
            <DetailsFields where={where} online={online} lang={lang} address={address} setAddress={setAddress} name={name} setName={setName} phone={phone} setPhone={setPhone} bad={bad} onWhere={onWhere} />
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium">{o.note} <span className="font-normal text-[#6E6A64]">({o.optional})</span></span>
              <input value={note} onChange={e => setNote(e.target.value)} placeholder={shop ? SHOP[lang].noteHint : undefined} dir="auto" maxLength={300} className={field} />
            </label>
          </> : (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium">{w.name} <span className="font-normal text-[#6E6A64]">({w.optionalField})</span></span>
              <input value={name} onChange={e => setName(e.target.value)} dir="auto" autoComplete="given-name" className={field} />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium">{w.phone} <span className="font-normal text-[#6E6A64]">({w.optionalField})</span></span>
              <input value={phone} onChange={e => setPhone(e.target.value)} inputMode="tel" dir="ltr" autoComplete="tel" className={field} />
              <span className="mt-1 block text-xs text-[#6E6A64]">{w.phoneHint}</span>
            </label>
          </div>
          )}
          <fieldset ref={payRef}>
            <legend className="mb-2 text-[17px] font-semibold">{w.pay}</legend>
            <div className={`grid gap-3 ${methods.length > 1 ? 'grid-cols-2' : ''}`}>
              {methods.map(m => {
                const on = method === m.key;
                return (
                  <button key={m.key} role="radio" aria-checked={on} onClick={() => { buzz(6); setMethod(m.key); setErr(''); }}
                    className={`relative flex flex-col items-start gap-2 rounded-[20px] border-2 p-4 text-start transition-colors duration-150
                      ${on ? 'border-[var(--brand)] bg-[var(--brand-wash)]' : 'border-[#ECEBE7] bg-white'}`}>
                    <span className={`flex size-11 items-center justify-center rounded-full ${on ? 'bg-[var(--brand)] text-[var(--brand-on)]' : 'bg-[#F1F2EF]'}`}><m.icon className="size-5" aria-hidden /></span>
                    <span className="font-semibold">{m.title}</span>
                    <span className="text-xs leading-relaxed text-[#6E6A64]">{m.sub}</span>
                    {on && <Check className="qr-pop absolute end-3 top-3 size-5 text-[var(--brand-deep)]" strokeWidth={3} aria-hidden />}
                  </button>
                );
              })}
            </div>
          </fieldset>
          {data.branch.vat_percent != null && !quote && <p className="text-center text-xs text-[#6E6A64]">{w.vat(data.branch.vat_percent)}</p>}
        </div>
      )}
    </Sheet>
  );
}
