'use client';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowUp, FileText, Mic, Paperclip, Phone, RotateCw, Trash2, X } from 'lucide-react';
import { lighter, Spin, useLang, useT } from './kit';
import { clock, day } from '@/lib/format';
type Line = { id: number; by: 'me' | 'agent' | 'staff' | 'system'; kind: string; text: string; ext?: string | null; at: string; file?: string | null; file_name?: string | null };
type Mine = { ext: string; kind: string; text: string; at: string; file?: File; pic?: string; seconds?: number; state: 'sending' | 'sent' | 'failed'; why?: string };
type News = { ok: boolean; mode: 'ai' | 'human' | null; person: string | null; busy: boolean; messages: Line[] };
type P = { token: string; inside: boolean; name: string; agent: string; phone: string; tz: string; other: 'ar' | 'en'; starts: string[] };
const hex = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** what they sent, as they see it: not the description written for the agent */
const own = (kind: string, text: string) => (kind === 'voice' ? /«([\s\S]*)»/.exec(text)?.[1] ?? '' : kind === 'image' || kind === 'document' ? text.replace(/^\[(?:photo|file)[^\]]*\]\n?/, '') : text);
/** links open; a link to the agency's own offer or trip page becomes a button; *stars* are bold, as on WhatsApp */
function Words({ text, mine }: { text: string; mine?: boolean }) {
  const t = useT(); const doors: ReactNode[] = [];
  const parts = text.split(/(https?:\/\/[^\s<>"']+|\*[^*\n]+\*)/g).map((x, i) => {
    if (/^https?:\/\//.test(x)) {
      const url = x.replace(/[.,،؛)\]]+$/, ''); const rest = x.slice(url.length); let u: URL; try { u = new URL(url); } catch { return x; }
      const page = !mine && typeof location !== 'undefined' && u.origin === location.origin ? /^\/(q|t|u|i|p)\//.exec(u.pathname)?.[1] : undefined;
      if (page) { doors.push(<a key={i} className="btn sm" href={url} target="_blank" rel="noopener">{({ q: t('Open the offer', 'افتح العرض'), t: t('Open your trip', 'افتح رحلتك'), u: t('Send your papers', 'أرسل المستندات'), i: t('Open the invoice', 'افتح الفاتورة'), p: t('See the trip', 'شاهد الرحلة') } as Record<string, string>)[page]}</a>); return rest; }
      return <span key={i}><a href={url} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-3 ltr">{u.host.replace(/^www\./, '')}{u.pathname.length > 1 ? u.pathname.slice(0, 24) : ''}</a>{rest}</span>;
    }
    return /^\*[^*]+\*$/.test(x) ? <b key={i} className="font-semibold">{x.slice(1, -1)}</b> : x;
  });
  return <><span className="whitespace-pre-wrap">{parts.map((x) => (typeof x === 'string' ? x : x))}</span>{doors.length > 0 && <span className="flex flex-wrap gap-2 mt-2">{doors}</span>}</>;
}
const secs = (n: number) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;

