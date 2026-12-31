'use client';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { ChartTable, Columns, Heatmap, Legend, RankList, SplitBar, StackColumns } from '@/components/charts';
import { ChangeLine, changeOf } from '@/components/insights/Kpi';
import { useTenant } from '@/components/tenant';
import { Card, Empty, Input, PageHeader, Spinner, Tabs } from '@/components/ui';
import { cx, money } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import { amount } from '@/lib/shop';
import { sb } from '@/lib/supabase/client';
import { useCached } from '@/lib/use-cached';
import { dayKey, zonedDate, zonedMidnight } from '@/lib/zoned';
import { itemName } from './bits';
import { INSHOP, ONLINE } from './ShopOverview';

interface Side { count: number; total: number }
interface Report {
  online: Side; till: Side; program: number; prev: Side; cancelled: number;
  by_day: { day: string; online: number; shop: number; count: number }[]; by_weekday_hour: { dow: number; hour: number; orders: number }[];
  top_items: { name: string; name_en: string | null; unit: string; quantity: number; revenue: number; prev_quantity: number }[]; falling: { name: string; name_en: string | null; unit: string; quantity: number; prev_quantity: number }[];
  slow: { id: string; name: string; name_en: string | null; unit: string; left: number; sold: number; value: number }[];
  stock: { value: number; counted: number; low: number; out: number }; bought: Side; customers: { new: number; returning: number };
  customers_by_week: { week: string; customers: number }[]; by_method: { method: string; orders: number }[];
  by_zone: { zone: string; zone_en: string | null; orders: number; revenue: number }[]; by_branch: { branch: string; branch_en: string | null; orders: number; revenue: number }[];
}
type Range = 'today' | '7' | '30' | '90' | 'custom';
const DAY = 864e5;

