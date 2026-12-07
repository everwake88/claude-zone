// Runs the Code nodes of ai-cost-collector.json on sample n8n executions.
//   node --test n8n/ai-cost-collector.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cleanRun, costOf, DEFAULT_PRICES } from '../server/src/aicosts.js';

const wf = JSON.parse(fs.readFileSync(new URL('./ai-cost-collector.json', import.meta.url), 'utf8'));
const codeOf = (name) => wf.nodes.find((n) => n.name === name).parameters.jsCode;

function runCode(name, input, nodes = {}) {
  const items = input.map((json) => ({ json }));
  const $input = { all: () => items, first: () => items[0] };
  const $ = (node) => {
    const list = (nodes[node] || []).map((json) => ({ json }));
    return { all: () => list, first: () => list[0] };
  };
  return new Function('$input', '$', `return (function () {\n${codeOf(name)}\n})();`)($input, $).map((i) => i.json);
}

const WA = 'z7gaes4qQCghR4og';
const META = 'PxWjWEO28Q0dHHlt';
const main = (...jsons) => ({ main: [jsons] });
const nodeRun = (data, startTime = 0, extra = {}) => ({ startTime, executionStatus: 'success', data, ...extra });
const llmRun = (startTime, { input, output, cacheRead, reasoning, model = 'gpt-6-luna', tokenUsage = true, estimate = false }) =>
  nodeRun({
    ai_languageModel: [[{
      json: {
        response: {
          generations: [[{
            text: '',
            message: cacheRead == null && !reasoning ? undefined : {
              lc: 1,
              kwargs: {
                usage_metadata: {
                  input_tokens: input, output_tokens: output,
                  input_token_details: { cache_read: cacheRead },
                  output_token_details: { reasoning },
                },
                response_metadata: { model_name: model },
              },
            },
          }]],
        },
        ...(tokenUsage ? { tokenUsage: { promptTokens: input, completionTokens: output, totalTokens: input + output } } : {}),
        ...(estimate ? { tokenUsageEstimate: { promptTokens: input, completionTokens: output, totalTokens: input + output } } : {}),
      },
    }]],
  }, startTime);
const toolRun = (startTime) => nodeRun({ ai_tool: [[{ json: { response: '[]' } }]] }, startTime);

const waInput = (extra = {}) => ({
  customer_id: 42, wa_jid: '201000000001@s.whatsapp.net', name: null,
  incoming_text: 'عايز لابتوب\nفي حدود 30 ألف', message_count_in_batch: 2, ...extra,
});
const execution = (id, workflowId, runData, extra = {}) => ({
  id: String(id), workflowId, status: 'success', startedAt: '2026-12-07T10:00:00.000Z', stoppedAt: '2026-12-07T10:00:31.000Z',
  data: { resultData: { runData } }, ...extra,
});

