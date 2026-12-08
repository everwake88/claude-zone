// =====================================================================
// NODE: Code: Agent Finish
// The turn's result in the shape the old AI Agent node gave (output and
// intermediateSteps), so Format & Chunk reads it as before; plus every
// model call with its exact usage, for the desk's AI costs page.
// ok = false sends the fallback line instead of a reply.
// =====================================================================
const st = obj($input.first().json);
const loop = obj(st.agent_loop);
const text = String(st.text == null ? '' : st.text).trim();
return [{
  json: {
    ok: !!text,
    output: text,
    error: st.error || (text ? null : 'the AI gave no reply'),
    intermediateSteps: arr(loop.steps),
    ai_calls: arr(loop.calls),
    rounds: num(loop.round),
  },
}];
