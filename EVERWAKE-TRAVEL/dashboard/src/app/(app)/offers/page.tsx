import Link from 'next/link';
import { Plus } from 'lucide-react';
import { me } from '@/lib/auth';
import { ago, arCount, money, range } from '@/lib/format';
import { opts, toneFor, tripTitle, w } from '@/lib/words';
import { Empty, PageHead, Pill, Seg } from '@/components/ui';
import { RowLink } from '@/components/client';
import { salesTabs } from '@/components/SalesTabs';

export const metadata = { title: 'Offers' };
export default async function Page({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const m = await me('sales'); const { t, lang } = m; const s = (await searchParams).s ?? 'open';
  const { rows, sum } = await m.db(async (d) => ({
    rows: await d.q<{ id: string; number: string; version: number; customer: string; title: string; status: string; total: number; cost: number; currency: string; views: number; viewed_at: string | null; valid_until: string; start_date: string; end_date: string; by: string | null; created_by: string; created_at: string }>(
      `select q.id, q.number, q.version, c.name as customer, q.title, case when q.status in ('sent', 'viewed', 'draft') and q.valid_until < now() then 'expired' else q.status end as status, q.total, q.cost, q.currency, q.views, q.viewed_at, q.valid_until, q.start_date, q.end_date, q.created_by, q.created_at, (select name from travel.users where id = q.user_id) as by
         from travel.quotes q join travel.customers c on c.id = q.customer_id where ${s === 'open' ? `q.status in ('draft', 'sent', 'viewed') and q.valid_until >= now()` : s === 'all' ? `q.status <> 'replaced'` : s === 'expired' ? `(q.status = 'expired' or q.status in ('draft', 'sent', 'viewed') and q.valid_until < now())` : 'q.status = $1'} and ($1::text is not null) order by q.created_at desc limit 200`, [s]),
    sum: await d.one<{ n: number; seen: number; soon: number }>(`select count(*)::int as n, count(*) filter (where status = 'viewed')::int as seen, count(*) filter (where valid_until < now() + interval '24 hours')::int as soon from travel.quotes where status in ('sent', 'viewed') and valid_until >= now()`) }));
  return (<>
    <PageHead title={t('Leads and offers', 'الطلبات والعروض')} sub={sum!.n ? t(`${sum!.n} offers are with customers; ${sum!.seen} opened, ${sum!.soon} expire within a day.`, `${arCount(sum!.n, 'عرض واحد مع عميل', 'عرضان مع العملاء', 'عروض مع العملاء', 'عرضاً مع العملاء')}، فُتح منها ${sum!.seen}، وينتهي ${sum!.soon} خلال يوم.`) : t('No offers are with customers right now.', 'لا توجد عروض مع العملاء الآن.')}><Link className="btn primary" href="/offers/new"><Plus />{t('Build an offer', 'جهّز عرضاً')}</Link></PageHead>
    {salesTabs(m, 'offers')}
    <div className="mb-4"><Seg now={s} items={[{ key: 'open', href: '/offers', label: t('Open', 'مفتوحة') }, ...opts('QUOTE', t).filter(([k]) => ['accepted', 'declined', 'expired'].includes(k)).map(([k, l]) => ({ key: k, href: `/offers?s=${k}`, label: l })), { key: 'all', href: '/offers?s=all', label: t('All', 'الكل') }]} /></div>
    {rows.length ? <div className="card scroll-x"><table className="tbl"><thead><tr><th>{t('Offer', 'العرض')}</th><th>{t('Customer and trip', 'العميل والرحلة')}</th><th>{t('Status', 'الحالة')}</th><th>{t('Travel', 'السفر')}</th><th className="n">{t('Price', 'السعر')}</th>{m.can('profit') && <th className="n">{t('Margin', 'الهامش')}</th>}<th>{t('Made by', 'أعده')}</th></tr></thead>
      <tbody>{rows.map((q) => <RowLink key={q.id} href={`/offers/${q.id}`}><td className="whitespace-nowrap"><Link href={`/offers/${q.id}`} className="font-medium">{q.number}</Link>{q.version > 1 && <span className="sub">{t(`version ${q.version}`, `النسخة ${q.version}`)}</span>}</td><td className="min-w-[200px]"><bdi className="font-medium">{q.customer}</bdi><span className="sub"><bdi>{tripTitle(q.title, t, lang)}</bdi></span></td>
        <td><Pill tone={toneFor('QUOTE', q.status)}>{w('QUOTE', q.status, t)}</Pill>{q.views > 0 && <span className="sub">{t(`opened ${q.views}×, ${ago(q.viewed_at, lang)}`, `فُتح ${q.views} مرات، ${ago(q.viewed_at, lang)}`)}</span>}</td><td className="whitespace-nowrap">{range(q.start_date, q.end_date, lang)}</td><td className="n font-medium"><bdi>{money(q.total, q.currency)}</bdi></td>{m.can('profit') && <td className="n">{q.total > 0 ? `${Math.round(((q.total - q.cost) / q.total) * 100)}%` : '—'}</td>}<td>{q.created_by === 'agent' ? t('AI agent', 'المساعد') : q.by ?? '—'}<span className="sub">{ago(q.created_at, lang)}</span></td></RowLink>)}</tbody></table></div>
      : <div className="card"><Empty title={t('No offers here', 'لا عروض هنا')} action={<Link className="btn" href="/offers/new">{t('Build an offer', 'جهّز عرضاً')}</Link>}>{t('An offer freezes its prices and gets its own page with your name on it. The customer can accept it there.', 'العرض يثبّت أسعاره وله صفحة خاصة باسم وكالتك، ويمكن للعميل الموافقة عليه منها.')}</Empty></div>}
  </>);
}
