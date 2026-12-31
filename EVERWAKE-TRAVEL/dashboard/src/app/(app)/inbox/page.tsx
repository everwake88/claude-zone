import Link from 'next/link';
import { ArrowLeft, ArrowRight, Bot, FileText, Globe, Hand, Image as Pic, Camera, Mail, MessageCircle, Mic, PanelRight, UserRound } from 'lucide-react';
import { me } from '@/lib/auth';
import { ago, clock, day, phoneText } from '@/lib/format';
import { toneFor, tripTitle, w } from '@/lib/words';
import { assignChat, handBack, retryMessage, setChatStatus, settled, takeOver } from '@/actions/inbox';
import { Avatar, Empty, Pill } from '@/components/ui';
import { AutoSelect, Do, Drawer, Form } from '@/components/client';
import { Composer, Thread } from '@/components/Composer';
import { CustomerPanel, loadPanel } from '@/components/CustomerPanel';
import { LiveRefresh } from '@/components/LiveRefresh';

type Row = { id: string; customer_id: string; name: string; phone: string | null; channel: string; mode: string; attention: string | null; last: string; last_author: string; last_kind: string; at: string; waiting: boolean; assignee: string | null };
type Msg = { id: number; author: string; kind: string; text: string; media: { url?: string; name?: string; file_id?: string } | null; send_error: string | null; staff: string | null; created_at: string; source: string | null; queued: boolean };
const ChannelIcon = ({ kind, className }: { kind: string; className?: string }) => { const I = kind === 'instagram' ? Camera : kind === 'web' ? Globe : kind === 'email' ? Mail : MessageCircle; return <I className={className} aria-hidden="true" />; };

