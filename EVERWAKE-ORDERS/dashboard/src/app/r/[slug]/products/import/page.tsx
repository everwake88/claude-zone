'use client';
import { ArrowLeft, CheckCircle2, Download, FileSpreadsheet } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { itemName } from '@/components/shop/bits';
import { useBoard } from '@/components/shop/useBoard';
import { useTenant } from '@/components/tenant';
import { Button, Card, Field, PageHeader, Select, Spinner, useAction, useToast } from '@/components/ui';
import { cx, money } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import { countsThere, stockChanged } from '@/lib/shop';
import { COLS, guess, readSheet, TEMPLATE, toRows, type Col } from '@/lib/sheet';
import { sb } from '@/lib/supabase/client';

// The shop's products from the sheet it already has: choose the file, check which column is which, save
export default function ImportProducts() {
  const { tenant, base, can, stock } = useTenant();
  const { t, lang } = useLang();
  const toast = useToast();
  const { busy, run } = useAction();
  const { board, branches, ready, refresh, refreshAround } = useBoard('');
  const [name, setName] = useState('');
  const [raw, setRaw] = useState<string[][] | null>(null);
  const [head, setHead] = useState(0);
  const [map, setMap] = useState<Partial<Record<Col, number>>>({});
  const [branch, setBranch] = useState('');
  const [reading, setReading] = useState(false);
  const [over, setOver] = useState(false);
  const [done, setDone] = useState<{ created: number; updated: number; categories: number; counted: number } | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const rows = useMemo(() => (raw ? toRows(raw, head, map) : []), [raw, head, map]);
  if (!can.edit) return <p className="text-sm text-muted">{t('Only owners and managers can add products.')}</p>;
  if (!ready) return <Spinner />;
  const counts = !(stock.cashier === 'program' && countsThere(board?.program));
  const at = branch || (branches.length === 1 ? branches[0].id : '');

  const open = async (f?: File) => {
    if (!f) return;
    setReading(true); setDone(null);
    try {
      const r = await readSheet(f);
      if (r.length < 2) throw new Error(t('This sheet is empty.'));
      const g = guess(r);
      setRaw(r); setHead(g.head); setMap(g.map); setName(f.name);
    } catch (e) { toast(t(e instanceof Error ? e.message : String(e)), 'critical'); }
    setReading(false);
  };
  const noPrice = rows.filter(r => r.price == null).length, noCode = rows.filter(r => !r.barcode).length;
  const withQty = map.quantity != null && counts;
  const save = () => run(async () => {
    const { data, error } = await sb().rpc('products_import', { p_tenant: tenant.id, p_rows: rows.map(r => ({ ...r, quantity: withQty ? r.quantity : null })), p_branch: withQty && at ? at : null });
    if (error) throw new Error(error.message);
    const r = data as { ok: boolean; created: number; updated: number; categories: number; counted: number };
    if (!r.ok) throw new Error(t('One sheet can hold 20,000 products. Split it in two.'));
    stockChanged(); await Promise.all([refresh(), refreshAround()]);
    setDone(r); setRaw(null);
  });
  const column = (i: number) => raw?.[head]?.[i]?.trim() || t('Column {n}', { n: i + 1 });

  return (
    <div className="space-y-5">
      <Link href={`${base}/products`} className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4 rtl:rotate-180" aria-hidden /> {t('Products')}</Link>
      <PageHeader title={t('Products from an Excel sheet')} subtitle={t('The sheet your cashier program exports works as it is. Products you already have are updated, and nothing is deleted.')} />
      {done ? (
        <Card>
          <div className="flex items-start gap-3"><CheckCircle2 className="mt-0.5 size-6 shrink-0 text-positive" aria-hidden /><div>
            <p className="text-lg font-semibold text-ink">{t('{n} products added, {m} updated', { n: done.created, m: done.updated })}</p>
            <p className="mt-1 text-sm text-muted">{[done.categories ? t('{n} new sections', { n: done.categories }) : '', done.counted ? t('{n} products counted', { n: done.counted }) : ''].filter(Boolean).join('، ')}</p>
            <div className="mt-4 flex flex-wrap gap-2"><Link href={`${base}/products`}><Button variant="gold">{t('See the products')}</Button></Link>{!done.counted && counts && <Link href={`${base}/stock`}><Button variant="outline">{t('Count the shelves')}</Button></Link>}</div></div></div>
        </Card>
      ) : !raw ? (
        <Card>
          <input ref={pick} type="file" accept=".xlsx,.csv,.txt,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" className="hidden" onChange={e => { open(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" onClick={() => pick.current?.click()} disabled={reading} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); open(e.dataTransfer.files[0]); }}
            className={cx('flex w-full flex-col items-center gap-2 rounded-[var(--ui-radius-inner)] border-2 border-dashed px-6 py-12 text-center hover:border-gold focus-visible:border-gold focus-visible:outline-none', over ? 'border-gold bg-gold-wash' : 'border-hairline')}>
            {reading ? <Spinner /> : <><FileSpreadsheet className="size-8 text-muted" strokeWidth={1.5} aria-hidden /><span className="font-semibold text-ink">{t('Choose the sheet')}</span><span className="text-sm text-muted">{t('Excel (.xlsx) or CSV. It needs the products’ names; barcodes and prices if you have them.')}</span></>}
          </button>
          <p className="mt-4 text-sm text-muted">{t('No sheet yet?')} <a className="font-medium text-gold-ink underline underline-offset-2" download="products.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`}><Download className="me-1 inline size-4" aria-hidden />{t('Download an empty one to fill in')}</a></p>
        </Card>
      ) : <>
        <Card title={t('Which column is which?')} action={<Button size="sm" variant="ghost" onClick={() => setRaw(null)}>{t('Another sheet')}</Button>}>
          <p className="mb-4 text-sm text-muted">{t('{file}: we matched what we could. Correct anything that is wrong.', { file: name })}</p>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {COLS.filter(c => counts || c.key !== 'quantity').map(c => (
              <Field key={c.key} label={t(c.label)}>
                <Select value={map[c.key] ?? ''} onChange={e => setMap(m => { const n = { ...m }; if (e.target.value === '') delete n[c.key]; else n[c.key] = Number(e.target.value); return n; })}>
                  <option value="">{t('Not in the sheet')}</option>{(raw[head] || []).map((_, i) => <option key={i} value={i}>{column(i)}</option>)}
                </Select>
              </Field>
            ))}
            {withQty && branches.length > 1 && <Field label={t('The quantities are for')}><Select value={at} onChange={e => setBranch(e.target.value)}><option value="">{t('Leave the quantities out')}</option>{branches.map(b => <option key={b.id} value={b.id}>{itemName(b, lang)}</option>)}</Select></Field>}
          </div>
        </Card>
        {map.name == null ? <p role="alert" className="text-sm font-medium text-critical">{t('Choose the column that holds the products’ names.')}</p> : (
          <Card title={t('{n} products in the sheet', { n: rows.length })}>
            <div className="-mx-5 overflow-x-auto"><table className="w-full text-sm sm:min-w-[560px]">
              <thead className="border-b border-hairline text-xs text-muted"><tr>{(['Name', 'Barcode', 'Section', 'Price', 'How many are left'] as const).slice(0, withQty ? 5 : 4).map((h, i) => <th key={h} className={cx('px-3 py-2 font-medium first:ps-5 last:pe-5 sm:px-5', i > 2 ? 'text-end' : 'text-start', i === 2 && 'max-sm:hidden')}>{t(h)}</th>)}</tr></thead>
              <tbody className="divide-y divide-hairline/70">{rows.slice(0, 8).map((r, i) => (
                <tr key={i}><td className="py-2 pe-3 ps-5 text-ink sm:pe-5"><bdi>{r.name}</bdi></td><td className="px-3 py-2 tabular-nums text-muted sm:px-5"><bdi dir="ltr">{r.barcode || '—'}</bdi></td><td className="px-5 py-2 text-muted max-sm:hidden"><bdi>{r.category || '—'}</bdi></td>
                  <td className="px-3 py-2 text-end tabular-nums text-ink last:pe-5 sm:px-5">{r.price == null ? <span className="text-critical">{t('No price')}</span> : `${money(r.price, tenant.currency_symbol)}${r.unit === 'kg' ? ` ${t('a kilo')}` : ''}`}</td>{withQty && <td className="py-2 pe-5 ps-3 sm:ps-5 text-end tabular-nums text-ink">{r.quantity ?? '—'}</td>}</tr>))}</tbody>
            </table></div>
            {rows.length > 8 && <p className="mt-2 text-xs text-muted">{t('and {n} more', { n: rows.length - 8 })}</p>}
            <ul className="mt-4 space-y-1 text-sm">
              {noPrice > 0 && <li className="text-caution">{t('{n} products have no price: customers can’t order them until you write it.', { n: noPrice })}</li>}
              {noCode > 0 && <li className="text-muted">{t('{n} products have no barcode: find them by name at the till.', { n: noCode })}</li>}
              {withQty && !at && <li className="text-caution">{t('Choose which branch the quantities are for, or they are left out.')}</li>}
            </ul>
            <Button variant="gold" className="mt-5" busy={busy} disabled={!rows.length} onClick={save}>{t('Save {n} products', { n: rows.length })}</Button>
          </Card>
        )}
      </>}
    </div>
  );
}
