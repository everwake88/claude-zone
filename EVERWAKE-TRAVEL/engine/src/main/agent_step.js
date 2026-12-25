// =====================================================================
// EVERWAKE TRAVEL — Main · NODE: Agent Step
// Reads one round's answer: tool calls → next = tools (Run Tools runs all of
// them in one trip to the database), or the reply → next = done.
// A failed call, a cut-off answer or too many rounds ends the loop with what
// it has: Check Reply then says a short "one moment" and a person is told.
// =====================================================================
// @include shared/basics.js
// @include shared/openai.js

const MAX_ROUNDS = 10;
const TOOLS = "__AGENT_TOOLS__".map(t => t.name);
const req = $('Agent Request').first().json;
const loop = obj(req.agent_loop);
const answer = openaiAnswer($input.first().json);
const round = num(loop.round) + 1;
const ai = arr(loop.ai).concat([aiCall('agent', 'responses', '__MODEL__', answer, req.asked_at)]);
const output = arr(answer.body.output);
const calls = output.filter(o => obj(o).type === 'function_call');
const done = (text, error) => [{ json: { next: 'done', text: str(text), error: error || null, agent_loop: { ...loop, round, ai, input: arr(loop.input).concat(output) } } }];

if (answer.error) return done('', 'the AI call failed: ' + answer.error);
if (!calls.length) {
  const text = outputText(answer.body);
  const cut = str(answer.body.status) === 'incomplete' ? str(obj(answer.body.incomplete_details).reason || 'incomplete') : '';
  return done(cut ? '' : text, cut ? `the reply was cut off (${cut})` : null);
}
if (round >= MAX_ROUNDS) return done('', `stopped after ${MAX_ROUNDS} rounds of tool calls`);

const input = arr(loop.input).concat(output);
const run = [];
for (const c of calls) {
  const name = str(obj(c).name), args = typeof c.arguments === 'string' ? parseJson(c.arguments, null) : c.arguments;
  if (!TOOLS.includes(name) || !args || typeof args !== 'object' || Array.isArray(args)) {
    input.push({ type: 'function_call_output', call_id: c.call_id, output: JSON.stringify({ error: TOOLS.includes(name) ? 'the arguments are not a JSON object' : `there is no tool called ${name}` }) });
  } else run.push({ call_id: str(c.call_id), name, args });
}
return [{ json: { next: run.length ? 'tools' : 'again', calls: run, b64_calls: b64(run), agent_loop: { ...loop, round, ai, input } } }];
