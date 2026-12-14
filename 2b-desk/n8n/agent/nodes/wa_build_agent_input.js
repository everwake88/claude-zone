// =====================================================================
// NODE: Code: Build Agent Input (WhatsApp)
// What the model reads this turn, laid out for OpenAI's prompt cache:
//   1. the chat so far, in blocks that read the same next turn (cached),
//   2. then what changes every turn: the customer's state, what we know
//      about them, and their new messages.
// NEW_MESSAGES holds everything the customer sent since Ziad's last reply:
// this burst, plus earlier messages whose reply was dropped (they wrote
// again before it went out) or failed, from the last 30 minutes.
// Also decided here: how hard the model thinks this turn (effort), and
// whether a ❤️ on their message answers it (react: no AI call at all).
// V9.1: a message they swiped to reply to reads "[replying to your photo «…» — it is
// about #ID name]" before their words; the product comes from
// agent.fn_quoted_products (Postgres: Load Context), for this turn's messages.
// =====================================================================
const ctx = $json.ctx || {};
const QUOTE = /\[\[2BQUOTE:([A-Za-z0-9_-]*):(ours|theirs|unknown):([a-z]+):([^\]]*)\]\]\s*/g;
const QUOTED_KIND = { image: 'photo', video: 'video', audio: 'voice note', document: 'file', sticker: 'sticker', text: 'message' };
const quotedProducts = Array.isArray($json.quoted) ? $json.quoted : [];
const quotes = (t, resolve) => {
  let n = 0;
  return String(t || '').replace(QUOTE, (all, id, from, kind, said) => {
    n += 1;
    const prods = resolve ? quotedProducts.filter((q) => q && Number(q.n) === n && q.product_id != null) : [];
    const ours = from === 'ours' || prods.some((q) => q.how === 'photo');
    const whose = ours ? 'your ' : from === 'theirs' ? 'their own ' : 'an earlier ';
    const s = String(said || '').trim();
    const text = s ? ' «' + (s.length > 140 ? s.slice(0, 140) + '…' : s) + '»' : '';
    const about = prods.length
      ? ' — it is about ' + prods.map((q) => '#' + q.product_id + ' ' + String(q.name || '').trim()).join(', ')
        + (prods.some((q) => q.how === 'last_photos') ? ' (probably: the last product whose photos you sent)' : '')
      : '';
    return '[replying to ' + whose + (QUOTED_KIND[kind] || 'message') + text + about + '] ';
  });
};
const burst = quotes(String($json.merged_text || '').trim(), true).trim();
const claimed = Math.max(1, Number($json.claimed_count) || 1);
const hist = Array.isArray(ctx.history) ? ctx.history.filter((h) => h && h.role) : [];

// A photo or voice note is stored as a marker; the model reads what it was.
const clean = (t) => quotes(t, false)
  .replace(/\[\[2BMEDIA:image:[^\]]*\]\]/g, '[Photo]')
  .replace(/\[\[2BMEDIA:audio:[^\]]*\]\]/g, '[Voice note]')
  .replace(/\[\[2BREACT:([^\]]*)\]\]/g, '[reacted $1 to the message]')
  .trim();

const { earlier, unanswered } = splitHistory(hist, claimed);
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

// THE CHAT in blocks that read the same next turn (see chatBlocks).
const lineOf = (h) => '[' + h.at + '] ' + (h.role === 'customer' ? 'العميل' : 'زياد') + ': ' + clean(h.text);
// (fewer than 40 messages loaded: the whole chat is here, so its start never moves)
const { chat_blocks, history_text } = chatBlocks(earlier, lineOf, '<CONVERSATION_HISTORY>', hist.length < 40);

// How hard the model thinks this turn.
const { effort, why: effort_reason } = turnEffort(incoming, { stage: ctx.stage });

// ❤️ instead of a reply: the new messages only thank or acknowledge Ziad's last message,
// and that message asked nothing (a "تمام" after a question is an answer, not a thank-you).
const ACK = new Set(('شكرا شكراً شكرًا شكرن جزيلا جزيلاً متشكر متشكرة متشكرين مشكور مشكورة تسلم تسلمي تسلموا ايدك إيدك '
  + 'الله يسلمك يسلم ربنا يخليك يخليكي حبيبي ميرسي ليك ليكي لحضرتك اوي أوي خالص كتير تمام كده ماشي اوك أوك اوكي أوكي '
  + 'يا زياد باشا فندم افندم أفندم ريس غالي merci thanks thank you thx tnx ty ok okay okey k').split(' '));
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu;
const ackOnly = (t) => {
  const s = String(t || '').trim();
  if (!s || /[?؟]/.test(s) || /\[\[2BMEDIA|\[(Photo|Voice note)/.test(s)) return false;
  const words = s.replace(EMOJI, ' ').replace(/[.!،,…:;"'()«»\-_~]+/g, ' ').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return s.replace(EMOJI, '').trim() === '';
  return words.every((w) => ACK.has(w) || (w.length > 2 && w[0] === 'و' && ACK.has(w.slice(1))));
};
const lastEarlier = earlier[earlier.length - 1];
const inbound = (() => { try { return $('Code: Normalize Inbound').first().json; } catch (e) { return {}; } })();
const hookKey = (() => { try { const w = $('Webhook').first().json; return ((w.body || w).data || {}).key || {}; } catch (e) { return {}; } })();
const react_key = inbound.wa_message_id
  ? { remoteJid: String(hookKey.remoteJid || ctx.wa_jid || ''), fromMe: false, id: String(inbound.wa_message_id) }
  : null;
const react = !!react_key && !unanswered.length && !!lastEarlier && lastEarlier.role !== 'customer'
  && !/[?؟]/.test(String(lastEarlier.text || '')) && ackOnly(burst);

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
  ...focusBlock($json.focus_card),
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
    ? 'Reply to the new messages as زياد. This message opens the conversation: greet them back and introduce yourself as زياد from '
      + ((typeof CONFIG !== 'undefined' && CONFIG && CONFIG.brand) || '2B') + ' in this reply.'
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
  effort,
  effort_reason,
  react,
  react_key,
  unanswered_count: unanswered.length,
  message_count_in_batch: claimed + unanswered.length,
  received_at: inbound.received_at || null,
} };
