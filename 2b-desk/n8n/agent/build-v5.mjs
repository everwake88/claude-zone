#!/usr/bin/env node
// Builds the V5 agents from your V4 workflow files, keeping every node where you put it:
//   - effort per turn: small talk and thanks think at "low", shopping at "medium";
//   - photos, the link and the customer memory are hidden tags in the reply instead of
//     tool calls (each tool call is one more paid round of the whole prompt);
//   - the product in focus is read with the chat (fn_product_card), so a follow-up
//     question about it needs no product_details call;
//   - WhatsApp: a thanks or "تمام" after a message that asked nothing gets a ❤️ on the
//     customer's message instead of an AI reply (no AI call at all);
//   - a product search or a product's details come back to the model as short lines;
//   - FB/IG: the chat goes first in the prompt, in the same cache-friendly blocks as WhatsApp.
// Only the three tool nodes the tags replace are removed; new nodes go in free space.
//
//   node build-v5.mjs whatsapp "<WhatsApp agent V4>.json" "<out>.json"
//   node build-v5.mjs meta     "<Meta Comments & DM agent V4>.json" "<out>.json"
//
// The files you pass in hold your addresses and credentials; the output does too, so keep
// both out of git. Nothing here contains them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Flow, code, codeOf, readNode, waInputCode, pg, ifNode, isTrue, switchNode, EFFORT,
} from './build.mjs';

export const EFFORTS = ['low', 'medium'];
export const TAG_TOOLS = ['send_product_photos', 'get_product_link', 'update_customer_profile'];
const LOOP_NODES = ['Code: Agent Request', 'HTTP: OpenAI', 'Code: Agent Step', 'Turn State', 'Switch: Which Tool?',
  'Code: Agent Tool Result', 'Code: Agent Finish', 'IF: Reply Ready?', 'Code: AI Run Record'];

// ---------------------------------------------------------------- the system message

const HIDDEN_TAGS = (photos) => `

# HIDDEN TAGS
${photos ? 'Photos, the link and your memory of the customer' : 'The link and your memory of the customer'} are not tools: you write them as tags inside your reply, which costs nothing and needs no extra step. Every tag is taken out before the reply is sent (a link tag becomes the link itself); the customer never sees one, and tags are the one place a product id may appear.
${photos ? `- [[photos:ID]]: sends that product's real photos (up to 3) right after your message. Once per product, in the turn you present it, and only if "images" is not already in what was shared for it. [[photos:ID:again]] only when they ask to see the photos again. Don't announce the photos in more than half a sentence.
` : ''}- [[link:ID]]: becomes the product's official 2B link. Only on buying intent, alone on the last line of your text.
- [[save:key=value|key=value]]: remembers what you just learned, silently. Keys: stage (discovering / diagnosing / recommending / objection / closing / post_link), category (slug), budget_min and budget_max (EGP, digits only), use_cases (comma separated: gaming / render / montage / design / coding / office / portable / study), priorities (comma separated, e.g. battery, weight, screen, warranty), asked (key of the question you just asked: budget / use_case / top_priority / screen_size ...), fact (key:value, e.g. fact=job:student), rejected (id of a product they turned down). Example: [[save:budget_max=30000|use_cases=study|asked=top_priority]]
Write [[save:...]] in the same reply where you learn something new or ask a question. Put [[save:...]]${photos ? ' and [[photos:...]]' : ''} tags at the very end of your reply, after everything the customer reads. Never call a tool for these, and never mention tags.`;

