// =====================================================================
// NODE: Code: AI Run Record
// One row for the desk's AI costs page, sent at the end of every turn that
// reached the AI: who wrote, what the AI answered, whether it was sent,
// dropped (the customer wrote again first) or failed, and every paid call
// with the exact tokens OpenAI reported. Recording never stops a turn.
// =====================================================================
// CONFIG (filled in by the build): channel, input_node, name_node, media_node,
// drop_node, logged_node, format_node, send_nodes, fallback_nodes
const src = firstOf(CONFIG.input_node);
const named = CONFIG.name_node ? firstOf(CONFIG.name_node) : {};
const finished = ran('Code: Agent Finish');
const fin = finished ? firstOf('Code: Agent Finish') : {};
const loop = obj(firstOf('Code: Agent Request').agent_loop);
const agentCalls = finished ? arr(fin.ai_calls) : arr(loop.calls);
const mediaCalls = CONFIG.media_node ? arr(firstOf(CONFIG.media_node).media_calls) : [];
const calls = mediaCalls.concat(agentCalls).slice(0, 60);
const steps = finished ? arr(fin.intermediateSteps) : arr(loop.steps);
// what the reply's hidden tags did (photos, link, memory), listed with the tools
const tagTools = ran('Code: Reply Tags') ? arr(firstOf('Code: Reply Tags').tools).map(str) : [];

