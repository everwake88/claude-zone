// Supervisors and admins: the people who use the desk.
//
// New accounts and resets get a one-time password: it works for one sign-in,
// then the person chooses their own, which nobody else ever sees.
import { html, useEffect, useState } from '../lib/h.js';
import { useStore } from '../lib/store.js';
import { dayLabel, clock } from '../lib/time.js';
import { get, api, post, toast, isAdmin, isDev, dismissToastKey } from '../state.js';
import { Icon } from './icons.js';
import { Avatar, Modal, Empty } from './common.js';

const ROLE_HELP = {
  agent: 'Answers chats.',
  supervisor: 'Answers chats, sees Live and Reports, manages agents.',
  admin: 'Everything, including settings and other supervisors.',
};

const when = (d) => `${dayLabel(d)} ${clock(d)}`;

export function Secret({ title, text, username, password, expires_at: expiresAt, onClose }) {
  const copy = () => navigator.clipboard?.writeText(`Username: ${username}\nOne-time password: ${password}`).then(
    () => toast({ tone: 'ok', icon: 'copy', title: 'Copied' }),
    () => {},
  );
  return html`<${Modal} title=${title} onClose=${onClose} footer=${html`<button class="btn primary" onClick=${onClose}>Done</button>`}>
    <p style=${{ margin: 0, color: 'var(--text-2)' }}>${text}</p>
    <div class="kv"><div><span>Username</span><b>${username}</b></div></div>
    <div class="secret"><span>${password}</span><button class="btn sm" onClick=${copy}><${Icon} name="copy" cls="sm" />Copy</button></div>
    <div class="callout warn"><${Icon} name="info" cls="sm" />
      <span>This one-time password works for one sign-in only${expiresAt ? `, until ${when(expiresAt)}` : ''}.
      Then they choose their own password, which nobody else can see. It is shown here only once.</span></div>
  <//>`;
}

