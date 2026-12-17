// Whispers: private messages between staff, in a side panel.
// Supervisors are always reachable. Agents reach each other only while a
// supervisor allows it; the switch for that lives at the top of the panel.
import { html, useState, useEffect, useRef, useLayoutEffect } from '../lib/h.js';
import { useStore } from '../lib/store.js';
import { clock, dayLabel, dateKey, human, now, useNow } from '../lib/time.js';
import {
  isSup, customerName, go, openWhispers, closeWhispers, backToWhisperList, dropWhisperAbout,
  loadWhisperThread, sendWhisper, markWhispersRead, setAgentWhispers, canWhisperTo, whisperUnread,
} from '../state.js';
import { Icon } from './icons.js';
import { Avatar, Channel, Drawer, STATUS_LABEL } from './common.js';
import { Para, dirOf } from './bidi.js';

const MAX = 1000;
const isLead = (role) => role === 'supervisor' || role === 'admin';
const ROLE = { supervisor: 'Supervisor', admin: 'Admin' };
const STATUS_ORDER = { ready: 0, not_ready: 1, offline: 2 };

function when(at) {
  const d = new Date(at);
  return dateKey(d) === dateKey(now()) ? clock(d) : dayLabel(d);
}

export function WhisperButton() {
  const unread = useStore(whisperUnread);
  const open = useStore((s) => !!s.whisper);
  return html`<button class=${`btn ${open ? '' : 'ghost'} whisper-btn`}
    onClick=${() => (open ? closeWhispers() : openWhispers())}
    aria-label=${unread ? `Whispers, ${unread} unread` : 'Whispers'} title="Private messages with your team">
    <${Icon} name="whisper" /><span class="hide-sm tb-lbl">Whispers</span>
    ${unread ? html`<span class="badge">${unread > 99 ? '99+' : unread}</span>` : null}
  </button>`;
}

// The small "about this chat" label used on whispers and above the composer.
function AboutChip({ conv, me, onRemove = null, convs }) {
  if (!conv) return null;
  const canOpen = isSup(me) || !!convs[conv.id];
  const inner = html`<${Icon} name="inbox" cls="sm" /><span dir="auto">${customerName(conv)}</span><${Channel} channel=${conv.channel} />`;
  return html`<span class="wh-chip">
    ${canOpen
      ? html`<button type="button" class="wh-chip__open" title="Open this chat"
          onClick=${() => { closeWhispers(); go(`inbox/${conv.id}`); }}>${inner}</button>`
      : html`<span class="wh-chip__open">${inner}</span>`}
    ${onRemove ? html`<button type="button" class="wh-chip__x" onClick=${onRemove} aria-label="Do not attach this chat"><${Icon} name="x" cls="sm" /></button>` : null}
  </span>`;
}

function AgentSwitch({ on }) {
  const [busy, setBusy] = useState(false);
  async function flip() {
    setBusy(true);
    await setAgentWhispers(!on);
    setBusy(false);
  }
  return html`<div class="wh-switch">
    <div>
      <strong id="wh-switch-label">Agents can whisper to each other</strong>
      <p>${on ? 'On for the whole team.' : 'Off for the whole team.'} Whispers with supervisors always work.</p>
    </div>
    <button type="button" role="switch" aria-checked=${on} aria-labelledby="wh-switch-label"
      class=${`switch ${on ? 'on' : ''}`} disabled=${busy} onClick=${flip}><i></i></button>
  </div>`;
}

function PersonRow({ p, thread, status, onOpen }) {
  const me = useStore((s) => s.me);
  const mine = thread && thread.last_from === me.user.id;
  const sub = thread
    ? html`<span class="wh-row__last">${mine ? html`<b>You:</b> ` : null}<bdi>${thread.last_body}</bdi></span>`
    : html`<span class="wh-row__last">${STATUS_LABEL[status] || 'Offline'}${p.load != null && status !== 'offline' && !isLead(p.role) ? ` · ${p.load}/${p.cap} chats` : ''}</span>`;
  return html`<button type="button" class=${`wh-row ${thread?.unread ? 'unread' : ''}`} onClick=${onOpen}>
    <${Avatar} name=${p.full_name} status=${status} />
    <span class="wh-row__main">
      <span class="wh-row__name">${p.full_name}${ROLE[p.role] ? html`<span class="tag accent">${ROLE[p.role]}</span>` : null}
        ${thread && thread.can_send === false ? html`<span class="wh-row__lock" title="You cannot whisper to this person now"><${Icon} name="lock" cls="sm" /></span>` : null}</span>
      ${sub}
    </span>
    <span class="wh-row__side">
      ${thread ? html`<small>${when(thread.last_at)}</small>` : null}
      ${thread?.unread ? html`<span class="badge">${thread.unread}</span>` : null}
    </span>
  </button>`;
}

