'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Choice, SaveBar, Tick } from '@/components/settings/controls';
import { useTenantRow } from '@/components/settings/useTenantRow';
import { Card, Field, Input, Spinner } from '@/components/ui';
import { useTenant } from '@/components/tenant';
import { useT } from '@/lib/i18n';
import { stockChanged } from '@/lib/shop';
import type { StockSettings } from '@/lib/types';

// When a product is running low, who hears about it, and which till the shop's sales are rung up on
export default function StockSettingsPage() {
  const { can, base, stock, setStock } = useTenant();
  const { row, save, busy } = useTenantRow();
  const t = useT();
  const [s, setS] = useState<StockSettings>(stock);
  useEffect(() => { setS(stock); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [row]);
  if (!row) return <Spinner />;
  const ro = !can.edit, dirty = JSON.stringify(s) !== JSON.stringify(stock);
  const set = (p: Partial<StockSettings>) => setS({ ...s, ...p });
  const problem = !(s.low_at >= 0) ? t('Write the number for running low.') : !(s.cover_days >= 1 && s.cover_days <= 90) ? t('Days to order for: between 1 and 90.') : '';
  const store = () => { if (!problem) void save({ settings: { ...row.settings, stock: s } }, t('Saved')).then(ok => { if (ok) { setStock(s); stockChanged(); } }); };
  return (
    <div className="space-y-4 pb-24">
      <Card title={t('Where are the shop’s sales rung up?')}>
        <fieldset disabled={ro} className="grid gap-2.5 sm:grid-cols-2">
          <Choice name="cashier" checked={s.cashier === 'everwake'} onChange={() => set({ cashier: 'everwake' })} title={t('Here, on the Till page')} text={t('Scan the products with a phone or a barcode scanner. Each sale comes off the stock at once.')} />
          <Choice name="cashier" checked={s.cashier === 'program'} onChange={() => set({ cashier: 'program' })} title={t('In my cashier program')} text={t('Keep it as it is. What it sells comes off the stock here, and online orders are written in it.')} />
        </fieldset>
        {s.cashier === 'program' && (
          <p className="mt-3 max-w-[70ch] text-sm leading-relaxed text-muted">{t('Connect it once: Foodics, Odoo or Loyverse in')} <Link href={`${base}/settings/pos`} className="text-gold-ink underline underline-offset-2">{t('Cashier program')}</Link>{t('. Any other program can send its sales through')} <Link href={`${base}/settings/integrations`} className="text-gold-ink underline underline-offset-2">{t('Other systems')}</Link>.</p>
        )}
      </Card>
      <Card title={t('Running low')}>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t('A product is running low when it reaches')} hint={t('A product can have its own number: open it on the Stock page.')}>
            <Input type="number" min={0} inputMode="decimal" disabled={ro} value={Number.isFinite(s.low_at) ? s.low_at : ''} onChange={e => set({ low_at: e.target.value === '' ? NaN : Number(e.target.value) })} />
          </Field>
          <Field label={t('When I order, I want enough for (days)')} hint={t('What to order is worked out from what sold in the last month.')}>
            <Input type="number" min={1} max={90} inputMode="numeric" disabled={ro} value={Number.isFinite(s.cover_days) ? s.cover_days : ''} onChange={e => set({ cover_days: e.target.value === '' ? NaN : Math.round(Number(e.target.value)) })} />
          </Field>
        </div>
        <fieldset disabled={ro} className="mt-4">
          <Tick checked={s.alert} onChange={v => set({ alert: v })} label={t('Tell me on WhatsApp before a product finishes')}
            hint={<>{t('One message with everything that is low, to the branch’s number or the shop’s in')} <Link href={`${base}/settings/ordering`} className="text-gold-ink underline underline-offset-2">{t('Ordering rules')}</Link>.</>} />
        </fieldset>
      </Card>
      {dirty && !ro && <SaveBar problem={problem} busy={busy} onUndo={() => setS(stock)} onSave={store} />}
    </div>
  );
}