function UserForm({ user, me, onClose, onSaved }) {
  const editing = !!user;
  const [f, setF] = useState({
    full_name: user?.full_name || '',
    employee_id: user?.employee_id || '',
    username: user?.username || '',
    role: user?.role || 'agent',
    max_chats: user?.max_chats ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const roles = isAdmin(me) ? ['agent', 'supervisor', 'admin'] : ['agent'];
  const devRow = user?.role === 'developer';

  async function save() {
    setBusy(true);
    setError(null);
    const body = {
      full_name: f.full_name,
      employee_id: f.employee_id,
      username: f.username,
      max_chats: f.max_chats === '' ? null : Number(f.max_chats),
    };
    if (!devRow) body.role = f.role;
    try {
      const res = editing ? await api('PATCH', `/api/users/${user.id}`, body) : await api('POST', '/api/users', body);
      onSaved(res, !editing);
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  return html`<${Modal} title=${editing ? `Edit ${user.full_name}` : 'Add a team member'} onClose=${onClose}
    subtitle=${editing ? null : 'They get a one-time password for their first sign-in, then choose their own.'}
    footer=${html`<button class="btn" onClick=${onClose}>Cancel</button>
      <button class="btn primary" disabled=${busy} onClick=${save}>${editing ? 'Save' : 'Add'}</button>`}>
    ${error ? html`<div class="login__error">${error}</div>` : null}
    <div class="form-grid">
      <label class="field"><span>Full name</span><input class="input" value=${f.full_name} onInput=${set('full_name')} dir="auto" /></label>
      <label class="field"><span>Employee ID</span><input class="input" placeholder="2B-014" value=${f.employee_id} onInput=${set('employee_id')} /></label>
      <label class="field"><span>Username</span><input class="input" autocapitalize="none" spellcheck="false" placeholder="nour.ali" value=${f.username} onInput=${set('username')} /></label>
      ${devRow ? html`<label class="field"><span>Role</span><input class="input" value="developer" disabled />
          <small>Set on the server (DEVELOPER_USERNAMES).</small></label>`
        : html`<label class="field"><span>Role</span>
        <select class="select" value=${f.role} onChange=${set('role')}>${roles.map((r) => html`<option value=${r}>${r[0].toUpperCase() + r.slice(1)}</option>`)}</select>
        <small>${ROLE_HELP[f.role]}</small>
      </label>`}
      <label class="field"><span>Max chats at once</span><input class="input" type="number" min="1" max="200" placeholder=${`Default (${me.settings.max_chats})`} value=${f.max_chats} onInput=${set('max_chats')} />
        <small>Leave empty for the team default.</small></label>
    </div>
  <//>`;
}

// Where someone's password stands, in words a supervisor understands.
function PasswordState({ u }) {
  if (!u.must_change_password) return null;
  if (u.temp_used_at) return html`<span class="tag warn" title="Signed in with the one-time password; choosing their own">Choosing password</span>`;
  const expired = u.temp_expires_at && new Date(u.temp_expires_at) < new Date();
  return expired
    ? html`<span class="tag danger" title="The one-time password expired. Reset to give a new one.">One-time password expired</span>`
    : html`<span class="tag accent" title=${u.temp_expires_at ? `Works until ${when(u.temp_expires_at)}` : ''}>Waiting for first sign-in</span>`;
}

// "I forgot my password" requests from the sign-in page.
function Requests({ requests, onIssue, onDismiss }) {
  if (!requests?.length) return null;
  return html`<section class="panel" style=${{ marginBottom: '16px' }}>
    <div class="panel__head"><h2><${Icon} name="key" cls="sm" /> Forgotten passwords</h2>
      <p>They asked from the sign-in page. Give a new one-time password, or dismiss it if it was not them.</p></div>
    <div class="panel__body table-wrap"><table class="t">
      <tbody>${requests.map((r) => html`<tr key=${r.id}>
        <td><div class="who"><${Avatar} name=${r.full_name} size="sm" /><div><b dir="auto">${r.full_name}</b><small>${r.employee_id} · ${r.username}</small></div></div></td>
        <td class="muted">Asked ${when(r.created_at)}</td>
        <td class="r" style=${{ whiteSpace: 'nowrap' }}>
          ${r.can_issue
            ? html`<button class="btn primary sm" onClick=${() => onIssue(r)}><${Icon} name="key" cls="sm" />Give a one-time password</button>
              <button class="btn ghost sm" onClick=${() => onDismiss(r)}>Dismiss</button>`
            : html`<span class="muted">An admin answers this one.</span>`}
        </td>
      </tr>`)}</tbody>
    </table></div>
  </section>`;
}

export function Team() {
  const me = useStore((s) => s.me);
  const seq = useStore((s) => s.pwRequestSeq);
  const [users, setUsers] = useState(null);
  const [requests, setRequests] = useState([]);
  const [error, setError] = useState(null);
  const [form, setForm] = useState(null); // null | 'new' | user
  const [secret, setSecret] = useState(null);
  const [q, setQ] = useState('');

  const load = () => {
    get('/api/users').then((d) => setUsers(d.users), (e) => setError(e.message));
    get('/api/password-requests').then((d) => setRequests(d.requests), () => {});
  };
  useEffect(() => {
    load();
  }, [seq]);

  const canManage = (u) => isAdmin(me) ? u.role !== 'developer' || isDev(me) : u.role === 'agent';
  const showSecret = (u, res, title) => setSecret({
    title, text: `Give these to ${u.full_name} in person or privately.`,
    username: u.username, password: res.password, expires_at: res.expires_at,
  });

  async function resetPassword(u) {
    if (!confirm(`Give ${u.full_name} a new one-time password? They are signed out and their current password stops working.`)) return;
    try {
      showSecret(u, await api('PATCH', `/api/users/${u.id}`, { reset_password: true }), 'New one-time password');
      load();
    } catch (err) {
      toast({ tone: 'hot', title: 'Could not reset', text: err.message });
    }
  }
  async function issue(r) {
    try {
      const res = await post(`/api/password-requests/${r.id}/resolve`, { action: 'issue' });
      dismissToastKey(`pw-${r.user_id}`);
      showSecret(r, res, 'New one-time password');
      load();
    } catch (err) {
      toast({ tone: 'hot', title: 'Could not give a password', text: err.message });
    }
  }
  async function dismiss(r) {
    if (!confirm(`Dismiss ${r.full_name}'s request? Their password stays as it is.`)) return;
    try {
      await post(`/api/password-requests/${r.id}/resolve`, { action: 'dismiss' });
      dismissToastKey(`pw-${r.user_id}`);
      load();
    } catch (err) {
      toast({ tone: 'hot', title: 'Could not dismiss', text: err.message });
    }
  }
  async function toggleActive(u) {
    if (u.is_active && !confirm(`Switch off ${u.full_name}? They are signed out and their chats go back to the team.`)) return;
    try {
      await api('PATCH', `/api/users/${u.id}`, { is_active: !u.is_active });
      load();
    } catch (err) {
      toast({ tone: 'hot', title: 'Could not change', text: err.message });
    }
  }

  const list = (users || []).filter((u) => !q || `${u.full_name} ${u.username} ${u.employee_id}`.toLowerCase().includes(q.toLowerCase()));
  const active = (users || []).filter((u) => u.is_active && u.role !== 'developer');

  return html`<div class="page"><div class="page__inner">
    <div class="page__head">
      <div style=${{ flex: 1 }}><h1>Team</h1><p>${active.length} active accounts · ${active.filter((u) => u.role === 'agent').length} agents</p></div>
      <div class="search"><${Icon} name="search" cls="sm" /><input class="input" placeholder="Search people" value=${q} onInput=${(e) => setQ(e.target.value)} /></div>
      <button class="btn primary" onClick=${() => setForm('new')}><${Icon} name="userPlus" cls="sm" />Add person</button>
    </div>
    ${error ? html`<div class="callout warn">${error}</div>` : null}
    <${Requests} requests=${requests} onIssue=${issue} onDismiss=${dismiss} />
    <section class="panel"><div class="panel__body table-wrap">
      ${users && !list.length ? html`<${Empty} icon="users" title="Nobody here yet">Add your agents to get started.</${Empty}>` : null}
      ${list.length ? html`<table class="t">
        <thead><tr><th>Person</th><th>Username</th><th>Role</th><th class="r">Max chats</th><th>Last sign-in</th><th>Status</th><th></th></tr></thead>
        <tbody>
          ${list.map((u) => html`<tr key=${u.id} style=${u.is_active ? null : { opacity: 0.55 }}>
            <td><div class="who"><${Avatar} name=${u.full_name} size="sm" /><div><b dir="auto">${u.full_name}</b><small>${u.employee_id}</small></div></div></td>
            <td class="num">${u.username}</td>
            <td><span class=${`tag ${u.role === 'agent' ? '' : 'accent'}`}>${u.role}</span></td>
            <td class="r num">${u.role === 'developer' ? '—' : u.max_chats ?? html`<span class="muted">${me.settings.max_chats}</span>`}</td>
            <td>${u.last_login ? when(u.last_login) : html`<span class="muted">Never</span>`}</td>
            <td style=${{ whiteSpace: 'nowrap' }}>${u.is_active ? html`<span class="tag ok">Active</span>` : html`<span class="tag">Switched off</span>`}
              ${' '}<${PasswordState} u=${u} /></td>
            <td class="r" style=${{ whiteSpace: 'nowrap' }}>
              ${canManage(u) ? html`
                <button class="btn ghost sm" onClick=${() => setForm(u)}>Edit</button>
                ${u.id !== me.user.id ? html`<button class="btn ghost sm" onClick=${() => resetPassword(u)}><${Icon} name="key" cls="sm" />Reset</button>
                  <button class=${`btn ghost sm ${u.is_active ? 'danger' : ''}`} onClick=${() => toggleActive(u)}>${u.is_active ? 'Switch off' : 'Switch on'}</button>` : null}
              ` : null}
            </td>
          </tr>`)}
        </tbody>
      </table>` : null}
    </div></section>
    ${form ? html`<${UserForm} user=${form === 'new' ? null : form} me=${me} onClose=${() => setForm(null)}
      onSaved=${(res, created) => {
        setForm(null);
        load();
        if (created) showSecret(res.user, res, 'Account created');
        else toast({ tone: 'ok', icon: 'check', title: 'Saved' });
      }} />` : null}
    ${secret ? html`<${Secret} ...${secret} onClose=${() => setSecret(null)} />` : null}
  </div></div>`;
}
