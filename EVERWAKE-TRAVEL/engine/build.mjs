#!/usr/bin/env node
// =====================================================================
// Everwake Travel · engine builder
//
// The engine's code lives in src/ (one file per n8n Code node), its tools in
// tools.mjs and its instructions in prompts/. This script assembles the
// workflows you import into n8n:
//
//   dist/everwake-travel-main.json     the agent, on every channel
//   dist/everwake-travel-outbox.json   everything else that is sent, and the clock
//   dist/everwake-travel-email.json    optional: an agency's mailbox (IMAP) into the same inbox
//
//   node build.mjs
//
// Optional environment:
//   TRV_MODEL           the agent's model                       (default gpt-6-luna)
//   TRV_EFFORT          its reasoning effort                    (default medium)
//   TRV_WAIT_SECONDS    wait for more messages before answering (default 5)
//   TRV_FROM_EMAIL      the address emails are sent from
//   TRV_PG_CRED_ID, TRV_OPENAI_CRED_ID, TRV_SMTP_CRED_ID        n8n credential ids
// =====================================================================
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_TOOLS } from './tools.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const env = process.env;
const MODEL = env.TRV_MODEL || 'gpt-6-luna';
const EFFORT = env.TRV_EFFORT || 'medium';
const WAIT_SECONDS = Number(env.TRV_WAIT_SECONDS || 5);
const FROM_EMAIL = env.TRV_FROM_EMAIL || 'travel@example.com';
const PG = { postgres: { id: env.TRV_PG_CRED_ID || 'EVERWAKE_TRAVEL_DB', name: 'Everwake Travel DB' } };
const OPENAI = { openAiApi: { id: env.TRV_OPENAI_CRED_ID || 'OPENAI', name: 'OpenAi account' } };
const SMTP = { smtp: { id: env.TRV_SMTP_CRED_ID || 'EVERWAKE_TRAVEL_SMTP', name: 'Everwake Travel SMTP' } };

// ---- sources -----------------------------------------------------------
const expand = (code) => code.replace(/^\/\/ @include (\S+)\s*$/gm, (_, f) => readFileSync(join(ROOT, 'src', f), 'utf8').trim());
const prompt = () => readFileSync(join(ROOT, 'prompts', 'agent.md'), 'utf8').trim();
const fill = (code) => code.replace(/__MODEL__/g, MODEL).replace(/__AGENT_EFFORT__/g, EFFORT)
  .replace(/"__AGENT_PROMPT__"/g, () => JSON.stringify(prompt())).replace(/"__AGENT_TOOLS__"/g, () => JSON.stringify(AGENT_TOOLS));
export const src = (p) => fill(expand(readFileSync(join(ROOT, 'src', p), 'utf8'))).trim() + '\n';
const J = (n) => `convert_from(decode($${n}::text, 'base64'), 'UTF8')::jsonb`;   // JSON travels as base64: n8n splits plain parameters at commas

