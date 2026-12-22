// ---- one message, as each provider wants it -------------------------------------------------------
// The only place that knows how to send: Main (the agent's reply) and the Outbox (everything else)
// both build their HTTP request here. Returns { url, headers, body } or { skip } when nothing is called:
// the website chat reads the database, and email goes out through the SMTP node.
const GRAPH = 'https://graph.facebook.com/v23.0';
function sendRequest(provider, config, to, m) {
  const c = obj(config), json = { 'content-type': 'application/json' };
  const kind = m.kind === 'image' || m.kind === 'document' ? m.kind : 'text';
  if (provider === 'evolution') {
    const base = str(c.base_url).replace(/\/+$/, ''), inst = encodeURIComponent(str(c.instance));
    if (!base || !inst) return { error: 'the WhatsApp connection is not filled in (Settings → Channels)' };
    const headers = { ...json, apikey: str(c.api_key) };
    if (kind === 'text') return { url: `${base}/message/sendText/${inst}`, headers, body: { number: to, text: m.text, delay: 600, linkPreview: true } };
    return { url: `${base}/message/sendMedia/${inst}`, headers,
             body: { number: to, mediatype: kind, media: m.media_url, ...(m.text ? { caption: m.text } : {}), ...(kind === 'document' ? { fileName: m.file_name || 'document.pdf' } : {}) } };
  }
  if (provider === 'cloud') {
    if (!str(c.phone_number_id) || !str(c.token)) return { error: 'the WhatsApp Cloud API is not filled in (Settings → Channels)' };
    const headers = { ...json, authorization: `Bearer ${str(c.token)}` }, url = `${GRAPH}/${str(c.phone_number_id)}/messages`;
    const body = { messaging_product: 'whatsapp', recipient_type: 'individual', to };
    // outside the 24 hours: the approved template, with the message as its one variable
    if (m.template) {
      const t = obj(m.template);
      return { url, headers, body: { ...body, type: 'template', template: { name: str(t.name), language: { code: str(t.language) || 'ar' },
        ...(t.no_variables ? {} : { components: [{ type: 'body', parameters: [{ type: 'text', text: str(m.text).replace(/\s*\n\s*/g, ' · ').slice(0, 900) }] }] }) } } };
    }
    if (kind === 'image') return { url, headers, body: { ...body, type: 'image', image: { link: m.media_url, ...(m.text ? { caption: m.text } : {}) } } };
    if (kind === 'document') return { url, headers, body: { ...body, type: 'document', document: { link: m.media_url, filename: m.file_name || 'document.pdf', ...(m.text ? { caption: m.text } : {}) } } };
    return { url, headers, body: { ...body, type: 'text', text: { body: m.text, preview_url: true } } };
  }
  if (provider === 'meta') {
    if (!str(c.token)) return { error: 'the Instagram / Messenger connection is not filled in (Settings → Channels)' };
    const headers = { ...json, authorization: `Bearer ${str(c.token)}` };
    const message = kind === 'image' ? { attachment: { type: 'image', payload: { url: m.media_url } } }
      : kind === 'document' ? { text: [m.text, m.media_url].filter(Boolean).join('\n') } : { text: m.text };
    return { url: `${GRAPH}/me/messages`, headers, body: { recipient: { id: to }, messaging_type: 'RESPONSE', message } };
  }
  return { skip: provider || 'none' };
}
// "typing…" while the agent thinks. Never waited for
function typingRequest(provider, config, to, externalId) {
  const c = obj(config), json = { 'content-type': 'application/json' };
  if (provider === 'evolution' && c.base_url) return { url: `${str(c.base_url).replace(/\/+$/, '')}/chat/sendPresence/${encodeURIComponent(str(c.instance))}`, headers: { ...json, apikey: str(c.api_key) }, body: { number: to, delay: 30000, presence: 'composing' } };
  if (provider === 'cloud' && c.phone_number_id) return { url: `${GRAPH}/${str(c.phone_number_id)}/messages`, headers: { ...json, authorization: `Bearer ${str(c.token)}` }, body: { messaging_product: 'whatsapp', status: 'read', message_id: externalId, typing_indicator: { type: 'text' } } };
  if (provider === 'meta' && c.token) return { url: `${GRAPH}/me/messages`, headers: { ...json, authorization: `Bearer ${str(c.token)}` }, body: { recipient: { id: to }, sender_action: 'typing_on' } };
  return null;
}
// the id the provider gave the message, and whether it took it
function sendResult(res) {
  const r = obj(res), body = obj(r.body !== undefined ? r.body : r), status = num(r.statusCode, r.error ? 0 : 200);
  const id = str(obj(body.key).id || obj(arr(body.messages)[0]).id || body.message_id) || null;
  const why = obj(body.error).message || obj(body.response).message || body.message || (r.error ? obj(r.error).message || r.error : '');
  const ok = status >= 200 && status < 300 && !r.error;
  return { ok, external_id: id, error: ok ? null : `not sent (${status || 'no answer'})${why ? ': ' + str(typeof why === 'string' ? why : JSON.stringify(why)).slice(0, 200) : ''}` };
}
