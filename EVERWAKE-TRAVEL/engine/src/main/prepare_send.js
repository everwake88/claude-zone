// =====================================================================
// EVERWAKE TRAVEL — Main · NODE: Prepare Send
// The reply as this customer's channel wants it. Instagram takes at most
// 1,000 characters a message, Messenger 2,000: longer replies go in parts,
// cut between paragraphs. The website chat and email need no call here.
// =====================================================================
// @include shared/basics.js
// @include shared/send.js

const text = str($('Check Reply').first().json.text);
const inn = $('Read Intake').first().json, ch = obj(inn.channel);
const max = ch.provider !== 'meta' ? 4000 : ch.kind === 'instagram' ? 950 : 1900;
const parts = [];
for (const para of text.split(/\n\n+/).flatMap(p => (p.length <= max ? [p] : p.split('\n').flatMap(l => l.match(new RegExp(`[\\s\\S]{1,${max}}(?=\\s|$)|[\\s\\S]{1,${max}}`, 'g')) || [])))) {
  const last = parts.length - 1;
  if (last >= 0 && parts[last].length + para.length + 2 <= max) parts[last] += '\n\n' + para; else parts.push(para);
}
return parts.map(p => {
  const r = sendRequest(ch.provider, ch.config, inn.reply_to, { kind: 'text', text: p });
  return { json: { call: !!r.url, url: r.url || '', headers: r.headers || {}, body: r.body || {}, error: r.error || null } };
});
