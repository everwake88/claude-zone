'use client';
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import { translator, type Lang, type T } from '@/lib/i18n';
import type { FormState } from '@/lib/action';

// ---- language ------------------------------------------------------------------------------------
const LangCtx = createContext<Lang>('ar');
export const LangProvider = ({ lang, children }: { lang: Lang; children: ReactNode }) => <LangCtx.Provider value={lang}>{children}</LangCtx.Provider>;
export const useLang = () => useContext(LangCtx);
export function useT(): T { return translator(useContext(LangCtx)); }

// ---- toasts ----------------------------------------------------------------------------------------
type Toast = { id: number; text: string; bad?: boolean };
let toasts: Toast[] = []; let seq = 0; const subs = new Set<() => void>(); const NONE: Toast[] = [];
const emit = () => subs.forEach((f) => f());
export function toast(text: string, bad = false) {
  const id = ++seq; toasts = [...toasts.filter((x) => x.text !== text).slice(-2), { id, text, bad }]; emit();
  setTimeout(() => { toasts = toasts.filter((x) => x.id !== id); emit(); }, bad ? 7000 : 3600);
}
export function Toaster() {
  const list = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => toasts, () => NONE);
  return <div className="fixed z-50 bottom-20 lg:bottom-6 inset-x-0 px-4 grid justify-items-center gap-2 pointer-events-none" role="status" aria-live="polite">{list.map((x) => <div key={x.id} className={`toast ${x.bad ? 'bad' : ''}`}>{x.text}</div>)}</div>;
}

// ---- forms -----------------------------------------------------------------------------------------
type Act = (s: FormState, fd: FormData) => Promise<FormState>;
const Busy = createContext(false);
/** A form for a server action. What was typed stays when the action answers with an error; on success it says so,
    then closes the drawer it is in (closeTo), goes where the action says, or clears itself. */
export function Form({ action, children, className = 'form', closeTo, reset, confirm: ask, onDone, id, quiet }: {
  action: Act; children: ReactNode; className?: string; closeTo?: string; reset?: boolean; confirm?: string; onDone?: (s: FormState) => void; id?: string; /** the answer is written on the page itself: no toast as well */ quiet?: boolean;
}) {
  const [error, setError] = useState<string | null>(null); const [pending, start] = useTransition(); const ref = useRef<HTMLFormElement>(null); const router = useRouter();
  // what follows runs from the click, not from an effect: a saved form is often gone from the page before its answer is
  const send = (fd: FormData) => start(async () => {
    const r = await action(null, fd); setError(r?.error ?? null);
    if (r?.error) { if (r.go) router.push(r.go); return; }
    if (r?.message && !quiet) toast(r.message); if (reset) ref.current?.reset(); onDone?.(r);
    if (r?.go) router.push(r.go); else if (closeTo) router.replace(closeTo, { scroll: false });
  });
  return (
    <form ref={ref} id={id} className={className} onSubmit={(e) => {
      e.preventDefault(); if (pending || (ask && !window.confirm(ask))) return;
      send(new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter));
    }}>
      <Busy.Provider value={pending}>{children}</Busy.Provider>
      {error && <p className="note neg" role="alert">{error}</p>}
    </form>
  );
}
export function Submit({ children, className = 'btn primary', name, value, disabled, title }: { children: ReactNode; className?: string; name?: string; value?: string; disabled?: boolean; title?: string }) {
  const busy = useContext(Busy);
  return <button type="submit" name={name} value={value} title={title} className={className} disabled={disabled} aria-busy={busy || undefined}>{busy ? <Spin /> : null}{children}</button>;
}
export const Spin = () => <span aria-hidden="true" className="inline-block w-3.5 h-3.5 rounded-full border-2 border-current border-e-transparent animate-[spin_600ms_linear_infinite]" />;
/** One button that does one thing: hidden fields, an optional question first, a toast after. */
export function Do({ action, fields, children, className = 'btn', confirm: ask, title, closeTo, label, onDone }: {
  action: Act; fields?: Record<string, string | number | boolean | null | undefined>; children: ReactNode; className?: string; confirm?: string; title?: string; closeTo?: string; label?: string; onDone?: (s: FormState) => void;
}) {
  const [busy, setBusy] = useState(false); const router = useRouter();
  return (
    <button type="button" className={className} title={title} aria-label={label} disabled={busy} aria-busy={busy || undefined} onClick={async (e) => {
      e.preventDefault(); e.stopPropagation(); if (ask && !window.confirm(ask)) return;
      const fd = new FormData(); for (const [k, v] of Object.entries(fields ?? {})) if (v != null) fd.set(k, String(v));
      setBusy(true);
      try { const r = await action(null, fd); if (r?.error) toast(r.error, true); else { if (r?.message) toast(r.message); onDone?.(r); if (r?.go) router.push(r.go); else if (closeTo) router.replace(closeTo, { scroll: false }); } }
      finally { setBusy(false); }
    }}>{busy ? <Spin /> : null}{children}</button>
  );
}

