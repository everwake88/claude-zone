'use client';
import { ScanBarcode, ShoppingBag } from 'lucide-react';
import Link from 'next/link';
import { useEffect } from 'react';
import { ChartTable, Legend, StackColumns } from '@/components/charts';
import { ChangeLine, changeOf } from '@/components/insights/Kpi';
import { useTenant } from '@/components/tenant';
import { Button, Card, Empty, Spinner } from '@/components/ui';
import { cx, displayName, money, timeAgo } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import { amount } from '@/lib/shop';
import { sb } from '@/lib/supabase/client';
import type { Checklist as List, Order } from '@/lib/types';
import { useCached } from '@/lib/use-cached';
import { itemName } from './bits';
import { Checklist } from './Checklist';

interface Side { count: number; total: number | null }
export interface Today {
  online: Side; till: Side; program: number | null; yesterday: number | null; open: { placed: number; picking: number; ready: number; out: number }; low: number;
  low_items: { id: string; name_ar: string; name_en: string | null; unit: string; left: number; branch_id: string; order: number | null }[];
  top: { name: string; name_en: string | null; unit: string; qty: number }[]; days: { day: string; online: number; shop: number }[] | null;
}
export const ONLINE = 'var(--color-gold)', INSHOP = 'var(--color-navy-soft)';

