'use client';
import { Banknote, CreditCard, Minus, Plus, ReceiptText, ScanBarcode, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageGuide } from '@/components/guide';
import { itemName, SearchBox, Thumb } from '@/components/shop/bits';
import { beep, Scanner } from '@/components/shop/Scanner';
import { useTenant } from '@/components/tenant';
import { Button, Drawer, Empty, Modal, PageHeader, Select, Spinner, useAction, useToast } from '@/components/ui';
import { clock, cx, money } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import { priceCart } from '@/lib/pricing';
import { amount, byBarcode, stockChanged, uid, useSearch } from '@/lib/shop';
import { sb } from '@/lib/supabase/client';
import { tillContext, type TillCatalog, type TillDay, type TillItem } from '@/lib/till';
import type { Branch } from '@/lib/types';
import { useCached } from '@/lib/use-cached';

interface Line { code: string; qty: string }
interface Basket { ref: string; lines: Line[] }
const fresh = (): Basket => ({ ref: uid(), lines: [] });
const NOTES = [5, 10, 20, 50, 100, 200];
// what people hand over for this total: the next round amounts above it
const handed = (total: number) => [...new Set(NOTES.concat(500, 1000).map(n => Math.ceil(total / n) * n).filter(n => n > total))].sort((a, b) => a - b).slice(0, 4);

