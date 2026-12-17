#!/usr/bin/env node
// Builds the V9 agents (Kaza) from your V8 workflow files: fewer rounds of tool calls for a
// catalog of thousands of products of every kind, the store's knowledge in the cached
// playbook, and one thinking effort per build (low or medium, to compare). No node is
// added, removed or moved; run agent-v9.sql once first. Only these change:
//   - find_products calls agent.fn_find_products_v9 with every argument the model gave:
//     the kind of product in free words ("fridge", "تلاجة", "TV"), so list_categories (one
//     more paid round before most searches) is gone; how many match; an appliance's main
//     specs, the warranty and whether its price was told, on every line; sort = cheapest;
//     exclude_ids for "other options"; it still widens itself;
//   - the tool descriptions say so, and that calls that don't depend on each other go in
//     one step; list_categories is no longer offered;
//   - from the third round of a turn the request ends with one line asking for the reply
//     now (not kept in the turn, so the cached start of every round stays the same);
//   - the cache key names one of 16 groups of customers, the same group for the same
//     customer, so a busy hour is spread over several keys;
//   - the playbook (system message) is the one you pass in: Kaza's, with the store's
//     customer-facing knowledge (branches, hours, payment, instalments, shipping fees,
//     returns) at its end, read from OpenAI's cache like the rest of it;
//   - Ziad introduces himself from كازا; links to kaza.com.eg are let through like
//     2b.com.eg ones (only those a tool returned, and the fixed ones in the playbook).
// V9.1 (WhatsApp):
//   - a message the customer swiped to reply to is kept with their text (Code: Normalize
//     Inbound, nodes/wa_normalize_inbound.js) and read as "[replying to your photo «…» —
//     it is about #ID name]"; the product of a quoted photo or of a quoted message of ours
//     is found by agent.fn_quoted_products (Postgres: Load Context) and its card is read
//     first; the desk shows "↩ «…»" above their text (HTTP: Desk Mirror);
//   - each photo's WhatsApp id is kept when it goes out (Postgres: Mark Media Sent);
//   - photos go again whenever the customer asks for them (Code: Reply Tags), and a
//     product with no stored photos says so on its line and card;
//   - the handover cases of Kaza's escalation table (handoff_to_human's description and the
//     playbook), and a way to pay the store information does not list;
//   - the hand-off note in labelled lines (الطلب / المنتج / التفاصيل / اللي اتعمل / المطلوب),
//     the customer called by their name or العميل, never حضرتك; a sales handover only once
//     they have chosen a product (Code: Agent Step answers the model "not yet" otherwise).
//
//   node build-v9.mjs whatsapp "<WhatsApp agent V8>.json" "<out>.json" "<WhatsApp playbook V9>.md" [low|medium]
//   node build-v9.mjs meta     "<Meta Comments & DM agent V8>.json" "<out>.json" "<Meta playbook V9>.md" [low|medium]
//
// The files you pass in hold your addresses and credentials; the output does too, so keep
// both out of git. Nothing here contains them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Flow, codeOf, readNode, waInputCode } from './build.mjs';

export const EFFORT_CHOICES_V9 = ['low', 'medium'];
export const MAX_OUTPUT_V9 = { low: 4000, medium: 8000 };
export const NUDGE_AFTER_V9 = 2;
export const NUDGE_TEXT_V9 = 'You have looked things up twice this turn: write the reply to the customer now from what you have. '
  + 'Call a tool again only to hand over, or if a fact your reply must state is still missing.';
export const CACHE_BUCKETS_V9 = 16;
export const BRAND_V9 = { name: 'Kaza', ar: 'كازا', site: 'kaza.com.eg' };
export const FIND_QUERY_V9 = 'SELECT agent.fn_find_products_v9($1::jsonb) AS results;';
export const FIND_ARGS_V9 = "={{ JSON.stringify(Object.assign({}, $json.tool_args || {}, { customer_id: $('Code: Build Agent Input').first().json.customer_id })) }}";
export const CACHE_KEYS_V9 = { whatsapp: 'kaza-wa-agent', meta: 'kaza-meta-agent' };
export const VERSION_V9 = 'V9.1';

