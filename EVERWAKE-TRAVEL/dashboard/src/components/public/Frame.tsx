import type { CSSProperties, ReactNode } from 'react';
import { Phone } from 'lucide-react';
import type { Lang, T } from '@/lib/i18n';
import { brand } from '@/lib/brand';
import { dots } from '@/lib/format';
import './public.css';
export type AgencyCard = { name: string; name_ar: string; profile: Record<string, any> };
const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '');
export const waLink = (a: AgencyCard, text = '') => (digits(a.profile.whatsapp) ? `https://wa.me/${digits(a.profile.whatsapp)}${text ? `?text=${encodeURIComponent(text)}` : ''}` : null);
export const agencyName = (a: AgencyCard, lang: Lang) => (lang === 'ar' && a.name_ar ? a.name_ar : a.name);
/** only a picture the agency put here itself: never an address somebody typed */
export const agencyLogo = (a: AgencyCard) => (/^\/api\/img\/[0-9a-f-]{36}$/.test(String(a.profile.logo ?? '')) ? String(a.profile.logo) : null);
const site = (s: unknown) => { const u = String(s ?? ''); return /^https?:\/\//i.test(u) ? u : u ? `https://${u}` : null; };
/** the agency's own page: their name, colour and phone. Everwake signs once, small, at the very end. */
export function Frame({ agency, lang, t, path, children, bar, plain }: { agency: AgencyCard; lang: Lang; t: T; path: string; children: ReactNode; bar?: ReactNode; plain?: boolean }) {
  const p = agency.profile; const c = brand(p.color); const other = lang === 'ar' ? 'en' : 'ar'; const name = agencyName(agency, lang); const wa = waLink(agency); const logo = agencyLogo(agency);
  return <div className="pub" style={{ '--brand': c.bg, '--on': c.on, '--brand-ink': c.ink } as CSSProperties}>
    <header className="pub-w pub-top">{logo ? <img className="logo" src={logo} alt={name} /> : <span className="name">{name}</span>}<span className="flex items-center gap-1 no-print">{!plain && <a className="btn sm quiet" href={`${path}?lang=${other}`} hrefLang={other} lang={other}>{other === 'en' ? 'English' : 'العربية'}</a>}{p.phone && <a className="btn sm" href={`tel:${String(p.phone).replace(/[^\d+]/g, '')}`} aria-label={t(`Call ${name}`, `اتصل بـ ${name}`)}><Phone /><span className="hidden sm:inline ltr">{p.phone}</span><span className="sm:hidden">{t('Call', 'اتصل')}</span></a>}</span></header>
    <main>{children}</main>
    {bar}
    <footer className="pub-foot"><div className="pub-w grid gap-1.5"><b className="font-semibold text-[16px]">{name}</b>{(p.address || p.hours) && <p>{dots([p.address, p.hours])}</p>}<p className="flex flex-wrap gap-x-5 gap-y-1">{p.phone && <a className="ltr" href={`tel:${String(p.phone).replace(/[^\d+]/g, '')}`}>{p.phone}</a>}{wa && <a href={wa}>{t('WhatsApp', 'واتساب')}</a>}{p.email && <a className="ltr" href={`mailto:${p.email}`}>{p.email}</a>}{site(p.website) && <a className="ltr" href={site(p.website)!} rel="noreferrer">{String(p.website).replace(/^https?:\/\//, '')}</a>}</p>{p.license && <p>{t('Licence', 'ترخيص')} <bdi>{p.license}</bdi></p>}<p className="mt-4 text-[13px] text-muted">{t('Made with Everwake Travel', 'بواسطة Everwake Travel')}</p></div></footer>
  </div>;
}
/** when the link leads nowhere: say it, without telling a stranger anything */
export function Gone({ t, what }: { t: T; what?: string }) {
  return <div className="pub" style={{ '--brand': '#0b222e', '--on': '#fff', '--brand-ink': '#0b222e' } as CSSProperties}><main className="pub-w grid content-center gap-3 py-24"><h1>{what ?? t('This link does not open anything', 'هذا الرابط لا يفتح شيئاً')}</h1><p className="max-w-[52ch]">{t('It may have been copied without its last letters, or the page was taken down. Ask the agency to send it again.', 'ربما نُسخ ناقصاً أو أُزيلت الصفحة. اطلب من الشركة إرساله مرة أخرى.')}</p></main></div>;
}
