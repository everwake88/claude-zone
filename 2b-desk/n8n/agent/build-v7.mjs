#!/usr/bin/env node
// Builds the V7 agents from your V6 workflow files: fewer paid rounds per reply, and a
// shorter playbook. No node is added, removed or moved; only these change:
//   - products are presented straight from the search lines (they have the price, the
//     price before a discount, main specs and stock) instead of one product_details call
//     each; product_details is only for what the line doesn't show (warranty terms,
//     ports, weight, battery, instalments, the description);
//   - a new hidden tag, [[shown:ID]], records that the reply gave that product's price
//     and puts it in focus (what product_details did before); on WhatsApp a product
//     whose photos go out counts as shown too;
//   - the chat comes with up to 3 product cards (agent-v7.sql: fn_focus_cards): the one
//     in focus, then the ones shown last, with their price and whether it was told, so
//     "قبل الخصم كام" or "أنهي أحسن؟" is answered without a tool call;
//   - FB/IG: the first reply after a comment writes from the post product's card
//     instead of calling product_details first;
//   - the playbook (system message) is the one you pass in: the shorter V7 text; the
//     tool descriptions are shorter too.
//
//   node build-v7.mjs whatsapp "<WhatsApp agent V6>.json" "<out>.json" "<WhatsApp playbook V7>.md"
//   node build-v7.mjs meta     "<Meta Comments & DM agent V6>.json" "<out>.json" "<Meta playbook V7>.md"
//
// The files you pass in hold your addresses and credentials; the output does too, so keep
// both out of git. Nothing here contains them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Flow, codeOf, readNode, waInputCode } from './build.mjs';
import { FIND_QUERY } from './build-v6.mjs';

// The tool descriptions: shorter, and saying what V7 changes. Names, types and required
// arguments stay as they are (the tool nodes read the arguments by name).
export const V7_TOOLS = {
  find_products: {
    description: 'Search the 2B catalog: whenever the customer names a product or a category or describes a need, and before you mention a product you have not looked up. Returns up to 5 matches, best first, each with its price (and the price before a discount), main specs and stock: enough to present it. Results can go up to budget_max + 5000 EGP for a smart upgrade (marked above budget). When fewer than 3 match the keywords, close products without them (or without the brand) are added and marked, so one search is enough.',
    params: {
      keywords: 'Product name or English keywords, e.g. "Lenovo Legion". Empty if they only named a category.',
      category: 'One of: laptops / gaming-laptops / desktops / monitors / printers / mobiles / tablets / mobile-acc / gaming / audio / tv / home-appliances / networking / cameras / smart-watches / storage. Empty if unknown.',
      use_case: 'One of: gaming / render / montage / design / coding / office / portable. Empty if unknown.',
      budget_min: 'Lower end of a budget range, EGP digits ("من 40 لـ 50" → 40000). Empty for a single number or no budget.',
      budget_max: 'Upper end of the budget, or their single number, EGP digits.',
      brand: 'Only if they insist on a brand. Otherwise empty.',
      min_ram_gb: 'Minimum RAM in GB if the use demands it. Otherwise empty.',
      needs_gpu: 'true if a dedicated graphics card is required, false if explicitly not needed, empty if irrelevant.',
    },
  },
  product_details: {
    description: 'One product\'s warranty terms, full spec sheet (ports, weight, battery, pen or touch...), instalments, description and marketing angles, plus what was already shared with this customer (obey it). Only for what the search line and PRODUCT_IN_FOCUS don\'t show.',
    params: {
      product_id: 'The product id.',
      customer_asked_price: 'true only if they just asked the price again. Otherwise empty.',
    },
  },
  list_categories: {
    description: 'The category slugs with how many in-stock products each has. When unsure which slug to pass to find_products.',
    params: {},
  },
  handoff_to_human: {
    description: 'Hand the customer to a colleague in 2B Desk. Only for: complaint (broken, late, wrong, double charge, or upset), followup (an existing order, delivery, replacement or refund), sales (a clear commitment to buy; put [[link:ID]] in your reply), inquiry (they ask for a person, or two failed tries). Never for browsing or price questions you can answer. Answers: assigned (a colleague has it now), agents_ready (0 = nobody on shift), queue_position.',
    params: {
      category: 'Exactly one of: sales, complaint, followup, inquiry.',
      summary: '1-3 short Arabic lines for your colleague: what they want, order number or product, budget, mood.',
    },
  },
};

