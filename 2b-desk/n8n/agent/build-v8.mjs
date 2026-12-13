#!/usr/bin/env node
// Builds the V8 agents from your V7 workflow files: more of every reply read from OpenAI's
// cache, fewer lookups of products already shown, and clean WhatsApp formatting. No node
// is added, removed or moved, and no SQL to run; only these change:
//   - one thinking effort for every turn ("low" by default, or "none"). V6/V7 switched
//     between "none" (small talk) and "low", and OpenAI's caching guide says changing the
//     request's reasoning.effort can rewrite the hidden system instructions, so the cached
//     start no longer matches: in a test the "send me their photos" turn, the only "none"
//     turn, read nothing from the cache and cost as much as the heaviest turn;
//   - while the whole chat fits the 40 messages Load Context reads, it starts at its first
//     message every turn (nodes/prompt_shared.js), so the cache keeps finding it; V7 moved
//     the start every few turns once the chat passed 20 messages;
//   - a product whose price the reply gives counts as shown even when the model left out
//     [[shown:ID]] (nodes/reply_tags.js): the next turn's cards then hold the products
//     just talked about, and "compare them" is answered from them with no search;
//   - the playbook and the tool descriptions say so: a product with a card is already
//     looked up; at most one product_details call per product; no list bullets;
//   - WhatsApp formatting: no "* " / "- " / "• " bullets and no lone "*" left on a line;
//   - the reply's text (Code: Agent Step): only the message marked final_answer when the
//     answer has several, and never the same reply twice (seen without thinking).
//
//   node build-v8.mjs whatsapp "<WhatsApp agent V7>.json" "<out>.json" [low|none]
//   node build-v8.mjs meta     "<Meta Comments & DM agent V7>.json" "<out>.json" [low|none]
//
// The files you pass in hold your addresses and credentials; the output does too, so keep
// both out of git. Nothing here contains them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Flow, codeOf, readNode, waInputCode } from './build.mjs';
import { V7_TOOLS } from './build-v7.mjs';

// The same effort on every turn keeps the cached start the same. "none" spends no thinking
// tokens; "low" thinks a little before choosing tools and products.
export const EFFORT_V8 = 'low';
export const EFFORT_CHOICES_V8 = ['low', 'none'];
const effortConfig = (effort) => {
  if (!EFFORT_CHOICES_V8.includes(effort)) throw new Error(`The effort must be one of: ${EFFORT_CHOICES_V8.join(', ')}.`);
  return { effort, efforts: [effort], effort_map: { low: effort, medium: effort } };
};

// Added to the V7 tool descriptions (names and arguments stay as they are).
export const V8_TOOL_NOTES = {
  find_products: 'Not for a product whose card is in PRODUCT_IN_FOCUS: it is already looked up, so compare, recommend and answer from its card.',
  product_details: 'At most once per product; if it does not have the answer, say so instead of searching again.',
};

export function v8Tools(tools) {
  return tools.map((t) => {
    const note = V8_TOOL_NOTES[t.name];
    if (!note) return t;
    const base = V7_TOOLS[t.name] ? V7_TOOLS[t.name].description : String(t.description || '');
    return { ...t, description: base + ' ' + note };
  });
}

// The playbook (system message) edits. Each sentence is found in the V7 playbook and
// extended; one that is not found (you edited your playbook) is added at the end instead.
export const PLAYBOOK_EDITS = {
  whatsapp: [
    {
      find: 'No headers, tables, "-" bullets, labels like "Price:", or emojis.',
      to: 'No headers, tables, bullets of any kind ("-", "*" or "•"), labels like "Price:", or emojis.',
      rule: 'Formatting: no list bullets of any kind ("-", "*" or "•"); one idea per line instead.',
    },
    {
      find: "- find_products: before you mention a product you haven't looked up.",
      to: "- find_products: before you mention a product you haven't looked up. A product with a card in PRODUCT_IN_FOCUS is already looked up: compare, recommend and answer from its card, with no call.",
      rule: 'A product with a card in PRODUCT_IN_FOCUS is already looked up: compare, recommend and answer from its card, with no call.',
    },
    {
      find: 'customer_asked_price = true only when they explicitly ask the price again.',
      to: 'customer_asked_price = true only when they explicitly ask the price again. At most one product_details call per product: if it does not have the answer (battery, ports and build are often missing), say so in one line.',
      rule: 'At most one product_details call per product: if it does not have the answer, say so in one line.',
    },
  ],
  meta: [
    {
      find: "product_details only for what they and PRODUCT_IN_FOCUS don't show.",
      to: "product_details only for what they and PRODUCT_IN_FOCUS don't show, at most once per product. A product with a card in PRODUCT_IN_FOCUS is already looked up: compare, recommend and answer from its card, with no call.",
      rule: 'A product with a card in PRODUCT_IN_FOCUS is already looked up: compare, recommend and answer from its card, with no call. At most one product_details call per product.',
    },
    // (the Meta playbook already forbids asterisks and bullets; Reply Tags tidies them too)
  ],
};

