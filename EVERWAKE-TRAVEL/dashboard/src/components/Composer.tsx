'use client';
import { startTransition, useActionState, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUp, FileText, Link2, Paperclip, Sparkles, TextQuote, X } from 'lucide-react';
import { sendMessage, suggestReply } from '@/actions/inbox';
import type { FormState } from '@/lib/action';
import { Spin, toast, useT } from './client';

type Snip = { label: string; text: string };
/** Enter sends, Shift + Enter is a new line. What was typed stays until it has really been accepted. */
export function Composer({ conv, mode, snips, offers }: { conv: string; mode: 'ai' | 'human'; snips: Snip[]; offers: Snip[] }) {
  const t = useT(); const box = useRef<HTMLTextAreaElement>(null); const pick = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(''); const [file, setFile] = useState<File | null>(null); const [thinking, setThinking] = useState(false); const [menu, setMenu] = useState<'snips' | 'offers' | null>(null);
  const [state, run, pending] = useActionState<FormState, FormData>(sendMessage, null); const seen = useRef<FormState>(null);
  useEffect(() => { setText(sessionStorage.getItem(`draft-${conv}`) ?? ''); setFile(null); }, [conv]);
  useEffect(() => { if (!state || state === seen.current) return; seen.current = state; if (state.ok) { setText(''); setFile(null); sessionStorage.removeItem(`draft-${conv}`); box.current?.focus(); } else if (state.error) toast(state.error, true); }, [state, conv]);
  const type = (v: string) => { setText(v); sessionStorage.setItem(`draft-${conv}`, v); };
  const send = () => { if (pending || (!text.trim() && !file)) return; const fd = new FormData(); fd.set('conv', conv); fd.set('text', text); if (file) fd.set('file', file); startTransition(() => run(fd)); };
  const suggest = async () => {
    setThinking(true); const fd = new FormData(); fd.set('conv', conv); fd.set('hint', text);
    try { const r = await suggestReply(null, fd); if (r?.error) toast(r.error, true); else if (typeof r?.data === 'string') { type(r.data); box.current?.focus(); } } finally { setThinking(false); }
  };
  const add = (s: string) => { type(text ? `${text}\n${s}` : s); setMenu(null); box.current?.focus(); };
  const list = menu === 'snips' ? snips : offers;
  return (
    <div className="border-t border-line p-3 bg-white relative">
      {menu && <div className="absolute bottom-full start-3 mb-1 z-10 w-[min(360px,90%)] max-h-64 overflow-y-auto bg-white border border-line-2 rounded-xl p-1.5 shadow-[0_12px_32px_rgb(11_34_46/0.16)]">
        {list.length ? list.map((s) => <button type="button" key={s.label + s.text} onClick={() => add(s.text)} className="row-link block w-full text-start rounded-lg px-3 py-2"><span className="block font-medium text-[13.5px]">{s.label}</span><span className="sub line-clamp-2">{s.text}</span></button>)
          : <p className="px-3 py-3 text-[13.5px] text-muted">{menu === 'snips' ? t('No saved replies yet. Add them in Settings.', 'لا ردود محفوظة بعد. أضفها من الإعدادات.') : t('This customer has no open offer yet.', 'لا يوجد عرض مفتوح لهذا العميل بعد.')}</p>}</div>}
      {mode === 'ai' && <p className="text-[12.5px] text-muted mb-2">{t('The agent is answering this chat. Sending a message takes it over.', 'المساعد يرد في هذه المحادثة. إرسال رسالة منك يعني استلامها.')}</p>}
      {file && <p className="mb-2 inline-flex items-center gap-2 pill plain"><FileText />{file.name}<button type="button" onClick={() => setFile(null)} aria-label={t('Remove the file', 'إزالة الملف')} className="grid place-items-center"><X /></button></p>}
      <div className="rounded-xl border border-line-2 focus-within:border-lagoon focus-within:outline focus-within:outline-1 focus-within:outline-lagoon bg-white">
        <textarea ref={box} dir="auto" value={text} rows={2} onChange={(e) => type(e.target.value)} aria-label={t('Message', 'الرسالة')} placeholder={t('Write a message, or a note for the AI to turn into one', 'اكتب رسالة، أو ملاحظة يصوغ منها الذكاء الاصطناعي رداً')}
          className="block w-full resize-none bg-transparent px-3 pt-2.5 pb-1 outline-none text-[14.5px] max-h-[40dvh]" style={{ fieldSizing: 'content' } as React.CSSProperties}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) { e.preventDefault(); send(); } if (e.key === 'Escape') setMenu(null); }} />
        <div className="flex items-center gap-0.5 px-1.5 pb-1.5">
          <button type="button" className="icon-btn sm" onClick={() => pick.current?.click()} aria-label={t('Attach a picture or PDF', 'إرفاق صورة أو PDF')} title={t('Attach a picture or PDF', 'إرفاق صورة أو PDF')}><Paperclip /></button>
          <button type="button" className="icon-btn sm" aria-expanded={menu === 'snips'} onClick={() => setMenu(menu === 'snips' ? null : 'snips')} aria-label={t('Saved replies', 'ردود محفوظة')} title={t('Saved replies', 'ردود محفوظة')}><TextQuote /></button>
          <button type="button" className="icon-btn sm" aria-expanded={menu === 'offers'} onClick={() => setMenu(menu === 'offers' ? null : 'offers')} aria-label={t('Offer links', 'روابط العروض')} title={t('Offer links', 'روابط العروض')}><Link2 /></button>
          <button type="button" className="btn quiet sm ms-1" onClick={suggest} disabled={thinking}>{thinking ? <Spin /> : <Sparkles />}<span className="hidden sm:inline">{t('Suggest a reply', 'اقترح رداً')}</span><span className="sm:hidden">{t('Suggest', 'اقترح')}</span></button>
          <button type="button" className="btn primary sm ms-auto" onClick={send} disabled={pending || (!text.trim() && !file)}>{pending ? <Spin /> : <ArrowUp />}{t('Send', 'إرسال')}</button>
          <input ref={pick} type="file" hidden accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f && f.size > 4 * 1024 * 1024) toast(t('Files can be up to 4 MB.', 'أقصى حجم للملف 4 ميجابايت.'), true); else setFile(f ?? null); }} />
        </div>
      </div>
    </div>
  );
}
/** keeps the newest message in view, unless the person has scrolled up to read */
export function Thread({ last, children }: { last: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null); const stick = useRef(true);
  useLayoutEffect(() => { const e = ref.current; if (e && stick.current) e.scrollTop = e.scrollHeight; }, [last]);
  return <div ref={ref} tabIndex={0} role="log" aria-live="polite" className="flex-1 min-h-0 overflow-y-auto px-4 py-4 outline-none" onScroll={(e) => { const x = e.currentTarget; stick.current = x.scrollHeight - x.scrollTop - x.clientHeight < 80; }}>{children}</div>;
}
