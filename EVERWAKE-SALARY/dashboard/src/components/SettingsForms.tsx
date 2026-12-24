'use client';
import { useActionState, useEffect, useRef, useState } from 'react';
import { saveCompany, saveChannel, addMember, giveOneTimePassword, changePassword, type OtpState } from '@/app/actions';
import { ActionForm, Submit, FormStatus } from './Submit';

type W = Record<string, string>;

export function CompanyForm({ s, w }: { s: { company_name: string; agent_name: string; hr_contact: string; agent_enabled: boolean }; w: W }) {
  return (
    <ActionForm action={saveCompany} className="form">{(state) => (<>
      <div className="two">
        <div className="field"><label htmlFor="company_name">{w.companyName}</label><input className="input" id="company_name" name="company_name" defaultValue={s.company_name} required /></div>
        <div className="field"><label htmlFor="agent_name">{w.agentName}</label><input className="input" id="agent_name" name="agent_name" defaultValue={s.agent_name} aria-describedby="an-h" required /><span className="hint" id="an-h">{w.agentNameHint}</span></div>
      </div>
      <div className="field"><label htmlFor="hr_contact">{w.hrContact}</label><input className="input" id="hr_contact" name="hr_contact" defaultValue={s.hr_contact} aria-describedby="hc-h" /><span className="hint" id="hc-h">{w.hrContactHint}</span></div>
      <div className="switch-row">
        <div><div style={{ fontWeight: 500 }} id="ag-l">{w.agent}</div><div className="hint">{w.agentHint}</div></div>
        <span className="switch"><input type="checkbox" role="switch" name="agent_enabled" aria-labelledby="ag-l" defaultChecked={s.agent_enabled} /><span /></span>
      </div>
      <div className="form-foot"><Submit>{w.save}</Submit><FormStatus state={state} /></div>
    </>)}</ActionForm>
  );
}

export function ChannelForm({ c, webhook, w }: { c: { provider: string; base_url: string; instance: string; has_key: boolean }; webhook: string; w: W }) {
  const [copied, setCopied] = useState(false);
  return (
    <ActionForm action={saveChannel} className="form">{(state) => (<>
      <div className="field">
        <label htmlFor="provider">{w.provider}</label>
        <select className="select" id="provider" name="provider" defaultValue={c.provider}>
          <option value="evolution">{w.evolution}</option>
          <option value="cloud" disabled>{w.cloud}</option>
        </select>
      </div>
      <div className="two">
        <div className="field"><label htmlFor="base_url">{w.baseUrl}</label><input className="input ltr" id="base_url" name="base_url" type="url" placeholder="https://evo.example.com" defaultValue={c.base_url} /></div>
        <div className="field"><label htmlFor="instance">{w.instance}</label><input className="input ltr" id="instance" name="instance" defaultValue={c.instance} /></div>
      </div>
      <div className="field">
        <label htmlFor="api_key">{w.apiKey}</label>
        <input className="input ltr" id="api_key" name="api_key" type="password" autoComplete="off" placeholder={c.has_key ? '••••••••••••' : ''} aria-describedby="ak-h" />
        <span className="hint" id="ak-h">{w.apiKeyHint}</span>
      </div>
      <div className="field">
        <label htmlFor="webhook">{w.webhook}</label>
        <div className="copybox">
          <input className="input" id="webhook" readOnly value={webhook} aria-describedby="wh-h" />
          <button type="button" className="btn" onClick={async () => { await navigator.clipboard.writeText(webhook); setCopied(true); setTimeout(() => setCopied(false), 1600); }}>
            {copied ? w.copied : w.copy}
          </button>
        </div>
        <span className="hint" id="wh-h">{w.webhookHint}</span>
      </div>
      <div className="form-foot"><Submit>{w.save}</Submit><FormStatus state={state} /></div>
    </>)}</ActionForm>
  );
}

// The one-time password, shown once to the person who created or reset the account, to hand over.
function OtpCard({ state, w }: { state: NonNullable<OtpState>; w: W }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="otp" role="status">
      <div className="otp-head">{w.otpFor.replace('{name}', state.who || '')}</div>
      <div className="otp-row">
        <code className="otp-code ltr">{state.otp}</code>
        <button type="button" className="btn sm" onClick={async () => { await navigator.clipboard.writeText(state.otp || ''); setCopied(true); setTimeout(() => setCopied(false), 1600); }}>
          {copied ? w.copied : w.copy}
        </button>
      </div>
      <p className="hint">{w.otpHint.replace('{until}', state.until || '')}</p>
    </div>
  );
}

// A new account: a name, a username and a role. No password: the creator gets a one-time one to hand over.
export function AddMemberForm({ w, canAdmin }: { w: W; canAdmin: boolean }) {
  const [state, run, pending] = useActionState<OtpState, FormData>(addMember, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.ok) ref.current?.reset(); }, [state]);
  return (
    <form ref={ref} action={run} className="form">
      <div className="two">
        <div className="field"><label htmlFor="m_name">{w.name}</label><input className="input" id="m_name" name="name" required autoComplete="off" /></div>
        <div className="field"><label htmlFor="m_user">{w.username}</label>
          <input className="input ltr" id="m_user" name="username" required pattern="[A-Za-z0-9][A-Za-z0-9._@\-]{2,39}" autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby="mu-h" />
          <span className="hint" id="mu-h">{w.usernameHint}</span></div>
        <div className="field"><label htmlFor="m_role">{w.role}</label>
          <select className="select" id="m_role" name="role" defaultValue="hr"><option value="hr">{w.hr}</option>{canAdmin && <option value="admin">{w.admin}</option>}</select>
          {!canAdmin && <span className="hint">{w.hrCreatesHr}</span>}</div>
      </div>
      <div className="form-foot">
        <button type="submit" className="btn" disabled={pending} aria-busy={pending || undefined}>{w.create}</button>
        {state?.error && <p className="status err" role="alert">{state.error}</p>}
      </div>
      {state?.ok && state.otp && <OtpCard state={state} w={w} />}
    </form>
  );
}

// For someone who forgot their password (or never used the first one): a new one-time password.
export function ResetButton({ id, w, asked }: { id: string; w: W; asked: boolean }) {
  const [state, run, pending] = useActionState<OtpState, FormData>(giveOneTimePassword, null);
  return (
    <form action={run} className="reset">
      <input type="hidden" name="id" value={id} />
      {!(state?.ok) && <button type="submit" className={asked ? 'btn sm primary' : 'btn sm'} disabled={pending} aria-busy={pending || undefined}>{w.reset}</button>}
      {state?.error && <p className="status err" role="alert">{state.error}</p>}
      {state?.ok && state.otp && <OtpCard state={state} w={w} />}
    </form>
  );
}

export function PasswordForm({ w }: { w: W }) {
  return (
    <ActionForm action={changePassword} resetOnOk className="form" style={{ maxWidth: 420 }}>{(state) => (<>
      <div className="field"><label htmlFor="cp">{w.currentPassword}</label><input className="input ltr" id="cp" name="current" type="password" required autoComplete="current-password" /></div>
      <div className="field"><label htmlFor="np">{w.newPassword}</label><input className="input ltr" id="np" name="password" type="password" minLength={10} required autoComplete="new-password" aria-describedby="np-h" /><span className="hint" id="np-h">{w.passwordRule}</span></div>
      <div className="form-foot"><Submit className="btn">{w.change}</Submit><FormStatus state={state} /></div>
    </>)}</ActionForm>
  );
}
