// What every AI reply cost (only for the usernames in AI_COSTS_USERS).
import { html, useEffect, useRef, useState, Fragment } from '../lib/h.js';
import { useStore } from '../lib/store.js';
import { clock, clockSec, human, longDate, shiftDay, dateKey, now } from '../lib/time.js';
import { api, get, toast, CHANNEL_NAMES } from '../state.js';
import { Icon } from './icons.js';
import { Channel, Empty, Modal, pct } from './common.js';
import { Line, Para } from './bidi.js';

const CH_COLORS = { whatsapp: '#22c55e', messenger: '#3b82f6', instagram: '#ec4899' };
const OUTCOME = {
  sent: ['ok', 'Sent'],
  dropped: ['warn', 'Dropped'],
  failed: ['danger', 'Failed'],
};

// Small amounts keep enough digits to be readable: 0.0352 EGP, 1.27 EGP, 1,240 EGP.
export function money(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  const digits = a >= 100 ? 0 : a >= 1 ? 2 : a >= 0.01 ? 3 : a > 0 ? 4 : 2;
  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
const egp = (usd, rate) => `${money(usd * rate)} EGP`;
const usdText = (usd) => `$${money(usd)}`;

export function tokens(v) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  const x = Number(v);
  if (x >= 1e6) return `${(x / 1e6).toFixed(x >= 1e7 ? 0 : 1)}M`;
  if (x >= 1e3) return `${(x / 1e3).toFixed(x >= 1e4 ? 0 : 1)}k`;
  return String(x);
}

function monthStart(key) {
  return `${key.slice(0, 8)}01`;
}

function Cost({ usd, rate, strong = false }) {
  return html`<span class="cost">${strong ? html`<b>${egp(usd, rate)}</b>` : egp(usd, rate)}<small>${usdText(usd)}</small></span>`;
}

function ChannelBars({ rows, rate }) {
  const max = Math.max(1e-12, ...rows.map((r) => r.cost_usd));
  const total = rows.reduce((a, r) => a + r.cost_usd, 0);
  if (!rows.length) return html`<${Empty} icon="chart" title="No AI replies in this period" />`;
  return html`<div class="bars">
    ${rows.map((r) => html`<div class="bar-row ai-bar" key=${r.key}>
      <div class="bar-row__label"><${Channel} channel=${r.key} />${CHANNEL_NAMES[r.key]}</div>
      <div class="bar-row__track"><i style=${{ width: `${(r.cost_usd / max) * 100}%`, background: CH_COLORS[r.key] }}></i></div>
      <div class="bar-row__val">${egp(r.cost_usd, rate)}<small>${total ? pct(r.cost_usd / total) : ''}</small></div>
    </div>`)}
    <div class="muted" style=${{ fontSize: '12px' }}>
      ${rows.map((r) => `${CHANNEL_NAMES[r.key]}: ${r.sent} sent${r.dropped ? `, ${r.dropped} dropped` : ''}`).join(' · ')}
    </div>
  </div>`;
}

function Columns({ cols, rate, label }) {
  const max = Math.max(1e-12, ...cols.map((c) => c.cost_usd));
  if (!cols.some((c) => c.cost_usd > 0 || c.sent)) return html`<${Empty} icon="chart" title="Nothing to show yet" />`;
  return html`<div>
    <div class="cols" style=${{ gridTemplateColumns: `repeat(${cols.length}, 1fr)` }}>
      ${cols.map((c) => html`<div class="cols__col" key=${c.key} data-tip=${`${c.tip} · ${egp(c.cost_usd, rate)} · ${c.sent} sent${c.dropped ? ` · ${c.dropped} dropped` : ''}`}>
        <i class="a" style=${{ height: `${(c.cost_usd / max) * 100}%` }}></i>
      </div>`)}
    </div>
    <div class="cols-axis" style=${{ gridTemplateColumns: `repeat(${cols.length}, 1fr)` }}>
      ${cols.map((c, i) => html`<span key=${c.key}>${label(c, i)}</span>`)}
    </div>
  </div>`;
}

