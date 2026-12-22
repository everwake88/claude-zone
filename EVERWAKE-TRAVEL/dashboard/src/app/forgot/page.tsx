import Link from 'next/link';
import { getT } from '@/lib/auth';
import { AuthShell } from '@/components/AuthShell';
import { ForgotForm } from '@/components/AuthForms';
export const metadata = { title: 'Forgot password' };
export default async function Page() {
  const { t } = await getT();
  return <AuthShell back="/forgot" title={t('Forgot your password?', 'نسيت كلمة المرور؟')} sub={t('A manager in your agency gives you a one-time password.', 'مديرك في الوكالة يعطيك كلمة مرور مؤقتة.')}><ForgotForm /><p className="mt-5"><Link className="link text-[13.5px]" href="/login">{t('Back to sign in', 'العودة لتسجيل الدخول')}</Link></p></AuthShell>;
}
