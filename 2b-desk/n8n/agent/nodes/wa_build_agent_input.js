// =====================================================================
// NODE: Code: Build Agent Input (WhatsApp)
// What the model reads this turn, laid out for OpenAI's prompt cache:
//   1. the chat so far, in blocks that read the same next turn (cached),
//   2. then what changes every turn: the customer's state, what we know
//      about them, and their new messages.
// NEW_MESSAGES holds everything the customer sent since Ziad's last reply:
// this burst, plus earlier messages whose reply was dropped (they wrote
// again before it went out) or failed, from the last 30 minutes.
// =====================================================================
const ctx = $json.ctx || {};
const burst = String($json.merged_text || '').trim();
const claimed = Math.max(1, Number($json.claimed_count) || 1);
const hist = Array.isArray(ctx.history) ? ctx.history.filter((h) => h && h.role) : [];

// Cairo wall-clock time ("2026-12-07 14:05") or an ISO time, in milliseconds.
function toMillis(at) {
  if (at == null || at === '') return NaN;
  const s = String(at).trim();
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(s)) return Date.parse(s);
  const m = s.match(/^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)(?::(\d\d))?/);
  if (!m) return NaN;
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  const cairo = new Date(asUtc).toLocaleString('en-US', { timeZone: 'Africa/Cairo', hourCycle: 'h23' });
  const back = Date.parse(cairo + ' UTC');
  return asUtc - (back - asUtc);
}
// A photo or voice note is stored as a marker; the model reads what it was.
const clean = (t) => String(t || '')
  .replace(/\[\[2BMEDIA:image:[^\]]*\]\]/g, '[Photo]')
  .replace(/\[\[2BMEDIA:audio:[^\]]*\]\]/g, '[Voice note]')
  .trim();

// The customer messages after Ziad's last reply: the newest `claimed` are this burst
// (already in NEW_MESSAGES); the ones before them were never answered.
let tail = 0;
while (tail < hist.length && hist[hist.length - 1 - tail].role === 'customer') tail++;
const trailing = hist.slice(hist.length - tail);
const notAnswered = trailing.slice(0, Math.max(0, trailing.length - claimed));
const recent = (h) => Date.now() - toMillis(h.at) < 30 * 60000;
const unanswered = notAnswered.filter(recent);
const earlier = hist.slice(0, hist.length - tail).concat(notAnswered.filter((h) => !recent(h)));
const incoming = unanswered.map((h) => clean(h.text)).filter(Boolean).concat(burst ? [burst] : []).join('\n');

// Minutes since the last message before this burst.
let mins;
if (earlier.length) {
  const t = toMillis(earlier[earlier.length - 1].at);
  if (!Number.isNaN(t)) mins = Math.max(0, (Date.now() - t) / 60000);
}
if (mins == null) {
  const m = Number(ctx.minutes_since_last_customer_msg);
  mins = earlier.length && Number.isFinite(m) ? m : 999999;
}

