// Small stand-ins for the two agent workflows (same node names and wiring as the real
// ones, made-up addresses and credentials) and a tiny n8n to run their Code nodes.

const node = (name, type, parameters = {}, extra = {}) => ({
  id: name, name, type, typeVersion: 2, position: [0, 0], parameters, ...extra,
});
const pgCred = { postgres: { id: 'pg1', name: 'Postgres account' } };
const deskCred = { httpHeaderAuth: { id: 'desk1', name: 'Desk ingest' } };
const main = (...targets) => ({ main: [targets.map((t) => ({ node: t, type: 'main', index: 0 }))] });
const mainN = (...outs) => ({ main: outs.map((o) => (Array.isArray(o) ? o : [o]).map((t) => ({ node: t, type: 'main', index: 0 }))) });
const tool = (name) => ({ ai_tool: [[{ node: 'AI Agent', type: 'ai_tool', index: 0 }]] });

const TOOLS = [
  node('find_products', 'n8n-nodes-base.postgresTool', {
    descriptionType: 'manual', toolDescription: 'Search the catalog.', operation: 'executeQuery',
    query: "SELECT agent.fn_search_products(NULLIF($1::jsonb->>'keywords','')) AS results;",
    options: { queryReplacement: "={{ JSON.stringify({ keywords: $fromAI('keywords', 'Product name e.g. \"Lenovo Legion\". Empty if none.', 'string', ''), budget_max: $fromAI('budget_max', 'Upper budget, digits only.', 'string', '') }) }}" },
  }, { credentials: pgCred }),
  node('product_details', 'n8n-nodes-base.postgresTool', {
    descriptionType: 'manual', toolDescription: 'Full details of one product.', operation: 'executeQuery',
    query: "SELECT agent.fn_product_details(($1::jsonb->>'customer_id')::bigint, ($1::jsonb->>'product_id')::bigint) AS details;",
    options: { queryReplacement: "={{ JSON.stringify({ customer_id: $('Code: Build Agent Input').first().json.customer_id, product_id: $fromAI('product_id', 'The numeric product id.', 'number') }) }}" },
  }, { credentials: pgCred }),
  node('list_categories', 'n8n-nodes-base.postgresTool', {
    descriptionType: 'manual', toolDescription: 'List categories.', operation: 'executeQuery',
    query: 'SELECT agent.fn_list_categories() AS categories;', options: {},
  }, { credentials: pgCred }),
  node('handoff_to_human', 'n8n-nodes-base.httpRequestTool', {
    toolDescription: 'Hand this customer to a colleague.', method: 'POST', url: 'https://desk.example.test/api/ingest/handoff',
    authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth', sendBody: true, specifyBody: 'json',
    jsonBody: "={{ JSON.stringify({ category: $fromAI('category', 'One of: sales, complaint.', 'string'), summary: $fromAI('summary', 'Short note.', 'string'), history: ((($('Postgres: Load Context').first().json.ctx) || {}).history || []).slice(-20) }) }}",
    options: { timeout: 10000 },
  }, { credentials: deskCred, typeVersion: 4.2 }),
];
const toolConnections = Object.fromEntries(TOOLS.map((t) => [t.name, tool(t.name)]));

