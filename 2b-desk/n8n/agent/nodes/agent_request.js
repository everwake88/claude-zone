// =====================================================================
// NODE: Code: Agent Request
// One round of the agent's tool loop, for OpenAI's Responses API.
// The first round starts from Build Agent Input; each later round carries
// everything so far: the model's own items (its thinking, kept encrypted,
// and its tool calls) and what each tool answered. The start never changes
// within a turn, so OpenAI's prompt cache covers it on every round.
// store: false — nothing is kept at OpenAI between calls.
// The effort (how hard the model thinks) is chosen per turn by the prompt
// node and stays the same for every round of the turn. V6: effort_map turns
// that choice into the effort used (small talk "low" → "none", the rest
// "medium" → "low"); with "none" the model does not think, so no thinking is
// asked back. V8: the map sends every turn to the same effort, because changing
// reasoning.effort between requests rewrites OpenAI's hidden instructions and
// the cached start stops matching.
// V9 (CONFIG.nudge_after): from that round of the turn on, the request ends
// with one line asking for the reply now. It is not kept in the turn's input,
// so every round still starts as the one before and is read from the cache.
// V9 (CONFIG.cache_buckets): the cache key names one of that many groups of
// customers (always the same group for the same customer), so a busy hour
// is spread over several cache keys instead of piling on one.
// =====================================================================
// CONFIG (filled in by the build): model, effort, efforts, effort_map,
// max_output_tokens, cache_key, input_node, instructions, tools; V9:
// nudge_after, nudge_text, cache_buckets, customer_node
const j = $input.first().json;
const cacheKeyFor = (who) => {
  const n = num(CONFIG.cache_buckets);
  const id = str(who);
  if (n < 2 || !id) return CONFIG.cache_key;
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return CONFIG.cache_key + '-' + (h % n);
};
const loop = j.agent_loop ? obj(j.agent_loop) : (() => {
  const b = firstOf(CONFIG.input_node);
  const blocks = arr(b.chat_blocks);
  const rest = blocks.length ? b.agent_rest : b.agent_prompt;
  const chosen = obj(CONFIG.effort_map)[b.effort] || b.effort;
  const effort = arr(CONFIG.efforts).includes(chosen) ? chosen : CONFIG.effort;
  let who = b.customer_id;
  if (CONFIG.customer_node && CONFIG.customer_node !== CONFIG.input_node) {
    try { who = firstOf(CONFIG.customer_node).customer_id; } catch (e) { who = b.customer_id; }
  }
  return {
    round: 0, effort, calls: [], steps: [], pending: [],
    input: cachedInput(CONFIG.instructions, blocks, rest), cache_key: cacheKeyFor(who),
  };
})();
const nudge = num(CONFIG.nudge_after) > 0 && num(loop.round) >= num(CONFIG.nudge_after) && CONFIG.nudge_text
  ? [{ role: 'developer', content: [{ type: 'input_text', text: CONFIG.nudge_text }] }]
  : [];

return [{
  json: {
    agent_loop: loop,
    call_started_at: new Date().toISOString(),
    body: {
      model: CONFIG.model,
      input: arr(loop.input).concat(nudge),
      tools: CONFIG.tools,
      tool_choice: 'auto',
      parallel_tool_calls: true,
      reasoning: { effort: loop.effort || CONFIG.effort },
      ...((loop.effort || CONFIG.effort) === 'none' ? {} : { include: ['reasoning.encrypted_content'] }),
      max_output_tokens: CONFIG.max_output_tokens,
      store: false,
      prompt_cache_options: CACHE_OPTIONS,
      prompt_cache_key: loop.cache_key || CONFIG.cache_key,
    },
  },
}];
