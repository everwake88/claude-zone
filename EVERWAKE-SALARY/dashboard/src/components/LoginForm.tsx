'use client';
import Link from 'next/link';
import { login, requestReset, setOwnPassword } from '@/app/actions';
import { ActionForm, Submit, FormStatus } from './Submit';

type W = Record<string, string>;

export function LoginForm({ w }: { w: W }) {
  return (
    <ActionForm action={login} className="form">{(state) => (<>
      <div className="field"><label htmlFor="username">{w.username}</label>
        <input className="input ltr" id="username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus /></div>
      <div className="field">
        <div className="label-row"><label htmlFor="password">{w.password}</label><Link className="small-link" href="/forgot">{w.forgot}</Link></div>
        <input className="input ltr" id="password" name="password" type="password" autoComplete="current-password" required aria-describedby="pw-h" />
        <span className="hint" id="pw-h">{w.passwordHint}</span>
      </div>
      <FormStatus state={state} />
      <Submit pending={w.signingIn}>{w.submit}</Submit>
    </>)}</ActionForm>
  );
}

export function ForgotForm({ w }: { w: W }) {
  return (
    <ActionForm action={requestReset} className="form">{(state) => state?.ok ? (
      <p className="notice plain-ok" role="status">{state.message}</p>
    ) : (<>
      <div className="field"><label htmlFor="username">{w.username}</label>
        <input className="input ltr" id="username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus /></div>
      <FormStatus state={state} />
      <Submit pending={w.sending}>{w.send}</Submit>
    </>)}</ActionForm>
  );
}

export function SetPasswordForm({ w }: { w: W }) {
  return (
    <ActionForm action={setOwnPassword} className="form">{(state) => (<>
      <input type="text" name="username" autoComplete="username" value={w.login} readOnly hidden />
      <div className="field"><label htmlFor="password">{w.new}</label>
        <input className="input ltr" id="password" name="password" type="password" minLength={10} autoComplete="new-password" required autoFocus aria-describedby="np-h" />
        <span className="hint" id="np-h">{w.rule}</span></div>
      <div className="field"><label htmlFor="again">{w.again}</label>
        <input className="input ltr" id="again" name="again" type="password" minLength={10} autoComplete="new-password" required /></div>
      <FormStatus state={state} />
      <Submit pending={w.saving}>{w.save}</Submit>
    </>)}</ActionForm>
  );
}
