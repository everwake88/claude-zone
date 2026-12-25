import Link from 'next/link';
import { Plus } from 'lucide-react';
import { me } from '@/lib/auth';
import { arCount, day, daysTo, dots, money, people, range } from '@/lib/format';
import { toneFor, tripTitle, w } from '@/lib/words';
import { Empty, PageHead, Pill, Seg } from '@/components/ui';
import { RowLink } from '@/components/client';
import { TripLegend, TripLine, type Stop } from '@/components/Trip';

export const metadata = { title: 'Bookings' };
const VIEWS: Record<string, string> = { open: `b.status in ('requested', 'confirming', 'awaiting_payment')`, coming: `b.status in ('confirmed', 'documents_issued') and b.end_date >= current_date`, away: `b.status = 'travelling' or (b.status in ('confirmed', 'documents_issued') and current_date between b.start_date and b.end_date)`, done: `b.status = 'completed'`, cancelled: `b.status = 'cancelled'`, all: 'true' };
export default async function Page({ searchParams }: { searchParams: Promise<{ v?: string; q?: string }> }) {
  const m = await me('bookings'); const { t, lang } = m; const sp = await searchParams; const v = VIEWS[sp.v ?? ''] ? sp.v! : 'open'; const q = (sp.q ?? '').trim();
  const { rows, n } = await m.db(async (d) => ({
    rows: await d.q<{ id: string; number: string; title: string; status: string; start_date: string; end_date: string; customer: string; people: number; money: { total: number; balance: number; currency: string; profit: number }; stops: Stop[] | null; owner: string | null; missing: number; today: string }>(
      `select b.id, b.number, b.title, b.status, b.start_date, b.end_date, c.name as customer, b.adults + cardinality(b.child_ages) as people, travel.booking_money(b.id) as money, (select name from travel.users where id = b.assigned_to) as owner, travel.today(b.agency_id) as today, coalesce((travel.doc_checklist(b.id) ->> 'missing')::int, 0) as missing,
              (select jsonb_agg(jsonb_build_object('kind', i.kind, 'status', i.status, 'title', i.title) order by i.start_date nulls last, array_position('{flight,transfer,hotel}'::text[], i.kind) nulls last, i.position) from travel.booking_items i where i.booking_id = b.id) as stops
         from travel.bookings b join travel.customers c on c.id = b.customer_id where (${VIEWS[v]}) and ($1 = '' or b.number ilike '%' || $1 || '%' or travel.norm(b.title || ' ' || c.name) like '%' || travel.norm($1) || '%') order by ${['done', 'cancelled', 'all'].includes(v) ? 'b.start_date desc' : 'b.start_date'} limit 200`, [q]),
    n: await d.one<Record<string, number>>(`select ${Object.entries(VIEWS).map(([k, x]) => `count(*) filter (where ${x})::int as ${k}`).join(', ')}, count(*) filter (where status = 'requested')::int as ask, count(*) filter (where status = 'awaiting_payment')::int as pay from travel.bookings b`) }));
  const views: [string, string][] = [['open', t('Not confirmed yet', 'لم تتأكد بعد')], ['coming', t('Coming trips', 'رحلات قادمة')], ['away', t('Travelling now', 'مسافرون الآن')], ['done', t('Completed', 'انتهت')], ['cancelled', t('Cancelled', 'ملغية')], ['all', t('All', 'الكل')]];
  return (<>
    <PageHead title={t('Bookings', 'الحجوزات')} sub={[n!.ask > 0 && t(`${n!.ask} to send to suppliers`, `${n!.ask} بانتظار إرسالها للموردين`), n!.pay > 0 && t(`${n!.pay} waiting for the customer’s payment`, `${n!.pay} بانتظار دفع العميل`)].filter(Boolean).join(t(', ', '، ')) || t('Nothing is waiting for you here.', 'لا شيء بانتظارك هنا.')}>{m.can('sales') && <Link className="btn" href="/offers/new"><Plus />{t('Start with an offer', 'ابدأ بعرض')}</Link>}</PageHead>
    <div className="flex flex-wrap items-center justify-between gap-3 mb-4"><Seg now={v} items={views.map(([key, label]) => ({ key, label, href: `/bookings?v=${key}`, n: ['open', 'away'].includes(key) ? n![key] : undefined }))} /><TripLegend t={t} /></div>
    {rows.length ? <div className="card scroll-x"><table className="tbl"><thead><tr><th>{t('Booking', 'الحجز')}</th><th>{t('Travel', 'السفر')}</th><th>{t('Services', 'الخدمات')}</th><th>{t('Status', 'الحالة')}</th><th className="n">{t('Total', 'الإجمالي')}</th><th className="n">{t('Still to pay', 'المتبقي')}</th><th>{t('Who', 'المسؤول')}</th></tr></thead>
      <tbody>{rows.map((b) => { const left = daysTo(b.start_date, b.today); return <RowLink key={b.id} href={`/bookings/${b.id}`}><td className="min-w-[210px]"><Link href={`/bookings/${b.id}`} className="font-medium"><bdi>{b.customer}</bdi></Link><span className="sub">{dots([b.number, tripTitle(b.title, t, lang)])}</span></td><td className="whitespace-nowrap">{range(b.start_date, b.end_date, lang)}<span className="sub">{dots([people(b.people, lang), left > 0 && left < 60 && ['open', 'coming'].includes(v) && t(left === 1 ? 'tomorrow' : `in ${left} days`, left === 1 ? 'غداً' : `بعد ${arCount(left, 'يوم', 'يومين', 'أيام', 'يوماً')}`)])}</span></td>
        <td><TripLine stops={b.stops ?? []} t={t} max={7} /></td><td><Pill tone={toneFor('BOOKING', b.status)}>{w('BOOKING', b.status, t)}</Pill>{b.missing > 0 && b.status !== 'cancelled' && b.status !== 'completed' && <span className="sub">{t(`${b.missing} documents missing`, `ينقصه ${arCount(b.missing, 'مستند', 'مستندان', 'مستندات', 'مستنداً')}`)}</span>}</td>
        <td className="n font-medium">{money(b.money.total, b.money.currency)}</td><td className="n">{b.status === 'cancelled' ? '—' : b.money.balance > 0 ? money(b.money.balance) : <span className="text-pos">{t('Paid', 'مدفوع')}</span>}</td><td>{b.owner ?? '—'}</td></RowLink>; })}</tbody></table></div>
      : <div className="card"><Empty title={v === 'open' ? t('Every booking is confirmed', 'كل الحجوزات مؤكدة') : t('No bookings here', 'لا حجوزات هنا')}>{t('A booking opens when a customer accepts an offer, on its page or by telling you.', 'يُفتح الحجز عندما يوافق العميل على عرض، من صفحته أو بإبلاغك.')}</Empty></div>}
  </>);
}
