import Link from 'next/link';
import { getT } from '@/lib/auth';
import { one } from '@/lib/db';
import { Mark } from '@/components/Mark';
import { ForgotForm } from '@/components/LoginForm';

export const dynamic = 'force-dynamic';

// "I forgot my password": the request goes to the admins, who give a one-time password in person.
export default async function Forgot() {
  const { t } = await getT();
  const s = await one<{ company_name: string }>('select company_name from salary.settings').catch(() => null);
  return (
    <div className="login">
      <div className="login-card">
        <div className="brand" style={{ padding: 0 }}>
          <Mark size={36} />
          <div><div className="brand-name">{s?.company_name}</div><div className="brand-sub">{t('app.name')}</div></div>
        </div>
        <div>
          <h1>{t('fg.title')}</h1>
          <p className="muted" style={{ marginTop: 6 }}>{t('fg.sub')}</p>
        </div>
        <ForgotForm w={{ username: t('login.username'), send: t('fg.send'), sending: t('fg.sending') }} />
        <Link className="small-link" href="/login">{t('fg.back')}</Link>
      </div>
      <p className="powered login-foot">Powered by <b>Everwake</b></p>
    </div>
  );
}