// ---- node builders ----------------------------------------------------------
function uuidOf(s) {
  const h = createHash('sha1').update(s).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
class Workflow {
  constructor(name) { this.name = name; this.nodes = []; this.connections = {}; }
  add(node) {
    node.id = uuidOf(this.name + '::' + node.name);
    if (['n8n-nodes-base.webhook', 'n8n-nodes-base.wait'].includes(node.type)) node.webhookId = uuidOf(this.name + '::hook::' + node.name);
    this.nodes.push(node);
    return node.name;
  }
  link(from, to, output = 0) {
    const c = (this.connections[from] = this.connections[from] || { main: [] });
    while (c.main.length <= output) c.main.push([]);
    c.main[output].push({ node: to, type: 'main', index: 0 });
  }
  chain(...names) { for (let i = 0; i < names.length - 1; i++) this.link(names[i], names[i + 1]); }
  json() {
    return { name: this.name, nodes: this.nodes, pinData: {}, connections: this.connections, active: false,
             settings: { executionOrder: 'v1', binaryMode: 'separate', saveDataSuccessExecution: 'none', saveDataErrorExecution: 'all' }, meta: { templateCredsSetupCompleted: false }, tags: [] };
  }
}
const sticky = (name, content, [x, y], width, height, color = 4) => ({ name, type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: [x, y], parameters: { content, width, height, color } });
const code = (name, file, pos, change = (s) => s) => ({ name, type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, parameters: { jsCode: change(src(file)) } });
const pg = (name, query, params, pos, extra = {}) => ({
  name, type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: pos, credentials: PG,
  parameters: { operation: 'executeQuery', query, options: params ? { queryReplacement: params } : {} }, retryOnFail: true, maxTries: 2, waitBetweenTries: 1000, ...extra });
const iff = (name, expr, pos) => ({
  name, type: 'n8n-nodes-base.if', typeVersion: 2.3, position: pos,
  parameters: { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 3 },
      conditions: [{ id: uuidOf(name + expr), leftValue: `={{ ${expr} }}`, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' }, looseTypeValidation: true, options: {} } });
const route = (name, ways, pos) => ({ name, type: 'n8n-nodes-base.switch', typeVersion: 3.2, position: pos,
  parameters: { rules: { values: ways.map(k => ({ outputKey: k, renameOutput: true, conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
    conditions: [{ id: uuidOf(name + k), leftValue: '={{ $json.next }}', rightValue: k, operator: { type: 'string', operation: 'equals' } }], combinator: 'and' } })) }, options: {} } });
const noop = (name, pos) => ({ name, type: 'n8n-nodes-base.noOp', typeVersion: 1, position: pos, parameters: {} });
// a call whose address, headers and body a Code node prepared
const http = (name, { url, headers, body }, pos, { timeout = 20000, retry = true, full = true } = {}) => ({
  name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: pos,
  parameters: { method: 'POST', url: `={{ ${url} }}`, sendHeaders: true, specifyHeaders: 'json', jsonHeaders: `={{ JSON.stringify(${headers}) }}`,
                sendBody: true, specifyBody: 'json', jsonBody: `={{ JSON.stringify(${body}) }}`,
                options: { timeout, response: { response: { fullResponse: full, neverError: true, responseFormat: 'json' } } } },
  ...(retry ? { retryOnFail: true, maxTries: 2, waitBetweenTries: 1500 } : {}), onError: 'continueRegularOutput', alwaysOutputData: true });

const INN = "$('Read Intake').first().json";
const TURN = `={{ [ ${INN}.conversation_id, ${INN}.message_id ] }}`;

// =========================================================================
export function buildMain() {
  const w = new Workflow('Everwake Travel — Agent');
  w.add(sticky('Sticky — Overview', [
    '## Everwake Travel — the travel consultant on every channel',
    'WhatsApp (Evolution or Cloud API), Instagram, Messenger, email and the website chat all arrive here. **?token=** in the address says which agency and channel it is. **Intake** finds or makes the customer, saves the message and says who answers: the agent, or a colleague who took the chat.',
    `**Agent** (${MODEL}, ${EFFORT} reasoning) works with the agency's own database through its tools: it saves the trip, searches hotels, flights, packages and services, builds offers with exact totals, books and hands over. **Run Tools** runs every call of a round in one trip to the database.`,
    '**Check Reply** compares the reply with what the tools really answered: an amount, a link or a "confirmed" that is not true goes back to be rewritten before anybody sees it.',
    'Webhook: **POST /webhook/everwake-travel?token=<channel token>** — the dashboard (Settings → Channels) shows each channel\'s exact address.'
  ].join('\n\n'), [-1900, -520], 1500, 400));
  w.add(sticky('Sticky — Setup', ['### After import', '1. Pick the **Everwake Travel DB** Postgres credential on every Postgres node.', '2. Pick your OpenAI credential on **Agent Call (OpenAI)**.', '3. Activate. Everything else (channels, keys, the dashboard\'s address) is read from the database.'].join('\n'), [-360, -520], 760, 190, 3));

  // Meta asks once, with a GET, whether the address is ours
  w.add({ name: 'Webhook (Meta Verification)', type: 'n8n-nodes-base.webhook', typeVersion: 2.1, position: [-1800, 420], parameters: { httpMethod: 'GET', path: 'everwake-travel', responseMode: 'responseNode', options: {} } });
  w.add(pg('Is It Our Token?', 'select exists (select 1 from travel.channels where webhook_token = $1::text and active) as ok;', "={{ [ String($json.query['hub.verify_token'] || '-') ] }}", [-1600, 420]));
  w.add({ name: 'Answer Meta', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.4, position: [-1400, 420],
          parameters: { respondWith: 'text', responseBody: "={{ $json.ok ? $('Webhook (Meta Verification)').first().json.query['hub.challenge'] : 'no' }}", options: { responseCode: '={{ $json.ok ? 200 : 403 }}' } } });
  w.chain('Webhook (Meta Verification)', 'Is It Our Token?', 'Answer Meta');

  w.add({ name: 'Webhook (Every Channel)', type: 'n8n-nodes-base.webhook', typeVersion: 2.1, position: [-1800, 0], parameters: { httpMethod: 'POST', path: 'everwake-travel', options: {} } });
  w.add(code('Normalize Inbound', 'main/normalize_inbound.js', [-1600, 0]));
  w.add(iff('Route: A Message?', '!$json.ignorable', [-1400, 0]));
  w.add(noop('Exit: Ignored', [-1200, 180]));
  w.add(pg('Intake', `select travel.intake_all(${J(1)}) as r;`, '={{ [ $json.b64_intake ] }}', [-1200, -20]));
  w.add(code('Read Intake', 'main/read_intake.js', [-1000, -20]));
  w.add(iff('Route: Show Typing?', '$json.has_typing', [-800, -20]));
  w.add({ ...http('Show Typing', { url: '$json.typing.url', headers: '$json.typing.headers', body: '$json.typing.body' }, [-600, -180], { timeout: 1500, retry: false }), notes: 'Never waited for: 1.5 s at most.', notesInFlow: true });
  w.add(iff('Route: A File To Understand?', `${INN}.has_media`, [-400, -20]));
  w.add({ ...http('Understand Files (Dashboard)', { url: `${INN}.media_url`, headers: `{ 'content-type': 'application/json', 'x-engine-secret': ${INN}.engine_secret }`, body: `${INN}.media_body` }, [-200, -180], { timeout: 90000 }),
          notes: 'Voice notes are transcribed, pictures and files read; passports and receipts are filed (encrypted). The dashboard writes what it understood on the message itself.', notesInFlow: false });
  w.add(iff('Route: For The Agent?', `${INN}.agent`, [0, -20]));
  w.add(noop('Exit: A Person Answers', [200, 180]));

  // the turn
  w.add({ name: 'Wait For More Messages', type: 'n8n-nodes-base.wait', typeVersion: 1.1, position: [200, -20], parameters: { resume: 'timeInterval', amount: WAIT_SECONDS, unit: 'seconds' } });
  w.add(pg('Claim Turn', 'select travel.claim_turn($1::uuid, $2::bigint) as r;', TURN, [400, -20]));
  w.add(iff('Route: Newest Message?', '$json.r.go === true', [600, -20]));
  w.add(noop('Exit: A Newer Message Answers', [800, 180]));
  w.add(pg('Load Turn Context', 'select travel.turn_context($1::uuid, $2::bigint) as r;', TURN, [800, -20]));
  w.add(code('Agent Request', 'main/agent_request.js', [1000, -20]));
  const STILL = 'select travel.still_newest($1::uuid, $2::bigint) as r;';
  w.add(pg('Still Newest? (Before AI)', STILL, TURN, [1200, -20]));
  w.add(iff('Route: Go On (AI)?', '$json.r.go === true', [1400, -20]));
  w.add(noop('Exit: They Wrote Again', [1600, 180]));
  w.add({ name: 'Agent Call (OpenAI)', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [1600, -20], credentials: OPENAI,
          parameters: { method: 'POST', url: 'https://api.openai.com/v1/responses', authentication: 'predefinedCredentialType', nodeCredentialType: 'openAiApi', sendBody: true, specifyBody: 'json',
                        jsonBody: "={{ JSON.stringify($('Agent Request').first().json.body) }}", options: { timeout: 120000, response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } } },
          retryOnFail: true, maxTries: 2, waitBetweenTries: 2000, onError: 'continueRegularOutput', alwaysOutputData: true });
  w.add(code('Agent Step', 'main/agent_step.js', [1800, -20]));
  w.add(route('Route: Tools Or Reply?', ['tools', 'again', 'done'], [2000, -20]));
  w.add(pg('Run Tools', `select travel.agent_tools($1::uuid, ${J(2)}) as r;`, `={{ [ ${INN}.conversation_id, $json.b64_calls ] }}`, [2200, -260], { retryOnFail: false, alwaysOutputData: true, onError: 'continueRegularOutput' }));
  w.add(code('Tool Results', 'main/tool_results.js', [2400, -260]));
  w.add(code('Check Reply', 'main/check_reply.js', [2200, 140]));
  w.add(route('Route: Send Or Rewrite?', ['send', 'again'], [2400, 140]));
  w.add(pg('Still Newest? (Before Sending)', STILL, TURN, [2600, 140]));
  w.add(iff('Route: Go On (Send)?', '$json.r.go === true', [2800, 140]));
  w.add(code('Prepare Send', 'main/prepare_send.js', [3000, 140]));
  w.add(iff('Route: Call A Provider?', '$json.call', [3200, 140]));
  w.add(http('Send Reply', { url: '$json.url', headers: '$json.headers', body: '$json.body' }, [3400, 20]));
  w.add(code('Record Reply', 'main/record_reply.js', [3600, 140]));
  w.add(pg('Log Reply', `select travel.log_reply(${J(1)}) as r;`, '={{ [ $json.b64_log ] }}', [3800, 140]));
  w.add(iff('Route: Something Waiting To Go?', `$json.r.ping === true && ${INN}.has_ping`, [4000, 140]));
  w.add({ ...http('Wake The Outbox', { url: `${INN}.ping_url`, headers: `{ 'content-type': 'application/json', 'x-engine-secret': ${INN}.engine_secret }`, body: '{}' }, [4200, 60], { timeout: 5000, retry: false }), notes: 'Photos and automatic messages go out right after the reply.', notesInFlow: true });
  w.add(sticky('Sticky — They wrote again', '### They wrote again\nBefore every AI call and before sending, **Still Newest?** asks whether the customer sent another message after this one, or a colleague took the chat. If so this run stops without replying: the run of their newest message answers everything together.', [1100, 260], 620, 150, 6));

  w.chain('Webhook (Every Channel)', 'Normalize Inbound', 'Route: A Message?');
  w.link('Route: A Message?', 'Intake', 0); w.link('Route: A Message?', 'Exit: Ignored', 1);
  w.chain('Intake', 'Read Intake', 'Route: Show Typing?');
  w.link('Route: Show Typing?', 'Show Typing', 0); w.link('Route: Show Typing?', 'Route: A File To Understand?', 1);
  w.link('Show Typing', 'Route: A File To Understand?');
  w.link('Route: A File To Understand?', 'Understand Files (Dashboard)', 0); w.link('Route: A File To Understand?', 'Route: For The Agent?', 1);
  w.link('Understand Files (Dashboard)', 'Route: For The Agent?');
  w.link('Route: For The Agent?', 'Wait For More Messages', 0); w.link('Route: For The Agent?', 'Exit: A Person Answers', 1);
  w.chain('Wait For More Messages', 'Claim Turn', 'Route: Newest Message?');
  w.link('Route: Newest Message?', 'Load Turn Context', 0); w.link('Route: Newest Message?', 'Exit: A Newer Message Answers', 1);
  w.chain('Load Turn Context', 'Agent Request', 'Still Newest? (Before AI)', 'Route: Go On (AI)?');
  w.link('Route: Go On (AI)?', 'Agent Call (OpenAI)', 0); w.link('Route: Go On (AI)?', 'Exit: They Wrote Again', 1);
  w.chain('Agent Call (OpenAI)', 'Agent Step', 'Route: Tools Or Reply?');
  w.link('Route: Tools Or Reply?', 'Run Tools', 0); w.link('Route: Tools Or Reply?', 'Agent Request', 1); w.link('Route: Tools Or Reply?', 'Check Reply', 2);
  w.chain('Run Tools', 'Tool Results', 'Agent Request');
  w.link('Check Reply', 'Route: Send Or Rewrite?');
  w.link('Route: Send Or Rewrite?', 'Still Newest? (Before Sending)', 0); w.link('Route: Send Or Rewrite?', 'Agent Request', 1);
  w.link('Still Newest? (Before Sending)', 'Route: Go On (Send)?');
  w.link('Route: Go On (Send)?', 'Prepare Send', 0); w.link('Route: Go On (Send)?', 'Exit: They Wrote Again', 1);
  w.link('Prepare Send', 'Route: Call A Provider?');
  w.link('Route: Call A Provider?', 'Send Reply', 0); w.link('Route: Call A Provider?', 'Record Reply', 1);
  w.chain('Send Reply', 'Record Reply', 'Log Reply', 'Route: Something Waiting To Go?');
  w.link('Route: Something Waiting To Go?', 'Wake The Outbox', 0);
  return w.json();
}

// =========================================================================
export function buildOutbox() {
  const w = new Workflow('Everwake Travel — Outbox & Clock');
  w.add(sticky('Sticky — Overview', [
    '## Everwake Travel — everything else that is sent, and the clock',
    'Every minute: **The Clock** queues what is due (follow-ups, payment and document reminders, trip-day messages, expiring offers, campaigns), then the messages due now go out, each on its own channel. Staff replies wake it at once.',
    'Nobody is written to at night (the agency\'s quiet hours) or after they said "stop"; the official WhatsApp channel uses an approved template outside its 24-hour window. A message that fails is tried three times, then the team is told.',
    '**Dashboard Jobs** lets the dashboard sync the agencies\' own systems (Odoo, sheets, REST, databases).'
  ].join('\n\n'), [-900, -460], 1300, 330));
  w.add(sticky('Sticky — Setup', ['### After import', '1. Pick the **Everwake Travel DB** Postgres credential on every Postgres node.', '2. Pick an SMTP credential on **Send Email** (needed only for email).', '3. Activate.'].join('\n'), [440, -460], 560, 170, 3));
  w.add({ name: 'Every Minute', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [-800, -40], parameters: { rule: { interval: [{ field: 'minutes', minutesInterval: 1 }] } } });
  w.add({ name: 'Webhook (Something To Send)', type: 'n8n-nodes-base.webhook', typeVersion: 2.1, position: [-800, 180], parameters: { httpMethod: 'POST', path: 'everwake-travel-outbox', options: {} } });
  w.add(pg('The Clock', 'select travel.clock() as r;', null, [-600, -40], { onError: 'continueRegularOutput', alwaysOutputData: true }));
  w.add(pg('Due Now (Schedule)', 'select r from travel.outbox_due(null, true) r;', null, [-400, -40]));
  w.add(pg('Due Now (Woken)', 'select r from travel.outbox_due($1::text, false) r;', "={{ [ String(($json.headers || {})['x-engine-secret'] || '-') ] }}", [-400, 180]));
  w.add(code('Prepare Sends', 'outbox/prepare_sends.js', [-180, 60]));
  w.add(iff('Route: Call A Provider?', '$json.call', [20, 60]));
  w.add(http('Send Message', { url: '$json.url', headers: '$json.headers', body: '$json.body' }, [240, -80], { timeout: 45000, retry: false }));
  w.add(iff('Route: Email?', '$json.email', [240, 160]));
  w.add({ name: 'Send Email', type: 'n8n-nodes-base.emailSend', typeVersion: 2.1, position: [460, 100], credentials: SMTP,
          parameters: { fromEmail: `={{ $json.from_name.replace(/[<>"]/g, '') }} <${FROM_EMAIL}>`, toEmail: '={{ $json.to }}', subject: '={{ $json.subject }}', emailFormat: 'text', text: '={{ $json.text }}', options: { appendAttribution: false, replyTo: '={{ $json.reply_to }}' } },
          onError: 'continueRegularOutput', alwaysOutputData: true });
  const asked = (test) => (s) => s.replace('"__ASKED__"', () => `$('Prepare Sends').all().map(i => i.json).filter(m => ${test})`);
  w.add(code('Results: Providers', 'outbox/record_results.js', [680, -80], asked('m.call')));
  w.add(code('Results: Email', 'outbox/record_results.js', [680, 80], asked('m.email')));
  w.add(code('Results: No Call Needed', 'outbox/record_results.js', [680, 240], asked('!m.call && !m.email')));
  w.add(pg('Record Results', `select travel.outbox_done((x ->> 'id')::bigint, (x ->> 'ok')::boolean, x ->> 'external_id', x ->> 'error', coalesce((x ->> 'final')::boolean, false)) from jsonb_array_elements(${J(1)}) x;`, '={{ [ $json.b64_results ] }}', [900, 60]));
  w.add(pg('Dashboard Address', "select rtrim(dashboard_url, '/') as url, engine_secret as secret from travel.platform where dashboard_url <> '';", null, [-600, -240]));
  w.add(iff('Route: Is It Set?', '!!$json.url', [-400, -240]));
  w.add(http('Dashboard Jobs', { url: "$json.url + '/api/cron'", headers: "{ 'content-type': 'application/json', 'x-engine-secret': $json.secret }", body: '{}' }, [-180, -240], { timeout: 55000, retry: false }));
  w.link('Every Minute', 'The Clock'); w.link('Every Minute', 'Dashboard Address');
  w.chain('Dashboard Address', 'Route: Is It Set?', 'Dashboard Jobs');
  w.chain('The Clock', 'Due Now (Schedule)', 'Prepare Sends', 'Route: Call A Provider?');
  w.chain('Webhook (Something To Send)', 'Due Now (Woken)', 'Prepare Sends');
  w.link('Route: Call A Provider?', 'Send Message', 0); w.link('Route: Call A Provider?', 'Route: Email?', 1);
  w.link('Route: Email?', 'Send Email', 0); w.link('Route: Email?', 'Results: No Call Needed', 1);
  w.chain('Send Message', 'Results: Providers', 'Record Results'); w.chain('Send Email', 'Results: Email', 'Record Results'); w.link('Results: No Call Needed', 'Record Results');
  return w.json();
}

// =========================================================================
export function buildEmail() {
  const w = new Workflow('Everwake Travel — Email In (optional)');
  w.add(sticky('Sticky — Setup', ['## An agency\'s mailbox into the same inbox', 'One copy of this workflow for each mailbox.', '1. Pick the mailbox\'s IMAP credential on **New Email**.', '2. In **To The Agent**, put your n8n address and the token of the agency\'s email channel (dashboard → Settings → Channels).', '3. Activate. Replies go out from the Outbox workflow.'].join('\n'), [-300, -260], 760, 220, 3));
  w.add({ name: 'New Email', type: 'n8n-nodes-base.emailReadImap', typeVersion: 2, position: [-200, 0], parameters: { mailbox: 'INBOX', postProcessAction: 'read', format: 'simple', downloadAttachments: false, options: {} } });
  w.add(code('Read Email', 'outbox/read_email.js', [0, 0]));
  w.add({ name: 'To The Agent', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [220, 0], parameters: { method: 'POST', url: 'https://YOUR-N8N/webhook/everwake-travel?token=EMAIL-CHANNEL-TOKEN', sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json) }}', options: { timeout: 20000 } }, retryOnFail: true, maxTries: 3, waitBetweenTries: 3000 });
  w.chain('New Email', 'Read Email', 'To The Agent');
  return w.json();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(join(ROOT, 'dist'), { recursive: true });
  for (const [file, wf] of [['main', buildMain()], ['outbox', buildOutbox()], ['email', buildEmail()]]) {
    writeFileSync(join(ROOT, 'dist', `everwake-travel-${file}.json`), JSON.stringify(wf, null, 2) + '\n');
    console.log(`dist/everwake-travel-${file}.json  ${wf.nodes.length} nodes`);
  }
  console.log(`model ${MODEL} (${EFFORT})`);
}
