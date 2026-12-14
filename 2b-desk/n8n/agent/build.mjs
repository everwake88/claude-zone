#!/usr/bin/env node
// Builds the V4 agents from your current n8n workflow files:
//   - n8n calls OpenAI itself (HTTP Request, Responses API) in a small tool loop instead
//     of the AI Agent node, so every answer carries OpenAI's exact token usage;
//   - each turn sends that usage to the desk's AI costs page as it ends (no collector);
//   - the reply is saved in the agent database again (the old Log Outbound skipped it);
//   - WhatsApp only: one reply per burst (10 s wait; a reply the customer overtook is
//     dropped and the next one answers everything).
//
//   node build.mjs whatsapp "<WhatsApp agent V3>.json" "<out>.json"
//   node build.mjs meta     "<Meta Comments & DM agent>.json" "<out>.json"
//
// The files you pass in hold your addresses and credentials; the output does too, so keep
// both out of git. Nothing here contains them.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const readNode = (f) => fs.readFileSync(path.join(here, 'nodes', f), 'utf8');

export const MODEL = 'gpt-6-luna';
export const EFFORT = 'medium';
export const MAX_OUTPUT_TOKENS = 4000;
export const MAX_ROUNDS = 10;

// WhatsApp's Build Agent Input: the prompt helpers, then the node.
// V9: a config ({ brand }) names the store Ziad introduces himself from (2B without one).
export const waInputCode = (config) => (config ? `const CONFIG = ${JSON.stringify(config)};\n` : '')
  + readNode('prompt_shared.js') + '\n' + readNode('wa_build_agent_input.js');

// A Code node's source: its CONFIG, the shared helpers, then the node itself.
export function codeOf(file, config) {
  return (config ? `const CONFIG = ${JSON.stringify(config)};\n` : '') + readNode('shared.js') + '\n' + readNode(file);
}

export const idOf = (name) => {
  const h = crypto.createHash('sha1').update('2b-v4:' + name).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

// ---------------------------------------------------------------- $fromAI → tool schema

// Every $fromAI('key', 'description', 'type', default) call in an expression.
export function fromAICalls(src) {
  const out = [];
  let i = 0;
  while ((i = src.indexOf('$fromAI(', i)) !== -1) {
    let j = i + 8;
    const args = [];
    for (;;) {
      while (/\s/.test(src[j])) j++;
      if (src[j] === ')') { j++; break; }
      if (src[j] === "'" || src[j] === '"' || src[j] === '`') {
        const q = src[j];
        let k = j + 1;
        let s = '';
        while (k < src.length && src[k] !== q) {
          if (src[k] === '\\') { const c = src[k + 1]; s += c === 'n' ? '\n' : c === 't' ? '\t' : c; k += 2; } else { s += src[k]; k++; }
        }
        args.push({ literal: s });
        j = k + 1;
      } else {
        let k = j;
        while (k < src.length && src[k] !== ',' && src[k] !== ')') k++;
        args.push({ raw: src.slice(j, k).trim() });
        j = k;
      }
      while (/\s/.test(src[j])) j++;
      if (src[j] === ',') j++;
    }
    out.push({ start: i, end: j, args });
    i = j;
  }
  return out;
}

const JSON_TYPES = { string: 'string', number: 'number', boolean: 'boolean', json: 'object' };
const argValue = (a) => (a == null ? undefined : 'literal' in a ? a.literal : a.raw);

// Replaces each $fromAI(...) with the matching argument the model gave this tool call.
export function withToolArgs(expr) {
  const calls = fromAICalls(expr);
  let out = '';
  let at = 0;
  for (const c of calls) {
    const key = argValue(c.args[0]);
    const dflt = c.args[3];
    const fallback = dflt == null ? '' : ` ?? ${'literal' in dflt ? JSON.stringify(dflt.literal) : dflt.raw}`;
    out += expr.slice(at, c.start) + `($json.tool_args[${JSON.stringify(key)}]${fallback})`;
    at = c.end;
  }
  return out + expr.slice(at);
}

// The OpenAI function definition of one n8n tool node.
const stringsIn = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(stringsIn) : []);

