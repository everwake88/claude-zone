// ---- shared by every Code node of the agent loop (the build pastes it on top) ----
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const arr = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const str = (v) => String(v == null ? '' : v).trim();
const num = (v, d = 0) => { const x = Number(v); return Number.isFinite(x) ? x : d; };
const parseJson = (v, d) => {
  if (v && typeof v === 'object') return v;
  try { const x = JSON.parse(v); return x == null ? d : x; } catch (e) { return d; }
};
// true when that node ran in this execution
const ran = (name) => {
  try {
    const n = $(name);
    if (typeof n.isExecuted === 'boolean') return n.isExecuted;
    return n.all().length > 0;
  } catch (e) { return false; }
};
const firstOf = (name) => { try { return obj($(name).first().json); } catch (e) { return {}; } };
// every item a node gave, over all its runs (a node inside a loop runs once per round)
const allRuns = (name, max = 40) => {
  const out = [];
  for (let i = 0; i < max; i++) {
    let items;
    try { items = $(name).all(0, i); } catch (e) { break; }
    if (!items || !items.length) break;
    out.push(...items.map((it) => obj(it.json)));
  }
  return out;
};

// ---- OpenAI answers -------------------------------------------------------------
// An HTTP Request node's output: the full response ({ statusCode, body }), the body
// alone, or n8n's { error } item when the call failed after its retries.
function openaiAnswer(res) {
  const r = obj(res);
  let body = r.body !== undefined && (r.statusCode !== undefined || r.headers !== undefined) ? r.body : r;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = { error: { message: body.slice(0, 300) } }; }
  }
  body = obj(body);
  const nodeErr = r.error && !r.usage && !body.usage ? r.error : null;
  const apiErr = body.error || null;
  const errOf = (e) => (e == null ? '' : typeof e === 'string' ? e : str(obj(e).message || obj(e).description || JSON.stringify(e)));
  const error = (errOf(apiErr) || errOf(nodeErr)).slice(0, 300) || null;
  const status = Number(r.statusCode || obj(nodeErr).httpCode || obj(nodeErr).status || (error ? 0 : 200)) || 0;
  return { body, status, error: error || (status >= 400 ? `HTTP ${status}` : null) };
}

// The exact tokens OpenAI reported for one answer: Responses API, Chat Completions,
// or a transcription (billed by its length in seconds).
function usageOf(body) {
  const u = obj(obj(body).usage);
  const n = (v) => (typeof v === 'number' && isFinite(v) ? Math.max(0, Math.round(v)) : 0);
  if (u.type === 'duration') return { input: 0, cached: 0, cache_write: 0, output: 0, reasoning: 0, seconds: Number(u.seconds) || 0 };
  const inDetails = obj(u.input_tokens_details || u.prompt_tokens_details);
  const outDetails = obj(u.output_tokens_details || u.completion_tokens_details);
  return {
    input: n(u.input_tokens ?? u.prompt_tokens),
    cached: n(inDetails.cached_tokens),
    cache_write: n(inDetails.cache_write_tokens),
    output: n(u.output_tokens ?? u.completion_tokens),
    reasoning: n(outDetails.reasoning_tokens),
    seconds: null,
  };
}

// One call, for the desk's AI costs page: which step, the model OpenAI answered
// with, its exact tokens, the HTTP status and how long it took.
function aiCall(node, model, answer, startedAt, extra) {
  const u = usageOf(answer.body);
  const started = startedAt ? new Date(startedAt).getTime() : NaN;
  const call = {
    node, model: str(answer.body.model || model).toLowerCase() || null,
    input: u.input, cached: u.cached, cache_write: u.cache_write, output: u.output, reasoning: u.reasoning,
    status: answer.status, ms: isFinite(started) ? Math.max(0, Date.now() - started) : null,
    ...obj(extra),
  };
  if (u.seconds != null) call.seconds = u.seconds;
  if (answer.error) call.error = answer.error;
  return call;
}

// The words of a Responses API answer (its message items' output_text parts).
// The reply's text. The answer can hold more than one message: newer models mark a
// preamble "commentary" and the reply "final_answer", and without thinking GPT-6 Luna was
// seen sending its reply twice. So: only the final answer when one is marked, the same
// text once, and a reply written twice in a row kept once.
function outputText(body) {
  const b = obj(body);
  const msgs = arr(b.output).filter((o) => obj(o).type === 'message');
  if (!msgs.length) return typeof b.output_text === 'string' ? undoubled(b.output_text) : '';
  const finals = msgs.filter((o) => obj(o).phase === 'final_answer');
  const texts = [];
  for (const m of finals.length ? finals : msgs) {
    const t = arr(obj(m).content).filter((c) => obj(c).type === 'output_text')
      .map((c) => String(c.text == null ? '' : c.text)).join('');
    if (t.trim() && !texts.some((x) => x.trim() === t.trim())) texts.push(t);
  }
  return undoubled(texts.join('\n\n'));
}
// "A A" (the same reply twice, with only spaces or new lines between) → "A"
function undoubled(text) {
  const t = String(text == null ? '' : text);
  const s = t.trim();
  for (let gap = 0; gap <= 4; gap++) {
    if ((s.length - gap) % 2) continue;
    const half = (s.length - gap) / 2;
    if (half < 20) break;
    if (/^\s*$/.test(s.slice(half, half + gap)) && s.slice(0, half) === s.slice(half + gap)) return s.slice(0, half);
  }
  return t;
}

// ---- the request laid out for OpenAI's prompt cache ------------------------------
// GPT-6 Luna finds a cached prompt again only at a saved breakpoint; anything after the
// last one is written to the cache again (1.25x the input price) instead of read from it
// (0.1x). The instructions go first (OpenAI keeps that start cached by itself), then the
// chat in blocks: the last two complete blocks are breakpoints, so the next turn reads
// them from the cache. The newest block and this turn's facts come last.
function cachedInput(instructions, chatBlocks, rest) {
  const bp = { mode: 'explicit' };
  const c = arr(chatBlocks).map(String);
  const blocks = c.map((t, i) => {
    const complete = i < c.length - 1;
    return { type: 'input_text', text: t, ...(complete && i >= c.length - 3 ? { prompt_cache_breakpoint: bp } : {}) };
  });
  blocks.push({ type: 'input_text', text: String(rest || '') });
  return [
    { role: 'developer', content: [{ type: 'input_text', text: String(instructions || '') }] },
    { role: 'user', content: blocks },
  ];
}
const CACHE_OPTIONS = { mode: 'implicit', ttl: '30m' };

// Drops empty fields from a tool's answer: the model reads the same facts in fewer tokens.
function compact(v) {
  if (Array.isArray(v)) return v.map(compact);
  if (!v || typeof v !== 'object') return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (x === null || x === undefined || x === '') continue;
    if (Array.isArray(x) && !x.length) continue;
    out[k] = compact(x);
  }
  return out;
}