function People({ about, aboutConv }) {
  const { me, team, threads, convs } = useStore((s) => ({ me: s.me, team: s.team, threads: s.wThreads, convs: s.convs }));
  const [q, setQ] = useState('');
  const sup = isSup(me);
  const agentsOn = me.settings.agent_whispers !== false;
  const byId = new Map(team.map((m) => [m.id, m]));
  const match = (name) => !q.trim() || String(name).toLowerCase().includes(q.trim().toLowerCase());
  const recent = threads.filter((t) => match(t.full_name));
  const talked = new Set(threads.map((t) => t.user_id));
  const people = team
    .filter((m) => !talked.has(m.id) && canWhisperTo(me, m) && match(m.full_name))
    .sort((a, b) => isLead(b.role) - isLead(a.role)
      || (STATUS_ORDER[a.status] ?? 3) - (STATUS_ORDER[b.status] ?? 3)
      || a.full_name.localeCompare(b.full_name));
  const open = (id) => openWhispers({ withId: id, about });

  return html`<div class="wh-people">
    <p class="wh-intro"><${Icon} name="eyeOff" cls="sm" />Only you and the other person see a whisper. Customers never do.</p>
    ${sup ? html`<${AgentSwitch} on=${agentsOn} />` : null}
    ${!sup && !agentsOn ? html`<div class="callout warn"><${Icon} name="lock" cls="sm" />
      Your supervisor switched off whispers between agents. You can still whisper to a supervisor.</div>` : null}
    ${aboutConv ? html`<div class="wh-about">
      <span>Choose who to whisper to about</span>
      <${AboutChip} conv=${aboutConv} me=${me} convs=${convs} onRemove=${dropWhisperAbout} />
    </div>` : null}
    <div class="search"><${Icon} name="search" cls="sm" />
      <input class="input" placeholder="Find a person" value=${q} onInput=${(e) => setQ(e.target.value)} aria-label="Find a person" />
    </div>
    ${recent.length ? html`<section>
      <h3 class="wh-h">Recent</h3>
      <div class="wh-list">
        ${recent.map((t) => {
          const p = byId.get(t.user_id) || { id: t.user_id, full_name: t.full_name, role: t.role };
          return html`<${PersonRow} key=${t.user_id} p=${p} thread=${t} status=${byId.get(t.user_id)?.status || 'offline'} onOpen=${() => open(t.user_id)} />`;
        })}
      </div>
    </section>` : null}
    ${people.length ? html`<section>
      <h3 class="wh-h">${recent.length ? 'Start a whisper' : 'Whisper to'}</h3>
      <div class="wh-list">
        ${people.map((p) => html`<${PersonRow} key=${p.id} p=${p} status=${p.status} onOpen=${() => open(p.id)} />`)}
      </div>
    </section>` : null}
    ${!recent.length && !people.length ? html`<div class="empty" style=${{ padding: '24px 8px' }}>
      <p>${q ? 'Nobody matches.' : 'Nobody to whisper to right now.'}</p></div>` : null}
  </div>`;
}

function Bubble({ w, me, convs, seen }) {
  const mine = w.from_user === me.user.id;
  return html`<div class=${`wh-msg ${mine ? 'mine' : 'theirs'}`}>
    <div class="wh-bubble">
      ${w.about ? html`<div class="wh-bubble__about"><${AboutChip} conv=${w.about} me=${me} convs=${convs} /></div>` : null}
      <${Para} text=${w.body} />
    </div>
    <div class="wh-meta">
      ${clock(w.created_at)}
      ${mine && seen ? html`<span class="wh-seen"><${Icon} name="check" cls="sm" />Seen ${clock(w.read_at)}</span>` : null}
    </div>
  </div>`;
}

function Composer({ otherId, can, blocked, aboutConv, about }) {
  const { me, convs } = useStore((s) => ({ me: s.me, convs: s.convs }));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (can && window.matchMedia('(min-width: 861px)').matches) box.current?.focus();
  }, [otherId, can]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text]);

  if (!can) {
    return html`<div class="wh-compose locked"><${Icon} name="lock" cls="sm" />${blocked || 'You cannot whisper to this person now.'}</div>`;
  }
  async function send() {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    const ok = await sendWhisper(otherId, t, about);
    setBusy(false);
    if (ok) {
      setText('');
      dropWhisperAbout();
      box.current?.focus();
    }
  }
  const left = MAX - text.length;
  return html`<div class="wh-compose">
    ${aboutConv ? html`<div class="wh-compose__about"><span>About</span>
      <${AboutChip} conv=${aboutConv} me=${me} convs=${convs} onRemove=${dropWhisperAbout} /></div>` : null}
    <div class="composer__box">
      <textarea ref=${box} rows="1" dir=${dirOf(text)} maxlength=${MAX} value=${text} placeholder="Whisper…"
        aria-label="Write a whisper"
        onInput=${(e) => setText(e.target.value)}
        onKeyDown=${(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            send();
          }
        }}></textarea>
      <button class="composer__send" disabled=${!text.trim() || busy} onClick=${send} aria-label="Send whisper"><${Icon} name="send" /></button>
    </div>
    <div class="composer__hint"><span><kbd>Enter</kbd> send · <kbd>Shift</kbd>+<kbd>Enter</kbd> new line</span>
      ${left < 150 ? html`<span style=${{ marginLeft: 'auto', color: left < 30 ? 'var(--danger)' : '' }}>${left} left</span>` : null}</div>
  </div>`;
}

