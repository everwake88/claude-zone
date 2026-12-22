import { getT } from '@/lib/auth';
import { logout } from '@/actions/auth';
import { AuthShell } from '@/components/AuthShell';
export default async function Page() {
  const { t } = await getT();
  return <AuthShell back="/no-agency" title={t('No agency yet', 'لا توجد وكالة بعد')} sub={t('Your account works, but it is not in any agency. Ask the owner to add you, then sign in again.', 'حسابك يعمل لكنه غير مضاف لأي وكالة. اطلب من المالك إضافتك ثم ادخل من جديد.')}><form action={logout}><button className="btn">{t('Sign out', 'خروج')}</button></form></AuthShell>;
}
