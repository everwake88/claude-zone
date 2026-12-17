// =====================================================================
// NODE: Code: Agent Step
// Reads one round's answer and keeps its exact usage, then either
//   · tool calls → the first one runs now, the others wait their turn, or
//   · the reply  → next = done (Agent Finish puts the turn together).
// A failed call, a cut-off answer or the last allowed round ends the loop
// with what it has; Agent Finish then sends the fallback line instead.
// =====================================================================
// CONFIG (filled in by the build): tools (names), max_rounds, and from V9.1 handoff:
//   a sales handover only once the customer has chosen a product (the tool answers the
//   model "not yet" otherwise), and the note never calls the customer حضرتك.
const req = firstOf('Code: Agent Request');
const loop = obj(req.agent_loop);
const answer = openaiAnswer($input.first().json);
const round = num(loop.round) + 1;
const calls = arr(loop.calls).concat([
  aiCall('AI agent', obj(req.body).model, answer, req.call_started_at,
    { effort: obj(obj(req.body).reasoning).effort || null, round }),
]);
const output = arr(answer.body.output);
const fcs = output.filter((o) => obj(o).type === 'function_call');

const done = (text, error) => [{
  json: { next: 'done', text, ...(error ? { error } : {}), agent_loop: { ...loop, round, calls, pending: [] } },
}];

if (answer.error) return done('', 'the AI call failed: ' + answer.error);
if (!fcs.length) {
  const text = outputText(answer.body);
  const cut = str(answer.body.status) === 'incomplete' ? str(obj(answer.body.incomplete_details).reason || 'incomplete') : '';
  return done(text, cut && !text.trim() ? 'the reply was cut off (' + cut + ')' : undefined);
}
if (round >= CONFIG.max_rounds) return done(outputText(answer.body), `stopped after ${CONFIG.max_rounds} rounds of tool calls`);

// the model's own items go back as they came (its encrypted thinking included)
const input = arr(loop.input).concat(output);
const steps = arr(loop.steps).slice();
// a sales handover needs the product they chose; the note is tidied for the colleague
function handoffCheck(args) {
  const product = str(args.product).trim();
  const none = !product || product.length < 3 || /^(none|unknown|n\/?a|null|-+|غير (معروف|محدد)|لا يوجد|مفيش|لسه)$/i.test(product);
  if (str(args.category).trim().toLowerCase() === 'sales' && none) {
    return 'Not handed over yet: a sales handover needs the product the customer chose (product = #ID and name). '
      + 'Ask what they want to buy and help them choose (find_products), then hand over. '
      + 'If they ask for a person, hand over as inquiry.';
  }
  let summary = str(args.summary).replace(/\r/g, '').replace(/حضرتك/g, 'العميل').trim();
  if (!none && !/المنتج\s*:/.test(summary)) {
    const lines = summary.split('\n');
    lines.splice(Math.min(1, lines.length), 0, 'المنتج: ' + product);
    summary = lines.join('\n').trim();
  }
  args.summary = summary;
  return null;
}
const callOut = (callId, o) => ({ type: 'function_call_output', call_id: callId, output: JSON.stringify(o) });
const pending = [];
for (const fc of fcs) {
  const name = str(fc.name);
  const raw = fc.arguments;
  const args = raw === '' || raw == null ? {} : typeof raw === 'string' ? parseJson(raw, null) : raw;
  let error = null;
  if (!CONFIG.tools.includes(name)) error = `there is no tool called ${name || '(none)'}`;
  else if (!args || typeof args !== 'object' || Array.isArray(args)) error = 'the arguments are not a JSON object';
  if (!error && CONFIG.handoff && name === CONFIG.handoff.tool) error = handoffCheck(args);
  if (error) {
    input.push(callOut(str(fc.call_id), { error }));
    steps.push({ action: { tool: name, toolInput: str(raw).slice(0, 2000) }, observation: JSON.stringify({ error }) });
    continue;
  }
  pending.push({ name, call_id: str(fc.call_id), args });
}
if (!pending.length) return [{ json: { next: 'again', agent_loop: { ...loop, round, calls, input, steps, pending: [] } } }];

const [head, ...rest] = pending;
return [{
  json: {
    next: head.name, tool_args: head.args, call_id: head.call_id,
    agent_loop: { ...loop, round, calls, input, steps, pending: rest },
  },
}];