export function toolSchema(node) {
  const p = node.parameters || {};
  const properties = {};
  const required = [];
  for (const c of stringsIn(p).flatMap(fromAICalls)) {
    const key = argValue(c.args[0]);
    if (!key || properties[key]) continue;
    properties[key] = { type: JSON_TYPES[argValue(c.args[2])] || 'string', description: argValue(c.args[1]) || '' };
    if (c.args.length < 4) required.push(key);
  }
  return {
    type: 'function',
    name: node.name,
    description: p.toolDescription || p.description || '',
    strict: false,
    parameters: { type: 'object', additionalProperties: false, required, properties },
  };
}

// The tool node as a normal node of the loop: same query or request, arguments from the model.
function toolNode(node) {
  const params = JSON.parse(JSON.stringify(node.parameters || {}));
  delete params.toolDescription;
  delete params.descriptionType;
  delete params.description;
  const walk = (o) => {
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === 'string' && v.includes('$fromAI(')) o[k] = withToolArgs(v);
      else if (v && typeof v === 'object') walk(v);
    }
  };
  walk(params);
  return {
    parameters: params,
    type: node.type.replace(/Tool$/, ''),
    typeVersion: node.typeVersion,
    credentials: node.credentials,
    onError: 'continueRegularOutput',
    alwaysOutputData: true,
  };
}

// ---------------------------------------------------------------- workflow editing

export class Flow {
  constructor(wf) { this.wf = wf; }
  node(name) {
    const n = this.wf.nodes.find((x) => x.name === name);
    if (!n) throw new Error(`The workflow has no node called "${name}". Is it the right file?`);
    return n;
  }
  has(name) { return this.wf.nodes.some((x) => x.name === name); }
  add(name, spec, position) {
    if (this.has(name)) throw new Error(`"${name}" is already in the workflow: build from the original file, not from a V4 one.`);
    this.wf.nodes.push({ id: idOf(name), name, position, ...spec });
  }
  remove(name) {
    this.wf.nodes = this.wf.nodes.filter((x) => x.name !== name);
    delete this.wf.connections[name];
    for (const types of Object.values(this.wf.connections)) {
      for (const outs of Object.values(types)) {
        for (let i = 0; i < outs.length; i++) outs[i] = (outs[i] || []).filter((t) => t.node !== name);
      }
    }
  }
  // from[output] → to (replaces what that output led to)
  wire(from, to, output = 0) {
    const c = (this.wf.connections[from] ||= {});
    const outs = (c.main ||= []);
    while (outs.length <= output) outs.push([]);
    outs[output] = [{ node: to, type: 'main', index: 0 }];
  }
  addWire(from, to, output = 0) {
    const c = (this.wf.connections[from] ||= {});
    const outs = (c.main ||= []);
    while (outs.length <= output) outs.push([]);
    if (!outs[output].some((t) => t.node === to)) outs[output].push({ node: to, type: 'main', index: 0 });
  }
  toolsOf(agent) {
    return this.wf.nodes.filter((n) => (this.wf.connections[n.name]?.ai_tool || []).some((o) => (o || []).some((t) => t.node === agent)));
  }
  modelOf(agent) {
    return this.wf.nodes.find((n) => (this.wf.connections[n.name]?.ai_languageModel || []).some((o) => (o || []).some((t) => t.node === agent)));
  }
}

export const code = (jsCode, extra = {}) => ({ parameters: { jsCode }, type: 'n8n-nodes-base.code', typeVersion: 2, ...extra });
export const pg = (query, queryReplacement, credentials, extra = {}) => ({
  parameters: { operation: 'executeQuery', query, options: { queryReplacement } },
  type: 'n8n-nodes-base.postgres', typeVersion: 2.6, credentials, ...extra,
});
export const cond = (leftValue, operator, rightValue = '') => ({
  id: idOf('cond:' + leftValue + JSON.stringify(operator) + rightValue), leftValue, rightValue, operator,
});
export const ifNode = (conditions) => ({
  parameters: {
    conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 }, conditions, combinator: 'and' },
    looseTypeValidation: true, options: {},
  },
  type: 'n8n-nodes-base.if', typeVersion: 2.2,
});
export const isTrue = (expr) => cond(expr, { type: 'boolean', operation: 'true', singleValue: true });
export const equals = (expr, value) => cond(expr, { type: 'string', operation: 'equals' }, value);

export function switchNode(outputs) {
  return {
    parameters: {
      rules: {
        values: outputs.map((key) => ({
          conditions: {
            options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
            conditions: [equals('={{ $json.next }}', key)], combinator: 'and',
          },
          renameOutput: true, outputKey: key,
        })),
      },
      looseTypeValidation: true,
      options: { fallbackOutput: 'extra', renameFallbackOutput: 'done' },
    },
    type: 'n8n-nodes-base.switch', typeVersion: 3.2,
  };
}

