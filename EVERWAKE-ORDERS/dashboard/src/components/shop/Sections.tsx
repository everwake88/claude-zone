'use client';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTenant } from '@/components/tenant';
import { Button, Drawer, Input, useAction } from '@/components/ui';
import { useT } from '@/lib/i18n';
import { sb } from '@/lib/supabase/client';
import type { Category } from '@/lib/types';

// The shop's sections (dairy, cleaning, snacks…): their names and their order on the ordering page
export function Sections({ open, categories, counts, onClose, onSaved }: { open: boolean; categories: Category[]; counts: Map<string, number>; onClose: () => void; onSaved: () => Promise<unknown> }) {
  const { tenant } = useTenant();
  const t = useT();
  const { busy, run } = useAction();
  const [list, setList] = useState<{ id: string | null; key: string; name_ar: string; name_en: string }[]>([]);
  const [gone, setGone] = useState<string[]>([]);
  useEffect(() => { if (open) { setList(categories.map(c => ({ id: c.id, key: c.id, name_ar: c.name_ar, name_en: c.name_en || '' }))); setGone([]); } }, [open, categories]);
  if (!open) return null;
  const move = (i: number, by: number) => setList(l => { const n = [...l], [x] = n.splice(i, 1); n.splice(i + by, 0, x); return n; });
  const edit = (i: number, p: object) => setList(l => l.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const save = () => run(async () => {
    const db = sb();
    for (const [i, c] of list.entries()) {
      if (!c.name_ar.trim()) continue;
      const row = { name_ar: c.name_ar.trim(), name_en: c.name_en.trim() || null, sort: (i + 1) * 10 }, before = categories.find(x => x.id === c.id);
      if (before && before.name_ar === row.name_ar && (before.name_en || null) === row.name_en && before.sort === row.sort) continue;
      const { error } = c.id ? await db.from('menu_categories').update(row).eq('id', c.id) : await db.from('menu_categories').insert({ ...row, tenant_id: tenant.id });
      if (error) throw new Error(error.message);
    }
    if (gone.length) { const { error } = await db.from('menu_categories').delete().in('id', gone); if (error) throw new Error(error.message); }
    await onSaved(); onClose();
  }, t('Saved'));
  return (
    <Drawer open onClose={onClose} title={t('Sections')} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="gold" busy={busy} onClick={save}>{t('Save')}</Button></>}>
      <p className="mb-4 text-sm leading-relaxed text-muted">{t('Customers see them in this order. Put what they ask for most at the top.')}</p>
      <ul className="space-y-2">
        {list.map((c, i) => {
          const n = c.id ? counts.get(c.id) || 0 : 0;
          return (
            <li key={c.key} className="flex items-center gap-1.5">
              <Input value={c.name_ar} aria-label={t('Section’s name')} placeholder="ألبان وأجبان" onChange={e => edit(i, { name_ar: e.target.value })} />
              <Input dir="ltr" value={c.name_en} aria-label={t('Name in English (optional)')} placeholder="Dairy" className="hidden sm:block" onChange={e => edit(i, { name_en: e.target.value })} />
              <span className="w-10 shrink-0 text-center text-xs tabular-nums text-muted">{n}</span>
              <button type="button" disabled={!i} onClick={() => move(i, -1)} aria-label={t('Up')} className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-paper-sunk disabled:opacity-30"><ArrowUp className="size-4" /></button>
              <button type="button" disabled={i === list.length - 1} onClick={() => move(i, 1)} aria-label={t('Down')} className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-paper-sunk disabled:opacity-30"><ArrowDown className="size-4" /></button>
              <button type="button" disabled={n > 0} title={n ? t('Move its products to another section first.') : undefined} onClick={() => { if (c.id) setGone(g => [...g, c.id!]); setList(l => l.filter((_, k) => k !== i)); }} aria-label={t('Delete')}
                className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-critical-wash hover:text-critical disabled:opacity-30"><Trash2 className="size-4" /></button>
            </li>
          );
        })}
      </ul>
      <Button variant="outline" className="mt-4" onClick={() => setList(l => [...l, { id: null, key: String(Date.now()), name_ar: '', name_en: '' }])}><Plus className="size-4" aria-hidden /> {t('Add a section')}</Button>
    </Drawer>
  );
}
