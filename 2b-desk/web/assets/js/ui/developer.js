// The developer page: only the developer account sees it.
//
//   Accounts       who made each account, where each password stands, suspend / reset anyone
//   History        every account event: created, one-time password used, password chosen,
//                  sign-ins, failed sign-ins, forgotten passwords, resets, outside-hours opens
//   Sign-ins       every check-in and check-out, and which were outside working hours
//   Working hours  each person's shift, so outside-hours opens can be flagged
//   Developer key  the 16-digit key that unlocks one-time passwords
//   AI & QA        after how many AI replies a customer goes to the team; the QA
//                  card the AI scores the team's resolved chats against
//
// A one-time password is shown only after typing the developer key. The
// passwords people choose for themselves are never stored readably, so they
// cannot be shown here or anywhere.
import { html, useEffect, useState } from '../lib/h.js';
import { useStore } from '../lib/store.js';
import { dayLabel, clock, human, dateKey, shiftDay, now } from '../lib/time.js';
import { get, api, post, toast } from '../state.js';
import { Icon } from './icons.js';
import { Avatar, Modal, Empty } from './common.js';
import { Secret } from './team.js';

const when = (d) => (d ? `${dayLabel(d)} ${clock(d)}` : '—');
const DAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri']; // the week in Egypt starts on Saturday
const DAY_NAME = { sat: 'Sat', sun: 'Sun', mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri' };
const cleanKey = (v) => String(v || '').replace(/[\s-]/g, '');
const KEY_OK = (v) => /^\d{16}$/.test(cleanKey(v));

// The key is kept in memory for 10 minutes after its last use, on this page only.
let held = null; // { key, until }
const heldKey = () => (held && held.until > Date.now() ? held.key : null);
const holdKey = (key) => {
  held = { key, until: Date.now() + 10 * 60_000 };
};
const forgetKey = () => {
  held = null;
};

// ------------------------------------------------------------------ words

const REASONS = {
  wrong_password: 'wrong password',
  unknown_user: 'no such username',
  switched_off: 'account switched off',
  one_time_used: 'one-time password already used',
  one_time_expired: 'one-time password expired',
};

function describe(e) {
  const user = html`<b dir="auto">${e.user_name || e.username || 'someone'}</b>`;
  const actor = html`<b dir="auto">${e.actor_name || 'Someone'}</b>`;
  const d = e.data || {};
  switch (e.type) {
    case 'account_created':
      return html`${actor} created the account for ${user} (${d.role})${d.secret_kept === false ? html` <span class="muted">· one-time password not kept (no developer key yet)</span>` : ''}`;
    case 'password_reset':
      return html`${actor} gave ${user} a new one-time password${d.secret_kept === false ? html` <span class="muted">· not kept (no developer key yet)</span>` : ''}`;
    case 'temp_password_used': return html`${user} signed in with the one-time password`;
    case 'password_set': return html`${user} chose their own password <span class="muted">(hidden from everyone)</span>`;
    case 'password_changed': return html`${user} changed their password <span class="muted">(hidden from everyone)</span>`;
    case 'login': return html`${user} signed in`;
    case 'login_failed':
      return html`Failed sign-in as <b>${e.username}</b>: ${REASONS[d.reason] || d.reason}`;
    case 'forgot_requested':
      return d.known
        ? html`${user} asked for a new password${d.repeated ? ' again' : ''}${d.active ? '' : ' (account switched off)'}`
        : html`Someone asked for a new password for <b>${e.username}</b> <span class="muted">(no such username)</span>`;
    case 'forgot_dismissed': return html`${actor} dismissed ${user}’s password request`;
    case 'account_suspended': return html`${actor} switched off ${user}`;
    case 'account_restored': return html`${actor} switched ${user} back on`;
    case 'role_changed':
      return d.by === 'server'
        ? html`${user} became ${d.to} <span class="muted">(server setting)</span>`
        : html`${actor} changed ${user}’s role: ${d.from} → ${d.to}`;
    case 'account_edited':
      return html`${actor} edited ${user}: ${Object.entries(d.changes || {}).map(([k, v]) => `${k.replace('_', ' ')} ${v.from ?? '—'} → ${v.to ?? '—'}`).join(', ')}`;
    case 'shift_set': return html`${actor} set ${user}’s working hours: ${shiftText(d.shift)}`;
    case 'dashboard_open': return html`${user} opened the dashboard outside working hours`;
    case 'secret_revealed': return html`${actor} viewed ${user}’s one-time password`;
    case 'key_set': return d.changed ? 'Developer key changed' : 'Developer key set';
    case 'key_failed': return html`Wrong developer key typed <span class="muted">(${d.for === 'change' ? 'changing the key' : 'showing a password'})</span>`;
    default: return e.type;
  }
}

function shiftText(shift) {
  const days = shift?.days;
  if (!days || !Object.keys(days).length) return 'not set';
  const groups = [];
  for (const d of DAYS) {
    const w = days[d];
    const label = w ? `${w[0]}–${w[1]}` : null;
    const last = groups[groups.length - 1];
    if (label && last && last.label === label && DAYS.indexOf(last.to) === DAYS.indexOf(d) - 1) last.to = d;
    else if (label) groups.push({ from: d, to: d, label });
  }
  return groups.map((g) => `${DAY_NAME[g.from]}${g.to !== g.from ? `–${DAY_NAME[g.to]}` : ''} ${g.label}`).join(', ');
}

function device(ua = '') {
  if (!ua) return '—';
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome'
    : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${b} · ${os}` : b;
}

const ENDED = {
  logout: 'Signed out',
  timeout: 'Went offline',
  replaced: 'Signed in elsewhere',
  disabled: 'Reset or switched off',
  expired: 'Shift limit reached',
};

function Who({ name, sub }) {
  return html`<div class="who"><${Avatar} name=${name || '?'} size="sm" /><div><b dir="auto">${name || '—'}</b>${sub ? html`<small>${sub}</small>` : null}</div></div>`;
}

// ------------------------------------------------------------------ reveal

function RevealModal({ eventId, person, onClose }) {
  const [key, setKey] = useState('');
  const [password, setPassword] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function reveal(k) {
    setBusy(true);
    setError(null);
    try {
      const res = await post('/api/dev/reveal', { event_id: eventId, key: cleanKey(k) });
      holdKey(cleanKey(k));
      setPassword(res.password);
    } catch (err) {
      forgetKey();
      setError(err.message);
    }
    setBusy(false);
  }
  useEffect(() => {
    if (heldKey()) reveal(heldKey());
  }, []);

  const copy = () => navigator.clipboard?.writeText(password).then(() => toast({ tone: 'ok', icon: 'copy', title: 'Copied' }), () => {});
  return html`<${Modal} title=${`${person}’s one-time password`} onClose=${onClose}
    footer=${password ? html`<button class="btn primary" onClick=${onClose}>Done</button>`
      : html`<button class="btn" onClick=${onClose}>Cancel</button>
        <button class="btn primary" disabled=${busy || !KEY_OK(key)} onClick=${() => reveal(key)}>Show</button>`}>
    ${error ? html`<div class="login__error">${error}</div>` : null}
    ${password
      ? html`<div class="secret"><span>${password}</span><button class="btn sm" onClick=${copy}><${Icon} name="copy" cls="sm" />Copy</button></div>
        <div class="callout"><${Icon} name="info" cls="sm" /><span>A one-time password works for one sign-in only. Once used, it is dead.
          The password the person chose afterwards is never stored readably, so nobody can see it. Viewing this is recorded in the history.</span></div>`
      : html`<label class="field"><span>Your 16-digit developer key</span>
          <input class="input" type="password" inputmode="numeric" autocomplete="off" maxlength="23" autofocus
            value=${key} onInput=${(e) => setKey(e.target.value)} onKeyDown=${(e) => e.key === 'Enter' && KEY_OK(key) && reveal(key)} />
          <small>Kept on this page for 10 minutes, then asked again.</small></label>`}
  <//>`;
}

// ------------------------------------------------------------------ working hours

function ShiftModal({ account, timezone, onClose, onSaved }) {
  const start = account.shift?.days || {};
  const [rows, setRows] = useState(() => Object.fromEntries(DAYS.map((d) => [d, {
    on: !!start[d], from: start[d]?.[0] || '09:00', to: start[d]?.[1] || '17:00',
  }])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (d, k, v) => setRows({ ...rows, [d]: { ...rows[d], [k]: v } });
  const first = DAYS.find((d) => rows[d].on);
  const copyFirst = () => setRows(Object.fromEntries(DAYS.map((d) => [d, rows[d].on ? { ...rows[d], from: rows[first].from, to: rows[first].to } : rows[d]])));

  async function save(clear = false) {
    setBusy(true);
    setError(null);
    const days = {};
    for (const d of DAYS) if (rows[d].on) days[d] = [rows[d].from, rows[d].to];
    try {
      const res = await api('PUT', `/api/dev/shifts/${account.id}`, { shift: clear || !Object.keys(days).length ? null : { days } });
      onSaved(res.shift);
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  return html`<${Modal} title=${`${account.full_name}’s working hours`} onClose=${onClose}
    subtitle=${`Times are ${timezone}. A sign-in or an open dashboard outside these hours is flagged. An end before the start runs past midnight.`}
    footer=${html`<button class="btn ghost danger" disabled=${busy} onClick=${() => save(true)}>Clear hours</button>
      <span style=${{ flex: 1 }}></span>
      <button class="btn" onClick=${onClose}>Cancel</button>
      <button class="btn primary" disabled=${busy} onClick=${() => save(false)}>Save</button>`}>
    ${error ? html`<div class="login__error">${error}</div>` : null}
    <table class="t"><tbody>
      ${DAYS.map((d) => html`<tr key=${d} style=${rows[d].on ? null : { opacity: 0.6 }}>
        <td style=${{ width: '110px' }}><label style=${{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <input type="checkbox" checked=${rows[d].on} onChange=${(e) => set(d, 'on', e.target.checked)} />${DAY_NAME[d]}</label></td>
        ${rows[d].on ? html`
          <td><input class="input" type="time" value=${rows[d].from} onInput=${(e) => set(d, 'from', e.target.value)} /></td>
          <td><input class="input" type="time" value=${rows[d].to} onInput=${(e) => set(d, 'to', e.target.value)} /></td>
          <td class="muted" style=${{ fontSize: '12px' }}>${rows[d].to <= rows[d].from ? 'overnight' : ''}</td>`
          : html`<td colspan="3" class="muted">Day off</td>`}
      </tr>`)}
    </tbody></table>
    ${first ? html`<div><button class="linkish" onClick=${copyFirst}>Use ${DAY_NAME[first]}’s hours for every working day</button></div>` : null}
  <//>`;
}

// ------------------------------------------------------------------ tabs

function Accounts({ accounts, me, timezone, reload, onReveal, onShift }) {
  const [secret, setSecret] = useState(null);
  const [q, setQ] = useState('');
  async function reset(a) {
    if (!confirm(`Give ${a.full_name} a new one-time password? They are signed out and their current password stops working.`)) return;
    try {
      const res = await api('PATCH', `/api/users/${a.id}`, { reset_password: true });
      setSecret({ title: 'New one-time password', text: `Give these to ${a.full_name} privately.`, username: a.username, password: res.password, expires_at: res.expires_at });
      reload();
    } catch (err) {
      toast({ tone: 'hot', title: 'Could not reset', text: err.message });
    }
  }
  async function toggle(a) {
    if (a.is_active && !confirm(`Suspend ${a.full_name}? They are signed out at once and cannot sign in until you switch them back on.`)) return;
    try {
      await api('PATCH', `/api/users/${a.id}`, { is_active: !a.is_active });
      reload();
    } catch (err) {
      toast({ tone: 'hot', title: 'Could not change', text: err.message });
    }
  }
  const list = accounts.filter((a) => !q || `${a.full_name} ${a.username} ${a.employee_id}`.toLowerCase().includes(q.toLowerCase()));
  return html`<section class="panel">
    <div class="panel__head"><h2>Accounts</h2>
      <div class="search"><${Icon} name="search" cls="sm" /><input class="input" placeholder="Search" value=${q} onInput=${(e) => setQ(e.target.value)} /></div>
      <p>Suspend or reset anyone, whatever their role. Hours are in ${timezone}.</p></div>
    <div class="panel__body table-wrap"><table class="t">
      <thead><tr><th>Person</th><th>Role</th><th>Created</th><th>Password</th><th>Last sign-in</th><th>Working hours</th><th></th></tr></thead>
      <tbody>${list.map((a) => html`<tr key=${a.id} style=${a.is_active ? null : { opacity: 0.55 }}>
        <td><${Who} name=${a.full_name} sub=${`${a.employee_id} · ${a.username}`} /></td>
        <td><span class=${`tag ${a.role === 'agent' ? '' : 'accent'}`}>${a.role}</span>
          ${a.is_active ? null : html` <span class="tag danger">Suspended</span>`}</td>
        <td>${a.created_by ? html`<span>${a.created_by.full_name || 'Someone'}</span><br /><small class="muted">${when(a.created_by.at)}</small>`
          : html`<span class="muted">Before tracking</span>`}</td>
        <td>
          ${a.must_change_password
            ? a.temp_used_at
              ? html`<span class="tag warn">Choosing their own</span><br /><small class="muted">One-time used ${when(a.temp_used_at)}</small>`
              : html`<span class="tag accent">One-time, not used yet</span><br /><small class="muted">From ${a.temp_issued_by_name || '—'} · until ${when(a.temp_expires_at)}</small>`
            : a.password_set_at
              ? html`<span class="tag ok"><${Icon} name="lock" cls="sm" />Their own</span><br /><small class="muted">Chosen ${when(a.password_set_at)}</small>`
              : html`<span class="muted">Set before tracking</span>`}
          ${a.temp_event_id ? html`<br /><button class="linkish" onClick=${() => onReveal(a.temp_event_id, a.full_name)}>Show last one-time password</button>` : null}
        </td>
        <td>${a.online_since ? html`<span class="tag ok">Online</span> <small class="muted">since ${clock(a.online_since)}</small>` : when(a.last_login)}</td>
        <td>${a.role === 'developer' ? html`<span class="muted">—</span>` : html`<button class="linkish" onClick=${() => onShift(a)}>${shiftText(a.shift)}</button>`}</td>
        <td class="r" style=${{ whiteSpace: 'nowrap' }}>${a.id === me.user.id ? html`<span class="muted">You</span>` : html`
          <button class="btn ghost sm" onClick=${() => reset(a)}><${Icon} name="key" cls="sm" />Reset</button>
          <button class=${`btn ghost sm ${a.is_active ? 'danger' : ''}`} onClick=${() => toggle(a)}>${a.is_active ? 'Suspend' : 'Switch on'}</button>`}</td>
      </tr>`)}</tbody>
    </table></div>
    ${secret ? html`<${Secret} ...${secret} onClose=${() => setSecret(null)} />` : null}
  </section>`;
}

const GROUPS = [
  ['all', 'Everything', {}],
  ['accounts', 'Accounts', { type: 'account_created,password_reset,temp_password_used,password_set,password_changed,account_suspended,account_restored,role_changed,account_edited,shift_set' }],
  ['signins', 'Sign-ins', { type: 'login,temp_password_used' }],
  ['failed', 'Failed sign-ins', { type: 'login_failed' }],
  ['forgot', 'Forgot password', { type: 'forgot_requested,forgot_dismissed,password_reset' }],
  ['off', 'Outside hours', { off_hours: '1' }],
  ['key', 'Developer key', { type: 'secret_revealed,key_set,key_failed' }],
];

function History({ accounts, onReveal }) {
  const [group, setGroup] = useState('all');
  const [user, setUser] = useState('');
  const [events, setEvents] = useState(null);
  const [older, setOlder] = useState(false);
  const [error, setError] = useState(null);
  const query = (before) => {
    const p = new URLSearchParams(GROUPS.find((g) => g[0] === group)[2]);
    if (user) p.set('user', user);
    if (before) p.set('before', before);
    return `/api/dev/events?${p}`;
  };
  useEffect(() => {
    setEvents(null);
    get(query()).then((d) => { setEvents(d.events); setOlder(d.older); }, (e) => setError(e.message));
  }, [group, user]);
  const more = () => get(query(events[events.length - 1].id)).then((d) => { setEvents([...events, ...d.events]); setOlder(d.older); });

  return html`<section class="panel">
    <div class="panel__head"><h2>History</h2>
      <select class="select" style=${{ width: 'auto', height: '34px' }} value=${user} onChange=${(e) => setUser(e.target.value)}>
        <option value="">Everyone</option>
        ${accounts.map((a) => html`<option value=${a.id}>${a.full_name}</option>`)}
      </select>
      <p>Every account event, newest first.</p></div>
    <div class="panel__body">
      <div class="seg" role="group" aria-label="Show" style=${{ flexWrap: 'wrap', marginBottom: '12px' }}>
        ${GROUPS.map(([k, label]) => html`<button class=${group === k ? 'on' : ''} onClick=${() => setGroup(k)}>${label}</button>`)}
      </div>
      ${error ? html`<div class="callout warn">${error}</div>` : null}
      ${events && !events.length ? html`<${Empty} icon="clock" title="Nothing yet">Events appear here as they happen.</${Empty}>` : null}
      ${events?.length ? html`<div class="table-wrap"><table class="t">
        <thead><tr><th>When</th><th>What happened</th><th>Where from</th><th></th></tr></thead>
        <tbody>${events.map((e) => html`<tr key=${e.id}>
          <td style=${{ whiteSpace: 'nowrap' }}>${when(e.created_at)}</td>
          <td>${describe(e)}${e.off_hours ? html` <span class="tag warn">outside hours</span>` : null}
            ${e.type === 'login_failed' ? html` <span class="tag danger">failed</span>` : null}</td>
          <td class="muted" style=${{ fontSize: '12px' }}>${e.ip || ''}${e.user_agent ? html`<br />${device(e.user_agent)}` : null}</td>
          <td class="r">${e.has_secret ? html`<button class="btn ghost sm" onClick=${() => onReveal(e.id, e.user_name)}><${Icon} name="eye" cls="sm" />Show password</button>` : null}</td>
        </tr>`)}</tbody>
      </table></div>` : null}
      ${older ? html`<div style=${{ textAlign: 'center', marginTop: '10px' }}><button class="btn sm" onClick=${more}>Load older</button></div>` : null}
    </div>
  </section>`;
}

function SignIns({ accounts }) {
  const today = dateKey(now());
  const [from, setFrom] = useState(shiftDay(today, -6));
  const [to, setTo] = useState(today);
  const [user, setUser] = useState('');
  const [offOnly, setOffOnly] = useState(false);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    const p = new URLSearchParams({ from, to });
    if (user) p.set('user', user);
    if (offOnly) p.set('off_hours', '1');
    setRows(null);
    get(`/api/dev/sessions?${p}`).then((d) => setRows(d.sessions), (e) => setError(e.message));
  }, [from, to, user, offOnly]);
  const t = now();
  return html`<section class="panel">
    <div class="panel__head"><h2>Check-ins and check-outs</h2>
      <p>Every sign-in, when it ended and why. “Outside hours” uses each person’s working hours.</p></div>
    <div class="panel__body">
      <div class="toolbar" style=${{ marginBottom: '12px' }}>
        <input class="input" type="date" value=${from} max=${to} onChange=${(e) => e.target.value && setFrom(e.target.value)} />
        <span class="muted">to</span>
        <input class="input" type="date" value=${to} min=${from} onChange=${(e) => e.target.value && setTo(e.target.value)} />
        <select class="select" value=${user} onChange=${(e) => setUser(e.target.value)}>
          <option value="">Everyone</option>
          ${accounts.map((a) => html`<option value=${a.id}>${a.full_name}</option>`)}
        </select>
        <label style=${{ display: 'flex', gap: '6px', alignItems: 'center', fontSize: '13px' }}>
          <input type="checkbox" checked=${offOnly} onChange=${(e) => setOffOnly(e.target.checked)} />Only outside working hours</label>
      </div>
      ${error ? html`<div class="callout warn">${error}</div>` : null}
      ${rows && !rows.length ? html`<${Empty} icon="clock" title="No sign-ins">Nothing in these days.</${Empty}>` : null}
      ${rows?.length ? html`<div class="table-wrap"><table class="t">
        <thead><tr><th>Person</th><th>Checked in</th><th>Checked out</th><th class="r">Signed in for</th><th>How it ended</th><th>Outside hours</th><th>Where from</th></tr></thead>
        <tbody>${rows.map((r) => html`<tr key=${r.id}>
          <td><${Who} name=${r.full_name} sub=${`${r.employee_id} · ${r.role}`} /></td>
          <td style=${{ whiteSpace: 'nowrap' }}>${when(r.checked_in_at)}</td>
          <td style=${{ whiteSpace: 'nowrap' }}>${r.checked_out_at ? when(r.checked_out_at) : html`<span class="tag ok">Still in</span>`}</td>
          <td class="r num">${human(new Date(r.checked_out_at || t).getTime() - new Date(r.checked_in_at).getTime())}</td>
          <td>${r.checked_out_at ? ENDED[r.checkout_reason] || r.checkout_reason || '—' : html`<span class="muted">Last seen ${clock(r.last_seen_at)}</span>`}</td>
          <td>${r.off_hours ? html`<span class="tag warn">Signed in outside</span>` : r.off_hours === false ? html`<span class="muted">No</span>` : html`<span class="muted">No hours set</span>`}
            ${r.off_hours_opens ? html` <span class="tag warn">opened outside ×${r.off_hours_opens}</span>` : null}</td>
          <td class="muted" style=${{ fontSize: '12px' }}>${r.ip || ''}<br />${device(r.user_agent)}</td>
        </tr>`)}</tbody>
      </table></div>` : null}
    </div>
  </section>`;
}

function Hours({ accounts, timezone, onShift }) {
  const people = accounts.filter((a) => a.is_active && a.role !== 'developer');
  return html`<section class="panel">
    <div class="panel__head"><h2>Working hours</h2>
      <p>Set each person’s shift (${timezone}). Signing in or opening the dashboard outside it shows in History and Sign-ins. Nobody else sees these.</p></div>
    <div class="panel__body table-wrap"><table class="t">
      <thead><tr><th>Person</th><th>Role</th><th>Hours</th><th></th></tr></thead>
      <tbody>${people.map((a) => html`<tr key=${a.id}>
        <td><${Who} name=${a.full_name} sub=${a.employee_id} /></td>
        <td><span class=${`tag ${a.role === 'agent' ? '' : 'accent'}`}>${a.role}</span></td>
        <td>${a.shift ? shiftText(a.shift) : html`<span class="muted">Not set: nothing is flagged</span>`}</td>
        <td class="r"><button class="btn ghost sm" onClick=${() => onShift(a)}><${Icon} name="clock" cls="sm" />Set hours</button></td>
      </tr>`)}</tbody>
    </table></div>
  </section>`;
}

function KeyPanel({ info, onChanged }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const ok = KEY_OK(next) && cleanKey(next) === cleanKey(again) && (!info.set || KEY_OK(current));
  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await api('PUT', '/api/dev/key', { current: cleanKey(current), next: cleanKey(next) });
      forgetKey();
      setCurrent('');
      setNext('');
      setAgain('');
      toast({ tone: 'ok', icon: 'lock', title: info.set ? 'Developer key changed' : 'Developer key set' });
      onChanged(res);
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }
  const keyInput = (value, set, label, hint = null) => html`<label class="field"><span>${label}</span>
    <input class="input" type="password" inputmode="numeric" autocomplete="off" maxlength="23" value=${value} onInput=${(e) => set(e.target.value)} />
    ${hint ? html`<small>${hint}</small>` : null}</label>`;
  return html`<section class="panel">
    <div class="panel__head"><h2>Developer key</h2>
      <p>${info.set ? `Set ${when(info.set_at)}.` : 'Not set yet.'} 16 digits, known only to you. It is needed every time a one-time password is shown.</p></div>
    <div class="panel__body" style=${{ display: 'grid', gap: '14px', maxWidth: '520px' }}>
      ${error ? html`<div class="login__error">${error}</div>` : null}
      ${info.set ? keyInput(current, setCurrent, 'Current key') : null}
      ${keyInput(next, setNext, info.set ? 'New key' : 'Key', 'Exactly 16 digits. Spaces are ignored.')}
      ${keyInput(again, setAgain, 'Type it again')}
      <div><button class="btn primary" disabled=${busy || !ok} onClick=${save}><${Icon} name="lock" cls="sm" />${info.set ? 'Change key' : 'Set key'}</button></div>
      <div class="callout warn"><${Icon} name="info" cls="sm" /><span>
        Only a scrambled form of the key is stored, so nobody can read it back, not even from the database.
        One-time passwords issued before the key is set are not kept. If you lose the key, the ones saved so far
        cannot be shown any more; see the setup guide to start a new key.</span></div>
    </div>
  </section>`;
}

// ------------------------------------------------------------------ AI & QA

const egp = (usd, rate) => `${(Number(usd || 0) * rate).toFixed(2)} EGP`;

function Handover({ data, onSaved }) {
  const [v, setV] = useState({ ...data.ai_handover });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k, num = false) => (e) => setV({ ...v, [k]: num ? e.target.value : e.target.value });
  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await api('PUT', '/api/dev/ai-settings', {
        ai_handover: { ...v, reply_limit: Number(v.reply_limit), window_hours: Number(v.window_hours) },
      });
      onSaved(res);
      setV({ ...res.ai_handover });
      toast({ tone: 'ok', icon: 'check', title: 'AI reply limit saved', text: 'It applies to the next customer message.' });
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }
  const mode = (value, title, text) => html`<label class=${`choice ${v.when_nobody_ready === value ? 'on' : ''}`}>
    <input type="radio" name="nobody" checked=${v.when_nobody_ready === value} onChange=${() => setV({ ...v, when_nobody_ready: value })} />
    <div><strong>${title}</strong><p>${text}</p></div></label>`;
  return html`<section class="panel">
    <div class="panel__head"><h2>AI reply limit</h2>
      <p>After this many AI replies the desk hands the customer to the team by itself, so one long conversation cannot keep the AI (and its cost) going.
        Replies are counted since the last chat a person resolved with that customer.
        Handed over this way: <b>${data.handed_over.today}</b> today, <b>${data.handed_over.last_30_days}</b> in the last 30 days.</p></div>
    <div class="panel__body" style=${{ display: 'grid', gap: '14px' }}>
      ${error ? html`<div class="login__error">${error}</div>` : null}
      <div class="form-grid">
        <label class="field"><span>Hand over after (AI replies)</span>
          <input class="input" type="number" min="0" max="200" step="1" value=${v.reply_limit} onInput=${set('reply_limit')} />
          <small>10 = the customer’s 11th message goes to the team. 0 = no limit.</small></label>
        <label class="field"><span>Count replies over (hours)</span>
          <input class="input" type="number" min="1" max="720" step="1" value=${v.window_hours} onInput=${set('window_hours')} />
          <small>Older AI replies are forgotten: a customer who comes back days later starts again from 0.</small></label>
      </div>
      <div class="field"><span>When the limit is reached and nobody is Ready</span>
        <div class="choices">
          ${mode('handover', '1 · Hand over anyway', 'The chat waits in the team queue, and the customer is told a colleague will reply in working hours.')}
          ${mode('keep_ai', '2 · Keep the AI answering', 'The AI goes on until somebody is Ready, then the next message hands the customer over.')}
        </div></div>
      <div class="form-grid">
        <label class="field"><span>Message to the customer · somebody is Ready</span>
          <textarea class="textarea" dir="auto" rows="3" maxlength="1000" value=${v.note_ready} onInput=${set('note_ready')}></textarea></label>
        <label class="field"><span>Message to the customer · nobody is Ready</span>
          <textarea class="textarea" dir="auto" rows="3" maxlength="1000" value=${v.note_waiting} onInput=${set('note_waiting')}></textarea>
          <small>Used with option 1 only.</small></label>
      </div>
      <div><button class="btn primary" disabled=${busy} onClick=${save}><${Icon} name="check" cls="sm" />Save</button></div>
    </div>
  </section>`;
}

function Qa({ data, onSaved }) {
  const [v, setV] = useState({ ...data.qa, criteria: data.qa.criteria.map((c) => ({ ...c })) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const st = data.qa_status || {};
  const rate = st.usd_egp_rate || 50;
  const total = v.criteria.reduce((a, c) => a + (Number(c.weight) || 0), 0);
  const setC = (i, k) => (e) => setV({ ...v, criteria: v.criteria.map((c, j) => (j === i ? { ...c, [k]: e.target.value } : c)) });
  const remove = (i) => setV({ ...v, criteria: v.criteria.filter((_, j) => j !== i) });
  const add = () => setV({ ...v, criteria: [...v.criteria, { key: '', section: 'Other', label: '', weight: 5, guide: '' }] });
  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await api('PUT', '/api/dev/ai-settings', {
        qa: { ...v, per_agent_per_day: Number(v.per_agent_per_day), criteria: v.criteria.map((c) => ({ ...c, weight: Number(c.weight) })) },
      });
      onSaved(res);
      setV({ ...res.qa, criteria: res.qa.criteria.map((c) => ({ ...c })) });
      toast({ tone: 'ok', icon: 'check', title: 'QA settings saved' });
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }
  return html`<section class="panel">
    <div class="panel__head"><h2>Quality scoring (QA)</h2>
      <p>Each day, up to the number below of each agent’s resolved chats are picked at random and scored by the AI against this card.
        Supervisors see every score in Reports and on the chat, and can correct any point; agents see their own.</p></div>
    <div class="panel__body" style=${{ display: 'grid', gap: '14px' }}>
      ${!st.key_set ? html`<div class="callout warn"><${Icon} name="key" cls="sm" /><span>Set <b>OPENAI_API_KEY</b> on the desk server (Coolify → Environment Variables) and redeploy. Until then nothing is scored.</span></div>`
        : html`<div class="callout"><${Icon} name="sparkles" cls="sm" /><span>Today: <b>${st.scored_today}</b> scored${st.pending ? `, ${st.pending} waiting` : ''} · ${egp(st.cost_today_usd, rate)}.
          Last 30 days: <b>${st.scored_30d}</b> chats · ${egp(st.cost_30d_usd, rate)}${st.scored_30d ? ` (${egp(st.cost_30d_usd / st.scored_30d, rate)} a chat)` : ''}.
          ${st.failed_week ? html` <span style=${{ color: 'var(--danger)' }}>${st.failed_week} failed this week${st.last_error ? `: ${st.last_error}` : ''}</span>` : null}</span></div>`}
      ${error ? html`<div class="login__error">${error}</div>` : null}
      <div class="wh-switch"><div><strong>Score chats</strong><p>${v.enabled ? 'On' : 'Off'}. Switching off stops picking new chats; scores already given stay.</p></div>
        <button role="switch" aria-checked=${v.enabled} class=${`switch ${v.enabled ? 'on' : ''}`} onClick=${() => setV({ ...v, enabled: !v.enabled })}><i></i></button></div>
      <div class="form-grid">
        <label class="field"><span>Chats per agent per day</span>
          <input class="input" type="number" min="0" max="200" step="1" value=${v.per_agent_per_day} onInput=${(e) => setV({ ...v, per_agent_per_day: e.target.value })} />
          <small>Spread over the whole shift; a day that ends short is filled up after midnight.</small></label>
        <label class="field"><span>Thinking</span>
          <select class="select" value=${v.effort} onChange=${(e) => setV({ ...v, effort: e.target.value })}>
            <option value="none">None (cheapest)</option><option value="low">Low (recommended)</option><option value="medium">Medium</option>
          </select><small>More thinking judges harder cases better and costs more.</small></label>
        <label class="field"><span>Model</span>
          <input class="input" value=${v.model} onInput=${(e) => setV({ ...v, model: e.target.value })} /><small>Its price comes from the AI costs page.</small></label>
      </div>
      <div class="table-wrap"><table class="t qa-edit">
        <thead><tr><th>Point</th><th>Section</th><th class="r">Weight</th><th>What earns it (for the AI)</th><th></th></tr></thead>
        <tbody>${v.criteria.map((c, i) => html`<tr key=${i}>
          <td><input class="input" value=${c.label} onInput=${setC(i, 'label')} /></td>
          <td><input class="input" value=${c.section} onInput=${setC(i, 'section')} /></td>
          <td class="r"><input class="input" type="number" min="0" max="100" style=${{ width: '72px' }} value=${c.weight} onInput=${setC(i, 'weight')} /></td>
          <td><textarea class="textarea" rows="2" value=${c.guide} onInput=${setC(i, 'guide')}></textarea></td>
          <td class="r"><button class="btn ghost icon sm" title="Remove" onClick=${() => remove(i)}><${Icon} name="x" cls="sm" /></button></td>
        </tr>`)}</tbody>
      </table></div>
      <div style=${{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
        <button class="btn sm" onClick=${add}><${Icon} name="plus" cls="sm" />Add a point</button>
        <button class="btn ghost sm" onClick=${() => setV({ ...v, criteria: data.qa_defaults.criteria.map((c) => ({ ...c })) })}><${Icon} name="undo" cls="sm" />Back to the QA sheet</button>
        <span class=${total === 100 ? 'muted' : ''} style=${total === 100 ? {} : { color: '#d97706' }}>Weights add up to <b>${total}</b>${total === 100 ? '' : ' (the sheet uses 100; scores are still out of 100%)'}.</span>
      </div>
      <label class="field"><span>Company reference for the scorer</span>
        <textarea class="textarea" rows="10" dir="auto" maxlength="40000" value=${v.reference} onInput=${(e) => setV({ ...v, reference: e.target.value })}
          placeholder="Paste the internal procedures here: payment, shipping, returns, warranty, order follow-up, cancellation, escalation…"></textarea>
        <small>Read by the QA scorer only. Never sent to customers or to the AI sales agent. Points the AI marks “not applicable” do not count for or against.</small></label>
      <div><button class="btn primary" disabled=${busy} onClick=${save}><${Icon} name="check" cls="sm" />Save</button></div>
    </div>
  </section>`;
}

function AiQa() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    get('/api/dev/ai-settings').then(setData, (e) => setError(e.message));
  }, []);
  if (error) return html`<div class="callout warn">${error}</div>`;
  if (!data) return html`<div class="muted">Loading…</div>`;
  return html`<${Handover} data=${data} onSaved=${setData} /><${Qa} data=${data} onSaved=${setData} />`;
}

