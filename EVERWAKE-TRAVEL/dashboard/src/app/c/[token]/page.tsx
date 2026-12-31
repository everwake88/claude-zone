import { Dots } from '@/components/Dots';
import type { Metadata } from 'next';
import { cache } from 'react';
import { getT } from '@/lib/auth';
import { forPublic } from '@/lib/db';
import { dots, people, range } from '@/lib/format';
import { w } from '@/lib/words';
import { Frame, Gone, agencyName, type AgencyCard } from '@/components/public/Frame';
import { Answer, type AskItem, type AskSpecial } from '@/components/public/Supplier';
type View = { status: string; number: string; reply_ref: string | null; reply_note: string | null; supplier: { name: string; country: string }; agency: AgencyCard; adults: number; child_ages: number[]; guests: string[] | null; items: AskItem[] | null; special: AskSpecial[] | null };
type P = { params: Promise<{ token: string }> };
const read = cache(async (token: string) => forPublic((d) => d.val<View | null>('select travel.supplier_request_view($1)', [token])));
export async function generateMetadata({ params }: P): Promise<Metadata> { const v = await read((await params).token); const { t } = await getT(); return { title: v ? { absolute: t(`Request ${v.number} from ${v.agency.name}`, `طلب ${v.number} من ${agencyName(v.agency, 'ar')}`) } : 'Everwake Travel' }; }
export default async function Page({ params }: P) {
  const { token } = await params; const v = await read(token); const { lang, t } = await getT(); if (!v) return <Gone t={t} />; const open = ['sent', 'viewed'].includes(v.status); const items = v.items ?? []; const kids = v.child_ages?.length ?? 0; const from = items.map((i) => i.start_date).filter(Boolean).sort()[0] ?? null, to = items.map((i) => i.end_date ?? i.start_date).filter(Boolean).sort().at(-1) ?? null; const agency = agencyName(v.agency, lang);
  return <Frame agency={v.agency} lang={lang} t={t} path={`/c/${token}`}><div className="pub-w max-w-[860px] py-10 md:py-14 grid gap-10">
    <header className="grid gap-3"><h1 className="!text-[clamp(28px,4vw,40px)]">{t(`Request from ${agency}`, `طلب من ${agency}`)}</h1><p className="text-[18px]"><Dots of={[range(from, to, lang), people(v.adults + kids, lang), t(`Booking ${v.number}`, `حجز ${v.number}`)]} /></p>{kids > 0 && <p className="text-ink-2">{t(`Children aged ${v.child_ages.join(', ')}`, `أعمار الأطفال: ${v.child_ages.join('، ')}`)}</p>}{(v.guests?.length ?? 0) > 0 && <p className="text-ink-2">{t('Guests', 'الضيوف')}: <bdi>{v.guests!.join(', ')}</bdi></p>}</header>
    {open ? <Answer token={token} items={items} special={v.special ?? []} /> : <section className="grid gap-5"><p className="note" role="status">{v.status === 'cancelled' ? t('The agency cancelled this request. Nothing is needed from you.', 'ألغت الشركة هذا الطلب. لا يلزمكم شيء.') : t('You have answered this request. To change something, call the agency.', 'أجبتم على هذا الطلب. للتعديل اتصلوا بالشركة.')}</p><ul>{items.map((i) => <li key={i.id} className="ask"><div><h3><bdi>{i.title}</bdi></h3><p className="text-ink-2">{range(i.start_date, i.end_date, lang)}</p></div><b className={`font-medium ${i.status === 'confirmed' ? 'text-pos' : ''}`}>{w('ITEM', i.status, t)}</b></li>)}{(v.special ?? []).map((s) => <li key={s.id} className="ask"><p dir="auto">{s.request}</p><b className={`font-medium ${s.status === 'confirmed' ? 'text-pos' : ''}`}>{w('SPECIAL', s.status, t)}</b></li>)}</ul>{(v.reply_ref || v.reply_note) && <p className="text-ink-2">{dots([v.reply_ref && t(`Your number ${v.reply_ref}`, `رقمكم ${v.reply_ref}`), v.reply_note])}</p>}</section>}
  </div></Frame>;
}