// V9.1: the WhatsApp id of each photo sent, kept for a reply to that photo
export const MARK_MEDIA_QUERY_V9 = `UPDATE agent.media_outbox
   SET status  = CASE WHEN ($1::jsonb->>'ok')::boolean THEN 'sent' ELSE 'failed' END,
       sent_at = now(),
       error   = NULLIF($1::jsonb->>'error',''),
       wa_message_id = COALESCE(NULLIF($1::jsonb->>'wa_message_id',''), wa_message_id)
 WHERE id = ($1::jsonb->>'outbox_id')::bigint
RETURNING id;`;
export const MARK_MEDIA_ARGS_V9 = "={{ JSON.stringify({ outbox_id: $('Loop Over Media').item.json.outbox_id, ok: true, error: '', wa_message_id: String((($json.key || {}).id) || '') }) }}";

// V9.1: Postgres: Load Context also reads the products of the messages they replied to
// (agent.fn_quoted_products), and their cards come first.
export function loadContextV91(query) {
  let q = String(query || '');
  const steps = [
    [/^(\s*SELECT\s+c\.ctx\s+AS ctx,)/, (all) => all + '\n       c.quoted                      AS quoted,'],
    [/ARRAY\[NULLIF\(c\.ctx->>'current_product_id',''\)::bigint\]\)/, (all) =>
      "ARRAY(SELECT (q.e->>'product_id')::bigint FROM jsonb_array_elements(c.quoted) WITH ORDINALITY AS q(e, o) ORDER BY q.o)\n"
      + '                             || ' + all],
    [/FROM \(SELECT (agent\.fn_load_context\(\$1,\s*\d+\)) AS ctx\) c/, (all, load) =>
      "FROM (SELECT x.ctx, agent.fn_quoted_products((x.ctx->>'customer_id')::bigint, $2::text) AS quoted\n"
      + '          FROM (SELECT ' + load + ' AS ctx) x) c'],
  ];
  if (q.includes('fn_quoted_products')) throw new Error('Postgres: Load Context already reads fn_quoted_products: build from your V8 file.');
  for (const [re, to] of steps) {
    if (!re.test(q)) throw new Error('Postgres: Load Context is not the query V8 has (' + re.source.slice(0, 40) + '…): build from your V8 file.');
    q = q.replace(re, to);
  }
  return q;
}

// V9.1: the desk shows the message they replied to above their text
export function deskMirrorV91(jsonBody) {
  const from = "text: $('Code: Normalize Inbound').item.json.text,";
  const b = String(jsonBody || '');
  if (!b.includes(from)) return null;
  return b.replace(from, () => "text: ($('Code: Normalize Inbound').item.json.quote_line || '') + $('Code: Normalize Inbound').item.json.text,");
}

const S = (description) => ({ type: 'string', description });
const tool = (name, description, properties, required = []) => ({
  type: 'function', name, description, strict: false,
  parameters: { type: 'object', additionalProperties: false, required, properties },
});

// V9.1: the note your colleague reads first in Kaza Desk, quick to scan
export const HANDOFF_NOTE_V9 = 'The note your colleague reads first, to understand the case in seconds: 2-5 short lines in Egyptian Arabic, '
  + 'each starting with its label, leaving out a line with nothing to say: '
  + 'الطلب: (what they want now) / المنتج: (#ID name, the price told) / التفاصيل: (budget, way to pay, city, order number: only what they said) / '
  + 'اللي اتعمل: (what you already told or sent) / الحالة: (only if angry or in a hurry) / المطلوب: (the next step for your colleague). '
  + 'Call the customer by the name they wrote in the chat, otherwise العميل; never حضرتك.';
export const HANDOFF_CHECK_V9 = { tool: 'handoff_to_human', sales_needs_product: true };