// How the shop sells: how much and from where, what sells and what sleeps on the shelf, when it is busy
export function ShopReports() {
  const { tenant, base, can } = useTenant();
  const { t, lang } = useLang();
  const router = useRouter(), path = usePathname(), params = useSearchParams();
  const tz = tenant.timezone || 'Africa/Cairo', m = (v: number) => money(v, tenant.currency_symbol), locale = lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';
  const today = dayKey(new Date(), tz);
  const range = (['today', '7', '30', '90', 'custom'].includes(params.get('range') || '') ? params.get('range') : '30') as Range;
  const [from, setFrom] = useState(params.get('from') || dayKey(new Date(Date.now() - 29 * DAY), tz));
  const [to, setTo] = useState(params.get('to') || today);
  const go = (r: Range, a = from, b = to) => router.replace(`${path}?range=${r}${r === 'custom' ? `&from=${a}&to=${b}` : ''}`, { scroll: false });
  const days = range === 'today' ? 1 : range === 'custom' ? Math.max(1, Math.round((zonedDate(tz, to).getTime() - zonedDate(tz, from).getTime()) / DAY) + 1) : Number(range);
  const { data, loading } = useCached(can.edit ? `shop-report:${tenant.id}:${range}:${range === 'custom' ? from + to : ''}` : null, async () => {
    const a = range === 'custom' ? zonedDate(tz, from) : zonedMidnight(tz, days - 1);
    const b = range === 'custom' ? new Date(Math.min(zonedDate(tz, to).getTime() + DAY, Date.now() + 60000)) : new Date(Date.now() + 60000);
    const { data: r, error } = await sb().rpc('shop_report', { p_tenant: tenant.id, p_from: a.toISOString(), p_to: b.toISOString() });
    return { r: (r || null) as Report | null, error: error?.message || '', start: a.getTime() };
  });
  if (!can.edit) return <p className="text-sm text-muted">{t('Reports are for owners and managers.')}</p>;
  const r = data?.r, d1 = (k: string, long = false) => new Intl.DateTimeFormat(locale, long ? { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${k}T12:00:00Z`));
  const hour = (h: number) => new Intl.DateTimeFormat(locale, { hour: 'numeric', hour12: true, timeZone: 'UTC' }).format(new Date(Date.UTC(2020, 0, 1, h)));
  const dayNames = Array.from({ length: 7 }, (_, d) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + d, 12))));
  const longDay = Array.from({ length: 7 }, (_, d) => new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + d, 12))));
  const names = [t('Online orders'), t('In the shop')];

  const picker = (
    <div className="flex flex-wrap items-center gap-2.5">
      <Tabs value={range} onChange={v => go(v)} tabs={[{ value: 'today', label: t('Today') }, { value: '7', label: t('{n} days', { n: 7 }) }, { value: '30', label: t('{n} days', { n: 30 }) }, { value: '90', label: t('{n} days', { n: 90 }) }, { value: 'custom', label: t('Custom') }]} />
      {range === 'custom' && <div className="flex items-center gap-2">
        <Input type="date" className="w-40" value={from} max={to} aria-label={t('From')} onChange={e => { if (e.target.value) { setFrom(e.target.value); go('custom', e.target.value, to); } }} />
        <Input type="date" className="w-40" value={to} min={from} max={today} aria-label={t('Until')} onChange={e => { if (e.target.value) { setTo(e.target.value); go('custom', from, e.target.value); } }} /></div>}
      {loading && data && <span className="text-xs text-muted">{t('Updating…')}</span>}
    </div>
  );
  if (!data) return <div className="space-y-5"><PageHeader title={t('Reports')} />{picker}<Spinner /></div>;
  if (!r) return <div className="space-y-5"><PageHeader title={t('Reports')} />{picker}<Empty title={t('The report could not load')}>{data.error}</Empty></div>;
  const shop = Number(r.till.total) + Number(r.program), total = Number(r.online.total) + shop, count = Number(r.online.count) + Number(r.till.count);
  const share = total ? Math.round((Number(r.online.total) / total) * 100) : 0;

  // every day present; a long period in weeks, so the columns stay readable
  const byDay = new Map(r.by_day.map(x => [x.day, x]));
  const all = Array.from({ length: days }, (_, i) => { const k = dayKey(new Date(data.start + i * DAY + DAY / 2), tz), x = byDay.get(k); return { k, online: Number(x?.online || 0), shop: Number(x?.shop || 0) }; });
  const weekly = days > 31;
  const bars = weekly ? Array.from({ length: Math.ceil(all.length / 7) }, (_, w) => { const p = all.slice(w * 7, w * 7 + 7); return { label: d1(p[0].k), long: t('Week of {day}', { day: d1(p[0].k) }), parts: [p.reduce((s, x) => s + x.online, 0), p.reduce((s, x) => s + x.shop, 0)] }; })
    : all.map(x => ({ label: d1(x.k), long: d1(x.k, true), parts: [x.online, x.shop] }));
  const peak = [...r.by_weekday_hour].sort((a, b) => Number(b.orders) - Number(a.orders))[0];
  const back = Number(r.customers.returning), fresh = Number(r.customers.new);
  const METHOD: Record<string, [string, string]> = { delivery: [t('Delivery'), ONLINE], pickup: [t('Pickup'), INSHOP], dine_in: [t('Dine-in'), 'var(--color-muted)'] };

  return (
    <div className="space-y-4 pb-4">
      <PageHeader title={t('Reports')} />
      {picker}
      {!count && !total ? <Empty title={t('Nothing sold in this period')}>{t('Choose another period, or come back after the first sales.')}</Empty> : <>
        <section className="ew-card p-5 sm:p-6">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-x-10 gap-y-3">
            <div><h2 className="text-sm font-medium text-muted">{t('Sales')}</h2><p className="mt-1 text-[40px] font-bold leading-[1.2] tabular-nums tracking-[-0.02em] text-ink">{m(total)}</p>
              <ChangeLine className="mt-3" change={{ value: changeOf(total, Number(r.prev.total)), baseline: days === 1 ? t('against the day before') : t('against the {n} days before', { n: days }) }} fallback={t('Nothing before this period to compare')} /></div>
            <dl className="flex flex-wrap gap-x-7 gap-y-2 text-sm">
              {([[names[0], r.online.total, t('{n} orders', { n: r.online.count }), ONLINE], [names[1], shop, r.till.count ? t('{n} sales', { n: r.till.count }) : '', INSHOP]] as [string, number, string, string][]).map(([k, v, s, c]) => (
                <div key={k}><dt className="flex items-center gap-1.5 text-muted"><span className="size-2.5 rounded-sm" style={{ background: c }} aria-hidden />{k}</dt><dd className="mt-0.5 text-lg font-bold tabular-nums text-ink">{m(Number(v))}</dd><dd className="text-xs text-muted">{s}</dd></div>))}
              {count > 0 && <div><dt className="text-muted">{t('Average basket')}</dt><dd className="mt-0.5 text-lg font-bold tabular-nums text-ink">{m((Number(r.online.total) + Number(r.till.total)) / count)}</dd></div>}
            </dl>
          </div>
          {days > 1 && <ChartTable label={{ chart: t('Chart'), table: t('Table') }} toolbar={<Legend items={[{ label: names[0], kind: 'box', color: ONLINE }, { label: names[1], kind: 'box', color: INSHOP }]} />}
            head={[weekly ? t('Week') : t('Day'), ...names, t('Total')]} rows={bars.map(b => [b.label, m(b.parts[0]), m(b.parts[1]), m(b.parts[0] + b.parts[1])])}>
            <StackColumns bars={bars} colors={[ONLINE, INSHOP]} names={names} format={m} height={210} />
          </ChartTable>}
          {Number(r.program) > 0 && <p className="mt-3 text-xs text-muted">{t('What your cashier program sold is counted at the prices written here.')}</p>}
        </section>

        <div className="grid items-start gap-4 xl:grid-cols-2">
          <Card title={t('What sells most')}>
            <RankList format={m} rows={r.top_items.map(x => ({ label: itemName({ name_ar: x.name, name_en: x.name_en }, lang), value: Number(x.revenue), sub: amount(Number(x.quantity), x.unit, t), trend: changeOf(Number(x.quantity), Number(x.prev_quantity)) }))} />
          </Card>
          <div className="space-y-4">
            <Card title={t('Sleeping on the shelf')} action={r.slow.length > 0 && <Link href={`${base}/offers`} className="text-sm font-medium text-gold-ink hover:underline">{t('Make an offer on them')}</Link>}>
              {!r.slow.length ? <p className="text-sm text-muted">{t('Nothing. Products that hardly sell, and how much money sits in them, show here.')}</p> : <>
                <p className="mb-2 text-sm text-ink/80">{t('{v} of your money is in products that hardly sold.', { v: m(r.slow.reduce((s, x) => s + Number(x.value), 0)) })}</p>
                <ul className="divide-y divide-hairline/70">{r.slow.map(x => <li key={x.id} className="flex items-center justify-between gap-4 py-2 text-sm"><span className="min-w-0"><span className="block truncate text-ink" dir="auto">{itemName({ name_ar: x.name, name_en: x.name_en }, lang)}</span><span className="text-xs text-muted">{t('{a} on the shelf, {b} sold', { a: amount(Number(x.left), x.unit, t), b: amount(Number(x.sold), x.unit, t) })}</span></span><b className="shrink-0 tabular-nums text-ink">{m(Number(x.value))}</b></li>)}</ul></>}
            </Card>
            {r.falling.length > 0 && <Card title={t('Selling less than before')}>
              <ul className="divide-y divide-hairline/70">{r.falling.map(x => <li key={x.name} className="flex items-center justify-between gap-4 py-2 text-sm"><span className="min-w-0 truncate text-ink" dir="auto">{itemName({ name_ar: x.name, name_en: x.name_en }, lang)}</span><span className="shrink-0 tabular-nums text-muted">{t('{a}, was {b}', { a: amount(Number(x.quantity), x.unit, t), b: amount(Number(x.prev_quantity), x.unit, t) })}</span></li>)}</ul></Card>}
            <Card title={t('The stock')}>
              <dl className="divide-y divide-hairline/70 text-sm">
                {([[t('On the shelves now, at your prices'), m(Number(r.stock.value))], [t('Deliveries in this period'), String(r.bought.count)], [t('Paid to suppliers'), Number(r.bought.total) ? m(Number(r.bought.total)) : '—'], [t('Running low'), String(Math.max(0, r.stock.low - r.stock.out))], [t('Finished'), String(r.stock.out)]] as [string, string][]).map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-2.5"><dt className="text-muted">{k}</dt><dd className="font-semibold tabular-nums text-ink">{v}</dd></div>)}
              </dl>
              <Link href={`${base}/stock`} className="mt-1 inline-block text-sm text-gold-ink hover:underline">{t('Open the stock')}</Link>
            </Card>
          </div>
        </div>

        <div className="grid items-start gap-4 xl:grid-cols-3">
          <div className="space-y-4 xl:col-span-2">
            <Card title={t('When the shop is busy')}>
              {!r.by_weekday_hour.length ? <p className="text-sm text-muted">{t('The hours fill in as you sell here or online.')}</p> : <>
                {peak && <p className="mb-3 text-sm text-ink/80">{t('Busiest: {day} at {hour}.', { day: longDay[peak.dow], hour: hour(peak.hour) })}</p>}
                <Heatmap cells={r.by_weekday_hour.map(x => ({ dow: x.dow, hour: x.hour, value: Number(x.orders) }))} dayNames={dayNames} hourLabel={hour} format={v => t('{n} sales', { n: v })} less={t('Quiet')} more={t('Busy')} /></>}
            </Card>
            {r.by_branch.length > 1 && <Card title={t('Branches')}><RankList format={m} rows={r.by_branch.map(b => ({ label: (lang === 'en' && b.branch_en) || b.branch, value: Number(b.revenue), sub: t('{n} sales', { n: b.orders }) }))} /></Card>}
          </div>
          <div className="space-y-4">
            <Card title={t('Customers ordering online, by week')}>
              {!r.customers_by_week.length ? <p className="text-sm text-muted">{t('No online order yet.')}</p> : <>
                <Columns height={170} axis={String} format={v => t('{n} customers', { n: v })} bars={r.customers_by_week.slice(-8).map(x => ({ label: d1(x.week), long: t('Week of {day}', { day: d1(x.week) }), value: Number(x.customers) }))} />
                {back + fresh > 0 && <div className="mt-4"><SplitBar parts={[{ label: t('Ordered before'), value: back, color: INSHOP }, { label: t('First time'), value: fresh, color: ONLINE }]} /></div>}</>}
            </Card>
            <Card title={t('Delivery and pickup')}>
              {!r.by_method.length ? <p className="text-sm text-muted">{t('No online order yet.')}</p> : <><SplitBar parts={r.by_method.map(x => ({ label: METHOD[x.method]?.[0] || x.method, value: Number(x.orders), color: METHOD[x.method]?.[1] || 'var(--color-muted)' }))} />
                {r.by_zone.length > 0 && <div className="mt-5"><h3 className="mb-2 text-sm font-medium text-ink">{t('Where it is delivered')}</h3><RankList format={v => t('{n} orders', { n: v })} rows={r.by_zone.map(z => ({ label: (lang === 'en' && z.zone_en) || z.zone, value: Number(z.orders), sub: m(Number(z.revenue)) }))} /></div>}</>}
              {Number(r.cancelled) > 0 && <p className="mt-4 text-sm text-muted">{t('{n} orders were cancelled or refused.', { n: r.cancelled })}</p>}
            </Card>
          </div>
        </div>
        <p className={cx('text-xs text-muted', !share && 'hidden')}>{t('{p}% of your sales came online.', { p: share })}</p>
      </>}
    </div>
  );
}
