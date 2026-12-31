'use client';
import { CheckCircle2, Rocket } from 'lucide-react';
import Link from 'next/link';
import { useTenant } from '@/components/tenant';
import { Badge, Button, Card, useAction } from '@/components/ui';
import { cx } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { sb } from '@/lib/supabase/client';
import type { Checklist as List } from '@/lib/types';

const DETAILS: [RegExp, string][] = [
  [/^(\d+) of (\d+) branches complete$/, '{a} of {b} branches complete'], [/^(\d+) of (\d+) products have a price$/, '{a} of {b} products have a price'],
  [/^(\d+) of (\d+) products counted$/, '{a} of {b} products counted'], [/^(\d+) of (\d+) delivering branches have a zone or a map pin$/, '{a} of {b} delivering branches have a zone or a map pin'],
  [/^(\d+) of (\d+) products have a photo$/, '{a} of {b} products have a photo'], [/^(\d+) orders so far$/, '{a} orders so far']];
const WHY: Record<string, string> = {
  branches: 'Customers see where you are and when you are open; orders come only in those hours.', products: 'Customers order only what is here, at these prices.',
  stock: 'Then nobody orders something that is finished, and you hear before a product runs out.', zones: 'The customer’s place decides which branch delivers, the fee and the minimum.',
  online: 'Turn it on, then put its QR code on the door and beside the till.', photos: 'People order more from the products they can see.',
  whatsapp: 'Customers get their order’s news on it, and you get the alert when a product runs low.', test_order: 'Order once yourself, so you see what your customers will see.' };

// What is left before customers can order, each step with why it matters
export function Checklist({ list }: { list: List }) {
  const { tenant, base, can } = useTenant();
  const t = useT();
  const { busy, run } = useAction();
  const required = list.items.filter(i => i.required), done = required.filter(i => i.done).length;
  const next = required.find(i => !i.done) || list.items.find(i => !i.done);
  const goLive = () => run(async () => {
    const { data, error } = await sb().rpc('go_live', { p_tenant: tenant.id });
    if (error) throw new Error(error.message);
    if (!(data as { live: boolean }).live) throw new Error(t('Finish the required steps first.'));
    window.location.reload();
  }, t('Your shop is open to customers.'));
  const detail = (d: string) => { for (const [re, k] of DETAILS) { const m = re.exec(d); if (m) return t(k, { a: m[1], b: m[2] }); } return ''; };
  return (
    <Card title={<span className="flex items-center gap-2"><Rocket className="size-4 text-gold-ink" aria-hidden /> {t('Before you open to customers: {done} of {total} steps done', { done, total: required.length })}</span>}
      action={can.owner && <Button variant="gold" size="sm" disabled={!list.ready} busy={busy} onClick={goLive}>{t('Open to customers')}</Button>}>
      <ol className="divide-y divide-hairline">
        {list.items.map((i, n) => {
          const first = next?.key === i.key;
          return (
            <li key={i.key} className={cx('flex items-start gap-3 py-3', first && '-mx-3 rounded-[var(--ui-radius-inner)] bg-gold-wash px-3')}>
              {i.done ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-positive" aria-label={t('Done')} /> : <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-hairline text-xs text-muted" aria-hidden>{n + 1}</span>}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">{t(i.label)} {!i.required && <span className="font-normal text-muted">{t('(recommended)')}</span>}{first && <Badge tone="gold" className="ms-2">{t('Start here')}</Badge>}</p>
                <p className="text-sm text-muted">{WHY[i.key] && t(WHY[i.key])}</p>
                {i.detail && <p className="text-xs text-muted">{detail(i.detail)}</p>}
              </div>
              {first ? <Link href={`${base}/${i.href}`}><Button size="sm" variant="gold">{t('Set up')}</Button></Link>
                : <Link href={`${base}/${i.href}`} className="shrink-0 py-1 text-sm font-medium text-gold-ink hover:underline">{i.done ? t('Edit') : t('Set up')}</Link>}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