// Your system message with the three tools turned into tags. Each known sentence is
// rewritten; any other mention of those tool names points at the tag.
export function v5Instructions(text, { photos, section = true }) {
  let t = String(text || '');
  const sub = (re, to) => { t = t.replace(re, to); };
  sub(/\(for example update_customer_profile and find_products, or product_details for two products\)/g,
    '(for example find_products for two different needs, or product_details for two products)');
  sub(/(- product_details: right before you describe a product\.)/,
    '$1 For a follow-up about the product in focus, answer from PRODUCT_IN_FOCUS when it has what they asked; call product_details for anything it does not list, or before you say its price for the first time.');
  if (photos) {
    sub(/^([ \t]*)- send_product_photos:.*$/m,
      '$1- Photos: write [[photos:ID]] once per product, in the turn you present it, unless "images" is already in what was shared for it. [[photos:ID:again]] only when they ask to see the photos again.');
  } else {
    // no photos on this channel: the line goes, and no other sentence may ask for them
    sub(/^[ \t]*- send_product_photos:.*(\r?\n|$)/m, '');
    sub(/\b(call|calling|use) send_product_photos\b/gi, 'send photos (not on this channel)');
    sub(/\bsend_product_photos\b/g, 'photos (not on this channel)');
  }
  sub(/^([ \t]*)- get_product_link:(.*?)(?:The link goes on its own final line\.)?[ \t]*$/m,
    '$1- Link: write [[link:ID]]$2It becomes the link, on its own final line.');
  sub(/^([ \t]*)- update_customer_profile: in the same turn you learn (.*?), and whenever you ask a question \(save its key\)\.[ \t]*$/m,
    '$1- Memory: write [[save:...]] in the same reply where you learn $2, and whenever you ask a question (asked=its key).');
  sub(/Call get_product_link first and put the (link|URL) on its own line/g, 'Write [[link:ID]] on its own line');
  sub(/(LINK:[ \t]*)get_product_link\b/g, '$1write [[link:ID]]');
  sub(/Call update_customer_profile whenever you learn/g, 'Write a [[save:...]] tag whenever you learn');
  sub(/Everything factual comes from a tool\./g, 'Everything factual comes from a tool (or from PRODUCT_IN_FOCUS).');
  sub(/^([ \t]*- CUSTOMER_STATE:.*)$/m,
    '$1\n- PRODUCT_IN_FOCUS (when there is one): that product\'s main specs and what was already shared about it.');
  sub(/\b(call|calling|use) send_product_photos\b/gi, 'write [[photos:ID]]');
  sub(/\b(call|calling|use) get_product_link\b/gi, 'write [[link:ID]]');
  sub(/\b(call|calling|use) update_customer_profile\b/gi, 'write [[save:...]]');
  sub(/\bsend_product_photos\b/g, '[[photos:ID]]');
  sub(/\bget_product_link\b/g, '[[link:ID]]');
  sub(/\bupdate_customer_profile\b/g, '[[save:...]]');
  if (section && !t.includes('# HIDDEN TAGS')) t = t.replace(/\s*$/, '') + HIDDEN_TAGS(photos);
  return t;
}

// ---------------------------------------------------------------- V4 → V5 helpers

const configOf = (f, name) => {
  const js = String(f.node(name).parameters.jsCode || '');
  const m = js.match(/^const CONFIG = (.*);\n/);
  if (!m) throw new Error(`"${name}" has no CONFIG line: build from your V4 file.`);
  return JSON.parse(m[1]);
};

// A spot near `at` that no node already takes (sticky notes are backgrounds and don't count).
function freeSpot(f, [x, y], step = 160) {
  const taken = (px, py) => f.wf.nodes.some((n) => n.type !== 'n8n-nodes-base.stickyNote'
    && Math.abs(n.position[0] - px) < 180 && Math.abs(n.position[1] - py) < 130);
  let py = y;
  for (let i = 0; i < 30 && taken(x, py); i++) py += step;
  return [Math.round(x), Math.round(py)];
}

function checkV4(f) {
  for (const n of LOOP_NODES) f.node(n);
  if (f.has('Code: Reply Tags')) throw new Error('This file is already V5: build from your V4 file.');
}

