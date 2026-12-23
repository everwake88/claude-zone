import { redirect } from 'next/navigation';
import { account, getT, meOrNull } from '@/lib/auth';
import { asSystem } from '@/lib/db';
import { enterAgency, logout, openFirstAgency } from '@/actions/auth';
import { AgencyFields } from '@/components/AgencyFields';
import { AuthShell } from '@/components/AuthShell';
import { Form, Submit } from '@/components/client';
export const metadata = { title: 'No agency yet' };
/** an account that works but is in no agency: a colleague asks the owner; Everwake's own account opens the first one here, or steps into one */
export default async function Page() {
  const { t, lang } = await getT(); const a = await account(); if (!a) redirect('/login'); if (a.mustChange) redirect('/set-password'); if (await meOrNull()) redirect('/');
  const x = await asSystem(async (d) => (await d.val<boolean>('select is_platform_admin from travel.users where id = $1', [a.id])) ? d.q<{ id: string; name: string; name_ar: string }>(`select id, name, name_ar from travel.agencies where status <> 'closed' order by name`) : null);
  const out = <form action={logout}><button className="btn quiet">{t('Sign out', 'خروج')}</button></form>;
  if (!x) return <AuthShell back="/no-agency" title={t('No agency yet', 'لا توجد شركة بعد')} sub={t('Your account works, but it is not in any agency. Ask the owner to add you, then sign in again.', 'حسابك يعمل لكنه غير مضاف لأي شركة. اطلب من المالك إضافتك ثم ادخل من جديد.')}>{out}</AuthShell>;
  const form = <Form action={openFirstAgency}><AgencyFields t={t} /><Submit className="btn primary w-full !min-h-[42px]">{t('Open it', 'افتحها')}</Submit></Form>;
  if (!x.length) return <AuthShell back="/no-agency" title={t('Open the first agency', 'افتح أول شركة')} sub={t('It can be your own, to try everything and to show clients. You will be its owner, and add the others on the Platform page.', 'يمكن أن تكون شركتك أنت، للتجربة وللعرض على العملاء. ستكون مالكها، وتضيف باقي الشركات من صفحة المنصة.')}><div className="grid gap-4">{form}{out}</div></AuthShell>;
  return <AuthShell back="/no-agency" title={t('Which agency?', 'أي شركة؟')} sub={t('You are in none of them now. You join as Everwake support, and they see it on their team page.', 'لست عضواً في أي منها الآن. تنضم كدعم Everwake، ويظهر ذلك في صفحة فريقهم.')}><div className="grid gap-4"><ul className="grid gap-2">{x.map((g) => <li key={g.id}><form action={enterAgency}><input type="hidden" name="agency" value={g.id} /><button className="btn w-full !min-h-[42px]"><bdi>{(lang === 'ar' && g.name_ar) || g.name}</bdi></button></form></li>)}</ul>
    <details className="well px-4 py-3"><summary className="cursor-pointer font-medium text-[14px]">{t('Open a new one', 'افتح شركة جديدة')}</summary><div className="mt-3">{form}</div></details>{out}</div></AuthShell>;
}