// The tools, whole: names and arguments the tool nodes read, and what V9 changes.
export const V9_TOOLS = [
  tool('find_products',
    'Search the Kaza catalog (laptops, phones, tablets, TVs, screens, fridges, washing machines, ACs, cookers, small appliances, accessories...): '
    + 'whenever the customer names a product, a brand or a kind of product, or describes a need, and before you mention a product you have not looked up. '
    + 'Not for a product whose card is in PRODUCT_IN_FOCUS: it is already looked up, so compare, recommend and answer from its card. '
    + 'Returns how many match and the best 5, each with its price (and the price before a discount), main specs, warranty, stock and whether its price was already told: enough to present and compare. '
    + 'Results can go a little above budget_max (15%, at most 5,000 EGP) for a smart upgrade, marked above budget. '
    + 'When fewer than 3 match the keywords, close products without them (or without the brand) are added and marked, so one search is enough. '
    + 'Two searches that do not depend on each other go in the same step.',
    {
      keywords: S('Words in the product\'s name, in English: brand, model or series, or a feature ("Samsung Crystal UHD", "iPhone 15", "No Frost", "Inverter", "RTX 4060"). Empty if they only named a kind of product.'),
      category: S('The kind of product, in English: "laptop", "gaming laptop", "mobile", "tablet", "TV", "monitor", "refrigerator", "freezer", "washing machine", "dishwasher", "air conditioner", "cooker", "microwave", "water heater", "vacuum", "headphones", "smart watch", "accessory"... Empty if unknown.'),
      use_case: S('Computers only: gaming / render / montage / design / coding / office / portable. Empty otherwise.'),
      budget_min: S('Lower end of a budget range, EGP digits ("من 40 لـ 50" → 40000). Empty for a single number or no budget.'),
      budget_max: S('Upper end of the budget, or their single number, EGP digits.'),
      brand: S('Only if they insist on a brand. Otherwise empty.'),
      min_ram_gb: S('Computers and phones: minimum RAM in GB if the use demands it. Otherwise empty.'),
      needs_gpu: S('Computers: true if a dedicated graphics card is required, false if explicitly not needed, empty if irrelevant.'),
      sort: S('"cheapest" when they ask for the cheapest, "priciest" for the top model whatever the price. Empty for the best match.'),
      exclude_ids: S('When they ask for other options: the ids already shown, comma separated. Otherwise empty.'),
    }),
  tool('product_details',
    'One product\'s warranty terms, full spec sheet (ports, weight, battery, dimensions, pen or touch...), description and marketing angles, plus what was already shared with this customer (obey it). '
    + 'Only for what the search line and PRODUCT_IN_FOCUS don\'t show. At most once per product; if it does not have the answer, say so instead of searching again.',
    {
      product_id: { type: 'number', description: 'The product id.' },
      customer_asked_price: S('true only if they just asked the price again. Otherwise empty.'),
    }, ['product_id']),
  tool('handoff_to_human',
    'Hand the customer to a colleague in Kaza Desk. Only for: '
    + 'complaint (an order arrived broken, defective, wrong or late, a double charge, a refund: once you know what happened; '
    + 'at once if they are angry, ask for a manager, repeat the same thing more than twice, or mention consumer protection or posting about us), '
    + 'followup (an existing order: where it is, a late shipment, cancelling, also after shipping, an invoice or payment dispute, an instalment problem, '
    + 'a remaining balance, a return, an exchange, a warranty claim, an AC installation), '
    + 'sales (only once they have chosen the product they want: they commit to buying it; or they want to pay for it in a way the store information does not list, such as a wallet, InstaPay, Fawry or an unlisted bank or instalment company: never say yes or no to it; '
    + 'or a wholesale, bulk or special price for it; put [[link:ID]] in your reply. "I want to order" or "delivery" without a chosen product is not a handover: ask what they want and help them choose first), '
    + 'inquiry (they ask for a person, a website and branch price differ, or a question the store information, the product data and the tools cannot answer). '
    + 'Never for browsing, price or store questions you can answer. '
    + 'Answers: assigned (a colleague has it now), agents_ready (0 = nobody on shift), queue_position.',
    {
      category: S('Exactly one of: sales, complaint, followup, inquiry.'),
      product: S('The product they chose or the case is about: #ID and name, as a tool or PRODUCT_IN_FOCUS gave it. Required for sales. Empty if there is none.'),
      summary: S(HANDOFF_NOTE_V9),
    }, ['category', 'product', 'summary']),
];

export function v9Tools(tools) {
  const byName = Object.fromEntries(V9_TOOLS.map((t) => [t.name, t]));
  return tools.filter((t) => t.name !== 'list_categories').map((t) => byName[t.name] || t);
}

const effortConfig = (effort) => {
  if (!EFFORT_CHOICES_V9.includes(effort)) throw new Error(`The effort must be one of: ${EFFORT_CHOICES_V9.join(', ')}.`);
  return { effort, efforts: [effort], effort_map: { none: effort, low: effort, medium: effort }, max_output_tokens: MAX_OUTPUT_V9[effort] };
};