const EXECUTIONS = [
  // Sent, with a photo the agent looked at, two model calls and one tool.
  execution(1001, WA, {
    'Code: Normalize Inbound': [nodeRun(main({ json: { push_name: 'Omar' } }))],
    'Code: Build Agent Input': [nodeRun(main({ json: waInput() }))],
    'Look At Photo (OpenAI)': [nodeRun(main({ json: { model: 'gpt-4o-mini-2024-07-18', choices: [{}], usage: { prompt_tokens: 1400, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 0 } } } }))],
    'OpenAI Chat Model': [
      llmRun(10, { input: 6100, output: 80, cacheRead: 0, reasoning: 40 }),
      llmRun(30, { input: 6900, output: 350, cacheRead: 5800, reasoning: 120 }),
    ],
    find_products: [toolRun(20)],
    'AI Agent': [nodeRun({ main: [[{ json: { output: 'أهلاً بحضرتك، معاك زياد من 2B.' } }], []] })],
    'HTTP: Send Text': [nodeRun(main({ json: { key: { id: 'ABC' } } }))],
  }),
  // Dropped: the customer wrote again before it was sent. n8n reported tokenUsage only.
  execution(1002, WA, {
    'Code: Build Agent Input': [nodeRun(main({ json: waInput({ message_count_in_batch: 1 }) }))],
    'OpenAI Chat Model': [llmRun(10, { input: 6000, output: 200 })],
    'AI Agent': [nodeRun({ main: [[{ json: { output: 'السعر 28,999 جنيه' } }], []] })],
    'Postgres: Release Batch': [nodeRun(main({ json: { released: 1 } }))],
  }),
  // Stopped early (a newer message took over): not an AI reply.
  execution(1003, WA, {
    'Code: Normalize Inbound': [nodeRun(main({ json: {} }))],
    'Superseded — stop': [nodeRun(main({ json: {} }))],
  }),
  // Meta: the model timed out; a fallback line went out. Only an estimate.
  execution(1004, META, {
    'Code: Build Agent Input': [nodeRun(main({ json: { customer_id: 7, channel: 'instagram', psid: '999', sender_name: 'Lina', incoming_text: 'بكام؟', message_count_in_batch: 1 } }))],
    'OpenAI Chat Model': [llmRun(10, { input: 5000, output: 0, tokenUsage: false, estimate: true })],
    'AI Agent': [nodeRun({ main: [[], [{ json: { error: { message: 'Request timed out.' } } }]] })],
    'HTTP: Fallback DM': [nodeRun(main({ json: { message_id: 'm1' } }))],
  }, { status: 'success' }),
  // The reply was written but WhatsApp refused it.
  execution(1005, WA, {
    'Code: Build Agent Input': [nodeRun(main({ json: waInput() }))],
    'OpenAI Chat Model': [llmRun(10, { input: 6000, output: 200 })],
    'AI Agent': [nodeRun({ main: [[{ json: { output: 'تمام' } }], []] })],
    'HTTP: Send Text': [nodeRun(main({ json: { error: { message: 'Bad Request' } } }))],
  }),
];

const minutesAgo = (m) => new Date(Date.now() - m * 60_000).toISOString();

test('picks finished executions in order and waits for running ones', () => {
  const agents = runCode('Code: Workflows to check', [{ cursors: { [WA]: 990 } }]);
  assert.deepEqual(agents.map((a) => [a.workflow_id, a.after]), [[WA, 990], [META, 0]]);
  const lists = [
    { data: [
      { id: '1006', workflowId: WA, status: 'running', startedAt: minutesAgo(1) },
      { id: '1005', workflowId: WA, status: 'success', startedAt: minutesAgo(2) },
      { id: '1003', workflowId: WA, status: 'success', startedAt: minutesAgo(3) },
      { id: '1002', workflowId: WA, status: 'success', startedAt: minutesAgo(3) },
      { id: '1001', workflowId: WA, status: 'success', startedAt: minutesAgo(4) },
      { id: '995', workflowId: WA, status: 'waiting', startedAt: minutesAgo(120) }, // stuck: skipped
      { id: '980', workflowId: WA, status: 'success', startedAt: minutesAgo(200) }, // already read
    ] },
    { data: [{ id: '1004', workflowId: META, status: 'error', startedAt: minutesAgo(2) }] },
  ];
  const picked = runCode('Code: Pick new executions', lists, { 'Code: Workflows to check': agents });
  assert.deepEqual(picked.map((p) => p.id), ['1001', '1002', '1003', '1005', '1004']);
  assert.deepEqual(picked[0].cursors, { [WA]: 1005, [META]: 1004 });
  assert.equal(picked[0].url, 'http://localhost:5678/api/v1/executions/1001?includeData=true');

  // A running execution holds the cursor back so it is read once it finishes.
  const waiting = runCode('Code: Pick new executions', [
    { data: [{ id: '1008', workflowId: WA, status: 'success', startedAt: minutesAgo(1) }, { id: '1007', workflowId: WA, status: 'running', startedAt: minutesAgo(1) }] },
    { data: [] },
  ], { 'Code: Workflows to check': agents.map((a) => ({ ...a, after: a.workflow_id === WA ? 1006 : 1004 })) });
  assert.deepEqual(waiting, []);
});

