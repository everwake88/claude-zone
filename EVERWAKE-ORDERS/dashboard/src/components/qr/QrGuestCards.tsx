'use client';
import { Check, ExternalLink, Gift, Link2, MessageCircle, Star } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

// After the meal, on the QR waiting page:
// · the rating — a good one is asked to say it on Google too; a low one asks
//   what went wrong and goes to the manager (the inbox and their WhatsApp)
// · a gift for a friend — the guest's own link; when the friend orders, the
//   guest gets a gift too
type Lang = 'ar' | 'en';

const T = {
  ar: {
    title: 'الأكل كان عامل إيه؟', star: (n: number) => `${n} من 5`,
    words: ['اختار عدد النجوم', 'وحش', 'مش أوي', 'كويس', 'حلو', 'ممتاز'],
    thanks: 'شكرًا! نورتنا', google: 'لو عجبك، قولها على جوجل — بتفرق معانا جدًا', googleBtn: 'اكتب رأيك على جوجل',
    what: 'إيه اللي مكانش مظبوط؟', whatHint: 'المدير هيقرا كلامك بنفسه', send: 'ابعت للمدير',
    sent: 'وصلت للمدير. شكرًا إنك قولتلنا', failed: 'مبعتتش — جرب تاني',
    give: (g: string) => `ادّي صاحبك ${g}`, youGet: (g: string) => `ولما يطلب، إنت كمان تاخد ${g}`,
    wa: 'ابعتها على واتساب', share: 'شارك اللينك', copied: 'اتنسخ اللينك',
    msg: (r: string, g: string, l: string) => `جرّب ${r} — دي هدية مني: ${g}\n${l}`
  },
  en: {
    title: 'How was your meal?', star: (n: number) => `${n} of 5`,
    words: ['Tap a star', 'Bad', 'Not great', 'OK', 'Good', 'Excellent'],
    thanks: 'Thank you!', google: 'If you enjoyed it, would you say so on Google? It helps us a lot.', googleBtn: 'Review us on Google',
    what: 'What went wrong?', whatHint: 'The manager reads this personally', send: 'Send to the manager',
    sent: 'The manager has it. Thank you for telling us.', failed: 'Didn’t send — try again',
    give: (g: string) => `Give a friend ${g}`, youGet: (g: string) => `When they order, you get ${g} too`,
    wa: 'Send on WhatsApp', share: 'Share the link', copied: 'Link copied',
    msg: (r: string, g: string, l: string) => `Try ${r} — here’s a gift from me: ${g}\n${l}`
  }
};

// a supermarket's order wasn't a meal (021)
const SHOP_TITLE = { ar: 'طلبك كان عامل إيه؟', en: 'How was your order?' };

