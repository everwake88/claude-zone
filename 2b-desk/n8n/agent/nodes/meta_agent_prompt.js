// =====================================================================
// NODE: Code: Agent Prompt (Meta, FB + IG)
// What the model reads this turn, laid out for OpenAI's prompt cache like
// WhatsApp: the chat so far comes first, in blocks that read the same next
// turn; then what changes every turn (the post, the channel, the customer's
// state and their new message: your template, minus the chat history).
// Also decided here: how hard the model thinks this turn (effort).
// =====================================================================
// AGENT_TEMPLATE (filled in by the build): your prompt template without its
// CONVERSATION_HISTORY section.
const B = $('Code: Build Agent Input').first().json;
const L = (() => { try { return $('Postgres: Load Context').first().json; } catch (e) { return {}; } })();
const ctx = L.ctx || {};
const hist = Array.isArray(ctx.history) ? ctx.history.filter((h) => h && h.role) : [];
const claimed = Math.max(1, Number(B.message_count_in_batch) || 1);

// The earlier chat: everything before this burst (the burst is NEW_CUSTOMER_MESSAGE).
let tail = 0;
while (tail < hist.length && hist[hist.length - 1 - tail].role === 'customer') tail++;
const earlier = hist.slice(0, hist.length - Math.min(tail, claimed));
const lineOf = (h) => '[' + h.at + '] ' + (h.role === 'customer' ? 'العميل' : 'زياد') + ': ' + String(h.text || '').trim();
const { chat_blocks, history_text } = chatBlocks(earlier, lineOf, '<CONVERSATION_HISTORY>', hist.length < 40);

// The first private reply after a comment is the lead: it always gets full effort.
const { effort, why: effort_reason } = turnEffort(B.incoming_text,
  { stage: B.stage, force: B.kind === 'comment' ? 'first private reply after a comment' : null });

const agent_rest = ['</CONVERSATION_HISTORY>', '',
  ...(B.kind === 'comment' && !(typeof CONFIG !== 'undefined' && CONFIG && CONFIG.focus_on_comment) ? [] : focusBlock(L.focus_card)),
  AGENT_TEMPLATE].join('\n');

return [{
  json: {
    ...B,
    history_text,
    chat_blocks,
    agent_rest,
    agent_prompt: chat_blocks.join('\n') + '\n' + agent_rest,
    effort,
    effort_reason,
  },
}];
