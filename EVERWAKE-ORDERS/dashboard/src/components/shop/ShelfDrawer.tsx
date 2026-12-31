'use client';
import { ClipboardCheck, PackageMinus, Truck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useTenant } from '@/components/tenant';
import { Button, Drawer, Field, Input, Spinner, useAction } from '@/components/ui';
import { cx, dateTime } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import { amount, stockChanged, type Move, type ShelfItem, type StockKind } from '@/lib/shop';
import { sb } from '@/lib/supabase/client';
import type { Branch } from '@/lib/types';
import { itemName, STATE, Thumb } from './bits';

type T = (k: string, v?: Record<string, string | number>) => string;
const what = (m: Move, t: T): string => ({
  order: t('Online order {no}', { no: m.order_no || '' }), order_back: t('Order {no} cancelled: back on the shelf', { no: m.order_no || '' }),
  till: t('Sold in the shop'), till_back: t('Sale cancelled: back on the shelf'), pos: t('Sold at the cashier'), pos_in: t('Changed in the cashier program'),
  delivery: m.supplier ? t('Delivery from {name}', { name: m.supplier }) : t('Delivery'), count: t('Counted'), waste: t('Damaged or missing') })[m.kind];

// One product on the shelf: how many at each branch, when it is low, and every change to it with who made it
export function ShelfDrawer({ item, branches, low, entries, onClose, onEntry, onSaved }: {
  item: ShelfItem | null; branches: Branch[]; low: number; entries: boolean; onClose: () => void; onEntry: (k: StockKind, i: ShelfItem) => void; onSaved: () => void;
}) {
  const { tenant, can, base } = useTenant();
  const { t, lang } = useLang();
  const { busy, run } = useAction();
  const [moves, setMoves] = useState<Move[] | null>(null);
  const [lowAt, setLowAt] = useState('');
  const [box, setBox] = useState('');
  useEffect(() => {
    if (!item) return;
    setMoves(null); setLowAt(item.low_at != null ? String(item.low_at) : ''); setBox(item.case != null ? String(item.case) : '');
    sb().rpc('stock_item', { p_item: item.id, p_branch: null }).then(({ data }) => setMoves((data as { moves: Move[] } | null)?.moves || []));
  }, [item]);
  if (!item) return null;
  const dirty = lowAt !== (item.low_at != null ? String(item.low_at) : '') || box !== (item.case != null ? String(item.case) : '');
  const save = () => run(async () => {
    const { error } = await sb().from('menu_items').update({ low_at: lowAt === '' ? null : Math.max(0, Number(lowAt)), case_size: Number(box) > 1 ? Math.round(Number(box)) : null }).eq('id', item.id);
    if (error) throw new Error(error.message);
    stockChanged(); onSaved(); onClose();
  }, t('Saved'));
  const nameOf = (id: string) => { const b = branches.find(x => x.id === id); return b ? itemName(b, lang) : ''; };
  const s = STATE[item.state];

  return (
    <Drawer open onClose={onClose} title={<span className="flex min-w-0 items-center gap-3"><Thumb src={item.photo} /><span className="truncate" dir="auto">{itemName(item, lang)}</span></span>}
      footer={<>{can.edit && <Link href={`${base}/products?p=${item.id}`} className="me-auto"><Button variant="ghost">{t('Edit the product')}</Button></Link>}
        {dirty && can.edit ? <Button variant="gold" busy={busy} onClick={save}>{t('Save')}</Button> : <Button variant="outline" onClick={onClose}>{t('Close')}</Button>}</>}>
      <div className="space-y-6">
        <div>
          {item.left == null ? <p className="text-lg font-semibold text-muted">{t('Nobody has counted it yet')}</p>
            : <p className="text-sm text-muted"><b className={cx('me-2 text-4xl font-bold tabular-nums tracking-[-0.02em]', s.text)}>{amount(item.left, item.unit, t)}</b>{t('on the shelf')}</p>}
          {branches.length > 1 && item.at && (
            <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm">
              {branches.map(b => { const q = item.at?.[b.id]; return [
                <dt key={b.id} className="text-muted">{itemName(b, lang)}</dt>,
                <dd key={`${b.id}q`} className={cx('text-end font-semibold tabular-nums', q != null && q <= 0 ? 'text-critical' : 'text-ink')}>{q == null ? <span className="font-normal text-muted">{t('not counted yet')}</span> : amount(Math.max(0, q), item.unit, t)}</dd>]; })}
            </dl>
          )}
          {item.under && <p className="mt-2 text-sm text-caution">{t('More was sold than was written here. Count it again so the number is right.')}</p>}
          {entries && (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="gold" onClick={() => onEntry('delivery', item)}><Truck className="size-4" aria-hidden /> {t('Delivery arrived')}</Button>
              <Button variant="outline" onClick={() => onEntry('count', item)}><ClipboardCheck className="size-4" aria-hidden /> {t('Count it')}</Button>
              <Button variant="outline" onClick={() => onEntry('waste', item)}><PackageMinus className="size-4" aria-hidden /> {t('Damaged')}</Button>
            </div>
          )}
        </div>

        {can.edit && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('Tell me when it reaches')} hint={t('Empty = {n}, the number in Settings.', { n: low })}><Input type="number" min={0} inputMode="decimal" value={lowAt} placeholder={String(low)} onChange={e => setLowAt(e.target.value)} /></Field>
            <Field label={t('How many in a carton')} hint={t('What to order is then rounded to whole cartons.')}><Input type="number" min={1} inputMode="numeric" value={box} onChange={e => setBox(e.target.value)} /></Field>
          </div>
        )}

        <section>
          <h3 className="mb-1 text-sm font-semibold text-ink">{t('What happened to it')}</h3>
          {!moves ? <Spinner /> : !moves.length ? <p className="py-3 text-sm text-muted">{t('Nothing yet. Sales, deliveries and counts show here.')}</p> : (
            <ul className="divide-y divide-hairline/70">
              {moves.map(m => (
                <li key={m.id} className={cx('flex items-start gap-3 py-2.5 text-sm', m.undone && 'opacity-55')}>
                  <div className="min-w-0 flex-1">
                    <p className={cx('text-ink', m.undone && 'line-through')} dir="auto">{what(m, t)}</p>
                    <p className="text-xs text-muted">{[dateTime(m.at, tenant.timezone), branches.length > 1 && nameOf(m.branch_id), m.by, m.note].filter(Boolean).join('، ')}</p>
                  </div>
                  <p className="shrink-0 text-end tabular-nums"><b className="font-semibold text-ink" dir="ltr">{m.qty > 0 ? '+' : ''}{Math.round(m.qty * 1000) / 1000}</b>
                    {m.left != null && <span className="block text-xs text-muted">{t('{q} left', { q: amount(m.left, item.unit, t) })}</span>}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Drawer>
  );
}
