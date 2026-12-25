import Link from 'next/link';
import { headers } from 'next/headers';
import { Bell, Sparkles } from 'lucide-react';
import type { Me } from '@/lib/auth';
import { logout, setLanguage, switchAgency } from '@/actions/auth';
import { w } from '@/lib/words';
import { asSystem } from '@/lib/db';
import { Avatar, Mark } from './ui';
import { Palette, SideNav, TabBar, type NavGroup, type NavLink } from './Nav';

type Counts = { inbox: number; requested: number; pay: number; docs: number; special: number; tasks: number; bell: number; resets: number };

export async function Shell({ m, children }: { m: Me; children: React.ReactNode }) {
  const { t, lang, can } = m;
  const path = (await headers()).get('x-pathname') || '/';
  const c = await m.db((d) => d.one<Counts>(
    `select (select count(*)::int from travel.conversations v where v.status <> 'closed' and (v.attention is not null or (v.mode = 'human' and v.last_inbound_at > coalesce(v.last_outbound_at, '-infinity')))) as inbox,
            (select count(*)::int from travel.bookings where status = 'requested') as requested,
            (select count(*)::int from travel.payments where status = 'to_check') as pay,
            (select count(*)::int from travel.documents where status = 'received' and direction = 'in') as docs,
            (select count(*)::int from travel.special_requests s join travel.bookings b on b.id = s.booking_id where s.status = 'new' and b.status not in ('cancelled', 'completed')) as special,
            (select count(*)::int from travel.tasks where status = 'open' and (assignee_id = $1 or assignee_id is null) and due_at < now() + interval '1 day') as tasks,
            (select count(*)::int from travel.notifications where read_at is null and (user_id is null or user_id = $1)) as bell, 0 as resets`, [m.uid]));
  if (c && can('team')) c.resets = await asSystem((d) => d.val<number>('select count(*)::int from travel.users u join travel.agency_members y on y.user_id = u.id and y.active where y.agency_id = $1 and u.reset_requested_at is not null', [m.agency.id]));
  const n = c ?? { inbox: 0, requested: 0, pay: 0, docs: 0, special: 0, tasks: 0, bell: 0, resets: 0 };
  const all: { key: string; label: string; items: (NavLink & { ok: boolean })[] }[] = [
    { key: 'o', label: t('Overview', 'نظرة عامة'), items: [{ href: '/', icon: 'today', label: t('Today', 'اليوم'), ok: true }, { href: '/live', icon: 'live', label: t('Live operations', 'العمليات المباشرة'), ok: true }] },
    { key: 'c', label: t('Customers', 'العملاء'), items: [{ href: '/inbox', icon: 'inbox', label: t('Conversations', 'المحادثات'), n: n.inbox, ok: can('inbox') }, { href: '/customers', icon: 'customers', label: t('Customers', 'العملاء'), ok: can('customers') }, { href: '/leads', icon: 'leads', label: t('Leads and offers', 'الطلبات والعروض'), ok: can('sales') }] },
    { key: 't', label: t('Travel', 'السفر'), items: [{ href: '/bookings', icon: 'bookings', label: t('Bookings', 'الحجوزات'), n: n.requested, ok: can('bookings') }, { href: '/packages', icon: 'packages', label: t('Packages', 'الباقات'), ok: can('catalog') }, { href: '/hotels', icon: 'hotels', label: t('Hotels', 'الفنادق'), ok: can('catalog') }, { href: '/flights', icon: 'flights', label: t('Flights', 'الطيران'), ok: can('catalog') }, { href: '/transport', icon: 'transport', label: t('Transportation', 'الانتقالات'), ok: can('catalog') }, { href: '/dining', icon: 'dining', label: t('Meals and dining', 'الوجبات والمطاعم'), ok: can('catalog') }, { href: '/tours', icon: 'tours', label: t('Tours and activities', 'الجولات والأنشطة'), ok: can('catalog') }, { href: '/extras', icon: 'extras', label: t('Visas and extras', 'التأشيرات والإضافات'), ok: can('catalog') }, { href: '/umrah', icon: 'umrah', label: t('Umrah, Hajj, groups', 'العمرة والحج والمجموعات'), ok: can('groups') }, { href: '/requests', icon: 'requests', label: t('Special requests', 'الطلبات الخاصة'), n: n.special, ok: can('bookings') }] },
    { key: 'p', label: t('Operations', 'التشغيل'), items: [{ href: '/tasks', icon: 'tasks', label: t('Tasks', 'المهام'), n: n.tasks, ok: true }, { href: '/documents', icon: 'documents', label: t('Documents', 'المستندات'), n: n.docs, ok: can('documents') }, { href: '/payments', icon: 'payments', label: t('Payments', 'المدفوعات'), n: n.pay, ok: can('payments') }, { href: '/suppliers', icon: 'suppliers', label: t('Suppliers', 'الموردون'), ok: can('suppliers') }, { href: '/marketing', icon: 'marketing', label: t('Marketing', 'التسويق'), ok: can('marketing') }] },
    { key: 'i', label: t('Intelligence', 'الذكاء والتقارير'), items: [{ href: '/agent', icon: 'agents', label: t('AI agent', 'المساعد الذكي'), ok: can('agents') }, { href: '/analytics', icon: 'analytics', label: t('Analytics', 'التحليلات'), ok: can('reports') }, { href: '/reports', icon: 'reports', label: t('Business reports', 'تقارير العمل'), ok: can('reports') }] },
    { key: 'a', label: t('Administration', 'الإدارة'), items: [{ href: '/settings', icon: 'settings', label: t('Settings', 'الإعدادات'), ok: can('settings') }, { href: '/integrations', icon: 'integrations', label: t('Integrations', 'الربط والتكامل'), ok: can('settings') }, { href: '/team', icon: 'team', label: t('Team and permissions', 'الفريق والصلاحيات'), n: n.resets, ok: can('team') }, { href: '/platform', icon: 'platform', label: t('Platform', 'المنصة'), ok: m.platform }] }
  ];
  const groups: NavGroup[] = all.map((g) => ({ key: g.key, label: g.label, items: g.items.filter((i) => i.ok).map(({ href, icon, label, n: k }) => ({ href, icon, label, n: k })) })).filter((g) => g.items.length);
  const pages = groups.flatMap((g) => g.items); const find = (h: string) => pages.find((p) => p.href === h);
  const bar = [find('/')!, find('/inbox') ?? find('/customers'), find('/bookings'), find('/tasks')].filter((x): x is NavLink => !!x).slice(0, 4).map((x) => ({ ...x, label: x.href === '/inbox' ? t('Chats', 'المحادثات') : x.label }));
  const agencyName = lang === 'ar' ? m.agency.name_ar || m.agency.name : m.agency.name;

  const langForm = (
    <form action={setLanguage}><input type="hidden" name="lang" value={lang === 'ar' ? 'en' : 'ar'} /><input type="hidden" name="back" value={path} />
      <button className="icon-btn text-[13px] font-medium" lang={lang === 'ar' ? 'en' : 'ar'} aria-label={lang === 'ar' ? 'English' : 'العربية'}>{lang === 'ar' ? 'EN' : 'ع'}</button></form>);
  const person = (
    <div className="flex items-center gap-2.5">
      <Link href="/account" className="flex flex-1 min-w-0 items-center gap-2.5 rounded-lg p-1.5"><Avatar id={m.uid} name={m.name} size={30} /><span className="min-w-0"><span className="block truncate text-[13.5px] font-medium leading-tight">{m.name}</span><span className="block text-[12px] text-muted leading-tight">{w('ROLE', m.role, t)}</span></span></Link>
      <form action={logout}><button className="btn quiet sm">{t('Sign out', 'خروج')}</button></form>
    </div>);

  return (
    <div className="shell">
      <aside className="side">
        <div className="flex items-center gap-2.5 px-4 h-[56px]"><Mark size={30} /><div className="min-w-0 leading-tight">
          {m.agencies.length > 1
            ? <details className="relative"><summary className="font-semibold text-[14px] truncate cursor-pointer">{agencyName}</summary><form action={switchAgency} className="absolute z-20 mt-1 bg-white border border-line rounded-xl p-1 w-[210px] shadow-[0_12px_32px_rgb(11_34_46/0.16)]">{m.agencies.map((a) => <button key={a.id} name="agency" value={a.id} className="row-link block w-full text-start rounded-lg px-3 py-2 text-[13.5px]" aria-current={a.id === m.agency.id ? 'true' : undefined}>{lang === 'ar' ? a.name_ar || a.name : a.name}</button>)}</form></details>
            : <div className="font-semibold text-[14px] truncate">{agencyName}</div>}
          <div className="text-[12px] text-muted">Everwake Travel</div></div></div>
        <SideNav groups={groups} />
        <div className="px-2.5 py-2 border-t border-[#d3dddf]">{person}</div>
      </aside>
      <div className="stage">
        <div className="topbar flex items-center gap-1.5 h-[56px] px-3 lg:ps-0 lg:pe-3">
          <span className="lg:hidden flex items-center gap-2 font-semibold text-[14px] me-auto min-w-0"><Mark size={28} /><span className="truncate">{agencyName}</span></span>
          <div className="contents md:block md:flex-1"><Palette pages={pages} /></div>
          <Link href="/copilot" className="btn quiet !px-2.5"><Sparkles aria-hidden="true" /><span className="hidden sm:inline">{t('Ask Everwake', 'اسأل Everwake')}</span></Link>
          {langForm}
          <Link href="/notifications" className="icon-btn" aria-label={n.bell ? t(`Notifications, ${n.bell} new`, `الإشعارات، ${n.bell} جديد`) : t('Notifications', 'الإشعارات')}><Bell />{n.bell > 0 && <span className="absolute top-1.5 end-1.5 w-2 h-2 rounded-full bg-sign ring-2 ring-frame" />}</Link>
        </div>
        <main className="sheet" id="main">{children}</main>
      </div>
      <TabBar items={bar} groups={groups} foot={person} />
    </div>
  );
}
