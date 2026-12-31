// =====================================================================
// EVERWAKE TRAVEL — Main · NODE: Record Reply
// What went out, whether the provider took it, what it used and cost.
// =====================================================================
// @include shared/basics.js
// @include shared/send.js

const chk = $('Check Reply').first().json, inn = $('Read Intake').first().json;
const items = $input.all().map(i => i.json);
const sent = items.map(i => (i.call === false ? { ok: !i.error, external_id: null, error: i.error } : sendResult(i)));
const bad = sent.find(s => !s.ok);
return [{ json: { b64_log: b64({
  conversation_id: inn.conversation_id, upto_message_id: inn.message_id, text: chk.text, external_id: sent[0] ? sent[0].external_id : null,
  error: [bad && bad.error, chk.error].filter(Boolean).join(' · ') || null, fallback: chk.fallback === true,
  tools: chk.tools, rounds: chk.rounds, violations: chk.violations, repaired: chk.repaired, ai: chk.ai,
  ms: Math.max(0, Date.now() - new Date(inn.started_at).getTime()) || null
}) } }];