function Thread({ otherId, about, aboutConv }) {
  const { th, me, person, convs } = useStore((s) => ({
    th: s.wMsgs[otherId], me: s.me, person: s.team.find((m) => m.id === otherId) || null, convs: s.convs,
  }));
  const t = useNow(30000);
  const scroller = useRef(null);
  const anchor = useRef(null); // scroll height before "earlier" loaded
  const whispers = th?.whispers || [];
  const who = th?.with || person || { id: otherId, full_name: '…', role: 'agent' };
  const status = person?.status || 'offline';
  const lastId = whispers.length ? whispers[whispers.length - 1].id : 0;
  const firstId = whispers.length ? whispers[0].id : 0;
  const can = th ? th.can_send : canWhisperTo(me, person);

  useEffect(() => {
    markWhispersRead(otherId);
    const back = () => document.visibilityState === 'visible' && markWhispersRead(otherId);
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [otherId]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [otherId, lastId]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && anchor.current != null) {
      el.scrollTop = el.scrollHeight - anchor.current;
      anchor.current = null;
    }
  }, [firstId]);

  function earlier() {
    anchor.current = scroller.current ? scroller.current.scrollHeight - scroller.current.scrollTop : null;
    loadWhisperThread(otherId, { before: firstId });
  }

  let seenId = 0;
  for (const w of whispers) if (w.from_user === me.user.id && w.read_at) seenId = w.id;
  let lastDay = null;

  return html`<div class="wh-thread">
    <div class="wh-thread__head">
      <button class="btn ghost icon sm" onClick=${backToWhisperList} aria-label="All whispers" title="All whispers"><${Icon} name="chevronLeft" /></button>
      <${Avatar} name=${who.full_name} status=${status} />
      <div class="wh-thread__who">
        <strong>${who.full_name}${ROLE[who.role] ? html`<span class="tag accent">${ROLE[who.role]}</span>` : null}</strong>
        <span>${STATUS_LABEL[status] || 'Offline'}${person?.status_since && status !== 'offline' ? ` · ${human(t - new Date(person.status_since).getTime())}` : ''}</span>
      </div>
    </div>
    <div class="wh-msgs" ref=${scroller}>
      ${th?.older ? html`<button class="btn sm ghost wh-earlier" disabled=${th.loading} onClick=${earlier}>Show earlier whispers</button>` : null}
      ${th?.loading && !whispers.length ? html`<div class="wh-empty">Loading…</div>` : null}
      ${th?.error && !whispers.length ? html`<div class="callout warn">${th.error}
        <button class="btn sm" onClick=${() => loadWhisperThread(otherId)}>Try again</button></div>` : null}
      ${!th?.loading && !th?.error && !whispers.length ? html`<div class="wh-empty">
        <${Icon} name="whisper" /><p>No whispers with ${who.full_name.split(' ')[0]} yet.</p></div>` : null}
      ${whispers.map((w) => {
        const day = dateKey(new Date(w.created_at));
        const sep = day !== lastDay ? html`<div class="wh-day" key=${`d${day}`}><span>${dayLabel(new Date(w.created_at))}</span></div>` : null;
        lastDay = day;
        return html`${sep}<${Bubble} key=${w.id} w=${w} me=${me} convs=${convs} seen=${w.id === seenId} />`;
      })}
    </div>
    <${Composer} otherId=${otherId} can=${can} blocked=${th?.blocked} about=${about} aboutConv=${aboutConv} />
  </div>`;
}

export function WhisperPanel() {
  const { whisper, aboutConv } = useStore((s) => ({
    whisper: s.whisper,
    aboutConv: s.whisper?.about ? s.convs[s.whisper.about] || s.threads[s.whisper.about]?.conv || null : null,
  }));
  if (!whisper) return null;
  return html`<${Drawer} title="Whispers" onClose=${closeWhispers} bodyClass=${whisper.withId ? 'wh-body thread' : 'wh-body'}>
    ${whisper.withId
      ? html`<${Thread} otherId=${whisper.withId} about=${whisper.about} aboutConv=${aboutConv} />`
      : html`<${People} about=${whisper.about} aboutConv=${aboutConv} />`}
  <//>`;
}
