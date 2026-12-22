// =====================================================================
// EVERWAKE TRAVEL — Outbox · NODE: Record Results
// Sent, or why not: the database tries again (three times) or tells the team.
// Each result is matched with its message by position.
// =====================================================================
// @include shared/basics.js
// @include shared/send.js

const res = $input.all().map(i => i.json);
const asked = "__ASKED__";
return [{ json: { b64_results: b64(asked.map((m, i) => {
  if (m.error) return { id: m.id, ok: false, error: m.error, final: true };
  if (!m.call && !m.email) return { id: m.id, ok: true };                        // the website chat: it is in the database already
  if (m.email) { const e = obj(res[i]).error; return { id: m.id, ok: !e, external_id: str(obj(res[i]).messageId) || null, error: e ? str(obj(e).message || e).slice(0, 200) : null }; }
  return { id: m.id, ...sendResult(res[i]) };
})) } }];
