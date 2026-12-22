import { redirect } from 'next/navigation';
import { getT, meOrNull } from '@/lib/auth';
import { AuthShell } from '@/components/AuthShell';
import { LoginForm } from '@/components/AuthForms';
export const metadata = { title: 'Sign in' };
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (await meOrNull()) redirect('/');
  const { t } = await getT(); const { next = '/' } = await searchParams;
  return <AuthShell back="/login" title={t('Sign in', 'تسجيل الدخول')} sub={t('Your agency’s workspace.', 'مساحة عمل وكالتك.')}><LoginForm next={next} /></AuthShell>;
}
