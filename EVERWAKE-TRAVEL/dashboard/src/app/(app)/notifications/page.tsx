import { mayOpen } from '@/components/Events';
import Link from 'next/link';
import { me } from '@/lib/auth';
import { ago } from '@/lib/format';
import { titleText } from '@/lib/words';
import { readAll } from '@/actions/ops';
import { Empty, PageHead } from '@/components/ui';
import { Do } from '@/components/client';
export const metadata = { title: 'Notifications' };
export default async function Page() {
  const m = await me(); const { t, lang } = m; const rows = await m.db((d) => d.q<{ id: string; kind: string; text: string; link: string | null; read_at: string | null; created_at: string }>('select id, kind, text, link, read_at, created_at from travel.notifications where user_id is null or user_id = $1 order by id desc limit 100', [m.uid])); const n = rows.filter((r) => !r.read_at).length;
  return (<div className="max-w-[760px]"><PageHead title={t('Notifications', 'الإشعارات')} sub={n ? t(`${n} new`, `${n} جديدة`) : undefined}>{n > 0 && <Do className="btn" action={readAll}>{t('Mark all as read', 'تعليم الكل كمقروء')}</Do>}</PageHead>{rows.length ? <ul className="card">{rows.map((r) => { const b = <><span className="flex items-start gap-2.5 min-w-0"><i aria-hidden="true" className={`w-2 h-2 rounded-full mt-2 flex-none ${r.read_at ? 'bg-transparent' : 'bg-sign'}`} /><bdi className={r.read_at ? '' : 'font-medium'}>{titleText(r.text, lang)}</bdi>{!r.read_at && <span className="sr-only">{t('new', 'جديد')}</span>}</span><span className="text-[12.5px] text-muted whitespace-nowrap">{ago(r.created_at, lang)}</span></>; const c = 'flex items-start justify-between gap-4 px-4 py-3 border-b border-line', to = mayOpen(r.link, m.can); return <li key={r.id}>{to ? <Link href={to} className={`${c} row-link`}>{b}</Link> : <div className={c}>{b}</div>}</li>; })}</ul> : <div className="card"><Empty title={t('Nothing yet', 'لا إشعارات بعد')}>{t('You are told here when a customer needs a person, a booking is accepted, a supplier refuses or money arrives.', 'نبلغك هنا عندما يحتاج عميل لموظف أو يُقبل حجز أو يرفض مورد أو تصل دفعة.')}</Empty></div>}</div>);
}
