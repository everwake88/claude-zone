// =====================================================================
// EVERWAKE TRAVEL — Main · NODE: Read Intake
// What the database said about the message: does the agent answer it, how to
// show "typing…", and which files the dashboard should understand first.
// =====================================================================
// @include shared/basics.js
// @include shared/send.js

const r = row($input.first().json);
const norm = $('Normalize Inbound').first().json;
const ch = obj(r.channel), pf = obj(r.platform), ids = obj(r.ids);
const files = arr(norm.media).filter(f => ids[f.external_id]).map(f => ({ ...f, message_id: ids[f.external_id] }));
const agent = r.route === 'agent';
const typing = agent ? typingRequest(str(ch.provider), ch.config, str(r.reply_to), str(Object.keys(ids).pop())) : null;
return [{ json: {
  route: str(r.route) || 'bad_token', agent, started_at: new Date().toISOString(),
  agency_id: r.agency_id, conversation_id: r.conversation_id, message_id: r.message_id, reply_to: str(r.reply_to),
  channel: { id: ch.id, kind: str(ch.kind), provider: str(ch.provider), config: obj(ch.config) },
  typing, has_typing: !!typing,
  // a chat a person is answering gets its files understood too: they read the same inbox
  has_media: files.length > 0 && !!str(pf.dashboard_url),
  media_url: `${str(pf.dashboard_url).replace(/\/+$/, '')}/api/engine/media`, engine_secret: str(pf.engine_secret),
  media_body: { agency_id: r.agency_id, conversation_id: r.conversation_id, channel_id: ch.id, files },
  ping_url: `${str(pf.n8n_url).replace(/\/+$/, '')}/webhook/everwake-travel-outbox`, has_ping: !!str(pf.n8n_url)
} }];
