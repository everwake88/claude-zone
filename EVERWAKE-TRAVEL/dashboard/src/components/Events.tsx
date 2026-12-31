import Link from 'next/link';
import type { T } from '@/lib/i18n';
import type { Perm } from '@/lib/perms';
import { clock, day } from '@/lib/format';
import { w } from '@/lib/words';
export type Event = { id: string; at: string; kind: string; actor: string; summary: string; who: string | null; customer: string | null; customer_id: string | null; conversation_id: string | null; booking_id: string | null; quote_id: string | null; lead_id: string | null };
export const EVENT_SQL = `select e.id, e.at, e.kind, e.actor, e.summary, u.name as who, c.name as customer, e.customer_id, e.conversation_id, e.booking_id, e.quote_id, e.lead_id from travel.events e left join travel.users u on u.id = e.user_id left join travel.customers c on c.id = e.customer_id`;
export const eventLink = (e: Event) => (e.kind.startsWith('payment') ? '/payments' : e.booking_id ? `/bookings/${e.booking_id}` : e.quote_id ? `/offers/${e.quote_id}` : e.conversation_id ? `/inbox?c=${e.conversation_id}` : e.customer_id ? `/customers/${e.customer_id}` : null);
const NEEDS: Record<string, Perm> = { payments: 'payments', suppliers: 'suppliers', bookings: 'bookings', offers: 'sales', leads: 'sales', inbox: 'inbox', customers: 'customers', documents: 'documents', requests: 'bookings', umrah: 'groups', hotels: 'catalog', flights: 'catalog', transport: 'catalog', dining: 'catalog', tours: 'catalog', extras: 'catalog', packages: 'catalog', integrations: 'settings', settings: 'settings', agent: 'agents' };
/** the address, if this colleague may open it: a list shows everyone what happened, and links only where the click leads somewhere */
export const mayOpen = (href: string | null, can: (p: Perm) => boolean) => { const p = NEEDS[href?.split(/[/?]/)[1] ?? '']; return href && (!p || can(p)) ? href : null; };
/** what happened, newest first */
export function Events({ rows, t, lang, today, tz = 'Africa/Cairo', can }: { rows: Event[]; t: T; lang: 'ar' | 'en'; today: string; tz?: string; can: (p: Perm) => boolean }) {
  return (<ol className="grid">{rows.map((e) => { const to = mayOpen(eventLink(e), can); const at = new Date(e.at); const d = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(at); const body = <><span className="min-w-0"><span className="font-medium">{w('EVENT', e.kind, t)}</span> <bdi className="text-muted">{e.summary && e.summary !== e.customer ? e.summary : ''}</bdi><span className="sub">{e.customer && <bdi>{e.customer}</bdi>}{e.customer && ' • '}{e.actor === 'agent' ? t('the agent', 'المساعد الذكي') : e.who ?? (e.actor === 'customer' ? t('the customer', 'العميل') : e.actor === 'supplier' ? t('the supplier', 'المورد') : t('by itself', 'تلقائياً'))}</span></span><time className="text-muted text-[12.5px] whitespace-nowrap" dateTime={at.toISOString()}>{d === today ? clock(at, lang, tz) : day(d, lang)}</time></>;
    const cls = 'grid grid-cols-[minmax(0,1fr)_auto] gap-3 py-2.5 px-4 text-[13.5px] border-b border-line last:border-0'; return <li key={e.id}>{to ? <Link href={to} className={`${cls} row-link`}>{body}</Link> : <div className={cls}>{body}</div>}</li>; })}</ol>);
}