function Calls({ calls }) {
  if (!calls?.length) return html`<p class="muted">No model calls were recorded.</p>`;
  const cell = (v) => (v == null ? html`<span class="muted">n/a</span>` : tokens(v));
  return html`<div class="table-wrap"><table class="t ai-calls">
    <thead><tr><th>Step</th><th>Model</th><th class="r">Input</th><th class="r">Cached</th><th class="r">Cache write</th><th class="r">Output</th><th class="r">Reasoning</th></tr></thead>
    <tbody>${calls.map((c, i) => html`<tr key=${i}>
      <td>${c.node || '—'}${c.round ? html` <span class="muted">· round ${c.round}</span>` : null}${c.estimated ? html` <span class="tag warn" title="n8n only had an estimate for this call">estimate</span>` : null}${c.error ? html` <span class="tag warn" title=${c.error}>failed${c.status ? ` (${c.status})` : ''}</span>` : null}</td>
      <td>${c.model || '—'}</td>
      <td class="r">${c.seconds != null ? `${c.seconds} s audio` : tokens(c.input)}</td>
      <td class="r">${cell(c.cached)}</td>
      <td class="r">${cell(c.cache_write)}</td>
      <td class="r">${tokens(c.output)}</td>
      <td class="r">${cell(c.reasoning)}</td>
    </tr>`)}</tbody>
  </table></div>`;
}

// {keywords: 'gaming laptop', budget_max: 45000} → "keywords: gaming laptop · budget max: 45,000"
export function inputText(input) {
  if (input == null || input === '') return '';
  if (typeof input !== 'object') return String(input);
  return Object.entries(input)
    .filter(([k, v]) => k !== 'from' && v != null && v !== '' && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => {
      const val = Array.isArray(v) ? v.join(', ')
        : typeof v === 'object' ? JSON.stringify(v)
          : typeof v === 'number' && Math.abs(v) >= 1000 ? v.toLocaleString('en-US')
            : v === true ? 'yes' : String(v);
      return `${k.replace(/_/g, ' ')}: ${val}`;
    })
    .join(' · ');
}

// What each tool was asked and what it answered. Older runs only have the names.
function ToolList({ r }) {
  const list = r.tool_calls || [];
  if (!list.length) {
    return html`<div class="ai-meta"><span>Tools: ${r.tools?.length ? r.tools.map((t, i) => html`<span class="tag" key=${i}>${t}</span>`) : html`<span class="muted">none</span>`}</span></div>`;
  }
  return html`<div class="ai-tools">
    <h4>Tools — what each was asked</h4>
    ${list.map((t, i) => {
      const asked = inputText(t.input);
      return html`<div class="ai-tool" key=${i}>
        <span class=${`tag ${t.tag ? 'accent' : ''}`}
          title=${t.tag ? 'Written as a hidden tag inside the reply: no extra model call' : 'A tool call: the model waits for the answer, then reads the whole prompt again'}>${t.tool}</span>
        <div class="ai-tool__body">
          ${asked ? html`<${Line} text=${asked} />` : html`<span class="muted">no input</span>`}
          ${t.result ? html`<${Line} tag="small" text=${`→ ${t.result}`} />` : null}
        </div>
        ${t.tag ? html`<small class="muted ai-tool__note">in the reply · no extra call</small>` : null}
      </div>`;
    })}
  </div>`;
}

function RunDetails({ r, rate, onJump = null, onChat = null, texts = true }) {
  return html`<div class="ai-detail">
    ${r.outcome === 'dropped' && onJump ? html`<div class="callout warn">
      <${Icon} name="info" cls="sm" />
      <div>This reply was written but not sent: the customer wrote again first.${r.replaced_by ? html` <button class="linkish" onClick=${() => onJump(r.replaced_by)}>Run #${r.replaced_by} at ${clockSec(r.replaced_at)}</button> answered all their messages together.` : ' The run that answers them has not been collected yet.'}</div>
    </div>` : null}
    ${r.answers_dropped?.length && onJump ? html`<div class="callout">
      <${Icon} name="layers" cls="sm" />
      <div>This reply replaced ${r.answers_dropped.length} dropped ${r.answers_dropped.length === 1 ? 'reply' : 'replies'} (${r.answers_dropped.map((d, i) => html`${i ? ', ' : ''}<button class="linkish" onClick=${() => onJump(d.execution_id)}>#${d.execution_id}</button>`)}), which cost ${egp(r.answers_dropped.reduce((a, d) => a + d.cost_usd, 0), rate)} more.</div>
    </div>` : null}
    ${r.error ? html`<div class="callout warn"><${Icon} name="alert" cls="sm" /><div>${r.error}</div></div>` : null}
    ${texts ? html`<div class="grid-2">
      <div><h4>Customer wrote${r.messages_in > 1 ? ` (${r.messages_in} messages)` : ''}</h4><${Para} cls="ai-text" text=${r.incoming_text || '—'} /></div>
      <div><h4>${r.outcome === 'sent' ? 'Reply sent' : 'Reply written'}${r.fallback_sent ? ' — a fallback line was sent instead' : ''}</h4><${Para} cls="ai-text" text=${r.reply_text || '—'} /></div>
    </div>` : null}
    <${ToolList} r=${r} />
    <div class="ai-meta">
      <span>n8n execution <b>#${r.execution_id}</b></span>
      ${r.saved_usd ? html`<span>Cache ${r.saved_usd > 0 ? 'saved' : 'cost an extra'} ${egp(Math.abs(r.saved_usd), rate)}</span>` : null}
      ${onChat ? html`<button class="linkish" onClick=${() => onChat(r)}>Open the whole conversation</button>` : null}
    </div>
    <${Calls} calls=${r.calls} />
  </div>`;
}

