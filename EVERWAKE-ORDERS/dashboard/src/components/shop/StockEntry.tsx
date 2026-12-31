'use client';
import { Minus, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTenant } from '@/components/tenant';
import { Button, Drawer, Field, Input, Select, useAction } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { amount, stockChanged, uid, type ShelfItem, type StockKind } from '@/lib/shop';
import { sb } from '@/lib/supabase/client';
import type { Branch } from '@/lib/types';
import { FindProduct, itemName, Thumb } from './bits';

interface Line { item: ShelfItem; qty: string }
export interface EntryStart { kind: StockKind; lines?: { item: ShelfItem; qty?: number }[]; camera?: boolean }

const WORDS: Record<StockKind, { title: string; hint: string; save: string; done: string; line: string }> = {
  delivery: { title: 'Record a delivery', hint: 'Add each product that arrived and how many. They go on top of what is on the shelf.', save: 'Add to the stock', done: 'Delivery added to the stock', line: 'How many arrived' },
  count: { title: 'Count the shelves', hint: 'Scan a product, count it, write the number. It replaces what was written here.', save: 'Save the count', done: 'Count saved', line: 'How many you counted' },
  waste: { title: 'Take off damaged products', hint: 'Broken, expired or missing products: they come off the stock and don’t count as sold.', save: 'Take off the stock', done: 'Taken off the stock', line: 'How many' }
};

