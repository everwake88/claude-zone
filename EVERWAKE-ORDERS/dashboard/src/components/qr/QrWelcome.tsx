'use client';
import { Check, Copy, Gift, MessageCircle } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

// The welcome gift on the QR menu: before the menu, the restaurant's gift
// (or a friend's, from their link) for a name and a mobile number. The guest
// gets their own code — on the screen, kept on this phone, and on WhatsApp.
// The restaurant decides whether it works on this order or from the next visit.
type Lang = 'ar' | 'en';

export interface WelcomeGift {
  title_ar: string; title_en: string | null; description_ar: string | null; description_en: string | null;
  kind: string; value: number | null; photo: string | null; valid_days: number; usable: 'today' | 'next_visit';
  ask_birthday: boolean; ask_email: boolean; optin_default: boolean;
}
export interface Retention {
  welcome: WelcomeGift | null;
  friend_gift: { title_ar: string; title_en: string | null } | null;
  ready_alert: { push: boolean; whatsapp: boolean };
  feedback: boolean;
}
export interface FriendLink { ok: boolean; ref: string; gift: { title_ar: string; title_en: string | null }; from: string | null }
// the guest's code, kept on this phone
export interface SavedReward { code: string; title_ar: string; title_en: string | null; usable_from: string; expires_at: string; tz?: string }

const T = {
  ar: {
    welcome: 'هدية ترحيب ليك', friend: (n: string | null) => n ? `${n} بعتلك هدية` : 'صاحبك بعتلك هدية',
    today: 'تقدر تستخدمها في الطلب ده', next: (d: number) => `صالحة من زيارتك الجاية، لمدة ${d} يوم`,
    name: 'اسمك', phone: 'رقم موبايلك', phoneHint: 'هنبعتلك الكود على واتساب', birthday: 'عيد ميلادك', birthdayHint: 'عشان نفتكرك بهدية في عيد ميلادك',
    email: 'الإيميل', optional: 'اختياري', optIn: 'ابعتولي عروض وهدايا على واتساب', optInHint: 'توقفها في أي وقت لما تبعت «إيقاف»',
    claim: 'خد الهدية', claiming: 'لحظة…', later: 'مش دلوقتي',
    ready: 'هديتك جاهزة', already: 'دي هديتك من قبل كده', code: 'الكود بتاعك', copy: 'انسخ الكود', copied: 'اتنسخ',
    useNow: 'هتلاقيها متطبقة في طلبك', from: (d: string) => `تشتغل من ${d}`, until: (d: string) => `لحد ${d}`,
    onWa: 'وبعتناهولك على واتساب كمان', done: 'تمام', yourGift: 'هديتك', tapToSee: 'الكود',
    errors: { BAD_PHONE: 'اكتب رقم موبايل صحيح', NAME: 'اكتب اسمك', BAD_EMAIL: 'الإيميل مش مظبوط', BAD_BIRTHDAY: 'التاريخ مش مظبوط',
              SLOW_DOWN: 'في ضغط دلوقتي — جرّب كمان دقيقة', NO_GIFT: 'الهدية دي مش متاحة دلوقتي',
              OWN_LINK: 'ده اللينك بتاعك — ابعته لصاحبك', default: 'موصلتش، جرّب تاني' } as Record<string, string>
  },
  en: {
    welcome: 'A welcome gift for you', friend: (n: string | null) => n ? `${n} sent you a gift` : 'A friend sent you a gift',
    today: 'Use it on this order', next: (d: number) => `Use it from your next visit, for ${d} days`,
    name: 'Your name', phone: 'Your mobile', phoneHint: 'We send your code on WhatsApp', birthday: 'Your birthday', birthdayHint: 'For a treat on your birthday',
    email: 'Email', optional: 'optional', optIn: 'Send me offers and gifts on WhatsApp', optInHint: 'Reply STOP any time',
    claim: 'Claim my gift', claiming: 'One moment…', later: 'Not now',
    ready: 'Your gift is ready', already: 'This is the gift you already have', code: 'Your code', copy: 'Copy code', copied: 'Copied',
    useNow: 'It is applied to your order', from: (d: string) => `Works from ${d}`, until: (d: string) => `until ${d}`,
    onWa: 'We sent it to you on WhatsApp too', done: 'Done', yourGift: 'Your gift', tapToSee: 'Code',
    errors: { BAD_PHONE: 'Enter a valid mobile number', NAME: 'Enter your name', BAD_EMAIL: 'That email doesn’t look right', BAD_BIRTHDAY: 'That date doesn’t look right',
              SLOW_DOWN: 'Busy right now — try again in a minute', NO_GIFT: 'This gift isn’t available right now',
              OWN_LINK: 'This is your own link — send it to a friend', default: 'That didn’t go through. Try again.' } as Record<string, string>
  }
};

