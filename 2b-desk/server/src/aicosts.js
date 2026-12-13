// What the AI agents cost: one row per n8n execution that reached the AI. The V4
// agents send it themselves as each turn ends, with the exact tokens OpenAI reported
// for every call. Only the people listed in AI_COSTS_USERS can see it.
import { badRequest, notFound } from './errors.js';
import { dayWindow } from './views.js';

// USD per 1M tokens. cache_write defaults to 1.25 x input (OpenAI's 30-minute cache).
// per_minute is for audio billed by its length (whisper-1); per_call is a flat price
// for a call that reports neither tokens nor a length (an estimate).
// gpt-4o-mini-transcribe (the V6 voice notes) reports tokens: audio in, text out.
export const DEFAULT_PRICES = {
  'gpt-6-luna': { input: 0.1, cached_input: 0.01, cache_write: 0.125, output: 0.5 },
  'whisper-1': { per_minute: 0.006, per_call: 0.003 },
  'gpt-4o-mini-transcribe': { input: 1.25, output: 5 },
};

// Saved prices win; a model only the defaults know (one added in a later version) still
// gets its default price instead of none.
const withDefaults = (saved) => ({ ...DEFAULT_PRICES, ...saved });
export const DEFAULT_RATE = 50; // EGP for 1 USD — set the real one on the page

const OUTCOMES = new Set(['sent', 'dropped', 'failed']);
const CHANNELS = new Set(['whatsapp', 'messenger', 'instagram']);
const PRICE_FIELDS = ['input', 'cached_input', 'cache_write', 'output', 'per_minute', 'per_call'];

export function canSeeAiCosts(user, config) {
  const allowed = (config.aiCostsUsers || []).map((u) => u.toLowerCase());
  if (user?.role === 'developer') return true; // the developer sees everything
  return !!user && allowed.includes(String(user.username || '').toLowerCase());
}

// ---------------------------------------------------------------- prices

// "gpt-6-luna-2026-05-18" uses the "gpt-6-luna" price; "gpt-6-luna-pro" does not.
export function priceFor(model, prices) {
  const m = String(model || '').toLowerCase().trim();
  if (!m) return null;
  if (prices[m]) return prices[m];
  for (const key of Object.keys(prices).sort((a, b) => b.length - a.length)) {
    if (m.startsWith(key) && /^-(\d{4}-\d{2}-\d{2}|\d{4,})$/.test(m.slice(key.length))) return prices[key];
  }
  return null;
}

const n = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : 0);

// Cost of one execution in USD, what the cache saved, and models with no price.
export function costOf(calls, prices) {
  let usd = 0;
  let saved = 0;
  const unpriced = new Set();
  for (const c of calls || []) {
    const p = priceFor(c.model, prices);
    if (!p) {
      if (c.model) unpriced.add(String(c.model));
      continue;
    }
    const input = n(c.input);
    const cached = n(c.cached);
    const write = n(c.cache_write);
    const plain = Math.max(0, input - cached - write);
    const inP = n(p.input);
    const cachedP = p.cached_input != null ? n(p.cached_input) : inP;
    const writeP = p.cache_write != null ? n(p.cache_write) : inP * 1.25;
    // audio: by its length when the call reported it, else the flat per-call estimate
    const flat = c.seconds != null && p.per_minute != null ? (n(c.seconds) / 60) * n(p.per_minute) : n(p.per_call);
    usd += (plain * inP + cached * cachedP + write * writeP + n(c.output) * n(p.output)) / 1e6 + flat;
    // Against paying the normal input price for everything.
    saved += (cached * (inP - cachedP) - write * (writeP - inP)) / 1e6;
  }
  return { usd, saved, unpriced: [...unpriced].sort() };
}

function cleanPrices(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badRequest('Prices must be a list of models.');
  const out = {};
  for (const [model, p] of Object.entries(raw)) {
    const key = String(model).toLowerCase().trim();
    if (!/^[a-z0-9][a-z0-9._:/-]{0,79}$/.test(key)) throw badRequest(`"${model}" is not a model name.`);
    if (!p || typeof p !== 'object') throw badRequest(`Prices for ${key} are missing.`);
    const entry = {};
    for (const f of PRICE_FIELDS) {
      if (p[f] === undefined || p[f] === null || p[f] === '') continue;
      const v = Number(p[f]);
      if (!Number.isFinite(v) || v < 0 || v > 1000) throw badRequest(`${key}: ${f.replace('_', ' ')} must be between 0 and 1000.`);
      entry[f] = v;
    }
    if (!Object.keys(entry).length) throw badRequest(`Give ${key} at least one price.`);
    out[key] = entry;
  }
  if (Object.keys(out).length > 40) throw badRequest('Up to 40 models.');
  return out;
}