// What the shop writes in its stock: a supplier's delivery, a count of the shelves, or products that are gone
export function StockEntry({ start, items, branches, branch, onClose, onSaved }: {
  start: EntryStart | null; items: ShelfItem[]; branches: Branch[]; branch: string; onClose: () => void; onSaved: () => void;
}) {
  const { tenant, can } = useTenant();
  const { t, lang } = useLang();
  const { busy, run } = useAction();
  const [lines, setLines] = useState<Line[]>([]);
  const [at, setAt] = useState('');
  const [supplier, setSupplier] = useState('');
  const [cost, setCost] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const ref = useRef('');
  const focus = useRef<string | null>(null);
  useEffect(() => {
    if (!start) return;
    // one number for this entry: pressing Save twice, or again after the internet drops, writes it once
    ref.current = uid();
    setLines((start.lines || []).map(l => ({ item: l.item, qty: l.qty != null ? String(l.qty) : '' })));
    setAt(branch || (branches.length === 1 ? branches[0].id : '')); setSupplier(''); setCost(''); setNote(''); setProblem('');
  }, [start, branch, branches]);
  if (!start) return null;
  const w = WORDS[start.kind], count = start.kind === 'count';
  const leftAt = (i: ShelfItem) => (at ? i.at?.[at] : i.left);
  const set = (id: string, qty: string) => setLines(l => l.map(x => (x.item.id === id ? { ...x, qty } : x)));
  const step = (l: Line, by: number) => set(l.item.id, String(Math.max(count ? 0 : 1, Math.round(((Number(l.qty) || 0) + by) * 1000) / 1000)));
  const add = (item: ShelfItem) => {
    const has = lines.find(l => l.item.id === item.id);
    // scanned again: one more of it (not when counting, where the number is written)
    if (has) { if (!count) step(has, 1); else focus.current = item.id; setLines(l => [...l]); return; }
    focus.current = item.id;
    setLines(l => [{ item, qty: count || item.unit === 'kg' ? '' : '1' }, ...l]);
  };
  const close = () => { if (!lines.some(l => l.qty) || start.lines || confirm(t('Close without saving?'))) onClose(); };
  const save = () => {
    if (!at) { setProblem(t('Choose the branch.')); return; }
    if (!lines.length) { setProblem(t('Add at least one product.')); return; }
    if (lines.some(l => l.qty.trim() === '' || !(Number(l.qty) >= 0) || (!count && Number(l.qty) === 0))) { setProblem(t('Write how many for each product.')); return; }
    setProblem('');
    run(async () => {
      const { data, error } = await sb().rpc('stock_change', { p_tenant: tenant.id, p: { branch_id: at, kind: start.kind, ref: ref.current, supplier, total_cost: cost, note,
        lines: lines.map(l => ({ item_id: l.item.id, qty: Number(l.qty) })) } });
      if (error) throw new Error(error.message);
      if (!(data as { ok: boolean }).ok) throw new Error(t('Write how many for each product.'));
      stockChanged(); onSaved(); onClose();
    }, t(w.done));
  };

  return (
    <Drawer open onClose={close} title={t(w.title)}
      footer={<><Button variant="ghost" onClick={close}>{t('Cancel')}</Button><Button variant="gold" busy={busy} onClick={save}>{t(w.save)}</Button></>}>
      <div className="space-y-5">
        <p className="text-sm leading-relaxed text-muted">{t(w.hint)}</p>
        {branches.length > 1 && (
          <Field label={start.kind === 'delivery' ? t('Which branch did it arrive at?') : t('Branch')}>
            <Select value={at} onChange={e => setAt(e.target.value)}>
              <option value="">{t('Choose a branch')}</option>
              {branches.map(b => <option key={b.id} value={b.id}>{itemName(b, lang)}</option>)}
            </Select>
          </Field>
        )}
        <FindProduct items={items} onPick={add} open={start.camera} />
        {lines.length > 0 && (
          <ul className="divide-y divide-hairline/70 border-y border-hairline/70">
            {lines.map(l => {
              const left = leftAt(l.item), n = Number(l.qty) || 0, box = !count && l.item.case && l.item.case > 1 ? l.item.case : 0;
              const after = start.kind === 'delivery' ? (left ?? 0) + n : start.kind === 'waste' && left != null ? left - n : null;
              return (
                <li key={l.item.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                  <Thumb src={l.item.photo} />
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="truncate text-sm font-medium text-ink" dir="auto">{itemName(l.item, lang)}</p>
                    <p className="text-xs text-muted">
                      {left == null ? t('not counted yet') : t('{q} on the shelf now', { q: amount(left, l.item.unit, t) })}
                      {after != null && n > 0 && <> · <b className="font-semibold text-ink">{t('{q} after', { q: amount(after, l.item.unit, t) })}</b></>}
                      {count && l.qty !== '' && left != null && n !== left && <> · <b className={n < left ? 'font-semibold text-critical' : 'font-semibold text-ink'}>{n < left ? t('{q} missing', { q: amount(left - n, l.item.unit, t) }) : t('{q} more', { q: amount(n - left, l.item.unit, t) })}</b></>}
                    </p>
                    {box > 0 && <button type="button" onClick={() => step(l, l.qty === '1' ? box - 1 : box)} className="mt-1 inline-flex h-8 items-center rounded-full border border-hairline bg-white px-3 text-xs font-medium text-ink hover:bg-paper active:scale-[.97]">{t('+ a carton of {n}', { n: box })}</button>}
                  </div>
                  <div className="flex items-center gap-1">
                    {l.item.unit !== 'kg' && <button type="button" onClick={() => step(l, -1)} aria-label={t('One less')} className="flex size-10 items-center justify-center rounded-full text-ink hover:bg-paper-sunk active:scale-95"><Minus className="size-4" /></button>}
                    <input type="number" inputMode="decimal" min={0} step={l.item.unit === 'kg' ? 0.001 : 1} value={l.qty} onChange={e => set(l.item.id, e.target.value)}
                      ref={el => { if (el && focus.current === l.item.id) { focus.current = null; if (count || l.item.unit === 'kg') { el.focus(); el.select(); } } }}
                      aria-label={`${t(w.line)}: ${itemName(l.item, lang)}`} placeholder="0"
                      className="h-10 w-20 rounded-[var(--ui-field-radius)] border border-hairline bg-white text-center text-base font-semibold tabular-nums text-ink focus:border-gold focus:outline-none focus:ring-4 focus:ring-gold/15" />
                    {l.item.unit === 'kg' ? <span className="w-10 text-sm text-muted">{t('kg')}</span>
                      : <button type="button" onClick={() => step(l, 1)} aria-label={t('One more')} className="flex size-10 items-center justify-center rounded-full text-ink hover:bg-paper-sunk active:scale-95"><Plus className="size-4" /></button>}
                    <button type="button" onClick={() => setLines(x => x.filter(y => y.item.id !== l.item.id))} aria-label={t('Remove {name}', { name: itemName(l.item, lang) })} className="flex size-10 items-center justify-center rounded-full text-muted hover:bg-critical-wash hover:text-critical active:scale-95"><X className="size-4" /></button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {start.kind === 'delivery' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('Supplier (optional)')}><Input value={supplier} onChange={e => setSupplier(e.target.value)} /></Field>
            {can.edit && <Field label={t('What it cost, in total ({currency}, optional)', { currency: tenant.currency_symbol })}><Input type="number" min={0} inputMode="decimal" value={cost} onChange={e => setCost(e.target.value)} /></Field>}
          </div>
        )}
        {start.kind !== 'count' && <Field label={t('Note (optional)')}><Input value={note} onChange={e => setNote(e.target.value)} /></Field>}
        {problem && <p role="alert" className="text-sm font-medium text-critical">{problem}</p>}
      </div>
    </Drawer>
  );
}