export function Chat({ token, inside, name, agent, phone, tz, other, starts }: P) {
  const t = useT(); const lang = useLang(); const [lines, setLines] = useState<Line[]>([]); const [mine, setMine] = useState<Mine[]>([]); const [news, setNews] = useState<Omit<News, 'messages'>>({ ok: true, mode: null, person: null, busy: false });
  const [ready, setReady] = useState(false); const [away, setAway] = useState(false); const [text, setText] = useState(''); const [rec, setRec] = useState<{ n: number } | null>(null); const [say, setSay] = useState('');
  const who = useRef(''); const last = useRef(0); const shown = useRef(!inside); const unread = useRef(0); const box = useRef<HTMLDivElement>(null); const area = useRef<HTMLTextAreaElement>(null); const pick = useRef<HTMLInputElement>(null); const tape = useRef<{ r: MediaRecorder; keep: boolean; from: number } | null>(null); const moved = useRef(0); const [canTalk, setCanTalk] = useState(false);
  const stuck = useRef(true);

  const look = useCallback(async () => {
    try {
      const r = await fetch(`/api/chat?c=${encodeURIComponent(token)}&v=${who.current}&after=${last.current}`, { cache: 'no-store' }); if (!r.ok) throw new Error(String(r.status)); const x = (await r.json()) as News; setAway(false);
      if (x.messages.length) {
        last.current = Math.max(last.current, ...x.messages.map((m) => m.id)); moved.current = Date.now();
        setLines((a) => { const seen = new Set(a.map((m) => m.id)); return [...a, ...x.messages.filter((m) => !seen.has(m.id))]; }); const got = new Set(x.messages.map((m) => m.ext)); setMine((a) => a.filter((m) => !got.has(m.ext) || m.pic));
        if (!shown.current) { unread.current += x.messages.filter((m) => m.by !== 'me').length; if (unread.current) parent.postMessage({ everwake: 'unread', n: unread.current }, '*'); }
      }
      setNews({ ok: true, mode: x.mode, person: x.person, busy: x.busy });
      return x.busy;
    } catch { setAway(true); return false; } finally { setReady(true); }
  }, [token]);

  // who they are: a long random number in this browser, made on the first visit
  useEffect(() => {
    const k = `everwake-chat-${token}`; let v = ''; try { v = localStorage.getItem(k) ?? ''; } catch { /* a browser that keeps nothing: this visit only */ } if (!/^[0-9a-f]{32}$/.test(v)) { v = hex(); try { localStorage.setItem(k, v); } catch { /* same */ } } who.current = v;
    setCanTalk(typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia);
    let stop = false; let timer: ReturnType<typeof setTimeout>;
    const round = async () => { const busy = await look(); if (stop) return; const quiet = Date.now() - moved.current; timer = setTimeout(round, document.hidden || !shown.current ? 25_000 : busy || quiet < 20_000 ? 1800 : quiet < 300_000 ? 6000 : 20_000); };
    void round(); const again = () => { if (!document.hidden) { clearTimeout(timer); void round(); } }; document.addEventListener('visibilitychange', again); addEventListener('everwake-look', again);
    const from = (e: MessageEvent) => { if (e.source !== parent || !inside) return; if (e.data?.everwake === 'open') { shown.current = true; unread.current = 0; again(); area.current?.focus({ preventScroll: true }); } if (e.data?.everwake === 'closed') shown.current = false; }; addEventListener('message', from);
    if (inside) parent.postMessage({ everwake: 'ready' }, '*');
    return () => { stop = true; clearTimeout(timer); document.removeEventListener('visibilitychange', again); removeEventListener('everwake-look', again); removeEventListener('message', from); };
  }, [token, inside, look]);

  const send = useCallback(async (m: Mine) => {
    setMine((a) => [...a.filter((x) => x.ext !== m.ext), { ...m, state: 'sending', why: undefined }]); moved.current = Date.now(); stuck.current = true;
    const f = new FormData(); f.set('c', token); f.set('v', who.current); f.set('id', m.ext.slice(4)); f.set('lang', lang); f.set('text', m.text); if (m.file) f.set('file', m.file); if (m.seconds) f.set('seconds', String(m.seconds));
    let why = ''; try { const r = await fetch('/api/chat', { method: 'POST', body: f }); if (!r.ok) why = ((await r.json().catch(() => ({}))) as { error?: string; why?: string }).error ?? 'net'; } catch { why = 'net'; }
    setMine((a) => a.map((x) => (x.ext === m.ext ? { ...x, state: why ? 'failed' : 'sent', why } : x))); if (!why) { setNews((x) => ({ ...x, busy: x.mode !== 'human' && !!agent })); dispatchEvent(new Event('everwake-look')); }
  }, [token, lang, agent]);
  const write = (s: string) => { const x = s.trim(); if (!x) return; setText(''); void send({ ext: `web-${hex()}`, kind: 'text', text: x, at: new Date().toISOString(), state: 'sending' }); };
  const attach = async (raw: File) => {
    const f = await lighter(raw); if (f.size > 4 * 1024 * 1024) return setSay(t('That file is over 4 MB. Send a smaller one.', 'الملف أكبر من 4 ميجا. أرسل ملفاً أصغر.')); setSay(''); const pic = f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined;
    const caption = text.trim(); setText(''); void send({ ext: `web-${hex()}`, kind: pic ? 'image' : 'document', text: caption, at: new Date().toISOString(), file: f, pic, state: 'sending' });
  };
  // a voice note: press, speak, send
  const talk = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true }); const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((x) => MediaRecorder.isTypeSupported(x)); const r = new MediaRecorder(s, type ? { mimeType: type, audioBitsPerSecond: 32_000 } : undefined); const bits: Blob[] = [];
      tape.current = { r, keep: false, from: Date.now() }; r.ondataavailable = (e) => { if (e.data.size) bits.push(e.data); };
      r.onstop = () => { s.getTracks().forEach((x) => x.stop()); const n = Math.round((Date.now() - (tape.current?.from ?? 0)) / 1000); const keep = tape.current?.keep; tape.current = null; setRec(null); if (keep && n >= 1 && bits.length) { const kind = (r.mimeType || 'audio/webm').split(';')[0]; void send({ ext: `web-${hex()}`, kind: 'voice', text: '', at: new Date().toISOString(), file: new File(bits, 'note', { type: kind }), seconds: n, state: 'sending' }); } };
      r.start(1000); setSay(''); setRec({ n: 0 });
    } catch { setSay(t('The microphone is blocked in this browser. You can write instead.', 'الميكروفون محجوب في هذا المتصفح. يمكنك الكتابة بدلاً منه.')); }
  };
  const done = (keep: boolean) => { if (!tape.current) return; tape.current.keep = keep; if (tape.current.r.state !== 'inactive') tape.current.r.stop(); };
  const recording = !!rec; useEffect(() => { if (!recording) return; const i = setInterval(() => { const n = Math.floor((Date.now() - (tape.current?.from ?? Date.now())) / 1000); setRec({ n }); if (n >= 120) done(true); }, 500); return () => clearInterval(i); }, [recording]);

  // one list: what the server has, and what is still on its way (or a picture we can show from here)
  const all = useMemo(() => { const local = new Map(mine.map((m) => [m.ext, m])); const known = new Set(lines.map((l) => l.ext)); return [...lines.map((l) => ({ ...l, key: String(l.id), local: l.ext ? local.get(l.ext) : undefined })), ...mine.filter((m) => !known.has(m.ext)).map((m) => ({ id: 0, key: m.ext, by: 'me' as const, kind: m.kind, text: m.text, at: m.at, file: null, file_name: m.file?.name, local: m }))]; }, [lines, mine]);
  const busy = news.busy && news.mode !== 'human'; useLayoutEffect(() => { const b = box.current; if (b && stuck.current) b.scrollTop = b.scrollHeight; }, [all.length, busy, rec, say]);
  useLayoutEffect(() => { const a = area.current; if (a) { a.style.height = 'auto'; a.style.height = `${Math.min(a.scrollHeight, 140)}px`; } }, [text]);
  const human = news.mode === 'human'; const lead = human ? t(news.person ? `${news.person} from the team is with you` : 'The team is with you', news.person ? `معك ${news.person} من الفريق` : 'معك الفريق الآن') : agent ? t(`${agent}, virtual assistant. The team steps in when needed.`, `${agent}، مساعد افتراضي، ويتدخل الفريق عند الحاجة`) : t('The team answers here', 'الفريق يرد عليك هنا');
  const WHY: Record<string, string> = { voice: t('We could not hear it. Try again, or write it.', 'لم نتمكن من سماعه. حاول مرة أخرى أو اكتبه.'), type: t('Only pictures and PDF files can be sent here.', 'يمكن إرسال الصور وملفات PDF فقط.'), size: t('That file is too large.', 'الملف كبير جداً.'), slow: t('Too many messages at once. Wait a minute.', 'رسائل كثيرة في وقت قصير. انتظر دقيقة.') };

  return <>
    <header className="chat-top"><div className="min-w-0"><h1>{name}</h1><p>{lead}</p></div>
      <span className="flex items-center flex-none">{!inside && <a className="btn sm quiet" href={`?lang=${other}`} hrefLang={other} lang={other}>{other === 'en' ? 'English' : 'العربية'}</a>}{phone && <a className="icon-btn" href={`tel:${phone.replace(/[^\d+]/g, '')}`} aria-label={t(`Call ${name}`, `اتصل بـ ${name}`)}><Phone /></a>}{inside && <button type="button" className="icon-btn" aria-label={t('Close the chat', 'إغلاق المحادثة')} onClick={() => parent.postMessage({ everwake: 'close' }, '*')}><X /></button>}</span></header>
    <div className="chat-box" ref={box} onScroll={(e) => { const b = e.currentTarget; stuck.current = b.scrollHeight - b.scrollTop - b.clientHeight < 80; }}>
      <ol className="chat-list" role="log" aria-live="polite" aria-busy={!ready}>
        {ready && all.length === 0 && <li className="hello"><p className="bub" dir="auto">{agent ? t(`Hello, and welcome to ${name}. I am ${agent}, a virtual assistant. Where would you like to go?`, `أهلاً بك في ${name}. أنا ${agent}، مساعد افتراضي. إلى أين تحب أن تسافر؟`) : t(`Hello, and welcome to ${name}. Write to us here and the team will answer.`, `أهلاً بك في ${name}. اكتب لنا هنا وسيرد عليك الفريق.`)}</p>
          <div className="flex flex-wrap gap-2 mt-4">{starts.map((s) => <button key={s} type="button" className="btn sm" onClick={() => write(s)}>{s}</button>)}</div></li>}
        {all.map((m, i) => { const prev = all[i - 1]; const newDay = !prev || day(prev.at, lang, { tz }) !== day(m.at, lang, { tz }); const first = newDay || prev.by !== m.by; const nxt = all[i + 1]; const end = !nxt || nxt.by !== m.by; const l = m.local; const words = m.by === 'me' ? own(m.kind, m.text) : m.text;
          return <li key={m.key} className={m.by === 'me' ? 'me' : 'them'} data-first={first || undefined}>
            {newDay && i > 0 && <span className="day">{day(m.at, lang, { week: true, tz })}</span>}
            {m.by === 'staff' && first && news.person && <span className="who">{news.person}</span>}
            <div className="bub" dir="auto">{l?.pic ? <img src={l.pic} alt={t('The picture you sent', 'الصورة التي أرسلتها')} /> : m.by === 'me' && (m.kind === 'image' || m.kind === 'document') ? <span className="flex items-center gap-2"><FileText size={18} aria-hidden />{m.file_name && m.file_name !== 'photo' ? <bdi className="[overflow-wrap:anywhere]">{m.file_name}</bdi> : t('Picture sent', 'صورة مرسلة')}</span> : null}
              {m.kind === 'voice' && m.by === 'me' && <span className="flex items-center gap-2"><Mic size={17} aria-hidden />{t('Voice note', 'رسالة صوتية')}{l?.seconds ? <span className="num">{secs(l.seconds)}</span> : null}</span>}
              {words && <Words text={words} mine={m.by === 'me'} />}{m.file && /^https?:\/\//.test(m.file) && <a className="btn sm mt-2" href={m.file} target="_blank" rel="noopener"><FileText />{m.file_name || t('Open the file', 'افتح الملف')}</a>}</div>
            {l?.state === 'failed' ? <span className="sub neg" role="alert">{WHY[l.why ?? ''] ?? t('Not sent.', 'لم تُرسل.')} {!['type', 'size'].includes(l.why ?? '') && <button type="button" onClick={() => void send(l)}><RotateCw size={14} aria-hidden />{t('Try again', 'أعد المحاولة')}</button>}</span> : l?.state === 'sending' ? <span className="sub">{l.file ? t('Sending…', 'جارٍ الإرسال…') : ''}</span> : end ? <span className="sub num">{clock(m.at, lang, tz)}</span> : null}
          </li>; })}
        {busy && all.at(-1)?.by === 'me' && <li className="them" data-first><span className="bub dots" role="status" aria-label={t(`${agent} is writing`, `${agent} يكتب الآن`)}><i /><i /><i /></span></li>}
      </ol></div>
    <div className="chat-foot">{(say || away) && <p className="chat-say" role="status">{say || t('No connection. We keep trying.', 'لا يوجد اتصال. نحاول مرة أخرى.')}</p>}
      {rec ? <div className="chat-bar"><button type="button" className="icon-btn" aria-label={t('Delete the voice note', 'حذف الرسالة الصوتية')} onClick={() => done(false)}><Trash2 /></button><span className="flex-1 flex items-center gap-2.5" role="status"><i className="live" aria-hidden />{t('Listening', 'جارٍ التسجيل')} <span className="num">{secs(rec.n)}</span></span><button type="button" className="go" aria-label={t('Send the voice note', 'إرسال الرسالة الصوتية')} onClick={() => done(true)}><ArrowUp /></button></div>
        : <form className="chat-bar" onSubmit={(e) => { e.preventDefault(); write(text); }}>
          <button type="button" className="icon-btn" aria-label={t('Send a picture or a PDF', 'إرسال صورة أو PDF')} onClick={() => pick.current?.click()}><Paperclip /></button><input ref={pick} type="file" hidden accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void attach(f); }} />
          <textarea ref={area} rows={1} dir="auto" value={text} maxLength={4000} enterKeyHint="send" aria-label={t('Your message', 'رسالتك')} placeholder={t('Write your message', 'اكتب رسالتك')} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); write(text); } }} />
          {text.trim() || !canTalk ? <button className="go" disabled={!ready || !text.trim()} aria-label={t('Send', 'إرسال')}>{ready ? <ArrowUp /> : <Spin />}</button> : <button type="button" className="icon-btn" aria-label={t('Record a voice note', 'تسجيل رسالة صوتية')} onClick={() => void talk()}><Mic /></button>}</form>}</div>
  </>;
}
