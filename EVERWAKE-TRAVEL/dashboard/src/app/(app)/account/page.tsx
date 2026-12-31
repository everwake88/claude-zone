import { me } from '@/lib/auth';
import { asSystem } from '@/lib/db';
import { w } from '@/lib/words';
import { changePassword, logout, switchAgency } from '@/actions/auth';
import { saveMe } from '@/actions/team';
import { Card, In, PageHead, Pill } from '@/components/ui';
import { Form, Submit } from '@/components/client';
export const metadata = { title: 'My account' };
export default async function Page() {
  const m = await me(); const { t, lang } = m; const u = await asSystem((d) => d.one<{ name: string; email: string; phone: string }>('select name, email, phone from travel.users where id = $1', [m.uid]));
  return (<>
    <PageHead title={t('My account', 'حسابي')} sub={<>{w('ROLE', m.role, t)} · <bdi className="ltr">{m.username}</bdi></>}><form action={logout}><button className="btn">{t('Sign out', 'خروج')}</button></form></PageHead>
    <div className="grid gap-5 md:grid-cols-2 items-start max-w-[980px]">
      <Card title={t('About you', 'بياناتك')}><Form action={saveMe}><In name="name" label={t('Name', 'الاسم')} hint={t('Customers see it when you answer them', 'يراه العملاء عندما ترد عليهم')} defaultValue={u?.name} required dir="auto" /><In name="phone" type="tel" className="ltr" label={t('Phone', 'التليفون')} defaultValue={u?.phone} autoComplete="tel" /><In name="email" type="email" className="ltr" label={t('Email', 'الإيميل')} defaultValue={u?.email} autoComplete="email" /><div className="form-foot"><Submit>{t('Save', 'حفظ')}</Submit></div></Form></Card>
      <Card title={t('Password', 'كلمة المرور')}><Form action={changePassword} reset><input type="text" name="username" autoComplete="username" value={m.username} readOnly hidden /><In name="current" type="password" className="ltr" label={t('Current password', 'كلمة المرور الحالية')} autoComplete="current-password" required /><In name="password" type="password" className="ltr" minLength={10} label={t('New password', 'كلمة المرور الجديدة')} hint={t('At least 10 characters', '10 أحرف على الأقل')} autoComplete="new-password" required /><In name="again" type="password" className="ltr" minLength={10} label={t('The new password again', 'أعد كتابة الجديدة')} autoComplete="new-password" required /><div className="form-foot"><Submit>{t('Change password', 'تغيير كلمة المرور')}</Submit></div></Form></Card>
      {m.agencies.length > 1 && <Card title={t('Your agencies', 'شركاتك')}><form action={switchAgency} className="grid gap-1">{m.agencies.map((a) => <button key={a.id} name="agency" value={a.id} disabled={a.id === m.agency.id} className="row-link flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-start"><bdi>{lang === 'ar' ? a.name_ar || a.name : a.name}</bdi>{a.id === m.agency.id && <Pill tone="lagoon">{t('Open now', 'مفتوحة الآن')}</Pill>}</button>)}</form></Card>}
    </div></>);
}