// The loop with the tag tools gone: their nodes, their Switch outputs, their schemas.
function loopToV5(f, { photos }) {
  const req = configOf(f, 'Code: Agent Request');
  const step = configOf(f, 'Code: Agent Step');
  const gone = TAG_TOOLS.filter((t) => f.has(t));
  const tools = req.tools.filter((t) => !TAG_TOOLS.includes(t.name)).map((t) => ({
    ...t,
    description: v5Instructions(String(t.description || '').replace(/call get_product_link first/gi, 'put [[link:ID]] in your reply'), { photos, section: false }),
  }));
  const names = tools.map((t) => t.name);
  for (const t of gone) f.remove(t);

  f.node('Code: Agent Request').parameters.jsCode = codeOf('agent_request.js', {
    ...req, effort: req.effort || EFFORT, efforts: EFFORTS, instructions: v5Instructions(req.instructions, { photos }), tools,
  });
  f.node('Code: Agent Step').parameters.jsCode = codeOf('agent_step.js', { ...step, tools: names });
  f.node('Code: Agent Tool Result').parameters.jsCode = codeOf('agent_tool_result.js');
  f.node('Code: Agent Finish').parameters.jsCode = codeOf('agent_finish.js');
  f.node('Code: AI Run Record').parameters.jsCode = codeOf('ai_run_record.js', configOf(f, 'Code: AI Run Record'));

  // the Switch keeps its place; its outputs are the remaining tools, then again, done
  const sw = f.node('Switch: Which Tool?');
  sw.parameters = switchNode([...names, 'again']).parameters;
  f.wf.connections['Switch: Which Tool?'] = { main: [] };
  names.forEach((t, i) => { f.wire('Switch: Which Tool?', t, i); f.wire(t, 'Code: Agent Tool Result'); });
  f.wire('Switch: Which Tool?', 'Code: Agent Request', names.length);
  f.wire('Switch: Which Tool?', 'Code: Agent Finish', names.length + 1);
  return gone;
}

// readyNode (the reply is good) → Code: Reply Tags → Postgres: Reply Actions → formatNode,
// placed between them; the format node reads the reply with its tags done.
function replyTags(f, { from, output, formatNode, inputNode, photos, at }) {
  const pgCred = f.node('Postgres: Log Outbound').credentials;
  const tagsAt = freeSpot(f, at);
  f.add('Code: Reply Tags', code(codeOf('reply_tags.js', { photos, input_node: inputNode })), tagsAt);
  f.add('Postgres: Reply Actions', pg('SELECT agent.fn_reply_actions($1::jsonb) AS done;',
    '={{ JSON.stringify($json.actions) }}', pgCred, { onError: 'continueRegularOutput', alwaysOutputData: true }),
  freeSpot(f, [tagsAt[0] + 224, tagsAt[1]]));
  f.wire(from, 'Code: Reply Tags', output);
  f.wire('Code: Reply Tags', 'Postgres: Reply Actions');
  f.wire('Postgres: Reply Actions', formatNode);

  const fmt = f.node(formatNode);
  const line = "const $agent = $('Code: Agent Finish').first().json;";
  if (!String(fmt.parameters.jsCode).includes(line)) throw new Error(`"${formatNode}" does not start from Code: Agent Finish: build from your V4 file.`);
  const apply = readNode('reply_apply.js').trim();
  fmt.parameters.jsCode = fmt.parameters.jsCode.replace(line, () => apply);
}

const v5Name = (name, fallback) => String(name || fallback).replace(/\s*V\d+\b.*$/, '') + ' V5';

// ---------------------------------------------------------------- WhatsApp

