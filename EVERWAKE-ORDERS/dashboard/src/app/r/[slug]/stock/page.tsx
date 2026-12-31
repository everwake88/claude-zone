'use client';
import { ClipboardCheck, Copy, PackageMinus, Send, Truck, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { PageGuide } from '@/components/guide';
import { itemName, SearchBox, Shelf, STATE, Thumb, useWindowed } from '@/components/shop/bits';
import { Scanner } from '@/components/shop/Scanner';
import { ShelfDrawer } from '@/components/shop/ShelfDrawer';
import { StockEntry, type EntryStart } from '@/components/shop/StockEntry';
import { useBoard } from '@/components/shop/useBoard';
import { useTenant } from '@/components/tenant';
import { Button, Empty, PageHeader, Select, Spinner, Tabs, useAction, useToast } from '@/components/ui';
import { cx, dateTime, money, timeAgo } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import { amount, byBarcode, countsThere, PROGRAM, stockChanged, useSearch, type ShelfItem, type ShelfState, type StockDoc } from '@/lib/shop';
import { sb } from '@/lib/supabase/client';
import { useCached } from '@/lib/use-cached';

type View = 'shelves' | 'order' | 'in';
const STATES: ShelfState[] = ['out', 'low', 'ok', 'new'];

// The stock: what is left of every product, what is about to run out, what to order, and the deliveries.
export default function StockPage() {
  const { tenant, base, can, stock } = useTenant();
  const { t, lang } = useLang();
  const toast = useToast();
  const { busy, run } = useAction();
  const [branch, setBranch] = useState('');
  const [view, setView] = useState<View>('shelves');
  const [state, setState] = useState<ShelfState | null>(null);
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const [camera, setCamera] = useState(false);
  const [open, setOpen] = useState<ShelfItem | null>(null);
  const [entry, setEntry] = useState<EntryStart | null>(null);
  const { board, error, ready, refresh, branches, categories } = useBoard(branch);
  const docs = useCached(view === 'in' ? `docs:${tenant.id}:${branch}` : null, async () => ((await sb().rpc('stock_docs_list', { p_tenant: tenant.id, p_branch: branch || null, p_limit: 60 })).data || []) as StockDoc[]);

  const items = useMemo(() => board?.items || [], [board]);
  const by = useMemo(() => { const n: Record<ShelfState, number> = { out: 0, low: 0, ok: 0, new: 0 }; items.forEach(i => n[i.state]++); return n; }, [items]);
  const scoped = useMemo(() => items.filter(i => (!state || i.state === state) && (!cat || i.cat === cat)), [items, state, cat]);
  const found = useSearch(scoped, q);
  // the ones that need something first, then the rest by name
  const rows = useMemo(() => (q ? found : [...found].sort((a, b) => rank(a) - rank(b))), [found, q]);
  const find = useMemo(() => byBarcode(items), [items]);
  const toOrder = useMemo(() => items.filter(i => i.order).sort((a, b) => rank(a) - rank(b) || (b.sold || 0) - (a.sold || 0)), [items]);
  const { n, end } = useWindowed(rows.length, `${q}|${state}|${cat}|${branch}`);

  if (!ready) return <Spinner />;
  if (!board) return <Empty title={t('The stock could not load')}>{error || t('Run the latest database update to see this.')}</Empty>;
  const program = stock.cashier === 'program' ? board.program : null;
  const entries = !countsThere(program);
  const low = board.settings.low_at;
  const need = by.out + by.low;
  const nameOf = (id: string) => { const b = branches.find(x => x.id === id); return b ? itemName(b, lang) : ''; };
  const catName = (id?: string) => { const c = categories.find(x => x.id === id); return c ? itemName(c, lang) : ''; };
  const saved = () => { refresh(); docs.refresh(); };
  const start = (e: EntryStart) => { setOpen(null); setEntry(e); };

  const finding = !items.length ? t('Add your products first, then count them once. After that every sale takes its product off the shelf by itself.')
    : by.new === items.length ? t('Count your products once. After that every sale takes its product off the shelf by itself.')
    : need ? [by.out ? t('{n} products are finished', { n: by.out }) : '', by.low ? t('{n} are running low', { n: by.low }) : ''].filter(Boolean).join(lang === 'ar' ? '، و' : ' and ') + '.'
    : t('Everything you counted has enough on the shelf.');

  const orderText = () => [`${itemName(tenant, 'ar')}${branch ? ` (${branches.find(b => b.id === branch)?.name_ar})` : ''}:`, ...toOrder.map(i => `- ${i.name_ar}: ${amount(i.order!, i.unit, t)}${i.case && i.case > 1 ? ` (${t('{n} cartons', { n: Math.round((i.order! / i.case) * 100) / 100 })})` : ''}`)].join('\n');
  const undo = (d: StockDoc) => run(async () => {
    const { data, error: e } = await sb().rpc('stock_undo', { p_doc: d.id });
    if (e) throw new Error(e.message);
    if (!(data as { ok: boolean }).ok) throw new Error(t('This one can’t be undone. Count the products again instead.'));
    stockChanged(); saved();
  }, t('Undone. The stock is back to what it was.'));

  return (
    <div className="space-y-5 pb-4">
      <PageHeader title={t('Stock')} subtitle={<span className="text-[15px] text-ink/75">{finding}{need > 0 && toOrder.length > 0 && view !== 'order' && <> <button type="button" onClick={() => setView('order')} className="font-semibold text-gold-ink underline underline-offset-2">{t('See what to order')}</button></>}</span>}
        actions={<>
          {branches.length > 1 && <Select value={branch} onChange={e => setBranch(e.target.value)} aria-label={t('Branch')} className="!w-44"><option value="">{t('All branches')}</option>{branches.map(b => <option key={b.id} value={b.id}>{itemName(b, lang)}</option>)}</Select>}
          {entries && items.length > 0 && <>
            <Button variant="outline" onClick={() => start({ kind: 'count' })}><ClipboardCheck className="size-4" aria-hidden /> {t('Count')}</Button>
            <Button variant="gold" onClick={() => start({ kind: 'delivery' })}><Truck className="size-4" aria-hidden /> {t('Record a delivery')}</Button>
          </>}
        </>} />
      <PageGuide id="stock" steps={program ? [
        t('The numbers come from {name}. What is sold at the till and what is ordered online both come off the same shelf.', { name: PROGRAM[program.provider] }),
        entries ? t('When a supplier delivers, press Record a delivery and write what arrived.') : t('Enter deliveries and counts in {name}: they arrive here within a few minutes.', { name: PROGRAM[program.provider] }),
        t('Before a product runs out, it moves to Running low and you get a message on WhatsApp.')
      ] : [
        t('Count each product once: press Count, scan it, write the number.'),
        t('From then on every sale at the till and every online order takes its products off by itself.'),
        t('When a supplier delivers, press Record a delivery and write what arrived.'),
        t('Before a product runs out, it moves to Running low and you get a message on WhatsApp.')
      ]} />
      {program && (
        <p className={cx('rounded-[var(--ui-radius-inner)] px-4 py-2.5 text-sm', program.last_error ? 'bg-critical-wash text-critical' : 'bg-paper-sunk/70 text-muted')}>
          {program.last_error ? t('{name} did not answer the last time we asked, so these numbers may be old.', { name: PROGRAM[program.provider] })
            : t('Read from {name} {when}.', { name: PROGRAM[program.provider], when: program.last_ok_at ? timeAgo(program.last_ok_at) : t('soon') })}{' '}
          <Link href={`${base}/settings/pos`} className="font-medium text-ink underline underline-offset-2">{t('Cashier program')}</Link>
        </p>
      )}

      {!items.length ? <Empty title={t('No products yet')} action={can.edit && <Link href={`${base}/products`}><Button variant="gold">{t('Go to Products')}</Button></Link>}>{t('Bring them from an Excel sheet or your cashier program, or add them one by one.')}</Empty> : <>
        <Tabs value={view} onChange={setView} tabs={[{ value: 'shelves', label: t('The shelves') }, { value: 'order', label: toOrder.length ? `${t('To order')} (${toOrder.length})` : t('To order') }, { value: 'in', label: t('Deliveries') }]} />

        {view === 'shelves' && <>
          {/* the whole shop as one shelf: how much of it is finished, low or fine. Each part filters the list */}
          <section aria-label={t('The shop at a glance')} className="ew-card p-4 sm:p-5">
            <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden>
              {STATES.map(s => by[s] > 0 && <span key={s} className={cx('min-w-1.5 transition-opacity duration-150', STATE[s].dot, state && state !== s && 'opacity-25')} style={{ flexGrow: by[s] }} />)}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {STATES.map(s => (
                <button key={s} type="button" aria-pressed={state === s} onClick={() => setState(state === s ? null : s)} disabled={!by[s] && state !== s}
                  className={cx('flex min-h-11 items-center gap-2 rounded-[var(--ui-radius-inner)] px-3 py-2 text-start transition-[background-color,transform] duration-150 active:scale-[.98] disabled:opacity-55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60', state === s ? 'bg-paper-sunk' : 'hover:bg-paper')}>
                  <span className={cx('size-2.5 shrink-0 rounded-full', STATE[s].dot)} aria-hidden />
                  <span className="min-w-0 flex-1 text-sm leading-tight text-ink">{t(STATE[s].label)}</span>
                  <b className="tabular-nums text-ink">{by[s]}</b>
                </button>
              ))}
            </div>
          </section>

          {camera && <Scanner className="h-56 max-w-xl" onClose={() => setCamera(false)} onScan={code => { const i = find(code); if (i) { setOpen(i); setCamera(false); } else toast(t('No product has the barcode {code}. Add it in Products first.', { code }), 'critical'); return !!i; }} />}
          <div className="flex flex-wrap gap-2.5">
            <SearchBox value={q} onChange={setQ} placeholder={t('Find a product by name or barcode')} onScan={() => setCamera(true)} className="min-w-0 flex-1 basis-72" />
            {categories.length > 1 && <Select value={cat} onChange={e => setCat(e.target.value)} aria-label={t('Section')} className="!h-11 !w-52"><option value="">{t('All sections')}</option>{categories.map(c => <option key={c.id} value={c.id}>{itemName(c, lang)}</option>)}</Select>}
          </div>

          {!rows.length ? <Empty title={t('No product here')} action={<Button variant="outline" onClick={() => { setQ(''); setState(null); setCat(''); }}>{t('Show them all')}</Button>}>{t('Nothing matches what you searched for.')}</Empty> : (
            <div className="ew-card overflow-hidden">
              <table className="w-full text-sm">
                <thead className="border-b border-hairline text-xs text-muted">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-medium">{t('Product')}</th>
                    <th className="px-3 py-2.5 text-start font-medium">{t('On the shelf')}</th>
                    <th className="hidden px-3 py-2.5 text-end font-medium md:table-cell">{t('Sold in 7 days')}</th>
                    <th className="hidden px-3 py-2.5 text-end font-medium lg:table-cell">{t('Lasts, at this pace')}</th>
                    <th className="hidden px-4 py-2.5 text-end font-medium sm:table-cell">{t('To order')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline/70">
                  {rows.slice(0, n).map(i => {
                    const days = i.left != null && i.left > 0 && i.sold ? Math.floor(i.left / (i.sold / board.days)) : null;
                    return (
                      <tr key={i.id} onClick={() => setOpen(i)} className="cursor-pointer hover:bg-paper/70">
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-3">
                            <Thumb src={i.photo} />
                            <div className="min-w-0">
                              <button type="button" className="line-clamp-2 text-start font-medium text-ink focus-visible:outline-none focus-visible:underline" dir="auto">{itemName(i, lang)}</button>
                              <p className="truncate text-xs text-muted">{!branch && branches.length > 1 && i.at ? branches.filter(b => i.at![b.id] != null).map((b, k) => <span key={b.id}>{k > 0 && '، '}{itemName(b, lang)} <b className={cx('font-semibold tabular-nums', i.at![b.id] <= 0 && 'text-critical')}>{Math.max(0, Math.round(i.at![b.id] * 1000) / 1000)}</b></span>) : catName(i.cat)}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <p className={cx('mb-1 whitespace-nowrap font-semibold tabular-nums', STATE[i.state].text)}>{i.left == null ? <span className="text-xs font-normal">{t('not counted')}</span> : i.left <= 0 ? t('Finished') : amount(i.left, i.unit, t)}</p>
                          <Shelf item={i} low={low} />
                          {!!i.order && <p className="mt-1.5 whitespace-nowrap text-xs font-semibold tabular-nums text-gold-ink sm:hidden">{t('Order {q}', { q: amount(i.order, i.unit, t) })}</p>}
                        </td>
                        <td className="hidden px-3 py-2.5 text-end tabular-nums text-ink md:table-cell">{i.sold ? amount(i.sold, i.unit, t) : <span className="text-muted">0</span>}</td>
                        <td className="hidden whitespace-nowrap px-3 py-2.5 text-end tabular-nums text-ink lg:table-cell">{days == null ? <span className="text-muted">—</span> : days > 90 ? t('over 3 months') : days < 1 ? t('less than a day') : t('{n} days', { n: days })}</td>
                        <td className="hidden px-4 py-2.5 text-end sm:table-cell">
                          {i.order ? entries
                            ? <button type="button" onClick={e => { e.stopPropagation(); start({ kind: 'delivery', lines: [{ item: i, qty: i.order }] }); }} title={t('Press when it arrives')}
                                className="inline-flex h-9 items-center whitespace-nowrap rounded-full bg-gold-wash px-3.5 text-xs font-semibold text-gold-ink transition-transform duration-150 hover:bg-gold-line active:scale-[.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60">{t('Order {q}', { q: amount(i.order, i.unit, t) })}</button>
                            : <span className="font-semibold tabular-nums text-gold-ink">{amount(i.order, i.unit, t)}</span>
                            : <span className="text-muted" aria-hidden>—</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {end}
            </div>
          )}
        </>}

        {view === 'order' && (!toOrder.length ? <Empty title={t('Nothing to order today')}>{t('A product comes here when it is running low, with how many to order for the next {n} days.', { n: board.settings.cover_days })}</Empty> : (
          <section className="ew-card">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline/70 px-5 py-4">
              <p className="max-w-[60ch] text-sm leading-relaxed text-muted">{t('Enough for the next {n} days, from what sold in the last month.', { n: board.settings.cover_days })} {can.edit && <Link href={`${base}/settings/stock`} className="text-gold-ink underline underline-offset-2">{t('Change the days')}</Link>}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => navigator.clipboard.writeText(orderText()).then(() => toast(t('List copied')), () => null)}><Copy className="size-4" aria-hidden /> {t('Copy the list')}</Button>
                <a href={`https://wa.me/?text=${encodeURIComponent(orderText())}`} target="_blank" rel="noreferrer"><Button variant="gold"><Send className="size-4 rtl:-scale-x-100" aria-hidden /> {t('Send it to the supplier')}</Button></a>
              </div>
            </header>
            <ul className="divide-y divide-hairline/70">
              {toOrder.map(i => (
                <li key={i.id} className="flex items-center gap-3 px-5 py-3">
                  <Thumb src={i.photo} />
                  <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-ink" dir="auto">{itemName(i, lang)}</p>
                    <p className="text-xs"><span className={STATE[i.state].text}>{i.state === 'out' ? t('Finished') : t('{q} left', { q: amount(i.left || 0, i.unit, t) })}</span> <span className="text-muted">{i.sold ? t('{q} sold in 7 days', { q: amount(i.sold, i.unit, t) }) : t('none sold in 7 days')}</span></p></div>
                  <p className="text-end"><b className="text-lg font-bold tabular-nums text-ink">{amount(i.order!, i.unit, t)}</b>{i.case && i.case > 1 && <span className="block text-xs text-muted">{t('{n} cartons', { n: Math.round((i.order! / i.case) * 100) / 100 })}</span>}</p>
                </li>
              ))}
            </ul>
            {entries && <footer className="border-t border-hairline/70 px-5 py-4"><Button variant="outline" onClick={() => start({ kind: 'delivery', lines: toOrder.map(i => ({ item: i, qty: i.order })) })}><Truck className="size-4" aria-hidden /> {t('They arrived')}</Button></footer>}
          </section>
        ))}

        {view === 'in' && (!docs.data ? <Spinner /> : <>
          {entries && <Button variant="outline" onClick={() => start({ kind: 'waste' })}><PackageMinus className="size-4" aria-hidden /> {t('Take off damaged products')}</Button>}
          {!docs.data.length ? <Empty title={t('No deliveries yet')}>{t('Each delivery you record shows here, with what came in, who wrote it and what it cost.')}</Empty> : (
            <ul className="ew-card divide-y divide-hairline/70">
              {docs.data.map(d => (
                <li key={d.id} className={cx('flex flex-wrap items-start gap-x-6 gap-y-2 px-5 py-4', d.undone && 'opacity-60')}>
                  <div className="min-w-0 flex-1 basis-64">
                    <p className={cx('font-medium text-ink', d.undone && 'line-through')} dir="auto">{d.kind === 'waste' ? t('Damaged or missing') : d.supplier ? t('Delivery from {name}', { name: d.supplier }) : t('Delivery')}</p>
                    <p className="text-xs text-muted">{[dateTime(d.at, tenant.timezone), branches.length > 1 && nameOf(d.branch_id), d.by].filter(Boolean).join('، ')}</p>
                    <p className="mt-1.5 text-sm text-ink/80" dir="auto">{d.lines.slice(0, 4).map(l => `${itemName(l, lang)} ×${Math.abs(Math.round(l.qty * 1000) / 1000)}`).join('، ')}{d.lines.length > 4 && ` ${t('and {n} more', { n: d.lines.length - 4 })}`}</p>
                    {d.note && <p className="mt-1 text-sm text-muted" dir="auto">{d.note}</p>}
                  </div>
                  <div className="flex items-center gap-3">
                    {d.total_cost != null && <b className="tabular-nums text-ink">{money(d.total_cost, tenant.currency_symbol)}</b>}
                    {d.undone ? <span className="text-xs text-muted">{t('Undone')}</span> : d.can_undo && <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (confirm(t('Undo this? The stock goes back to what it was before it.'))) undo(d); }}><Undo2 className="size-4 rtl:-scale-x-100" aria-hidden /> {t('Undo')}</Button>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>)}
      </>}

      <ShelfDrawer item={open} branches={branches} low={low} entries={entries} onClose={() => setOpen(null)} onEntry={(kind, i) => start({ kind, lines: [{ item: i }] })} onSaved={saved} />
      <StockEntry start={entry} items={items} branches={branches} branch={branch} onClose={() => setEntry(null)} onSaved={saved} />
    </div>
  );
}

function rank(i: ShelfItem) { return i.state === 'out' ? 0 : i.state === 'low' ? 1 : 2; }