// The three tools V5 turns into hidden tags (the real agents have them; V4 kept them).
const TAG_TOOLS = [
  node('send_product_photos', 'n8n-nodes-base.postgresTool', {
    descriptionType: 'manual', toolDescription: 'Queue the product photos.', operation: 'executeQuery',
    query: "SELECT agent.fn_queue_images(($1::jsonb->>'customer_id')::bigint, ($1::jsonb->>'product_id')::bigint) AS result;",
    options: { queryReplacement: "={{ JSON.stringify({ customer_id: $('Code: Build Agent Input').first().json.customer_id, product_id: $fromAI('product_id', 'Product id.', 'number') }) }}" },
  }, { credentials: pgCred }),
  node('get_product_link', 'n8n-nodes-base.postgresTool', {
    descriptionType: 'manual', toolDescription: 'The product link.', operation: 'executeQuery',
    query: "SELECT agent.fn_get_link(($1::jsonb->>'customer_id')::bigint, ($1::jsonb->>'product_id')::bigint) AS result;",
    options: { queryReplacement: "={{ JSON.stringify({ customer_id: $('Code: Build Agent Input').first().json.customer_id, product_id: $fromAI('product_id', 'Product id.', 'number') }) }}" },
  }, { credentials: pgCred }),
  node('update_customer_profile', 'n8n-nodes-base.postgresTool', {
    descriptionType: 'manual', toolDescription: 'Save what you learned.', operation: 'executeQuery',
    query: "SELECT agent.fn_update_profile(($1::jsonb->>'customer_id')::bigint, NULLIF($1::jsonb->>'stage','')) AS result;",
    options: { queryReplacement: "={{ JSON.stringify({ customer_id: $('Code: Build Agent Input').first().json.customer_id, stage: $fromAI('stage', 'Stage.', 'string', '') }) }}" },
  }, { credentials: pgCred }),
];
const SYSTEM_V4 = `=You are Ziad, a sales assistant.
# TOOLS
Call tools silently; never tell the customer you are checking. When two calls don't depend on each other (for example update_customer_profile and find_products, or product_details for two products), make them in the same step.
- product_details: right before you describe a product. It tells you what was already shared.
- send_product_photos: once per product, in the turn you present it. force = true only when they ask to see the photos again.
- get_product_link: only on buying intent (how to buy, "هاخده"). The link goes on its own final line.
- update_customer_profile: in the same turn you learn a budget or a use, and whenever you ask a question (save its key).
# DECISION BOUNDARIES
- sales: a clear commitment to buy. Call get_product_link first and put the link on its own line, even if you sent it before.
# CONTEXT YOU RECEIVE EACH TURN
- CUSTOMER_STATE: introduce, stage, and the product in focus.`;

// tagTools: true for all three, or the names to include (FB/IG has no photos tool)
const tagToolsOf = (tagTools) => (tagTools === true ? TAG_TOOLS : TAG_TOOLS.filter((t) => (tagTools || []).includes(t.name)));
const agentNodes = (text, { tagTools = false } = {}) => [
  node('AI Agent', '@n8n/n8n-nodes-langchain.agent', {
    promptType: 'define', text, options: { systemMessage: tagTools ? SYSTEM_V4 : '=You are Ziad, a sales assistant.', maxIterations: 15, returnIntermediateSteps: true },
  }, { onError: 'continueErrorOutput', typeVersion: 1.7, position: [1000, 500] }),
  node('OpenAI Chat Model', '@n8n/n8n-nodes-langchain.lmChatOpenAi', { model: 'gpt-6-luna' },
    { credentials: { openAiApi: { id: 'oa1', name: 'OpenAi account' } } }),
  ...TOOLS,
  ...tagToolsOf(tagTools),
];
const tagConnections = (tagTools) => Object.fromEntries(tagToolsOf(tagTools).map((t) => [t.name, tool(t.name)]));

const FORMAT_CODE = `const src = $('Code: Build Agent Input').first().json;
let text = ($json.output || $json.text || '').toString().trim();
const steps = $json.intermediateSteps || [];
const tools = steps.map(s => s && s.action && s.action.tool).filter(Boolean);
return [{ json: { chunk: text, full_text: text, phone: src.phone, customer_id: src.customer_id, batch_id: src.batch_id, tools_used: tools, model_name: 'gpt-6-luna', latency_ms: 5 } }];`;