const configOf = (f, name, optional = false) => {
  const js = String(f.node(name).parameters.jsCode || '');
  const m = js.match(/^const CONFIG = (.*);\n/);
  if (!m) {
    if (optional) return null;
    throw new Error(`"${name}" has no CONFIG line: build from your V8 file.`);
  }
  return JSON.parse(m[1]);
};

export function checkPlaybook(text) {
  const t = String(text || '');
  for (const must of ['[[shown:ID]]', '[[save:', 'handoff_to_human', 'find_products']) {
    if (!t.includes(must)) throw new Error(`The playbook has no "${must}": is it the V9 playbook?`);
  }
  if (/list_categories/.test(t)) throw new Error('The playbook still mentions list_categories, which V9 no longer offers.');
  return t;
}

function checkV8(f) {
  for (const n of ['Code: Agent Request', 'Code: Agent Step', 'Code: Agent Tool Result', 'Code: Reply Tags', 'find_products']) {
    if (!f.has(n)) throw new Error(`The workflow has no node called "${n}": build from your V8 file.`);
  }
  if (String(f.node('find_products').parameters.query || '').includes('fn_find_products_v9')) {
    throw new Error('This file is already V9: build from your V8 file.');
  }
  if (!configOf(f, 'Code: Reply Tags').auto_shown) throw new Error('This file is not V8: build from your V8 file.');
}