// The till: scan, see the total, take the money. Built for speed, so nothing here moves or fades.
export default function TillPage() {
  const { tenant, base, can, stock } = useTenant();
  const { t, lang } = useLang();
  const toast = useToast();
  const sym = tenant.currency_symbol, m = (v: number) => money(v, sym);
  const [branch, setBranch] = useState('');
  const [basket, setBasket] = useState<Basket>(fresh);
  const [q, setQ] = useState('');
  const [camera, setCamera] = useState(false);
  const [missing, setMissing] = useState('');
  const [pay, setPay] = useState(false);
  const [given, setGiven] = useState('');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const [last, setLast] = useState<{ total: number; change: number | null } | null>(null);
  const [day, setDay] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const weigh = useRef<string | null>(null);

  const branches = useCached(`till-branches:${tenant.id}`, async () => ((await sb().from('branches').select('*').eq('tenant_id', tenant.id).eq('is_active', true).order('sort')).data || []) as Branch[]);
  useEffect(() => {
    if (branch || !branches.data?.length) return;
    let mine = ''; try { mine = localStorage.getItem(`ew-till-${tenant.id}`) || ''; } catch { /* the first branch */ }
    setBranch(branches.data.some(b => b.id === mine) ? mine : branches.data[0].id);
  }, [branch, branches.data, tenant.id]);
  const catalog = useCached(branch ? `till:${tenant.id}:${branch}` : null, async () => {
    const { data, error } = await sb().rpc('till_catalog', { p_tenant: tenant.id, p_branch: branch, p_codes: null });
    return { catalog: (data || null) as TillCatalog | null, error: error?.message || '' };
  });
  const { refresh } = catalog;
  useEffect(() => { const h = setInterval(() => { if (document.visibilityState === 'visible') refresh().catch(() => null); }, 180000); return () => clearInterval(h); }, [refresh]);

  // the basket survives a reload or a phone that fell asleep
  const key = branch ? `ew-basket-${branch}` : '';
  useEffect(() => {
    if (!key) return;
    try { const b = JSON.parse(localStorage.getItem(key) || 'null') as Basket | null; setBasket(b?.ref && Array.isArray(b.lines) ? b : fresh()); } catch { setBasket(fresh()); }
  }, [key]);
  const put = useCallback((b: Basket) => { setBasket(b); setProblem(''); try { localStorage.setItem(key, JSON.stringify(b)); } catch { /* kept on the page only */ } }, [key]);
  const now = useRef(basket); now.current = basket;

  const cat = catalog.data?.catalog || null;
  const items = useMemo(() => cat?.items || [], [cat]);
  const byCode = useMemo(() => new Map(items.map(i => [i.code, i])), [items]);
  const find = useMemo(() => byBarcode(items), [items]);
  const found = useSearch(items, q).slice(0, 8);
  // fruit, cheese, bread: what no scanner can read is one press away
  const loose = useMemo(() => items.filter(i => i.price != null && !i.barcodes?.length).sort((a, b) => Number(b.unit === 'kg') - Number(a.unit === 'kg')).slice(0, 24), [items]);

  const add = useCallback((i: TillItem) => {
    if (i.price == null) { setMissing(t('{name} has no price. Write it in Products first.', { name: itemName({ name_ar: i.name, name_en: i.name_en }, lang) })); return false; }
    const b = now.current, has = b.lines.find(l => l.code === i.code), kg = i.unit === 'kg';
    if (kg) weigh.current = i.code;
    const line = has ? (kg ? has : { ...has, qty: String(Math.round((Number(has.qty) + 1) * 1000) / 1000) }) : { code: i.code, qty: kg ? '' : '1' };
    const next = { ...b, lines: [line, ...b.lines.filter(l => l.code !== i.code)] };
    now.current = next; put(next); setQ(''); setMissing(''); setLast(null);
    return true;
  }, [put, t, lang]);
  const scanned = useCallback((code: string) => {
    const i = find(code);
    if (i) return add(i);
    setMissing(t('No product has this barcode: {code}', { code })); setQ('');
    return false;
  }, [find, add, t]);
  const setQty = (code: string, qty: string) => put({ ...basket, lines: basket.lines.map(l => (l.code === code ? { ...l, qty } : l)) });
  const drop = (code: string) => put({ ...basket, lines: basket.lines.filter(l => l.code !== code) });
  const step = (l: Line, by: number) => { const n = Number(l.qty) + by; if (n <= 0) drop(l.code); else setQty(l.code, String(n)); };

  const ctx = useMemo(() => (cat && branch ? tillContext(cat, tenant.id, branch) : null), [cat, branch, tenant.id]);
  const lines = basket.lines.filter(l => byCode.has(l.code));
  const ready = lines.filter(l => Number(l.qty) > 0);
  const priced = useMemo(() => (ctx && ready.length ? priceCart(ctx, ready.map(l => ({ code: l.code, quantity: Number(l.qty) }))) : null),
    [ctx, ready.map(l => `${l.code}:${l.qty}`).join('|')]);   // eslint-disable-line react-hooks/exhaustive-deps
  const total = priced?.ok ? priced.total : 0;
  const offers = (priced?.ok ? priced.applied_offers : []) as { title?: string; amount?: number }[];
  const unweighed = lines.length - ready.length;
  const change = given.trim() === '' ? null : Math.round((Number(given) - total) * 100) / 100;

  const openPay = () => { if (!priced?.ok || unweighed) return; setGiven(''); setProblem(''); setPay(true); };
  // a USB scanner types the number wherever the page is: send it to the search box
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (pay || day || e.ctrlKey || e.metaKey || e.altKey || !/^\d$/.test(e.key) || (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      box.current?.querySelector('input')?.focus();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [pay, day]);

  const save = async (paid_by: 'cash' | 'card') => {
    if (saving || !priced?.ok) return;
    setSaving(true); setProblem('');
    try {
      const res = await fetch('/api/till', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tenant: tenant.id, branch, ref: basket.ref, paid_by, total, lines: ready.map(l => ({ code: l.code, quantity: Number(l.qty) })) }) });
      const r = await res.json().catch(() => ({})) as { ok?: boolean; error?: string; detail?: string };
      if (res.ok && r.ok) {
        setLast({ total, change: paid_by === 'cash' && change != null && change > 0 ? change : null });
        put(fresh()); setPay(false); beep(true); stockChanged(); refresh().catch(() => null);
        box.current?.querySelector('input')?.focus();
      } else if (r.error === 'PRICE_CHANGED') { await refresh(); setProblem(t('A price changed a moment ago. This is the new total: tell the customer, then press again.')); }
      else if (r.error === 'NO_PRICE' || r.error === 'NOT_ON_MENU') { await refresh(); setProblem(t('A product here is no longer sold or has no price: {name}', { name: r.detail || '' })); }
      else setProblem(t('The sale was not saved. Press again: it is never counted twice.'));
    } catch { setProblem(t('The internet dropped. The basket is still here: press again when it is back, it is never counted twice.')); }
    setSaving(false);
  };

  if (!branches.data || (branch && !catalog.data)) return <Spinner />;
  if (!cat) return <Empty title={t('The till could not open')}>{catalog.data?.error || t('Add a branch first.')}</Empty>;
  const nameOf = (i: TillItem) => itemName({ name_ar: i.name, name_en: i.name_en }, lang);

  return (
    <div className={cx('space-y-4 lg:pb-4', lines.length > 0 && 'pb-32')}>
      <PageHeader title={t('Till')} actions={<>
        {branches.data.length > 1 && <Select value={branch} aria-label={t('Branch')} className="!w-44" onChange={e => { setBranch(e.target.value); try { localStorage.setItem(`ew-till-${tenant.id}`, e.target.value); } catch { /* chosen again next time */ } }}>{branches.data.map(b => <option key={b.id} value={b.id}>{itemName(b, lang)}</option>)}</Select>}
        <Button variant="outline" onClick={() => setDay(true)}><ReceiptText className="size-4" aria-hidden /> {t('Today’s sales')}</Button></>} />
      {stock.cashier === 'program' && (
        <p className="rounded-[var(--ui-radius-inner)] bg-caution-wash px-4 py-2.5 text-sm text-caution">{t('Your sales are rung up in your cashier program. A sale written here too would come off the stock twice.')} {can.edit && <Link href={`${base}/settings/stock`} className="font-semibold underline underline-offset-2">{t('Change it')}</Link>}</p>
      )}
      <PageGuide id="till" steps={[
        t('Scan each product with the camera, or with a barcode scanner plugged into the computer.'),
        t('Something without a barcode? Press it below, or type its name. For weight, write the kilos from the scale.'),
        t('Press Take the money, choose cash or card. The products come off the stock by themselves.')
      ]} />
      {!items.length ? <Empty title={t('No products yet')} action={can.edit && <Link href={`${base}/products`}><Button variant="gold">{t('Go to Products')}</Button></Link>}>{t('The till sells the products on your Products page.')}</Empty> : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(340px,400px)] lg:grid-rows-[auto_1fr]">
          <div className="space-y-3" ref={box}>
            {camera ? <Scanner className="h-52 sm:h-64" onScan={scanned} onClose={() => setCamera(false)} />
              : <button type="button" onClick={() => setCamera(true)} className="flex h-14 w-full items-center justify-center gap-2.5 rounded-[var(--ui-radius-inner)] bg-navy text-base font-semibold text-white active:scale-[.99] lg:hidden"><ScanBarcode className="size-6" aria-hidden /> {t('Scan with the camera')}</button>}
            <form onSubmit={e => {
              e.preventDefault();
              if (!q.trim()) { openPay(); return; }
              const i = find(q) || (/^\d{6,}$/.test(q.trim()) ? undefined : found[0]);
              if (i) beep(add(i)); else { beep(false); setMissing(/^\d{6,}$/.test(q.trim()) ? t('No product has this barcode: {code}', { code: q }) : t('No product with this name.')); if (/^\d{6,}$/.test(q.trim())) setQ(''); }
            }}>
              <SearchBox value={q} onChange={v => { setQ(v); setMissing(''); }} placeholder={t('Scan, or type a name or barcode')} onScan={camera ? undefined : () => setCamera(true)} autoFocus={typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches} />
            </form>
            {missing && <p role="alert" className="flex items-center justify-between gap-3 rounded-[var(--ui-radius-inner)] bg-critical-wash px-4 py-2.5 text-sm text-critical"><span>{missing}</span>
              <button type="button" onClick={() => setMissing('')} aria-label={t('Close')} className="-me-2 flex size-9 items-center justify-center"><X className="size-4" /></button></p>}
            {last && !lines.length && (
              <div role="status" className="rounded-[var(--ui-radius-inner)] bg-positive-wash px-5 py-4 text-positive">
                <p className="font-semibold">{t('Sold for {total}', { total: m(last.total) })}</p>
                {last.change != null && <p className="mt-0.5 text-2xl font-bold tabular-nums">{t('Give back {change}', { change: m(last.change) })}</p>}
              </div>
            )}
            {q.trim() && found.length > 0 && (
              <ul className="ew-card divide-y divide-hairline/70 overflow-hidden">
                {found.map(i => (
                  <li key={i.id}><button type="button" onClick={() => add(i)} className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-start hover:bg-paper focus-visible:bg-paper focus-visible:outline-none">
                    <Thumb src={i.photo} /><span className="min-w-0 flex-1 text-sm font-medium text-ink" dir="auto">{nameOf(i)}{i.left != null && i.left <= 0 && <span className="block text-xs font-normal text-critical">{t('Finished, in the stock')}</span>}</span>
                    <b className="shrink-0 tabular-nums text-ink">{i.price == null ? '—' : m(i.price)}</b></button></li>
                ))}
              </ul>
            )}
          </div>
          {!q.trim() && loose.length > 0 && (
            <section className="max-lg:order-last lg:col-start-1">
              <h2 className="mb-2 text-sm font-medium text-muted">{t('Without a barcode')}</h2>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
                {loose.map(i => (
                  <button key={i.id} type="button" onClick={() => add(i)} className="flex min-h-16 items-center gap-2.5 rounded-[var(--ui-radius-inner)] border border-hairline bg-white p-2.5 text-start hover:border-ink/25 active:bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60">
                    <Thumb src={i.photo} /><span className="min-w-0"><span className="line-clamp-2 text-sm font-medium leading-snug text-ink" dir="auto">{nameOf(i)}</span><span className="text-xs tabular-nums text-muted">{m(i.price!)}{i.unit === 'kg' && ` ${t('a kilo')}`}</span></span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section aria-label={t('The basket')} className={cx('ew-card flex flex-col lg:sticky lg:top-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:max-h-[calc(100dvh-7rem)]', !lines.length && 'max-lg:hidden')}>
            <header className="flex items-center justify-between px-5 pb-2 pt-4">
              <h2 className="font-semibold text-ink">{t('The basket')}{lines.length > 0 && <span className="ms-2 font-normal text-muted">{t('{n} products', { n: lines.length })}</span>}</h2>
              {lines.length > 0 && <button type="button" onClick={() => { if (confirm(t('Empty the basket?'))) put(fresh()); }} className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm text-muted hover:bg-critical-wash hover:text-critical"><Trash2 className="size-4" aria-hidden /> {t('Empty it')}</button>}
            </header>
            {!lines.length ? <p className="px-5 pb-8 pt-4 text-sm text-muted">{t('Scan the first product.')}</p> : (
              <ul className="min-h-0 flex-1 divide-y divide-hairline/70 overflow-y-auto px-5">
                {lines.map(l => {
                  const i = byCode.get(l.code)!, kg = i.unit === 'kg', n = Number(l.qty) || 0;
                  return (
                    <li key={l.code} className="py-2.5">
                      <div className="flex items-start gap-3">
                        <p className="min-w-0 flex-1 text-sm font-medium leading-snug text-ink" dir="auto">{nameOf(i)}</p>
                        <b className="shrink-0 tabular-nums text-ink">{m(Math.round(n * i.price! * 100) / 100)}</b>
                      </div>
                      <div className="mt-1 flex items-center gap-1">
                        <p className="min-w-0 flex-1 truncate text-xs text-muted">{m(i.price!)}{kg && ` ${t('a kilo')}`}{i.left != null && n > i.left && <span className="text-caution"> {t('({q} in the stock)', { q: amount(Math.max(0, i.left), i.unit, t) })}</span>}</p>
                        {!kg && <button type="button" onClick={() => step(l, -1)} aria-label={t('One less')} className="flex size-10 items-center justify-center rounded-full text-ink hover:bg-paper-sunk"><Minus className="size-4" /></button>}
                        <input type="number" inputMode="decimal" min={0} step={kg ? 0.001 : 1} value={l.qty} onChange={e => setQty(l.code, e.target.value)} placeholder={kg ? t('Weight') : '0'} aria-label={`${kg ? t('Weight in kilos') : t('Quantity')}: ${nameOf(i)}`}
                          ref={el => { if (el && weigh.current === l.code) { weigh.current = null; el.focus(); el.select(); } }}
                          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); box.current?.querySelector('input')?.focus(); } }}
                          className={cx('h-10 rounded-[var(--ui-field-radius)] border bg-white text-center text-base font-semibold tabular-nums text-ink [appearance:textfield] focus:border-gold focus:outline-none focus:ring-4 focus:ring-gold/15', kg ? 'w-24' : 'w-14', kg && !n ? 'border-caution' : 'border-hairline')} />
                        {kg ? <span className="w-8 text-xs text-muted">{t('kg')}</span> : <button type="button" onClick={() => step(l, 1)} aria-label={t('One more')} className="flex size-10 items-center justify-center rounded-full text-ink hover:bg-paper-sunk"><Plus className="size-4" /></button>}
                        <button type="button" onClick={() => drop(l.code)} aria-label={t('Remove {name}', { name: nameOf(i) })} className="flex size-10 items-center justify-center rounded-full text-muted hover:bg-critical-wash hover:text-critical"><X className="size-4" /></button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {lines.length > 0 && (
              <footer className="border-t border-hairline px-5 py-4 max-lg:fixed max-lg:inset-x-3 max-lg:bottom-[calc(5.75rem+env(safe-area-inset-bottom))] max-lg:z-30 max-lg:rounded-[var(--ui-radius)] max-lg:border max-lg:bg-white max-lg:py-3 max-lg:shadow-[0_10px_30px_rgba(15,20,25,.18)]">
                {offers.length > 0 && <ul className="mb-1 text-sm text-positive">{offers.map((o, k) => <li key={k} className="flex justify-between gap-3"><span dir="auto">{o.title}</span>{!!o.amount && <span className="tabular-nums" dir="ltr">−{m(o.amount)}</span>}</li>)}</ul>}
                {!!priced?.vat && <p className="mb-1 flex justify-between text-sm text-muted"><span>{t('VAT')}</span><span className="tabular-nums">{m(priced.vat)}</span></p>}
                <div className="flex items-center gap-4">
                  <p className="min-w-0 flex-1"><span className="block text-xs text-muted">{t('Total')}</span><b className="text-[28px] font-bold leading-[1.2] tabular-nums tracking-[-0.02em] text-ink">{m(total)}</b></p>
                  <Button variant="gold" className="!h-12 !px-6 !text-base" disabled={!priced?.ok || unweighed > 0} onClick={openPay}>{t('Take the money')}</Button>
                </div>
                {unweighed > 0 && <p className="mt-2 text-sm text-caution">{t('Write the weight first.')}</p>}
                {problem && !pay && <p role="alert" className="mt-2 text-sm text-critical">{problem}</p>}
              </footer>
            )}
          </section>
        </div>
      )}

      <Modal open={pay} onClose={() => setPay(false)} title={t('Take the money')}>
        <p className="text-center text-[40px] font-bold leading-tight tabular-nums tracking-[-0.02em] text-ink">{m(total)}</p>
        <label className="mt-4 block text-sm font-medium text-ink">{t('The customer gave (optional)')}
          <input type="number" inputMode="decimal" min={0} value={given} onChange={e => setGiven(e.target.value)} autoFocus onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save('cash'); } }}
            className="mt-1.5 h-12 w-full rounded-[var(--ui-field-radius)] border border-hairline bg-white text-center text-xl font-semibold tabular-nums [appearance:textfield] focus:border-gold focus:outline-none focus:ring-4 focus:ring-gold/15" /></label>
        <div className="mt-2 flex flex-wrap justify-center gap-2">{handed(total).map(n => <button key={n} type="button" onClick={() => setGiven(String(n))} className={cx('h-11 min-w-16 rounded-full border px-4 font-semibold tabular-nums active:scale-[.97]', Number(given) === n ? 'border-gold bg-gold-wash text-gold-ink' : 'border-hairline bg-white text-ink hover:bg-paper')}>{n}</button>)}</div>
        <p className={cx('mt-4 min-h-8 text-center text-xl font-bold tabular-nums', change != null && change < 0 ? 'text-critical' : 'text-positive')} aria-live="polite">
          {change == null ? '' : change < 0 ? t('{q} still missing', { q: m(-change) }) : change > 0 ? t('Give back {change}', { change: m(change) }) : t('Exact')}</p>
        {problem && <p role="alert" className="mb-3 rounded-[var(--ui-radius-inner)] bg-critical-wash px-4 py-2.5 text-sm text-critical">{problem}</p>}
        <div className="mt-2 grid grid-cols-2 gap-2.5">
          <Button variant="gold" className="!h-14 !text-base" busy={saving} disabled={change != null && change < 0} onClick={() => save('cash')}><Banknote className="size-5" aria-hidden /> {t('Paid in cash')}</Button>
          <Button variant="outline" className="!h-14 !text-base" disabled={saving} onClick={() => save('card')}><CreditCard className="size-5" aria-hidden /> {t('Paid by card')}</Button>
        </div>
      </Modal>
      <DaySales open={day} branch={branch} onClose={() => setDay(false)} onChanged={() => { stockChanged(); refresh(); toast(t('Sale cancelled. Its products are back on the shelf.')); }} />
    </div>
  );
}

// what was sold at this till today, and cancelling a sale that was a mistake
function DaySales({ open, branch, onClose, onChanged }: { open: boolean; branch: string; onClose: () => void; onChanged: () => void }) {
  const { tenant } = useTenant();
  const { t } = useLang();
  const { busy, run } = useAction();
  const [d, setD] = useState<TillDay | null>(null);
  const m = (v: number) => money(v, tenant.currency_symbol);
  const load = useCallback(() => sb().rpc('till_day', { p_tenant: tenant.id, p_branch: branch, p_day: null }).then(({ data }) => setD(data as TillDay)), [tenant.id, branch]);
  useEffect(() => { if (open) { setD(null); load(); } }, [open, load]);
  const cancel = (id: number) => run(async () => {
    const { data, error } = await sb().rpc('till_void', { p_sale: id, p_reason: null });
    if (error || !(data as { ok: boolean }).ok) throw new Error(t('Only an owner or a manager can cancel this sale.'));
    await load(); onChanged();
  });
  return (
    <Drawer open={open} onClose={onClose} title={t('Today’s sales')}>
      {!d ? <Spinner /> : <>
        <dl className="grid grid-cols-3 gap-3 border-b border-hairline pb-4 text-sm">
          {([[t('{n} sales', { n: d.count }), d.total], [t('Cash'), d.cash], [t('Card'), d.card]] as [string, number][]).map(([k, v], i) => <div key={i}><dt className="text-muted">{k}</dt><dd className="text-lg font-bold tabular-nums text-ink">{m(v)}</dd></div>)}
        </dl>
        {!d.sales.length ? <p className="py-6 text-sm text-muted">{t('Nothing sold here yet today.')}</p> : (
          <ul className="divide-y divide-hairline/70">
            {d.sales.map(s => (
              <li key={s.id} className={cx('py-3', s.voided && 'opacity-55')}>
                <div className="flex items-baseline gap-3"><b className={cx('tabular-nums text-ink', s.voided && 'line-through')}>{m(s.total)}</b><span className="text-xs text-muted">{[clock(s.at, tenant.timezone), s.paid_by === 'cash' ? t('Cash') : t('Card'), s.by].filter(Boolean).join('، ')}</span>
                  <span className="ms-auto">{s.voided ? <span className="text-xs text-muted">{t('Cancelled')}</span> : s.can_void && <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (confirm(t('Cancel this sale? Its products go back on the shelf.'))) cancel(s.id); }}>{t('Cancel the sale')}</Button>}</span></div>
                <p className="mt-0.5 text-sm text-ink/80" dir="auto">{s.lines.map(l => `${l.name} ×${Math.round(l.quantity * 1000) / 1000}`).join('، ')}</p>
              </li>
            ))}
          </ul>
        )}
      </>}
    </Drawer>
  );
}