// tagTools: the full V3 agent (with the three tools V5 turns into tags), for building V4 then V5.
export function whatsappWorkflow({ tagTools = false } = {}) {
  return {
    name: '2B — WhatsApp AI Sales Agent V3',
    nodes: [
      node('Webhook', 'n8n-nodes-base.webhook'),
      node('Code: Normalize Inbound', 'n8n-nodes-base.code', { jsCode: 'return $input.all();' }),
      node('Postgres: Upsert Customer', 'n8n-nodes-base.postgres', { query: 'SELECT 1' }, { credentials: pgCred }),
      node('HTTP: Desk Mirror', 'n8n-nodes-base.httpRequest', { url: 'https://desk.example.test/api/ingest/message' }, { credentials: deskCred }),
      node('Postgres: Buffer Message', 'n8n-nodes-base.postgres', { query: 'SELECT 1' }, { credentials: pgCred }),
      node('Wait for quiet', 'n8n-nodes-base.wait', { amount: 20 }),
      node('Postgres: Claim Batch', 'n8n-nodes-base.postgres', { operation: 'executeQuery', query: 'SELECT * FROM agent.fn_claim_batch($1)' }, { credentials: pgCred, alwaysOutputData: true }),
      node('IF: Am I Last?', 'n8n-nodes-base.if', {}, { position: [200, 300] }),
      node('Superseded — stop', 'n8n-nodes-base.noOp'),
      node('Read claimed attachments', 'n8n-nodes-base.code', { jsCode: 'return $input.all();' }),
      node('Read attachments in order', 'n8n-nodes-base.splitInBatches'),
      node('Prepare Media', 'n8n-nodes-base.code', { jsCode: 'return $input.all();' }),
      node('Attachment interpretation', 'n8n-nodes-base.code', { jsCode: 'return $input.all();' }),
      node('Combine customer messages', 'n8n-nodes-base.code', { jsCode: 'return $input.all();' }),
      node('Postgres: Load Context', 'n8n-nodes-base.postgres', { operation: 'executeQuery', query: 'SELECT agent.fn_load_context($1, 20) AS ctx' }, { credentials: pgCred }),
      node('Code: Build Agent Input', 'n8n-nodes-base.code', { jsCode: 'return $input.all();' }),
      ...agentNodes("={{ $('Code: Build Agent Input').first().json.agent_prompt }}", { tagTools }),
      node('Code: Format & Chunk Reply', 'n8n-nodes-base.code', { jsCode: FORMAT_CODE }),
      node('HTTP: Send Text', 'n8n-nodes-base.httpRequest', { url: 'https://evo.example.test/message/sendText/x' }),
      node('HTTP: Fallback Reply', 'n8n-nodes-base.httpRequest', { url: 'https://evo.example.test/message/sendText/x' }),
      node('Postgres: Log Outbound', 'n8n-nodes-base.postgres', { operation: 'executeQuery', query: 'WITH logged AS (SELECT 1) INSERT ...', options: {} }, { credentials: pgCred, executeOnce: true }),
    ],
    connections: {
      Webhook: main('Code: Normalize Inbound'),
      'Postgres: Buffer Message': main('Wait for quiet'),
      'Wait for quiet': main('Postgres: Claim Batch'),
      'Postgres: Claim Batch': main('IF: Am I Last?'),
      'IF: Am I Last?': mainN('Read claimed attachments', 'Superseded — stop'),
      'Read claimed attachments': main('Combine customer messages'),
      'Combine customer messages': main('Postgres: Load Context'),
      'Postgres: Load Context': main('Code: Build Agent Input'),
      'Code: Build Agent Input': main('AI Agent'),
      'AI Agent': mainN('Code: Format & Chunk Reply', 'HTTP: Fallback Reply'),
      'Code: Format & Chunk Reply': main('HTTP: Send Text'),
      'HTTP: Send Text': main('Postgres: Log Outbound'),
      'OpenAI Chat Model': { ai_languageModel: [[{ node: 'AI Agent', type: 'ai_languageModel', index: 0 }]] },
      ...toolConnections,
      ...tagConnections(tagTools),
    },
    settings: { executionOrder: 'v1', saveDataSuccessExecution: 'all' },
  };
}