export function v7Tools(tools) {
  return tools.map((t) => {
    const v = V7_TOOLS[t.name];
    if (!v) return t;
    const props = t.parameters?.properties || {};
    return {
      ...t,
      description: v.description,
      parameters: {
        ...t.parameters,
        properties: Object.fromEntries(Object.entries(props).map(([k, p]) => [k, v.params[k] ? { ...p, description: v.params[k] } : p])),
      },
    };
  });
}

const configOf = (f, name) => {
  const js = String(f.node(name).parameters.jsCode || '');
  const m = js.match(/^const CONFIG = (.*);\n/);
  if (!m) throw new Error(`"${name}" has no CONFIG line: build from your V6 file.`);
  return JSON.parse(m[1]);
};

function checkV6(f) {
  for (const n of ['Code: Agent Request', 'Code: Agent Tool Result', 'Code: Reply Tags', 'Code: AI Run Record', 'Postgres: Load Context', 'find_products']) {
    if (!f.has(n)) throw new Error(`The workflow has no node called "${n}": build from your V6 file.`);
  }
  if (configOf(f, 'Code: Reply Tags').shown) throw new Error('This file is already V7: build from your V6 file.');
  if (String(f.node('find_products').parameters.query || '') !== FIND_QUERY) {
    throw new Error('find_products is not the V6 search (fn_find_products): build from your V6 file.');
  }
}

function readPlaybook(text) {
  const t = String(text || '').replace(/\r\n/g, '\n').trim();
  if (t.length < 500) throw new Error('The playbook is missing or too short.');
  for (const tag of ['[[shown:ID]]', '[[link:ID]]', '[[save:', 'PRODUCT_IN_FOCUS']) {
    if (!t.includes(tag)) throw new Error(`The playbook does not explain ${tag}: V7 needs it.`);
  }
  return t;
}

// The loop: the new playbook and tool descriptions, [[shown]], the run record.
function loopToV7(f, playbook) {
  const req = configOf(f, 'Code: Agent Request');
  f.node('Code: Agent Request').parameters.jsCode = codeOf('agent_request.js', {
    ...req, instructions: readPlaybook(playbook), tools: v7Tools(req.tools),
  });
  f.node('Code: Agent Tool Result').parameters.jsCode = codeOf('agent_tool_result.js', configOf(f, 'Code: Agent Tool Result'));
  f.node('Code: Reply Tags').parameters.jsCode = codeOf('reply_tags.js', { ...configOf(f, 'Code: Reply Tags'), shown: true });
  f.node('Code: AI Run Record').parameters.jsCode = codeOf('ai_run_record.js', configOf(f, 'Code: AI Run Record'));
}

const v7Name = (name, fallback) => String(name || fallback).replace(/\s*V\d+\b.*$/, '') + ' V7';

// ---------------------------------------------------------------- WhatsApp

const WA_CARD = /agent\.fn_product_card\(\(c\.ctx->>'customer_id'\)::bigint,(\s*)NULLIF\(c\.ctx->>'current_product_id',''\)::bigint\)/;

export function buildWhatsAppV7(wf, playbook) {
  const f = new Flow(wf);
  checkV6(f);
  loopToV7(f, playbook);

  // the cards: the product in focus, then the ones shown last
  const load = f.node('Postgres: Load Context');
  const q = String(load.parameters.query || '');
  if (!WA_CARD.test(q)) throw new Error('Postgres: Load Context does not read fn_product_card as V5 built it: build from your V6 file.');
  load.parameters.query = q.replace(WA_CARD, (m, sp) => `agent.fn_focus_cards((c.ctx->>'customer_id')::bigint,${sp}ARRAY[NULLIF(c.ctx->>'current_product_id','')::bigint])`);
  f.node('Code: Build Agent Input').parameters.jsCode = waInputCode();

  wf.name = v7Name(wf.name, '2B — WhatsApp AI Sales Agent');
  return { wf };
}

// ---------------------------------------------------------------- Meta (FB + IG)

