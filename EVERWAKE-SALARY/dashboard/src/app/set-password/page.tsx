import { redirect } from 'next/navigation';
import { currentUser, getT } from '@/lib/auth';
import { Mark } from '@/components/Mark';
import { SetPasswordForm } from '@/components/LoginForm';
import { logout } from '../actions';

export const dynamic = 'force-dynamic';

// Right after signing in with a one-time password: they choose their own, which nobody else sees.
export default async function SetPassword() {
  const me = await currentUser();
  if (!me) redirect('/login');
  if (!me.mc) redirect('/');
  const { t } = await getT();
  return (
    <div className="login">
      <div className="login-card">
        <div className="brand" style={{ padding: 0 }}>
          <Mark size={36} />
          <div><div className="brand-name">{me.name}</div><div className="brand-sub ltr" style={{ textAlign: 'start' }}>{me.login}</div></div>
        </div>
        <div>
          <h1>{t('sp.title')}</h1>
          <p className="muted" style={{ marginTop: 6 }}>{t('sp.sub')}</p>
        </div>
        <SetPasswordForm w={{ login: me.login, new: t('sp.new'), again: t('sp.again'), rule: t('st.passwordRule'), save: t('sp.save'), saving: t('sp.saving') }} />
        <form action={logout}><button type="submit" className="small-link as-button">{t('nav.signout')}</button></form>
      </div>
      <p className="powered login-foot">Powered by <b>Everwake</b></p>
    </div>
  );
}
