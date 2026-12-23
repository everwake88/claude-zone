import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Me } from '@/lib/auth';
import type { Db } from '@/lib/db';
import { ago, day, money, people, phoneText, range } from '@/lib/format';
import { toneFor, tripTitle, w } from '@/lib/words';
import { addNote, answerQuestion, saveFact, summarise } from '@/actions/inbox';
import { Do, Form, Submit } from './client';
import { Pill, Tick } from './ui';
import { TripLine, type Stop } from './Trip';

export type Panel = {
  id: string; name: string; phone: string | null; email: string | null; kind: string; nationality: string | null; first_seen_at: string; opted_out: boolean; summary: string; summary_at: string | null; signals: string[];
  lead: { id: string; title: string; stage: string; score: number; score_reasons: string[]; destination: string; origin: string | null; start_date: string | null; date_note: string; nights: number | null; adults: number | null; child_ages: number[]; rooms: number | null; budget: number | null; budget_currency: string | null; needs: string[]; notes: string } | null;
  missing: string[] | null; facts: { key: string; value: string; source: string }[] | null; quotes: { id: string; number: string; title: string; status: string; total: number; currency: string; views: number }[] | null;
  bookings: { id: string; number: string; title: string; status: string; start_date: string; stops: Stop[] | null; balance: number; currency: string }[] | null; questions: { id: number; question: string; created_at: string }[] | null; notes: { id: number; body: string; author: string | null; created_at: string }[] | null;
};
export const loadPanel = (d: Db, conv: string) => d.one<Panel>(
  `select c.id, c.name, c.phone, c.email, c.kind, c.nationality, c.first_seen_at, c.opted_out, v.summary, v.summary_at, v.signals,
          case when l.id is not null then to_jsonb(l) end as lead, case when l.id is not null then to_jsonb(travel.lead_missing(l)) end as missing,
          (select jsonb_agg(jsonb_build_object('key', key, 'value', value, 'source', source) order by array_position('{confirmed,stated,imported,inferred}', source), key) from travel.customer_facts where customer_id = c.id) as facts,
          (select jsonb_agg(x) from (select id, number, title, status, total, currency, views from travel.quotes where customer_id = c.id and status <> 'replaced' order by created_at desc limit 4) x) as quotes,
          (select jsonb_agg(x) from (select b.id, b.number, b.title, b.status, b.start_date, b.currency, (travel.booking_money(b.id) ->> 'balance')::numeric as balance,
              (select jsonb_agg(jsonb_build_object('kind', i.kind, 'status', i.status, 'title', i.title) order by i.start_date nulls last, array_position('{flight,transfer,hotel}'::text[], i.kind) nulls last, i.position) from travel.booking_items i where i.booking_id = b.id) as stops
             from travel.bookings b where b.customer_id = c.id order by b.created_at desc limit 3) x) as bookings,
          (select jsonb_agg(jsonb_build_object('id', id, 'question', question, 'created_at', created_at) order by id) from travel.team_questions where conversation_id = v.id and answer is null) as questions,
          (select jsonb_agg(x) from (select n.id, n.body, n.created_at, (select name from travel.users where id = n.author_id) as author from travel.customer_notes n where n.customer_id = c.id order by n.id desc limit 5) x) as notes
     from travel.conversations v join travel.customers c on c.id = v.customer_id left join travel.leads l on l.id = v.lead_id where v.id = $1`, [conv]);

