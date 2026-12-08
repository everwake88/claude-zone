// The V4 agents: the build turns the AI Agent node into our own OpenAI loop, and that
// loop (run here in a tiny n8n with made-up OpenAI answers) gets every reply right and
// reports the exact tokens of every call to the desk.
//   node --test 2b-desk/n8n/agent/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWhatsApp, buildMeta, toolSchema, withToolArgs, fromAICalls, MODEL } from '../build.mjs';
import { whatsappWorkflow, metaWorkflow, Execution, answer, runLoop } from './fixtures.mjs';

const byName = (wf, name) => wf.nodes.find((n) => n.name === name);
const targets = (wf, from, output = 0) => (wf.connections[from]?.main?.[output] || []).map((t) => t.node);
const cairo = (ms) => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(ms)).replace(',', '');
const minutesAgo = (m) => cairo(Date.now() - m * 60000);

// ------------------------------------------------------------------ the build

test('$fromAI calls become the arguments the model gave, with their defaults', () => {
  const expr = "={{ JSON.stringify({ a: $fromAI('keywords', 'Name e.g. \"Legion\", or empty', 'string', ''), b: $fromAI('product_id', 'The id.', 'number'), c: $fromAI('flag', 'it\\'s a flag', 'boolean', false) }) }}";
  const calls = fromAICalls(expr);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].args[1].literal, 'Name e.g. "Legion", or empty');
  assert.equal(calls[2].args[1].literal, "it's a flag");
  assert.equal(withToolArgs(expr),
    '={{ JSON.stringify({ a: ($json.tool_args["keywords"] ?? ""), b: ($json.tool_args["product_id"]), c: ($json.tool_args["flag"] ?? false) }) }}');
});

test('each tool node becomes an OpenAI function with its arguments', () => {
  const [find, details, list, handoff] = whatsappWorkflow().nodes.filter((n) => /Tool$/.test(n.type));
  const f = toolSchema(find);
  assert.equal(f.name, 'find_products');
  assert.equal(f.description, 'Search the catalog.');
  assert.deepEqual(f.parameters.required, []);
  assert.deepEqual(Object.keys(f.parameters.properties), ['keywords', 'budget_max']);
  assert.equal(f.parameters.properties.keywords.description, 'Product name e.g. "Lenovo Legion". Empty if none.');
  assert.deepEqual(toolSchema(details).parameters, {
    type: 'object', additionalProperties: false, required: ['product_id'],
    properties: { product_id: { type: 'number', description: 'The numeric product id.' } },
  });
  assert.deepEqual(toolSchema(list).parameters.properties, {});
  assert.deepEqual(toolSchema(handoff).parameters.required, ['category', 'summary']);
});

