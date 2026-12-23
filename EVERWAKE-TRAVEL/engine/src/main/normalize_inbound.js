// =====================================================================
// EVERWAKE TRAVEL — Main · NODE: Normalize Inbound
// Any channel → one flat shape for travel.intake:
//   Evolution API (WhatsApp)      event messages.upsert
//   WhatsApp Cloud API            entry[].changes[].value.messages[]
//   Instagram and Messenger       entry[].messaging[]
//   the website chat, email, and "wake" (the team answered a question)
//                                 the dashboard's own JSON: { provider, … }
// Which agency it is for comes only from ?token= in the webhook's address.
// A voice note, picture or file keeps its place as "[voice note]" and is
// understood by the dashboard before the agent answers. Reactions, edits,
// deletes, receipts and groups are ignored.
// =====================================================================
// @include shared/basics.js

const payload = $input.first().json;
const body = obj(payload.body && typeof payload.body === 'object' ? payload.body : payload);
const token = str(obj(payload.query).token) || str(body.token);
const MARK = { voice: '[voice note]', image: '[photo]', video: '[video]', document: '[file]', sticker: '[sticker]', location: '[location pin]', contact: '[contact card]' };
const digits = (j) => str(j).replace(/@.*$/, '').replace(/:\d+$/, '').replace(/\D/g, '');
const out = [];      // what travel.intake receives
const media = [];    // files to understand, by the message's own id
const add = (m, file) => {
  if (!m.thread_key || !m.external_id || !m.text) return;
  out.push({ token, ...m });
  if (file && !m.from_me) media.push({ external_id: m.external_id, caption: str(file.caption), kind: m.kind, mime: str(file.mime).split(';')[0].trim(), file_name: str(file.name), media_id: str(file.id), url: str(file.url), seconds: num(file.seconds) || null });
};
const pin = (lat, lng, name) => (lat && lng ? `[location pin: ${[str(name), `${lat}, ${lng}`].filter(Boolean).join(' — ')}]` : MARK.location);

function evolution() {
  const event = str(body.event).toLowerCase();
  if (event && !/messages[._]upsert|send[._]message/.test(event)) return;
  for (const data of (Array.isArray(body.data) ? body.data : [obj(body.data)])) {
    const key = obj(data.key), message = obj(obj(data.message).ephemeralMessage).message || obj(data.message);
    const type = Object.keys(message).filter(k => !['messageContextInfo', 'base64', 'senderKeyDistributionMessage'].includes(k))[0] || str(data.messageType);
    const jid = str(key.remoteJid);
    if (['reactionMessage', 'protocolMessage', 'editedMessage', 'pollUpdateMessage', ''].includes(type) || /@g\.us|@broadcast|@newsletter/.test(jid)) continue;
    const inner = obj(message[type]);
    const jids = [key.remoteJid, key.remoteJidAlt, key.senderPn, data.senderPn].filter(Boolean).map(String);
    const phone = digits(jids.find(j => /@(s\.whatsapp\.net|c\.us)$/.test(j)) || '');
    const lid = jids.find(j => /@lid$/.test(j)) || '';
    const kind = { conversation: 'text', extendedTextMessage: 'text', audioMessage: 'voice', pttMessage: 'voice', imageMessage: 'image', videoMessage: 'video', documentMessage: 'document',
                   documentWithCaptionMessage: 'document', stickerMessage: 'sticker', locationMessage: 'location', contactMessage: 'contact' }[type] || 'text';
    const doc = type === 'documentWithCaptionMessage' ? obj(obj(inner.message).documentMessage) : inner;
    const said = str(message.conversation || inner.text || doc.caption || inner.selectedDisplayText || inner.title);
    const text = kind === 'location' ? pin(inner.degreesLatitude, inner.degreesLongitude, inner.name)
      : kind === 'contact' ? `[contact card: ${str(inner.displayName)} ${digits((str(inner.vcard).match(/waid=(\d+)/) || [])[1] || (str(inner.vcard).match(/TEL[^:]*:([+\d ]+)/) || [])[1])}]`.replace(/\s+\]/, ']')
      : said || MARK[kind] || '';
    const quoted = obj(obj(inner.contextInfo).quotedMessage);
    const fromMe = key.fromMe === true || /send[._]message/.test(event);
    add({ provider: 'evolution', external_key: str(body.instance), thread_key: phone || digits(lid) || digits(jid), reply_to: phone || lid || digits(jid),
          identities: [phone && { kind: 'phone', value: phone }, lid && { kind: 'wa_lid', value: lid }].filter(Boolean),
          name: fromMe ? null : str(data.pushName) || null, text, kind, external_id: str(key.id), from_me: fromMe,
          about: str(quoted.conversation || obj(quoted.extendedTextMessage).text || obj(quoted.imageMessage).caption).slice(0, 200) || null },
        ['voice', 'image', 'document'].includes(kind) ? { mime: doc.mimetype, name: doc.fileName, seconds: inner.seconds, caption: said } : null);
  }
}