const META_CARD = "agent.fn_product_card(($1::jsonb->>'customer_id')::bigint,\n         (SELECT c.current_product_id FROM agent.customers c WHERE c.id = ($1::jsonb->>'customer_id')::bigint)) AS focus_card,";
// the post's product: the event's, else the one of the last post they commented on
const POST_PRODUCT = "(SELECT CASE WHEN x <> '' AND x !~ '[^0-9]' THEN x::bigint END FROM (SELECT COALESCE(NULLIF($1::jsonb->>'product_id',''), agent.fn_social_last_post(($1::jsonb->>'customer_id')::bigint)->>'product_id') AS x) px)";
const CURRENT = "(SELECT c.current_product_id FROM agent.customers c WHERE c.id = ($1::jsonb->>'customer_id')::bigint)";
const META_CARDS = `agent.fn_focus_cards(($1::jsonb->>'customer_id')::bigint,
         CASE WHEN $1::jsonb->>'kind' = 'comment'
              THEN ARRAY[${POST_PRODUCT}, ${CURRENT}]
              ELSE ARRAY[${CURRENT}, ${POST_PRODUCT}] END) AS focus_card,`;
const POST_SAYS = 'Call product_details on THIS id before you write a single word.';
const POST_SAYS_V7 = 'Its card (price, main specs, stock) is first in PRODUCT_IN_FOCUS: write from it. Call product_details on this id first only if there is no card for it or they ask for what the card does not show.';

export function buildMetaV7(wf, playbook) {
  const f = new Flow(wf);
  checkV6(f);
  for (const n of ['Code: Agent Prompt', 'Code: Build Agent Input']) f.node(n);
  loopToV7(f, playbook);

  const load = f.node('Postgres: Load Context');
  const q = String(load.parameters.query || '');
  if (!q.includes(META_CARD)) throw new Error('Postgres: Load Context does not read fn_product_card as V5 built it: build from your V6 file.');
  load.parameters.query = q.replace(META_CARD, () => META_CARDS);

  // the cards on the first reply after a comment too (the post's product first)
  const prompt = f.node('Code: Agent Prompt');
  const js = String(prompt.parameters.jsCode || '');
  const at = js.indexOf('const AGENT_TEMPLATE = `');
  const end = at < 0 ? -1 : js.indexOf('`;\n', at);
  if (at < 0 || end < 0) throw new Error('Code: Agent Prompt is not the V5 node: build from your V6 file.');
  prompt.parameters.jsCode = 'const CONFIG = {"focus_on_comment":true};\n' + readNode('prompt_shared.js') + '\n'
    + js.slice(at, end + 3) + readNode('meta_agent_prompt.js');

  // the post context no longer asks for product_details before the first word
  const input = f.node('Code: Build Agent Input');
  const bi = String(input.parameters.jsCode || '');
  const postFixed = bi.includes(POST_SAYS);
  if (postFixed) input.parameters.jsCode = bi.replace(POST_SAYS, POST_SAYS_V7);

  wf.name = v7Name(wf.name, '2B — Meta Comments & DM Agent (FB + IG)');
  return { wf, postFixed };
}

// ---------------------------------------------------------------- command line

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [kind, input, output, playbookFile] = process.argv.slice(2);
  if (!['whatsapp', 'meta'].includes(kind) || !input || !output || !playbookFile) {
    console.error('Usage: node build-v7.mjs whatsapp|meta <your V6 workflow>.json <out>.json <V7 playbook>.md');
    process.exit(1);
  }
  const wf = JSON.parse(fs.readFileSync(input, 'utf8'));
  for (const k of ['id', 'versionId', 'meta', 'pinData', 'active', 'shared', 'tags', 'triggerCount']) delete wf[k];
  const playbook = fs.readFileSync(playbookFile, 'utf8');
  const r = kind === 'whatsapp' ? buildWhatsAppV7(wf, playbook) : buildMetaV7(wf, playbook);
  fs.writeFileSync(output, JSON.stringify(r.wf, null, 2));
  console.log(`Wrote ${output}: ${r.wf.nodes.length} nodes.`
    + (kind === 'meta' && !r.postFixed ? '\n  Warning: the post context text in Code: Build Agent Input was not found; it may still ask for product_details first.' : ''));
}