// The reply is logged for real: the old query's WITH part was never read, so Postgres skipped it.
export function logOutboundQuery(finishTurn) {
  return `WITH logged AS (
  SELECT agent.fn_log_outbound(
    ($1::jsonb->>'customer_id')::bigint,
    $1::jsonb->>'full_text',
    ($1::jsonb->>'batch_id')::uuid
  ) AS ok
)${finishTurn ? `,
finished AS (
  SELECT agent.fn_finish_turn($1::jsonb->>'wa_jid', ($1::jsonb->>'batch_id')::uuid) AS ok
)` : ''}
INSERT INTO agent.agent_runs (customer_id, batch_id, input_text, output_text, tools_used, model, latency_ms)
SELECT ($1::jsonb->>'customer_id')::bigint,
       ($1::jsonb->>'batch_id')::uuid,
       $1::jsonb->>'input_text',
       $1::jsonb->>'full_text',
       COALESCE($1::jsonb->'tools_used', '[]'::jsonb),
       $1::jsonb->>'model',
       COALESCE(NULLIF($1::jsonb->>'latency_ms','')::int, 0)
  FROM logged${finishTurn ? ', finished' : ''}
RETURNING id AS run_id;`;
}

// The shared part of both agents: the loop, the tools, the record. Returns the names a
// caller wires up: where the loop starts, where a good reply continues, the fallback.
function buildLoop(f, opt) {
  const agent = f.node('AI Agent');
  const model = f.modelOf('AI Agent');
  if (!model) throw new Error('The AI Agent has no chat model connected.');
  const tools = f.toolsOf('AI Agent');
  if (!tools.length) throw new Error('The AI Agent has no tools connected.');
  const [x, y] = agent.position;
  const openAiCred = model.credentials;
  const instructions = String(agent.parameters?.options?.systemMessage || '').replace(/^=/, '');
  const toolNames = tools.map((t) => t.name);

  const reqConfig = {
    model: MODEL, effort: EFFORT, max_output_tokens: MAX_OUTPUT_TOKENS, cache_key: opt.cacheKey,
    input_node: opt.inputNode, instructions, tools: tools.map(toolSchema),
  };
  f.add('Code: Agent Request', code(codeOf('agent_request.js', reqConfig)), [x, y]);
  f.add('HTTP: OpenAI', {
    parameters: {
      method: 'POST', url: 'https://api.openai.com/v1/responses',
      authentication: 'predefinedCredentialType', nodeCredentialType: 'openAiApi',
      sendBody: true, specifyBody: 'json',
      jsonBody: "={{ JSON.stringify($('Code: Agent Request').first().json.body) }}",
      options: { response: { response: { fullResponse: true, responseFormat: 'json' } }, timeout: 90000 },
    },
    type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, credentials: openAiCred,
    onError: 'continueRegularOutput', alwaysOutputData: true, retryOnFail: true, maxTries: 2, waitBetweenTries: 2000,
  }, [x + 440, y]);
  f.add('Code: Agent Step', code(codeOf('agent_step.js', { tools: toolNames, max_rounds: MAX_ROUNDS })), [x + 660, y]);
  f.add('Turn State', { parameters: {}, type: 'n8n-nodes-base.noOp', typeVersion: 1 }, [x + 880, y]);
  f.add('Switch: Which Tool?', switchNode([...toolNames, 'again']), [x + 1100, y]);
  tools.forEach((t, i) => {
    const spec = toolNode(t);
    f.remove(t.name);
    f.add(t.name, spec, [x + 1360, y - 300 + i * 120]);
    f.wire('Switch: Which Tool?', t.name, i);
    f.wire(t.name, 'Code: Agent Tool Result');
  });
  f.add('Code: Agent Tool Result', code(codeOf('agent_tool_result.js')), [x + 1600, y]);
  f.add('Code: Agent Finish', code(codeOf('agent_finish.js')), [x + 1360, y + 420]);
  f.add('IF: Reply Ready?', ifNode([isTrue('={{ $json.ok }}')]), [x + 1580, y + 420]);
  f.remove('AI Agent');
  f.remove(model.name);

  f.wire('HTTP: OpenAI', 'Code: Agent Step');
  f.wire('Code: Agent Step', 'Turn State');
  f.wire('Turn State', 'Switch: Which Tool?');
  f.wire('Switch: Which Tool?', 'Code: Agent Request', toolNames.length);
  f.wire('Switch: Which Tool?', 'Code: Agent Finish', toolNames.length + 1);
  f.wire('Code: Agent Tool Result', 'Turn State');
  f.wire('Code: Agent Finish', 'IF: Reply Ready?');
  f.addWire(opt.inputNode, 'Code: Agent Request');

  // The turn's record for the desk's AI costs page, at the end of every path.
  const mirror = f.node('HTTP: Desk Mirror');
  const deskUrl = String(mirror.parameters.url).replace(/\/api\/ingest\/message\b.*$/, '/api/ingest/ai-runs');
  f.add('Code: AI Run Record', code(codeOf('ai_run_record.js', opt.record), { onError: 'continueRegularOutput' }), [x + 2700, y + 640]);
  f.add('HTTP: Desk AI Run', {
    parameters: {
      method: 'POST', url: deskUrl,
      authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
      sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json) }}',
      options: { timeout: 10000 },
    },
    type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, credentials: mirror.credentials,
    onError: 'continueRegularOutput',
  }, [x + 2920, y + 640]);
  f.wire('Code: AI Run Record', 'HTTP: Desk AI Run');
  return { x, y, toolNames };
}