// tagTools: the full agent as V4 left it (tag tools, the real Load Context, the chat
// history in the template), for building V5.
export function metaWorkflow({ tagTools = false } = {}) {
  const B = "$('Code: Build Agent Input').first().json";
  const history = tagTools ? `<CONVERSATION_HISTORY last_25>\n{{ ${B}.history_text }}\n</CONVERSATION_HISTORY>\n\n` : '';
  return {
    name: '2B — Meta Comments & DM Agent (FB + IG)',
    nodes: [
      node('Postgres: Load Context', 'n8n-nodes-base.postgres', {
        operation: 'executeQuery',
        query: "SELECT agent.fn_load_context($1::jsonb->>'jid', 25)                    AS ctx,\n       agent.fn_social_last_post(($1::jsonb->>'customer_id')::bigint)    AS post_ctx,\n       $1::jsonb->>'merged_text'                                         AS merged_text;",
      }, { credentials: pgCred }),
      node('Code: Build Agent Input', 'n8n-nodes-base.code', { jsCode: 'return $input.all();' }),
      ...agentNodes(`=<POST_CONTEXT>\n{{ ${B}.post_context }}\n</POST_CONTEXT>\nname: {{ ${B}.name || ${B}.sender_name || 'غير معروف' }}\nfacts: {{ JSON.stringify(${B}.profile?.facts || {}) }}\nA \`tick\` and \${not} a placeholder, path C:\\temp\n${history}<NEW_CUSTOMER_MESSAGE>\n{{ ${B}.incoming_text }}\n</NEW_CUSTOMER_MESSAGE>`, { tagTools: tagTools && ['get_product_link', 'update_customer_profile'] }),
      node('Code: Format Social Reply', 'n8n-nodes-base.code', { jsCode: FORMAT_CODE.replace("'gpt-6-luna'", "'gpt-5.6-luna'") }),
      node('HTTP: Send DM', 'n8n-nodes-base.httpRequest', { url: 'https://graph.example.test/me/messages' }),
      node('HTTP: Fallback DM', 'n8n-nodes-base.httpRequest', { url: 'https://graph.example.test/me/messages' }),
      node('Postgres: Log Outbound', 'n8n-nodes-base.postgres', { operation: 'executeQuery', query: 'WITH logged AS (SELECT 1) INSERT ...', options: {} }, { credentials: pgCred }),
      node('HTTP: Desk Mirror', 'n8n-nodes-base.httpRequest', { url: 'https://desk.example.test/api/ingest/message' }, { credentials: deskCred }),
    ],
    connections: {
      'Postgres: Load Context': main('Code: Build Agent Input'),
      'Code: Build Agent Input': main('AI Agent'),
      'AI Agent': mainN('Code: Format Social Reply', 'HTTP: Fallback DM'),
      'Code: Format Social Reply': main('HTTP: Send DM'),
      'HTTP: Send DM': main('Postgres: Log Outbound'),
      'OpenAI Chat Model': { ai_languageModel: [[{ node: 'AI Agent', type: 'ai_languageModel', index: 0 }]] },
      ...toolConnections,
      ...tagConnections(tagTools && ['get_product_link', 'update_customer_profile']),
    },
    settings: { executionOrder: 'v1' },
  };
}

// ---------------------------------------------------------------- a tiny n8n

