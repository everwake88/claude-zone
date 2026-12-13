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
// =====================================================================
// CONFIG (filled in by the build): model, effort, efforts, effort_map,
// max_output_tokens, cache_key, input_node, instructions, tools
const j = $input.first().json;
const loop = j.agent_loop ? obj(j.agent_loop) : (() => {
  const b = firstOf(CONFIG.input_node);
  const blocks = arr(b.chat_blocks);
  const rest = blocks.length ? b.agent_rest : b.agent_prompt;
  const chosen = obj(CONFIG.effort_map)[b.effort] || b.effort;
  const effort = arr(CONFIG.efforts).includes(chosen) ? chosen : CONFIG.effort;
  return { round: 0, effort, calls: [], steps: [], pending: [], input: cachedInput(CONFIG.instructions, blocks, rest) };
})();

return [{
  json: {
    agent_loop: loop,
    call_started_at: new Date().toISOString(),
    body: {
      model: CONFIG.model,
      input: arr(loop.input),
      tools: CONFIG.tools,
      tool_choice: 'auto',
      parallel_tool_calls: true,
      reasoning: { effort: loop.effort || CONFIG.effort },
      ...((loop.effort || CONFIG.effort) === 'none' ? {} : { include: ['reasoning.encrypted_content'] }),
      max_output_tokens: CONFIG.max_output_tokens,
      store: false,
      prompt_cache_options: CACHE_OPTIONS,
      prompt_cache_key: CONFIG.cache_key,
    },
  },
}];
