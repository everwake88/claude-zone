'use client';
import { FileSpreadsheet, LayoutList, Plus } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PageGuide } from '@/components/guide';
import { itemName, SearchBox, STATE, Thumb, useWindowed } from '@/components/shop/bits';
import { ProductEditor } from '@/components/shop/ProductEditor';
import { Scanner } from '@/components/shop/Scanner';
import { Sections } from '@/components/shop/Sections';
import { useBoard } from '@/components/shop/useBoard';
import { useTenant } from '@/components/tenant';
import { Button, Empty, PageHeader, Select, Spinner, Switch, useAction, useToast } from '@/components/ui';
import { cx, money } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import { amount, byBarcode, countsThere, useSearch, type ShelfItem } from '@/lib/shop';
import { sb } from '@/lib/supabase/client';

type Miss = '' | 'price' | 'photo' | 'barcode' | 'off';

// What the shop sells: each product's barcode, price, section and photo, and whether customers can order it
export default function ProductsPage() {
  const { tenant, base, can, stock } = useTenant();
  const { t, lang } = useLang();
  const toast = useToast();
  const { busy, run } = useAction();
  const { board, error, ready, refresh, branches, categories, refreshAround } = useBoard('');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [miss, setMiss] = useState<Miss>('');
  const [camera, setCamera] = useState(false);
  const [edit, setEdit] = useState<ShelfItem | 'new' | null>(null);
  const [sections, setSections] = useState(false);
  const items = useMemo(() => board?.items || [], [board]);
  const lacks = (i: ShelfItem, m: Miss) => m === '' || (m === 'price' ? i.price == null : m === 'photo' ? !i.photo : m === 'barcode' ? !i.barcodes?.length : !!i.off);
  const scoped = useMemo(() => items.filter(i => (!cat || (cat === '-' ? !i.cat : i.cat === cat)) && lacks(i, miss)), [items, cat, miss]);
  const rows = useSearch(scoped, q);
  const find = useMemo(() => byBarcode(items), [items]);
  const inCat = useMemo(() => { const m = new Map<string, number>(); items.forEach(i => i.cat && m.set(i.cat, (m.get(i.cat) || 0) + 1)); return m; }, [items]);
  const { n, end } = useWindowed(rows.length, `${q}|${cat}|${miss}`);
  // a link from the stock page (…/products?p=<id>) opens that product; ?new=1 a new one
  const linked = useRef(false);
  useEffect(() => {
    if (linked.current || !board) return;
    linked.current = true;
    const p = new URLSearchParams(window.location.search), hit = board.items.find(i => i.id === p.get('p'));
    if (hit) setEdit(hit); else if (p.get('new')) setEdit('new');
  }, [board]);

  if (!ready) return <Spinner />;
  if (!board) return <Empty title={t('The products could not load')}>{error || t('Run the latest database update to see this.')}</Empty>;
  const noPrice = items.filter(i => i.price == null).length, noPhoto = items.filter(i => !i.photo).length, noCode = items.filter(i => !i.barcodes?.length).length, off = items.filter(i => i.off).length;
  const catName = (id?: string) => { const c = categories.find(x => x.id === id); return c ? itemName(c, lang) : ''; };
  const show = (i: ShelfItem, on: boolean) => run(async () => {
    const { error: e } = await sb().from('menu_items').update({ is_available: on, ...(on ? { orderable: true } : {}) }).eq('id', i.id);
    if (e) throw new Error(e.message);
    await refresh();
  });
  const counts = !(stock.cashier === 'program' && countsThere(board.program));
  const finding = !items.length ? t('Bring them from an Excel sheet, from your cashier program, or add them one by one.')
    : noPrice ? t('{n} products, and {m} of them have no price, so customers can’t order those.', { n: items.length, m: noPrice })
    : noPhoto ? t('{n} products. {m} have no photo: customers order more from the ones they can see.', { n: items.length, m: noPhoto }) : t('{n} products, all with a price and a photo.', { n: items.length });

  return (
    <div className="space-y-5 pb-4">
      <PageHeader title={t('Products')} subtitle={<span className="text-[15px] text-ink/75">{finding}</span>}
        actions={can.edit && <>
          {items.length > 0 && <Button variant="ghost" onClick={() => setSections(true)}><LayoutList className="size-4" aria-hidden /> {t('Sections')}</Button>}
          <Link href={`${base}/products/import`}><Button variant="outline"><FileSpreadsheet className="size-4" aria-hidden /> {t('From an Excel sheet')}</Button></Link>
          <Button variant="gold" onClick={() => setEdit('new')}><Plus className="size-4" aria-hidden /> {t('Add a product')}</Button></>} />
      <PageGuide id="products" steps={[
        t('Bring the products you already have: an Excel sheet, or your cashier program in Settings.'),
        t('Every product needs a price. The barcode is what the till and the count read.'),
        t('Switch one off to hide it from customers. It stays in your stock.')
      ]} />
      {!items.length ? (
        <Empty title={t('No products yet')} action={can.edit && <div className="flex flex-wrap justify-center gap-2"><Link href={`${base}/products/import`}><Button variant="gold"><FileSpreadsheet className="size-4" aria-hidden /> {t('From an Excel sheet')}</Button></Link>
          <Link href={`${base}/settings/pos`}><Button variant="outline">{t('From my cashier program')}</Button></Link><Button variant="outline" onClick={() => setEdit('new')}>{t('Add one by hand')}</Button></div>}>
          {t('The quickest way is the sheet your cashier program exports: names, barcodes and prices.')}</Empty>
      ) : <>
        {camera && <Scanner className="h-56 max-w-xl" onClose={() => setCamera(false)} onScan={c => { const i = find(c); if (i) { setEdit(i); setCamera(false); } else toast(t('No product has this barcode: {code}', { code: c }), 'critical'); return !!i; }} />}
        <div className="flex flex-wrap gap-2.5">
          <SearchBox value={q} onChange={setQ} placeholder={t('Find a product by name or barcode')} onScan={() => setCamera(true)} className="min-w-0 flex-1 basis-72" />
          <Select value={cat} onChange={e => setCat(e.target.value)} aria-label={t('Section')} className="!h-11 !w-[calc(50%-5px)] sm:!w-52"><option value="">{t('All sections')}</option>{categories.map(c => <option key={c.id} value={c.id}>{itemName(c, lang)} ({inCat.get(c.id) || 0})</option>)}<option value="-">{t('No section')}</option></Select>
          <Select value={miss} onChange={e => setMiss(e.target.value as Miss)} aria-label={t('What is missing')} className="!h-11 !w-[calc(50%-5px)] sm:!w-52"><option value="">{t('All of them')}</option>
            <option value="price">{t('Without a price')} ({noPrice})</option><option value="photo">{t('Without a photo')} ({noPhoto})</option><option value="barcode">{t('Without a barcode')} ({noCode})</option><option value="off">{t('Hidden from customers')} ({off})</option></Select>
        </div>
        {!rows.length ? <Empty title={t('No product here')} action={<Button variant="outline" onClick={() => { setQ(''); setMiss(''); setCat(''); }}>{t('Show them all')}</Button>}>{t('Nothing matches what you searched for.')}</Empty> : (
          <div className="ew-card overflow-hidden">
            <table className="w-full text-sm">
              <thead className="border-b border-hairline text-xs text-muted"><tr>
                <th className="px-4 py-2.5 text-start font-medium">{t('Product')}</th>
                <th className="hidden px-3 py-2.5 text-start font-medium lg:table-cell">{t('Barcode')}</th>
                <th className="hidden px-3 py-2.5 text-start font-medium md:table-cell">{t('Section')}</th>
                <th className="hidden px-3 py-2.5 text-end font-medium sm:table-cell">{t('On the shelf')}</th>
                <th className="px-3 py-2.5 text-end font-medium">{t('Price')}</th>
                <th className="px-4 py-2.5 text-end font-medium"><span className="sr-only sm:not-sr-only">{t('Customers see it')}</span></th></tr></thead>
              <tbody className="divide-y divide-hairline/70">
                {rows.slice(0, n).map(i => (
                  <tr key={i.id} onClick={() => can.edit && setEdit(i)} className={cx(can.edit && 'cursor-pointer hover:bg-paper/70')}>
                    <td className="px-4 py-2.5"><div className="flex items-center gap-3"><Thumb src={i.photo} />
                      <div className="min-w-0"><button type="button" className="line-clamp-2 text-start font-medium text-ink focus-visible:underline focus-visible:outline-none" dir="auto">{itemName(i, lang)}</button>
                        <p className="truncate text-xs text-muted md:hidden">{catName(i.cat)}</p></div></div></td>
                    <td className="hidden px-3 py-2.5 tabular-nums text-muted lg:table-cell"><bdi dir="ltr">{i.barcodes?.[0] || '—'}</bdi>{(i.barcodes?.length || 0) > 1 && ` +${i.barcodes!.length - 1}`}</td>
                    <td className="hidden px-3 py-2.5 text-muted md:table-cell">{catName(i.cat) || '—'}</td>
                    <td className={cx('hidden px-3 py-2.5 text-end font-medium tabular-nums sm:table-cell', STATE[i.state].text)}>{i.left == null ? <span className="font-normal">{t('not counted')}</span> : amount(i.left, i.unit, t)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-end font-semibold tabular-nums text-ink">{i.price == null ? <span className="font-medium text-critical">{t('No price')}</span> : money(i.price, tenant.currency_symbol)}</td>
                    <td className="px-4 py-2.5 text-end" onClick={e => e.stopPropagation()}><Switch checked={!i.off} disabled={!can.edit || busy} onChange={v => show(i, v)} label={t('Show {name} to customers', { name: itemName(i, lang) })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {end}
          </div>
        )}
      </>}
      <ProductEditor item={edit} items={items} categories={categories} branches={branches} low={board.settings.low_at} counts={counts} onClose={() => setEdit(null)} onSaved={() => Promise.all([refresh(), refreshAround()])} />
      <Sections open={sections} categories={categories} counts={inCat} onClose={() => setSections(false)} onSaved={refreshAround} />
    </div>
  );
}
