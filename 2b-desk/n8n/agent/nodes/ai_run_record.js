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
      calls,
      llm_calls: agentCalls.length,
      model,
      error,
    }],
  },
}];