test('summarises tokens, outcome and customer for each execution', () => {
  const agents = runCode('Code: Workflows to check', [{ cursors: {} }]);
  const cursors = { [WA]: 1005, [META]: 1004 };
  const [out] = runCode('Code: Summarise runs', EXECUTIONS, {
    'Code: Workflows to check': agents,
    'Code: Pick new executions': [{ cursors }],
  });
  assert.deepEqual(out.cursors, cursors);
  const byId = Object.fromEntries(out.runs.map((r) => [r.execution_id, r]));
  assert.deepEqual(Object.keys(byId).map(Number), [1001, 1002, 1004, 1005], 'the early stop is skipped');

  const sent = byId[1001];
  assert.equal(sent.outcome, 'sent');
  assert.equal(sent.channel, 'whatsapp');
  assert.equal(sent.external_id, '201000000001@s.whatsapp.net');
  assert.equal(sent.customer_name, 'Omar', 'falls back to the WhatsApp push name');
  assert.equal(sent.customer_ref, '42');
  assert.equal(sent.messages_in, 2);
  assert.equal(sent.llm_calls, 2);
  assert.equal(sent.model, 'gpt-6-luna');
  assert.deepEqual(sent.tools, ['find_products']);
  assert.equal(sent.duration_ms, 31000);
  assert.deepEqual(sent.calls.map((c) => [c.node, c.model, c.input, c.cached, c.output, c.reasoning]), [
    ['OpenAI Chat Model', 'gpt-6-luna', 6100, 0, 80, 40],
    ['OpenAI Chat Model', 'gpt-6-luna', 6900, 5800, 350, 120],
    ['Look At Photo (OpenAI)', 'gpt-4o-mini-2024-07-18', 1400, 0, 100, undefined],
  ]);

  const dropped = byId[1002];
  assert.equal(dropped.outcome, 'dropped');
  assert.equal(dropped.calls[0].cached, undefined, 'cache unknown when n8n reports only tokenUsage');
  assert.equal(dropped.calls[0].estimated, false);

  const meta = byId[1004];
  assert.equal(meta.outcome, 'failed');
  assert.equal(meta.channel, 'instagram');
  assert.equal(meta.external_id, '999');
  assert.equal(meta.customer_name, 'Lina');
  assert.equal(meta.fallback_sent, true);
  assert.equal(meta.error, 'Request timed out.');
  assert.equal(meta.calls[0].estimated, true);

  assert.equal(byId[1005].outcome, 'failed');
  assert.equal(byId[1005].error, 'Sending failed: Bad Request');

  // The desk accepts every row, and prices them.
  for (const r of out.runs) cleanRun(r);
  const k = costOf(cleanRun(sent).calls, DEFAULT_PRICES);
  const expected =
    (6100 * 0.1 + 80 * 0.5) / 1e6 +
    ((6900 - 5800) * 0.1 + 5800 * 0.01 + 350 * 0.5) / 1e6 +
    (1400 * 0.15 + 100 * 0.6) / 1e6;
  assert.ok(Math.abs(k.usd - expected) < 1e-12, `${k.usd} vs ${expected}`);
});

test('the workflow is wired in one line and saves only failed runs of itself', () => {
  const names = wf.nodes.filter((n) => n.type !== 'n8n-nodes-base.stickyNote').map((n) => n.name);
  for (let i = 0; i < names.length - 1; i++) {
    assert.equal(wf.connections[names[i]].main[0][0].node, names[i + 1]);
  }
  assert.equal(wf.settings.saveDataSuccessExecution, 'none');
  for (const n of wf.nodes.filter((x) => x.type === 'n8n-nodes-base.code')) {
    assert.doesNotThrow(() => new Function('$input', '$', n.parameters.jsCode), n.name);
  }
});