// ------------------------------------------------------------------ page

const TABS = [
  ['accounts', 'Accounts', 'users'],
  ['history', 'History', 'clock'],
  ['signins', 'Sign-ins', 'logout'],
  ['hours', 'Working hours', 'coffee'],
  ['key', 'Developer key', 'lock'],
  ['ai', 'AI & QA', 'sparkles'],
];

export function Developer() {
  const me = useStore((s) => s.me);
  const [tab, setTab] = useState('accounts');
  const [data, setData] = useState(null);
  const [keyInfo, setKeyInfo] = useState(null);
  const [error, setError] = useState(null);
  const [reveal, setReveal] = useState(null); // { eventId, person }
  const [shiftFor, setShiftFor] = useState(null);

  const load = () => get('/api/dev/accounts').then(setData, (e) => setError(e.message));
  useEffect(() => {
    load();
    get('/api/dev/key').then(setKeyInfo, () => {});
    return forgetKey; // leaving the page forgets the key
  }, []);
  const openReveal = (eventId, person) => {
    if (keyInfo && !keyInfo.set) {
      setTab('key');
      return toast({ tone: 'warn', title: 'Set your developer key first' });
    }
    setReveal({ eventId, person: person || 'Their' });
  };
  const accounts = data?.accounts || [];
  const timezone = data?.timezone || me.settings.timezone;

  return html`<div class="page"><div class="page__inner">
    <div class="page__head">
      <div style=${{ flex: 1 }}><h1>Developer</h1>
        <p>Everwake developer account. Hidden from the team; everything here is seen only by you.</p></div>
      <div class="seg" role="tablist" aria-label="Developer pages" style=${{ flexWrap: 'wrap' }}>
        ${TABS.map(([k, label, icon]) => html`<button role="tab" aria-selected=${tab === k} class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}>
          <${Icon} name=${icon} cls="sm" />${label}</button>`)}
      </div>
    </div>
    ${error ? html`<div class="callout warn">${error}</div>` : null}
    ${keyInfo && !keyInfo.set && tab !== 'key' ? html`<div class="callout warn"><${Icon} name="lock" cls="sm" />
      <span>Set your 16-digit developer key. Until then, new one-time passwords are not kept for you to see.
      <button class="linkish" onClick=${() => setTab('key')}>Set it now</button></span></div>` : null}
    ${!data ? null
      : tab === 'accounts' ? html`<${Accounts} accounts=${accounts} me=${me} timezone=${timezone} reload=${load} onReveal=${openReveal} onShift=${setShiftFor} />`
      : tab === 'history' ? html`<${History} accounts=${accounts} onReveal=${openReveal} />`
      : tab === 'signins' ? html`<${SignIns} accounts=${accounts} />`
      : tab === 'hours' ? html`<${Hours} accounts=${accounts} timezone=${timezone} onShift=${setShiftFor} />`
      : tab === 'ai' ? html`<${AiQa} />`
      : keyInfo ? html`<${KeyPanel} info=${keyInfo} onChanged=${setKeyInfo} />` : null}
    ${reveal ? html`<${RevealModal} ...${reveal} onClose=${() => setReveal(null)} />` : null}
    ${shiftFor ? html`<${ShiftModal} account=${shiftFor} timezone=${timezone} onClose=${() => setShiftFor(null)}
      onSaved=${() => { setShiftFor(null); load(); toast({ tone: 'ok', icon: 'clock', title: 'Working hours saved' }); }} />` : null}
  </div></div>`;
}
