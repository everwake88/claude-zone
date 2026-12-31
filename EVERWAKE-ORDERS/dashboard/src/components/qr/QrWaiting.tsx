'use client';
import { moneySign } from '@/lib/cuisines';
import { Bell, BellOff, BellRing, Bike, Check, ChefHat, CreditCard, Gift, MapPin, MessageCircle, Phone, Share, ShoppingBasket, SquarePlus, Store, XCircle } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { lalezar, readex } from '@/lib/fonts';
import { enablePush, markSeen, pushState, type PushState } from '@/lib/push-client';
import { FeedbackCard, ReferralCard } from './QrGuestCards';
import { kgText } from './kg';
import { brandVars } from './QrMenu';

// The customer's waiting page after ordering from a QR code. It asks the
// server every few seconds. Cash: the ticket to show the cashier. Then the
// order number, a countdown ring, the kitchen's notes — and when it's ready,
// a sound, a vibration, a notification and a full screen until they tap.
// "Ring my phone" subscribes this phone to a web push, so "ready" rings with
// the screen locked or another app open (an iPhone: from the Home Screen).
// WhatsApp is the other way: one message with the order's code, and "ready"
// arrives there too. The restaurant chooses which ways its guests are offered.
// After the meal: a rating (a good one is asked to Google, a bad one goes to
// the manager) and a gift to give a friend.
export interface QrStatus {
  ok: boolean;
  restaurant: { kind?: 'restaurant' | 'supermarket'; name_ar: string; name_en: string | null; currency_symbol: string; logo_url: string | null; color: string | null; language: string };
  branch: { name_ar: string; name_en: string | null };
  ticket: number; table: string | null; payment_method: 'card' | 'cash'; status: 'awaiting_payment' | 'paid' | 'cancelled' | 'expired';
  expires_at: string; total: number; cancel_reason: string | null;
  items: { name: string; quantity: number; unit: string; line_total: number; gift: boolean }[];
  pay_url: string | null;
  order: { order_no: string; status: string; placed_at: string; ready_by: string | null; ready_at: string | null; eta_text: string | null } | null;
  notes: { text: string; at: string }[];
  whatsapp: { number: string | null; linked: boolean; code: string };
  loyalty: { every: number; title_ar: string; orders: number } | null;
  alerts?: { push: boolean; whatsapp: boolean } | null;
  pushed?: boolean;
  feedback?: { on: boolean; stars: number | null; low: number } | null;
  can_refer?: boolean;
  // ordered online (020): brought to an address or collected, in place of a table
  online?: {
    fulfilment: 'delivery' | 'pickup'; address: string | null; delivery_fee: number | null; fee_known: boolean; subtotal: number; discount_total: number;
    vat: number | null; eta: string | null; slug: string; confirm: boolean; paid: boolean;
    branch: { address_ar: string | null; address_en: string | null; maps_url: string | null; phone: string | null };
  } | null;
}

