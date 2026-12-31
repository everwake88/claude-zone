'use client';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { money, people as peopleText } from '@/lib/format';
import { acceptOffer, refuseOffer } from '@/actions/open';
import { Form, Submit, useLang, useT } from '../client';
type Extra = { id: string; title: string; about?: string; price: number; image?: string | null };
type Info = { token: string; total: number; list: number; deposit: number; currency: string; extras: Extra[]; adults: number; children: number; known: string[]; until: string };
const Ctx = createContext<{ info: Info; on: string[]; flip: (id: string) => void; total: number; deposit: number } | null>(null);
const useOffer = () => useContext(Ctx)!;
/** what they add changes the total everywhere at once: the card, the bar at the bottom and the button */
export function Offer({ info, children }: { info: Info; children: ReactNode }) {
  const [on, set] = useState<string[]>([]); const total = info.total + info.extras.filter((x) => on.includes(x.id)).reduce((a, x) => a + x.price, 0); const deposit = Math.min(total, info.total > 0 ? Math.round((info.deposit * total) / info.total) : 0);
  return <Ctx.Provider value={{ info, on, flip: (id) => set((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id])), total, deposit }}>{children}</Ctx.Provider>;
}
export function PriceCard({ children }: { children?: ReactNode }) {
  const t = useT(); const { info, total, deposit, on } = useOffer();
  return <aside className="pub-stick rounded-2xl bg-well p-6 grid gap-5 keep" aria-label={t('Price', 'السعر')}>
    <div aria-live="polite"><p className="text-[15px] text-ink-2">{t('Total for everyone', 'الإجمالي للجميع')}</p><p className="text-[36px] font-semibold leading-tight">{money(total, info.currency)}</p>{info.list > info.total && !on.length && <p className="text-[15px] text-pos">{t(`${money(info.list - info.total, info.currency)} off the list price`, `خصم ${money(info.list - info.total, info.currency)} من السعر الأصلي`)}</p>}</div>
    <p className="text-[15.5px]">{deposit > 0 && deposit < total ? t(`${money(deposit, info.currency)} to book, the rest before you travel.`, `${money(deposit, info.currency)} للحجز، والباقي قبل السفر.`) : t('Paid in full to book.', 'يُدفع كاملاً عند الحجز.')} {info.until}</p>
    <a className="btn primary no-print" href="#book">{t('Book this trip', 'احجز هذه الرحلة')}</a>{children}
  </aside>;
}
export function PriceBar() { const t = useT(); const { info, total } = useOffer(); return <div className="pub-bar no-print"><div aria-live="polite"><b className="block text-[20px] font-semibold leading-tight">{money(total, info.currency)}</b><span className="text-[13.5px] text-muted">{t('for everyone', 'للجميع')}</span></div><a className="btn primary" href="#book">{t('Book this trip', 'احجز هذه الرحلة')}</a></div>; }
export function Extras() {
  const t = useT(); const { info, on, flip } = useOffer(); if (!info.extras.length) return null;
  return <ul className="grid gap-3">{info.extras.map((x) => { const yes = on.includes(x.id); return <li key={x.id}><label className={`flex items-center gap-4 rounded-2xl border p-3 pe-4 ${yes ? 'border-[var(--brand-ink)] bg-well' : 'border-line-2'}`}>{x.image ? <img src={x.image} alt="" loading="lazy" className="size-[84px] rounded-xl object-cover flex-none" /> : null}<span className={`grid gap-0.5 flex-1 min-w-0 ${x.image ? '' : 'ps-2 py-2'}`}><b className="font-semibold text-[16.5px]"><bdi>{x.title}</bdi></b>{x.about && <span className="text-[14.5px] text-ink-2" dir="auto">{x.about}</span>}<span className="text-[15.5px]">+ {money(x.price, info.currency)}</span></span><span className="check"><input type="checkbox" checked={yes} onChange={() => flip(x.id)} aria-label={t(`Add ${x.title}`, `أضف ${x.title}`)} /></span></label></li>; })}</ul>;
}
export function Book() {
  const t = useT(); const lang = useLang(); const { info, on, total } = useOffer(); const rows = [...Array.from({ length: info.adults }, () => 'adult'), ...Array.from({ length: info.children }, () => 'child')];
  return <Form action={acceptOffer} className="grid gap-5 max-w-[560px]">
    <input type="hidden" name="token" value={info.token} />{on.map((x) => <input key={x} type="hidden" name="option" value={x} />)}
    <fieldset className="grid gap-3"><legend className="text-[15.5px] text-ink-2 mb-3">{t(`Names as in the passports, for ${peopleText(rows.length, lang)}. You can leave them and send them later.`, `الأسماء كما في جوازات السفر، لـ ${peopleText(rows.length, lang)}. يمكنك تركها وإرسالها لاحقاً.`)}</legend>{rows.map((k, i) => <div key={i}><input type="hidden" name="kind" value={k} /><input className="input" name="traveler" defaultValue={info.known[i] ?? ''} autoComplete={i ? 'off' : 'name'} dir="auto" placeholder={k === 'adult' ? t(`Adult ${i + 1}`, `بالغ ${i + 1}`) : t(`Child ${i - info.adults + 1}`, `طفل ${i - info.adults + 1}`)} aria-label={k === 'adult' ? t(`Adult ${i + 1}, full name`, `بالغ ${i + 1}، الاسم بالكامل`) : t(`Child ${i - info.adults + 1}, full name`, `طفل ${i - info.adults + 1}، الاسم بالكامل`)} /></div>)}</fieldset>
    <div className="field"><label htmlFor="note">{t('Anything we should arrange?', 'هل تريد أن نرتب لك شيئاً؟')}</label><textarea id="note" name="note" className="textarea" rows={3} dir="auto" placeholder={t('A high floor, a wheelchair, a birthday', 'دور عالٍ، كرسي متحرك، عيد ميلاد')} /></div>
    <Submit>{t(`Book for ${money(total, info.currency)}`, `احجز بـ ${money(total, info.currency)}`)}</Submit>
  </Form>;
}
export function Refuse() {
  const t = useT(); const { info } = useOffer(); const [done, setDone] = useState(''); if (done) return <p className="note">{done}</p>; const why = [t('The price', 'السعر'), t('The dates', 'المواعيد'), t('I want something different', 'أريد شيئاً مختلفاً'), t('I booked elsewhere', 'حجزت في مكان آخر')];
  return <details><summary className="link w-fit cursor-pointer">{t('Not for me', 'العرض لا يناسبني')}</summary><Form quiet action={refuseOffer} onDone={(r) => setDone(r?.message ?? '')} className="grid gap-4 mt-4 max-w-[560px]"><input type="hidden" name="token" value={info.token} /><fieldset className="grid gap-2.5"><legend className="mb-2">{t('What did not suit you?', 'ما الذي لم يناسبك؟')}</legend>{why.map((x) => <label key={x} className="check"><input type="radio" name="why" value={x} required />{x}</label>)}</fieldset><textarea name="more" className="textarea" rows={2} dir="auto" aria-label={t('Tell us more, if you like', 'أخبرنا بالمزيد إن أحببت')} placeholder={t('Tell us more, if you like', 'أخبرنا بالمزيد إن أحببت')} /><div><button className="btn">{t('Send', 'أرسل')}</button></div></Form></details>;
}
export function AutoPrint({ on }: { on: boolean }) { return on ? <script dangerouslySetInnerHTML={{ __html: 'window.addEventListener("load",function(){setTimeout(function(){window.print()},400)})' }} /> : null; }
