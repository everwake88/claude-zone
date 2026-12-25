import { redirect } from 'next/navigation';
import { account, getT } from '@/lib/auth';
import { AuthShell } from '@/components/AuthShell';
import { SetPasswordForm } from '@/components/AuthForms';
export const metadata = { title: 'Choose your password' };
export default async function Page() {
  const a = await account(); if (!a) redirect('/login'); if (!a.mustChange) redirect('/');
  const { t } = await getT();
  return <AuthShell back="/set-password" title={t('Choose your password', 'اختر كلمة المرور')} sub={t('The one-time password has done its job.', 'كلمة المرور المؤقتة انتهى دورها.')}><SetPasswordForm username={a.username} /></AuthShell>;
}