const W = {
  ar: {
    ticket: 'رقمك عند الكاشير', payCashier: 'ادفع للكاشير وقوله الرقم ده', payCard: 'كمّل الدفع', waitingPay: 'مستنيين الدفع',
    validFor: 'الرقم شغال لمدة', expired: 'الطلب ده خلص وقته من غير دفع', cancelled: 'الطلب اتلغى', order: 'طلب رقم',
    placed: 'اتأكد', preparing: 'بيتجهز', ready: 'جاهز', readyBig: 'طلبك جاهز', readyPickup: 'اتفضل استلمه من الكاشير', readyTable: 'جاي لترابيزتك دلوقتي', ok: 'تمام',
    min: 'دقيقة', soon: 'قرب يجهز', left: 'باقي', kitchen: 'من المطبخ', alert: 'نبهني بصوت لما يجهز', alertOn: 'هنرن أول ما يجهز — سيب الصفحة مفتوحة',
    ring: 'رنّ موبايلي لما يجهز', ringSub: 'حتى لو الشاشة مقفولة أو فاتح أبلكيشن تاني', ringOn: 'موبايلك هيرن أول ما يجهز',
    ringOnSub: 'تقدر تقفل الشاشة أو تفتح أي أبلكيشن', wait: 'لحظة…', pageOnly: 'رنّ وأنا فاتح الصفحة',
    iosTitle: 'عشان الآيفون يرن لما يجهز', iosSteps: ['دوس على زرار المشاركة', 'اختار «إضافة إلى الشاشة الرئيسية»', 'افتحها من الشاشة الرئيسية ودوس «رنّ موبايلي»'],
    denied: 'الإشعارات مقفولة للموقع ده', deniedSub: 'افتحها من إعدادات المتصفح للموقع، أو سيب الصفحة دي مفتوحة وهنرن',
    wa: 'ابعتلي على واتساب لما يجهز', waOn: 'هيوصلك على واتساب كمان', waText: '🔔 نبهني لما طلبي يجهز', total: 'الإجمالي',
    loyalty: (n: number, of: number) => n === of ? 'الطلب ده عليه المكافأة' : `فاضلك ${of - n} ${of - n === 1 ? 'طلب' : 'طلبات'} على المكافأة`,
    payFailed: 'الدفع بالكارت مكملش — تقدر تدفع كاش عند الكاشير وتقوله رقمك', table: 'ترابيزة', gift: 'هدية', collected: 'بالهنا والشفا',
    on: {
      confirmTitle: 'فاضل خطوة واحدة', confirmSub: 'ابعت الرسالة دي على واتساب من رقمك، وطلبك يروح للمطبخ على طول', confirmBtn: 'أكد الطلب على واتساب', confirmText: 'أكدوا طلبي',
      confirmLeft: 'الطلب مستنيك', cardFailed: 'الدفع مكملش. جرّب تاني، أو ابدأ طلب جديد واختار كاش.', again: 'اطلب تاني من المنيو',
      out_for_delivery: 'في الطريق', delivered: 'وصل', wayBig: 'طلبك في الطريق', waySub: 'خلي موبايلك جنبك، المندوب هيكلمك', readyPickup: 'اتفضل استلمه من الفرع',
      ring: 'رنّ موبايلي لما يخرج للتوصيل', wa: 'ابعتلي على واتساب لما يخرج', to: 'التوصيل لـ', from: 'الاستلام من', payCash: (t: string) => `هتدفع ${t} كاش`, paid: 'مدفوع', subtotal: 'الأصناف', discount: 'الخصم', vat: 'ضريبة',
      fee: 'التوصيل', free: 'مجاني', feeLater: 'الفرع هيأكده', map: 'الخريطة', call: 'كلم الفرع'
    }
  },
  en: {
    ticket: 'Your number at the counter', payCashier: 'Pay at the counter and tell them this number', payCard: 'Complete payment', waitingPay: 'Waiting for the payment',
    validFor: 'This number works for', expired: 'This order expired without payment', cancelled: 'This order was cancelled', order: 'Order',
    placed: 'Confirmed', preparing: 'Preparing', ready: 'Ready', readyBig: 'Your order is ready', readyPickup: 'Collect it at the counter', readyTable: 'On its way to your table', ok: 'OK',
    min: 'min', soon: 'Almost ready', left: 'About', kitchen: 'From the kitchen', alert: 'Ring me when it is ready', alertOn: 'We will ring — keep this page open',
    ring: 'Ring my phone when it’s ready', ringSub: 'Even with the screen locked or another app open', ringOn: 'Your phone will ring when it’s ready',
    ringOnSub: 'You can lock it or use other apps', wait: 'One moment…', pageOnly: 'Ring while this page is open',
    iosTitle: 'To make your iPhone ring', iosSteps: ['Tap the Share button', 'Choose “Add to Home Screen”', 'Open it from your Home Screen and tap “Ring my phone”'],
    denied: 'Notifications are blocked for this site', deniedSub: 'Allow them in your browser’s site settings, or keep this page open and we’ll ring',
    wa: 'Message me on WhatsApp when ready', waOn: 'WhatsApp will tell you too', waText: '🔔 Tell me when my order is ready', total: 'Total',
    loyalty: (n: number, of: number) => n === of ? 'This order earns the reward' : `${of - n} more ${of - n === 1 ? 'order' : 'orders'} to your reward`,
    payFailed: 'The card payment did not go through — you can pay cash at the counter with your number', table: 'Table', gift: 'Free', collected: 'Enjoy your meal',
    on: {
      confirmTitle: 'One step left', confirmSub: 'Send this message on WhatsApp from your number and the order goes straight to the kitchen', confirmBtn: 'Confirm on WhatsApp', confirmText: 'Please confirm my order',
      confirmLeft: 'We hold the order for', cardFailed: 'The payment did not go through. Try again, or start a new order and choose cash.', again: 'Order again from the menu',
      out_for_delivery: 'On its way', delivered: 'Delivered', wayBig: 'Your order is on its way', waySub: 'Keep your phone close, the driver will call you', readyPickup: 'Collect it from the branch',
      ring: 'Ring my phone when it leaves', wa: 'Message me on WhatsApp when it leaves', to: 'Delivering to', from: 'Collect from', payCash: (t: string) => `You pay ${t} in cash`, paid: 'Paid', subtotal: 'Items', discount: 'Discount', vat: 'VAT',
      fee: 'Delivery', free: 'Free', feeLater: 'The branch confirms it', map: 'Map', call: 'Call the branch'
    }
  }
};
// a supermarket (021) packs the order; it has no kitchen and no menu
const SHOP = {
  ar: { kitchen: 'من المحل', collected: 'شكرا ليك', on: { confirmSub: 'ابعت الرسالة دي على واتساب من رقمك، وهنبدأ نجهز طلبك على طول', again: 'اطلب تاني' } },
  en: { kitchen: 'From the shop', collected: 'Thank you', on: { confirmSub: 'Send this message on WhatsApp from your number and we start packing your order straight away', again: 'Order again' } }
};
const mmss = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