export const metadata = { title: 'Conversations' };
export default async function Page({ searchParams }: { searchParams: Promise<{ c?: string; f?: string; q?: string; panel?: string }> }) {
  const m = await me('inbox'); const { t, lang } = m; const sp = await searchParams; const f = ['need', 'mine', 'ai', 'closed'].includes(sp.f ?? '') ? sp.f! : 'all'; const q = (sp.q ?? '').trim(); const id = /^[0-9a-f-]{36}$/.test(sp.c ?? '') ? sp.c! : null;
  const { rows, n, conv, msgs, panel, team, offers } = await m.db(async (d) => {
    const need = `(v.attention is not null or (v.mode = 'human' and v.last_inbound_at > coalesce(v.last_outbound_at, '-infinity')))`;
    const where = f === 'need' ? `v.status <> 'closed' and ${need}` : f === 'mine' ? `v.status <> 'closed' and (v.assigned_to = $1 or v.human_user_id = $1)` : f === 'ai' ? `v.status <> 'closed' and v.mode = 'ai'` : f === 'closed' ? `v.status = 'closed'` : `v.status <> 'closed'`;
    const list = await d.q<Row>(
      `select v.id, c.id as customer_id, coalesce(nullif(c.name, ''), c.phone, '') as name, c.phone, ch.kind as channel, v.mode, v.attention, ${need} as waiting, coalesce(l.text, '') as last, coalesce(l.author, '') as last_author, coalesce(l.kind, 'text') as last_kind, coalesce(l.created_at, v.created_at) as at, (select name from travel.users where id = v.assigned_to) as assignee
         from travel.conversations v join travel.customers c on c.id = v.customer_id join travel.channels ch on ch.id = v.channel_id
         left join lateral (select text, author, kind, created_at from travel.messages where conversation_id = v.id order by id desc limit 1) l on true
        where ${where} and ($1::uuid is not null) and ($2 = '' or travel.norm(c.name) like '%' || travel.norm($2) || '%' or (regexp_replace($2, '\\D', '', 'g') <> '' and c.phone like '%' || regexp_replace($2, '\\D', '', 'g') || '%') or exists (select 1 from travel.messages x where x.conversation_id = v.id and x.text ilike '%' || $2 || '%'))
        order by coalesce(l.created_at, v.created_at) desc limit 80`, [m.uid, q]);
    const counts = await d.one<{ all: number; need: number; mine: number; ai: number }>(`select count(*)::int as all, count(*) filter (where ${need})::int as need, count(*) filter (where v.assigned_to = $1 or v.human_user_id = $1)::int as mine, count(*) filter (where v.mode = 'ai')::int as ai from travel.conversations v where v.status <> 'closed'`, [m.uid]);
    if (!id) return { rows: list, n: counts, conv: null, msgs: [], panel: null, team: [], offers: [] };
    const cv = await d.one<Row & { status: string; assigned_to: string | null; human: string | null; signals: string[] }>(`select v.id, v.status, v.mode, v.attention, v.assigned_to, v.signals, c.id as customer_id, coalesce(nullif(c.name, ''), c.phone, '') as name, c.phone, ch.kind as channel, (select name from travel.users where id = v.human_user_id) as human from travel.conversations v join travel.customers c on c.id = v.customer_id join travel.channels ch on ch.id = v.channel_id where v.id = $1`, [id]);
    const ms = (await d.q<Msg>(`select m.id, m.author, m.kind, m.text, m.media, m.send_error, m.created_at, m.meta ->> 'source' as source, (select name from travel.users where id = m.user_id) as staff, exists (select 1 from travel.outbox o where o.message_id = m.id and o.status in ('queued', 'sending')) as queued from travel.messages m where conversation_id = $1 order by m.id desc limit 120`, [id])).reverse();
    return { rows: list, n: counts, conv: cv, msgs: ms, panel: cv ? await loadPanel(d, id) : null,
      team: await d.q<{ id: string; name: string }>(`select u.id, coalesce(nullif(u.name, ''), u.username) as name from travel.agency_members x join travel.users u on u.id = x.user_id where x.active and u.active order by 2`),
      offers: await d.q<{ number: string; title: string; url: string }>(`select number, title, travel.link('/q/' || token) as url from travel.quotes where customer_id = $1 and status in ('draft', 'sent', 'viewed') order by created_at desc limit 5`, [cv?.customer_id ?? null]) };
  });
  const href = (o: Record<string, string | null>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries({ f: f === 'all' ? null : f, q: q || null, c: id, ...o })) if (v) p.set(k, v); return `/inbox${p.size ? `?${p}` : ''}`; };
  const Back = lang === 'ar' ? ArrowRight : ArrowLeft; const snips = (m.agency.profile.quick_replies as { label: string; text: string }[] | undefined) ?? [];
  const tabs = [['all', t('All', 'الكل'), n?.all], ['need', t('Need a person', 'تحتاج موظفاً'), n?.need], ['mine', t('Mine', 'محادثاتي'), n?.mine], ['closed', t('Closed', 'مغلقة'), null]] as const;
  const Kind = ({ k }: { k: string }) => (k === 'voice' ? <Mic className="inline w-3.5 h-3.5 me-1 -mt-0.5" aria-label={t('Voice note', 'رسالة صوتية')} /> : k === 'image' ? <Pic className="inline w-3.5 h-3.5 me-1 -mt-0.5" aria-label={t('Picture', 'صورة')} /> : k === 'document' ? <FileText className="inline w-3.5 h-3.5 me-1 -mt-0.5" aria-label={t('File', 'ملف')} /> : null);

  return (
    <div className={`flush grid grid-cols-[minmax(0,1fr)] h-[calc(100dvh-56px-59px)] lg:h-full lg:grid-cols-[316px_minmax(0,1fr)] ${id && conv ? 'xl:grid-cols-[316px_minmax(0,1fr)_330px]' : ''}`}>
      <LiveRefresh stamp={Date.now()} every={6} />
      <section className={`flex-col min-h-0 min-w-0 lg:border-e border-line ${id ? 'hidden lg:flex' : 'flex'}`}>
        <div className="p-3 pb-2 grid gap-2.5"><h1 className="text-[17px] font-semibold px-1">{t('Conversations', 'المحادثات')}</h1>
          <form action="/inbox"><input type="hidden" name="f" value={f} /><input className="input" type="search" name="q" defaultValue={q} placeholder={t('Name, phone or words', 'اسم أو رقم أو كلمة')} aria-label={t('Search conversations', 'بحث في المحادثات')} /></form>
          <div className="seg">{tabs.map(([k, l, c]) => <Link key={k} href={href({ f: k === 'all' ? null : k, c: null })} aria-current={f === k ? 'page' : undefined}>{l}{!!c && <span className="text-muted">{c}</span>}</Link>)}</div></div>
        <ul className="flex-1 min-h-0 overflow-y-auto">
          {rows.map((r) => <li key={r.id} className="border-t border-line"><Link href={href({ c: r.id })} scroll={false} aria-current={r.id === id ? 'page' : undefined} className="row-link flex gap-3 px-4 py-2.5 aria-[current=page]:bg-lagoon-wash">
            <span className="relative self-start mt-0.5"><Avatar id={r.customer_id} name={r.name} size={36} /><span className="absolute -bottom-1 -end-1 grid place-items-center w-[18px] h-[18px] rounded-full bg-white text-muted"><ChannelIcon kind={r.channel} className="w-3 h-3" /></span></span>
            <span className="min-w-0 flex-1"><span className="flex items-baseline justify-between gap-2"><bdi className={`truncate ${r.waiting ? 'font-semibold' : 'font-medium'}`}>{r.name || t('No name yet', 'بدون اسم')}</bdi><span className="text-[12px] text-muted flex-none">{ago(r.at, lang)}</span></span>
              <span className="flex gap-1 text-[13px] text-muted">{(r.last_author === 'agent' || r.last_author === 'staff') && <span className="flex-none">{r.last_author === 'agent' ? t('Agent:', 'المساعد:') : t('Team:', 'الفريق:')}</span>}<span className="min-w-0 flex-1 truncate rtl:text-right" dir="auto"><Kind k={r.last_kind} />{r.last}</span></span>
              {(r.waiting || r.mode === 'human') && <span className="mt-1 flex gap-1.5">{r.waiting && <Pill tone="sign">{w('ATTENTION', r.attention ?? 'reply', t)}</Pill>}{r.mode === 'human' && !r.waiting && <Pill>{r.assignee ?? t('With the team', 'مع الفريق')}</Pill>}</span>}</span></Link></li>)}
          {!rows.length && <li><Empty title={q ? t('Nothing found', 'لا نتائج') : f === 'need' ? t('Nobody is waiting', 'لا أحد ينتظر') : t('No chats here yet', 'لا محادثات هنا بعد')}>{q ? t('Try a phone number or another word.', 'جرّب رقم تليفون أو كلمة أخرى.') : t('Messages from WhatsApp, Instagram, Messenger, the website and email arrive in this list.', 'رسائل واتساب وإنستجرام وماسنجر والموقع والإيميل تصل إلى هذه القائمة.')}</Empty></li>}
        </ul>
      </section>

      {conv && panel ? <>
        <section className="flex flex-col min-h-0 min-w-0">
          <header className="flex items-center gap-2.5 px-3 lg:px-4 py-2.5 border-b border-line">
            <Link href={href({ c: null })} className="icon-btn lg:hidden" aria-label={t('Back to the list', 'رجوع للقائمة')}><Back /></Link>
            <div className="min-w-0 flex-1"><h2 className="font-semibold truncate"><bdi>{conv.name}</bdi></h2><p className="text-[12.5px] text-muted truncate">{w('CHANNEL', conv.channel, t)}{conv.phone && <> · <bdi className="ltr">{phoneText(conv.phone)}</bdi></>}</p></div>
            <Form action={assignChat} className="hidden md:block w-[136px]"><input type="hidden" name="conv" value={conv.id} /><AutoSelect name="user" defaultValue={conv.assigned_to ?? ''} aria-label={t('Assigned to', 'المسؤول')} className="!min-h-[32px] text-[13px]"><option value="">{t('Nobody', 'بلا مسؤول')}</option>{team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</AutoSelect></Form>
            {conv.mode === 'human' ? <Do className="btn sm" action={handBack} fields={{ conv: conv.id }}><Bot /><span className="hidden sm:inline">{t('Give back to the agent', 'إعادة للمساعد')}</span><span className="sm:hidden">{t('Give back', 'إعادة')}</span></Do> : <Do className="btn sm" action={takeOver} fields={{ conv: conv.id }}><Hand />{t('Take over', 'استلام')}</Do>}
            <Link href={href({ panel: '1' })} scroll={false} className="icon-btn xl:hidden" aria-label={t('Customer details', 'بيانات العميل')}><PanelRight className="rtl:-scale-x-100" /></Link>
          </header>
          <div className={`flex items-center justify-between gap-3 px-4 py-2 text-[13px] ${conv.attention ? 'bg-sign-wash text-sign-ink' : 'bg-well text-muted'}`}>
            <span className="flex items-center gap-2 min-w-0"><span className="flex-none">{conv.mode === 'human' ? <UserRound className="w-4 h-4" /> : <Bot className="w-4 h-4" />}</span><span className="truncate">{conv.attention ? w('ATTENTION', conv.attention, t) : conv.status === 'closed' ? t('This chat is closed', 'هذه المحادثة مغلقة') : conv.mode === 'human' ? t(`${conv.human ?? 'The team'} is answering. The agent is quiet.`, `${conv.human ?? 'الفريق'} يتولى الرد، والمساعد متوقف.`) : t('The agent is answering', 'المساعد يتولى الرد')}</span></span>
            {conv.attention === 'handoff' ? <Do className="link text-[13px] bg-transparent border-0 p-0 flex-none" action={settled} fields={{ conv: conv.id }}>{t('Handled', 'تم التعامل معها')}</Do> : <Do className="link text-[13px] bg-transparent border-0 p-0 flex-none" action={setChatStatus} fields={{ conv: conv.id, status: conv.status === 'closed' ? 'open' : 'closed' }}>{conv.status === 'closed' ? t('Open again', 'إعادة فتح') : t('Close', 'إغلاق')}</Do>}
          </div>
          <Thread last={`${conv.id}-${msgs.at(-1)?.id ?? 0}`}>
            <ol className="grid gap-1.5 max-w-[760px] mx-auto">
              {msgs.map((x, i) => { const prev = msgs[i - 1]; const newDay = !prev || day(prev.created_at, lang) !== day(x.created_at, lang); const inn = x.author === 'customer'; const first = newDay || prev.author !== x.author;
                const who = x.author === 'agent' ? (lang === 'ar' ? m.agency.agent_name_ar : m.agency.agent_name) || t('Agent', 'المساعد') : x.author === 'staff' ? x.staff ?? t('Team', 'الفريق') : t('Automatic', 'تلقائي');
                return <li key={x.id} className="grid">
                  {newDay && <span className="justify-self-center text-[12px] text-muted my-3">{day(x.created_at, lang, { week: true })}</span>}
                  <div className={`max-w-[min(560px,84%)] grid ${inn ? 'justify-self-start' : 'justify-self-end justify-items-end'} ${first ? 'mt-2' : ''}`}>
                    {!inn && first && <span className="text-[12px] text-muted mb-0.5 px-1">{who}</span>}
                    <div className={`rounded-2xl px-3.5 py-2 text-[14.5px] leading-[1.6] whitespace-pre-wrap [overflow-wrap:anywhere] ${inn ? 'bg-[#eef3f3] rounded-ss-md' : x.author === 'agent' ? 'bg-lagoon-wash rounded-se-md' : x.author === 'staff' ? 'bg-ink text-white rounded-se-md' : 'border border-line-2 text-ink-2 rounded-se-md'}`} dir="auto">
                      <Kind k={x.kind} />{x.text}
                      {x.media?.url && <a className="block mt-1 underline underline-offset-3 text-[13px]" href={x.media.file_id ? `/api/files/${x.media.file_id}` : x.media.url} target="_blank" rel="noreferrer">{x.media.name || t('Open the file', 'فتح الملف')}</a>}{!x.media?.url && x.media?.file_id && <a className="block mt-1 underline underline-offset-3 text-[13px]" href={`/api/files/${x.media.file_id}`} target="_blank" rel="noreferrer">{t('Open the file', 'فتح الملف')}</a>}</div>
                    <span className={`text-[11.5px] px-1 mt-0.5 ${x.send_error ? 'text-neg' : 'text-muted'}`}>{x.send_error ? <>{t('Not delivered', 'لم تصل')}: <bdi>{x.send_error}</bdi> <Do className="link bg-transparent border-0 p-0 text-[11.5px]" action={retryMessage} fields={{ id: x.id }}>{t('Try again', 'إعادة المحاولة')}</Do></> : <>{clock(x.created_at, lang, m.agency.timezone)}{x.queued ? ` · ${t('sending', 'جارٍ الإرسال')}` : ''}</>}</span>
                  </div></li>; })}
            </ol>
          </Thread>
          {conv.status !== 'closed' && <Composer conv={conv.id} mode={conv.mode === 'human' ? 'human' : 'ai'} snips={snips} offers={offers.map((o) => ({ label: `${o.number} · ${tripTitle(o.title, t, lang)}`, text: o.url }))} />}
        </section>
        <aside className="hidden xl:block min-h-0 overflow-y-auto border-s border-line"><CustomerPanel p={panel} m={m} conv={conv.id} /></aside>
        {sp.panel && <div className="xl:hidden"><Drawer title={t('Customer', 'العميل')} closeTo={href({})}><div className="-m-[18px]"><CustomerPanel p={panel} m={m} conv={conv.id} /></div></Drawer></div>}
      </> : <section className="hidden lg:grid place-items-center"><Empty title={id ? t('That chat is not here', 'هذه المحادثة غير موجودة') : t('Pick a conversation', 'اختر محادثة')}>{t(`${n?.need ?? 0} need a person, ${n?.ai ?? 0} are with the agent.`, `${n?.need ?? 0} تحتاج موظفاً، و${n?.ai ?? 0} مع المساعد.`)}</Empty></section>}
    </div>
  );
}