// Every node's output per run, the way $('Node') reads it in n8n: first() and all()
// default to the node's latest run; all(0, i) throws for a run that never happened.
export class Execution {
  constructor({ id = '4242', workflowId = 'wf-test' } = {}) {
    this.id = id;
    this.workflowId = workflowId;
    this.runs = {};
  }
  record(name, items) {
    (this.runs[name] ||= []).push(items.map((x) => (x && x.json ? x : { json: x })));
  }
  $ = (name) => {
    const runs = this.runs[name];
    const pick = (run) => {
      if (!runs) throw new Error(`Referenced node is unexecuted: ${name}`);
      const items = runs[run == null ? runs.length - 1 : run];
      if (!items) throw new Error(`No run ${run} of ${name}`);
      return items;
    };
    return {
      isExecuted: !!runs,
      first: (branch, run) => pick(run)[0],
      all: (branch, run) => pick(run),
    };
  };
  // runs a Code node (run once for all items) and records what it returned
  code(wf, name, input, { runIndex = 0 } = {}) {
    const n = wf.nodes.find((x) => x.name === name);
    if (!n) throw new Error(`no node ${name}`);
    const fn = new Function('$', '$input', '$json', '$execution', '$workflow', '$runIndex', n.parameters.jsCode);
    const items = input.map((x) => (x && x.json ? x : { json: x }));
    let out = fn(this.$, { first: () => items[0], all: () => items }, items[0]?.json, { id: this.id }, { id: this.workflowId }, runIndex);
    out = (Array.isArray(out) ? out : [out]).map((x) => (x && x.json ? x : { json: x }));
    this.record(name, out);
    return out;
  }
}

// One Responses API answer, as the HTTP Request node gives it (full response).
let seq = 0;
export function answer({ text, calls = [], usage = {}, status = 200, model = 'gpt-6-luna-2026-11-01', incomplete } = {}) {
  const output = [{ type: 'reasoning', id: 'rs_' + ++seq, encrypted_content: 'enc' + seq, summary: [] }];
  for (const c of calls) {
    output.push({ type: 'function_call', id: 'fc_' + ++seq, call_id: c.call_id || 'call_' + seq, name: c.name, arguments: typeof c.args === 'string' ? c.args : JSON.stringify(c.args || {}) });
  }
  if (text != null) output.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });
  return {
    statusCode: status,
    headers: {},
    body: {
      id: 'resp_' + seq, model, status: incomplete ? 'incomplete' : 'completed',
      ...(incomplete ? { incomplete_details: { reason: incomplete } } : {}),
      output,
      usage: {
        input_tokens: usage.input ?? 5000,
        input_tokens_details: { cached_tokens: usage.cached ?? 4000, cache_write_tokens: usage.cache_write ?? 600 },
        output_tokens: usage.output ?? 300,
        output_tokens_details: { reasoning_tokens: usage.reasoning ?? 120 },
        total_tokens: (usage.input ?? 5000) + (usage.output ?? 300),
      },
    },
  };
}

// Runs the agent loop the way the workflow's wiring does: Agent Request → (check) →
// OpenAI → Agent Step → Turn State → Switch → tool → Tool Result → Turn State → …
export function runLoop(ex, wf, { answers, tools = {}, beforeCall } = {}) {
  const queue = answers.slice();
  let input = ex.runs['Code: Agent Prompt'] ? ex.$('Code: Agent Prompt').all() : ex.$('Code: Build Agent Input').all();
  const toolNames = [];
  for (let guard = 0; guard < 60; guard++) {
    const req = ex.code(wf, 'Code: Agent Request', input);
    if (beforeCall && beforeCall(req[0].json) === 'drop') return { dropped: true };
    const res = queue.shift();
    if (!res) throw new Error('the loop asked OpenAI more often than the test expected');
    ex.record('HTTP: OpenAI', [res]);
    let st = ex.code(wf, 'Code: Agent Step', [res]);
    for (;;) {
      ex.record('Turn State', st);
      const { next } = st[0].json;
      if (next === 'done') {
        const fin = ex.code(wf, 'Code: Agent Finish', st);
        return { fin: fin[0].json, toolNames, left: queue.length };
      }
      if (next === 'again') { input = st; break; }
      toolNames.push(next);
      const impl = tools[next];
      if (!impl) throw new Error('no fake for tool ' + next);
      const out = impl(st[0].json.tool_args);
      ex.record(next, Array.isArray(out) ? out : [out]);
      st = ex.code(wf, 'Code: Agent Tool Result', Array.isArray(out) ? out : [out]);
    }
  }
  throw new Error('the loop never ended');
}