export async function loadPricing(db) {
  const rows = await db.q(`SELECT key, value FROM desk.settings WHERE key IN ('ai_prices', 'usd_egp_rate')`);
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    prices: byKey.ai_prices && typeof byKey.ai_prices === 'object' ? withDefaults(byKey.ai_prices) : DEFAULT_PRICES,
    usd_egp_rate: Number(byKey.usd_egp_rate) > 0 ? Number(byKey.usd_egp_rate) : DEFAULT_RATE,
    rate_is_default: !(Number(byKey.usd_egp_rate) > 0),
  };
}

// Saves prices and/or the exchange rate. New prices are applied to every stored run.
export async function savePricing(db, body) {
  const sets = [];
  let prices = null;
  if (body.prices !== undefined) {
    prices = cleanPrices(body.prices);
    sets.push(['ai_prices', prices]);
  }
  if (body.usd_egp_rate !== undefined) {
    const r = Number(body.usd_egp_rate);
    if (!Number.isFinite(r) || r <= 0 || r > 10000) throw badRequest('The exchange rate must be a positive number.');
    sets.push(['usd_egp_rate', r]);
  }
  if (!sets.length) throw badRequest('Nothing to save.');
  await db.tx(async (c) => {
    for (const [key, value] of sets) {
      await c.q(
        `INSERT INTO desk.settings (key, value, updated_at) VALUES ($1, $2, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [key, JSON.stringify(value)],
      );
    }
    if (prices) await reprice(c, withDefaults(prices));
  });
  return loadPricing(db);
}

async function reprice(c, prices) {
  let after = -1;
  for (;;) {
    const rows = await c.q(
      `SELECT execution_id, calls FROM desk.ai_runs WHERE execution_id > $1 ORDER BY execution_id LIMIT 2000`,
      [after],
    );
    if (!rows.length) return;
    const ids = [];
    const usd = [];
    const saved = [];
    const unpriced = [];
    for (const r of rows) {
      const k = costOf(r.calls, prices);
      ids.push(r.execution_id);
      usd.push(k.usd);
      saved.push(k.saved);
      unpriced.push(JSON.stringify(k.unpriced));
    }
    await c.q(
      `UPDATE desk.ai_runs r SET cost_usd = x.usd, saved_usd = x.saved,
              unpriced = ARRAY(SELECT jsonb_array_elements_text(x.unpriced::jsonb))
         FROM unnest($1::bigint[], $2::numeric[], $3::numeric[], $4::text[]) AS x(id, usd, saved, unpriced)
        WHERE r.execution_id = x.id`,
      [ids, usd, saved, unpriced],
    );
    after = rows[rows.length - 1].execution_id;
  }
}

// ---------------------------------------------------------------- ingest

const str = (v, max) => (v == null || v === '' ? null : String(v).slice(0, max));
const int = (v) => {
  const x = Number(v);
  return Number.isFinite(x) && x >= 0 ? Math.round(x) : null;
};
const time = (v) => {
  if (v == null || v === '') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

function cleanCall(c) {
  if (!c || typeof c !== 'object') return null;
  const seconds = Number(c.seconds);
  const out = {
    node: str(c.node, 120),
    model: str(c.model, 80)?.toLowerCase() ?? null,
    input: int(c.input) ?? 0,
    cached: int(c.cached),
    cache_write: int(c.cache_write),
    output: int(c.output) ?? 0,
    reasoning: int(c.reasoning),
    estimated: c.estimated === true,
  };
  // what else the agents report about a call: audio length, thinking effort, the
  // loop round, OpenAI's HTTP status, how long it took and why it failed
  if (c.seconds != null && c.seconds !== '' && Number.isFinite(seconds) && seconds >= 0) out.seconds = Math.round(seconds * 10) / 10;
  if (str(c.effort, 20)) out.effort = str(c.effort, 20);
  if (int(c.round) != null) out.round = int(c.round);
  if (int(c.status) != null) out.status = int(c.status);
  if (int(c.ms) != null) out.ms = int(c.ms);
  if (str(c.error, 300)) out.error = str(c.error, 300);
  return out;
}

// {tool, input, result, tag}: the input stays an object when it is small enough to show
function cleanToolCall(t) {
  if (!t || typeof t !== 'object') return null;
  const tool = str(t.tool, 80);
  if (!tool) return null;
  let input = t.input ?? null;
  if (input !== null && typeof input === 'object') {
    const json = JSON.stringify(input);
    if (json.length > 800) input = json.slice(0, 400) + '…';
  } else if (input !== null) {
    input = str(input, 400);
  }
  return { tool, input, result: str(t.result, 300), tag: t.tag === true };
}

export function cleanRun(r) {
  if (!r || typeof r !== 'object') throw badRequest('Each run must be an object.');
  const execution_id = Number(r.execution_id);
  if (!Number.isSafeInteger(execution_id) || execution_id <= 0) throw badRequest('execution_id is missing.');
  const started_at = time(r.started_at);
  if (!started_at) throw badRequest(`Run ${execution_id}: started_at is missing.`);
  const outcome = String(r.outcome || '');
  if (!OUTCOMES.has(outcome)) throw badRequest(`Run ${execution_id}: outcome must be sent, dropped or failed.`);
  const channel = String(r.channel || '');
  if (!CHANNELS.has(channel)) throw badRequest(`Run ${execution_id}: unknown channel "${channel}".`);
  const calls = (Array.isArray(r.calls) ? r.calls : []).slice(0, 60).map(cleanCall).filter(Boolean);
  const llm = calls.filter((c) => c.node !== null || c.model !== null);
  const sumOrNull = (key) => (calls.some((c) => c[key] != null) ? calls.reduce((a, c) => a + (c[key] || 0), 0) : null);
  const finished_at = time(r.finished_at);
  return {
    execution_id,
    workflow_id: str(r.workflow_id, 64) || 'unknown',
    agent: channel === 'whatsapp' ? 'whatsapp' : 'meta',
    channel,
    external_id: str(r.external_id, 200),
    customer_ref: str(r.customer_ref, 64),
    customer_name: str(r.customer_name, 120),
    started_at,
    finished_at,
    duration_ms: int(r.duration_ms) ?? (finished_at ? finished_at - started_at : null),
    outcome,
    fallback_sent: r.fallback_sent === true,
    messages_in: int(r.messages_in),
    incoming_text: str(r.incoming_text, 4000),
    reply_text: str(r.reply_text, 8000),
    tools: (Array.isArray(r.tools) ? r.tools : []).slice(0, 60).map((t) => String(t).slice(0, 80)),
    tool_calls: (Array.isArray(r.tool_calls) ? r.tool_calls : []).slice(0, 60).map(cleanToolCall).filter(Boolean),
    calls,
    llm_calls: int(r.llm_calls) ?? llm.length,
    model: str(r.model, 80)?.toLowerCase() ?? calls.find((c) => c.model)?.model ?? null,
    input_tokens: calls.reduce((a, c) => a + c.input, 0),
    cached_tokens: sumOrNull('cached'),
    output_tokens: calls.reduce((a, c) => a + c.output, 0),
    reasoning_tokens: sumOrNull('reasoning'),
    error: str(r.error, 1000),
  };
}

// Upserts runs (a re-sent execution replaces its row).
export async function ingestRuns(db, body) {
  const runs = Array.isArray(body?.runs) ? body.runs : [];
  if (runs.length > 500) throw badRequest('Send at most 500 runs at a time.');
  const clean = runs.map(cleanRun);
  const { prices } = await loadPricing(db);
  await db.tx(async (c) => {
    for (const r of clean) {
      const k = costOf(r.calls, prices);
      await c.q(
        `INSERT INTO desk.ai_runs (execution_id, workflow_id, agent, channel, external_id, customer_ref, customer_name,
           started_at, finished_at, duration_ms, outcome, fallback_sent, messages_in, incoming_text, reply_text,
           tools, calls, llm_calls, model, input_tokens, cached_tokens, output_tokens, reasoning_tokens,
           cost_usd, saved_usd, unpriced, error, tool_calls)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)
         ON CONFLICT (execution_id) DO UPDATE SET
           workflow_id = EXCLUDED.workflow_id, agent = EXCLUDED.agent, channel = EXCLUDED.channel,
           external_id = EXCLUDED.external_id, customer_ref = EXCLUDED.customer_ref, customer_name = EXCLUDED.customer_name,
           started_at = EXCLUDED.started_at, finished_at = EXCLUDED.finished_at, duration_ms = EXCLUDED.duration_ms,
           outcome = EXCLUDED.outcome, fallback_sent = EXCLUDED.fallback_sent, messages_in = EXCLUDED.messages_in,
           incoming_text = EXCLUDED.incoming_text, reply_text = EXCLUDED.reply_text, tools = EXCLUDED.tools,
           calls = EXCLUDED.calls, llm_calls = EXCLUDED.llm_calls, model = EXCLUDED.model,
           input_tokens = EXCLUDED.input_tokens, cached_tokens = EXCLUDED.cached_tokens,
           output_tokens = EXCLUDED.output_tokens, reasoning_tokens = EXCLUDED.reasoning_tokens,
           cost_usd = EXCLUDED.cost_usd, saved_usd = EXCLUDED.saved_usd, unpriced = EXCLUDED.unpriced,
           error = EXCLUDED.error, tool_calls = EXCLUDED.tool_calls, received_at = now()`,
        [
          r.execution_id, r.workflow_id, r.agent, r.channel, r.external_id, r.customer_ref, r.customer_name,
          r.started_at, r.finished_at, r.duration_ms, r.outcome, r.fallback_sent, r.messages_in, r.incoming_text,
          r.reply_text, JSON.stringify(r.tools), JSON.stringify(r.calls), r.llm_calls, r.model, r.input_tokens,
          r.cached_tokens, r.output_tokens, r.reasoning_tokens, k.usd, k.saved, k.unpriced, r.error,
          JSON.stringify(r.tool_calls),
        ],
      );
    }
  });
  return { ok: true, stored: clean.length };
}

// ---------------------------------------------------------------- report

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PAGE = 50;

// The latest non-dropped run in the same chat before this one; dropped runs after it
// were answered by this run.
const PREV_ANSWER = (r) => `COALESCE((SELECT max(p.started_at) FROM desk.ai_runs p
      WHERE p.channel = ${r}.channel AND p.external_id IS NOT DISTINCT FROM ${r}.external_id
        AND p.outcome <> 'dropped' AND p.started_at < ${r}.started_at), '-infinity'::timestamptz)`;

const RUN_COLUMNS = `r.execution_id, r.workflow_id, r.agent, r.channel, r.external_id, r.customer_name,
              r.started_at, r.finished_at, r.duration_ms, r.outcome, r.fallback_sent, r.messages_in,
              r.incoming_text, r.reply_text, r.tools, r.tool_calls, r.calls, r.llm_calls, r.model,
              r.input_tokens, r.cached_tokens, r.output_tokens, r.reasoning_tokens,
              r.cost_usd::float8 AS cost_usd, r.saved_usd::float8 AS saved_usd, r.unpriced, r.error`;

// Sums over a set of runs; used per chat and for a whole chat.
const CHAT_SUMS = `count(*)::int AS runs,
              count(*) FILTER (WHERE r.outcome = 'sent')::int AS sent,
              count(*) FILTER (WHERE r.outcome = 'dropped')::int AS dropped,
              count(*) FILTER (WHERE r.outcome = 'failed')::int AS failed,
              COALESCE(sum(r.cost_usd), 0)::float8 AS cost_usd,
              COALESCE(sum(r.saved_usd), 0)::float8 AS saved_usd,
              COALESCE(sum(r.llm_calls), 0)::int AS llm_calls,
              COALESCE(sum(r.input_tokens), 0)::float8 AS input_tokens,
              COALESCE(sum(r.cached_tokens), 0)::float8 AS cached_tokens,
              COALESCE(sum(r.input_tokens) FILTER (WHERE r.cached_tokens IS NOT NULL), 0)::float8 AS cache_known_input,
              COALESCE(sum(r.output_tokens), 0)::float8 AS output_tokens,
              COALESCE(sum(r.reasoning_tokens), 0)::float8 AS reasoning_tokens,
              min(r.started_at) AS first_at, max(r.started_at) AS last_at,
              (array_agg(r.customer_name ORDER BY r.started_at DESC) FILTER (WHERE r.customer_name IS NOT NULL))[1] AS customer_name`;

const withRatios = (t) => ({
  ...t,
  per_reply_usd: t.sent ? t.cost_usd / t.sent : null,
  cache_hit_share: t.cache_known_input ? t.cached_tokens / t.cache_known_input : null,
});

// One row per customer chat with AI replies in the period: what that chat cost then,
// and what it has cost since its first AI reply.
async function chatList(db, { start, end, channel, term, sort, pageNo }) {
  const where = ['r.started_at >= $1', 'r.started_at < $2'];
  const params = [start, end];
  const p = (v) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (channel) where.push(`r.channel = ${p(channel)}`);
  let having = '';
  if (/^#\d{1,15}$/.test(term)) {
    having = `HAVING bool_or(r.execution_id = ${p(Number(term.slice(1)))})`;
  } else if (term) {
    const like = p(`%${term.replace(/[\\%_]/g, (m) => '\\' + m)}%`);
    having = `HAVING bool_or(r.customer_name ILIKE ${like} OR r.external_id ILIKE ${like} OR r.incoming_text ILIKE ${like} OR r.reply_text ILIKE ${like})`;
  }
  const grouped = `SELECT r.channel, r.external_id, ${CHAT_SUMS},
              (array_agg(r.incoming_text ORDER BY r.started_at DESC) FILTER (WHERE r.incoming_text IS NOT NULL))[1] AS last_text
         FROM desk.ai_runs r WHERE ${where.join(' AND ')}
        GROUP BY r.channel, r.external_id ${having}`;
  const [rows, count] = await Promise.all([
    db.q(
      `WITH g AS (${grouped})
       SELECT g.*, a.all_runs, a.all_sent, a.all_cost_usd, a.since
         FROM g
         LEFT JOIN LATERAL (
           SELECT count(*)::int AS all_runs, count(*) FILTER (WHERE x.outcome = 'sent')::int AS all_sent,
                  COALESCE(sum(x.cost_usd), 0)::float8 AS all_cost_usd, min(x.started_at) AS since
             FROM desk.ai_runs x
            WHERE x.channel = g.channel AND x.external_id IS NOT DISTINCT FROM g.external_id
         ) a ON true
        ORDER BY ${sort === 'cost' ? 'g.cost_usd DESC, g.last_at DESC' : 'g.last_at DESC'}
        LIMIT ${PAGE} OFFSET ${(pageNo - 1) * PAGE}`,
      params,
    ),
    db.one(`SELECT count(*)::int AS n FROM (${grouped}) g`, params),
  ]);
  return { chats: rows.map(withRatios), matching: count.n };
}

// Every AI reply in one customer's chat, oldest first, whatever the period.
const CHAT_MAX = 300;
export async function aiChat(db, { channel, externalId = null }) {
  if (!CHANNELS.has(channel)) throw badRequest('Unknown channel.');
  const ext = externalId == null || externalId === '' ? null : String(externalId).slice(0, 200);
  const where = 'r.channel = $1 AND r.external_id IS NOT DISTINCT FROM $2';
  const [pricing, totals, runs] = await Promise.all([
    loadPricing(db),
    db.one(`SELECT ${CHAT_SUMS} FROM desk.ai_runs r WHERE ${where}`, [channel, ext]),
    db.q(
      `SELECT * FROM (
         SELECT ${RUN_COLUMNS} FROM desk.ai_runs r WHERE ${where}
          ORDER BY r.started_at DESC, r.execution_id DESC LIMIT ${CHAT_MAX}
       ) x ORDER BY x.started_at, x.execution_id`,
      [channel, ext],
    ),
  ]);
  if (!totals.runs) throw notFound('No AI replies for this customer.');
  return {
    channel,
    external_id: ext,
    customer_name: totals.customer_name,
    usd_egp_rate: pricing.usd_egp_rate,
    totals: withRatios(totals),
    runs,
    older: totals.runs - runs.length,
  };
}

export async function aiCostReport(db, { at, tz, from = null, to = null, page = 1, outcome = null, channel = null, q = '', sort = 'time', view = 'replies' }) {
  if (from && !DATE.test(from)) throw badRequest('Dates must look like 2026-10-11.');
  if (to && !DATE.test(to)) throw badRequest('Dates must look like 2026-10-11.');
  const today = await dayWindow(db, at, tz);
  const startWin = await dayWindow(db, at, tz, from || today.date);
  const endWin = await dayWindow(db, at, tz, to || from || today.date);
  if (startWin.start > endWin.start) throw badRequest('The start date is after the end date.');
  const start = startWin.start;
  const end = endWin.end;
  const pricing = await loadPricing(db);
  const rate = pricing.usd_egp_rate;

  const where = ['r.started_at >= $1', 'r.started_at < $2'];
  const params = [start, end];
  const p = (v) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (outcome) {
    if (!OUTCOMES.has(outcome)) throw badRequest('Unknown outcome.');
    where.push(`r.outcome = ${p(outcome)}`);
  }
  if (channel) {
    if (!CHANNELS.has(channel)) throw badRequest('Unknown channel.');
    where.push(`r.channel = ${p(channel)}`);
  }
  const term = String(q || '').trim().slice(0, 80);
  if (/^#\d{1,15}$/.test(term)) {
    where.push(`r.execution_id = ${p(Number(term.slice(1)))}`);
  } else if (term) {
    const like = p(`%${term.replace(/[\\%_]/g, (m) => '\\' + m)}%`);
    where.push(`(r.customer_name ILIKE ${like} OR r.external_id ILIKE ${like} OR r.incoming_text ILIKE ${like} OR r.reply_text ILIKE ${like})`);
  }
  const filtered = where.join(' AND ');
  const pageNo = Math.max(1, Math.min(1000, Number(page) || 1));

  const chats = view === 'chats';
  const [totals, byChannel, byDay, byHour, models, runs, count, chatPage, latest] = await Promise.all([
    db.one(
      `SELECT count(*)::int AS runs,
              count(*) FILTER (WHERE outcome = 'sent')::int AS sent,
              count(*) FILTER (WHERE outcome = 'dropped')::int AS dropped,
              count(*) FILTER (WHERE outcome = 'failed')::int AS failed,
              COALESCE(sum(cost_usd), 0)::float8 AS cost_usd,
              COALESCE(sum(cost_usd) FILTER (WHERE outcome = 'dropped'), 0)::float8 AS dropped_usd,
              COALESCE(sum(saved_usd), 0)::float8 AS saved_usd,
              COALESCE(sum(llm_calls), 0)::int AS llm_calls,
              COALESCE(sum(input_tokens), 0)::bigint AS input_tokens,
              COALESCE(sum(output_tokens), 0)::bigint AS output_tokens,
              COALESCE(sum(reasoning_tokens), 0)::bigint AS reasoning_tokens,
              COALESCE(sum(cached_tokens), 0)::bigint AS cached_tokens,
              COALESCE(sum(input_tokens) FILTER (WHERE cached_tokens IS NOT NULL), 0)::bigint AS cache_known_input,
              count(*) FILTER (WHERE cached_tokens IS NOT NULL)::int AS cache_known_runs,
              count(*) FILTER (WHERE reasoning_tokens IS NOT NULL)::int AS reasoning_known_runs,
              count(*) FILTER (WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(calls) c WHERE (c->>'estimated')::boolean))::int AS estimated_runs,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms) FILTER (WHERE outcome = 'sent') AS median_ms
         FROM desk.ai_runs r WHERE r.started_at >= $1 AND r.started_at < $2`,
      [start, end],
    ),
    db.q(
      `SELECT channel AS key, count(*)::int AS runs,
              count(*) FILTER (WHERE outcome = 'sent')::int AS sent,
              count(*) FILTER (WHERE outcome = 'dropped')::int AS dropped,
              COALESCE(sum(cost_usd), 0)::float8 AS cost_usd
         FROM desk.ai_runs r WHERE r.started_at >= $1 AND r.started_at < $2
        GROUP BY channel ORDER BY cost_usd DESC`,
      [start, end],
    ),
    db.q(
      `SELECT to_char(started_at AT TIME ZONE $3, 'YYYY-MM-DD') AS day,
              count(*) FILTER (WHERE outcome = 'sent')::int AS sent,
              count(*) FILTER (WHERE outcome = 'dropped')::int AS dropped,
              COALESCE(sum(cost_usd), 0)::float8 AS cost_usd
         FROM desk.ai_runs r WHERE r.started_at >= $1 AND r.started_at < $2
        GROUP BY 1 ORDER BY 1`,
      [start, end, tz],
    ),
    db.q(
      `SELECT extract(hour FROM started_at AT TIME ZONE $3)::int AS hour,
              count(*) FILTER (WHERE outcome = 'sent')::int AS sent,
              count(*) FILTER (WHERE outcome = 'dropped')::int AS dropped,
              COALESCE(sum(cost_usd), 0)::float8 AS cost_usd
         FROM desk.ai_runs r WHERE r.started_at >= $1 AND r.started_at < $2
        GROUP BY 1 ORDER BY 1`,
      [start, end, tz],
    ),
    db.q(
      `SELECT DISTINCT unnest(unpriced) AS model FROM desk.ai_runs r
        WHERE r.started_at >= $1 AND r.started_at < $2`,
      [start, end],
    ),
    chats ? [] : db.q(
      `SELECT ${RUN_COLUMNS},
              nx.execution_id AS replaced_by, nx.started_at AS replaced_at,
              CASE WHEN r.outcome = 'dropped' THEN NULL ELSE (
                SELECT json_agg(json_build_object('execution_id', d.execution_id, 'cost_usd', d.cost_usd::float8) ORDER BY d.started_at)
                  FROM desk.ai_runs d
                 WHERE d.channel = r.channel AND d.external_id IS NOT DISTINCT FROM r.external_id
                   AND d.outcome = 'dropped' AND d.started_at < r.started_at AND d.started_at > ${PREV_ANSWER('r')}
              ) END AS answers_dropped
         FROM desk.ai_runs r
         LEFT JOIN LATERAL (
           SELECT n.execution_id, n.started_at FROM desk.ai_runs n
            WHERE r.outcome = 'dropped' AND n.channel = r.channel
              AND n.external_id IS NOT DISTINCT FROM r.external_id
              AND n.outcome <> 'dropped' AND n.started_at > r.started_at
            ORDER BY n.started_at LIMIT 1
         ) nx ON true
        WHERE ${filtered}
        ORDER BY ${sort === 'cost' ? 'r.cost_usd DESC, r.started_at DESC' : 'r.started_at DESC, r.execution_id DESC'}
        LIMIT ${PAGE} OFFSET ${(pageNo - 1) * PAGE}`,
      params,
    ),
    chats ? { n: 0 } : db.one(`SELECT count(*)::int AS n FROM desk.ai_runs r WHERE ${filtered}`, params),
    chats ? chatList(db, { start, end, channel, term, sort, pageNo }) : null,
    // the newest run n8n sent, whatever the period shown
    db.one(`SELECT execution_id, received_at FROM desk.ai_runs ORDER BY received_at DESC LIMIT 1`),
  ]);

  const t = totals;
  const days = [];
  // Every day in the range, so the chart has no gaps.
  const byDayMap = new Map(byDay.map((d) => [d.day, d]));
  const first = new Date(`${startWin.date}T12:00:00Z`);
  const last = new Date(`${endWin.date}T12:00:00Z`);
  for (let d = first; d <= last && days.length < 400; d = new Date(d.getTime() + 86_400_000)) {
    const key = d.toISOString().slice(0, 10);
    days.push(byDayMap.get(key) || { day: key, sent: 0, dropped: 0, cost_usd: 0 });
  }

  return {
    from: startWin.date,
    to: endWin.date,
    today: today.date,
    timezone: tz,
    usd_egp_rate: rate,
    rate_is_default: pricing.rate_is_default,
    prices: pricing.prices,
    totals: {
      ...t,
      input_tokens: Number(t.input_tokens),
      output_tokens: Number(t.output_tokens),
      reasoning_tokens: Number(t.reasoning_tokens),
      cached_tokens: Number(t.cached_tokens),
      cache_known_input: Number(t.cache_known_input),
      median_ms: t.median_ms == null ? null : Math.round(t.median_ms),
      cost_egp: t.cost_usd * rate,
      // What a delivered reply really costs, including the replies thrown away.
      per_reply_usd: t.sent ? t.cost_usd / t.sent : null,
      cache_hit_share: t.cache_known_input ? Number(t.cached_tokens) / Number(t.cache_known_input) : null,
    },
    by_channel: byChannel,
    by_day: days,
    by_hour: Array.from({ length: 24 }, (_, hour) => byHour.find((h) => h.hour === hour) || { hour, sent: 0, dropped: 0, cost_usd: 0 }),
    unpriced_models: models.map((m) => m.model),
    view: chats ? 'chats' : 'replies',
    runs,
    chats: chatPage ? chatPage.chats : null,
    page: pageNo,
    pages: Math.max(1, Math.ceil((chatPage ? chatPage.matching : count.n) / PAGE)),
    matching: chatPage ? chatPage.matching : count.n,
    latest: latest ? { execution_id: latest.execution_id, received_at: latest.received_at } : null,
  };
}