export function buildWhatsAppV5(wf) {
  const f = new Flow(wf);
  checkV4(f);
  for (const n of ['Code: Build Agent Input', 'Postgres: Load Context', 'IF: Wrote Again Before Sending?', 'Code: Format & Chunk Reply', 'HTTP: Send Text']) f.node(n);
  const pgCred = f.node('Postgres: Log Outbound').credentials;
  const removed = loopToV5(f, { photos: true });

  // the product in focus, read with the chat
  const load = f.node('Postgres: Load Context');
  load.parameters.query = `SELECT c.ctx                         AS ctx,
       agent.fn_product_card((c.ctx->>'customer_id')::bigint,
                             NULLIF(c.ctx->>'current_product_id','')::bigint) AS focus_card,
       $2                            AS merged_text,
       $3::int                       AS claimed_count,
       $4::uuid                      AS batch_id,
       $5::bigint                    AS max_buffer_id
  FROM (SELECT agent.fn_load_context($1, 40) AS ctx) c;`;
  f.node('Code: Build Agent Input').parameters.jsCode = waInputCode();

  // ❤️ instead of a reply
  const [bx, by] = f.node('Code: Build Agent Input').position;
  const [rx] = f.node('Code: Agent Request').position;
  const ifAt = freeSpot(f, [(bx + rx) / 2, by + 224]);
  f.add('IF: Just Thanks?', ifNode([isTrue("={{ $('Code: Build Agent Input').first().json.react }}")]), ifAt);
  const send = f.node('HTTP: Send Text');
  const reactUrl = String(send.parameters.url).replace(/\/message\/sendText\//, '/message/sendReaction/');
  if (reactUrl === String(send.parameters.url)) throw new Error('HTTP: Send Text does not call Evolution\'s /message/sendText/: cannot place the ❤️.');
  const heartAt = freeSpot(f, [ifAt[0] + 224, ifAt[1] + 176]);
  f.add('HTTP: React With Heart', {
    parameters: {
      method: 'POST', url: reactUrl,
      authentication: send.parameters.authentication, genericAuthType: send.parameters.genericAuthType,
      sendBody: true, specifyBody: 'json',
      jsonBody: "={{ JSON.stringify({ key: $('Code: Build Agent Input').first().json.react_key, reaction: '❤️' }) }}",
      options: { timeout: 15000 },
    },
    type: 'n8n-nodes-base.httpRequest', typeVersion: send.typeVersion || 4.2, credentials: send.credentials,
    onError: 'continueRegularOutput', alwaysOutputData: true,
  }, heartAt);
  f.add('Postgres: Log Reaction', pg(`WITH logged AS (
  INSERT INTO agent.messages (customer_id, direction, msg_type, content, batch_id)
  SELECT ($1::jsonb->>'customer_id')::bigint, 'out', 'text', '[[2BREACT:❤️]]', ($1::jsonb->>'batch_id')::uuid
   WHERE ($1::jsonb->>'reacted')::boolean
  RETURNING id
),
finished AS (
  SELECT agent.fn_finish_turn($1::jsonb->>'wa_jid', ($1::jsonb->>'batch_id')::uuid) AS ok
)
SELECT f.ok AS finished, l.id AS message_id
  FROM finished f LEFT JOIN logged l ON TRUE;`,
  "={{ JSON.stringify({ customer_id: $('Code: Build Agent Input').first().json.customer_id, wa_jid: $('Code: Build Agent Input').first().json.wa_jid, batch_id: $('Code: Build Agent Input').first().json.batch_id, reacted: !$json.error }) }}",
  pgCred, { onError: 'continueRegularOutput' }), freeSpot(f, [heartAt[0] + 224, heartAt[1]]));
  f.wire('Code: Build Agent Input', 'IF: Just Thanks?');
  f.wire('IF: Just Thanks?', 'HTTP: React With Heart', 0);
  f.wire('IF: Just Thanks?', 'Code: Agent Request', 1);
  f.wire('HTTP: React With Heart', 'Postgres: Log Reaction');

  // a handoff shows the desk the chat as people read it: no photo, voice or ❤️ markers
  if (f.has('handoff_to_human')) {
    const ho = f.node('handoff_to_human');
    const tail = '.history || []).slice(-20)';
    const readable = String.raw`.map((h) => ({ ...h, text: String(h.text == null ? '' : h.text).replace(/\[\[2BMEDIA:image:[^\]]*\]\]/g, '[Photo]').replace(/\[\[2BMEDIA:audio:[^\]]*\]\]/g, '[Voice note]').replace(/\[\[2BREACT:([^\]]*)\]\]/g, '[reacted $1]') }))`;
    const body = String(ho.parameters.jsonBody || '');
    if (body.includes(tail) && !body.includes('2BREACT')) ho.parameters.jsonBody = body.replace(tail, () => tail + readable);
  }

  // the reply's hidden tags, done right before it is formatted and sent
  const [ix, iy] = f.node('IF: Wrote Again Before Sending?').position;
  replyTags(f, {
    from: 'IF: Wrote Again Before Sending?', output: 1, formatNode: 'Code: Format & Chunk Reply',
    inputNode: 'Code: Build Agent Input', photos: true, at: [ix + 224, iy],
  });

  wf.name = v5Name(wf.name, '2B — WhatsApp AI Sales Agent');
  return { wf, removed };
}

// ---------------------------------------------------------------- Meta (FB + IG)

// Your V4 prompt template without its CONVERSATION_HISTORY section (the chat now goes
// first, in cached blocks).
export function metaTemplate(promptJs) {
  const js = String(promptJs || '');
  const start = js.indexOf('agent_prompt: `');
  const end = js.lastIndexOf('` } }];');
  if (start < 0 || end < start) throw new Error('Code: Agent Prompt is not the V4 template node: build from your V4 file.');
  const lines = js.slice(start + 'agent_prompt: '.length, end + 1).split('\n');
  const from = lines.findIndex((l) => /^`?<CONVERSATION_HISTORY\b/.test(l.trim()));
  const to = lines.findIndex((l, i) => i >= from && l.trim().startsWith('</CONVERSATION_HISTORY>'));
  if (from < 0 || to < 0) throw new Error('The Meta prompt template has no CONVERSATION_HISTORY section.');
  const cut = lines.slice(0, from).concat(lines.slice(to + 1 + (lines[to + 1] !== undefined && !lines[to + 1].trim() ? 1 : 0)));
  if (cut[0] !== undefined && !cut[0].startsWith('`')) cut[0] = '`' + cut[0];
  return cut.join('\n');
}

export function buildMetaV5(wf) {
  const f = new Flow(wf);
  checkV4(f);
  for (const n of ['Code: Agent Prompt', 'Postgres: Load Context', 'Code: Format Social Reply']) f.node(n);
  const removed = loopToV5(f, { photos: false });

  const load = f.node('Postgres: Load Context');
  const q = String(load.parameters.query);
  const card = "\n       agent.fn_product_card(($1::jsonb->>'customer_id')::bigint,\n         (SELECT c.current_product_id FROM agent.customers c WHERE c.id = ($1::jsonb->>'customer_id')::bigint)) AS focus_card,";
  const q2 = q.replace(/(fn_load_context\([^)]*?,\s*)\d+(\s*\))/, (m, a, b) => a + '40' + b)
    .replace(/(AS\s+post_ctx\s*,)/, (m) => m + card);
  if (q2 === q || !q2.includes('focus_card')) throw new Error('Postgres: Load Context is not the query V5 expects (fn_load_context … AS post_ctx).');
  load.parameters.query = q2;

  const prompt = f.node('Code: Agent Prompt');
  prompt.parameters.jsCode = readNode('prompt_shared.js') + '\n'
    + `const AGENT_TEMPLATE = ${metaTemplate(prompt.parameters.jsCode)};\n` + readNode('meta_agent_prompt.js');

  const [rx, ry] = f.node('IF: Reply Ready?').position;
  const [, fy] = f.node('Code: Format Social Reply').position;
  replyTags(f, {
    from: 'IF: Reply Ready?', output: 0, formatNode: 'Code: Format Social Reply',
    inputNode: 'Code: Build Agent Input', photos: false, at: [rx + 224, fy || ry],
  });

  wf.name = v5Name(wf.name, '2B — Meta Comments & DM Agent (FB + IG)');
  return { wf, removed };
}

// ---------------------------------------------------------------- command line

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [kind, input, output] = process.argv.slice(2);
  if (!['whatsapp', 'meta'].includes(kind) || !input || !output) {
    console.error('Usage: node build-v5.mjs whatsapp|meta <your V4 workflow>.json <out>.json');
    process.exit(1);
  }
  const wf = JSON.parse(fs.readFileSync(input, 'utf8'));
  for (const k of ['id', 'versionId', 'meta', 'pinData', 'active', 'shared', 'tags', 'triggerCount']) delete wf[k];
  const { wf: out, removed } = kind === 'whatsapp' ? buildWhatsAppV5(wf) : buildMetaV5(wf);
  fs.writeFileSync(output, JSON.stringify(out, null, 2));
  console.log(`Wrote ${output}: ${out.nodes.length} nodes (removed ${removed.join(', ') || 'none'}).`);
}
