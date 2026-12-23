import Link from 'next/link';
import { me } from '@/lib/auth';
import { ago, arCount, clock, day, daysTo, money, num, people, pct } from '@/lib/format';
import { toneFor, tripTitle, w, titleText } from '@/lib/words';
import { Avatar, Card, Empty, Fig, PageHead, Pill, type Tone } from '@/components/ui';
import { Columns } from '@/components/charts';
import { TripLegend, TripLine, type Stop } from '@/components/Trip';
import { LiveRefresh } from '@/components/LiveRefresh';

type Overview = { currency: string; today: string; to_collect: number; month_sales: number; month_profit: number; last_month_sales: number; today_messages: number; today_leads: number; today_offers: number; today_bookings: number; today_received: number; suppliers_waiting: number; travelling_now: number; travellers_now: number;
  departures: { id: string; number: string; title: string; customer: string; start_date: string; status: string; people: number; balance: number; currency: string; documents_missing: number }[];
  hot_leads: { id: string; customer: string; customer_id: string; title: string; stage: string; score: number; reasons: string[]; conversation_id: string | null; budget: number | null; budget_currency: string | null }[];
  sales_days: { day: string; sales: number; bookings: number }[] };
type Need = { kind: string; id: string; title: string; detail: string; at: string; href: string; weight: number };

