'use client';
import { ImagePlus, ScanBarcode, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTenant } from '@/components/tenant';
import { Button, Checkbox, Drawer, Field, Input, Select, useAction } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { barcode, plain, stockChanged, uid, type ShelfItem } from '@/lib/shop';
import { sb } from '@/lib/supabase/client';
import type { Branch, Category, ItemMedia } from '@/lib/types';
import { itemName, Thumb } from './bits';
import { Scanner } from './Scanner';

// a photo from a phone is several megabytes; the shelf needs a small one
async function shrink(file: File): Promise<Blob> {
  try {
    const img = await createImageBitmap(file), k = Math.min(1, 900 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('photo'))), 'image/jpeg', 0.85));
  } catch { return file; }
}

interface Draft { codes: string[]; code: string; name_ar: string; name_en: string; cat: string; newCat: string; unit: 'piece' | 'kg'; price: string; low: string; box: string; on: boolean; about: string }
const EMPTY: Draft = { codes: [], code: '', name_ar: '', name_en: '', cat: '', newCat: '', unit: 'piece', price: '', low: '', box: '', on: true, about: '' };

// One product: its barcode, name, price, photo, and (when it is new) how many are on the shelf
export function ProductEditor({ item, items, categories, branches, low, counts, onClose, onSaved }: {
  item: ShelfItem | 'new' | null; items: ShelfItem[]; categories: Category[]; branches: Branch[]; low: number; counts: boolean; onClose: () => void; onSaved: () => Promise<unknown>;
}) {
  const { tenant } = useTenant();
  const { t, lang } = useLang();
  const { busy, run } = useAction();
  const [d, setD] = useState<Draft>(EMPTY);
  const [was, setWas] = useState('');
  const [first, setFirst] = useState<Record<string, string>>({});       // how many now, per branch (a new product)
  const [photo, setPhoto] = useState<{ url: string; file?: File; media?: ItemMedia } | null>(null);
  const [camera, setCamera] = useState(false);
  const [problem, setProblem] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const nameBox = useRef<HTMLInputElement>(null);
  const isNew = item === 'new', id = item && item !== 'new' ? item.id : null;

  const begin = (keep?: Partial<Draft>) => { const n = { ...EMPTY, ...keep }; setD(n); setWas(JSON.stringify(n)); setFirst({}); setPhoto(null); setProblem(''); };
  useEffect(() => {
    if (!item) return;
    setCamera(false);
    if (item === 'new') { begin(); return; }
    const n: Draft = { ...EMPTY, codes: item.barcodes || [], name_ar: item.name_ar, name_en: item.name_en || '', cat: item.cat || '', unit: item.unit === 'kg' ? 'kg' : 'piece',
      price: item.price != null ? String(item.price) : '', low: item.low_at != null ? String(item.low_at) : '', box: item.case != null ? String(item.case) : '', on: !item.off };
    setD(n); setWas(JSON.stringify(n)); setFirst({}); setProblem(''); setPhoto(item.photo ? { url: item.photo } : null);
    let gone = false;
    Promise.all([sb().from('menu_items').select('description_ar').eq('id', item.id).single(), sb().from('item_media').select('*').eq('item_id', item.id).order('is_primary', { ascending: false }).order('sort').limit(1)]).then(([a, m]) => {
      if (gone) return;
      const about = (a.data as { description_ar: string | null } | null)?.description_ar || '';
      setD(x => ({ ...x, about })); setWas(JSON.stringify({ ...n, about }));
      const media = (m.data as ItemMedia[] | null)?.[0];
      if (media) setPhoto({ url: media.url, media });
    });
    return () => { gone = true; };
  }, [id, isNew]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!item) return null;
  const set = (p: Partial<Draft>) => { setD(x => ({ ...x, ...p })); setProblem(''); };

  const addCode = (raw: string) => {
    const c = barcode(raw);
    if (!c) return false;
    const other = items.find(i => i.id !== id && i.barcodes?.includes(c));
    if (other) { setProblem(t('This barcode is already on {name}.', { name: itemName(other, lang) })); return false; }
    setD(x => ({ ...x, codes: x.codes.includes(c) ? x.codes : [...x.codes, c], code: '' })); setProblem('');
    return true;
  };
  const dirty = JSON.stringify(d) !== was || !!photo?.file || Object.values(first).some(Boolean);
  const close = () => { if (!dirty || confirm(t('Close without saving?'))) onClose(); };

  const save = (another: boolean) => {
    const codes = d.code.trim() ? [...d.codes, barcode(d.code)].filter(Boolean) : d.codes;
    if (!d.name_ar.trim()) { setProblem(t('Write the product’s name.')); nameBox.current?.focus(); return; }
    if (d.price.trim() === '' || !(Number(d.price) >= 0)) { setProblem(t('Write its price.')); return; }
    if (d.cat === '+' && !d.newCat.trim()) { setProblem(t('Write the new section’s name.')); return; }
    run(async () => {
      const db = sb();
      let cat = d.cat || null;
      if (d.cat === '+') {
        const same = categories.find(c => plain(c.name_ar) === plain(d.newCat));
        if (same) cat = same.id;
        else {
          const { data, error } = await db.from('menu_categories').insert({ tenant_id: tenant.id, name_ar: d.newCat.trim(), sort: Math.max(0, ...categories.map(c => c.sort || 0)) + 10 }).select('id').single();
          if (error) throw new Error(error.message);
          cat = (data as { id: string }).id;
        }
      }
      const kg = d.unit === 'kg';
      const row = { tenant_id: tenant.id, category_id: cat, name_ar: d.name_ar.trim(), name_en: d.name_en.trim() || null, unit: d.unit, qty_step: kg ? 0.25 : null, min_qty: kg ? 0.25 : null,
        price: Number(d.price), barcodes: codes, low_at: d.low === '' ? null : Number(d.low), case_size: Number(d.box) > 1 ? Math.round(Number(d.box)) : null, is_available: d.on, orderable: true, is_active: true,
        description_ar: d.about.trim() || null };
      const q = id ? db.from('menu_items').update(row).eq('id', id) : db.from('menu_items').insert(row);
      const { data, error } = await q.select('id').single();
      if (error) {
        const taken = /BARCODE_TAKEN \S+ · (.+)/.exec(error.message);
        throw new Error(taken ? t('This barcode is already on {name}.', { name: taken[1] }) : error.message);
      }
      const saved = (data as { id: string }).id;
      if (photo?.file) {
        const small = await shrink(photo.file), path = `${tenant.id}/items/${saved}/${uid()}.jpg`;
        const up = await db.storage.from('media').upload(path, small, { contentType: small.type || 'image/jpeg' });
        if (up.error) throw new Error(up.error.message);
        await db.from('item_media').update({ is_primary: false }).eq('item_id', saved);
        const { error: e } = await db.from('item_media').insert({ tenant_id: tenant.id, item_id: saved, url: db.storage.from('media').getPublicUrl(path).data.publicUrl, storage_path: path, mime: 'image/jpeg', is_primary: true, sort: 0 });
        if (e) throw new Error(e.message);
      }
      for (const [b, n] of Object.entries(first)) if (n.trim() !== '' && Number(n) >= 0) {
        const { error: e } = await db.rpc('stock_change', { p_tenant: tenant.id, p: { branch_id: b, kind: 'count', ref: uid(), lines: [{ item_id: saved, qty: Number(n) }] } });
        if (e) throw new Error(e.message);
      }
      stockChanged(); await onSaved();
      // the next product of the same delivery is usually on the same shelf
      if (another) { begin({ cat: cat || '', unit: d.unit }); nameBox.current?.focus(); } else onClose();
    }, isNew ? t('Product added') : t('Saved'));
  };
  const remove = () => {
    if (!id || !confirm(t('Remove this product? Customers can’t order it any more. Its past sales stay in your reports.'))) return;
    run(async () => {
      const { error } = await sb().from('menu_items').update({ is_active: false }).eq('id', id);
      if (error) throw new Error(error.message);
      stockChanged(); await onSaved(); onClose();
    }, t('Product removed'));
  };

  return (
    <Drawer open onClose={close} title={isNew ? t('Add a product') : <span dir="auto">{itemName(item as ShelfItem, lang)}</span>}
      footer={<>{!isNew && <Button variant="ghost" className="me-auto !text-critical" disabled={busy} onClick={remove}>{t('Remove')}</Button>}
        {isNew && <Button variant="outline" disabled={busy} onClick={() => save(true)}>{t('Save and add another')}</Button>}
        <Button variant="gold" busy={busy} onClick={() => save(false)}>{t('Save')}</Button></>}>
      <div className="space-y-5">
        <div>
          <p className="mb-1.5 text-sm font-medium text-ink" id="codes-label">{t('Barcode')}</p>
          {camera && <Scanner className="mb-2 h-48" onClose={() => setCamera(false)} onScan={c => { const ok = addCode(c); if (ok) setCamera(false); return ok; }} />}
          {d.codes.length > 0 && <ul className="mb-2 flex flex-wrap gap-2">{d.codes.map(c => (
            <li key={c} className="inline-flex h-9 items-center gap-1 rounded-full bg-paper-sunk ps-3.5 text-sm tabular-nums text-ink"><bdi dir="ltr">{c}</bdi>
              <button type="button" onClick={() => set({ codes: d.codes.filter(x => x !== c) })} aria-label={t('Remove {name}', { name: c })} className="flex size-9 items-center justify-center rounded-full text-muted hover:text-critical"><X className="size-4" /></button></li>))}</ul>}
          <div className="flex gap-2">
            <Input dir="ltr" inputMode="numeric" aria-labelledby="codes-label" value={d.code} placeholder={d.codes.length ? t('Another barcode for the same product') : '6221234567890'} onChange={e => set({ code: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (addCode(d.code)) nameBox.current?.focus(); } }} onBlur={() => { if (d.code.trim()) addCode(d.code); }} />
            {!camera && <Button variant="outline" onClick={() => setCamera(true)}><ScanBarcode className="size-4" aria-hidden /> {t('Scan')}</Button>}
          </div>
        </div>

        <div className="flex items-start gap-4">
          <button type="button" onClick={() => file.current?.click()} className="group relative shrink-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60" aria-label={photo ? t('Change the photo') : t('Add a photo')}>
            {photo ? <Thumb src={photo.url} className="size-28 border border-hairline" /> : <span className="flex size-28 flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-hairline text-xs text-muted group-hover:border-gold"><ImagePlus className="size-5" aria-hidden /> {t('Add a photo')}</span>}
          </button>
          <input ref={file} type="file" accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) setPhoto({ url: URL.createObjectURL(f), file: f }); e.target.value = ''; }} />
          <div className="min-w-0 flex-1 space-y-4">
            <Field label={t('Name')}><input ref={nameBox} dir="auto" value={d.name_ar} onChange={e => set({ name_ar: e.target.value })} placeholder="لبن جهينة كامل الدسم 1 لتر"
              className="h-10 w-full rounded-[var(--ui-field-radius)] border border-hairline bg-white px-3 text-sm text-ink placeholder:text-muted/70 focus:border-gold focus:outline-none focus:ring-4 focus:ring-gold/15" /></Field>
            <Field label={t('Name in English (optional)')}><Input dir="ltr" value={d.name_en} onChange={e => set({ name_en: e.target.value })} /></Field>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('Sold by')}><Select value={d.unit} onChange={e => set({ unit: e.target.value as 'piece' | 'kg' })}><option value="piece">{t('Piece')}</option><option value="kg">{t('Kilo (weight)')}</option></Select></Field>
          <Field label={d.unit === 'kg' ? t('Price of a kilo ({currency})', { currency: tenant.currency_symbol }) : t('Price ({currency})', { currency: tenant.currency_symbol })}><Input type="number" min={0} step="0.01" inputMode="decimal" value={d.price} onChange={e => set({ price: e.target.value })} /></Field>
          <Field label={t('Section')}>
            <Select value={d.cat} onChange={e => set({ cat: e.target.value })}>
              <option value="">{t('No section')}</option>
              {categories.map(c => <option key={c.id} value={c.id}>{itemName(c, lang)}</option>)}
              <option value="+">{t('A new section…')}</option>
            </Select>
          </Field>
          {d.cat === '+' && <Field label={t('New section’s name')}><Input value={d.newCat} onChange={e => set({ newCat: e.target.value })} placeholder="ألبان وأجبان" autoFocus /></Field>}
        </div>

        {isNew && counts && branches.length > 0 && (
          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-1.5 text-sm font-medium text-ink">{t('How many are on the shelf now?')}</legend>
            {branches.map(b => <Field key={b.id} label={branches.length > 1 ? itemName(b, lang) : t('Quantity')}><Input type="number" min={0} step={d.unit === 'kg' ? 0.001 : 1} inputMode="decimal" value={first[b.id] || ''} onChange={e => setFirst({ ...first, [b.id]: e.target.value })} /></Field>)}
          </fieldset>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('Tell me when it reaches')} hint={t('Empty = {n}, the number in Settings.', { n: low })}><Input type="number" min={0} inputMode="decimal" value={d.low} placeholder={String(low)} onChange={e => set({ low: e.target.value })} /></Field>
          <Field label={t('How many in a carton')} hint={t('What to order is then rounded to whole cartons.')}><Input type="number" min={1} inputMode="numeric" value={d.box} onChange={e => set({ box: e.target.value })} /></Field>
        </div>
        <Field label={t('Description (optional)')} hint={t('Customers read it when they open the product.')}><Input value={d.about} onChange={e => set({ about: e.target.value })} /></Field>
        <Checkbox checked={d.on} onChange={v => set({ on: v })} label={t('Show it on the ordering page')} />
        {problem && <p role="alert" className="text-sm font-medium text-critical">{problem}</p>}
      </div>
    </Drawer>
  );
}
