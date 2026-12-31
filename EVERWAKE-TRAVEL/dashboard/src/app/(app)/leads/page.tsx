import Link from 'next/link';
import { Plus } from 'lucide-react';
import { me } from '@/lib/auth';
import { dots, ago, arCount, day, money, people } from '@/lib/format';
import { opts, toneFor, tripTitle, w } from '@/lib/words';
import { moveLead, saveLead } from '@/actions/sales';
import { Area, Empty, In, PageHead, Pill, Sel } from '@/components/ui';
import { Drawer, Form, RowLink, Submit } from '@/components/client';
import { salesTabs } from '@/components/SalesTabs';
import { Board, type LeadCard } from '@/components/Board';
import { CustomerPicker } from '@/components/CustomerPicker';

type Lead = Record<string, any> & { id: string; customer: string; customer_id: string; conversation_id: string | null };
const OPEN = ['new', 'collecting', 'options', 'quoted', 'negotiating'];
export const metadata = { title: 'Leads' };
export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string; lead?: string; new?: string; stage?: string; customer?: string }> }) {
  const m = await me('sales'); const { t, lang } = m; const sp = await searchParams; const list = sp.view === 'list'; const stage = [...OPEN, 'won', 'lost'].includes(sp.stage ?? '') ? sp.stage! : '';
  const { cards, one, team, cust, sum } = await m.db(async (d) => ({
    cards: await d.q<LeadCard & { reasons: string[]; source: string; lost_reason: string | null }>(
      `select l.id, coalesce(nullif(c.name, ''), c.phone, '') as customer, l.title, l.stage, l.score, l.score_reasons as reasons, l.source, l.lost_reason, l.start_date, l.budget, l.budget_currency, coalesce(l.adults, 0) + cardinality(l.child_ages) as people, (select name from travel.users where id = l.assigned_to) as assignee, l.updated_at as at, case when l.next_step_at::date <= current_date + 1 then l.next_step else '' end as next_step
         from travel.leads l join travel.customers c on c.id = l.customer_id where ${list ? `($1 = '' or l.stage = $1)` : `$1 = $1 and l.stage = any ('{${OPEN.join(',')}}')`} order by ${list ? 'l.updated_at desc' : 'l.score desc, l.updated_at desc'} limit 300`, [stage]),
    one: sp.lead ? await d.one<Lead>(`select l.*, c.name as customer, c.phone from travel.leads l join travel.customers c on c.id = l.customer_id where l.id = $1`, [sp.lead]) : null,
    team: await d.q<{ id: string; name: string }>(`select u.id, coalesce(nullif(u.name, ''), u.username) as name from travel.agency_members x join travel.users u on u.id = x.user_id where x.active and u.active order by 2`),
    cust: sp.customer ? await d.one<{ id: string; title: string; sub: string }>(`select id, name as title, coalesce(phone, '') as sub from travel.customers where id = $1`, [sp.customer]) : null,
    sum: await d.one<{ n: number; hot: number }>(`select count(*)::int as n, count(*) filter (where score >= 60)::int as hot from travel.leads where stage not in ('won', 'lost')`) }));
  const back = list ? `/leads?view=list${stage ? `&stage=${stage}` : ''}` : '/leads';
  const form = (l: Lead | null) => (
    <Form action={saveLead} closeTo={back}>
      {l ? <input type="hidden" name="id" value={l.id} /> : <CustomerPicker value={cust} />}
      <div className="grid grid-cols-2 gap-3">
        <Sel name="trip_type" label={t('Kind of trip', 'نوع الرحلة')} defaultValue={l?.trip_type ?? ''} none={t('Not known', 'غير معروف')} options={opts('TRIP', t)} /><In name="destination" label={t('Where to', 'الوجهة')} defaultValue={l?.destination} dir="auto" />
        <In name="start_date" type="date" label={t('Travel date', 'تاريخ السفر')} defaultValue={l?.start_date ?? ''} /><In name="date_note" label={t('If not fixed', 'لو غير محدد')} defaultValue={l?.date_note} placeholder={t('mid December', 'منتصف ديسمبر')} dir="auto" />
        <In name="nights" type="number" min={1} max={120} label={t('Nights', 'الليالي')} defaultValue={l?.nights ?? ''} /><In name="origin" label={t('Leaving from', 'مدينة المغادرة')} defaultValue={l?.origin} dir="auto" />
        <In name="adults" type="number" min={0} label={t('Adults', 'بالغون')} defaultValue={l?.adults ?? ''} /><In name="child_ages" label={t('Children’s ages', 'أعمار الأطفال')} placeholder="4, 9" className="ltr" defaultValue={(l?.child_ages ?? []).join(', ')} />
        <In name="budget" type="number" step="any" label={t('Budget', 'الميزانية')} defaultValue={l?.budget ?? ''} /><In name="budget_currency" label={t('Currency', 'العملة')} maxLength={3} defaultValue={l?.budget_currency ?? m.agency.quote_currency} className="ltr" />
        <In name="needs" wrap="col-span-2" label={t('Needs, separated by commas', 'احتياجات، افصل بينها بفاصلة')} defaultValue={(l?.needs ?? []).join(', ')} dir="auto" />
        <Sel name="assigned_to" label={t('Who follows it', 'المسؤول')} defaultValue={l?.assigned_to ?? m.uid} none={t('Nobody', 'لا أحد')} options={team.map((u) => [u.id, u.name] as const)} /><In name="next_step_at" type="date" label={t('Next step on', 'موعد الخطوة القادمة')} defaultValue={l?.next_step_at ? new Date(l.next_step_at).toISOString().slice(0, 10) : ''} />
        <In name="next_step" wrap="col-span-2" label={t('Next step', 'الخطوة القادمة')} defaultValue={l?.next_step} dir="auto" placeholder={t('Call about the villa', 'اتصال بخصوص الفيلا')} /><input type="hidden" name="rooms" value={l?.rooms ?? ''} /></div>
      <Area name="notes" label={t('Notes', 'ملاحظات')} defaultValue={l?.notes} dir="auto" />
      <div className="form-foot"><Submit>{l ? t('Save', 'حفظ') : t('Add the request', 'إضافة الطلب')}</Submit>{l && <Link className="btn" href={`/offers/new?lead=${l.id}`}>{t('Build an offer', 'جهّز عرضاً')}</Link>}{l?.conversation_id && <Link className="btn" href={`/inbox?c=${l.conversation_id}`}>{t('Open the chat', 'فتح المحادثة')}</Link>}</div>
    </Form>);
  return (<>
    <PageHead title={t('Leads and offers', 'الطلبات والعروض')} sub={t(`${sum!.n} open, ${sum!.hot} of them close to booking.`, `${arCount(sum!.n, 'طلب مفتوح', 'طلبان مفتوحان', 'طلبات مفتوحة', 'طلباً مفتوحاً')}، منها ${sum!.hot} قريبة من الحجز.`)}><Link className="btn primary" href={`${back}${back.includes('?') ? '&' : '?'}new=1`} scroll={false}><Plus />{t('New request', 'طلب جديد')}</Link></PageHead>
    {salesTabs(m, list ? 'list' : 'board')}
    {list ? <>
      <div className="seg mb-4"><Link href="/leads?view=list" aria-current={!stage ? 'page' : undefined}>{t('All', 'الكل')}</Link>{[...OPEN, 'won', 'lost'].map((s) => <Link key={s} href={`/leads?view=list&stage=${s}`} aria-current={stage === s ? 'page' : undefined}>{w('STAGE', s, t)}</Link>)}</div>
      {cards.length ? <div className="card scroll-x"><table className="tbl"><thead><tr><th>{t('Customer', 'العميل')}</th><th>{t('Trip', 'الرحلة')}</th><th>{t('Stage', 'المرحلة')}</th><th className="n">{t('Score', 'التقييم')}</th><th className="n">{t('Budget', 'الميزانية')}</th><th>{t('Who', 'المسؤول')}</th><th>{t('Changed', 'آخر تغيير')}</th></tr></thead>
        <tbody>{cards.map((c) => <RowLink key={c.id} href={`${back}&lead=${c.id}`}><td className="font-medium"><Link href={`${back}&lead=${c.id}`} scroll={false}><bdi>{c.customer}</bdi></Link></td><td className="min-w-[200px]"><bdi>{tripTitle(c.title, t, lang) || '—'}</bdi><span className="sub">{dots([c.start_date && day(c.start_date, lang), c.people > 0 && people(c.people, lang), w('CHANNEL', c.source, t)])}</span></td><td><Pill tone={toneFor('STAGE', c.stage)}>{w('STAGE', c.stage, t)}</Pill>{c.stage === 'lost' && <span className="sub">{w('LOST', c.lost_reason, t)}</span>}</td><td className="n" title={c.reasons.map((r) => w('REASON', r, t)).join(t(', ', '، '))}>{c.score}</td><td className="n"><bdi>{c.budget ? money(c.budget, c.budget_currency) : '—'}</bdi></td><td>{c.assignee ?? '—'}</td><td className="whitespace-nowrap text-muted">{ago(c.at, lang)}</td></RowLink>)}</tbody></table></div>
        : <div className="card"><Empty title={t('Nothing at this stage', 'لا طلبات في هذه المرحلة')} /></div>}
    </> : cards.length ? <Board cards={cards} stages={OPEN} hrefBase="/leads?lead=" />
      : <div className="card"><Empty title={t('No open requests', 'لا طلبات مفتوحة')}>{t('When a customer asks about a trip in any chat, the agent writes the request here. You can add one by hand too.', 'عندما يسأل عميل عن رحلة في أي محادثة، يسجل المساعد الطلب هنا. ويمكنك إضافة طلب بنفسك.')}</Empty></div>}
    {sp.new && <Drawer title={t('New trip request', 'طلب رحلة جديد')} closeTo={back}>{form(null)}</Drawer>}
    {one && <Drawer title={<bdi>{one.customer}</bdi>} closeTo={back}>
      <div className="grid gap-3 mb-5"><p className="text-[13.5px]"><b className="font-semibold">{one.score}/100</b> <span className="text-muted">{one.score_reasons?.length ? one.score_reasons.map((r: string) => w('REASON', r, t)).join(t(', ', '، ')) : t('new', 'جديد')}</span></p>
        {one.stage === 'won' ? <Pill tone="pos">{w('STAGE', 'won', t)}</Pill> : <Form action={moveLead} className="flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={one.id} /><Sel wrap="flex-1 min-w-[130px]" name="stage" label={t('Stage', 'المرحلة')} defaultValue={one.stage} options={opts('STAGE', t).filter(([k]) => k !== 'won')} /><Sel wrap="flex-1 min-w-[130px]" name="reason" label={t('If lost, why', 'لو لم يحجز، السبب')} defaultValue={one.lost_reason ?? 'not_said'} options={opts('LOST', t)} /><Submit className="btn">{t('Move', 'نقل')}</Submit></Form>}</div>
      {form(one)}</Drawer>}
  </>);
}
