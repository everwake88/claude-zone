'use client';
import Link from 'next/link';
import { Fragment, useEffect, useRef, useState, useTransition } from 'react';
import { ArrowUp, Check, RotateCcw, SquarePen } from 'lucide-react';
import { ask, decide } from '@/actions/copilot';
import { inside } from '@/lib/copilot-core';
import { Spin, toast, useT } from './client';
type Card = { id: string; action: string; title: string; lines: [string, string][]; message?: string; state?: 'done' | 'dropped'; go?: string | null; sent?: number | null };
type Turn = { role: 'user' | 'assistant'; text: string; cards?: Card[]; check?: number[]; failed?: boolean };
const KEY = 'everwake-copilot';

/** paragraphs, "- " lists and links to this dashboard; anything else stays the plain text it is */
function Words({ text }: { text: string }) {
  const inline = (s: string) => s.split(/(\[[^\]]+\]\([^)\s]+\))/g).map((p, i) => { const m = p.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/); return m ? (inside(m[2]) ? <Link key={i} className="link" href={m[2]}><bdi>{m[1]}</bdi></Link> : <bdi key={i}>{m[1]}</bdi>) : <Fragment key={i}>{p.replace(/\*\*/g, '')}</Fragment>; });
  const blocks: (string | string[])[] = []; for (const line of text.split('\n')) { const li = line.match(/^\s*(?:[-•*]|\d+[.)])\s+(.*)$/); const last = blocks.at(-1); if (li) { if (Array.isArray(last)) last.push(li[1]); else blocks.push([li[1]]); } else if (line.trim()) blocks.push(line); }
  return <div className="grid gap-2.5 text-[15px] leading-[1.65]" dir="auto">{blocks.map((x, i) => (Array.isArray(x) ? <ul key={i} className="grid gap-1.5 ps-5 list-disc marker:text-lagoon">{x.map((l, j) => <li key={j}>{inline(l)}</li>)}</ul> : <p key={i}>{inline(x)}</p>))}</div>;
}
function Proposal({ c, onChange }: { c: Card; onChange: (c: Card) => void }) {
  const t = useT(); const [busy, go] = useTransition(); const [msg, setMsg] = useState(c.message ?? '');
  const run = (what: 'run' | 'dismiss') => go(async () => { const fd = new FormData(); fd.set('id', c.id); fd.set('do', what); if (c.message != null) fd.set('message', msg); const r = await decide(null, fd); if (r?.ok) { const d = r.data as { done?: boolean; go?: string | null; sent?: number | null }; onChange({ ...c, message: c.message == null ? undefined : msg, state: d.done ? 'done' : 'dropped', go: d.go, sent: d.sent }); } else toast(r?.error ?? '?', true); });
  if (c.state === 'dropped') return <p className="text-[13.5px] text-muted">{t('Dropped', 'أُلغي')} · <bdi>{c.title}</bdi></p>;
  const done = c.state === 'done';
  return <section className={`rounded-xl border px-4 py-3.5 grid gap-3 ${done ? 'border-line bg-white' : 'border-lagoon-mid bg-white'}`} data-card={c.action}>
    <h3 className="font-semibold text-[15px] flex items-center gap-2">{done && <Check size={17} className="text-pos flex-none" aria-hidden />}<bdi>{c.title}</bdi></h3>
    {c.lines.length > 0 && <dl className="kv">{c.lines.map(([k, v], i) => <Fragment key={i}><dt><bdi>{k}</bdi></dt><dd dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">{v}</dd></Fragment>)}</dl>}
    {c.message != null && (done ? <p className="whitespace-pre-wrap text-[14px]" dir="auto">{msg}</p> : <label className="field"><span className="label">{t('Message', 'الرسالة')}</span><textarea className="textarea" rows={Math.min(8, Math.max(3, msg.split('\n').length + 1))} dir="auto" value={msg} onChange={(e) => setMsg(e.target.value)} />{msg.includes('{name}') && <span className="hint">{t('{name} becomes each person’s first name.', '{name} يتحول إلى الاسم الأول لكل عميل.')}</span>}</label>)}
    {done ? <p className="text-[13.5px] text-muted">{t('Done.', 'تم.')}{c.sent != null && c.sent > 1 && ` ${t(`${c.sent} messages are on their way.`, `${c.sent} رسائل في الطريق.`)}`} {c.go && <Link className="link" href={c.go}>{t('Open the offer', 'افتح العرض')}</Link>}</p>
      : <div className="flex flex-wrap gap-2"><button type="button" className="btn primary" disabled={busy || (c.message != null && !msg.trim())} onClick={() => run('run')}>{busy && <Spin />}{c.action === 'send_messages' ? t('Send', 'أرسل') : c.action === 'create_offer' ? t('Create the draft', 'أنشئ المسودة') : t('Do it', 'نفّذ')}</button><button type="button" className="btn quiet" disabled={busy} onClick={() => run('dismiss')}>{t('Drop it', 'إلغاء')}</button></div>}
  </section>;
}
export function Copilot({ starters, pending, on }: { starters: string[]; pending: Card[]; on: boolean }) {
  const t = useT(); const [turns, setTurns] = useState<Turn[]>([]); const [text, setText] = useState(''); const [busy, setBusy] = useState(false); const [left, setLeft] = useState(pending); const end = useRef<HTMLDivElement>(null), box = useRef<HTMLTextAreaElement>(null);
  // following a link in an answer and coming back finds the conversation as it was, in this tab only
  useEffect(() => { try { const s = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as Turn[]; if (s.length) { setTurns(s); const known = new Set(s.flatMap((x) => (x.cards ?? []).map((c) => c.id))); setLeft((l) => l.filter((c) => !known.has(c.id))); } } catch { /* a private window */ } }, []);
  const keep = (x: Turn[]) => { setTurns(x); try { sessionStorage.setItem(KEY, JSON.stringify(x.slice(-30))); } catch { /* same */ } };
  useEffect(() => { if (turns.length) end.current?.scrollIntoView({ block: 'end' }); }, [turns.length, busy]);
  const send = (what: string, base = turns) => { const q = what.trim(); if (!q || busy) return; const h: Turn[] = [...base.filter((x) => !x.failed), { role: 'user', text: q }]; keep(h); setText(''); setBusy(true); void (async () => { const fd = new FormData(); fd.set('history', JSON.stringify(h.map(({ role, text: x, cards }) => ({ role, text: cards?.length ? `${x}\n(${cards.map((c) => `card "${c.title}": ${c.state === 'done' ? 'confirmed and done' : c.state === 'dropped' ? 'dropped by the person' : 'waiting for the person'}`).join('; ')})` : x })))); const r = await ask(null, fd).catch(() => null); const d = r?.data as { text: string; cards: Card[]; check: number[] } | undefined; keep([...h, r?.ok && d ? { role: 'assistant', text: d.text, cards: d.cards, check: d.check } : { role: 'assistant', text: r?.error ?? t('No answer came. Try again.', 'لم يصل رد. حاول مرة أخرى.'), failed: true }]); setBusy(false); })(); };
  const change = (i: number, c: Card) => keep(turns.map((x, j) => (j === i ? { ...x, cards: x.cards!.map((y) => (y.id === c.id ? c : y)) } : x)));
  return <div className="grid gap-6 max-w-[780px] mx-auto w-full">
    {left.length > 0 && <section className="grid gap-3"><h2 className="font-semibold text-[15px]">{t('Waiting for your decision', 'بانتظار قرارك')}</h2>{left.map((c) => <Proposal key={c.id} c={c} onChange={(x) => setLeft(left.map((y) => (y.id === x.id ? x : y)))} />)}</section>}
    {!turns.length && on && <ul className="card">{starters.map((q) => <li key={q} className="border-b border-line last:border-0"><button type="button" className="row-link w-full text-start px-4 py-3.5 text-[15px]" onClick={() => send(q)}>{q}</button></li>)}</ul>}
    {turns.length > 0 && <ol className="grid gap-5" aria-live="polite">{turns.map((x, i) => <li key={i} className={x.role === 'user' ? 'justify-self-end max-w-[85%]' : 'grid gap-3'}>{x.role === 'user' ? <p className="rounded-xl bg-lagoon-wash px-4 py-2.5 text-[15px] whitespace-pre-wrap [overflow-wrap:anywhere]" dir="auto">{x.text}</p> : x.failed ? <div className="note neg flex flex-wrap items-center justify-between gap-3" role="alert"><span>{x.text}</span><button type="button" className="btn sm" onClick={() => send(turns[i - 1]?.text ?? '', turns.slice(0, i - 1))}><RotateCcw />{t('Try again', 'أعد المحاولة')}</button></div> : <><Words text={x.text} />{(x.check?.length ?? 0) > 0 && <p className="note sign">{t('Check before you use:', 'راجع قبل الاستخدام:')} {x.check!.map((n) => n.toLocaleString('en')).join(', ')}. {t('This was not in what was looked up.', 'لم يرد في البيانات التي تم البحث فيها.')}</p>}{x.cards?.map((c) => <Proposal key={c.id} c={c} onChange={(y) => change(i, y)} />)}</>}</li>)}
      {busy && <li className="text-[14px] text-muted flex items-center gap-2" role="status"><Spin />{t('Looking it up', 'جارٍ البحث')}</li>}</ol>}
    <div ref={end} />
    {on && <form className="ask-bar" onSubmit={(e) => { e.preventDefault(); send(text); }}><div className="flex items-end gap-2 max-w-[780px] mx-auto w-full"><textarea ref={box} className="textarea !min-h-[46px] !max-h-[180px] flex-1 [field-sizing:content]" rows={1} dir="auto" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }} placeholder={t('Ask, or say what to do', 'اسأل، أو قل ما المطلوب')} aria-label={t('Your message', 'رسالتك')} autoFocus />{turns.length > 0 && <button type="button" className="icon-btn !size-[46px]" title={t('Start over', 'ابدأ من جديد')} aria-label={t('Start over', 'ابدأ من جديد')} disabled={busy} onClick={() => { keep([]); box.current?.focus(); }}><SquarePen /></button>}<button className="btn primary !size-[46px] !p-0" aria-label={t('Send', 'أرسل')} disabled={busy || !text.trim()}><ArrowUp /></button></div></form>}
  </div>;
}