export const metadata = { title: 'Today' };
export default async function Page({ searchParams }: { searchParams: Promise<{ no?: string }> }) {
  const m = await me(); const { t, lang, can } = m; const { no } = await searchParams;
  const { o, needs, total, stops } = await m.db(async (d) => {
    const ov = await d.val<Overview>('select travel.overview($1)', [m.agency.id]);
    // everything that is waiting for a person, oldest promise first
    const rows = await d.q<Need & { n: number }>(
      `with x as (
         select 'chat' as kind, v.id::text, c.name as title, case when v.attention is not null then v.attention else 'reply' end as detail, coalesce(v.last_inbound_at, v.created_at) as at, '/inbox?c=' || v.id as href, 1 as weight
           from travel.conversations v join travel.customers c on c.id = v.customer_id where $1 and v.status <> 'closed' and (v.attention is not null or (v.mode = 'human' and v.last_inbound_at > coalesce(v.last_outbound_at, '-infinity')))
         union all select 'pay', p.id::text, c.name, trim(to_char(p.amount, 'FM999,999,990.##'), '.') || ' ' || p.currency || ' · ' || coalesce(b.number, ''), p.created_at, '/payments?tab=check', 2 from travel.payments p join travel.customers c on c.id = p.customer_id left join travel.bookings b on b.id = p.booking_id where $2 and p.status = 'to_check'
         union all select 'booking', b.id::text, c.name, b.title || ' · ' || b.number, b.created_at, '/bookings/' || b.id, 2 from travel.bookings b join travel.customers c on c.id = b.customer_id where $3 and b.status = 'requested'
         union all select 'declined', i.id::text, i.title, b.number || ' · ' || c.name, coalesce(i.confirmed_at, b.updated_at), '/bookings/' || b.id, 2 from travel.booking_items i join travel.bookings b on b.id = i.booking_id join travel.customers c on c.id = b.customer_id where $3 and i.status = 'declined' and b.status not in ('cancelled', 'completed')
         union all select 'doc', d.id::text, coalesce(c.name, ''), d.kind, d.created_at, '/documents', 3 from travel.documents d left join travel.customers c on c.id = d.customer_id where $4 and d.status = 'received' and d.direction = 'in'
         union all select 'special', s.id::text, c.name, s.request, s.created_at, '/requests', 3 from travel.special_requests s join travel.customers c on c.id = s.customer_id where $3 and s.status = 'new' and s.booking_id is not null
         union all select 'task', k.id::text, k.title, '', coalesce(k.due_at, k.created_at), '/tasks', 3 from travel.tasks k where k.status = 'open' and k.due_at < now() and (k.assignee_id = $5 or k.assignee_id is null) and k.kind in ('follow_up', 'other', 'supplier_confirmation')
       ) select *, count(*) over ()::int as n from x order by weight, at limit 7`, [can('inbox'), can('payments'), can('bookings'), can('documents'), m.uid]);
    const st = await d.q<{ id: string; stops: Stop[] }>(`select booking_id as id, jsonb_agg(jsonb_build_object('kind', kind, 'status', status, 'title', title) order by start_date nulls last, array_position('{flight,transfer,hotel}'::text[], kind) nulls last, position) as stops from travel.booking_items where booking_id = any ($1::uuid[]) group by 1`, [ov.departures.map((x) => x.id)]);
    return { o: ov, needs: rows, total: rows[0]?.n ?? 0, stops: new Map(st.map((x) => [x.id, x.stops])) };
  });
  const cur = o.currency, diff = o.last_month_sales > 0 ? Math.round(((o.month_sales - o.last_month_sales) / o.last_month_sales) * 100) : null;
  const label: Record<string, [string, string, Tone]> = { chat: [t('Chat', 'محادثة'), t('Reply', 'رد'), 'sign'], pay: [t('Payment', 'دفعة'), t('Check', 'راجع'), 'sign'], booking: [t('New booking', 'حجز جديد'), t('Check', 'راجع'), 'lagoon'], declined: [t('Refused', 'مرفوض'), t('Replace', 'ابحث عن بديل'), 'neg'], doc: [t('Document', 'مستند'), t('Check', 'راجع'), ''], special: [t('Request', 'طلب خاص'), t('Arrange', 'رتّب'), ''], task: [t('Late task', 'مهمة متأخرة'), t('Open', 'افتح'), 'sign'] };
  const detail = (n: Need) => (n.kind === 'chat' ? w('ATTENTION', n.detail, t) : n.kind === 'doc' ? w('DOC', n.detail, t) : n.detail);
  const finding = total
    ? t(`${total} ${total === 1 ? 'thing is' : 'things are'} waiting for a person${o.suppliers_waiting ? `, and ${o.suppliers_waiting} supplier ${o.suppliers_waiting === 1 ? 'request has' : 'requests have'} no answer yet` : ''}.`, `${arCount(total, 'أمر واحد ينتظر', 'أمران ينتظران', 'أمور تنتظر', 'أمراً ينتظر')} موظفاً${o.suppliers_waiting ? `، و${arCount(o.suppliers_waiting, 'طلب واحد لمورد', 'طلبان لموردين', 'طلبات لموردين', 'طلباً لموردين')} بلا رد بعد` : ''}.`)
    : t('Nobody is waiting. The agent is handling the chats.', 'لا أحد ينتظر. المساعد يتولى المحادثات.');

  return (<>
    <PageHead title={day(o.today, lang, { week: true })} sub={finding}>
      <LiveRefresh stamp={Date.now()} label={t('Live', 'مباشر')} />
      {can('sales') && <Link className="btn primary" href="/offers/new">{t('Build an offer', 'جهّز عرضاً')}</Link>}
    </PageHead>
    {no && <p className="note sign mb-4">{t('Your role does not open that page. The owner can change this in Team and permissions.', 'صلاحياتك لا تفتح تلك الصفحة. يمكن للمالك تغيير ذلك من الفريق والصلاحيات.')}</p>}

    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]">
      <Card title={t('Needs a person', 'يحتاج إلى موظف')} pad={false} action={total > 7 ? <span className="text-[13px] text-muted">{t(`Showing 7 of ${total}`, `أول 7 من ${total}`)}</span> : undefined}>
        {needs.length ? <ul>{needs.map((n) => { const [tag, act, tone] = label[n.kind]; return (
          <li key={n.kind + n.id} className="border-t border-line"><Link href={n.href} className="row-link flex items-center gap-3 px-4 py-[9px]">
            <span className="w-[86px] flex-none"><Pill tone={tone}>{tag}</Pill></span>
            <span className="min-w-0 flex-1"><span className="block truncate font-medium"><bdi>{titleText(n.title, lang)}</bdi></span><span className="sub truncate"><bdi>{detail(n)}</bdi></span></span>
            <span className="text-[12.5px] text-muted flex-none hidden sm:block">{ago(n.at, lang)}</span><span className="btn sm flex-none">{act}</span></Link></li>); })}</ul>
          : <Empty title={t('All clear', 'لا شيء معلق')}>{t('New chats that need a person, transfers and documents to check appear here first.', 'المحادثات التي تحتاج موظفاً والتحويلات والمستندات تظهر هنا أولاً.')}</Empty>}
      </Card>

      <Card>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 mb-4">
          <Fig big label={t('Sales this month', 'مبيعات هذا الشهر')} value={<bdi>{money(Math.round(o.month_sales), cur)}</bdi>} sub={diff == null ? t('No sales in the same days of last month', 'لا مبيعات في نفس أيام الشهر الماضي') : <><span className={diff < 0 ? 'text-neg' : 'text-pos'}>{diff > 0 ? '+' : ''}{diff}%</span> {t('against the same days last month', 'مقارنة بنفس الأيام من الشهر الماضي')}</>} />
          <div className="flex gap-7">{can('profit') && <Fig label={t('Profit', 'الربح')} value={<bdi>{money(Math.round(o.month_profit))}</bdi>} sub={pct(o.month_profit, o.month_sales)} />}<Fig label={t('Still to collect', 'باقي للتحصيل')} value={<bdi>{money(Math.round(o.to_collect))}</bdi>} sub={cur} /></div>
        </div>
        <Columns caption={t('Sales by day, last 30 days', 'المبيعات اليومية، آخر 30 يوماً')} unit={cur} height={132} bars={o.sales_days.map((x) => ({ key: x.day, label: day(x.day, lang), full: `${day(x.day, lang, { week: true })} · ${t(`${x.bookings} booked`, `${x.bookings} حجز`)}`, value: x.sales }))} />
      </Card>
    </div>

    <Card className="mt-4" title={t('Leaving in the next 14 days', 'المسافرون خلال 14 يوماً')} pad={false} action={<TripLegend t={t} />}>
      {o.departures.length ? <div className="scroll-x"><table className="tbl"><thead><tr><th>{t('Leaves', 'السفر')}</th><th>{t('Customer and trip', 'العميل والرحلة')}</th><th className="min-w-[190px]">{t('Services', 'الخدمات')}</th><th>{t('Documents', 'المستندات')}</th><th className="n">{t('Still to pay', 'الباقي')}</th></tr></thead>
        <tbody>{o.departures.map((b) => { const left = daysTo(b.start_date, o.today); return (
          <tr key={b.id} className="row-link"><td className="whitespace-nowrap"><span className="font-medium">{day(b.start_date, lang, { week: true })}</span><span className="sub">{left <= 0 ? t('today', 'اليوم') : left === 1 ? t('tomorrow', 'غداً') : t(`in ${left} days`, `بعد ${arCount(left, 'يوم', 'يومين', 'أيام', 'يوماً')}`)}</span></td>
            <td className="min-w-[200px]"><Link href={`/bookings/${b.id}`} className="font-medium"><bdi>{b.customer}</bdi></Link><span className="sub"><bdi>{tripTitle(b.title, t, lang)}</bdi> · {people(b.people, lang)}</span></td>
            <td><TripLine t={t} stops={stops.get(b.id) ?? []} /></td>
            <td>{b.documents_missing > 0 ? <Pill tone="sign">{t(`${b.documents_missing} missing`, `ينقص ${b.documents_missing}`)}</Pill> : <span className="text-muted">{t('Complete', 'مكتملة')}</span>}</td>
            <td className="n">{b.balance > 0 ? <bdi className="font-medium">{money(b.balance, b.currency)}</bdi> : <span className="text-muted">{t('Paid', 'مدفوع')}</span>}</td></tr>); })}</tbody></table></div>
        : <Empty title={t('Nobody leaves in the next two weeks', 'لا أحد يسافر خلال أسبوعين')}>{t('Confirmed trips show here with what is still missing for each.', 'تظهر هنا الرحلات المؤكدة وما ينقص كلاً منها.')}</Empty>}
    </Card>

    <div className="grid gap-4 mt-4 xl:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]">
      {can('sales') && <Card title={t('Closest to booking', 'الأقرب للحجز')} pad={false} action={<Link className="link text-[13px]" href="/leads">{t('All leads', 'كل الطلبات')}</Link>}>
        {o.hot_leads.length ? <ul>{o.hot_leads.map((l) => (
          <li key={l.id} className="border-t border-line"><Link href={l.conversation_id ? `/inbox?c=${l.conversation_id}` : `/customers/${l.customer_id}`} className="row-link flex items-center gap-3 px-4 py-2.5"><Avatar id={l.customer_id} name={l.customer} />
            <span className="min-w-0 flex-1"><span className="flex items-center gap-2"><bdi className="font-medium truncate">{l.customer}</bdi><Pill tone={toneFor('STAGE', l.stage)}>{w('STAGE', l.stage, t)}</Pill></span><span className="sub truncate"><bdi>{tripTitle(l.title, t, lang)}</bdi> · {l.reasons.slice(0, 3).map((r) => w('REASON', r, t)).join(t(', ', '، '))}</span></span>
            <span className="text-end flex-none"><span className="block font-medium">{l.score}<span className="text-muted font-normal text-[12px]">/100</span></span>{l.budget ? <bdi className="sub">{money(l.budget, l.budget_currency)}</bdi> : null}</span></Link></li>))}</ul>
          : <Empty title={t('No warm leads right now', 'لا طلبات قريبة من الحجز الآن')}>{t('Customers who opened their offer or said they are ready show here.', 'من فتح العرض أو قال إنه جاهز يظهر هنا.')}</Empty>}
      </Card>}
      <Card title={t('So far today', 'حتى الآن اليوم')} action={<span className="text-[12.5px] text-muted">{t('at', 'الساعة')} {clock(new Date(), lang, m.agency.timezone)}</span>}>
        <dl className="kv [&_dd]:font-medium">
          <dt>{t('Messages from customers', 'رسائل من العملاء')}</dt><dd>{num(o.today_messages)}</dd><dt>{t('New trip requests', 'طلبات رحلات جديدة')}</dt><dd>{num(o.today_leads)}</dd><dt>{t('Offers sent', 'عروض أُرسلت')}</dt><dd>{num(o.today_offers)}</dd><dt>{t('Bookings made', 'حجوزات تمت')}</dt><dd>{num(o.today_bookings)}</dd>
          <dt>{t('Money received', 'مبالغ استُلمت')}</dt><dd><bdi>{money(o.today_received, cur)}</bdi></dd><dt>{t('Travelling now', 'مسافرون الآن')}</dt><dd>{num(o.travellers_now)}</dd>
        </dl>
      </Card>
    </div>
  </>);
}