// When Ziad introduces himself.
const hasReplied = earlier.some((h) => h.role !== 'customer');
const greeting = /^[\s"'«(]*(السلام|سلام|صباح|مساء|اهل|أهل|هاي|هالو|هلو|مرحب|ازي|إزي|ازاي|إزاي|عامل ايه|عامل إيه|hi\b|hii|hello|hey|good\s*(morning|evening|afternoon))/i.test(incoming);
let introduce = false, intro_reason = '';
if (!hasReplied) { introduce = true; intro_reason = 'first contact'; }
else if (mins >= 1440) { introduce = true; intro_reason = 'returning after ' + Math.round(mins / 60) + ' hours'; }
else if (greeting && mins >= 120) { introduce = true; intro_reason = 'new greeting after ' + Math.round(mins / 60) + ' hours'; }

let gap_guidance;
if (!earlier.length) gap_guidance = 'first contact, no earlier conversation';
else if (mins < 120) gap_guidance = 'same session, continue mid-conversation';
else if (mins < 4320) gap_guidance = 'returning after ' + Math.round(mins / 60) + ' hours: show in half a line that you remember the last topic, then continue';
else gap_guidance = 'returning after ' + Math.round(mins / 1440) + ' days: one short line referencing the old topic; if they open something new, follow the new topic and reuse what you already know';

const p = ctx.profile || {};
const j = (v) => JSON.stringify(v == null ? null : v);
const list = (a) => (Array.isArray(a) && a.length ? a.join(', ') : 'unknown');
const budget = (ctx.budget_min || ctx.budget_max) ? (ctx.budget_min || '?') + ' - ' + (ctx.budget_max || '?') + ' EGP' : 'unknown';

// THE CHAT in blocks that read exactly the same next turn, so OpenAI's cache finds them:
// - a block ends just before a "checkpoint" message (about one in four, chosen by the
//   message itself, so it is the same on every turn);
// - while the chat is short it starts at its first message; once it is longer, it starts
//   at a "milestone" (about one message in sixteen) and keeps that start until the
//   milestone leaves the last 40 messages: the start moves only now and then (in tests,
//   about 4 turns in 5 read the earlier part of the chat from the cache);
// - the newest part (after the last checkpoint) is its own block and grows turn by turn.
const lineOf = (h) => '[' + h.at + '] ' + (h.role === 'customer' ? 'العميل' : 'زياد') + ': ' + clean(h.text);
const hash = (s) => { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return x >>> 0; };
const markOf = (h) => hash(String(h.at) + '|' + h.role + '|' + String(h.text));
const isCheckpoint = (h) => markOf(h) % 4 === 0;
const isMilestone = (h) => markOf(h) % 16 === 0;
let shown = earlier;
if (earlier.length >= 20) {
  const milestone = earlier.findIndex((h, i) => i > 0 && isMilestone(h));
  const checkpoint = earlier.findIndex((h, i) => i >= earlier.length - 22 && isCheckpoint(h));
  shown = milestone > 0 && earlier.length - milestone >= 14 ? earlier.slice(milestone)
    : checkpoint >= 0 ? earlier.slice(checkpoint) : earlier.slice(-18);
}
const blocks = [[]];
shown.forEach((h, i) => { if (i > 0 && isCheckpoint(h)) blocks.push([]); blocks[blocks.length - 1].push(lineOf(h)); });
const HEAD = '<CONVERSATION_HISTORY>';
const chat_blocks = shown.length
  ? blocks.map((lines, i) => (i === 0 ? HEAD + '\n' : '') + lines.join('\n'))
  : [HEAD + '\n(no earlier messages)'];
const history_text = shown.length ? shown.map(lineOf).join('\n') : '(no earlier messages)';

const agent_rest = [
  '</CONVERSATION_HISTORY>',
  '',
  '<CUSTOMER_STATE>',
  'introduce: ' + (introduce ? 'yes (' + intro_reason + ')' : 'no'),
  'gap_guidance: ' + gap_guidance,
  'stage: ' + (ctx.stage || 'unknown'),
  'product_in_focus: ' + (ctx.current_product_name ? ctx.current_product_name + ' (id ' + ctx.current_product_id + ')' : 'none'),
  'category: ' + (ctx.current_category || 'unknown'),
  '</CUSTOMER_STATE>',
  '',
  '<KNOWN_ABOUT_CUSTOMER note="memory from earlier messages; use it naturally, it may have changed, it is not a search filter">',
  'name: ' + (ctx.name || 'unknown'),
  'budget: ' + budget,
  'uses: ' + list(ctx.use_cases),
  'priorities: ' + list(ctx.priorities),
  'facts: ' + j(p.facts || {}),
  'did_not_like: ' + j(p.rejected_products || []),
  'products_already_discussed_and_what_was_shared: ' + j(ctx.discussed_products || []),
  'questions_already_asked: ' + j(p.asked_questions || []),
  'openers_already_used: ' + j(p.used_openers || []),
  '</KNOWN_ABOUT_CUSTOMER>',
  '',
  '<NEW_MESSAGES>',
  incoming,
  '</NEW_MESSAGES>',
  '',
  introduce
    ? 'Reply to the new messages as زياد. This message opens the conversation: greet them back and introduce yourself as زياد from 2B in this reply.'
    : 'Reply to the new messages as زياد.',
].join('\n');
const agent_prompt = chat_blocks.join('\n') + '\n' + agent_rest;

return { json: {
  customer_id: ctx.customer_id,
  wa_jid: ctx.wa_jid,
  phone: String(ctx.wa_jid || '').endsWith('@lid') ? String(ctx.wa_jid) : String(ctx.wa_jid || '').split('@')[0],
  batch_id: $json.batch_id,
  max_buffer_id: $json.max_buffer_id,
  name: ctx.name,
  stage: ctx.stage,
  current_category: ctx.current_category,
  current_product_id: ctx.current_product_id,
  current_product_name: ctx.current_product_name,
  budget_min: ctx.budget_min,
  budget_max: ctx.budget_max,
  use_cases: ctx.use_cases || [],
  priorities: ctx.priorities || [],
  profile: p,
  discussed_products: ctx.discussed_products || [],
  minutes_since_last_message: Math.round(mins),
  introduce,
  intro_reason,
  gap_guidance,
  history_text,
  chat_blocks,
  agent_rest,
  agent_prompt,
  incoming_text: incoming,
  unanswered_count: unanswered.length,
  message_count_in_batch: claimed + unanswered.length,
  received_at: (() => { try { return $('Code: Normalize Inbound').first().json.received_at || null; } catch (e) { return null; } })(),
} };
