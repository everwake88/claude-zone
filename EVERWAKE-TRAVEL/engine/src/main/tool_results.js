// =====================================================================
// EVERWAKE TRAVEL — Main · NODE: Tool Results
// What the database answered goes back to the model, each as its call's
// output. Kept as well: every answer (Check Reply compares the reply with
// them) and a short log of what ran.
// =====================================================================
// @include shared/basics.js

const st = $('Agent Step').first().json;
const loop = obj(st.agent_loop), res = obj($input.first().json);
const rows = Array.isArray(res.r) ? res.r : arr(parseJson(res.r, []));
const failed = str(obj(res.error).message || res.error || 'the tools gave no answer').slice(0, 300);
const answers = arr(st.calls).map(c => rows.find(x => str(obj(x).call_id) === c.call_id) || { call_id: c.call_id, name: c.name, output: { error: failed } });
return [{ json: { agent_loop: { ...loop,
  input: arr(loop.input).concat(answers.map(a => ({ type: 'function_call_output', call_id: a.call_id, output: JSON.stringify(a.output) }))),
  outputs: arr(loop.outputs).concat(answers.map(a => ({ name: a.name, output: a.output }))),
  tools: arr(loop.tools).concat(answers.map(a => ({ name: a.name, ms: num(a.ms) || null, ok: !obj(a.output).error && obj(a.output).ok !== false,
    ...(obj(a.output).error || obj(a.output).reason ? { why: str(obj(a.output).error || obj(a.output).reason).slice(0, 160) } : {}) })))
} } }];