function cloud(value) {
  const names = Object.fromEntries(arr(value.contacts).map(c => [str(c.wa_id), str(obj(c.profile).name)]));
  for (const m of arr(value.messages)) {
    const from = digits(m.from), t = str(m.type), inner = obj(m[t]);
    if (!from || ['reaction', 'system', 'unsupported', 'ephemeral'].includes(t)) continue;
    const kind = { audio: 'voice', voice: 'voice', image: 'image', video: 'video', document: 'document', sticker: 'sticker', location: 'location', contacts: 'contact' }[t] || 'text';
    const said = str(obj(m.text).body || inner.caption || obj(inner.button_reply).title || obj(inner.list_reply).title || inner.text);
    const card = obj(arr(m.contacts)[0]);
    const text = kind === 'location' ? pin(inner.latitude, inner.longitude, inner.name)
      : kind === 'contact' ? `[contact card: ${str(obj(card.name).formatted_name)} ${str(obj(arr(card.phones)[0]).phone)}]` : said || MARK[kind] || '';
    add({ provider: 'cloud', external_key: str(obj(value.metadata).phone_number_id), thread_key: from, reply_to: from, identities: [{ kind: 'phone', value: from }], name: names[from] || null, text, kind, external_id: str(m.id), from_me: false },
        ['voice', 'image', 'document'].includes(kind) ? { mime: inner.mime_type, name: inner.filename, id: inner.id, caption: said } : null);
  }
}

function meta(entry, object) {
  const ident = object === 'instagram' ? 'instagram' : 'messenger';
  for (const e of arr(entry.messaging)) {
    const m = obj(e.message), mine = m.is_echo === true, who = str(mine ? obj(e.recipient).id : obj(e.sender).id);
    if (!who || !e.message || m.is_deleted) continue;
    const a = obj(arr(m.attachments)[0]), kind = { audio: 'voice', image: 'image', video: 'video', file: 'document' }[a.type] || 'text';
    add({ provider: 'meta', external_key: str(entry.id), thread_key: who, reply_to: who, identities: [{ kind: ident, value: who }], name: null, text: str(m.text) || MARK[kind] || '', kind, external_id: str(m.mid), from_me: mine },
        ['voice', 'image', 'document'].includes(kind) ? { url: obj(a.payload).url, caption: str(m.text) } : null);
  }
}

if (body.provider === 'wake') {
  if (body.conversation_id) out.push({ token, provider: 'wake', conversation_id: str(body.conversation_id), external_id: 'wake' });
} else if (body.provider === 'web') {
  // a picture or a PDF was already received (and encrypted) by the dashboard: only its number travels
  const v = str(body.visitor), kind = str(body.kind) || 'text';
  add({ provider: 'web', thread_key: v, reply_to: v, identities: [{ kind: 'web', value: v }], name: str(body.name) || null, lang: str(body.lang) || null, text: str(body.text) || MARK[kind] || '', kind, external_id: str(body.message_id), from_me: false },
      body.file_id ? { id: body.file_id, name: body.file_name, mime: body.mime, caption: body.text } : null);
} else if (body.provider === 'email') {
  const from = str(body.from).toLowerCase();
  // only what they wrote now: the quoted thread below it is already in the chat
  const said = str(body.text).split(/\n\s*(?:On .{5,120} wrote:|في .{5,120} كتب|From: |-----Original Message-----|_{10,})/)[0].replace(/^>.*$/gm, '').trim();
  add({ provider: 'email', thread_key: from, reply_to: from, identities: [{ kind: 'email', value: from }], name: str(body.name) || null, text: [str(body.subject) && `[subject: ${str(body.subject)}]`, said].filter(Boolean).join('\n'), kind: 'text', external_id: str(body.message_id), from_me: false });
} else if (Array.isArray(body.entry)) {
  for (const en of body.entry) {
    if (body.object === 'whatsapp_business_account') for (const ch of arr(obj(en).changes)) cloud(obj(obj(ch).value));
    else meta(obj(en), str(body.object));
  }
} else evolution();

return [{ json: { ignorable: out.length === 0, media, b64_intake: b64(out) } }];
