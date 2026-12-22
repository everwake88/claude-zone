'use client';
import Link from 'next/link';
import { useState } from 'react';
import { login, requestReset, setOwnPassword } from '@/actions/auth';
import { Form, Submit, useT } from './client';
import { In } from './ui';

export function LoginForm({ next }: { next: string }) {
  const t = useT();
  return (
    <Form action={login}>
      <input type="hidden" name="next" value={next} />
      <In name="username" label={t('Username', 'اسم المستخدم')} className="ltr" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus />
      <In name="password" label={t('Password', 'كلمة المرور')} className="ltr" type="password" autoComplete="current-password" required hint={t('A one-time password works here too.', 'كلمة المرور المؤقتة تعمل هنا أيضاً.')} />
      <Submit className="btn primary w-full !min-h-[42px]">{t('Sign in', 'دخول')}</Submit>
      <Link className="link justify-self-center text-[13.5px]" href="/forgot">{t('I forgot my password', 'نسيت كلمة المرور')}</Link>
    </Form>
  );
}
export function ForgotForm() {
  const t = useT(); const [done, set] = useState('');
  if (done) return <p className="note pos" role="status">{done}</p>;
  return (
    <Form action={requestReset} onDone={(s) => set(String(s?.data ?? ''))}>
      <In name="username" label={t('Username', 'اسم المستخدم')} className="ltr" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus />
      <Submit className="btn primary w-full !min-h-[42px]">{t('Tell my manager', 'أبلغ مديري')}</Submit>
    </Form>
  );
}
export function SetPasswordForm({ username }: { username: string }) {
  const t = useT();
  return (
    <Form action={setOwnPassword}>
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
      <In name="password" label={t('New password', 'كلمة المرور الجديدة')} className="ltr" type="password" minLength={10} autoComplete="new-password" required autoFocus hint={t('At least 10 characters. Nobody else sees it.', '10 أحرف على الأقل. لا يراها أحد غيرك.')} />
      <In name="again" label={t('The same password again', 'أعد كتابتها')} className="ltr" type="password" minLength={10} autoComplete="new-password" required />
      <Submit className="btn primary w-full !min-h-[42px]">{t('Save and open the dashboard', 'حفظ وفتح لوحة التحكم')}</Submit>
    </Form>
  );
}