// the store's own links written in the playbook (the branches page...) may go out as they are
export const fixedLinksOf = (playbook) => [...new Set(String(playbook || '').match(/https?:\/\/(?:www\.)?(?:2b|kaza)\.com\.eg\/[^\s"'<>)]+/g) || [])];

// Ziad's introduction and the links, in the reply formatter (your own node: what is not found is left as it is)
export function rebrandFormatter(js, { links = [], introduce = true } = {}) {
  let out = String(js || '');
  const did = [];
  if (introduce && out.includes('زياد من 2B')) { out = out.split('زياد من 2B').join('زياد من ' + BRAND_V9.ar); did.push('introduction'); }
  if (out.includes('https?:\\/\\/2b\\.com\\.eg\\/')) {
    out = out.split('https?:\\/\\/2b\\.com\\.eg\\/').join('https?:\\/\\/(?:www\\.)?(?:2b|kaza)\\.com\\.eg\\/');
    did.push('kaza.com.eg links');
  }
  for (const name of ['allowedLinks', 'allowed']) {
    const empty = `const ${name} = new Set();`;
    if (links.length && out.includes(empty)) { out = out.replace(empty, () => `const ${name} = new Set(${JSON.stringify(links)});`); did.push('fixed links'); }
  }
  return { js: out, did };
}

function loopToV9(f, kind, effort, playbook, extra = {}) {
  const req = configOf(f, 'Code: Agent Request');
  f.node('Code: Agent Request').parameters.jsCode = codeOf('agent_request.js', {
    ...req, ...effortConfig(effort), cache_key: CACHE_KEYS_V9[kind], instructions: playbook, tools: v9Tools(req.tools),
    nudge_after: NUDGE_AFTER_V9, nudge_text: NUDGE_TEXT_V9, cache_buckets: CACHE_BUCKETS_V9, customer_node: 'Code: Build Agent Input',
  });
  const step = configOf(f, 'Code: Agent Step');
  f.node('Code: Agent Step').parameters.jsCode = codeOf('agent_step.js', {
    ...step, tools: step.tools.filter((t) => t !== 'list_categories'), handoff: HANDOFF_CHECK_V9,
  });
  // the search's V9 answer, read as lines (nodes/agent_tool_result.js)
  f.node('Code: Agent Tool Result').parameters.jsCode = codeOf('agent_tool_result.js', configOf(f, 'Code: Agent Tool Result', true));
  f.node('Code: Reply Tags').parameters.jsCode = codeOf('reply_tags.js', { ...configOf(f, 'Code: Reply Tags'), ...(extra.tags || {}) });
  const find = f.node('find_products');
  find.parameters.query = FIND_QUERY_V9;
  find.parameters.options = { ...(find.parameters.options || {}), queryReplacement: FIND_ARGS_V9 };
}

const nameV9 = (base, effort) => `${base} ${VERSION_V9} (${effort})`;

export function buildWhatsAppV9(wf, playbookText, { effort = 'low' } = {}) {
  effortConfig(effort);
  const playbook = checkPlaybook(playbookText);
  const f = new Flow(wf);
  checkV8(f);
  for (const n of ['Code: Normalize Inbound', 'Postgres: Load Context', 'Code: Build Agent Input']) f.node(n);
  const load = f.node('Postgres: Load Context');
  load.parameters.query = loadContextV91(load.parameters.query);
  loopToV9(f, 'whatsapp', effort, playbook, { tags: { photos_on_ask: true } });
  f.node('Code: Build Agent Input').parameters.jsCode = waInputCode({ brand: BRAND_V9.ar });
  f.node('Code: Normalize Inbound').parameters.jsCode = readNode('wa_normalize_inbound.js');
  const notes = [];
  if (f.has('Postgres: Mark Media Sent')) {
    const mark = f.node('Postgres: Mark Media Sent');
    mark.parameters.query = MARK_MEDIA_QUERY_V9;
    mark.parameters.options = { ...(mark.parameters.options || {}), queryReplacement: MARK_MEDIA_ARGS_V9 };
  } else notes.push('no Postgres: Mark Media Sent, so a reply to a photo is matched by its caption only');
  if (f.has('HTTP: Desk Mirror')) {
    const body = deskMirrorV91(f.node('HTTP: Desk Mirror').parameters.jsonBody);
    if (body) { f.node('HTTP: Desk Mirror').parameters.jsonBody = body; notes.push('HTTP: Desk Mirror: the message they replied to'); }
    else notes.push('HTTP: Desk Mirror left as it is (its text is not the one V8 sends)');
  }
  if (f.has('Code: Format & Chunk Reply')) {
    const r = rebrandFormatter(f.node('Code: Format & Chunk Reply').parameters.jsCode, { links: fixedLinksOf(playbook) });
    f.node('Code: Format & Chunk Reply').parameters.jsCode = r.js;
    notes.push(...r.did.map((d) => 'Format & Chunk Reply: ' + d));
  }
  wf.name = nameV9('Kaza — WhatsApp AI Sales Agent', effort);
  return { wf, notes };
}

export function buildMetaV9(wf, playbookText, { effort = 'low' } = {}) {
  effortConfig(effort);
  const playbook = checkPlaybook(playbookText);
  const f = new Flow(wf);
  checkV8(f);
  loopToV9(f, 'meta', effort, playbook);
  const notes = [];
  if (f.has('Code: Format Social Reply')) {
    const r = rebrandFormatter(f.node('Code: Format Social Reply').parameters.jsCode, { links: fixedLinksOf(playbook), introduce: false });
    f.node('Code: Format Social Reply').parameters.jsCode = r.js;
    notes.push(...r.did.map((d) => 'Format Social Reply: ' + d));
  }
  wf.name = nameV9('Kaza — Meta Comments & DM Agent (FB + IG)', effort);
  return { wf, notes };
}

// ---------------------------------------------------------------- command line

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [kind, input, output, playbookFile, effort = 'low'] = process.argv.slice(2);
  if (!['whatsapp', 'meta'].includes(kind) || !input || !output || !playbookFile || !EFFORT_CHOICES_V9.includes(effort)) {
    console.error('Usage: node build-v9.mjs whatsapp|meta <your V8 workflow>.json <out>.json <V9 playbook>.md [low|medium]');
    process.exit(1);
  }
  const wf = JSON.parse(fs.readFileSync(input, 'utf8'));
  for (const k of ['id', 'versionId', 'meta', 'pinData', 'active', 'shared', 'tags', 'triggerCount']) delete wf[k];
  const playbook = fs.readFileSync(playbookFile, 'utf8');
  const r = kind === 'whatsapp' ? buildWhatsAppV9(wf, playbook, { effort }) : buildMetaV9(wf, playbook, { effort });
  fs.writeFileSync(output, JSON.stringify(r.wf, null, 2));
  console.log(`Wrote ${output}: ${r.wf.nodes.length} nodes, effort "${effort}" on every turn.`
    + (r.notes.length ? `\n  Also changed: ${r.notes.join('; ')}.` : ''));
}
