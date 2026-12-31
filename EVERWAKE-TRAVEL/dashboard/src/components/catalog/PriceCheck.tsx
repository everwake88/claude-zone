'use client';
import { useState, type FormEvent } from 'react';
import { day, money, pct } from '@/lib/format';
import { reason } from '@/lib/reasons';
import { Spin, useLang, useT } from '../client';
type Any = Record<string, any>;
/** what a customer would pay today: asks the same pricing the offers use */
export function PriceCheck({ product, kind, rooms, start, currency }: { product: string; kind: string; rooms?: { id: string; name: string }[]; start: string; currency: string }) {
  const t = useT(); const lang = useLang(); const [r, set] = useState<Any | null>(null); const [busy, setBusy] = useState(false);
  const go = async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>; setBusy(true);
    const spec = kind === 'hotel' ? { kind, product_id: product, room_type_id: f.room, check_in: f.date, nights: +f.nights } : { kind, product_id: product, date: f.date }; const ages = (f.ages ?? '').split(/[,،\s]+/).filter(Boolean).map(Number);
    try { const x = await fetch('/api/price', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [spec], adults: +f.adults, ages, currency }) }); set((await x.json())[0]); } finally { setBusy(false); } };
  const i = r?.ok ? (r.items[0] as Any) : null;
  return (<form onSubmit={go} className="grid gap-3"><div className="grid grid-cols-2 gap-3">
      {rooms && <div className="field col-span-2"><label htmlFor="pc-r">{t('Room', 'الغرفة')}</label><select id="pc-r" name="room" className="select">{rooms.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>}
      <div className="field"><label htmlFor="pc-d">{t('Date', 'التاريخ')}</label><input id="pc-d" name="date" type="date" className="input" defaultValue={start} required /></div>{kind === 'hotel' && <div className="field"><label htmlFor="pc-n">{t('Nights', 'الليالي')}</label><input id="pc-n" name="nights" type="number" min={1} defaultValue={4} className="input" /></div>}
      <div className="field"><label htmlFor="pc-a">{t('Adults', 'بالغون')}</label><input id="pc-a" name="adults" type="number" min={1} defaultValue={2} className="input" /></div><div className="field"><label htmlFor="pc-c">{t('Children’s ages', 'أعمار الأطفال')}</label><input id="pc-c" name="ages" className="input ltr" placeholder="4, 9" /></div></div>
    <button className="btn justify-self-start" disabled={busy}>{busy && <Spin />}{t('Work it out', 'احسب')}</button>
    <div aria-live="polite">{i ? <div className="border-t border-line pt-3"><p className="text-[24px] font-medium leading-tight">{money(i.price, currency)}</p><p className="text-[13px] text-muted mt-1">{i.cost != null && <>{t('Cost', 'التكلفة')} {money(i.cost, currency)} · {t('margin', 'الهامش')} {pct(i.price - i.cost, i.price)} · </>}{i.availability === 'available' ? t('available', 'متاح') : i.availability === 'sold_out' ? t('sold out', 'مكتمل') : t('on request', 'يُؤكد مع المورد')}</p>{i.priced?.nights?.length > 0 && <details className="mt-2"><summary className="link text-[13px]">{t('Night by night', 'ليلة بليلة')}</summary><ul className="mt-2 grid gap-1 text-[13px]">{(i.priced.nights as Any[]).map((n) => <li key={n.day} className="flex justify-between gap-3"><span>{day(n.day, lang)} <bdi className="text-muted">{n.rate}</bdi></span><span>{money(n.price)}</span></li>)}</ul></details>}</div> : r && <p className="note sign">{reason(r, t)}</p>}</div>
  </form>);
}