// Each turn's numbers now go to the desk as it ends, so n8n no longer needs to keep
// successful executions (failed ones are still kept, for looking into them).
function keepOnlyFailedRuns(wf) {
  wf.settings = { ...(wf.settings || {}), saveDataSuccessExecution: 'none', saveDataErrorExecution: 'all' };
}

// Format & Chunk read the AI Agent's output from $json; now it comes from Agent Finish.
function readFromAgentFinish(f, name) {
  const n = f.node(name);
  const js = n.parameters.jsCode;
  if (js.includes("$('Code: Agent Finish')")) return;
  n.parameters.jsCode = "const $agent = $('Code: Agent Finish').first().json;\n" + js.replace(/\$json\./g, '$agent.')
    .replace(/model_name(\s*):(\s*)'[^']*'/g, `model_name$1:$2'${MODEL}'`);
}

// The reply is saved even if recording it fails, and the turn's costs still reach the desk.
function logOutbound(f, finishTurn) {
  const log = f.node('Postgres: Log Outbound');
  log.parameters.query = logOutboundQuery(finishTurn);
  log.onError = 'continueRegularOutput';
  return log;
}

// ---------------------------------------------------------------- WhatsApp

export function buildWhatsApp(wf) {
  const f = new Flow(wf);
  const pgCred = f.node('Postgres: Claim Batch').credentials;
  const { x, y } = buildLoop(f, {
    cacheKey: '2b-wa-agent',
    inputNode: 'Code: Build Agent Input',
    record: {
      channel: 'whatsapp', input_node: 'Code: Build Agent Input', name_node: 'Code: Normalize Inbound',
      media_node: 'Combine customer messages', drop_node: 'Postgres: Drop Turn', logged_node: 'Postgres: Log Outbound',
      format_node: 'Code: Format & Chunk Reply', send_nodes: ['HTTP: Send Text'], fallback_nodes: ['HTTP: Fallback Reply'],
    },
  });

  // ---- one reply per burst
  f.node('Wait for quiet').parameters = { amount: 10 };
  const claim = f.node('Postgres: Claim Batch');
  claim.parameters.query = "SELECT * FROM agent.fn_claim_turn(\n  $1::jsonb->>'wa_jid',\n  ($1::jsonb->>'buffer_id')::bigint,\n  gen_random_uuid()\n);";
  claim.parameters.options = {
    queryReplacement: "={{ JSON.stringify({ wa_jid: $('Code: Normalize Inbound').first().json.wa_jid, buffer_id: $('Postgres: Buffer Message').first().json.buffer_id }) }}",
  };
  claim.alwaysOutputData = true;
  const lastIf = f.node('IF: Am I Last?');
  const [ix, iy] = lastIf.position;
  f.remove('IF: Am I Last?');
  f.add('IF: Claimed?', ifNode([equals('={{ $json.status }}', 'claimed')]), [ix, iy]);
  f.add('IF: Wait For The Other Reply?', ifNode([
    equals('={{ $json.status }}', 'busy'),
    cond('={{ $runIndex }}', { type: 'number', operation: 'lt' }, 60),
  ]), [ix + 220, iy + 200]);
  f.add('Wait 3s', { parameters: { amount: 3 }, type: 'n8n-nodes-base.wait', typeVersion: 1.1, webhookId: idOf('wait3s-webhook') }, [ix + 440, iy + 200]);
  f.wire('Postgres: Claim Batch', 'IF: Claimed?');
  f.wire('IF: Claimed?', 'Read claimed attachments', 0);
  f.wire('IF: Claimed?', 'IF: Wait For The Other Reply?', 1);
  f.wire('IF: Wait For The Other Reply?', 'Wait 3s', 0);
  f.wire('IF: Wait For The Other Reply?', 'Superseded — stop', 1);
  f.wire('Wait 3s', 'Postgres: Claim Batch');

  const load = f.node('Postgres: Load Context');
  load.parameters.query = 'SELECT agent.fn_load_context($1, 40) AS ctx,\n       $2                            AS merged_text,\n       $3::int                       AS claimed_count,\n       $4::uuid                      AS batch_id,\n       $5::bigint                    AS max_buffer_id;';
  load.parameters.options = {
    queryReplacement: "={{ [$('Code: Normalize Inbound').first().json.wa_jid,$json.merged_text,$json.claimed_count,$json.batch_id,$json.max_buffer_id] }}",
  };
  f.node('Code: Build Agent Input').parameters.jsCode = waInputCode();
  f.node('Attachment interpretation').parameters.jsCode = codeOf('wa_attachment_interpretation.js');
  f.node('Combine customer messages').parameters.jsCode = readNode('wa_combine_messages.js');

  // Before each OpenAI call and before sending: has the customer written again?
  const turnArgs = "={{ [$('Code: Build Agent Input').first().json.wa_jid, $('Code: Build Agent Input').first().json.max_buffer_id] }}";
  const newerQuery = 'SELECT agent.fn_turn_superseded($1, $2::bigint) AS newer;';
  f.add('Postgres: Customer Wrote Again?', pg(newerQuery, turnArgs, pgCred, { alwaysOutputData: true }), [x + 220, y - 200]);
  f.add('IF: Customer Wrote Again?', ifNode([isTrue('={{ $json.newer }}')]), [x + 220, y]);
  f.add('Postgres: Still The Latest?', pg(newerQuery, turnArgs, pgCred, { alwaysOutputData: true }), [x + 1800, y + 420]);
  f.add('IF: Wrote Again Before Sending?', ifNode([isTrue('={{ $json.newer }}')]), [x + 2020, y + 420]);
  f.add('Postgres: Drop Turn', pg('SELECT agent.fn_drop_turn($1, $2::uuid) AS dropped;',
    "={{ [$('Code: Build Agent Input').first().json.wa_jid, $('Code: Build Agent Input').first().json.batch_id] }}",
    pgCred, { onError: 'continueRegularOutput', alwaysOutputData: true }), [x + 2240, y + 200]);
  f.add('Postgres: Finish Turn', pg('SELECT agent.fn_finish_turn($1, $2::uuid) AS finished;',
    "={{ [$('Code: Build Agent Input').first().json.wa_jid, $('Code: Build Agent Input').first().json.batch_id] }}",
    pgCred, { onError: 'continueRegularOutput', alwaysOutputData: true }), [x + 2240, y + 640]);

  f.wire('Code: Agent Request', 'Postgres: Customer Wrote Again?');
  f.wire('Postgres: Customer Wrote Again?', 'IF: Customer Wrote Again?');
  f.wire('IF: Customer Wrote Again?', 'Postgres: Drop Turn', 0);
  f.wire('IF: Customer Wrote Again?', 'HTTP: OpenAI', 1);
  f.wire('IF: Reply Ready?', 'Postgres: Still The Latest?', 0);
  f.wire('IF: Reply Ready?', 'HTTP: Fallback Reply', 1);
  f.wire('Postgres: Still The Latest?', 'IF: Wrote Again Before Sending?');
  f.wire('IF: Wrote Again Before Sending?', 'Postgres: Drop Turn', 0);
  f.wire('IF: Wrote Again Before Sending?', 'Code: Format & Chunk Reply', 1);
  f.wire('HTTP: Fallback Reply', 'Postgres: Finish Turn');
  f.wire('Postgres: Finish Turn', 'Code: AI Run Record');
  f.wire('Postgres: Drop Turn', 'Code: AI Run Record');
  f.wire('Postgres: Log Outbound', 'Code: AI Run Record');

  readFromAgentFinish(f, 'Code: Format & Chunk Reply');
  const log = logOutbound(f, true);
  log.parameters.options = {
    queryReplacement: "={{ JSON.stringify({ customer_id: $('Code: Format & Chunk Reply').first().json.customer_id, wa_jid: $('Code: Build Agent Input').first().json.wa_jid, full_text: $('Code: Format & Chunk Reply').first().json.full_text, batch_id: $('Code: Format & Chunk Reply').first().json.batch_id, input_text: $('Code: Build Agent Input').first().json.incoming_text, tools_used: $('Code: Format & Chunk Reply').first().json.tools_used, model: $('Code: Format & Chunk Reply').first().json.model_name, latency_ms: $('Code: Format & Chunk Reply').first().json.latency_ms }) }}",
  };

  keepOnlyFailedRuns(wf);
  wf.name = String(wf.name || '2B — WhatsApp AI Sales Agent').replace(/\s*V\d+\b.*$/, '') + ' V4 (exact AI costs)';
  return wf;
}

