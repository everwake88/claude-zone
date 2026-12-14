import { html, useState } from '../lib/h.js';
import { useStore } from '../lib/store.js';
import { login, forgotPassword, chooseFirstPassword, cancelFirstSignIn } from '../state.js';
import { Icon } from './icons.js';

const CFG = window.DESK_CONFIG || {};

function Art() {
  return html`<section class="login__art">
    <div class="brand"><span class="brand__mark">${CFG.brandMark || 'KAZA'}</span><span>${CFG.brandName || 'Kaza Desk'}</span></div>
    <div style=${{ position: 'relative', zIndex: 1 }}>
      <h1>Every customer answered within 15 minutes.</h1>
      <p>WhatsApp, Messenger and Instagram in one calm inbox. The AI handles the questions; you handle the people.</p>
      <div class="login__points">
        <div><span><${Icon} name="zap" /></span>Press Ready and chats come to you, never more than your share.</div>
        <div><span><${Icon} name="clock" /></span>Reminders before a customer waits too long.</div>
        <div><span><${Icon} name="transfer" /></span>Busy? Ask a teammate to take a chat in one click.</div>
      </div>
    </div>
    <div style=${{ opacity: 0.7, fontSize: '12px', position: 'relative', zIndex: 1 }}>${CFG.poweredBy || ''}</div>
  </section>`;
}

const SmallBrand = () =>
  html`<div class="brand only-sm"><span class="brand__mark">${CFG.brandMark || 'KAZA'}</span><span>${CFG.brandName || 'Kaza Desk'}</span></div>`;

function PasswordInput({ value, onInput, autocomplete, autofocus = false }) {
  const [show, setShow] = useState(false);
  return html`<div class="pw">
    <input class="input" type=${show ? 'text' : 'password'} autocomplete=${autocomplete} required autofocus=${autofocus}
      value=${value} onInput=${(e) => onInput(e.target.value)} />
    <button type="button" class="btn ghost icon" onClick=${() => setShow(!show)} aria-label=${show ? 'Hide password' : 'Show password'}>
      <${Icon} name=${show ? 'eyeOff' : 'eye'} />
    </button>
  </div>`;
}

// "Forgot your password?": the request goes to the supervisors, who give a new
// one-time password.
function Forgot({ onBack, initial }) {
  const [username, setUsername] = useState(initial || '');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [error, setError] = useState(null);
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setDone(await forgotPassword(username.trim()));
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }
  return html`<form class="login__card" onSubmit=${submit}>
    <${SmallBrand} />
    <div>
      <h2>Forgot your password?</h2>
      <p>We will ask your supervisor to give you a new one-time password.</p>
    </div>
    ${done ? html`<div class="login__note">${done}</div>` : null}
    ${error ? html`<div class="login__error" role="alert">${error}</div>` : null}
    ${done
      ? null
      : html`<label class="field">
          <span>Your username</span>
          <input class="input" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus
            value=${username} onInput=${(e) => setUsername(e.target.value)} />
        </label>
        <button class="btn primary" style=${{ height: '44px' }} disabled=${busy || !username.trim()}>
          ${busy ? 'Sending…' : 'Ask my supervisor'}</button>`}
    <div class="login__foot"><button type="button" class="linkish" onClick=${onBack}>Back to sign in</button></div>
  </form>`;
}

// After signing in with a one-time password: they choose their own, which
// nobody else ever sees (only its hash is stored).
export function ChoosePassword() {
  const me = useStore((s) => s.me);
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const mismatch = again && next !== again;
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    if (next.length < 8) return setError('Use at least 8 characters.');
    if (next !== again) return setError('The two passwords are not the same.');
    setBusy(true);
    setError(null);
    try {
      await chooseFirstPassword(next);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return html`<div class="login">
    <${Art} />
    <section class="login__panel">
      <form class="login__card" onSubmit=${submit}>
        <${SmallBrand} />
        <div>
          <h2>Welcome, ${(me?.user.full_name || '').split(' ')[0]}</h2>
          <p>Choose your own password. The one-time password you used will not work again.</p>
        </div>
        <div class="login__note">Only you will know this password: not your supervisor, not anyone else.</div>
        ${error ? html`<div class="login__error" role="alert">${error}</div>` : null}
        <label class="field">
          <span>New password</span>
          <${PasswordInput} value=${next} onInput=${setNext} autocomplete="new-password" autofocus=${true} />
          <small>At least 8 characters. A short sentence is easy to remember and hard to guess.</small>
        </label>
        <label class="field">
          <span>Type it again</span>
          <${PasswordInput} value=${again} onInput=${setAgain} autocomplete="new-password" />
          ${mismatch ? html`<small style=${{ color: 'var(--danger)' }}>Not the same yet.</small>` : null}
        </label>
        <button class="btn primary" style=${{ height: '44px' }} disabled=${busy || next.length < 8 || next !== again}>
          ${busy ? 'Saving…' : 'Save and start'}</button>
        <div class="login__foot"><button type="button" class="linkish" onClick=${cancelFirstSignIn}>Sign out</button></div>
      </form>
    </section>
  </div>`;
}

export function Login() {
  const { loginError, loginNote } = useStore((s) => ({ loginError: s.loginError, loginNote: s.loginNote }));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    await login(username.trim(), password);
    setBusy(false);
  }

  return html`<div class="login">
    <${Art} />
    <section class="login__panel">
      ${forgot
        ? html`<${Forgot} initial=${username} onBack=${() => setForgot(false)} />`
        : html`<form class="login__card" onSubmit=${submit}>
          <${SmallBrand} />
          <div>
            <h2>Sign in to start your shift</h2>
            <p>Your check-in time is recorded when you sign in.</p>
          </div>
          ${loginNote ? html`<div class="login__note">${loginNote}</div>` : null}
          ${loginError ? html`<div class="login__error" role="alert">${loginError}</div>` : null}
          <label class="field">
            <span>Username</span>
            <input class="input" autocomplete="username" autocapitalize="none" spellcheck="false" required
              value=${username} onInput=${(e) => setUsername(e.target.value)} autofocus />
          </label>
          <label class="field">
            <span>Password</span>
            <${PasswordInput} value=${password} onInput=${setPassword} autocomplete="current-password" />
          </label>
          <button class="btn primary" style=${{ height: '44px' }} disabled=${busy}>${busy ? 'Signing in…' : 'Sign in'}</button>
          <div class="login__foot">
            <button type="button" class="linkish" onClick=${() => setForgot(true)}>Forgot your password?</button>
          </div>
        </form>`}
    </section>
  </div>`;
}