// One customer's whole chat with the AI, oldest first, with what each reply cost.
function ChatModal({ who, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  const end = useRef(null);
  useEffect(() => {
    const qs = new URLSearchParams({ channel: who.channel });
    if (who.external_id != null) qs.set('external_id', who.external_id);
    get(`/api/ai-costs/chat?${qs}`).then(setData).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (data) end.current?.scrollIntoView({ block: 'end' });
  }, [data]);

  const rate = data?.usd_egp_rate ?? 0;
  const t = data?.totals;
  const toggle = (id) => setOpen(open === id ? null : id);
  let lastDay = null;
  const name = data?.customer_name || who.customer_name || 'Customer';
  const sub = `${CHANNEL_NAMES[who.channel] || who.channel}${who.external_id ? ` · ${who.external_id.replace(/@.*$/, '')}` : ''}`;

  return html`<${Modal} wide title=${name} subtitle=${`${sub} · every AI reply in this chat and what it cost`} onClose=${onClose}>
    ${error ? html`<div class="callout warn">${error}</div>` : null}
    ${!data && !error ? html`<div class="muted">Loading…</div>` : null}
    ${data ? html`
      <div class="ai-chat-kpis">
        <div><span>AI replies</span><b>${t.sent}</b><small>${[t.dropped ? `${t.dropped} dropped` : '', t.failed ? `${t.failed} failed` : ''].filter(Boolean).join(' · ') || 'all sent'}</small></div>
        <div><span>Whole chat</span><b>${egp(t.cost_usd, rate)}</b><small>${usdText(t.cost_usd)}</small></div>
        <div><span>Per reply</span><b>${t.per_reply_usd != null ? egp(t.per_reply_usd, rate) : '—'}</b><small>dropped replies included</small></div>
        <div><span>Prompt cache</span><b>${t.cache_hit_share != null ? pct(t.cache_hit_share) : 'n/a'}</b><small>${tokens(t.input_tokens)} in · ${tokens(t.output_tokens)} out</small></div>
      </div>
      ${data.older ? html`<div class="muted" style=${{ fontSize: '12.5px' }}>The latest ${data.runs.length} replies are shown; ${data.older} older ones are counted above but not listed.</div>` : null}
      <div class="ai-thread">
        ${data.runs.map((x) => {
          const day = dateKey(new Date(x.started_at));
          const sep = day !== lastDay;
          lastDay = day;
          const isOpen = open === x.execution_id;
          const details = isOpen ? html`<div class="ai-turn-detail"><${RunDetails} r=${x} rate=${rate} texts=${x.outcome === 'dropped'} /></div>` : null;
          if (x.outcome === 'dropped') {
            // the next reply answers these messages again, together with the newer ones
            return html`<${Fragment} key=${x.execution_id}>
              ${sep ? html`<div class="day-sep">${longDate(day)}</div>` : null}
              <div class="note ai-dropped">
                <span class="tag warn">Dropped</span>
                <span>${clock(x.started_at)} · a reply was written, then not sent: the customer wrote again · ${egp(x.cost_usd, rate)}</span>
                <button class="linkish" onClick=${() => toggle(x.execution_id)}>${isOpen ? 'Hide' : 'Details'}</button>
              </div>
              ${details}
            <//>`;
          }
          return html`<${Fragment} key=${x.execution_id}>
            ${sep ? html`<div class="day-sep">${longDate(day)}</div>` : null}
            ${x.incoming_text ? html`<div class="msg customer">
              <${Para} cls="bubble" text=${x.incoming_text} />
              <div class="msg__meta">${clock(x.started_at)}${x.messages_in > 1 ? ` · ${x.messages_in} messages` : ''}</div>
            </div>` : null}
            <div class=${`msg ai ${x.outcome}`}>
              ${x.reply_text ? html`<${Para} cls="bubble" text=${x.reply_text} />` : html`<div class="bubble"><span class="muted">No reply text was recorded.</span></div>`}
              <div class="ai-turn">
                ${x.outcome === 'failed' ? html`<span class="tag danger">Failed</span>` : null}
                <b>${egp(x.cost_usd, rate)}</b>
                <span>${x.llm_calls} ${x.llm_calls === 1 ? 'call' : 'calls'}</span>
                <span>${tokens(x.input_tokens)}${x.cached_tokens != null ? ` (${tokens(x.cached_tokens)} cached)` : ''} in · ${tokens(x.output_tokens)} out</span>
                ${x.duration_ms != null ? html`<span>${human(x.duration_ms)}</span>` : null}
                <button class="linkish" onClick=${() => toggle(x.execution_id)}>${isOpen ? 'Hide details' : 'Details'}</button>
              </div>
            </div>
            ${details}
          <//>`;
        })}
        <div ref=${end}></div>
      </div>` : null}
  <//>`;
}

function PricingModal({ onClose, onSaved }) {
  const [rows, setRows] = useState(null);
  const [rate, setRate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const FIELDS = [['input', 'Input'], ['cached_input', 'Cached input'], ['cache_write', 'Cache write'], ['output', 'Output'], ['per_minute', 'Per audio min ($)'], ['per_call', 'Per call ($)']];

  useEffect(() => {
    get('/api/ai-costs/pricing')
      .then((p) => {
        setRate(String(p.usd_egp_rate));
        setRows(Object.entries(p.prices).map(([model, v]) => ({ model, ...Object.fromEntries(FIELDS.map(([k]) => [k, v[k] ?? ''])) })));
      })
      .catch((e) => setError(e.message));
  }, []);

  const set = (i, k) => (e) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)));
  async function save() {
    setBusy(true);
    setError(null);
    const prices = {};
    for (const r of rows) {
      if (!r.model.trim()) continue;
      prices[r.model.trim()] = Object.fromEntries(FIELDS.map(([k]) => [k, r[k] === '' ? null : Number(r[k])]));
    }
    try {
      await api('PUT', '/api/ai-costs/pricing', { prices, usd_egp_rate: Number(rate) });
      toast({ tone: 'ok', icon: 'check', title: 'Prices saved', text: 'Every stored reply was recalculated.' });
      onSaved();
      onClose();
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  return html`<${Modal} wide title="Prices and exchange rate" subtitle="USD per 1 million tokens, from OpenAI's pricing page. Saving recalculates every stored reply."
    onClose=${onClose}
    footer=${html`<button class="btn" onClick=${onClose}>Cancel</button>
      <button class="btn primary" disabled=${busy || !rows} onClick=${save}>Save</button>`}>
    ${error ? html`<div class="login__error">${error}</div>` : null}
    <label class="field" style=${{ maxWidth: '260px' }}><span>1 USD in EGP</span>
      <input class="input" type="number" step="0.01" min="0" value=${rate} onInput=${(e) => setRate(e.target.value)} />
      <small>Used to show every amount in EGP.</small></label>
    ${rows ? html`<div class="table-wrap" style=${{ marginTop: '14px' }}><table class="t ai-prices">
      <thead><tr><th>Model</th>${FIELDS.map(([k, l]) => html`<th class="r" key=${k}>${l}</th>`)}<th></th></tr></thead>
      <tbody>${rows.map((r, i) => html`<tr key=${i}>
        <td><input class="input" value=${r.model} onInput=${set(i, 'model')} placeholder="gpt-6-luna" aria-label="Model" /></td>
        ${FIELDS.map(([k, l]) => html`<td key=${k}><input class="input r" type="number" step="any" min="0" value=${r[k]} onInput=${set(i, k)} aria-label=${l} /></td>`)}
        <td><button class="btn ghost icon sm" onClick=${() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove"><${Icon} name="x" /></button></td>
      </tr>`)}</tbody>
    </table></div>
    <button class="btn sm" style=${{ marginTop: '10px' }} onClick=${() => setRows([...rows, { model: '', input: '', cached_input: '', cache_write: '', output: '', per_minute: '', per_call: '' }])}>
      <${Icon} name="plus" cls="sm" />Add a model</button>
    <p class="muted" style=${{ fontSize: '12px', marginTop: '10px' }}>Cache write empty = 1.25 × input (OpenAI's 30-minute cache). Per audio minute prices voice notes by their length (whisper-1); per call is a flat estimate for a call that reports neither tokens nor a length.</p>` : html`<div class="muted">Loading…</div>`}
  <//>`;
}

function Pager({ r, unit, onPage }) {
  return html`<div class="ai-pager">
    <span class="muted">${r.matching} ${r.matching === 1 ? unit[0] : unit[1]}</span>
    <button class="btn ghost icon sm" disabled=${r.page <= 1} onClick=${() => onPage(r.page - 1)} aria-label="Previous page"><${Icon} name="chevronLeft" /></button>
    <span class="num">${r.page} / ${r.pages}</span>
    <button class="btn ghost icon sm" disabled=${r.page >= r.pages} onClick=${() => onPage(r.page + 1)} aria-label="Next page"><${Icon} name="chevronRight" /></button>
  </div>`;
}

// One row per customer chat: what it cost in the period, and since it started.
function ChatTable({ r, rate, oneDay, filtered, onOpen, onPage }) {
  if (!r.chats?.length) {
    return html`<${Empty} icon="sparkles" title="No AI replies here">${filtered ? 'Nothing matches these filters.' : 'Nothing was collected for this period.'}</${Empty}>`;
  }
  const when = (at) => (oneDay ? clock(at) : `${longDate(dateKey(new Date(at))).replace(/,? \d{4}$/, '')} ${clock(at)}`);
  const open = (c) => onOpen({ channel: c.channel, external_id: c.external_id, customer_name: c.customer_name });
  return html`<table class="t ai-runs ai-chats">
    <thead><tr><th>Customer</th><th class="r">Replies</th><th class="r">Calls</th><th class="r">Tokens in (cached) / out</th><th class="r">Cost</th><th class="r">Per reply</th><th class="r">Whole chat</th><th class="r">Last reply</th></tr></thead>
    <tbody>${r.chats.map((c) => html`<tr key=${`${c.channel}|${c.external_id}`} class="ai-run" onClick=${() => open(c)}
        tabindex="0" onKeyDown=${(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), open(c))}>
      <td><div class="who"><${Channel} channel=${c.channel} /><div style=${{ minWidth: 0 }}><b dir="auto">${c.customer_name || 'Customer'}</b><${Line} tag="small" cls="ai-snip" text=${c.last_text || ''} /></div></div></td>
      <td class="r">${c.sent}${c.dropped ? html`<small class="muted"> +${c.dropped} dropped</small>` : null}${c.failed ? html`<small class="muted"> · ${c.failed} failed</small>` : null}</td>
      <td class="r">${c.llm_calls}</td>
      <td class="r num" style=${{ whiteSpace: 'nowrap' }}>${tokens(c.input_tokens)} ${c.cache_known_input ? html`<small class="muted">(${tokens(c.cached_tokens)})</small>` : null} / ${tokens(c.output_tokens)}</td>
      <td class="r"><${Cost} usd=${c.cost_usd} rate=${rate} /></td>
      <td class="r">${c.per_reply_usd != null ? egp(c.per_reply_usd, rate) : '—'}</td>
      <td class="r">${c.all_runs > c.runs
        ? html`<span class="cost">${egp(c.all_cost_usd, rate)}<small>${c.all_sent} replies since ${longDate(dateKey(new Date(c.since))).replace(/,? \d{4}$/, '')}</small></span>`
        : html`<span class="muted">same</span>`}</td>
      <td class="r num" style=${{ whiteSpace: 'nowrap' }}>${when(c.last_at)}</td>
    </tr>`)}</tbody>
  </table>
  <${Pager} r=${r} unit=${['customer', 'customers']} onPage=${onPage} />`;
}

export function AiCosts() {
  const me = useStore((s) => s.me);
  const today = dateKey(now());
  const [range, setRange] = useState({ from: today, to: today, preset: 'today' });
  const [filter, setFilter] = useState({ outcome: '', channel: '', q: '', sort: 'time', page: 1 });
  const [qDraft, setQDraft] = useState('');
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  const [pricing, setPricing] = useState(false);
  const [chat, setChat] = useState(null);
  // By customer (one row per chat) or every reply; remembered on this browser
  const [view, setViewState] = useState(() => {
    try {
      return localStorage.getItem('desk.ai-costs-view') === 'replies' ? 'replies' : 'chats';
    } catch {
      return 'chats';
    }
  });
  const setView = (v) => {
    setViewState(v);
    setOpen(null);
    setFilter((f) => ({ ...f, page: 1, outcome: v === 'chats' ? '' : f.outcome }));
    try {
      localStorage.setItem('desk.ai-costs-view', v);
    } catch {
      /* private window: not remembered */
    }
  };

  async function load() {
    if (!me.can_see_ai_costs) return;
    const qs = new URLSearchParams({ from: range.from, to: range.to, page: String(filter.page), sort: filter.sort, view });
    if (filter.outcome && view === 'replies') qs.set('outcome', filter.outcome);
    if (filter.channel) qs.set('channel', filter.channel);
    if (filter.q) qs.set('q', filter.q);
    try {
      setError(null);
      setReport(await get(`/api/ai-costs?${qs}`));
    } catch (err) {
      setError(err.message);
    }
  }
  useEffect(() => {
    load();
    if (range.to !== today) return undefined;
    const id = setInterval(load, 60_000);
    return () => clearInterval(id);
  }, [range, filter, view]);
  useEffect(() => {
    const id = setTimeout(() => qDraft !== filter.q && setFilter((f) => ({ ...f, q: qDraft, page: 1 })), 400);
    return () => clearTimeout(id);
  }, [qDraft]);

  if (!me.can_see_ai_costs) {
    return html`<div class="page"><div class="page__inner"><div class="callout warn">This page is not available for your account.</div></div></div>`;
  }

  const presets = [
    ['today', 'Today', today, today],
    ['7d', 'Last 7 days', shiftDay(today, -6), today],
    ['month', 'This month', monthStart(today), today],
  ];
  const pick = (from, to, preset = 'custom') => {
    setRange({ from, to, preset });
    setFilter((f) => ({ ...f, page: 1 }));
    setReport(null);
  };
  const setF = (patch) => setFilter((f) => ({ ...f, ...patch, page: patch.page ?? 1 }));
  // Open a linked run; when it is not on this page, show just that run.
  function jump(id) {
    if (view !== 'replies') setView('replies');
    setOpen(id);
    if (!report?.runs.some((x) => x.execution_id === id)) {
      setQDraft(`#${id}`);
      setFilter((f) => ({ ...f, outcome: '', channel: '', q: `#${id}`, page: 1 }));
      return;
    }
    requestAnimationFrame(() => document.getElementById(`run-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }

  const r = report;
  const rate = r?.usd_egp_rate ?? 0;
  const t = r?.totals;
  const oneDay = r && r.from === r.to;

  return html`<div class="page"><div class="page__inner">
    <div class="page__head">
      <div style=${{ flex: 1, minWidth: '220px' }}><h1>AI costs</h1>
        <p>What every AI reply cost, on WhatsApp and Facebook/Instagram. Times in ${me.settings.timezone}.</p></div>
      <div class="seg" role="group" aria-label="Period">
        ${presets.map(([k, l, f, to]) => html`<button key=${k} class=${range.preset === k ? 'on' : ''} onClick=${() => pick(f, to, k)}>${l}</button>`)}
      </div>
      <div class="ai-range">
        <input class="input" type="date" value=${range.from} max=${range.to} onChange=${(e) => e.target.value && pick(e.target.value, range.to)} aria-label="From" />
        <span class="muted">to</span>
        <input class="input" type="date" value=${range.to} min=${range.from} max=${today} onChange=${(e) => e.target.value && pick(range.from, e.target.value)} aria-label="To" />
      </div>
      <button class="btn" onClick=${() => setPricing(true)} title="Model prices and the USD to EGP rate">
        <${Icon} name="sliders" cls="sm" />${r ? `1 USD = ${money(rate)} EGP` : 'Prices'}</button>
    </div>

    ${error ? html`<div class="callout warn">${error}</div>` : null}
    ${!r && !error ? html`<div class="muted">Loading…</div>` : null}
    ${r ? html`
      ${!r.latest ? html`<div class="callout"><${Icon} name="info" cls="sm" /><div>No data from n8n yet. The V4 agents send every reply here the moment it is done: import them and send the agent a message.</div></div>` : null}
      ${r.rate_is_default ? html`<div class="callout warn"><${Icon} name="info" cls="sm" /><div>The EGP amounts use a placeholder rate of ${money(rate)}. <button class="linkish" onClick=${() => setPricing(true)}>Set today's rate</button>.</div></div>` : null}
      ${r.unpriced_models.length ? html`<div class="callout warn"><${Icon} name="alert" cls="sm" /><div>No price is set for <b>${r.unpriced_models.join(', ')}</b>, so those calls count as 0. <button class="linkish" onClick=${() => setPricing(true)}>Add the price</button>.</div></div>` : null}
      ${t.runs && !t.cache_known_runs ? html`<div class="callout"><${Icon} name="info" cls="sm" /><div>n8n did not report cached tokens for these runs, so every input token is priced at the full rate. Real costs are lower when the cache hits; OpenAI's Usage page shows the cached tokens per day.</div></div>` : null}

      <div class="kpis">
        <div class="kpi" style=${{ '--accent': 'var(--brand)' }}><span>Total cost</span><b>${egp(t.cost_usd, rate)}</b><small>${usdText(t.cost_usd)} · ${t.llm_calls} model calls</small></div>
        <div class="kpi"><span>Cost per reply</span><b>${t.per_reply_usd != null ? egp(t.per_reply_usd, rate) : '—'}</b><small>${t.per_reply_usd != null ? `${usdText(t.per_reply_usd)} · dropped replies included` : 'no replies sent yet'}</small></div>
        <div class="kpi ok"><span>Replies sent</span><b>${t.sent}</b><small>${t.median_ms != null ? `median ${human(t.median_ms)} from message to reply` : '—'}${t.failed ? ` · ${t.failed} failed` : ''}</small></div>
        <div class=${`kpi ${t.dropped ? 'hot' : ''}`}><span>Dropped replies</span><b>${t.dropped}</b><small>${t.dropped ? `${egp(t.dropped_usd, rate)} spent before the customer wrote again` : 'none thrown away'}</small></div>
        <div class="kpi"><span>Prompt cache</span><b>${t.cache_hit_share != null ? pct(t.cache_hit_share) : 'n/a'}</b><small>${t.cache_hit_share != null ? `of input tokens · saved ${egp(t.saved_usd, rate)}` : 'not reported by n8n'}</small></div>
        <div class="kpi"><span>Tokens</span><b>${tokens(t.input_tokens + t.output_tokens)}</b><small>${tokens(t.input_tokens)} in · ${tokens(t.output_tokens)} out${t.reasoning_known_runs ? ` (${tokens(t.reasoning_tokens)} thinking)` : ''}</small></div>
      </div>

      <div class="grid-2">
        <section class="panel">
          <div class="panel__head"><h2>By channel</h2><p>Where the money went.</p></div>
          <div class="panel__body"><${ChannelBars} rows=${r.by_channel} rate=${rate} /></div>
        </section>
        <section class="panel">
          <div class="panel__head"><h2>${oneDay ? 'Through the day' : 'Per day'}</h2><p>${oneDay ? 'Cost per hour.' : 'Cost per day.'} Hover a bar for details.</p></div>
          <div class="panel__body">
            ${oneDay
              ? html`<${Columns} rate=${rate}
                  cols=${r.by_hour.map((h) => ({ ...h, key: h.hour, tip: `${String(h.hour).padStart(2, '0')}:00` }))}
                  label=${(c) => (c.hour % 3 === 0 ? String(c.hour).padStart(2, '0') : '')} />`
              : html`<${Columns} rate=${rate}
                  cols=${r.by_day.map((d) => ({ ...d, key: d.day, tip: longDate(d.day) }))}
                  label=${(c, i) => (r.by_day.length <= 10 || i % Math.ceil(r.by_day.length / 8) === 0 ? c.day.slice(8) : '')} />`}
          </div>
        </section>
      </div>

      <section class="panel">
        <div class="panel__head">
          <div class="ai-head-row">
            <h2>${view === 'chats' ? 'By customer' : 'Every reply'}</h2>
            <div class="seg" role="group" aria-label="Show">
              <button class=${view === 'chats' ? 'on' : ''} onClick=${() => setView('chats')}>By customer</button>
              <button class=${view === 'replies' ? 'on' : ''} onClick=${() => setView('replies')}>Every reply</button>
            </div>
          </div>
          ${view === 'chats'
            ? html`<p>One row per customer who got AI replies in this period, with what their chat cost. Click a customer to open the whole conversation: every message, the reply, and what each reply cost — earlier days included.</p>`
            : html`<p>One row per time the AI answered. <b>Dropped</b> = written, then thrown away because the customer wrote again before it went out; the next run answered everything together. Click a row for the messages, the tools and each model call.</p>`}
        </div>
        <div class="panel__body ai-filters">
          ${view === 'replies' ? html`<div class="seg" role="group" aria-label="Outcome">
            ${[['', 'All'], ['sent', 'Sent'], ['dropped', 'Dropped'], ['failed', 'Failed']].map(([k, l]) => html`<button key=${k} class=${filter.outcome === k ? 'on' : ''} onClick=${() => setF({ outcome: k })}>${l}</button>`)}
          </div>` : null}
          <select class="input" value=${filter.channel} onChange=${(e) => setF({ channel: e.target.value })} aria-label="Channel">
            <option value="">All channels</option>
            ${Object.entries(CHANNEL_NAMES).map(([k, l]) => html`<option key=${k} value=${k}>${l}</option>`)}
          </select>
          <div class="search"><${Icon} name="search" cls="sm" />
            <input class="input" placeholder="Customer, number, text or #run" value=${qDraft} onInput=${(e) => setQDraft(e.target.value)} /></div>
          <div class="seg" role="group" aria-label="Sort">
            <button class=${filter.sort === 'time' ? 'on' : ''} onClick=${() => setF({ sort: 'time' })}>Newest</button>
            <button class=${filter.sort === 'cost' ? 'on' : ''} onClick=${() => setF({ sort: 'cost' })}>Most expensive</button>
          </div>
        </div>
        <div class="panel__body table-wrap" style=${{ paddingTop: 0 }}>
          ${r.view === 'chats' ? html`<${ChatTable} r=${r} rate=${rate} oneDay=${oneDay} filtered=${!!(filter.channel || filter.q)} onOpen=${setChat} onPage=${(page) => setF({ page })} />` : null}
          ${r.view !== 'chats' ? (r.runs.length ? html`<table class="t ai-runs">
            <thead><tr><th>Time</th><th>Customer</th><th class="r">Msgs</th><th>Outcome</th><th class="r">Calls</th><th class="r">Tokens in (cached) / out</th><th class="r">Cost</th><th class="r">Took</th></tr></thead>
            <tbody>${r.runs.map((x) => html`<${Fragment} key=${x.execution_id}>
              <tr id=${`run-${x.execution_id}`} class=${`ai-run ${open === x.execution_id ? 'open' : ''}`} onClick=${() => setOpen(open === x.execution_id ? null : x.execution_id)}
                tabindex="0" onKeyDown=${(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOpen(open === x.execution_id ? null : x.execution_id))}>
                <td class="num" style=${{ whiteSpace: 'nowrap' }}>${oneDay ? clockSec(x.started_at) : `${longDate(dateKey(new Date(x.started_at))).replace(/,? \d{4}$/, '')} ${clock(x.started_at)}`}</td>
                <td><div class="who"><${Channel} channel=${x.channel} /><div style=${{ minWidth: 0 }}><b dir="auto">${x.customer_name || 'Customer'}</b><${Line} tag="small" cls="ai-snip" text=${x.incoming_text || ''} /></div></div></td>
                <td class="r">${x.messages_in ?? '—'}</td>
                <td><span class=${`tag ${OUTCOME[x.outcome][0]}`}>${OUTCOME[x.outcome][1]}</span>
                  ${x.outcome === 'dropped' && x.replaced_by ? html` <small class="muted">→ #${x.replaced_by}</small>` : null}
                  ${x.answers_dropped?.length ? html` <small class="muted">+${x.answers_dropped.length} dropped</small>` : null}</td>
                <td class="r">${x.llm_calls}</td>
                <td class="r num" style=${{ whiteSpace: 'nowrap' }}>${tokens(x.input_tokens)} ${x.cached_tokens != null ? html`<small class="muted">(${tokens(x.cached_tokens)})</small>` : null} / ${tokens(x.output_tokens)}</td>
                <td class="r"><${Cost} usd=${x.cost_usd} rate=${rate} /></td>
                <td class="r num">${x.duration_ms != null ? human(x.duration_ms) : '—'}</td>
              </tr>
              ${open === x.execution_id ? html`<tr class="ai-run-detail"><td colspan="8"><${RunDetails} r=${x} rate=${rate} onJump=${jump} onChat=${setChat} /></td></tr>` : null}
            <//>`)}</tbody>
          </table>
          <div class="ai-pager">
            <span class="muted">${r.matching} ${r.matching === 1 ? 'reply' : 'replies'}</span>
            <button class="btn ghost icon sm" disabled=${r.page <= 1} onClick=${() => setF({ page: r.page - 1 })} aria-label="Previous page"><${Icon} name="chevronLeft" /></button>
            <span class="num">${r.page} / ${r.pages}</span>
            <button class="btn ghost icon sm" disabled=${r.page >= r.pages} onClick=${() => setF({ page: r.page + 1 })} aria-label="Next page"><${Icon} name="chevronRight" /></button>
          </div>` : html`<${Empty} icon="sparkles" title="No AI replies here">${filter.outcome || filter.channel || filter.q ? 'Nothing matches these filters.' : 'Nothing was collected for this period.'}</${Empty}>`) : null}
        </div>
      </section>
    ` : null}
    ${pricing ? html`<${PricingModal} onClose=${() => setPricing(false)} onSaved=${load} />` : null}
    ${chat ? html`<${ChatModal} who=${chat} onClose=${() => setChat(null)} />` : null}
  </div></div>`;
}
