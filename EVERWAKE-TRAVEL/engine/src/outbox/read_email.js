// =====================================================================
// EVERWAKE TRAVEL — Email In · NODE: Read Email
// Each new email as the agent's webhook expects it. Newsletters, bounces
// and automatic replies are left alone: answering one starts a loop.
// =====================================================================
// @include shared/basics.js

return $input.all().map(i => i.json).map(m => {
  const from = str(typeof m.from === 'object' && m.from ? obj(arr(obj(m.from).value)[0]).address : m.from);
  const address = (from.match(/[^\s<>"]+@[^\s<>"]+/) || [''])[0].toLowerCase();
  const name = str(typeof m.from === 'object' && m.from ? obj(arr(obj(m.from).value)[0]).name : from.replace(/<.*>/, '').replace(/"/g, ''));
  const headers = JSON.stringify(m.headers || m.metadata || {}).toLowerCase();
  const automatic = /no-?reply|do-?not-?reply|mailer-daemon|postmaster|notifications?@/.test(address) || /auto-submitted"?:\s*"?auto|list-unsubscribe|precedence"?:\s*"?(bulk|junk)/.test(headers);
  const text = str(m.textPlain || m.text) || str(m.textHtml || m.html).replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').trim();
  return { automatic, json: { provider: 'email', from: address, name: name.includes('@') ? '' : name, subject: str(m.subject).replace(/^((re|fwd?|رد)\s*:\s*)+/i, ''), text: text.slice(0, 8000), message_id: str(obj(m.metadata)['message-id'] || m.messageId || m.uid) || `${address}-${str(m.date)}` } };
}).filter(x => !x.automatic && x.json.from && x.json.text).map(x => ({ json: x.json }));
