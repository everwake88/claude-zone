import { Dots } from '@/components/Dots';
import type { Metadata } from 'next';
import { cache } from 'react';
import { ArrowRight } from 'lucide-react';
import { getT } from '@/lib/auth';
import { forPublic } from '@/lib/db';
import { ago, day, dots } from '@/lib/format';
import { Frame, Gone, agencyName, type AgencyCard } from '@/components/public/Frame';
import { Rooms, type Stock } from '@/components/public/Supplier';
type Ask = { token: string; status: string; number: string; sent_at: string; start_date: string | null; items: string | null };
type View = { supplier: { name: string; kind: string; country: string }; agency: AgencyCard; requests: Ask[]; products: Stock[] };
type P = { params: Promise<{ token: string }> };
const read = cache(async (token: string) => forPublic((d) => d.val<View | null>('select travel.supplier_portal($1)', [token])));
export async function generateMetadata({ params }: P): Promise<Metadata> { const v = await read((await params).token); return { title: v ? { absolute: `${v.supplier.name} · ${v.agency.name}` } : 'Everwake Travel' }; }
export default async function Page({ params }: P) {
  const { token } = await params; const v = await read(token); const { lang, t } = await getT(); if (!v) return <Gone t={t} />; const open = v.requests.filter((r) => ['sent', 'viewed'].includes(r.status)), past = v.requests.filter((r) => !['sent', 'viewed'].includes(r.status)); const today = new Date().toISOString().slice(0, 10); const agency = agencyName(v.agency, lang); const cur = ({ TR: 'EUR', SA: 'SAR', AE: 'AED', EG: 'EGP' } as Record<string, string>)[v.supplier.country] ?? 'USD';
  const said: Record<string, string> = { confirmed: t('Confirmed', 'مؤكد'), declined: t('Not available', 'غير متاح'), partial: t('Partly confirmed', 'مؤكد جزئياً') };
  return <Frame agency={v.agency} lang={lang} t={t} path={`/sp/${token}`}><div className="pub-w py-10 md:py-14 grid gap-14">
    <header className="grid gap-2"><h1 className="!text-[clamp(28px,4vw,40px)]"><bdi>{v.supplier.name}</bdi></h1><p className="text-[18px]">{open.length ? t(`${agency} is waiting for your answer on ${open.length === 1 ? 'one request' : `${open.length} requests`}.`, `${agency} في انتظار ردكم على ${open.length === 1 ? 'طلب واحد' : open.length === 2 ? 'طلبين' : `${open.length} طلبات`}.`) : t(`No requests from ${agency} are waiting for you.`, `لا توجد طلبات من ${agency} تنتظركم.`)}</p></header>
    {open.length > 0 && <section className="grid gap-4"><h2>{t('To answer', 'في انتظار الرد')}</h2><ul className="grid gap-3">{open.map((r) => <li key={r.token}><a className="need" href={`/c/${r.token}`}><b className="!text-[15px] ltr">{r.start_date ? day(r.start_date, lang, { year: false }).split(' ')[0] : ''}</b><span><b><bdi>{r.items}</bdi></b><span><Dots of={[r.start_date && day(r.start_date, lang), r.number, t(`asked ${ago(r.sent_at, lang)}`, `أُرسل ${ago(r.sent_at, lang)}`)]} /></span></span><ArrowRight className="rtl:rotate-180" aria-hidden /></a></li>)}</ul></section>}
    {v.products.length > 0 && <section className="grid gap-10"><div className="grid gap-1.5"><h2>{t('What you have free', 'المتاح لديكم')}</h2><p className="text-ink-2 max-w-[62ch]">{t('The agency sells from these numbers at once, so nobody has to call you to ask.', 'تبيع الشركة من هذه الأعداد مباشرة، فلا يحتاج أحد للاتصال بكم للسؤال.')}</p></div>{v.products.filter((p) => p.kind === 'hotel' || (p.days?.length ?? 0) > 0 || v.products.length <= 6).map((p) => <Rooms key={p.id} token={token} p={p} today={today} currency={cur} />)}</section>}
    {past.length > 0 && <section className="grid gap-4"><h2>{t('Answered', 'تم الرد عليها')}</h2><ul className="max-w-[860px]">{past.slice(0, 15).map((r) => <li key={r.token} className="ask"><a className="min-w-0 hover:underline underline-offset-4" href={`/c/${r.token}`}><b className="font-medium block"><bdi>{r.items}</bdi></b><span className="text-ink-2"><Dots of={[r.start_date && day(r.start_date, lang), r.number]} /></span></a><span className={r.status === 'confirmed' ? 'text-pos' : 'text-ink-2'}>{said[r.status] ?? r.status}</span></li>)}</ul></section>}
  </div></Frame>;
}