export const rewardKey = (branchId: string) => 'qr-reward-' + branchId;
export function loadReward(branchId: string): SavedReward | null {
  try {
    const r = JSON.parse(localStorage.getItem(rewardKey(branchId)) || 'null') as SavedReward | null;
    return r && new Date(r.expires_at).getTime() > Date.now() ? r : null;
  } catch { return null; }
}
export const usableNow = (r: SavedReward) => new Date(r.usable_from).getTime() <= Date.now();
// in the restaurant's time zone: "from your next visit" starts at its midnight, wherever the phone is set
export function dayText(iso: string, lang: Lang, tz?: string) {
  const opts: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' };
  const loc = lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';
  try { return new Date(iso).toLocaleDateString(loc, { ...opts, timeZone: tz || 'Africa/Cairo' }); }
  catch { return new Date(iso).toLocaleDateString(loc, opts); }
}

// The sheet: the gift, the form, then the code. `Sheet` is the menu's own bottom sheet.
export function WelcomeSheet({ Sheet, lang, code, branchId, gift, friend, onClose, onClaimed }: {
  Sheet: (p: { children: ReactNode; onClose: () => void; footer?: ReactNode; label: string }) => ReactNode;
  lang: Lang; code: string; branchId: string; gift: WelcomeGift | null; friend: FriendLink | null;
  onClose: () => void; onClaimed: (r: SavedReward) => void;
}) {
  const t = T[lang];
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [birthday, setBirthday] = useState('');
  const [email, setEmail] = useState('');
  const [optIn, setOptIn] = useState(gift?.optin_default ?? true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ field: 'name' | 'phone' | 'birthday' | 'email' | null; text: string } | null>(null);
  const [got, setGot] = useState<(SavedReward & { already?: boolean; whatsapp?: boolean; usable_now?: boolean }) | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { try { setName(localStorage.getItem('qr-name') || ''); setPhone(localStorage.getItem('qr-phone') || ''); } catch { /* private mode */ } }, []);

  const title = friend ? ((lang === 'en' && friend.gift.title_en) || friend.gift.title_ar) : gift ? ((lang === 'en' && gift.title_en) || gift.title_ar) : '';
  const desc = !friend && gift ? ((lang === 'en' && gift.description_en) || gift.description_ar) : null;
  const when = gift ? (gift.usable === 'today' ? t.today : t.next(gift.valid_days)) : null;

  const claim = async () => {
    if (!name.trim()) { setErr({ field: 'name', text: t.errors.NAME }); return; }
    if (phone.replace(/\D/g, '').length < 8) { setErr({ field: 'phone', text: t.errors.BAD_PHONE }); return; }
    setBusy(true); setErr(null);
    try { localStorage.setItem('qr-name', name); localStorage.setItem('qr-phone', phone); } catch { /* private mode */ }
    const r = await fetch(`/api/q/${code}/welcome`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, phone, birthday: birthday || undefined, email: email || undefined, opt_in: optIn, ref: friend?.ref }) })
      .then(x => x.json()).catch(() => null) as
      { ok?: boolean; error?: string; code?: string; title_ar?: string; title_en?: string | null; usable_from?: string; expires_at?: string;
        timezone?: string; already?: boolean; whatsapp?: boolean; usable_now?: boolean } | null;
    setBusy(false);
    if (!r?.ok || !r.code) {
      const e = r?.error || '';
      setErr({ field: e === 'NAME' ? 'name' : e === 'BAD_PHONE' ? 'phone' : e === 'BAD_EMAIL' ? 'email' : e === 'BAD_BIRTHDAY' ? 'birthday' : null,
               text: t.errors[e] || t.errors.default });
      return;
    }
    const saved: SavedReward = { code: r.code, title_ar: r.title_ar || '', title_en: r.title_en || null, usable_from: r.usable_from!, expires_at: r.expires_at!, tz: r.timezone };
    try { localStorage.setItem(rewardKey(branchId), JSON.stringify(saved)); } catch { /* private mode */ }
    setGot({ ...saved, already: r.already, whatsapp: r.whatsapp, usable_now: r.usable_now });
    onClaimed(saved);
  };
  const copy = async () => {
    if (!got) return;
    try { await navigator.clipboard.writeText(got.code); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* not allowed */ }
  };

  const field = (bad: boolean) => `h-12 w-full rounded-2xl border-2 bg-white px-3.5 text-base outline-none focus:border-[var(--brand)] ${bad ? 'border-[#B4232A]' : 'border-[#ECEBE7]'}`;
  const errFor = (f: 'name' | 'phone' | 'birthday' | 'email') => err?.field === f
    ? <span id={`wg-${f}-err`} role="alert" className="mt-1 block text-sm font-medium text-[#B4232A]">{err.text}</span> : null;

  // ---- after claiming: the code ----
  if (got) {
    const now = got.usable_now ?? usableNow(got);
    return (
      <Sheet onClose={onClose} label={t.ready} footer={
        <button onClick={onClose} className="flex h-14 w-full items-center justify-center rounded-[18px] bg-[var(--brand)] text-lg font-semibold text-[var(--brand-on)] transition-transform duration-150 ease-out active:scale-[.97]">{t.done}</button>
      }>
        <div className="px-5 pb-6 pt-8 text-center">
          <span className="qr-pop mx-auto flex size-16 items-center justify-center rounded-full bg-[var(--brand)] text-[var(--brand-on)]"><Gift className="size-8" aria-hidden /></span>
          <h2 className="board mt-4 text-[34px] leading-tight">{got.already ? t.already : t.ready}</h2>
          <p className="mt-1 text-lg font-semibold text-[var(--brand-deep)]">{(lang === 'en' && got.title_en) || got.title_ar}</p>
          <div className="qr-rise mx-auto mt-5 max-w-xs rounded-[22px] border-2 border-dashed border-[var(--brand)] bg-[var(--brand-wash)] px-5 py-4">
            <p className="text-sm text-[#6E6A64]">{t.code}</p>
            <p dir="ltr" className="board mt-1 select-all text-[52px] leading-none tracking-[0.06em] text-[var(--brand-deep)]">{got.code}</p>
            <button onClick={copy} className="mx-auto mt-3 flex h-10 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-semibold text-[var(--brand-deep)] transition-transform duration-150 ease-out active:scale-[.97]">
              {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
              <span aria-live="polite">{copied ? t.copied : t.copy}</span>
            </button>
          </div>
          <p className="mt-4 font-medium">{now ? t.useNow : t.from(dayText(got.usable_from, lang, got.tz))}</p>
          <p className="text-sm text-[#6E6A64]">{t.until(dayText(got.expires_at, lang, got.tz))}</p>
          {got.whatsapp && <p className="mt-3 flex items-center justify-center gap-1.5 text-sm font-medium text-[#1F7A52]"><MessageCircle className="size-4" aria-hidden /> {t.onWa}</p>}
        </div>
      </Sheet>
    );
  }

  // ---- the gift and the form ----
  return (
    <Sheet onClose={onClose} label={friend ? t.friend(friend.from) : t.welcome} footer={
      <div className="grid gap-2">
        <button onClick={claim} disabled={busy}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-[18px] bg-[var(--brand)] text-lg font-semibold text-[var(--brand-on)] transition-transform duration-150 ease-out active:scale-[.97] disabled:opacity-70">
          <Gift className="size-5" aria-hidden /> {busy ? t.claiming : t.claim}
        </button>
        <button onClick={onClose} className="h-11 w-full rounded-[18px] text-[15px] font-medium text-[#6E6A64]">{t.later}</button>
      </div>
    }>
      {gift?.photo && !friend
        ? <img src={gift.photo} alt="" className="aspect-[2/1] w-full object-cover" />
        // no photo: a short band, so the form (and the "send me offers" box) fits on the first screen
        : <div className="flex h-24 w-full items-center justify-center bg-[var(--brand)] text-[var(--brand-on)]"><Gift className="size-12" strokeWidth={1.5} aria-hidden /></div>}
      <div className="px-5 pb-6 pt-5">
        <h2 className="board text-[34px] leading-tight">{friend ? t.friend(friend.from) : t.welcome}</h2>
        <p className="mt-1 text-xl font-semibold leading-snug text-[var(--brand-deep)]">{title}</p>
        {desc && <p className="mt-1 text-[15px] text-[#6E6A64]">{desc}</p>}
        {when && <p className="mt-2 inline-flex rounded-full bg-[var(--brand-wash)] px-3 py-1 text-sm font-medium text-[var(--brand-deep)]">{when}</p>}

        <div className="mt-5 grid gap-3">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">{t.name}</span>
            <input value={name} onChange={e => setName(e.target.value)} dir="auto" autoComplete="given-name" maxLength={60}
              aria-invalid={err?.field === 'name'} aria-describedby={err?.field === 'name' ? 'wg-name-err' : undefined} className={field(err?.field === 'name')} />
            {errFor('name')}
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">{t.phone}</span>
            <input value={phone} onChange={e => setPhone(e.target.value)} inputMode="tel" dir="ltr" autoComplete="tel" maxLength={20}
              aria-invalid={err?.field === 'phone'} aria-describedby={err?.field === 'phone' ? 'wg-phone-err' : 'wg-phone-hint'} className={field(err?.field === 'phone')} />
            {errFor('phone') || <span id="wg-phone-hint" className="mt-1 block text-xs text-[#6E6A64]">{t.phoneHint}</span>}
          </label>
          {(gift?.ask_birthday ?? true) && (
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium">{t.birthday} <span className="font-normal text-[#6E6A64]">({t.optional})</span></span>
              <input type="date" value={birthday} onChange={e => setBirthday(e.target.value)} max={new Date().toISOString().slice(0, 10)} min="1920-01-01"
                autoComplete="bday" aria-invalid={err?.field === 'birthday'} aria-describedby={err?.field === 'birthday' ? 'wg-birthday-err' : 'wg-bd-hint'}
                className={field(err?.field === 'birthday')} />
              {errFor('birthday') || <span id="wg-bd-hint" className="mt-1 block text-xs text-[#6E6A64]">{t.birthdayHint}</span>}
            </label>
          )}
          {gift?.ask_email && (
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium">{t.email} <span className="font-normal text-[#6E6A64]">({t.optional})</span></span>
              <input type="email" value={email} onChange={e => setEmail(e.target.value)} dir="ltr" autoComplete="email" maxLength={120}
                aria-invalid={err?.field === 'email'} aria-describedby={err?.field === 'email' ? 'wg-email-err' : undefined} className={field(err?.field === 'email')} />
              {errFor('email')}
            </label>
          )}
          <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-white p-3.5">
            <input type="checkbox" checked={optIn} onChange={e => setOptIn(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[var(--brand)]" />
            <span>
              <span className="block text-[15px] font-medium">{t.optIn}</span>
              <span className="block text-xs text-[#6E6A64]">{t.optInHint}</span>
            </span>
          </label>
          {err && !err.field && <p role="alert" className="rounded-2xl bg-[#FBE9E8] px-4 py-3 text-sm font-medium text-[#B4232A]">{err.text}</p>}
        </div>
      </div>
    </Sheet>
  );
}

// The guest's gift on the menu, kept on this phone: a coupon with its code
export function GiftCoupon({ reward, lang, onOpen }: { reward: SavedReward; lang: Lang; onOpen?: () => void }) {
  const t = T[lang];
  const now = usableNow(reward);
  const Tag = onOpen ? 'button' : 'div';
  return (
    <Tag {...(onOpen ? { type: 'button' as const, onClick: onOpen } : {})}
      className={`flex w-[78%] max-w-72 shrink-0 snap-start gap-3 rounded-2xl bg-[var(--brand)] p-3.5 text-start text-[var(--brand-on)] ${onOpen ? 'transition-transform duration-150 ease-out active:scale-[.98]' : ''}`}>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--brand-on)] text-[var(--brand)]"><Gift className="size-5" aria-hidden /></span>
      <span className="min-w-0">
        <span className="block font-semibold leading-snug">{t.yourGift}: {(lang === 'en' && reward.title_en) || reward.title_ar}</span>
        <span className="mt-0.5 block text-xs opacity-90">
          {t.tapToSee} <bdi dir="ltr" className="font-semibold">{reward.code}</bdi> · {now ? t.today : t.from(dayText(reward.usable_from, lang, reward.tz))}
        </span>
      </span>
    </Tag>
  );
}