type Step = 'placed' | 'preparing' | 'ready' | 'out_for_delivery' | 'delivered';
export function QrWaiting({ token, initial, payFailed, lang }: { token: string; initial: QrStatus; payFailed: boolean; lang: 'ar' | 'en' }) {
  const [s, setS] = useState<QrStatus>(initial);
  const [now, setNow] = useState(Date.now());
  const [alertOn, setAlertOn] = useState(false);
  const [ringing, setRinging] = useState(false);
  const [ack, setAck] = useState(false);
  const [push, setPush] = useState<PushState | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const lock = useRef<{ release: () => void } | null>(null);
  const seenNotes = useRef(initial.notes.length);
  const shop = s.restaurant.kind === 'supermarket';
  const w: typeof W.ar = shop ? { ...W[lang], ...SHOP[lang], on: { ...W[lang].on, ...SHOP[lang].on } } : W[lang];
  const sym = moneySign(s.restaurant.currency_symbol, null, lang);
  const online = s.online || null;
  const delivering = online?.fulfilment === 'delivery';

  // every few seconds while it matters
  useEffect(() => {
    const done = s.status === 'cancelled' || s.status === 'expired' || ['picked_up', 'delivered', 'rejected', 'cancelled'].includes(s.order?.status || '');
    if (done) return;
    const id = setInterval(async () => {
      const r = await fetch(`/api/q/t/${token}`, { cache: 'no-store' }).then(x => x.json()).catch(() => null);
      if (r?.ok) setS(r);
    }, 4000);
    return () => clearInterval(id);
  }, [token, s.status, s.order?.status]);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);

  // the sound: a short chime, again every two seconds while it rings
  const chime = useCallback(() => {
    const ctx = audio.current; if (!ctx) return;
    [0, 0.18, 0.36].forEach((t, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = [880, 1175, 1568][i];
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.6, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.35);
      o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.4);
    });
  }, []);
  // a tap is what lets a phone play sound (and, page-only, keep the screen on)
  const unlockSound = () => {
    try {
      audio.current = audio.current || new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      void audio.current.resume().then(chime);
    } catch { /* no sound */ }
  };
  const enableAlert = async () => {
    unlockSound();
    try { if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission(); } catch { /* not offered */ }
    try { const wl = (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => void }> } }).wakeLock; if (wl) lock.current = await wl.request('screen'); } catch { /* not offered */ }
    setAlertOn(true);
  };
  // "ring my phone": the push, plus the page's own chime while it is open
  const pushOffered = s.alerts?.push !== false;
  const ringMe = async () => {
    unlockSound(); setAlertOn(true);
    setPushBusy(true);
    const st = await enablePush(token, lang);
    setPushBusy(false); setPush(st);
  };
  useEffect(() => {
    if (!pushOffered) return;
    let gone = false;
    pushState().then(st => {
      if (gone) return;
      setPush(st);
      // this phone already rings for this restaurant: tie it to this order too (no prompt)
      if (st === 'on' && !initial.pushed) void enablePush(token, lang).then(x => { if (!gone) setPush(x); });
    });
    return () => { gone = true; };
  }, [pushOffered, token, lang, initial.pushed]);

  // what they are waiting for: ready to collect, or on its way to them
  const ready = s.order?.status === (delivering ? 'out_for_delivery' : 'ready');
  const bigText = delivering ? w.on.wayBig : w.readyBig;
  const bigSub = delivering ? w.on.waySub : online ? w.on.readyPickup : s.table ? w.readyTable : w.readyPickup;
  // they are looking at "ready" on the page: no reminder push a minute later
  const seenSent = useRef(false);
  useEffect(() => {
    if (!ready || seenSent.current) return;
    const tell = () => { if (document.visibilityState === 'visible' && !seenSent.current) { seenSent.current = true; markSeen(token); } };
    tell();
    document.addEventListener('visibilitychange', tell);
    return () => document.removeEventListener('visibilitychange', tell);
  }, [ready, token]);
  useEffect(() => {
    if (!ready || ack) return;
    setRinging(true);
    try { navigator.vibrate?.([400, 200, 400, 200, 800]); } catch { /* none */ }
    try { if ('Notification' in window && Notification.permission === 'granted') new Notification(bigText, { body: bigSub }); } catch { /* none */ }
    chime();
    const id = setInterval(() => { chime(); try { navigator.vibrate?.([400, 200, 400]); } catch { /* none */ } }, 2000);
    const t0 = document.title; let flip = false;
    const tid = setInterval(() => { document.title = (flip = !flip) ? '🔔 ' + bigText : t0; }, 1000);
    return () => { clearInterval(id); clearInterval(tid); document.title = t0; };
  }, [ready, ack, chime, bigText, bigSub]);
  // a new note from the kitchen: one chime
  useEffect(() => { if (s.notes.length > seenNotes.current) { seenNotes.current = s.notes.length; chime(); try { navigator.vibrate?.(300); } catch { /* none */ } } }, [s.notes.length, chime]);
  useEffect(() => () => { try { lock.current?.release(); } catch { /* gone */ } }, []);

  const steps: Step[] = delivering ? ['placed', 'preparing', 'out_for_delivery', 'delivered'] : ['placed', 'preparing', 'ready'];
  const over = ['picked_up', 'delivered'].includes(s.order?.status || '');
  const at = !s.order ? null : s.order.status === 'accepted' ? 'placed' : delivering ? (s.order.status === 'ready' ? 'preparing' : s.order.status) : over ? 'ready' : s.order.status;
  const atIdx = at ? steps.indexOf(at as Step) : -1;
  const stepName = (st: Step) => st === 'out_for_delivery' || st === 'delivered' ? w.on[st] : w[st];
  const placed = s.order ? new Date(s.order.placed_at).getTime() : 0;
  const due = s.order?.ready_by ? new Date(s.order.ready_by).getTime() : 0;
  const leftMin = due ? Math.ceil((due - now) / 60000) : null;
  const frac = ready || over ? 1 : due && due > placed ? Math.min(0.97, Math.max(0.03, (now - placed) / (due - placed))) : 0.05;
  const waLink = s.whatsapp.number ? `https://wa.me/${s.whatsapp.number}?text=${encodeURIComponent(`${online?.confirm ? w.on.confirmText : w.waText} (${s.whatsapp.code})`)}` : null;
  const live = s.status !== 'cancelled' && s.status !== 'expired' && !over && !['rejected', 'cancelled'].includes(s.order?.status || '') && !(online && !s.order);
  const served = !!s.order && (over || (ready && ack && !delivering));
  const restaurantName = (lang === 'en' && s.restaurant.name_en) || s.restaurant.name_ar;
  const R = 96, C = 2 * Math.PI * R;

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} style={brandVars(s.restaurant.color)}
         className={`qr-root ${lalezar.variable} ${readex.variable} min-h-screen pb-12`}>
      {ringing && !ack && (
        <button onClick={() => { setAck(true); setRinging(false); }}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-[#1F7A52] p-6 text-center text-white">
          <span className="relative mb-6 flex size-32 items-center justify-center">
            <span className="qr-ripple absolute inset-0 rounded-full bg-white/40" />
            <span className="qr-ripple absolute inset-0 rounded-full bg-white/30 [animation-delay:.6s]" />
            <span className="relative flex size-32 items-center justify-center rounded-full bg-white text-[#1F7A52]"><BellRing className="qr-breathe size-16" /></span>
          </span>
          <p className="board text-[56px]">{bigText}</p>
          <p className="board text-[40px] opacity-90"><bdi>{s.order?.order_no}</bdi></p>
          <p className="text-xl">{s.table ? `${w.readyTable} · ${w.table} ${s.table}` : bigSub}</p>
          <span className="mt-8 flex h-16 min-w-48 items-center justify-center rounded-full bg-white px-10 text-xl font-semibold text-[#1F7A52]">{w.ok}</span>
        </button>
      )}

      <div className="bg-[var(--brand)]">
        <header className="mx-auto flex max-w-md items-center gap-3 px-5 pb-14 pt-5 text-[var(--brand-on)]">
          {s.restaurant.logo_url && <img src={s.restaurant.logo_url} alt="" className="size-12 rounded-xl bg-white object-cover" />}
          <div className="min-w-0 flex-1">
            <p className="board truncate text-[28px]">{restaurantName}</p>
            <p className="truncate text-sm opacity-85">{(lang === 'en' && s.branch.name_en) || s.branch.name_ar}</p>
          </div>
          {s.table && <span className="rounded-full bg-black/15 px-3 py-1.5 text-sm font-medium">{w.table} {s.table}</span>}
        </header>
      </div>

        <main className="relative z-[1] mx-auto -mt-10 max-w-md space-y-4 px-4">
          {payFailed && s.status === 'awaiting_payment' && <p role="alert" className="rounded-2xl bg-[#FBF0DD] px-4 py-3 text-sm font-medium text-[#7A4E0C]">{online ? w.on.cardFailed : w.payFailed}</p>}

          {/* waiting for the money: the ticket to show the cashier */}
          {s.status === 'awaiting_payment' && !s.order && (
            online?.confirm ? (
              <div className="qr-rise rounded-3xl bg-white p-6 shadow-[0_14px_36px_rgba(29,28,26,.14)]">
                <h1 className="board text-[34px]">{w.on.confirmTitle}</h1>
                <p className="mt-2 leading-relaxed">{w.on.confirmSub}</p>
                {waLink && (
                  <a href={waLink} className="mt-5 flex h-16 items-center justify-center gap-2.5 rounded-[20px] bg-[#25D366] px-5 text-lg font-semibold text-[#0B3B1F] transition-transform duration-150 ease-out active:scale-[.98]">
                    <MessageCircle className="size-6" aria-hidden /> {w.on.confirmBtn}
                  </a>
                )}
                <p className="mt-4 text-sm text-[#6E6A64]">{w.on.confirmLeft} <bdi suppressHydrationWarning className="font-semibold tabular-nums">{mmss(new Date(s.expires_at).getTime() - now)}</bdi></p>
              </div>
            ) : !online && (s.payment_method === 'cash' || payFailed) ? (
              <div className="ticket qr-rise rounded-3xl bg-white px-6 pb-6 pt-7 text-center shadow-[0_14px_36px_rgba(29,28,26,.14)]">
                <p className="text-sm font-medium text-[#6E6A64]">{w.ticket}</p>
                <p className="board mt-1 text-[132px] leading-none text-[var(--brand-deep)]">{s.ticket}</p>
                <p className="mt-3 text-lg font-semibold">{w.payCashier}</p>
                <div className="my-5 border-t-2 border-dashed border-[#E2E1DC]" />
                <div className="flex items-baseline justify-between">
                  <span className="text-[#6E6A64]">{w.total}</span>
                  <span className="board text-[30px]">{s.total}<span className="ms-1 font-[family-name:var(--font-qr)] text-sm">{sym}</span></span>
                </div>
                <p className="mt-2 text-start text-sm text-[#6E6A64]">{w.validFor} <bdi suppressHydrationWarning className="font-semibold tabular-nums">{mmss(new Date(s.expires_at).getTime() - now)}</bdi></p>
              </div>
            ) : (
              <div className="qr-rise rounded-3xl bg-white p-6 text-center shadow-[0_14px_36px_rgba(29,28,26,.14)]">
                <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-[var(--brand-wash)] text-[var(--brand-deep)]"><CreditCard className="qr-breathe size-7" /></span>
                <p className="mt-3 text-lg font-semibold">{w.waitingPay}</p>
                {s.pay_url && (
                  <a href={s.pay_url} className="mt-5 flex h-14 items-center justify-between rounded-[18px] bg-[var(--brand)] px-5 font-semibold text-[var(--brand-on)]">
                    <span>{w.payCard}</span><span className="board text-2xl">{s.total}&nbsp;{sym}</span>
                  </a>
                )}
                {online && (payFailed || !s.pay_url) && <a href={`/eat/${online.slug}`} className="mt-3 flex min-h-11 items-center justify-center font-semibold text-[var(--brand-deep)] underline underline-offset-4">{w.on.again}</a>}
              </div>
            )
          )}
          {(s.status === 'expired' || s.status === 'cancelled') && !s.order && (
            <div className="rounded-3xl bg-white p-6 text-center shadow-[0_14px_36px_rgba(29,28,26,.14)]">
              <XCircle className="mx-auto size-12 text-[#B4232A]" />
              <p className="mt-3 text-lg font-semibold">{s.status === 'expired' ? w.expired : w.cancelled}</p>
              {s.cancel_reason && <p className="mt-1 text-sm text-[#6E6A64]">{s.cancel_reason}</p>}
              {online && <a href={`/eat/${online.slug}`} className="mt-5 flex h-14 items-center justify-center rounded-[18px] bg-[var(--brand)] px-5 font-semibold text-[var(--brand-on)]">{w.on.again}</a>}
            </div>
          )}

          {/* the order: a ring that fills towards the promised time */}
          {s.order && (
            <div className="qr-rise rounded-3xl bg-white px-6 pb-6 pt-6 text-center shadow-[0_14px_36px_rgba(29,28,26,.14)]">
              <p className="text-sm text-[#6E6A64]">{w.order} <bdi className="board text-[22px] text-[#1D1C1A]">{s.order.order_no}</bdi></p>
              <div className="relative mx-auto mt-3 size-56">
                <svg viewBox="0 0 220 220" className="size-full -rotate-90" aria-hidden>
                  <circle cx="110" cy="110" r={R} fill="none" stroke="#ECEBE7" strokeWidth="14" />
                  <circle suppressHydrationWarning cx="110" cy="110" r={R} fill="none" stroke={ready ? '#1F7A52' : 'var(--brand)'} strokeWidth="14" strokeLinecap="round"
                          strokeDasharray={C} strokeDashoffset={C * (1 - frac)} style={{ transition: 'stroke-dashoffset 1s linear, stroke .4s' }} />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  {['rejected', 'cancelled'].includes(s.order.status) ? (
                    <><XCircle className="size-14 text-[#B4232A]" aria-hidden /><span className="board mt-1 px-8 text-[26px] text-[#B4232A]">{w.cancelled}</span></>
                  ) : ready || over ? (
                    <>{delivering && !over ? <Bike className="size-14 text-[#1F7A52]" aria-hidden /> : <Check className="size-14 text-[#1F7A52]" strokeWidth={3} aria-hidden />}
                      <span className="board mt-1 text-[30px] text-[#1F7A52]">{over ? w.collected : delivering ? w.on.out_for_delivery : w.ready}</span></>
                  ) : leftMin !== null && leftMin > 1 ? (
                    <><span className="text-sm text-[#6E6A64]">{w.left}</span><span suppressHydrationWarning className="board text-[76px] leading-none">{leftMin}</span><span className="text-sm text-[#6E6A64]">{w.min}</span></>
                  ) : (
                    <span className="board px-6 text-[34px]">{w.soon}</span>
                  )}
                </div>
              </div>
              {/* the three steps, the current one breathing */}
              <ol className="relative mt-5 flex justify-between">
                <span className="absolute inset-x-8 top-5 h-1 rounded-full bg-[#ECEBE7]" aria-hidden />
                <span className="absolute start-8 top-5 h-1 rounded-full bg-[var(--brand)] transition-all duration-700" aria-hidden
                      style={{ width: `calc((100% - 4rem) * ${Math.max(0, atIdx) / (steps.length - 1)})` }} />
                {steps.map((st, i) => {
                  const done = atIdx >= i, current = atIdx === i && !ready;
                  const Icon = st === 'placed' || st === 'delivered' ? Check : st === 'preparing' ? (shop ? ShoppingBasket : ChefHat) : st === 'out_for_delivery' ? Bike : Bell;
                  return (
                    <li key={st} className="relative flex w-16 flex-col items-center gap-1.5" aria-current={atIdx === i ? 'step' : undefined}>
                      <span className={`flex size-11 items-center justify-center rounded-full border-4 border-white
                        ${done ? 'bg-[var(--brand)] text-[var(--brand-on)]' : 'bg-[#ECEBE7] text-[#9A968F]'} ${current ? 'qr-breathe' : ''}`}>
                        <Icon className="size-5" />
                      </span>
                      <span className={`text-sm ${done ? 'font-semibold' : 'text-[#6E6A64]'}`}>{stepName(st)}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          {/* where it goes, and what is left to pay */}
          {online && (
            <div className="space-y-3 rounded-3xl bg-white p-5">
              <div className="flex items-start gap-3">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[var(--brand-wash)] text-[var(--brand-deep)]">{delivering ? <Bike className="size-5" aria-hidden /> : <MapPin className="size-5" aria-hidden />}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-[#6E6A64]">{delivering ? w.on.to : w.on.from}</p>
                  <p className="font-semibold leading-snug" dir="auto">{delivering ? online.address : (lang === 'en' && s.branch.name_en) || s.branch.name_ar}</p>
                  {!delivering && (online.branch.address_ar || online.branch.address_en) && <p className="mt-0.5 text-sm" dir="auto">{(lang === 'en' && online.branch.address_en) || online.branch.address_ar}</p>}
                </div>
              </div>
              {s.order && !['rejected', 'cancelled'].includes(s.order.status) && <p className={`font-medium ${online.paid ? 'text-[#1F7A52]' : ''}`}>{online.paid ? w.on.paid : w.on.payCash(`${s.total}${online.fee_known ? '' : '+'} ${sym}`)}</p>}
              {(online.branch.phone || (!delivering && online.branch.maps_url)) && (
                <p className="flex gap-6 text-sm font-semibold text-[var(--brand-deep)]">
                  {!delivering && online.branch.maps_url && <a href={online.branch.maps_url} target="_blank" rel="noreferrer" className="flex min-h-11 items-center gap-1.5 underline underline-offset-4"><MapPin className="size-4" aria-hidden /> {w.on.map}</a>}
                  {online.branch.phone && <a href={`tel:${online.branch.phone}`} className="flex min-h-11 items-center gap-1.5 underline underline-offset-4"><Phone className="size-4" aria-hidden /> {w.on.call}</a>}
                </p>
              )}
            </div>
          )}

          {/* the kitchen talking to them */}
          {s.notes.length > 0 && (
            <div className="space-y-2">
              {s.notes.map((n, i) => (
                <div key={i} className="qr-rise flex items-end gap-2">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#1D1C1A] text-white">{shop ? <Store className="size-5" /> : <ChefHat className="size-5" />}</span>
                  <div className="rounded-2xl rounded-es-md bg-white px-4 py-3 shadow-[0_1px_0_#E2E1DC]">
                    <p className="text-xs font-medium text-[#6E6A64]">{w.kitchen}</p>
                    <p className="mt-0.5" dir="auto">{n.text}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* how they hear it's ready: the phone rings (push), the page rings, WhatsApp */}
          {live && !served && (
            <div className="space-y-2.5">
              {pushOffered && (push === null || push === 'ready') && (
                <button onClick={ringMe} disabled={pushBusy} aria-busy={pushBusy}
                  className="qr-flash flex w-full items-center gap-4 rounded-3xl bg-[var(--brand)] p-5 text-start text-[var(--brand-on)] transition-transform duration-150 ease-out active:scale-[.97]">
                  <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-current/15">
                    <BellRing className={`size-7 ${pushBusy ? 'qr-breathe' : ''}`} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-lg font-semibold leading-snug">{pushBusy ? w.wait : delivering ? w.on.ring : w.ring}</span>
                    <span className="mt-0.5 block text-sm opacity-85">{w.ringSub}</span>
                  </span>
                </button>
              )}
              {pushOffered && push === 'on' && (
                <div role="status" className="qr-rise flex items-center gap-4 rounded-3xl bg-white p-5">
                  <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-[#E3F1E9] text-[#1F7A52]">
                    <BellRing className="size-7" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-lg font-semibold leading-snug">{w.ringOn}</span>
                    <span className="mt-0.5 block text-sm text-[#6E6A64]">{w.ringOnSub}</span>
                  </span>
                </div>
              )}
              {pushOffered && push === 'ios-install' && (
                <div className="rounded-3xl bg-white p-5">
                  <p className="text-lg font-semibold leading-snug">{w.iosTitle}</p>
                  <ol className="mt-3 space-y-2.5">
                    {w.iosSteps.map((t, i) => {
                      const Icon = i === 0 ? Share : i === 1 ? SquarePlus : BellRing;
                      return (
                        <li key={i} className="flex items-center gap-3">
                          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--brand-wash)] text-[var(--brand-deep)]"><Icon className="size-5" aria-hidden /></span>
                          <span>{t}</span>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              )}
              {pushOffered && push === 'denied' && (
                <div className="flex items-start gap-3 rounded-3xl bg-white p-5">
                  <BellOff className="mt-0.5 size-5 shrink-0 text-[#8A5A12]" aria-hidden />
                  <div><p className="font-semibold">{w.denied}</p><p className="mt-0.5 text-sm text-[#6E6A64]">{w.deniedSub}</p></div>
                </div>
              )}
              {/* no push here: the page rings while it is open */}
              {(!pushOffered || push === 'unsupported' || push === 'ios-install' || push === 'denied') && (
                <button onClick={enableAlert} disabled={alertOn}
                  className={`flex h-14 w-full items-center justify-center gap-2 rounded-[18px] font-semibold transition-[transform,background-color] duration-200 ease-out active:scale-[.97]
                    ${alertOn ? 'bg-[var(--brand-wash)] text-[var(--brand-deep)]'
                      : !pushOffered || push === 'unsupported' ? 'qr-flash bg-[var(--brand)] text-[var(--brand-on)]'
                      : 'bg-white text-[var(--brand-deep)] shadow-[inset_0_0_0_2px_var(--brand)]'}`}>
                  {alertOn ? <BellRing className="size-5" aria-hidden /> : <Bell className="size-5" aria-hidden />}
                  {alertOn ? w.alertOn : !pushOffered || push === 'unsupported' ? w.alert : w.pageOnly}
                </button>
              )}
              {waLink && s.alerts?.whatsapp !== false && (s.whatsapp.linked
                ? <p className="flex items-center justify-center gap-2 text-sm font-medium text-[#1F7A52]"><MessageCircle className="size-4" aria-hidden /> {w.waOn}</p>
                : <a href={waLink} className="flex h-14 w-full items-center justify-center gap-2 rounded-[18px] bg-[#25D366] font-semibold text-[#0B3B1F] transition-transform duration-150 ease-out active:scale-[.97]">
                    <MessageCircle className="size-5" aria-hidden /> {delivering ? w.on.wa : w.wa}</a>)}
            </div>
          )}

          {/* after the meal: how was it, and a gift for a friend */}
          {served && s.feedback?.on && s.feedback.stars == null && (
            <FeedbackCard token={token} lang={lang} shop={shop} low={s.feedback.low ?? 3} />
          )}
          {served && s.can_refer && <ReferralCard token={token} lang={lang} restaurant={restaurantName} />}

          {/* the loyalty card: a stamp for each order */}
          {s.loyalty && s.loyalty.every > 1 && s.loyalty.every <= 12 && (() => {
            const n = ((Math.max(1, s.loyalty.orders) - 1) % s.loyalty.every) + 1;
            return (
              <div className="rounded-3xl bg-white p-5">
                <p className="font-semibold">{s.loyalty.title_ar}</p>
                <p className="mt-0.5 text-sm text-[#6E6A64]">{w.loyalty(n, s.loyalty.every)}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {Array.from({ length: s.loyalty.every }, (_, i) => {
                    const last = i === s.loyalty!.every - 1, got = i < n;
                    return (
                      <span key={i} className={`flex size-9 items-center justify-center rounded-full border-2 ${got ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-on)]' : 'border-dashed border-[#CFCDC7] text-[#9A968F]'}
                        ${i === n - 1 ? 'qr-pop' : ''}`}>
                        {last ? <Gift className="size-4" /> : got ? <Check className="size-4" strokeWidth={3} /> : null}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {/* the receipt */}
          <div className="torn rounded-b-3xl bg-white px-5 pb-5 pt-6">
            <ul className="space-y-2">
              {s.items.map((i, k) => (
                <li key={k} className="flex items-start justify-between gap-3">
                  <span className="flex gap-2">
                    <span className="board min-w-8 text-xl text-[var(--brand-deep)]">{i.unit === 'kg' ? '' : `${i.quantity}×`}</span>
                    <span>{i.unit === 'kg' ? `${kgText(Number(i.quantity), lang)} ` : ''}<bdi>{i.name}</bdi></span>
                  </span>
                  <span className="shrink-0 text-[#6E6A64]">{i.gift ? <span className="flex items-center gap-1 text-[#1F7A52]"><Gift className="size-4" /> {w.gift}</span> : `${i.line_total}\u00a0${sym}`}</span>
                </li>
              ))}
            </ul>
            {online && (
              <dl className="mt-3 space-y-1.5 border-t-2 border-dashed border-[#E2E1DC] pt-3 text-[15px]">
                <div className="flex justify-between"><dt className="text-[#6E6A64]">{w.on.subtotal}</dt><dd>{online.subtotal}&nbsp;{sym}</dd></div>
                {Number(online.discount_total) > 0 && <div className="flex justify-between text-[#1F7A52]"><dt>{w.on.discount}</dt><dd>−{online.discount_total}&nbsp;{sym}</dd></div>}
                {online.vat != null && <div className="flex justify-between"><dt className="text-[#6E6A64]">{w.on.vat}</dt><dd>{online.vat}&nbsp;{sym}</dd></div>}
                {delivering && <div className="flex justify-between"><dt className="text-[#6E6A64]">{w.on.fee}</dt><dd>{online.delivery_fee == null ? w.on.feeLater : Number(online.delivery_fee) === 0 ? w.on.free : `${online.delivery_fee}\u00a0${sym}`}</dd></div>}
              </dl>
            )}
            <div className="mt-3 flex items-baseline justify-between border-t-2 border-dashed border-[#E2E1DC] pt-3">
              <span className="font-semibold">{w.total}</span>
              <span className="board text-[28px]">{s.total}<span className="ms-1 font-[family-name:var(--font-qr)] text-sm">{sym}</span></span>
            </div>
          </div>
        </main>
    </div>
  );
}
