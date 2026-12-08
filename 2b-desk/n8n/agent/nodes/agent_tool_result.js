// =====================================================================
// NODE: Code: Agent Tool Result
// What the tool answered goes back to the model as the call's output, and
// into the turn's steps (Format & Chunk reads them for the allowed links).
// A tool that failed answers {"error": …}, so the model can correct itself.
// Then the next waiting tool call runs, or the model is asked again.
// =====================================================================
const st = firstOf('Turn State');
const loop = obj(st.agent_loop);
const items = $input.all().map((i) => obj(i.json)).filter((x) => Object.keys(x).length);
let observation;
if (!items.length) observation = JSON.stringify({ error: 'the tool gave no answer' });
else if (items.length === 1 && items[0].error != null) {
  const e = items[0].error;
  observation = JSON.stringify({ error: str(typeof e === 'string' ? e : obj(e).message || JSON.stringify(e)).slice(0, 500) || 'the tool failed' });
} else observation = JSON.stringify(compact(items.length === 1 ? items[0] : items));

const input = arr(loop.input).concat([{ type: 'function_call_output', call_id: st.call_id, output: observation }]);
const steps = arr(loop.steps).concat([{ action: { tool: st.next, toolInput: st.tool_args }, observation }]);
const pending = arr(loop.pending);
if (pending.length) {
  const [head, ...rest] = pending;
  return [{
    json: {
      next: head.name, tool_args: head.args, call_id: head.call_id,
      agent_loop: { ...loop, input, steps, pending: rest },
    },
  }];
}
return [{ json: { next: 'again', agent_loop: { ...loop, input, steps, pending: [] } } }];