// What each tool was asked and, in a few words, what it answered: the costs page
// shows it so anyone can see why a reply needed the rounds it took.
const short = (v, max) => {
  const s = str(v).replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
};
const namesOf = (lines) => lines.map((l) => l.split(' | ')[0]).join(', ');
function resultOf(observation) {
  const s = str(observation);
  if (/^\s*[[{]/.test(s)) {
    let o = null;
    try { o = JSON.parse(s); } catch (e) { o = null; }
    if (o && typeof o === 'object' && !Array.isArray(o)) {
      if (o.error) return 'error: ' + short(typeof o.error === 'string' ? o.error : JSON.stringify(o.error), 160);
      if (o.status) return short([o.status, o.count, o.reason].filter((x) => x != null && x !== '').join(' '), 160);
    }
    return short(s, 160);
  }
  const lines = s.split('\n').map((l) => l.trim()).filter(Boolean);
  const head = lines[0] || '';
  if (/^(Matches, best first:|No exact match\.)/.test(head)) {
    // V6: a search that widened itself lists the close ones under "Close, but …"
    const found = lines.filter((l) => l.startsWith('#'));
    const at = lines.findIndex((l) => /^Close, but /.test(l));
    const close = at < 0 ? 0 : lines.slice(at).filter((l) => l.startsWith('#')).length;
    return short(`${found.length} found${close ? ` (${close} close, not exact)` : ''}: ${namesOf(found)}`, 220);
  }
  if (/^No product matches/.test(head)) return 'no matches';
  if (/^NOTHING_IN_BUDGET/.test(head)) return short('nothing in budget; cheapest: ' + namesOf(lines.filter((l) => l.startsWith('#'))), 220);
  return short(head, 160);
}
const toolCalls = steps.map((s) => {
  const action = obj(obj(s).action);
  return { tool: str(action.tool), input: action.toolInput == null ? null : action.toolInput, result: resultOf(obj(s).observation) || null };
}).filter((t) => t.tool);
if (ran('Code: Reply Tags')) {
  const acts = obj(firstOf('Code: Reply Tags').actions);
  let done = ran('Postgres: Reply Actions') ? firstOf('Postgres: Reply Actions').done : null;
  if (typeof done === 'string') { try { done = JSON.parse(done); } catch (e) { done = null; } }
  const ok = !!done && typeof done === 'object';
  const d = obj(done);
  const photoOf = new Map(arr(d.photos).map((p) => [Number(obj(p).product_id), obj(obj(p).result)]));
  for (const p of arr(acts.photos)) {
    const r = photoOf.get(Number(obj(p).product_id));
    const said = !r ? (ok ? 'not done' : null)
      : r.status === 'already_sent' ? 'already sent before, not sent again'
        : r.status === 'queued' ? `${r.count || ''} photos sent`.trim()
          : short([r.status, r.reason].filter(Boolean).join(' '), 120);
    toolCalls.push({ tool: 'send_product_photos', input: { product_id: obj(p).product_id, ...(obj(p).force ? { again: true } : {}) }, result: said, tag: true });
  }
  for (const id of arr(acts.links)) {
    const r = obj(obj(d.links)[String(id)]);
    const said = r.url ? 'link added to the reply' : ok ? short([r.status || 'no link', r.reason].filter(Boolean).join(' '), 120) : null;
    toolCalls.push({ tool: 'get_product_link', input: { product_id: id }, result: said, tag: true });
  }
  const shownOk = new Set(arr(d.shown).map(Number));
  for (const id of arr(acts.shown)) {
    const said = !ok ? null : shownOk.has(Number(id)) ? 'price counted as told, product in focus' : 'not found';
    toolCalls.push({ tool: 'shown_product', input: { product_id: id }, result: said, tag: true });
  }
  for (const s of arr(acts.saves)) {
    toolCalls.push({ tool: 'update_customer_profile', input: s, result: ok ? (arr(d.errors).some((e) => obj(e).save) ? 'saved (one part failed)' : 'saved') : null, tag: true });
  }
}

const itemsOf = (names) => arr(names).flatMap((n) => (ran(n) ? allRuns(n) : []));
const sent = itemsOf(CONFIG.send_nodes);
const sentOk = sent.some((x) => !x.error);
const sendError = sent.find((x) => x.error);
const fallbackSent = itemsOf(CONFIG.fallback_nodes).some((x) => !x.error);
const dropped = !!CONFIG.drop_node && ran(CONFIG.drop_node);
const outcome = dropped ? 'dropped' : ran(CONFIG.logged_node) && sentOk ? 'sent' : 'failed';

const errText = (e) => str(typeof e === 'string' ? e : obj(e).message || JSON.stringify(e)).slice(0, 300);
let error = null;
if (outcome === 'failed') {
  if (finished && !fin.ok) error = str(fin.error) || 'the AI gave no reply';
  else if (sendError) error = 'Sending failed: ' + errText(sendError.error);
  else if (!finished) error = 'the turn stopped before the AI finished';
}

const models = {};
for (const c of agentCalls) if (c.model) models[c.model] = (models[c.model] || 0) + 1;
const model = Object.keys(models).sort((a, b) => models[b] - models[a])[0] || null;

const channel = CONFIG.channel === 'whatsapp' ? 'whatsapp'
  : str(src.channel || src.platform).toLowerCase() === 'instagram' ? 'instagram' : 'messenger';
const startedAt = src.received_at || named.received_at || null;
const finishedAt = new Date().toISOString();
const formatted = CONFIG.format_node ? firstOf(CONFIG.format_node) : {};
const count = Number(src.message_count_in_batch);

return [{
  json: {
    runs: [{
      execution_id: Number($execution.id),
      workflow_id: $workflow.id,
      channel,
      external_id: str(channel === 'whatsapp' ? src.wa_jid : src.psid || src.sender_id || src.jid || src.wa_jid) || null,
      customer_ref: src.customer_id != null ? String(src.customer_id) : null,
      customer_name: str(src.name || src.sender_name || named.push_name || named.sender_name) || null,
      started_at: startedAt || finishedAt,
      finished_at: finishedAt,
      duration_ms: startedAt ? Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt)) : null,
      outcome,
      fallback_sent: fallbackSent,
      messages_in: Number.isFinite(count) && count > 0 ? count : null,
      incoming_text: str(src.incoming_text) || null,
      reply_text: str(formatted.full_text || fin.output) || null,
      tools: steps.map((s) => str(obj(obj(s).action).tool)).concat(tagTools).filter(Boolean),
      tool_calls: toolCalls.slice(0, 60),
      calls,
      llm_calls: agentCalls.length,
      model,
      error,
    }],
  },
}];
