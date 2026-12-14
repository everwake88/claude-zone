// =====================================================================
// NODE: Code: Normalize Inbound (WhatsApp, from Evolution's webhook)
// One customer message: who sent it, its text, a photo or voice note, and
// (V9.1) the message they swiped to reply to.
// A reply to a message (WhatsApp "reply") carries the quoted message: its id,
// who wrote it and its text or caption. It is kept with the customer's text as
//   [[2BQUOTE:<id>:<ours|theirs|unknown>:<image|text|...>:<its text>]]
// so the agent reads which message they mean (Code: Build Agent Input) and the
// product of a quoted photo we sent is found by its id (agent.fn_quoted_products).
// quote_line is what the desk shows above their text ("↩ «…»").
// =====================================================================
const b = $json.body || $json;
const d = b.data || {};
const key = d.key || {};

// WhatsApp now hides some numbers behind a private id ("...@lid").
// Evolution also sends the real number next to it; use that when present.
const rawJid = String(key.remoteJid || '');
const altJid = [key.remoteJidAlt, key.senderPn, key.participantPn, d.remoteJidAlt, d.senderPn]
  .map(x => String(x || '')).find(x => x.endsWith('@s.whatsapp.net')) || '';
const jid = rawJid.endsWith('@lid') && altJid ? altJid : rawJid;
const isGroup = jid.endsWith('@g.us');
const isBroadcast = jid.includes('status@broadcast') || jid.endsWith('@broadcast');
const fromMe = key.fromMe === true;
const event = String(b.event || '').toLowerCase().replace('_', '.');

const unwrap = (msg) => {
  let x = msg || {};
  for (let depth = 0; depth < 4; depth++) {
    const inner = (x.ephemeralMessage || x.viewOnceMessage || x.viewOnceMessageV2 || x.viewOnceMessageV2Extension)?.message;
    if (!inner) break;
    x = inner;
  }
  return x;
};
const m = unwrap(d.message);
const text = (
  m.conversation ||
  (m.extendedTextMessage && m.extendedTextMessage.text) ||
  (m.imageMessage && m.imageMessage.caption) ||
  (m.videoMessage && m.videoMessage.caption) ||
  (m.documentMessage && m.documentMessage.caption) ||
  (m.buttonsResponseMessage && m.buttonsResponseMessage.selectedDisplayText) ||
  (m.listResponseMessage && m.listResponseMessage.title) ||
  ''
).toString().trim();

const hasAudio = !!(m.audioMessage || m.pttMessage);
const hasImage = !!m.imageMessage;
const phone = jid.endsWith('@lid') ? jid : jid.split('@')[0].replace(/\D/g, '');

// The message they swiped to reply to: Evolution puts it next to the message
// (data.contextInfo) and WhatsApp inside it (<type>.contextInfo).
const QUOTING = ['extendedTextMessage', 'imageMessage', 'videoMessage', 'audioMessage', 'pttMessage', 'documentMessage',
  'stickerMessage', 'buttonsResponseMessage', 'listResponseMessage', 'templateButtonReplyMessage'];
const qctx = [d.contextInfo, ...QUOTING.map((t) => m[t] && m[t].contextInfo)].find((c) => c && c.quotedMessage) || null;
let quote_marker = '';
let quote_line = '';
if (qctx) {
  const q = unwrap(qctx.quotedMessage);
  const kind = q.imageMessage ? 'image' : q.videoMessage ? 'video' : (q.audioMessage || q.pttMessage) ? 'audio'
    : q.documentMessage ? 'document' : q.stickerMessage ? 'sticker' : 'text';
  const said = String(q.conversation || (q.extendedTextMessage && q.extendedTextMessage.text)
    || (q.imageMessage && q.imageMessage.caption) || (q.videoMessage && q.videoMessage.caption)
    || (q.documentMessage && (q.documentMessage.caption || q.documentMessage.fileName))
    || (q.buttonsMessage && q.buttonsMessage.contentText) || '')
    .replace(/[\[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400);
  // who wrote it: the customer (their own number or private id), or us
  const by = String(qctx.participant || '');
  const from = !by ? 'unknown' : [rawJid, jid, altJid].filter(Boolean).includes(by) ? 'theirs' : 'ours';
  const id = String(qctx.stanzaId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
  quote_marker = '[[2BQUOTE:' + id + ':' + from + ':' + kind + ':' + said + ']] ';
  const label = { image: 'photo', video: 'video', audio: 'voice note', document: 'file', sticker: 'sticker', text: 'message' }[kind];
  quote_line = '↩ ' + (said ? '«' + said.slice(0, 120) + (said.length > 120 ? '…' : '') + '»' : '[' + label + ']') + '\n';
}

const should = event === 'messages.upsert' && !fromMe && !isGroup && !isBroadcast
               && jid.length > 5 && (text.length > 0 || ((hasImage || hasAudio) && !!key.id));

return { json: {
  should_process: should,
  skip_reason: !should ? (fromMe ? 'from_me' : isGroup ? 'group' : isBroadcast ? 'broadcast'
                : hasAudio ? 'audio_unsupported' : text ? 'other' : 'empty_text') : null,
  wa_jid: jid, phone,
  push_name: (d.pushName || '').toString().slice(0, 80),
  wa_message_id: key.id || null,
  text: text.slice(0,2000) || (hasImage ? '[Photo]' : '[Voice note]'),
  quote_line,
  buffer_text: quote_marker
    + ((hasImage || hasAudio) && key.id ? '[[2BMEDIA:' + (hasImage ? 'image' : 'audio') + ':' + encodeURIComponent(String(key.id)).replace(/\]/g,'%5D') + ']] ' : '')
    + text.slice(0,2000).replace(/\[\[2B(MEDIA|QUOTE):/gi,'[media:'),
  inline_media: m.base64 || d.base64 || d.message?.base64 || '',
  mime: (m.imageMessage || m.audioMessage || m.pttMessage || {}).mimetype || '',
  msg_type: hasImage ? 'image' : hasAudio ? 'audio' : 'text',
  instance: b.instance || null,
  received_at: new Date().toISOString()
}};