const Block = ({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) => <section className="px-4 py-3.5 border-t border-line first:border-t-0"><div className="flex items-center justify-between gap-2 mb-2"><h3 className="text-[13.5px] font-semibold">{title}</h3>{action}</div>{children}</section>;
const NEED: Record<string, [string, string]> = { destination: ['destination', 'الوجهة'], dates: ['dates', 'المواعيد'], start_date: ['dates', 'المواعيد'], nights: ['nights', 'عدد الليالي'], adults: ['travellers', 'عدد المسافرين'], child_ages: ['children’s ages', 'أعمار الأطفال'], children_ages: ['children’s ages', 'أعمار الأطفال'], budget: ['budget', 'الميزانية'], origin: ['departure city', 'مدينة المغادرة'] };

export function CustomerPanel({ p, m, conv }: { p: Panel; m: Me; conv: string }) {
  const { t, lang } = m; const l = p.lead;
  const src: Record<string, string> = { confirmed: t('confirmed by the team', 'أكدها الفريق'), stated: t('the customer said', 'ذكرها العميل'), imported: t('imported', 'مستوردة'), inferred: t('a guess', 'استنتاج') };
  return (<>
    <section className="px-4 py-4">
      <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h2 className="text-[16px] font-semibold truncate"><bdi>{p.name || t('No name yet', 'بدون اسم')}</bdi></h2><p className="text-[13px] text-muted ltr text-start"><bdi>{phoneText(p.phone) || p.email}</bdi></p></div><Link className="btn sm" href={`/customers/${p.id}`}>{t('Profile', 'الملف')}</Link></div>
      <div className="flex flex-wrap gap-1.5 mt-2.5"><Pill tone={toneFor('CUSTOMER', p.kind)}>{w('CUSTOMER', p.kind, t)}</Pill>{p.signals.map((s) => <Pill key={s} tone={toneFor('SIGNAL', s)}>{w('SIGNAL', s, t)}</Pill>)}{p.opted_out && <Pill tone="neg">{t('No marketing', 'لا يريد رسائل تسويقية')}</Pill>}</div>
    </section>
    {p.questions?.map((q) => <section key={q.id} className="mx-4 mb-3.5 rounded-[10px] bg-sign-wash p-3"><h3 className="text-[13.5px] font-semibold text-sign-ink">{t('The agent asks the team', 'المساعد يسأل الفريق')}</h3><p className="my-1.5"><bdi>{q.question}</bdi></p>
      <Form action={answerQuestion} className="grid gap-2"><input type="hidden" name="id" value={q.id} /><textarea name="answer" dir="auto" required className="textarea !min-h-[62px]" aria-label={t('Your answer', 'إجابتك')} /><div className="flex items-center justify-between gap-2 flex-wrap"><Tick name="learn" label={t('Remember for next time', 'تذكّرها للمرات القادمة')} /><Submit className="btn primary sm">{t('Answer', 'أجب')}</Submit></div></Form></section>)}
    <Block title={t('Summary', 'الملخص')} action={<Do className="link text-[13px] bg-transparent border-0 p-0 inline-flex gap-1.5 items-center" action={summarise} fields={{ conv }}>{t('Refresh', 'تحديث')}</Do>}>
      <p className="text-[13.5px]">{p.summary ? <bdi>{p.summary}</bdi> : <span className="text-muted">{t('No summary yet. It is written when a chat passes to a person, or when you press Refresh.', 'لا ملخص بعد. يُكتب عند تحويل المحادثة لموظف أو بالضغط على تحديث.')}</span>}</p></Block>
    {l && <Block title={t('What they want', 'ما يريده')} action={<span className="flex items-center gap-2 text-[13px]"><Pill tone={toneFor('STAGE', l.stage)}>{w('STAGE', l.stage, t)}</Pill><b className="font-semibold">{l.score}</b></span>}>
      <dl className="kv">
        <dt>{t('Trip', 'الرحلة')}</dt><dd><bdi>{tripTitle(l.title, t, lang) || '—'}</bdi></dd>
        {(l.start_date || l.date_note) && <><dt>{t('When', 'الموعد')}</dt><dd>{l.start_date ? day(l.start_date, lang) : <bdi>{l.date_note}</bdi>}{l.nights ? ` · ${t(`${l.nights} nights`, `${l.nights} ليالٍ`)}` : ''}</dd></>}
        {l.adults && <><dt>{t('Who', 'المسافرون')}</dt><dd>{people(l.adults + l.child_ages.length, lang)}{l.child_ages.length > 0 && t(`, children ${l.child_ages.join(', ')}`, `، أطفال ${l.child_ages.join('، ')} سنوات`)}</dd></>}
        {l.budget && <><dt>{t('Budget', 'الميزانية')}</dt><dd><bdi>{money(l.budget, l.budget_currency)}</bdi></dd></>}
        {l.needs.length > 0 && <><dt>{t('Needs', 'احتياجات')}</dt><dd><bdi>{l.needs.join(t(', ', '، '))}</bdi></dd></>}
      </dl>
      {!!p.missing?.length && <p className="text-[13px] text-muted mt-2">{t('Still to ask: ', 'لم يُعرف بعد: ')}{p.missing.map((x) => (NEED[x] ? t(...NEED[x]) : x)).join(t(', ', '، '))}</p>}
      {m.can('sales') && <Link className="btn sm mt-3" href={`/offers/new?lead=${l.id}`}>{t('Build an offer', 'جهّز عرضاً')}</Link>}</Block>}
    {!!p.quotes?.length && <Block title={t('Offers', 'العروض')}><ul className="grid gap-1 -mx-2">{p.quotes.map((q) => { const cls = 'flex items-center justify-between gap-2 rounded-lg px-2 py-1.5', body = <><span className="min-w-0"><bdi className="block truncate">{tripTitle(q.title, t, lang)}</bdi><span className="sub">{q.number} · {w('QUOTE', q.status, t)}{q.views > 1 ? ` · ${t(`opened ${q.views} times`, `فُتح ${q.views} مرات`)}` : ''}</span></span><bdi className="font-medium whitespace-nowrap">{money(q.total, q.currency)}</bdi></>; return <li key={q.id}>{m.can('sales') ? <Link href={`/offers/${q.id}`} className={`row-link ${cls}`}>{body}</Link> : <div className={cls}>{body}</div>}</li>; })}</ul></Block>}
    {!!p.bookings?.length && <Block title={t('Bookings', 'الحجوزات')}><ul className="grid gap-1 -mx-2">{p.bookings.map((b) => <li key={b.id}><Link href={`/bookings/${b.id}`} className="row-link block rounded-lg px-2 py-2"><span className="flex justify-between gap-2"><bdi className="truncate">{tripTitle(b.title, t, lang)}</bdi><Pill tone={toneFor('BOOKING', b.status)}>{w('BOOKING', b.status, t)}</Pill></span><span className="sub mb-2">{b.number} · {range(b.start_date, null, lang)}{b.balance > 0 && <> · {t('to pay', 'باقي')} <bdi>{money(b.balance, b.currency)}</bdi></>}</span><TripLine stops={b.stops ?? []} t={t} /></Link></li>)}</ul></Block>}
    <Block title={t('What we know', 'ما نعرفه عنه')}>
      {p.facts?.length ? <ul className="grid gap-1.5 mb-3">{p.facts.map((f) => <li key={f.key} className="flex justify-between gap-3 text-[13.5px]"><span className="min-w-0"><span className="text-muted">{f.key.replaceAll('_', ' ')}: </span><bdi>{f.value}</bdi></span><span className={`text-[12px] flex-none ${f.source === 'inferred' ? 'text-sign-ink' : 'text-muted'}`}>{src[f.source]}</span></li>)}</ul> : <p className="text-[13.5px] text-muted mb-3">{t('Nothing yet. The agent writes down what the customer says.', 'لا شيء بعد. يدوّن المساعد ما يذكره العميل.')}</p>}
      <details><summary className="link text-[13px]">{t('Add or correct a detail', 'أضف أو صحّح معلومة')}</summary><Form action={saveFact} reset className="grid grid-cols-2 gap-2 mt-2"><input type="hidden" name="customer" value={p.id} /><input name="key" className="input" required placeholder={t('e.g. diet', 'مثال: الطعام')} aria-label={t('Detail', 'المعلومة')} /><input name="value" className="input" dir="auto" placeholder={t('e.g. vegetarian', 'مثال: نباتي')} aria-label={t('Value', 'القيمة')} /><Submit className="btn sm col-span-2">{t('Save', 'حفظ')}</Submit></Form></details></Block>
    <Block title={t('Team notes', 'ملاحظات الفريق')}>
      {p.notes?.map((n) => <div key={n.id} className="mb-2.5 text-[13.5px]"><bdi>{n.body}</bdi><span className="sub">{n.author} · {ago(n.created_at, lang)}</span></div>)}
      <Form action={addNote} reset className="grid gap-2"><input type="hidden" name="customer" value={p.id} /><textarea name="body" dir="auto" className="textarea !min-h-[54px]" required aria-label={t('New note', 'ملاحظة جديدة')} placeholder={t('Only the team sees this', 'يراها الفريق فقط')} /><Submit className="btn sm justify-self-start">{t('Save note', 'حفظ الملاحظة')}</Submit></Form></Block>
  </>);
}
