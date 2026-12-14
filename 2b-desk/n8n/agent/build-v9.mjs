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
//
//   node build-v9.mjs whatsapp "<WhatsApp agent V8>.json" "<out>.json" "<WhatsApp playbook V9>.md" [low|medium]
//   node build-v9.mjs meta     "<Meta Comments & DM agent V8>.json" "<out>.json" "<Meta playbook V9>.md" [low|medium]
//
// The files you pass in hold your addresses and credentials; the output does too, so keep
// both out of git. Nothing here contains them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Flow, codeOf, waInputCode } from './build.mjs';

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

const S = (description) => ({ type: 'string', description });
const tool = (name, description, properties, required = []) => ({
  type: 'function', name, description, strict: false,
  parameters: { type: 'object', additionalProperties: false, required, properties },
});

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
    'Hand the customer to a colleague in Kaza Desk. Only for: complaint (broken, late, wrong, double charge, upset or angry, a manager, the same problem a third time, consumer protection or social media), '
    + 'followup (an existing order: delivery, cancelling, payment or instalment problem, return, exchange, warranty claim, AC installation), '
    + 'sales (a clear commitment to buy, or a wholesale, bulk or special price; put [[link:ID]] in your reply), '
    + 'inquiry (they ask for a person, a website and branch price differ, or two failed tries). Never for browsing, price or store questions you can answer. '
    + 'Answers: assigned (a colleague has it now), agents_ready (0 = nobody on shift), queue_position.',
    {
      category: S('Exactly one of: sales, complaint, followup, inquiry.'),
      summary: S('1-3 short Arabic lines for your colleague: what they want, order number or product, budget, mood.'),
    }, ['category', 'summary']),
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

function loopToV9(f, kind, effort, playbook) {
  const req = configOf(f, 'Code: Agent Request');
  f.node('Code: Agent Request').parameters.jsCode = codeOf('agent_request.js', {
    ...req, ...effortConfig(effort), cache_key: CACHE_KEYS_V9[kind], instructions: playbook, tools: v9Tools(req.tools),
    nudge_after: NUDGE_AFTER_V9, nudge_text: NUDGE_TEXT_V9, cache_buckets: CACHE_BUCKETS_V9, customer_node: 'Code: Build Agent Input',
  });
  const step = configOf(f, 'Code: Agent Step');
  f.node('Code: Agent Step').parameters.jsCode = codeOf('agent_step.js', { ...step, tools: step.tools.filter((t) => t !== 'list_categories') });
  // the search's V9 answer, read as lines (nodes/agent_tool_result.js)
  f.node('Code: Agent Tool Result').parameters.jsCode = codeOf('agent_tool_result.js', configOf(f, 'Code: Agent Tool Result', true));
  f.node('Code: Reply Tags').parameters.jsCode = codeOf('reply_tags.js', configOf(f, 'Code: Reply Tags'));
  const find = f.node('find_products');
  find.parameters.query = FIND_QUERY_V9;
  find.parameters.options = { ...(find.parameters.options || {}), queryReplacement: FIND_ARGS_V9 };
}

const nameV9 = (base, effort) => `${base} V9 (${effort})`;

export function buildWhatsAppV9(wf, playbookText, { effort = 'low' } = {}) {
  effortConfig(effort);
  const playbook = checkPlaybook(playbookText);
  const f = new Flow(wf);
  checkV8(f);
  loopToV9(f, 'whatsapp', effort, playbook);
  f.node('Code: Build Agent Input').parameters.jsCode = waInputCode({ brand: BRAND_V9.ar });
  const notes = [];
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