test('WhatsApp V4: the AI Agent is replaced by the loop, wired end to end', () => {
  const wf = buildWhatsApp(whatsappWorkflow());
  const names = new Set(wf.nodes.map((n) => n.name));
  for (const gone of ['AI Agent', 'OpenAI Chat Model', 'IF: Am I Last?']) assert.ok(!names.has(gone), gone);
  for (const [from, conns] of Object.entries(wf.connections)) {
    assert.ok(names.has(from), 'connection from a missing node ' + from);
    for (const outs of Object.values(conns)) for (const o of outs) for (const t of o || []) assert.ok(names.has(t.node), `${from} → missing ${t.node}`);
  }
  // every $('Node') a node reads exists
  for (const n of wf.nodes) {
    for (const m of JSON.stringify(n.parameters).matchAll(/\$\('([^']+)'\)/g)) assert.ok(names.has(m[1]), `${n.name} reads missing node ${m[1]}`);
  }
  // every Code node compiles
  for (const n of wf.nodes.filter((x) => x.type === 'n8n-nodes-base.code')) {
    assert.doesNotThrow(() => new Function('$', '$input', '$json', '$execution', '$workflow', '$runIndex', n.parameters.jsCode), n.name);
  }

  assert.deepEqual(targets(wf, 'Code: Build Agent Input'), ['Code: Agent Request']);
  assert.deepEqual(targets(wf, 'Code: Agent Request'), ['Postgres: Customer Wrote Again?']);
  assert.deepEqual(targets(wf, 'IF: Customer Wrote Again?', 0), ['Postgres: Drop Turn']);
  assert.deepEqual(targets(wf, 'IF: Customer Wrote Again?', 1), ['HTTP: OpenAI']);
  assert.deepEqual(targets(wf, 'HTTP: OpenAI'), ['Code: Agent Step']);
  assert.deepEqual(targets(wf, 'Code: Agent Step'), ['Turn State']);
  assert.deepEqual(targets(wf, 'Turn State'), ['Switch: Which Tool?']);
  const sw = wf.connections['Switch: Which Tool?'].main.map((o) => o[0].node);
  assert.deepEqual(sw, ['find_products', 'product_details', 'list_categories', 'handoff_to_human', 'Code: Agent Request', 'Code: Agent Finish']);
  for (const t of ['find_products', 'product_details', 'list_categories', 'handoff_to_human']) {
    assert.deepEqual(targets(wf, t), ['Code: Agent Tool Result']);
    const n = byName(wf, t);
    assert.equal(n.onError, 'continueRegularOutput');
    assert.ok(!/Tool$/.test(n.type) && !n.parameters.toolDescription, t);
    assert.ok(!JSON.stringify(n.parameters).includes('$fromAI'), t);
  }
  assert.equal(byName(wf, 'handoff_to_human').type, 'n8n-nodes-base.httpRequest');
  assert.deepEqual(byName(wf, 'handoff_to_human').credentials, { httpHeaderAuth: { id: 'desk1', name: 'Desk ingest' } });
  assert.deepEqual(targets(wf, 'Code: Agent Tool Result'), ['Turn State']);
  assert.deepEqual(targets(wf, 'Code: Agent Finish'), ['IF: Reply Ready?']);
  assert.deepEqual(targets(wf, 'IF: Reply Ready?', 0), ['Postgres: Still The Latest?']);
  assert.deepEqual(targets(wf, 'IF: Reply Ready?', 1), ['HTTP: Fallback Reply']);
  assert.deepEqual(targets(wf, 'IF: Wrote Again Before Sending?', 0), ['Postgres: Drop Turn']);
  assert.deepEqual(targets(wf, 'IF: Wrote Again Before Sending?', 1), ['Code: Format & Chunk Reply']);
  assert.deepEqual(targets(wf, 'HTTP: Fallback Reply'), ['Postgres: Finish Turn']);
  for (const end of ['Postgres: Finish Turn', 'Postgres: Drop Turn', 'Postgres: Log Outbound']) assert.deepEqual(targets(wf, end), ['Code: AI Run Record']);
  assert.deepEqual(targets(wf, 'Code: AI Run Record'), ['HTTP: Desk AI Run']);

  // one reply per burst
  assert.deepEqual(byName(wf, 'Wait for quiet').parameters, { amount: 10 });
  assert.match(byName(wf, 'Postgres: Claim Batch').parameters.query, /agent\.fn_claim_turn\(/);
  assert.deepEqual(targets(wf, 'Postgres: Claim Batch'), ['IF: Claimed?']);
  assert.deepEqual(targets(wf, 'IF: Claimed?', 0), ['Read claimed attachments']);
  assert.deepEqual(targets(wf, 'IF: Claimed?', 1), ['IF: Wait For The Other Reply?']);
  assert.deepEqual(targets(wf, 'IF: Wait For The Other Reply?', 0), ['Wait 3s']);
  assert.deepEqual(targets(wf, 'IF: Wait For The Other Reply?', 1), ['Superseded — stop']);
  assert.deepEqual(targets(wf, 'Wait 3s'), ['Postgres: Claim Batch']);
  assert.match(byName(wf, 'Postgres: Load Context').parameters.query, /fn_load_context\(\$1, 40\)[\s\S]*\$5::bigint\s+AS max_buffer_id/);

  // the reply is really saved now, and the turn closes in the same statement
  const log = byName(wf, 'Postgres: Log Outbound');
  assert.match(log.parameters.query, /FROM logged, finished/);
  assert.match(log.parameters.query, /fn_finish_turn/);
  assert.match(log.parameters.options.queryReplacement, /wa_jid: \$\('Code: Build Agent Input'\)/);
  assert.equal(log.executeOnce, true);

  // the desk gets the record at the same address as the mirror
  assert.equal(byName(wf, 'HTTP: Desk AI Run').parameters.url, 'https://desk.example.test/api/ingest/ai-runs');
  assert.deepEqual(byName(wf, 'HTTP: Desk AI Run').credentials, { httpHeaderAuth: { id: 'desk1', name: 'Desk ingest' } });
  assert.deepEqual(byName(wf, 'HTTP: OpenAI').credentials, { openAiApi: { id: 'oa1', name: 'OpenAi account' } });
  assert.equal(wf.settings.saveDataSuccessExecution, 'none');
  assert.equal(wf.settings.saveDataErrorExecution, 'all');
  assert.match(wf.name, /V4/);
  assert.throws(() => buildWhatsApp(wf), /already in the workflow|no node/);
});

test('Meta V4: the prompt template becomes a Code node, same loop, no burst logic', () => {
  const wf = buildMeta(metaWorkflow());
  const names = new Set(wf.nodes.map((n) => n.name));
  assert.ok(!names.has('AI Agent') && !names.has('Postgres: Drop Turn') && !names.has('Postgres: Customer Wrote Again?'));
  for (const n of wf.nodes) {
    for (const m of JSON.stringify(n.parameters).matchAll(/\$\('([^']+)'\)/g)) assert.ok(names.has(m[1]), `${n.name} reads missing node ${m[1]}`);
  }
  assert.deepEqual(targets(wf, 'Code: Build Agent Input'), ['Code: Agent Prompt']);
  assert.deepEqual(targets(wf, 'Code: Agent Prompt'), ['Code: Agent Request']);
  assert.deepEqual(targets(wf, 'Code: Agent Request'), ['HTTP: OpenAI']);
  assert.deepEqual(targets(wf, 'IF: Reply Ready?', 0), ['Code: Format Social Reply']);
  assert.deepEqual(targets(wf, 'IF: Reply Ready?', 1), ['HTTP: Fallback DM']);
  assert.deepEqual(targets(wf, 'HTTP: Fallback DM'), ['Code: AI Run Record']);
  assert.deepEqual(targets(wf, 'Postgres: Log Outbound'), ['Code: AI Run Record']);
  const log = byName(wf, 'Postgres: Log Outbound');
  assert.match(log.parameters.query, /FROM logged\s*\nRETURNING/);
  assert.doesNotMatch(log.parameters.query, /fn_finish_turn/);
  assert.match(byName(wf, 'Code: Format Social Reply').parameters.jsCode, new RegExp(`model_name: '${MODEL}'`));
});

// ------------------------------------------------------------------ WhatsApp turn

function waTurn({ history = [], merged = 'عايز لابتوب للمذاكرة', claimed = 1, media = false } = {}) {
  const wf = buildWhatsApp(whatsappWorkflow());
  const ex = new Execution();
  const jid = '201000000000@s.whatsapp.net';
  ex.record('Code: Normalize Inbound', [{ wa_jid: jid, push_name: 'Omar', received_at: new Date(Date.now() - 15000).toISOString() }]);
  ex.record('Postgres: Claim Batch', [{ status: 'claimed', claimed_count: claimed, merged_text: media ? '[[2BMEDIA:image:abc]]\n' + merged : merged, customer_id: 7, batch_id: 'b-1', max_buffer_id: 55 }]);
  let mediaItems = [{ kind: 'text' }];
  if (media) {
    ex.record('Read attachments in order', [{ marker: '[[2BMEDIA:image:abc]]', kind: 'image', message_id: 'abc' }]);
    ex.record('Prepare Media', [{ vision_body: { model: 'gpt-6-luna' } }]);
    mediaItems = ex.code(wf, 'Attachment interpretation', [{
      model: 'gpt-6-luna-2026-11-01', choices: [{ message: { content: 'a grey laptop' } }],
      usage: { prompt_tokens: 900, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 0 }, completion_tokens_details: { reasoning_tokens: 10 } },
    }]);
  }
  const combined = ex.code(wf, 'Combine customer messages', mediaItems)[0].json;
  const loaded = {
    ctx: { customer_id: 7, wa_jid: jid, name: 'Omar', stage: 'discovering', profile: { asked_questions: ['budget'] }, history },
    merged_text: combined.merged_text, claimed_count: combined.claimed_count, batch_id: combined.batch_id, max_buffer_id: combined.max_buffer_id,
  };
  ex.record('Postgres: Load Context', [loaded]);
  ex.code(wf, 'Code: Build Agent Input', [loaded]);
  return { wf, ex, combined };
}

test('a turn with parallel tool calls: right requests, right reply, exact usage to the desk', () => {
  const { wf, ex, combined } = waTurn({ media: true });
  assert.equal(combined.merged_text, '[Photo: a grey laptop]\nعايز لابتوب للمذاكرة');
  assert.equal(combined.media_calls.length, 1);

  const fakeTools = {
    find_products: (a) => ({ results: [{ id: 11, name: 'Lenovo IdeaPad', price: 25000, note: '', tags: [] }], echo: a }),
    list_categories: () => ({ categories: [{ slug: 'laptops', n: 40 }] }),
    product_details: (a) => ({ details: { id: a.product_id, url: 'https://2b.com.eg/ar/lenovo-ideapad.html' } }),
  };
  const r = runLoop(ex, wf, {
    tools: fakeTools,
    answers: [
      answer({ calls: [{ name: 'find_products', args: { keywords: 'laptop study', budget_max: '30000' } }, { name: 'list_categories', args: {} }], usage: { input: 6000, cached: 0, cache_write: 5800, output: 200, reasoning: 150 } }),
      answer({ calls: [{ name: 'product_details', args: { product_id: 11 } }], usage: { input: 6400, cached: 5800, cache_write: 400, output: 90, reasoning: 60 } }),
      answer({ text: 'أهلاً بحضرتك، معاك زياد من 2B.\nعندي Lenovo IdeaPad ب 25,000 جنيه.', usage: { input: 6900, cached: 6200, cache_write: 500, output: 400, reasoning: 200 } }),
    ],
  });
  assert.equal(r.left, 0);
  assert.deepEqual(r.toolNames, ['find_products', 'list_categories', 'product_details']);

  // the first request: our settings, the system message, the chat laid out for the cache
  const req = ex.$('Code: Agent Request').all(0, 0)[0].json.body;
  assert.equal(req.model, MODEL);
  assert.equal(req.store, false);
  assert.deepEqual(req.include, ['reasoning.encrypted_content']);
  assert.deepEqual(req.reasoning, { effort: 'medium' });
  assert.equal(req.prompt_cache_key, '2b-wa-agent');
  assert.deepEqual(req.tools.map((t) => t.name), ['find_products', 'product_details', 'list_categories', 'handoff_to_human']);
  assert.deepEqual(req.input[0], { role: 'developer', content: [{ type: 'input_text', text: 'You are Ziad, a sales assistant.' }] });
  assert.equal(req.input[1].role, 'user');
  const last = req.input[1].content.at(-1).text;
  assert.match(last, /<NEW_MESSAGES>\n\[Photo: a grey laptop\]\nعايز لابتوب للمذاكرة\n<\/NEW_MESSAGES>/);

  // the second request carries the model's own items back, then each tool's answer
  const req2 = ex.$('Code: Agent Request').all(0, 1)[0].json.body;
  const types = req2.input.slice(2).map((i) => i.type);
  assert.deepEqual(types, ['reasoning', 'function_call', 'function_call', 'function_call_output', 'function_call_output']);
  const [, fc1, fc2, out1, out2] = req2.input.slice(2);
  assert.equal(out1.call_id, fc1.call_id);
  assert.equal(out2.call_id, fc2.call_id);
  assert.equal(out1.output, 'Matches, best first:\n#11 Lenovo IdeaPad | 25,000 EGP | in stock', 'a product search reads as one line per product');
  assert.deepEqual(ex.$('find_products').first().json.echo, { keywords: 'laptop study', budget_max: '30000' });
  assert.deepEqual(req2.input.slice(0, 2), req.input, 'the start of the request never changes within a turn');

  // Agent Finish: the shape Format & Chunk read from the AI Agent before
  assert.equal(r.fin.ok, true);
  assert.match(r.fin.output, /Lenovo IdeaPad/);
  assert.equal(r.fin.rounds, 3);
  assert.equal(r.fin.intermediateSteps.length, 3);
  assert.match(r.fin.intermediateSteps[2].observation, /2b\.com\.eg\/ar\/lenovo-ideapad\.html/);
  assert.deepEqual(r.fin.ai_calls.map((c) => [c.input, c.cached, c.cache_write, c.output, c.reasoning]),
    [[6000, 0, 5800, 200, 150], [6400, 5800, 400, 90, 60], [6900, 6200, 500, 400, 200]]);
  assert.ok(r.fin.ai_calls.every((c) => c.node === 'AI agent' && c.model === 'gpt-6-luna-2026-11-01' && c.status === 200 && c.effort === 'medium'));

  // sending, logging, then the record for the desk
  const fmt = ex.code(wf, 'Code: Format & Chunk Reply', [{}]);
  assert.match(fmt[0].json.full_text, /Lenovo IdeaPad/);
  assert.deepEqual(fmt[0].json.tools_used, ['find_products', 'list_categories', 'product_details']);
  ex.record('HTTP: Send Text', [{ key: { id: 'X1' }, status: 'PENDING' }]);
  ex.record('Postgres: Log Outbound', [{ run_id: 99 }]);
  const run = ex.code(wf, 'Code: AI Run Record', [{ run_id: 99 }])[0].json.runs[0];
  assert.equal(run.execution_id, 4242);
  assert.equal(run.workflow_id, 'wf-test');
  assert.equal(run.channel, 'whatsapp');
  assert.equal(run.external_id, '201000000000@s.whatsapp.net');
  assert.equal(run.customer_ref, '7');
  assert.equal(run.customer_name, 'Omar');
  assert.equal(run.outcome, 'sent');
  assert.equal(run.fallback_sent, false);
  assert.equal(run.error, null);
  assert.equal(run.messages_in, 1);
  assert.equal(run.llm_calls, 3);
  assert.equal(run.model, 'gpt-6-luna-2026-11-01');
  assert.deepEqual(run.tools, ['find_products', 'list_categories', 'product_details']);
  assert.equal(run.calls.length, 4);
  assert.deepEqual(run.calls[0], { node: 'Look At Photo (OpenAI)', model: 'gpt-6-luna-2026-11-01', input: 900, cached: 0, cache_write: 0, output: 40, reasoning: 10, status: 200, ms: null });
  assert.ok(run.duration_ms >= 15000);
  assert.match(run.reply_text, /Lenovo IdeaPad/);
});

test('the customer writes again mid-turn: the reply is dropped and recorded as dropped', () => {
  const { wf, ex } = waTurn();
  let checks = 0;
  const r = runLoop(ex, wf, {
    tools: { find_products: () => ({ results: [] }) },
    answers: [answer({ calls: [{ name: 'find_products', args: { keywords: 'x' } }] })],
    beforeCall: () => (++checks === 2 ? 'drop' : 'go'),
  });
  assert.equal(r.dropped, true);
  ex.record('Postgres: Drop Turn', [{ dropped: { dropped: true } }]);
  const run = ex.code(wf, 'Code: AI Run Record', [{}])[0].json.runs[0];
  assert.equal(run.outcome, 'dropped');
  assert.equal(run.llm_calls, 1, 'the one call already made is still paid for and counted');
  assert.deepEqual(run.tools, ['find_products']);
  assert.equal(run.error, null);
});

test('OpenAI fails: the fallback line goes out and the failure is recorded', () => {
  const { wf, ex } = waTurn();
  const r = runLoop(ex, wf, {
    answers: [{ error: { message: '429 - Rate limit reached for gpt-6-luna', httpCode: '429' } }],
  });
  assert.equal(r.fin.ok, false);
  assert.match(r.fin.error, /the AI call failed: 429 - Rate limit/);
  assert.equal(r.fin.ai_calls.length, 1);
  assert.equal(r.fin.ai_calls[0].status, 429);
  assert.equal(r.fin.ai_calls[0].input, 0);
  ex.record('HTTP: Fallback Reply', [{ key: { id: 'F1' } }]);
  ex.record('Postgres: Finish Turn', [{ finished: true }]);
  const run = ex.code(wf, 'Code: AI Run Record', [{}])[0].json.runs[0];
  assert.equal(run.outcome, 'failed');
  assert.equal(run.fallback_sent, true);
  assert.match(run.error, /429 - Rate limit/);
});

test('a made-up tool or broken arguments go back to the model as errors', () => {
  const { wf, ex } = waTurn();
  const r = runLoop(ex, wf, {
    tools: {},
    answers: [
      answer({ calls: [{ name: 'delete_everything', args: {} }, { name: 'product_details', args: '{not json' }] }),
      answer({ text: 'تمام' }),
    ],
  });
  assert.equal(r.fin.ok, true);
  const req2 = ex.$('Code: Agent Request').all(0, 1)[0].json.body.input;
  const outs = req2.filter((i) => i.type === 'function_call_output').map((i) => JSON.parse(i.output).error);
  assert.deepEqual(outs, ['there is no tool called delete_everything', 'the arguments are not a JSON object']);
  assert.equal(r.fin.intermediateSteps.length, 2);
});

test('a tool that fails answers {error} and the turn goes on', () => {
  const { wf, ex } = waTurn();
  const r = runLoop(ex, wf, {
    tools: { find_products: () => ({ error: { message: 'connection terminated' } }) },
    answers: [answer({ calls: [{ name: 'find_products', args: {} }] }), answer({ text: 'ثواني وأرجعلك' })],
  });
  assert.equal(r.fin.ok, true);
  assert.equal(r.fin.intermediateSteps[0].observation, JSON.stringify({ error: 'connection terminated' }));
});

test('the loop stops after 10 rounds of tool calls', () => {
  const { wf, ex } = waTurn();
  const answers = Array.from({ length: 10 }, () => answer({ calls: [{ name: 'list_categories', args: {} }] }));
  const r = runLoop(ex, wf, { tools: { list_categories: () => ({ categories: [] }) }, answers });
  assert.equal(r.left, 0);
  assert.equal(r.fin.ok, false);
  assert.match(r.fin.error, /stopped after 10 rounds/);
  assert.equal(r.fin.ai_calls.length, 10);
});

test('a reply cut off with no words is a failure; with words it is sent', () => {
  let t = waTurn();
  let r = runLoop(t.ex, t.wf, { answers: [answer({ text: '', incomplete: 'max_output_tokens' })] });
  assert.equal(r.fin.ok, false);
  assert.match(r.fin.error, /cut off \(max_output_tokens\)/);
  t = waTurn();
  r = runLoop(t.ex, t.wf, { answers: [answer({ text: 'نص الرد', incomplete: 'max_output_tokens' })] });
  assert.equal(r.fin.ok, true);
});

// ------------------------------------------------------------------ Build Agent Input

test('earlier unanswered messages join this burst; old ones stay in the chat', () => {
  const history = [
    { role: 'customer', text: 'السلام عليكم', at: minutesAgo(300) },
    { role: 'agent', text: 'وعليكم السلام، معاك زياد من 2B', at: minutesAgo(299) },
    { role: 'customer', text: 'سؤال قديم', at: minutesAgo(90) },
    { role: 'customer', text: 'عايز لابتوب', at: minutesAgo(3) },
    { role: 'customer', text: '[[2BMEDIA:image:zz]] زي ده', at: minutesAgo(2) },
    { role: 'customer', text: 'في حدود 30 ألف', at: minutesAgo(0) },
  ];
  const { ex } = waTurn({ history, merged: 'في حدود 30 ألف', claimed: 1 });
  const b = ex.$('Code: Build Agent Input').first().json;
  assert.equal(b.incoming_text, 'عايز لابتوب\n[Photo] زي ده\nفي حدود 30 ألف');
  assert.equal(b.unanswered_count, 2);
  assert.equal(b.message_count_in_batch, 3);
  assert.equal(b.max_buffer_id, 55);
  assert.match(b.chat_blocks.join('\n'), /سؤال قديم/);
  assert.doesNotMatch(b.chat_blocks.join('\n'), /عايز لابتوب/);
  assert.ok(b.agent_rest.startsWith('</CONVERSATION_HISTORY>'));
});

test('the chat blocks read the same on the next turn, so the cache finds them', () => {
  // fixed times: where the chat splits into blocks depends on each message's text and time
  const chat = (n, seed = 0) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'agent' : 'customer', text: `رسالة ${seed}-${i}`, at: cairo(Date.UTC(2026, 11, 1, 8) + i * 60000) }));
  const { wf } = waTurn();
  const blocksFor = (h) => {
    const ex = new Execution();
    ex.record('Code: Normalize Inbound', [{ received_at: new Date().toISOString() }]);
    const loaded = { ctx: { customer_id: 7, wa_jid: 'x', history: h.concat([{ role: 'customer', text: 'جديد', at: minutesAgo(0) }]) }, merged_text: 'جديد', claimed_count: 1, batch_id: 'b', max_buffer_id: 1 };
    return ex.code(wf, 'Code: Build Agent Input', [loaded])[0].json.chat_blocks;
  };
  // a short chat: every complete block is still there, word for word, two messages later
  const a = blocksFor(chat(14));
  const b = blocksFor(chat(16));
  assert.ok(a.length >= 2, 'the chat is split into blocks');
  assert.ok(a[0].startsWith('<CONVERSATION_HISTORY>\n[') && a.slice(1).every((x) => x.startsWith('[')));
  assert.deepEqual(b.slice(0, a.length - 1), a.slice(0, -1));
  // long chats (the last 40 messages, as Load Context gives them) start at a milestone,
  // so most turns keep the same start
  let kept = 0, turns = 0;
  for (let seed = 1; seed <= 10; seed++) {
    for (let n = 30; n < 70; n += 4) {
      const x = blocksFor(chat(n, seed).slice(-39));
      const y = blocksFor(chat(n + 2, seed).slice(-39));
      turns++;
      if (x.slice(0, -1).every((blk, i) => y[i] === blk)) kept++;
    }
  }
  assert.ok(kept / turns >= 0.65, `the cached start survived ${kept} of ${turns} turns`);
});