// ---------------------------------------------------------------- Meta (FB + IG)

// The Meta agent's prompt is an n8n template; the loop needs it as text.
function templateToJs(template) {
  const t = String(template).replace(/^=/, '');
  let out = '';
  let at = 0;
  for (const m of t.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
    out += t.slice(at, m.index).replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
    out += '${(' + m[1].trim() + ') ?? ""}';
    at = m.index + m[0].length;
  }
  out += t.slice(at).replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
  return '`' + out + '`';
}

export function buildMeta(wf) {
  const f = new Flow(wf);
  const prompt = f.node('AI Agent').parameters.text;
  const [ax, ay] = f.node('AI Agent').position;
  f.add('Code: Agent Prompt', code(
    '// The words the model reads this turn (the same template the AI Agent node had).\n' +
    `return [{ json: { ...$('Code: Build Agent Input').first().json, agent_prompt: ${templateToJs(prompt)} } }];`,
  ), [ax - 220, ay + 200]);
  buildLoop(f, {
    cacheKey: '2b-meta-agent',
    inputNode: 'Code: Agent Prompt',
    record: {
      channel: 'meta', input_node: 'Code: Build Agent Input', name_node: null, media_node: null, drop_node: null,
      logged_node: 'Postgres: Log Outbound', format_node: 'Code: Format Social Reply',
      send_nodes: ['HTTP: Private Reply', 'HTTP: Send DM', 'HTTP: Send DM Part 2'], fallback_nodes: ['HTTP: Fallback DM'],
    },
  });
  // Build Agent Input → Agent Prompt → the loop
  f.addWire('Code: Build Agent Input', 'Code: Agent Prompt');
  f.wire('Code: Agent Prompt', 'Code: Agent Request');
  f.wire('Code: Agent Request', 'HTTP: OpenAI');
  f.wire('IF: Reply Ready?', 'Code: Format Social Reply', 0);
  f.wire('IF: Reply Ready?', 'HTTP: Fallback DM', 1);
  f.wire('HTTP: Fallback DM', 'Code: AI Run Record');
  f.wire('Postgres: Log Outbound', 'Code: AI Run Record');
  readFromAgentFinish(f, 'Code: Format Social Reply');
  logOutbound(f, false);

  keepOnlyFailedRuns(wf);
  wf.name = String(wf.name || '2B — Meta Comments & DM Agent (FB + IG)') + ' V4 (exact AI costs)';
  return wf;
}

// ---------------------------------------------------------------- command line

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [kind, input, output] = process.argv.slice(2);
  if (!['whatsapp', 'meta'].includes(kind) || !input || !output) {
    console.error('Usage: node build.mjs whatsapp|meta <your workflow>.json <out>.json');
    process.exit(1);
  }
  const wf = JSON.parse(fs.readFileSync(input, 'utf8'));
  for (const k of ['id', 'versionId', 'meta', 'pinData', 'active', 'shared', 'tags', 'triggerCount']) delete wf[k];
  const out = kind === 'whatsapp' ? buildWhatsApp(wf) : buildMeta(wf);
  fs.writeFileSync(output, JSON.stringify(out, null, 2));
  console.log(`Wrote ${output}: ${out.nodes.length} nodes.`);
}