export function FeedbackCard({ token, lang, low, shop }: { token: string; lang: Lang; low: number; shop?: boolean }) {
  const t = shop ? { ...T[lang], title: SHOP_TITLE[lang] } : T[lang];
  const [stars, setStars] = useState(0);
  const [phase, setPhase] = useState<'pick' | 'comment' | 'sending' | 'thanks' | 'sent'>('pick');
  const [comment, setComment] = useState('');
  const [google, setGoogle] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // a low rating not sent yet: it still counts if they leave the page
  const unsent = useRef<{ stars: number; comment: string } | null>(null);

  const send = async (n: number, c?: string) => {
    setFailed(false);
    const r = await fetch(`/api/q/t/${token}/feedback`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ stars: n, comment: c?.trim() || undefined })
    }).then(x => x.json()).catch(() => null) as { ok?: boolean; google_url?: string | null } | null;
    if (!r?.ok) { setFailed(true); return null; }
    unsent.current = null;
    return r;
  };
  const pick = async (n: number) => {
    setStars(n);
    if (n <= low) { setPhase('comment'); unsent.current = { stars: n, comment }; return; }
    unsent.current = null;
    setPhase('sending');
    const r = await send(n);
    if (!r) { setPhase('pick'); return; }
    setGoogle(r.google_url || null); setPhase('thanks');
  };
  const sendLow = async () => {
    setPhase('sending');
    const r = await send(stars, comment);
    setPhase(r ? 'sent' : 'comment');
  };
  useEffect(() => {
    const flush = () => {
      const u = unsent.current;
      if (document.visibilityState !== 'hidden' || !u) return;
      unsent.current = null;
      void fetch(`/api/q/t/${token}/feedback`, { method: 'POST', headers: { 'content-type': 'application/json' }, keepalive: true,
        body: JSON.stringify({ stars: u.stars, comment: u.comment.trim() || undefined }) }).catch(() => { /* gone */ });
    };
    document.addEventListener('visibilitychange', flush);
    return () => document.removeEventListener('visibilitychange', flush);
  }, [token]);

  if (phase === 'thanks' || phase === 'sent') {
    return (
      <div role="status" className="qr-rise rounded-3xl bg-white p-5">
        <div className="flex items-center gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[#E3F1E9] text-[#1F7A52]"><Check className="size-6" strokeWidth={3} aria-hidden /></span>
          <p className="text-lg font-semibold leading-snug">{phase === 'sent' ? t.sent : t.thanks}</p>
        </div>
        {phase === 'thanks' && google && (
          <>
            <p className="mt-3">{t.google}</p>
            <a href={google} target="_blank" rel="noopener noreferrer"
               onClick={() => { void fetch(`/api/q/t/${token}/feedback`, { method: 'POST', headers: { 'content-type': 'application/json' }, keepalive: true, body: JSON.stringify({ google: true }) }).catch(() => null); }}
               className="mt-3 flex h-14 w-full items-center justify-center gap-2 rounded-[18px] bg-[var(--brand)] font-semibold text-[var(--brand-on)] transition-transform duration-150 ease-out active:scale-[.97]">
              {t.googleBtn} <ExternalLink className="size-4" aria-hidden />
            </a>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="qr-rise rounded-3xl bg-white p-5">
      <p id="fb-title" className="text-lg font-semibold leading-snug">{t.title}</p>
      <div role="radiogroup" aria-labelledby="fb-title" className="mt-3 flex justify-between">
        {[1, 2, 3, 4, 5].map(n => (
          <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={t.star(n)}
            disabled={phase === 'sending'} onClick={() => pick(n)}
            className="flex size-14 items-center justify-center rounded-full transition-transform duration-150 ease-out active:scale-90">
            <Star key={n === stars ? `on-${stars}` : 'off'} aria-hidden strokeWidth={1.6}
              className={`size-10 transition-colors duration-150 ${n <= stars ? 'fill-[#F2B01E] text-[#A86B00]' : 'text-[#BDBAB3]'} ${n === stars ? 'qr-bump' : ''}`} />
          </button>
        ))}
      </div>
      <p aria-live="polite" className={`mt-1 h-5 text-center text-sm text-[#6E6A64] ${stars ? 'font-medium' : ''}`}>{t.words[stars]}</p>

      {(phase === 'comment' || (phase === 'sending' && stars <= low)) && (
        <div className="qr-rise mt-3">
          <label htmlFor="fb-comment" className="block font-semibold">{t.what}</label>
          <textarea id="fb-comment" rows={3} maxLength={1000} value={comment} dir="auto"
            aria-describedby="fb-hint"
            onChange={e => { setComment(e.target.value); if (unsent.current) unsent.current.comment = e.target.value; }}
            className="mt-2 w-full resize-none rounded-2xl bg-[#F1F2EF] px-4 py-3 text-base outline-none ring-[var(--brand)] focus-visible:ring-2" />
          <p id="fb-hint" className="mt-1 text-sm text-[#6E6A64]">{t.whatHint}</p>
          <button type="button" onClick={sendLow} disabled={phase === 'sending'}
            className="mt-3 flex h-14 w-full items-center justify-center rounded-[18px] bg-[var(--brand)] font-semibold text-[var(--brand-on)] transition-transform duration-150 ease-out active:scale-[.97] disabled:opacity-70">
            {t.send}
          </button>
        </div>
      )}
      {failed && <p role="alert" className="mt-2 text-sm font-medium text-[#B4232A]">{t.failed}</p>}
    </div>
  );
}

interface Referral { ok: boolean; ref: string; qr: string; path?: string; you_get_ar: string; you_get_en: string; friend_gets_ar: string; friend_gets_en: string }

export function ReferralCard({ token, lang, restaurant }: { token: string; lang: Lang; restaurant: string }) {
  const t = T[lang];
  const [r, setR] = useState<Referral | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let gone = false;
    fetch(`/api/q/t/${token}/referral`, { cache: 'no-store' }).then(x => x.json())
      .then((d: Referral) => { if (!gone && d?.ok) setR(d); }).catch(() => { /* no card */ });
    return () => { gone = true; };
  }, [token]);
  if (!r) return null;

  const friend = lang === 'en' ? r.friend_gets_en : r.friend_gets_ar;
  const you = lang === 'en' ? r.you_get_en : r.you_get_ar;
  const link = `${window.location.origin}${r.path || `/q/${r.qr}`}?ref=${r.ref}`;
  const msg = t.msg(restaurant, friend, link);
  const share = async () => {
    if (navigator.share) { try { await navigator.share({ text: msg }); } catch { /* closed */ } return; }
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2200); } catch { /* not allowed */ }
  };

  return (
    <div className="qr-rise rounded-3xl bg-[var(--brand)] p-5 text-[var(--brand-on)]">
      <Gift className="size-8" aria-hidden />
      <p className="board mt-2 text-[32px] leading-tight">{t.give(friend)}</p>
      <p className="mt-1 opacity-90">{t.youGet(you)}</p>
      <div className="mt-4 grid gap-2.5">
        <a href={`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noopener noreferrer"
           className="flex h-14 items-center justify-center gap-2 rounded-[18px] bg-[#25D366] font-semibold text-[#0B3B1F] transition-transform duration-150 ease-out active:scale-[.97]">
          <MessageCircle className="size-5" aria-hidden /> {t.wa}
        </a>
        <button type="button" onClick={share}
          className="flex h-14 items-center justify-center gap-2 rounded-[18px] bg-[var(--brand-on)] font-semibold text-[var(--brand)] transition-transform duration-150 ease-out active:scale-[.97]">
          {copied ? <Check className="size-5" aria-hidden /> : <Link2 className="size-5" aria-hidden />}
          <span aria-live="polite">{copied ? t.copied : t.share}</span>
        </button>
      </div>
    </div>
  );
}
