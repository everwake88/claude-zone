'use client';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui';
import { cx } from '@/lib/format';
import { useT } from '@/lib/i18n';

// Pieces the settings pages share

// one of several ways, each with what it means
export function Choice({ checked, onChange, name, title, text }: { checked: boolean; onChange: () => void; name: string; title: string; text: string }) {
  return (
    <label className={cx('flex cursor-pointer gap-3 rounded-xl border p-3 transition-colors duration-150', checked ? 'border-navy/40 bg-paper' : 'border-hairline')}>
      <input type="radio" name={name} checked={checked} onChange={onChange} className="mt-1 size-4 shrink-0 accent-[#0B222E]" />
      <span><span className="block text-sm font-medium text-ink">{title}</span><span className="block text-xs text-muted">{text}</span></span>
    </label>
  );
}

// on or off, with what it changes
export function Tick({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: ReactNode }) {
  return (
    <label className="flex cursor-pointer gap-2.5 py-1">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[#0B222E]" />
      <span><span className="block text-sm text-ink">{label}</span>{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
    </label>
  );
}

// one save for a whole page: slides in when something changed
export function SaveBar({ problem, busy, onUndo, onSave }: { problem?: string; busy: boolean; onUndo: () => void; onSave: () => void }) {
  const t = useT();
  return (
    <div className="ew-pop sticky bottom-[5.25rem] z-20 flex flex-wrap items-center gap-3 rounded-2xl border border-hairline bg-white/95 p-3 ps-4 shadow-lg backdrop-blur lg:bottom-4">
      <p className="min-w-0 flex-1 text-sm" role={problem ? 'alert' : undefined}>
        {problem ? <span className="font-medium text-critical">{problem}</span> : t('You have changes that are not saved.')}
      </p>
      <Button variant="ghost" onClick={onUndo}>{t('Undo')}</Button>
      <Button variant="gold" busy={busy} onClick={onSave}>{t('Save')}</Button>
    </div>
  );
}
