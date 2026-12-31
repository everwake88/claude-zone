import type { Metadata, Viewport } from 'next';
import type { CSSProperties } from 'react';
import { headers } from 'next/headers';
import { getT } from '@/lib/auth';
import { brand } from '@/lib/brand';
import { chat, CHANNEL, mayShow } from '@/lib/chat';
import { agencyName, Gone } from '@/components/public/Frame';
import { Chat } from '@/components/public/Chat';
export const dynamic = 'force-dynamic';
export const viewport: Viewport = { width: 'device-width', initialScale: 1, interactiveWidget: 'resizes-content' };
type P = { params: Promise<{ token: string }>; searchParams: Promise<{ in?: string }> };
const get = (token: string) => (CHANNEL.test(token) ? chat(token) : null);
export async function generateMetadata({ params }: P): Promise<Metadata> { const { t, lang } = await getT(); const v = await get((await params).token); const n = v ? agencyName(v.agency, lang) : ''; return { title: { absolute: v ? t(`Chat with ${n}`, `محادثة ${n}`) : t('Chat', 'محادثة') }, robots: { index: false } }; }
// what they can start with: only what this agency really sells
const STARTS: [string, string, string][] = [['umrah', 'Umrah prices', 'أسعار العمرة'], ['hajj', 'Hajj programmes', 'برامج الحج'], ['honeymoon', 'A honeymoon trip', 'رحلة شهر عسل'], ['family', 'A holiday with children', 'إجازة مع الأولاد'], ['weekend', 'A short break', 'إجازة قصيرة'], ['luxury', 'A special trip', 'رحلة مميزة'], ['leisure', 'A beach holiday', 'إجازة على البحر']];
export default async function Page({ params, searchParams }: P) {
  const { token } = await params; const { t, lang } = await getT(); const v = await get(token); const inside = (await searchParams).in === 'site'; const h = await headers();
  if (!v) return <Gone t={t} what={t('This chat is closed', 'هذه المحادثة مغلقة')} />;
  if (h.get('sec-fetch-dest') === 'iframe' && !mayShow(v, h.get('referer'))) return <Gone t={t} what={t('This chat is not set up for this website', 'هذه المحادثة غير مفعلة لهذا الموقع')} />;
  const name = agencyName(v.agency, lang); const agent = (lang === 'ar' ? v.agent_ar : v.agent) || v.agent; const c = brand(v.agency.profile.color); const p = v.agency.profile;
  return <div className="pub chat" style={{ '--brand': c.bg, '--on': c.on, '--brand-ink': c.ink } as CSSProperties}>
    <Chat token={token} inside={inside} name={name} agent={v.agent_on ? agent : ''} phone={String(p.phone ?? '')} tz={v.timezone} other={lang === 'ar' ? 'en' : 'ar'}
      starts={[...STARTS.filter(([k]) => v.sells.includes(k)).slice(0, 3).map(([, e, a]) => t(e, a)), t('I already have a booking', 'عندي حجز بالفعل')]} /></div>;
}
