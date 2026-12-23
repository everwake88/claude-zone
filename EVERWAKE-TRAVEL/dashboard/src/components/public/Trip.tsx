'use client';
import { useRef, useState, useTransition } from 'react';
import { Check, Clock, Star, Upload } from 'lucide-react';
import { sendPaper, sendReceipt } from '@/actions/papers';
import { rateTrip } from '@/actions/open';
import { w } from '@/lib/words';
import { FileField, Form, In_, Spin, Submit, lighter, useT } from './kit';
type Paper = { traveler_id: string; traveler: string; kind: string; status: string; note?: string; reject_reason?: string | null };
/** one button per paper: choosing the picture sends it, and the answer appears where the button was */
function PaperRow({ p, token }: { p: Paper; token: string }) {
  const t = useT(); const pick = useRef<HTMLInputElement>(null); const [busy, go] = useTransition(); const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null); const missing = p.status === 'missing' || p.status === 'rejected';
  const send = (f: File) => go(async () => { setSaid(null); const fd = new FormData(); fd.set('token', token); fd.set('traveler', p.traveler_id); fd.set('kind', p.kind); fd.set('file', await lighter(f)); const r = await sendPaper(null, fd).catch(() => null); setSaid(r?.ok ? { ok: true, text: r.message ?? '' } : { ok: false, text: r?.error ?? t('It did not arrive. Check your connection and try again.', 'لم تصل. تأكد من الاتصال وحاول مرة أخرى.') }); });
  return <li className="grid gap-2 py-3.5 border-t border-line first:border-0"><div className="flex items-center justify-between gap-4"><span className="min-w-0"><b className="font-medium block">{w('DOC', p.kind, t)}</b>{missing && p.note && <span className="text-[14.5px] text-ink-2" dir="auto">{p.note}</span>}</span>
    {missing ? <button type="button" className="btn sm flex-none" disabled={busy} onClick={() => pick.current?.click()} aria-label={t(`Send the ${w('DOC', p.kind, t)} of ${p.traveler}`, `أرسل ${w('DOC', p.kind, t)} لـ ${p.traveler}`)}>{busy ? <Spin /> : <Upload />}{busy ? t('Reading it', 'جارٍ القراءة') : t('Add', 'أضف')}</button> : <span className={`flex items-center gap-1.5 text-[15px] flex-none ${p.status === 'verified' ? 'text-pos' : 'text-ink-2'}`}>{p.status === 'verified' ? <Check size={18} aria-hidden /> : <Clock size={17} aria-hidden />}{p.status === 'verified' ? t('Checked', 'تمت المراجعة') : t('With us, being checked', 'وصلتنا، قيد المراجعة')}</span>}
    <input ref={pick} type="file" hidden accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) send(f); }} /></div>
    {p.status === 'rejected' && !said && <p className="text-[15px] text-neg">{t('Please send it again', 'نرجو إرسالها مرة أخرى')}{p.reject_reason && <>: <bdi>{p.reject_reason}</bdi></>}</p>}{said && <p role="status" className={`text-[15px] ${said.ok ? 'text-pos' : 'text-neg'}`}>{said.text}</p>}</li>;
}
export function Papers({ items, token }: { items: Paper[]; token: string }) {
  const people = [...new Map(items.map((i) => [i.traveler_id, i.traveler])).entries()];
  return <div className="grid gap-x-14 gap-y-8 md:grid-cols-2">{people.map(([id, name]) => <div key={id}><h3><bdi>{name}</bdi></h3><ul className="mt-1">{items.filter((i) => i.traveler_id === id).map((i) => <PaperRow key={i.kind} p={i} token={token} />)}</ul></div>)}</div>;
}
export function Receipt({ token, amount, currency, instapay }: { token: string; amount: number; currency: string; instapay: boolean }) {
  const t = useT(); const [done, setDone] = useState(''); if (done) return <p className="note pos" role="status">{done}</p>;
  return <Form action={sendReceipt} onDone={(r) => r?.ok && setDone(r.message ?? '')} className="grid gap-4"><input type="hidden" name="token" value={token} /><div className="grid grid-cols-[1fr_110px] gap-3"><In_ name="amount" label={t('Amount you sent', 'المبلغ الذي حوّلته')} inputMode="decimal" defaultValue={String(amount)} required /><label className="field"><span className="label">{t('Currency', 'العملة')}</span><select name="currency" className="select" defaultValue={currency}>{[...new Set([currency, 'EGP', 'USD', 'SAR', 'EUR'])].map((c) => <option key={c}>{c}</option>)}</select></label></div>
    {instapay && <fieldset className="flex gap-6"><legend className="label mb-2">{t('Sent by', 'طريقة التحويل')}</legend><label className="check"><input type="radio" name="method" value="instapay" defaultChecked />InstaPay</label><label className="check"><input type="radio" name="method" value="bank_transfer" />{t('Bank', 'بنك')}</label></fieldset>}
    <FileField name="file" accept="image/*,application/pdf" label={t('Choose the receipt', 'اختر صورة الإيصال')} required /><Submit>{t('Send the receipt', 'أرسل الإيصال')}</Submit></Form>;
}
export function Stars({ token, given }: { token: string; given: number | null }) {
  const t = useT(); const [n, set] = useState(given ?? 0); const [done, setDone] = useState(given ? t('Thank you for rating the trip.', 'شكراً على تقييم الرحلة.') : ''); if (done) return <p className="note pos" role="status">{done}</p>;
  return <Form action={rateTrip} onDone={(r) => r?.ok && setDone(r.message ?? '')} className="grid gap-5 max-w-[520px]"><input type="hidden" name="token" value={token} /><input type="hidden" name="rating" value={n} /><div role="radiogroup" aria-label={t('Rating', 'التقييم')} className="flex gap-1">{[1, 2, 3, 4, 5].map((x) => <button key={x} type="button" role="radio" aria-checked={n === x} aria-label={t(`${x} of 5`, `${x} من 5`)} onClick={() => set(x)} className="size-12 grid place-items-center rounded-lg active:scale-95 transition-transform"><Star size={32} strokeWidth={1.6} className={x <= n ? 'fill-[var(--brand-ink)] text-[var(--brand-ink)]' : 'text-muted'} aria-hidden /></button>)}</div>
    {n > 0 && <><div className="field"><label htmlFor="rate-note">{n >= 4 ? t('What was the best part?', 'ما أجمل ما في الرحلة؟') : t('What went wrong? We will call you.', 'ما الذي لم يكن جيداً؟ سنتصل بك.')}</label><textarea id="rate-note" name="note" className="textarea" rows={3} dir="auto" /></div><div><Submit>{t('Send', 'أرسل')}</Submit></div></>}</Form>;
}