// The shop today: what customers are waiting for, what is about to run out, and how much was sold
export function ShopOverview() {
  const { tenant, base, can, stock } = useTenant();
  const { t, lang } = useLang();
  const tz = tenant.timezone || 'Africa/Cairo', m = (v: number) => money(v, tenant.currency_symbol);
  const locale = lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';
  const today = useCached(`shop-today:${tenant.id}`, async () => { const { data, error } = await sb().rpc('shop_today', { p_tenant: tenant.id }); return { d: (data || null) as Today | null, error: error?.message || '' }; });
  const list = useCached(tenant.status !== 'live' ? `shop-list:${tenant.id}` : null, async () => (await sb().rpc('onboarding_checklist', { p_tenant: tenant.id })).data as List);
  const waiting = useCached(`shop-waiting:${tenant.id}`, async () => ((await sb().from('orders').select('*').eq('tenant_id', tenant.id).in('status', ['placed', 'accepted', 'preparing']).order('placed_at').limit(6)).data || []) as Order[]);
  const { refresh } = today, { refresh: again } = waiting;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => { refresh(); again(); }, 1200); };
    const ch = sb().channel('shop-' + tenant.id).on('postgres_changes', { event: '*', schema: 'everwake', table: 'orders', filter: `tenant_id=eq.${tenant.id}` }, soon).subscribe();
    const tick = setInterval(() => { if (document.visibilityState === 'visible') soon(); }, 60000);
    return () => { clearTimeout(timer); clearInterval(tick); sb().removeChannel(ch); };
  }, [tenant.id, refresh, again]);

  if (!today.data) return <Spinner />;
  const d = today.data.d;
  if (!d) return <Empty title={t('The overview could not load')}>{today.data.error}</Empty>;
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  const greeting = hour >= 5 && hour < 12 ? t('Good morning') : hour >= 12 && hour < 17 ? t('Good afternoon') : t('Good evening');
  const sales = d.online.total != null ? Number(d.online.total) + Number(d.till.total || 0) + Number(d.program || 0) : null;
  const shopSide = Number(d.till.total || 0) + Number(d.program || 0);
  const and = lang === 'ar' ? '، و' : ', and ';
  const story = [d.open.placed ? t('{n} orders are waiting for you', { n: d.open.placed }) : '', d.low ? t('{n} products are running out', { n: d.low }) : ''].filter(Boolean).join(and);
  const day = (k: string, long = false) => new Intl.DateTimeFormat(locale, long ? { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${k}T12:00:00Z`));
  const steps = [[t('waiting for you'), d.open.placed], [t('being packed'), d.open.picking], [t('ready'), d.open.ready], [t('on the way'), d.open.out]] as [string, number][];
  const names = [t('Online orders'), t('In the shop')];

  return (
    <div className="space-y-4 pb-4">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 pb-1">
        <div className="min-w-0">
          <h1 className="text-[28px] font-bold leading-tight tracking-[-0.02em] text-ink sm:text-[32px]">{greeting}{lang === 'ar' ? '، ' : ', '}{itemName(tenant, lang)}</h1>
          <p className="mt-1.5 max-w-xl text-[15px] leading-relaxed text-ink/75">{tenant.status !== 'live' ? t('Finish the steps below and customers can start ordering.') : story ? `${story}.` : t('Nothing is waiting for you, and nothing is running out.')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {stock.cashier === 'everwake' && <Link href={`${base}/till`}><Button variant="outline"><ScanBarcode className="size-4" aria-hidden /> {t('Open the till')}</Button></Link>}
          <Link href={`${base}/orders`}><Button variant="gold"><ShoppingBag className="size-4" aria-hidden /> {t('See the orders')}</Button></Link>
        </div>
      </header>

      {tenant.status !== 'live' && list.data && <Checklist list={list.data} />}

      <div className="grid items-start gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          {sales != null && d.days && (
            <section className="ew-card p-5 sm:p-6">
              <div className="mb-5 flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
                <div>
                  <h2 className="text-sm font-medium text-muted">{t('Sold today')}</h2>
                  <p className="mt-1 text-[40px] font-bold leading-[1.2] tabular-nums tracking-[-0.02em] text-ink">{m(sales)}</p>
                  <ChangeLine className="mt-3" change={{ value: changeOf(sales, Number(d.yesterday || 0)), baseline: t('against this time yesterday') }} fallback={t('Nothing sold by this time yesterday to compare')} />
                </div>
                <dl className="flex gap-7 text-sm">
                  {([[names[0], d.online.total || 0, t('{n} orders', { n: d.online.count }), ONLINE], [names[1], shopSide, d.till.count ? t('{n} sales', { n: d.till.count }) : '', INSHOP]] as [string, number, string, string][]).map(([k, v, s, c]) => (
                    <div key={k}><dt className="flex items-center gap-1.5 text-muted"><span className="size-2.5 rounded-sm" style={{ background: c }} aria-hidden />{k}</dt><dd className="mt-0.5 text-lg font-bold tabular-nums text-ink">{m(v)}</dd><dd className="text-xs text-muted">{s}</dd></div>
                  ))}
                </dl>
              </div>
              {d.days.some(x => x.online || x.shop) ? (
                <ChartTable label={{ chart: t('Chart'), table: t('Table') }} toolbar={<Legend items={[{ label: names[0], kind: 'box', color: ONLINE }, { label: names[1], kind: 'box', color: INSHOP }]} />}
                  head={[t('Day'), ...names, t('Total')]} rows={d.days.map(x => [day(x.day), m(x.online), m(x.shop), m(Number(x.online) + Number(x.shop))])}>
                  <StackColumns bars={d.days.map(x => ({ label: day(x.day), long: day(x.day, true), parts: [Number(x.online), Number(x.shop)] }))} colors={[ONLINE, INSHOP]} names={names} format={m} />
                </ChartTable>
              ) : <p className="text-sm text-muted">{t('The last 14 days draw themselves here as you sell.')}</p>}
            </section>
          )}
          <section className="ew-card">
            <header className="px-5 pb-1 pt-4"><h2 className="font-semibold text-ink">{t('Orders right now')}</h2></header>
            <Link href={`${base}/orders`} className="mx-3 grid grid-cols-4 rounded-[var(--ui-radius-inner)] py-2 hover:bg-paper">
              {steps.map(([k, n], i) => <span key={k} className={cx('px-2 text-center', i > 0 && 'border-s border-hairline')}><b className={cx('block text-2xl font-bold tabular-nums', i === 0 && n ? 'text-critical' : n ? 'text-ink' : 'text-muted/70')}>{n}</b><span className="text-xs text-muted">{k}</span></span>)}
            </Link>
            {!waiting.data?.length ? <p className="px-5 pb-5 pt-3 text-sm text-muted">{t('No order to pack. A new one rings here and on every page.')}</p> : (
              <ul className="mt-2 divide-y divide-hairline/70 border-t border-hairline/70">
                {waiting.data.map(o => (
                  <li key={o.id}><Link href={`${base}/orders?o=${o.id}`} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-paper">
                    <b className="w-[5.5rem] shrink-0 whitespace-nowrap tabular-nums"><bdi>{o.order_no}</bdi></b>
                    <span className="min-w-0 flex-1 truncate" dir="auto">{displayName(o.customer as never)}</span>
                    <span className={cx('shrink-0 text-xs', o.status === 'placed' ? 'font-semibold text-critical' : 'text-muted')}>{o.status === 'placed' ? t('waiting for you') : t('being packed')}</span>
                    <span className="hidden shrink-0 text-xs text-muted sm:inline">{timeAgo(o.placed_at)}</span>
                    <b className="shrink-0 tabular-nums text-ink">{m(o.total)}</b></Link></li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="space-y-4">
          <section className="ew-card">
            <header className="flex items-center justify-between px-5 pb-2 pt-4"><h2 className="font-semibold text-ink">{t('Running out')}</h2>{d.low > 0 && <Link href={`${base}/stock`} className="text-sm text-gold-ink hover:underline">{d.low > d.low_items.length ? t('All {n}', { n: d.low }) : t('Open the stock')}</Link>}</header>
            {!d.low_items.length ? <p className="px-5 pb-5 text-sm text-muted">{t('Nothing. A product shows here before it finishes, with how many to order.')}</p> : (
              <ul className="divide-y divide-hairline/70 pb-1">
                {d.low_items.map(i => (
                  <li key={i.id + i.branch_id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                    <span className={cx('size-2.5 shrink-0 rounded-full', i.left <= 0 ? 'bg-critical' : 'bg-[#D08A1D]')} aria-hidden />
                    <span className="min-w-0 flex-1"><span className="block truncate font-medium text-ink" dir="auto">{itemName(i, lang)}</span><span className={cx('text-xs', i.left <= 0 ? 'text-critical' : 'text-caution')}>{i.left <= 0 ? t('Finished') : t('{q} left', { q: amount(i.left, i.unit, t) })}</span></span>
                    {!!i.order && <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-ink">{t('Order {q}', { q: amount(i.order, i.unit, t) })}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="ew-card px-5 py-4">
            <h2 className="mb-2 font-semibold text-ink">{t('Selling today')}</h2>
            {!d.top.length ? <p className="text-sm text-muted">{t('Nothing sold yet today.')}</p> : (
              <ol className="divide-y divide-hairline/70">{d.top.map(x => <li key={x.name} className="flex justify-between gap-4 py-2 text-sm"><span className="min-w-0 truncate text-ink" dir="auto">{itemName({ name_ar: x.name, name_en: x.name_en }, lang)}</span><b className="shrink-0 tabular-nums text-ink">{amount(x.qty, x.unit, t)}</b></li>)}</ol>
            )}
            {can.edit && <Link href={`${base}/analytics`} className="mt-2 inline-block text-sm text-gold-ink hover:underline">{t('All reports')}</Link>}
          </section>
        </div>
      </div>
    </div>
  );
}