// ---- a drawer that lives in the address: ?edit=… opens it, closing goes back to closeTo --------------------
export function Drawer({ title, closeTo, children, wide }: { title: ReactNode; closeTo: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null); const router = useRouter(); const t = useT();
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  const close = () => router.replace(closeTo, { scroll: false });
  return (
    <dialog ref={ref} className={`drawer ${wide ? 'wide' : ''}`} onCancel={(e) => { e.preventDefault(); close(); }} onMouseDown={(e) => { if (e.target === ref.current) close(); }}>
      <div className="drawer-in"><header><h2>{title}</h2><button type="button" className="icon-btn" onClick={close} aria-label={t('Close', 'إغلاق')}><X /></button></header><div className="drawer-body">{children}</div></div>
    </dialog>
  );
}
/** a table row that opens a page; the links and buttons inside it still work on their own */
export function RowLink({ href, children, className = '' }: { href: string; children: ReactNode; className?: string }) {
  const router = useRouter();
  return <tr className={`go row-link ${className}`} onClick={(e) => { if ((e.target as HTMLElement).closest('a,button,input,select,label')) return; if (e.metaKey || e.ctrlKey) window.open(href, '_blank'); else router.push(href); }}>{children}</tr>;
}
/** a select that submits the filter form it is in as soon as it changes */
export function AutoSelect(p: React.SelectHTMLAttributes<HTMLSelectElement>) { return <select {...p} className={`select ${p.className ?? ''}`} onChange={(e) => e.currentTarget.form?.requestSubmit()} />; }
export function Copy({ text, children, className = 'btn sm' }: { text: string; children: ReactNode; className?: string }) {
  const t = useT();
  return <button type="button" className={className} onClick={async () => { try { await navigator.clipboard.writeText(text); toast(t('Copied', 'تم النسخ')); } catch { toast(text); } }}>{children}</button>;
}
export function PrintButton({ children, className = 'btn' }: { children: ReactNode; className?: string }) { return <button type="button" className={`${className} no-print`} onClick={() => window.print()}>{children}</button>; }
/** shows the picked file's name; the input keeps its own keyboard and screen-reader behaviour */
/** phone photos are 3 to 8 MB: a large picture is made smaller here, before it leaves the device. PDFs go as they are. */
export async function lighter(f: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size < 1_400_000) return f;
  try {
    const b = await createImageBitmap(f); const k = Math.min(1, 2200 / Math.max(b.width, b.height)); const c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k); c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height);
    const out = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.86)); return out && out.size < f.size ? new File([out], f.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }) : f;
  } catch { return f; }
}
export function FileField({ name, accept, label, hint, multiple, required }: { name: string; accept?: string; label: string; hint?: string; multiple?: boolean; required?: boolean }) {
  const [names, set] = useState(''); const [busy, setBusy] = useState(false);
  return (
    <label className="grid gap-1 justify-items-center rounded-[10px] border border-dashed border-line-2 bg-well px-4 py-4 text-center focus-within:outline-2 focus-within:outline-lagoon cursor-pointer hover:border-muted">
      <span className="font-medium text-[13.5px]">{busy ? <Spin /> : names ? <bdi>{names}</bdi> : label}</span>{hint && <span className="hint">{hint}</span>}
      <input type="file" name={name} accept={accept} multiple={multiple} required={required} className="sr-only" onChange={async (e) => {
        const el = e.target; const list = [...(el.files ?? [])]; set(list.map((f) => f.name).join(', ')); if (!list.some((f) => f.size >= 1_400_000 && f.type.startsWith('image/'))) return;
        setBusy(true); const dt = new DataTransfer(); for (const f of list) dt.items.add(await lighter(f)); el.files = dt.files; setBusy(false);
      }} />
    </label>
  );
}
