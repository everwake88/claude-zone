// Small server-safe pieces every screen is made of.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { initials, tint } from '@/lib/format';

export function PageHead({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-h">
      <div className="min-w-0"><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}
export function Card({ title, action, children, className = '', pad = true, id }: { title?: ReactNode; action?: ReactNode; children?: ReactNode; className?: string; pad?: boolean; id?: string }) {
  return (
    <section className={`card ${className}`} id={id}>
      {title && <div className="card-h"><h2>{title}</h2>{action}</div>}
      {pad ? <div className={title ? 'card-b' : 'p-4'}>{children}</div> : children}
    </section>
  );
}
export function Avatar({ id, name, size = 32 }: { id: string; name: string; size?: number }) {
  return <span className="avatar" aria-hidden="true" style={{ ...tint(id), width: size, height: size, fontSize: Math.round(size * 0.37) }}>{initials(name)}</span>;
}
export type Tone = '' | 'lagoon' | 'sign' | 'pos' | 'neg' | 'plain';
export const Pill = ({ tone = '', children, title }: { tone?: Tone; children: ReactNode; title?: string }) => <span className={`pill ${tone}`} title={title}>{children}</span>;
export function Tabs({ items, now }: { items: { href: string; label: ReactNode; key: string; n?: number }[]; now: string }) {
  return (
    <nav className="tabs">
      {items.map((i) => <Link key={i.key} href={i.href} scroll={false} aria-current={i.key === now ? 'page' : undefined}>{i.label}{i.n ? <span className="count ms-1.5">{i.n}</span> : null}</Link>)}
    </nav>
  );
}
export function Seg({ items, now }: { items: { href: string; label: ReactNode; key: string; n?: number }[]; now: string }) {
  return <div className="seg">{items.map((i) => <Link key={i.key} href={i.href} scroll={false} aria-current={i.key === now ? 'page' : undefined}>{i.label}{i.n != null && <span className="text-muted">{i.n}</span>}</Link>)}</div>;
}
export function Empty({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><b>{title}</b>{children && <p>{children}</p>}{action}</div>;
}
export function Field({ label, hint, children, id, className = '' }: { label: ReactNode; hint?: ReactNode; children: ReactNode; id?: string; className?: string }) {
  return <div className={`field ${className}`}><label htmlFor={id}>{label}</label>{children}{hint && <span className="hint" id={id ? `${id}-h` : undefined}>{hint}</span>}</div>;
}
type InputProps = React.InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; hint?: ReactNode; name: string; wrap?: string; suffix?: ReactNode };
/** a labelled text, number or date field */
export function In({ label, hint, name, wrap = '', suffix, className = '', ...p }: InputProps) {
  const id = p.id ?? `f-${name}`;
  const input = <input {...p} id={id} name={name} className={`input ${className}`} aria-describedby={hint ? `${id}-h` : undefined} />;
  return <Field label={label} hint={hint} id={id} className={wrap}>{suffix ? <span className="relative">{input}<span className="absolute end-3 top-1/2 -translate-y-1/2 text-[13px] text-muted pointer-events-none">{suffix}</span></span> : input}</Field>;
}
type SelProps = React.SelectHTMLAttributes<HTMLSelectElement> & { label: ReactNode; hint?: ReactNode; name: string; options: (readonly [string, string])[]; wrap?: string; none?: string };
export function Sel({ label, hint, name, options, wrap = '', none, className = '', ...p }: SelProps) {
  const id = p.id ?? `f-${name}`;
  return (
    <Field label={label} hint={hint} id={id} className={wrap}>
      <select {...p} id={id} name={name} className={`select ${className}`}>{none != null && <option value="">{none}</option>}{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </Field>
  );
}
export function Area({ label, hint, name, wrap = '', className = '', ...p }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label: ReactNode; hint?: ReactNode; name: string; wrap?: string }) {
  const id = p.id ?? `f-${name}`;
  return <Field label={label} hint={hint} id={id} className={wrap}><textarea {...p} id={id} name={name} className={`textarea ${className}`} aria-describedby={hint ? `${id}-h` : undefined} /></Field>;
}
export function Tick({ name, label, defaultChecked, value }: { name: string; label: ReactNode; defaultChecked?: boolean; value?: string }) {
  return <label className="check"><input type="checkbox" name={name} value={value} defaultChecked={defaultChecked} />{label}</label>;
}
export function Switch({ name, label, hint, defaultChecked }: { name: string; label: ReactNode; hint?: ReactNode; defaultChecked?: boolean }) {
  return (
    <label className="flex items-start justify-between gap-4 py-1">
      <span><span className="block text-[13.5px] font-medium">{label}</span>{hint && <span className="hint">{hint}</span>}</span>
      <span className="switch mt-0.5"><input type="checkbox" role="switch" name={name} defaultChecked={defaultChecked} /><i /></span>
    </label>
  );
}
/** a figure as type: label above, value below, never a tile with an icon */
export function Fig({ label, value, sub, big }: { label: ReactNode; value: ReactNode; sub?: ReactNode; big?: boolean }) {
  return <div className="min-w-0"><div className="text-[13px] text-muted">{label}</div><div className={`${big ? 'text-[clamp(23px,6.6vw,30px)]' : 'text-[21px]'} font-medium leading-tight mt-0.5`}>{value}</div>{sub && <div className="text-[12.5px] text-muted mt-1">{sub}</div>}</div>;
}
export const Mark = ({ size = 30 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="#0b222e" /><path d="M6 21.5C10 13 18 13 26 9.5" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" /><circle cx="6.5" cy="21.5" r="2.7" fill="#0b222e" stroke="#fff" strokeWidth="1.8" /><circle cx="25" cy="10" r="3.4" fill="#f5b800" /></svg>
);