export function v8Playbook(text, kind) {
  let t = String(text || '');
  const added = [];
  for (const e of PLAYBOOK_EDITS[kind]) {
    if (t.includes(e.to)) continue;
    if (t.includes(e.find)) t = t.replace(e.find, () => e.to);
    else added.push(e.rule);
  }
  if (added.length) t = t.replace(/\s*$/, '') + '\n\n# ALSO\n' + added.map((r) => '- ' + r).join('\n');
  return { text: t, added };
}

const configOf = (f, name) => {
  const js = String(f.node(name).parameters.jsCode || '');
  const m = js.match(/^const CONFIG = (.*);\n/);
  if (!m) throw new Error(`"${name}" has no CONFIG line: build from your V7 file.`);
  return JSON.parse(m[1]);
};

function checkV7(f) {
  for (const n of ['Code: Agent Request', 'Code: Agent Step', 'Code: Reply Tags', 'Postgres: Load Context']) {
    if (!f.has(n)) throw new Error(`The workflow has no node called "${n}": build from your V7 file.`);
  }
  const tags = configOf(f, 'Code: Reply Tags');
  if (tags.auto_shown) throw new Error('This file is already V8: build from your V7 file.');
  if (!tags.shown || !String(f.node('Postgres: Load Context').parameters.query || '').includes('agent.fn_focus_cards(')) {
    throw new Error('This file is not V7 (no [[shown]] or product cards): build from your V7 file.');
  }
}

function loopToV8(f, kind, promptNode, effort) {
  const req = configOf(f, 'Code: Agent Request');
  const playbook = v8Playbook(req.instructions, kind);
  f.node('Code: Agent Request').parameters.jsCode = codeOf('agent_request.js', {
    ...req, ...effortConfig(effort), instructions: playbook.text, tools: v8Tools(req.tools),
  });
  // the reply's text: the final answer only, never the same reply twice (nodes/shared.js)
  f.node('Code: Agent Step').parameters.jsCode = codeOf('agent_step.js', configOf(f, 'Code: Agent Step'));
  f.node('Code: Reply Tags').parameters.jsCode = codeOf('reply_tags.js', {
    ...configOf(f, 'Code: Reply Tags'), auto_shown: true, prompt_node: promptNode, tidy: true,
  });
  return playbook.added;
}

const v8Name = (name, fallback) => String(name || fallback).replace(/\s*V\d+\b.*$/, '') + ' V8';

export function buildWhatsAppV8(wf, { effort = EFFORT_V8 } = {}) {
  effortConfig(effort);
  const f = new Flow(wf);
  checkV7(f);
  const added = loopToV8(f, 'whatsapp', 'Code: Build Agent Input', effort);
  f.node('Code: Build Agent Input').parameters.jsCode = waInputCode();
  wf.name = v8Name(wf.name, '2B — WhatsApp AI Sales Agent');
  return { wf, added };
}

export function buildMetaV8(wf, { effort = EFFORT_V8 } = {}) {
  effortConfig(effort);
  const f = new Flow(wf);
  checkV7(f);
  const prompt = f.node('Code: Agent Prompt');
  const js = String(prompt.parameters.jsCode || '');
  const at = js.indexOf('const AGENT_TEMPLATE = `');
  const end = at < 0 ? -1 : js.indexOf('`;\n', at);
  if (at < 0 || end < 0 || !js.startsWith('const CONFIG = {"focus_on_comment":true};\n')) {
    throw new Error('Code: Agent Prompt is not the V7 node: build from your V7 file.');
  }
  const added = loopToV8(f, 'meta', 'Code: Agent Prompt', effort);
  prompt.parameters.jsCode = 'const CONFIG = {"focus_on_comment":true};\n' + readNode('prompt_shared.js') + '\n'
    + js.slice(at, end + 3) + readNode('meta_agent_prompt.js');
  wf.name = v8Name(wf.name, '2B — Meta Comments & DM Agent (FB + IG)');
  return { wf, added };
}

// ---------------------------------------------------------------- command line

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [kind, input, output, effort = EFFORT_V8] = process.argv.slice(2);
  if (!['whatsapp', 'meta'].includes(kind) || !input || !output || !EFFORT_CHOICES_V8.includes(effort)) {
    console.error('Usage: node build-v8.mjs whatsapp|meta <your V7 workflow>.json <out>.json [low|none]');
    process.exit(1);
  }
  const wf = JSON.parse(fs.readFileSync(input, 'utf8'));
  for (const k of ['id', 'versionId', 'meta', 'pinData', 'active', 'shared', 'tags', 'triggerCount']) delete wf[k];
  const r = kind === 'whatsapp' ? buildWhatsAppV8(wf, { effort }) : buildMetaV8(wf, { effort });
  fs.writeFileSync(output, JSON.stringify(r.wf, null, 2));
  console.log(`Wrote ${output}: ${r.wf.nodes.length} nodes, effort "${effort}" on every turn.`
    + (r.added.length ? `\n  Note: ${r.added.length} playbook rule(s) were added at the end (their sentence was not found):\n  - ${r.added.join('\n  - ')}` : ''));
}
