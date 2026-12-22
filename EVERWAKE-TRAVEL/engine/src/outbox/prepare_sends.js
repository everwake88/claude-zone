// =====================================================================
// EVERWAKE TRAVEL — Outbox · NODE: Prepare Sends
// Every message due now, each with the exact call its channel needs.
// =====================================================================
// @include shared/basics.js
// @include shared/send.js

return $input.all().map(i => row(i.json)).filter(m => m.id).map(m => {
  const email = m.provider === 'smtp';
  const r = email ? {} : sendRequest(str(m.provider), m.config, str(m.to), m);
  return { json: { id: m.id, email, call: !!r.url, url: r.url || '', headers: r.headers || {}, body: r.body || {}, error: r.error || null,
    to: str(m.to), subject: str(m.subject) || `${str(m.from_name)}`, text: str(m.text) + (email && m.media_url ? `\n\n${m.file_name || ''} ${m.media_url}` : ''), from_name: str(m.from_name), reply_to: str(m.reply_to) } };
});