// ------------------------------------------------------------------ Meta turn

test('Meta: the template is filled in as before and the run reaches the desk', () => {
  const wf = buildMeta(metaWorkflow());
  const ex = new Execution();
  ex.record('Code: Build Agent Input', [{
    customer_id: 9, jid: 'ig:123', psid: '123', channel: 'instagram', platform: 'instagram', kind: 'dm',
    post_context: 'Direct DM — no post context.', name: null, sender_name: 'Mona', profile: { facts: { city: 'Giza' } },
    incoming_text: 'بكام؟', message_count_in_batch: 2, received_at: new Date(Date.now() - 8000).toISOString(),
  }]);
  const p = ex.code(wf, 'Code: Agent Prompt', ex.$('Code: Build Agent Input').all())[0].json;
  assert.equal(p.agent_prompt,
    '<POST_CONTEXT>\nDirect DM — no post context.\n</POST_CONTEXT>\nname: Mona\nfacts: {"city":"Giza"}\nA `tick` and ${not} a placeholder, path C:\\temp\n<NEW_CUSTOMER_MESSAGE>\nبكام؟\n</NEW_CUSTOMER_MESSAGE>');
  const r = runLoop(ex, wf, { answers: [answer({ text: 'السعر 25,000 جنيه' })] });
  const req = ex.$('Code: Agent Request').first().json.body;
  assert.equal(req.prompt_cache_key, '2b-meta-agent');
  assert.equal(req.input[1].content.length, 1);
  assert.equal(req.input[1].content[0].text, p.agent_prompt);
  assert.equal(r.fin.ok, true);
  const fmt = ex.code(wf, 'Code: Format Social Reply', [{}])[0].json;
  assert.equal(fmt.model_name, MODEL);
  ex.record('HTTP: Send DM', [{ recipient_id: '123', message_id: 'm1' }]);
  ex.record('Postgres: Log Outbound', [{ run_id: 5 }]);
  const run = ex.code(wf, 'Code: AI Run Record', [{}])[0].json.runs[0];
  assert.equal(run.channel, 'instagram');
  assert.equal(run.external_id, '123');
  assert.equal(run.customer_name, 'Mona');
  assert.equal(run.outcome, 'sent');
  assert.equal(run.messages_in, 2);
  assert.equal(run.llm_calls, 1);
});

test('Meta: a failed DM is recorded as failed with the reason', () => {
  const wf = buildMeta(metaWorkflow());
  const ex = new Execution();
  ex.record('Code: Build Agent Input', [{ customer_id: 9, psid: '5', channel: 'messenger', incoming_text: 'hi', message_count_in_batch: 1 }]);
  ex.code(wf, 'Code: Agent Prompt', ex.$('Code: Build Agent Input').all());
  runLoop(ex, wf, { answers: [answer({ text: 'أهلاً' })] });
  ex.code(wf, 'Code: Format Social Reply', [{}]);
  ex.record('HTTP: Send DM', [{ error: { message: '(#10) This message is sent outside of allowed window.' } }]);
  ex.record('Postgres: Log Outbound', [{ run_id: 6 }]);
  const run = ex.code(wf, 'Code: AI Run Record', [{}])[0].json.runs[0];
  assert.equal(run.channel, 'messenger');
  assert.equal(run.outcome, 'failed');
  assert.match(run.error, /^Sending failed: \(#10\)/);
});
