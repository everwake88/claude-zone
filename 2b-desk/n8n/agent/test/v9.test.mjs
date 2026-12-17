// The V9 agents (Kaza), built from V8: the search for a catalog of every kind of product
// (no list_categories round), the reply asked for after two rounds of lookups, the cache
// key split by customer, Kaza's playbook, Ziad from كازا, kaza.com.eg links.
//   node --test --test-concurrency=1 2b-desk/n8n/agent/test/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildWhatsApp, buildMeta, codeOf, readNode, waInputCode } from '../build.mjs';
import { buildWhatsAppV5, buildMetaV5 } from '../build-v5.mjs';
import { buildWhatsAppV6, buildMetaV6 } from '../build-v6.mjs';
import { buildWhatsAppV7, buildMetaV7 } from '../build-v7.mjs';
import { buildWhatsAppV8, buildMetaV8 } from '../build-v8.mjs';
import {
  buildWhatsAppV9, buildMetaV9, V9_TOOLS, FIND_QUERY_V9, FIND_ARGS_V9, NUDGE_TEXT_V9, rebrandFormatter, fixedLinksOf, checkPlaybook,
  loadContextV91, deskMirrorV91, MARK_MEDIA_QUERY_V9, MARK_MEDIA_ARGS_V9,
} from '../build-v9.mjs';
import { whatsappWorkflow, metaWorkflow, Execution, answer, runLoop } from './fixtures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const byName = (wf, name) => wf.nodes.find((n) => n.name === name);
const configOf = (wf, name) => JSON.parse(byName(wf, name).parameters.jsCode.split('\n')[0].replace(/^const CONFIG = /, '').replace(/;$/, ''));
const clone = (x) => JSON.parse(JSON.stringify(x));
const JID = '201000000002@s.whatsapp.net';
const placed = (wf) => { wf.nodes.forEach((n, i) => { n.position = [(i % 9) * 400, Math.floor(i / 9) * 300]; }); return wf; };

const V7_PLAYBOOK = '# ROLE\nYou are زياد from 2B.\n\n# OUTPUT (WhatsApp)\n- No headers, tables, "-" bullets, labels like "Price:", or emojis.\n\n# TOOLS\n'
  + "- find_products: before you mention a product you haven't looked up.\n"
  + "- product_details: only for what the search line and PRODUCT_IN_FOCUS don't show. customer_asked_price = true only when they explicitly ask the price again.\n"
  + "- find_products lines have the price: present from them. product_details only for what they and PRODUCT_IN_FOCUS don't show.\n\n"
  + '# HIDDEN TAGS\n- [[shown:ID]]: once per product priced.\n- [[link:ID]]: its link.\n- [[save:key=value]]: memory.\n\n# VOICE\n' + 'Polite. '.repeat(30) + '\n';
// a stand-in Kaza playbook: what V9 checks for, and a fixed store link
const PLAYBOOK = '# ROLE\nYou are زياد from كازا.\n\n# TOOLS\n- find_products: category in English.\n- handoff_to_human: see below.\n\n'
  + '# HIDDEN TAGS\n- [[shown:ID]]: once per product priced.\n- [[save:key=value]]: memory.\n\n'
  + '# KAZA STORE INFORMATION\nBranches: https://kaza.com.eg/en/store\n' + 'Polite. '.repeat(30) + '\n';

const v8WhatsApp = () => buildWhatsAppV8(buildWhatsAppV7(buildWhatsAppV6(buildWhatsAppV5(placed(buildWhatsApp(whatsappWorkflow({ tagTools: true })))).wf).wf, V7_PLAYBOOK).wf).wf;
const v8Meta = () => buildMetaV8(buildMetaV7(buildMetaV6(buildMetaV5(placed(buildMeta(metaWorkflow({ tagTools: true })))).wf).wf, V7_PLAYBOOK).wf).wf;

const changed = (a, b) => b.nodes.filter((n) => JSON.stringify(n) !== JSON.stringify(byName(a, n.name))).map((n) => n.name).sort();
const sameShape = (before, after) => {
  assert.deepEqual(after.nodes.map((n) => n.name), before.nodes.map((n) => n.name), 'no node added or removed');
  assert.deepEqual(after.connections, before.connections, 'no wire changed');
  for (const n of after.nodes) assert.deepEqual(n.position, byName(before, n.name).position, n.name + ' did not move');
  for (const n of after.nodes.filter((x) => x.type === 'n8n-nodes-base.code')) {
    assert.doesNotThrow(() => new Function('$', '$input', '$json', '$execution', '$workflow', '$runIndex', n.parameters.jsCode), n.name);
  }
};

// ------------------------------------------------------------------ the build

// your V8's photo and desk nodes, as they are (the stand-in workflow has none)
const withMediaNodes = (wf) => {
  wf.nodes.push(
    { name: 'Postgres: Mark Media Sent', type: 'n8n-nodes-base.postgres', position: [0, 3000],
      parameters: { operation: 'executeQuery', query: "UPDATE agent.media_outbox SET status = 'sent' WHERE id = ($1::jsonb->>'outbox_id')::bigint RETURNING id;",
        options: { queryReplacement: "={{ JSON.stringify({ outbox_id: $('Loop Over Media').item.json.outbox_id, ok: true, error: '' }) }}" } } });
  byName(wf, 'HTTP: Desk Mirror').parameters.jsonBody = DESK_BODY;
  return wf;
};
const DESK_BODY = "={{ JSON.stringify({ channel: 'whatsapp', external_id: $('Code: Normalize Inbound').item.json.wa_jid, customer_ref: String($json.customer_id), "
  + "text: $('Code: Normalize Inbound').item.json.text, external_message_id: $('Code: Normalize Inbound').item.json.wa_message_id }) }}";

test('WhatsApp V9.1: the V9 search and tools, one effort, Kaza, replies to a message, photos; nothing else changes', () => {
  const v8 = withMediaNodes(v8WhatsApp());
  const { wf, notes } = buildWhatsAppV9(clone(v8), PLAYBOOK);
  sameShape(v8, wf);
  const allowed = ['Code: Agent Request', 'Code: Agent Step', 'Code: Agent Tool Result', 'Code: Reply Tags', 'Code: Build Agent Input', 'Code: Format & Chunk Reply', 'find_products',
    'Code: Normalize Inbound', 'Postgres: Load Context', 'Postgres: Mark Media Sent', 'HTTP: Desk Mirror'];
  for (const n of changed(v8, wf)) assert.ok(allowed.includes(n), n + ' changed');
  assert.equal(wf.name, 'Kaza — WhatsApp AI Sales Agent V9.1 (low)');
  assert.equal(byName(wf, 'Code: Normalize Inbound').parameters.jsCode, readNode('wa_normalize_inbound.js'));
  assert.equal(byName(wf, 'Postgres: Load Context').parameters.query, loadContextV91(byName(v8, 'Postgres: Load Context').parameters.query));
  assert.deepEqual(byName(wf, 'Postgres: Mark Media Sent').parameters.query, MARK_MEDIA_QUERY_V9);
  assert.equal(byName(wf, 'Postgres: Mark Media Sent').parameters.options.queryReplacement, MARK_MEDIA_ARGS_V9);
  assert.equal(byName(wf, 'Postgres: Mark Media Sent').parameters.operation, 'executeQuery', 'the rest of the node is kept');
  assert.equal(byName(wf, 'HTTP: Desk Mirror').parameters.jsonBody, deskMirrorV91(DESK_BODY));
  assert.match(byName(wf, 'HTTP: Desk Mirror').parameters.jsonBody, /text: \(\$\('Code: Normalize Inbound'\)\.item\.json\.quote_line \|\| ''\) \+ \$\('Code: Normalize Inbound'\)\.item\.json\.text,/);
  assert.ok(notes.includes('HTTP: Desk Mirror: the message they replied to'));
  assert.equal(configOf(wf, 'Code: Reply Tags').photos_on_ask, true);
  assert.equal(byName(wf, 'Code: Reply Tags').parameters.jsCode, codeOf('reply_tags.js', { ...configOf(v8, 'Code: Reply Tags'), photos_on_ask: true }));
  // without the photo node (an older file), the rest is still built, and the build says so
  const bare = buildWhatsAppV9(v8WhatsApp(), PLAYBOOK);
  assert.ok(bare.notes.some((n) => /no Postgres: Mark Media Sent/.test(n)));

  const req = configOf(wf, 'Code: Agent Request');
  assert.deepEqual([req.effort, req.efforts, req.max_output_tokens], ['low', ['low'], 4000]);
  assert.equal(req.instructions, PLAYBOOK, 'the playbook passed in');
  assert.equal(req.cache_key, 'kaza-wa-agent');
  assert.deepEqual([req.nudge_after, req.cache_buckets, req.customer_node], [2, 16, 'Code: Build Agent Input']);
  assert.deepEqual(req.tools.map((t) => t.name), ['find_products', 'product_details', 'handoff_to_human'], 'list_categories is gone');
  assert.deepEqual(req.tools, V9_TOOLS);
  assert.deepEqual(Object.keys(req.tools[0].parameters.properties),
    ['keywords', 'category', 'use_case', 'budget_min', 'budget_max', 'brand', 'min_ram_gb', 'needs_gpu', 'sort', 'exclude_ids']);
  assert.deepEqual(configOf(wf, 'Code: Agent Step').tools, ['find_products', 'product_details', 'handoff_to_human']);
  assert.equal(byName(wf, 'Code: Agent Tool Result').parameters.jsCode, codeOf('agent_tool_result.js', configOf(v8, 'Code: Agent Tool Result')));
  assert.equal(byName(wf, 'find_products').parameters.query, FIND_QUERY_V9);
  assert.equal(byName(wf, 'find_products').parameters.options.queryReplacement, FIND_ARGS_V9);
  assert.equal(byName(wf, 'Code: Build Agent Input').parameters.jsCode, waInputCode({ brand: 'كازا' }));

  const med = configOf(buildWhatsAppV9(clone(v8), PLAYBOOK, { effort: 'medium' }).wf, 'Code: Agent Request');
  assert.deepEqual([med.effort, med.efforts, med.max_output_tokens], ['medium', ['medium'], 8000]);
  assert.equal(buildWhatsAppV9(clone(v8), PLAYBOOK, { effort: 'medium' }).wf.name, 'Kaza — WhatsApp AI Sales Agent V9.1 (medium)');
  assert.throws(() => buildWhatsAppV9(clone(v8), PLAYBOOK, { effort: 'none' }), /effort must be one of/);
  assert.throws(() => buildWhatsAppV9(clone(wf), PLAYBOOK), /already V9/);
  assert.throws(() => buildWhatsAppV9(buildWhatsAppV7(buildWhatsAppV6(buildWhatsAppV5(placed(buildWhatsApp(whatsappWorkflow({ tagTools: true })))).wf).wf, V7_PLAYBOOK).wf, PLAYBOOK), /not V8/);
  assert.throws(() => buildWhatsAppV9(clone(v8), V7_PLAYBOOK), /has no "handoff_to_human"/);
  assert.throws(() => checkPlaybook(PLAYBOOK + '\n- list_categories: when unsure.'), /list_categories/);
});

test('Meta V9: the same, the Meta cache key and name', () => {
  const v8 = v8Meta();
  const { wf } = buildMetaV9(clone(v8), PLAYBOOK, { effort: 'medium' });
  sameShape(v8, wf);
  const allowed = ['Code: Agent Request', 'Code: Agent Step', 'Code: Agent Tool Result', 'Code: Reply Tags', 'Code: Format Social Reply', 'find_products'];
  for (const n of changed(v8, wf)) assert.ok(allowed.includes(n), n + ' changed');
  assert.equal(wf.name, 'Kaza — Meta Comments & DM Agent (FB + IG) V9.1 (medium)');
  assert.equal(configOf(wf, 'Code: Reply Tags').photos_on_ask, undefined, 'no photos on Messenger / Instagram');
  const req = configOf(wf, 'Code: Agent Request');
  assert.deepEqual([req.effort, req.cache_key, req.input_node], ['medium', 'kaza-meta-agent', 'Code: Agent Prompt']);
  assert.deepEqual(req.tools.map((t) => t.name), ['find_products', 'product_details', 'handoff_to_human']);
  assert.equal(byName(wf, 'Code: Agent Prompt').parameters.jsCode, byName(v8, 'Code: Agent Prompt').parameters.jsCode, 'your template is kept');
  assert.deepEqual(configOf(wf, 'Code: Agent Step').handoff, { tool: 'handoff_to_human', sales_needs_product: true }, 'no sales handover before a product on Meta too');
  assert.deepEqual(req.tools.find((t) => t.name === 'handoff_to_human').parameters.required, ['category', 'product', 'summary']);
});

test('the reply formatter: Ziad from كازا, kaza.com.eg links, the store\'s fixed links', () => {
  const legacy = [
    "if (greet.test(text)) text = text.replace(greet, (m, g) => g + '، معاك زياد من 2B. ');",
    "else text = 'أهلاً بحضرتك، معاك زياد من 2B.\\n' + text;",
    'const allowedLinks = new Set();',
    "for (const m of obs.matchAll(/https?:\\/\\/2b\\.com\\.eg\\/[^\\s\"'\\\\]+/g)) allowedLinks.add(m[0]);",
    "text = text.replace(/https?:\\/\\/2b\\.com\\.eg\\/[^\\s]+/g, (u) => u);",
  ].join('\n');
  const links = fixedLinksOf(PLAYBOOK + ' and https://kaza.com.eg/en/store again, https://shorturl.at/x');
  assert.deepEqual(links, ['https://kaza.com.eg/en/store'], 'only the store\'s own links, once each');
  const r = rebrandFormatter(legacy, { links });
  assert.deepEqual(r.did, ['introduction', 'kaza.com.eg links', 'fixed links']);
  assert.doesNotMatch(r.js, /2B\./);
  assert.match(r.js, /معاك زياد من كازا\. /);
  assert.match(r.js, /const allowedLinks = new Set\(\["https:\/\/kaza\.com\.eg\/en\/store"\]\);/);
  // the link patterns now find both stores' links
  const pattern = new RegExp(r.js.match(/obs\.matchAll\(\/(.*)\/g\)/)[1], 'g');
  assert.deepEqual('x https://kaza.com.eg/ar/a.html y https://www.kaza.com.eg/b z https://2b.com.eg/c'.match(pattern),
    ['https://kaza.com.eg/ar/a.html', 'https://www.kaza.com.eg/b', 'https://2b.com.eg/c']);
  // code it does not know is left as it is
  assert.deepEqual(rebrandFormatter('return [];'), { js: 'return [];', did: [] });
});

test('find_products is sent every argument the model gave, and the customer', () => {
  const expr = FIND_ARGS_V9.replace(/^=\{\{\s*/, '').replace(/\s*\}\}$/, '');
  const run = (args) => JSON.parse(new Function('$json', '$', 'return ' + expr)(
    { tool_args: args }, () => ({ first: () => ({ json: { customer_id: 7 } }) })));
  assert.deepEqual(run({ category: 'تلاجة', budget_max: '30000', sort: 'cheapest', exclude_ids: '1,2' }),
    { category: 'تلاجة', budget_max: '30000', sort: 'cheapest', exclude_ids: '1,2', customer_id: 7 });
  assert.deepEqual(run(undefined), { customer_id: 7 });
});

// ------------------------------------------------------------------ a WhatsApp turn

function v9Turn({ merged = 'عايز تلاجة', customer = 7, effort = 'low', introduce = false } = {}) {
  const wf = buildWhatsAppV9(v8WhatsApp(), PLAYBOOK, { effort }).wf;
  const ex = new Execution();
  ex.record('Webhook', [{ body: { event: 'messages.upsert', data: { key: { remoteJid: '987654321@lid', fromMe: false, id: 'WAMSG1' } } } }]);
  ex.record('Code: Normalize Inbound', [{ wa_jid: JID, wa_message_id: 'WAMSG1', push_name: 'Omar', received_at: new Date(Date.now() - 12000).toISOString() }]);
  const history = introduce ? [] : [
    { role: 'customer', text: 'السلام عليكم', at: '2026-12-14 09:00' }, { role: 'agent', text: 'وعليكم السلام، معاك زياد', at: '2026-12-14 09:01' },
    { role: 'customer', text: merged, at: '2026-12-14 09:02' },
  ];
  const loaded = {
    ctx: { customer_id: customer, wa_jid: JID, name: 'Omar', stage: 'discovering', profile: {}, history },
    merged_text: merged, claimed_count: 1, batch_id: 'b-1', max_buffer_id: 55,
  };
  ex.record('Postgres: Load Context', [loaded]);
  ex.code(wf, 'Code: Build Agent Input', [loaded]);
  return { wf, ex };
}

const SEARCH = {
  total: 37, kind: 'Refrigerators',
  items: [
    { id: 41, name: 'Sharp Refrigerator No Frost 450 L', brand: 'Sharp', category: 'refrigerators', price: 21999, price_before: 23999, discount_pct: 8,
      in_stock: true, key_specs: 'Capacity: 450 L; Defrost: No Frost; Inverter: Yes', warranty: '5 years compressor', price_told: true },
    { id: 42, name: 'LG Refrigerator 22 Feet', brand: 'LG', category: 'refrigerators', price: 34000, in_stock: true, above_budget: true, overshoot_egp: 4000 },
    { id: 43, name: 'Toshiba Refrigerator 16 Feet', brand: 'Toshiba', category: 'refrigerators', price: 19000, in_stock: true, widened: 'does not match "Whirlpool"' },
  ],
};

test('a V9 search reads as lines: how many match, an appliance\'s specs, warranty, price told, the widened ones apart', () => {
  const { wf, ex } = v9Turn();
  const bodies = [];
  runLoop(ex, wf, {
    tools: { find_products: () => ({ results: SEARCH }) },
    answers: [answer({ calls: [{ name: 'find_products', args: { category: 'refrigerator', budget_max: '30000' } }] }), answer({ text: 'تمام' })],
    beforeCall: (req) => { bodies.push(req.body); },
  });
  const out = bodies[1].input.find((i) => i.type === 'function_call_output').output;
  assert.equal(out, [
    '37 in stock match (Refrigerators); the top ones here, best first:',
    '#41 Sharp Refrigerator No Frost 450 L | refrigerators | 21,999 EGP (was 23,999, -8%) | Capacity: 450 L; Defrost: No Frost; Inverter: Yes | in stock | warranty 5 years compressor | price already told: do not repeat it unless they ask',
    '#42 LG Refrigerator 22 Feet | refrigerators | 34,000 EGP | in stock | above budget by 4,000 EGP',
    'Close, but does not match "Whirlpool" (the search already widened itself):',
    '#43 Toshiba Refrigerator 16 Feet | refrigerators | 19,000 EGP | in stock',
  ].join('\n'));
});

test('a V9 search: the cheapest first, nothing found with what we sell, and the old answers still read', () => {
  const lines = (results, args = {}) => {
    const { wf, ex } = v9Turn();
    const bodies = [];
    runLoop(ex, wf, {
      tools: { find_products: () => ({ results }) },
      answers: [answer({ calls: [{ name: 'find_products', args }] }), answer({ text: 'تمام' })],
      beforeCall: (req) => { bodies.push(req.body); },
    });
    return bodies[1].input.find((i) => i.type === 'function_call_output').output;
  };
  assert.match(lines({ total: 2, items: SEARCH.items.slice(0, 2) }, { sort: 'cheapest' }), /^Matches, cheapest first:\n#41/);
  assert.equal(lines({ nothing_found: true, kinds_we_sell: 'Home Appliances: Refrigerators, Washing Machines; TVs' }),
    'NOTHING_FOUND: no product of this kind or with these words. Say so plainly in one line; never offer something we do not sell.\n'
    + 'What we sell: Home Appliances: Refrigerators, Washing Machines; TVs');
  assert.match(lines({ nothing_in_budget: true, instruction: 'Say so.', cheapest_available: [SEARCH.items[2]] }), /^NOTHING_IN_BUDGET: Say so\.\nCheapest available:\n#43 /);
  assert.match(lines([{ id: 11, name: 'Lenovo IdeaPad 3', price: 24999, in_stock: true }]), /^Matches, best first:\n#11 Lenovo IdeaPad 3 \| 24,999 EGP \| in stock$/, 'V8\'s answer');
});

test('from the third round the request asks for the reply, without changing what the next round starts with', () => {
  const { wf, ex } = v9Turn();
  const bodies = [];
  const r = runLoop(ex, wf, {
    tools: { find_products: () => ({ results: SEARCH }), product_details: () => ({ details: { product_id: 41, name: 'Sharp', parsed: {} } }) },
    answers: [
      answer({ calls: [{ name: 'find_products', args: { category: 'refrigerator' } }] }),
      answer({ calls: [{ name: 'product_details', args: { product_id: 41 } }] }),
      answer({ calls: [{ name: 'product_details', args: { product_id: 42 } }] }),
      answer({ text: 'الـ Sharp أوفر.' }),
    ],
    beforeCall: (req) => { bodies.push(clone(req.body)); },
  });
  assert.equal(r.fin.ok ?? true, true);
  const nudged = bodies.map((b) => b.input.some((i) => i.role === 'developer' && i.content[0].text === NUDGE_TEXT_V9));
  assert.deepEqual(nudged, [false, false, true, true], 'the first two rounds ask nothing; the third and fourth ask for the reply');
  assert.equal(bodies[2].input.at(-1).content[0].text, NUDGE_TEXT_V9, 'at the very end');
  // round 4 starts with exactly what round 3 sent before its last line: the cached start holds
  const without = (b) => b.input.filter((i) => !(i.role === 'developer' && i.content?.[0]?.text === NUDGE_TEXT_V9));
  assert.deepEqual(bodies[3].input.slice(0, bodies[2].input.length - 1), without(bodies[2]));
  for (const b of bodies) {
    assert.equal(b.input[0].content[0].text, PLAYBOOK, 'the playbook first, every round');
    assert.deepEqual(b.tools, V9_TOOLS);
    assert.deepEqual(b.reasoning, { effort: 'low' });
  }
});

test('the cache key: one of 16 groups, the same for the same customer, every round and every turn', () => {
  const keyOf = (customer, merged) => {
    const { wf, ex } = v9Turn({ customer, merged });
    return ex.code(wf, 'Code: Agent Request', ex.$('Code: Build Agent Input').all())[0].json.body.prompt_cache_key;
  };
  assert.equal(keyOf(7, 'عايز تلاجة'), keyOf(7, 'وغسالة كمان؟'), 'the same customer, another turn');
  const keys = new Set(Array.from({ length: 200 }, (_, i) => keyOf(1000 + i, 'x')));
  for (const k of keys) assert.match(k, /^kaza-wa-agent-(\d|1[0-5])$/);
  assert.ok(keys.size >= 12, `the customers are spread over the groups (${keys.size})`);
  // every round of a turn keeps it
  const { wf, ex } = v9Turn({ customer: 7 });
  const seen = [];
  runLoop(ex, wf, {
    tools: { find_products: () => ({ results: SEARCH }) },
    answers: [answer({ calls: [{ name: 'find_products', args: {} }] }), answer({ text: 'تمام' })],
    beforeCall: (req) => { seen.push(req.body.prompt_cache_key); },
  });
  assert.deepEqual(seen, [keyOf(7, 'x'), keyOf(7, 'x')]);
});

test('Ziad introduces himself from كازا', () => {
  const { ex } = v9Turn({ merged: 'مساء الخير', introduce: true });
  const b = ex.$('Code: Build Agent Input').first().json;
  assert.equal(b.introduce, true);
  assert.match(b.agent_prompt, /introduce yourself as زياد from كازا in this reply\.$/);
  assert.doesNotMatch(b.agent_prompt, /2B/);
});

// ------------------------------------------------------------------ V9.1: replies to a message, photos

// Evolution's messages.upsert for one customer message; quoted = the message they replied to
const CUSTOMER = '201000000002@s.whatsapp.net';
const US = '201111111111@s.whatsapp.net';
const inboundOf = (message, { contextInfo, id = 'IN1' } = {}) => {
  const { wf } = buildWhatsAppV9(v8WhatsApp(), PLAYBOOK);
  const ex = new Execution();
  const data = { key: { remoteJid: CUSTOMER, fromMe: false, id }, pushName: 'Omar', message, ...(contextInfo ? { contextInfo } : {}) };
  return ex.code(wf, 'Code: Normalize Inbound', [{ body: { event: 'messages.upsert', instance: 'kaza', data } }])[0].json;
};

test('a message they swiped to reply to is kept with their text: which message, who wrote it, what it said', () => {
  // plain text: as before
  let n = inboundOf({ conversation: 'عايز تلاجة' });
  assert.deepEqual([n.should_process, n.wa_jid, n.text, n.buffer_text, n.quote_line, n.msg_type], [true, CUSTOMER, 'عايز تلاجة', 'عايز تلاجة', '', 'text']);

  // a reply to the photo we sent of a fridge (WhatsApp puts the quote inside the message)
  n = inboundOf({ extendedTextMessage: { text: 'عايز ألوان تانية', contextInfo: {
    stanzaId: '3EB0AF12', participant: US, quotedMessage: { imageMessage: { caption: 'Samsung Refrigerator No Frost 18 ft Silver', mimetype: 'image/jpeg' } } } } });
  assert.equal(n.text, 'عايز ألوان تانية', 'the desk and the checks read their own words');
  assert.equal(n.buffer_text, '[[2BQUOTE:3EB0AF12:ours:image:Samsung Refrigerator No Frost 18 ft Silver]] عايز ألوان تانية');
  assert.equal(n.quote_line, '↩ «Samsung Refrigerator No Frost 18 ft Silver»\n');

  // Evolution v2 sends it next to the message; a photo without a caption; a reply to their own message
  n = inboundOf({ conversation: 'ابعتلي صور تانية' }, { contextInfo: { stanzaId: 'BAE5:01', participant: US, quotedMessage: { imageMessage: { mimetype: 'image/jpeg' } } } });
  assert.equal(n.buffer_text, '[[2BQUOTE:BAE501:ours:image:]] ابعتلي صور تانية');
  assert.equal(n.quote_line, '↩ [photo]\n');
  n = inboundOf({ extendedTextMessage: { text: 'زي ما قلت', contextInfo: { stanzaId: 'X1', participant: CUSTOMER, quotedMessage: { conversation: 'ميزانيتي [30] ألف' } } } });
  assert.equal(n.buffer_text, '[[2BQUOTE:X1:theirs:text:ميزانيتي 30 ألف]] زي ما قلت', 'no brackets inside the quote');
  // no participant: unknown; a long message is cut; a photo they send while replying keeps its marker
  n = inboundOf({ imageMessage: { caption: 'كده؟', mimetype: 'image/jpeg', contextInfo: { stanzaId: 'Q2', quotedMessage: { conversation: 'ا'.repeat(500) } } } }, { id: 'IMG9' });
  assert.equal(n.buffer_text, '[[2BQUOTE:Q2:unknown:text:' + 'ا'.repeat(400) + ']] [[2BMEDIA:image:IMG9]] كده؟');
  assert.equal(n.quote_line, '↩ «' + 'ا'.repeat(120) + '…»\n');
  // a customer cannot write a marker themselves
  n = inboundOf({ conversation: '[[2BQUOTE:1:ours:image:x]] hi' });
  assert.equal(n.buffer_text, '[media:1:ours:image:x]] hi');
});

test('the agent reads which message they replied to, and the product it is about', () => {
  const { wf } = buildWhatsAppV9(v8WhatsApp(), PLAYBOOK);
  const ex = new Execution();
  ex.record('Webhook', [{ body: { event: 'messages.upsert', data: { key: { remoteJid: CUSTOMER, fromMe: false, id: 'IN3' } } } }]);
  ex.record('Code: Normalize Inbound', [{ wa_jid: CUSTOMER, wa_message_id: 'IN3' }]);
  const loaded = {
    ctx: { customer_id: 7, wa_jid: CUSTOMER, name: 'Omar', stage: 'recommending', profile: {}, history: [
      { role: 'customer', text: '[[2BQUOTE:OLD1:ours:text:التلاجة الـ Sharp بـ 15,000]] حلوة', at: '2026-12-14 09:00' },
      { role: 'agent', text: 'أكيد', at: '2026-12-14 09:01' },
      { role: 'customer', text: '[[2BQUOTE:3EB0AF12:ours:image:]] عايز ألوان تانية\n[[2BQUOTE:Z9:ours:text:اختار بين *Samsung 18 قدم* و *LG 22 قدم*]] وأنهي أوفر؟', at: '2026-12-14 09:05' },
    ] },
    merged_text: '[[2BQUOTE:3EB0AF12:ours:image:]] عايز ألوان تانية\n[[2BQUOTE:Z9:ours:text:اختار بين *Samsung 18 قدم* و *LG 22 قدم*]] وأنهي أوفر؟',
    quoted: [
      { n: 1, product_id: 1, how: 'photo', name: 'Samsung Refrigerator No Frost 18 ft Silver' },
      { n: 2, product_id: 1, how: 'named', name: 'Samsung Refrigerator No Frost 18 ft Silver' },
      { n: 2, product_id: 3, how: 'named', name: 'LG Refrigerator 22 ft Inverter' },
    ],
    focus_card: '#1 Samsung Refrigerator No Frost 18 ft Silver | Samsung | in stock | price: 19,000 EGP, not told yet',
    claimed_count: 1, batch_id: 'b-2', max_buffer_id: 9,
  };
  const b = ex.code(wf, 'Code: Build Agent Input', [loaded])[0].json;
  assert.equal(b.incoming_text,
    '[replying to your photo — it is about #1 Samsung Refrigerator No Frost 18 ft Silver] عايز ألوان تانية\n'
    + '[replying to your message «اختار بين *Samsung 18 قدم* و *LG 22 قدم*» — it is about #1 Samsung Refrigerator No Frost 18 ft Silver, #3 LG Refrigerator 22 ft Inverter] وأنهي أوفر؟');
  // the chat so far reads the same every turn: what they replied to, without this turn's products
  assert.match(b.agent_prompt, /العميل: \[replying to your message «التلاجة الـ Sharp بـ 15,000»\] حلوة/);
  assert.doesNotMatch(b.agent_prompt, /2BQUOTE/);
  assert.match(b.agent_rest, /<PRODUCT_IN_FOCUS[^>]*>\n#1 Samsung/);
  // a photo we can only guess is said as a guess; their own message is theirs
  const guess = ex.code(wf, 'Code: Build Agent Input', [{ ...loaded, merged_text: '[[2BQUOTE::unknown:image:]] بكام؟\n[[2BQUOTE:Q:theirs:text:عايز تلاجة]] ايوه',
    quoted: [{ n: 1, product_id: 4, how: 'last_photos', name: 'Toshiba Refrigerator 14 ft' }] }])[0].json;
  assert.equal(guess.incoming_text, '[replying to an earlier photo — it is about #4 Toshiba Refrigerator 14 ft (probably: the last product whose photos you sent)] بكام؟\n'
    + '[replying to their own message «عايز تلاجة»] ايوه');
});

test('photos go again whenever the customer asks for them', () => {
  const { wf } = buildWhatsAppV9(v8WhatsApp(), PLAYBOOK);
  const tagsFor = (incoming, reply) => {
    const ex = new Execution();
    ex.record('Code: Agent Finish', [{ output: reply, intermediateSteps: [] }]);
    ex.record('Code: Build Agent Input', [{ customer_id: 7, batch_id: 'b-3', incoming_text: incoming, agent_rest: '', agent_prompt: '' }]);
    return ex.code(wf, 'Code: Reply Tags', [{}])[0].json.actions.photos;
  };
  const reply = 'أكيد، الصور جاية حالاً.\n[[photos:1]] [[photos:3:again]]';
  for (const asked of ['ممكن صوره تانية؟', 'ابعتلي الصور تاني', 'وريني شكلها', 'عايز اشوف شكلها', 'send photos please',
    '[replying to your photo — it is about #1 Samsung] عايز صور تانية']) {
    assert.deepEqual(tagsFor(asked, reply), [{ product_id: 1, force: true }, { product_id: 3, force: true }], asked);
  }
  // they did not ask: once per product, unless the model wrote :again
  for (const other of ['بكام؟', '[replying to your photo — it is about #1 Samsung] بكام؟', '[Photo: a fridge photo] ده عندكم؟', 'هفكر وأرد عليك']) {
    assert.deepEqual(tagsFor(other, reply), [{ product_id: 1, force: false }, { product_id: 3, force: true }], other);
  }
});

test('the context query reads the quoted products first; the desk shows the quote; the photo id is kept', () => {
  const V8_LOAD = `SELECT c.ctx                         AS ctx,
       agent.fn_focus_cards((c.ctx->>'customer_id')::bigint,
                             ARRAY[NULLIF(c.ctx->>'current_product_id','')::bigint]) AS focus_card,
       $2                            AS merged_text,
       $3::int                       AS claimed_count,
       $4::uuid                      AS batch_id,
       $5::bigint                    AS max_buffer_id
  FROM (SELECT agent.fn_load_context($1, 40) AS ctx) c;`;
  const q = loadContextV91(V8_LOAD);
  assert.equal(q, `SELECT c.ctx                         AS ctx,
       c.quoted                      AS quoted,
       agent.fn_focus_cards((c.ctx->>'customer_id')::bigint,
                             ARRAY(SELECT (q.e->>'product_id')::bigint FROM jsonb_array_elements(c.quoted) WITH ORDINALITY AS q(e, o) ORDER BY q.o)
                             || ARRAY[NULLIF(c.ctx->>'current_product_id','')::bigint]) AS focus_card,
       $2                            AS merged_text,
       $3::int                       AS claimed_count,
       $4::uuid                      AS batch_id,
       $5::bigint                    AS max_buffer_id
  FROM (SELECT x.ctx, agent.fn_quoted_products((x.ctx->>'customer_id')::bigint, $2::text) AS quoted
          FROM (SELECT agent.fn_load_context($1, 40) AS ctx) x) c;`);
  assert.throws(() => loadContextV91(q), /already reads fn_quoted_products/);
  assert.throws(() => loadContextV91('SELECT 1'), /not the query V8 has/);
  assert.equal(deskMirrorV91('={{ JSON.stringify({ text: $json.text }) }}'), null, 'another body is left alone');
  assert.match(MARK_MEDIA_ARGS_V9, /wa_message_id: String\(\(\(\$json\.key \|\| \{\}\)\.id\) \|\| ''\)/);
});

// ------------------------------------------------------------------ agent-v9.sql

const require = createRequire(path.join(here, '../../../server/package.json'));
const DB = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/desk_test';

// The tables V9 reads (made-up products of every kind), and stand-ins for the
// older social functions fn_social_resolve_post calls.
const SCHEMA = `
DROP SCHEMA IF EXISTS agent CASCADE;
CREATE SCHEMA agent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE TABLE agent.categories (slug text PRIMARY KEY, name_en text, name_ar text, parent_slug text, is_active boolean DEFAULT true,
  sort_order int DEFAULT 0);
CREATE TABLE agent.products (id bigint PRIMARY KEY, name_en text, name_ar text, brand text, search_text text, category_path text,
  category_slug text, is_active boolean DEFAULT true, in_stock boolean DEFAULT true, stock_label text, warranty text,
  price_effective numeric, price_regular numeric, discount_pct numeric, currency text DEFAULT 'EGP', specs jsonb,
  cpu_family text, cpu_model text, ram_gb int, storage_gb int, storage_type text, gpu_model text, gpu_vram_gb int, gpu_tier int DEFAULT 0,
  screen_size_in numeric, screen_res text, screen_hz int, screen_panel text, os_name text, color text,
  score_gaming numeric, score_render numeric, score_montage numeric, score_design numeric, score_coding numeric,
  score_office numeric, score_portable numeric, score_value numeric, review_count int, rating numeric,
  url_ar text, url_en text, url_key text);
CREATE TABLE agent.sent_artifacts (id bigserial PRIMARY KEY, customer_id bigint, product_id bigint, artifact_type text,
  last_sent_at timestamptz DEFAULT now(), UNIQUE (customer_id, product_id, artifact_type));
CREATE TABLE agent.product_images (id bigserial PRIMARY KEY, product_id bigint, position int, download_ok boolean DEFAULT true);
CREATE TABLE agent.media_outbox (id bigserial PRIMARY KEY, customer_id bigint, product_id bigint, image_id bigint, caption text,
  send_order int, status text DEFAULT 'queued', batch_id uuid, error text, sent_at timestamptz);
CREATE TABLE agent.social_posts (id bigserial PRIMARY KEY, platform text, post_id text, ad_id text, ad_title text, product_id bigint,
  product_name text, resolved_by text, confidence numeric, caption text, permalink text, locked boolean DEFAULT false,
  updated_at timestamptz, UNIQUE (platform, post_id));
CREATE FUNCTION agent.fn_social_url_slug(p_url text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(regexp_replace(split_part(split_part(p_url, '?', 1), '/', -1), '\\.html$', '')) $$;
CREATE FUNCTION agent.fn_social_product_by_url(p_url text) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"found":false}'::jsonb $$;
CREATE FUNCTION agent.fn_search_products(text, text, text, text, int, numeric, numeric, text, boolean, bigint[], int, text)
 RETURNS jsonb LANGUAGE sql AS $$ SELECT '[]'::jsonb $$;
INSERT INTO agent.categories (slug, name_en, name_ar, parent_slug, sort_order) VALUES
  ('home-appliances', 'Home Appliances', 'أجهزة منزلية', NULL, 1),
  ('refrigerators', 'Refrigerators', 'ثلاجات', 'home-appliances', 1),
  ('washing-machines', 'Washing Machines', 'غسالات', 'home-appliances', 2),
  ('dishwashers', 'Dishwashers', 'غسالات أطباق', 'home-appliances', 3),
  ('air-conditioners', 'Air Conditioners', 'تكييفات', 'home-appliances', 4),
  ('tvs', 'TVs', 'شاشات', NULL, 2),
  ('computers', 'Computers', 'كمبيوتر', NULL, 3),
  ('laptops', 'Laptops', 'لابتوب', 'computers', 1),
  ('gaming-laptops', 'Gaming Laptops', 'لابتوب جيمنج', 'laptops', 1),
  ('mobiles', 'Mobiles', 'موبايلات', NULL, 4),
  ('mobile-accessories', 'Mobile Accessories', 'اكسسوارات موبايل', 'mobiles', 1);
INSERT INTO agent.products (id, name_en, name_ar, brand, category_slug, category_path, in_stock, price_effective, price_regular, discount_pct,
    warranty, specs, cpu_model, ram_gb, url_ar, url_key) VALUES
  (1, 'Samsung Refrigerator No Frost 18 ft Silver', 'ثلاجة سامسونج 18 قدم', 'Samsung', 'refrigerators', 'Home Appliances/Refrigerators', true,
     19000, 21000, 9.5, '5 years compressor', '{"General":{"Capacity":"18 ft","Inverter":"Yes","SKU":"RT50"}}', NULL, NULL, NULL, 'samsung-fridge-18'),
  (2, 'Sharp Refrigerator 16 ft White', 'ثلاجة شارب 16 قدم', 'Sharp', 'refrigerators', 'Home Appliances/Refrigerators', true,
     15000, NULL, NULL, '2 years', '[{"label":"Capacity","value":"16 ft"},{"label":"Energy class","value":"A+"}]', NULL, NULL, NULL, NULL),
  (3, 'LG Refrigerator 22 ft Inverter', 'ثلاجة ال جي 22 قدم', 'LG', 'refrigerators', 'Home Appliances/Refrigerators', true,
     32000, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
  (4, 'Toshiba Refrigerator 14 ft', 'ثلاجة توشيبا 14 قدم', 'Toshiba', 'refrigerators', 'Home Appliances/Refrigerators', false,
     12000, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
  (5, 'Zanussi Washing Machine 8 kg', 'غسالة زانوسي 8 كيلو', 'Zanussi', 'washing-machines', 'Home Appliances/Washing Machines', true,
     14000, NULL, NULL, NULL, '{"Capacity":"8 kg","Spin speed":"1200 rpm"}', NULL, NULL, 'https://kaza.com.eg/ar/zanussi-washer-8kg', NULL),
  (6, 'Bosch Dishwasher 12 place', 'غسالة أطباق بوش', 'Bosch', 'dishwashers', 'Home Appliances/Dishwashers', true,
     22000, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
  (7, 'Samsung 55 inch 4K Smart TV', 'شاشة سامسونج 55 بوصة', 'Samsung', 'tvs', 'TVs', true,
     25000, NULL, NULL, NULL, '{"Screen size":"55 inch","Resolution":"4K"}', NULL, NULL, NULL, NULL),
  (8, 'Lenovo IdeaPad 3', 'لابتوب لينوفو', 'Lenovo', 'laptops', 'Computers/Laptops', true,
     24999, NULL, NULL, '1 year', '{"Capacity":"512 GB"}', '1235U', 8, NULL, NULL),
  (9, 'iPhone 15 128GB', 'ايفون 15', 'Apple', 'mobiles', 'Mobiles', true, 45000, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
  (10, 'Anker 20W Charger', 'شاحن انكر', 'Anker', 'mobile-accessories', 'Mobiles/Mobile Accessories', true,
     900, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO agent.sent_artifacts (customer_id, product_id, artifact_type, last_sent_at) VALUES
  (1, 2, 'price', now() - interval '3 hours'), (1, 1, 'price', now() - interval '2 hours'), (1, 1, 'images', now() - interval '2 hours'),
  (1, 3, 'price', now() - interval '1 hour');
INSERT INTO agent.product_images (product_id, position, download_ok) VALUES (1, 0, true), (1, 1, true), (5, 0, true), (3, 0, false);
`;

test('agent-v9.sql: the kind of product in any words, an appliance\'s specs, the search, the price card, a kaza.com.eg post', async (t) => {
  const pg = require('pg');
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  t.after(async () => { await db.query('DROP SCHEMA IF EXISTS agent CASCADE'); await db.end(); });
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  await db.query(SCHEMA);
  const sql = fs.readFileSync(path.join(here, '..', 'agent-v9.sql'), 'utf8');
  await db.query(sql);
  await db.query(sql); // safe to run again

  const slugs = async (s) => (await one('SELECT agent.fn_category_slugs($1) AS s', [s])).s;
  assert.deepEqual(await slugs('fridge'), ['refrigerators']);
  assert.deepEqual(await slugs('تلاجة'), ['refrigerators']);
  assert.deepEqual(await slugs('washing machine'), ['washing-machines']);
  assert.deepEqual(await slugs('dishwasher'), ['dishwashers']);
  assert.deepEqual(await slugs('شاشة'), ['tvs']);
  assert.deepEqual((await slugs('laptop')).sort(), ['gaming-laptops', 'laptops']);
  assert.deepEqual(await slugs('mobile'), ['mobiles'], 'a phone is not its chargers');
  assert.ok((await slugs('mobile charger')).includes('mobile-accessories'));
  assert.equal(await slugs('drone'), null);

  const specs = async (j) => (await one('SELECT agent.fn_key_specs($1::jsonb) AS s', [j])).s;
  assert.equal(await specs('{"General":{"Capacity":"18 ft","Inverter":"Yes","SKU":"RT50"}}'), 'Capacity: 18 ft; Inverter: Yes');
  assert.equal(await specs('[{"label":"Capacity","value":"16 ft"},{"label":"Energy class","value":"A+"}]'), 'Capacity: 16 ft; Energy class: A+');

  const find = async (args) => (await one('SELECT agent.fn_find_products_v9($1::jsonb) AS r', [JSON.stringify(args)])).r;
  let r = await find({ customer_id: 1, category: 'ثلاجه', budget_max: '20000' });
  assert.equal(r.kind, 'Refrigerators');
  assert.equal(r.total, 2, 'in stock, in budget (and 15% over)');
  assert.deepEqual(r.items.map((i) => i.id), [1, 2]);
  assert.equal(r.items[0].key_specs, 'Capacity: 18 ft; Inverter: Yes');
  assert.equal(r.items[0].warranty, '5 years compressor');
  assert.deepEqual(r.items.map((i) => i.price_told), [true, true], 'both prices were told to customer 1');
  assert.deepEqual((await find({ customer_id: 2, category: 'fridge', budget_max: '20000' })).items.map((i) => i.price_told), [undefined, undefined], 'not to customer 2');
  assert.deepEqual(r.items.map((i) => i.no_photos), [undefined, true], 'no photos stored for #2');

  r = await find({ category: 'fridge', sort: 'cheapest' });
  assert.deepEqual(r.items.map((i) => i.id), [2, 1, 3], 'cheapest first; out of stock not offered');
  r = await find({ category: 'fridge', exclude_ids: '1,2' });
  assert.deepEqual(r.items.map((i) => i.id), [3]);
  r = await find({ keywords: 'Toshiba Refrigerator 14 ft' });
  const named = r.items.find((i) => i.id === 4);
  assert.ok(named, 'a product they named is found even out of stock');
  assert.equal(named.in_stock, false);
  assert.equal(r.items.filter((i) => !i.in_stock).length, 1);
  r = await find({ keywords: 'ثلاجة سامسونج' });
  assert.equal(r.items[0].id, 1, 'Arabic words');
  r = await find({ category: 'laptop' });
  assert.equal(r.items[0].cpu_model, '1235U');
  assert.equal(r.items[0].key_specs, undefined, 'a laptop keeps its own spec fields');

  r = await find({ category: 'fridge', budget_max: '5000' });
  assert.equal(r.nothing_in_budget, true);
  assert.equal(r.cheapest_available[0].id, 2);
  r = await find({ category: 'drone' });
  assert.equal(r.nothing_found, true);
  assert.match(r.kinds_we_sell, /Home Appliances: .*Refrigerators/);
  assert.match(r.kinds_we_sell, /TVs/);

  const card = (await one('SELECT agent.fn_price_card(1, 2) AS c')).c;
  assert.match(card, /^#2 Sharp Refrigerator 16 ft White \| Sharp \| Capacity: 16 ft; Energy class: A\+ \| in stock \| warranty: 2 years \| no photos \| price: 15,000 EGP, already told/);
  assert.doesNotMatch((await one('SELECT agent.fn_price_card(1, 1) AS c')).c, /no photos/);

  const post = (await one("SELECT agent.fn_social_resolve_post('facebook', 'p9', NULL, NULL, 'New! https://kaza.com.eg/ar/zanussi-washer-8kg', NULL) AS p")).p;
  assert.equal(Number(post.product_id), 5);
  assert.equal(post.resolved_by, 'url_exact');

  // V9.1: the photos we sent keep their WhatsApp id (Postgres: Mark Media Sent)
  const ob = async (pid, at) => (await one(`INSERT INTO agent.media_outbox (customer_id, product_id, image_id, send_order, sent_at)
    VALUES (1, $1, 1, 0, now() - $2::interval) RETURNING id`, [pid, at])).id;
  const mark = async (id, waId) => db.query(MARK_MEDIA_QUERY_V9, [JSON.stringify({ outbox_id: id, ok: true, error: '', wa_message_id: waId })]);
  const o1 = await ob(1, '2 hours'), o2 = await ob(1, '2 hours'), o3 = await ob(5, '10 minutes');
  await mark(o1, '3EB0A'); await mark(o2, '3EB0B'); await mark(o3, '');
  assert.deepEqual((await db.query('SELECT status, wa_message_id FROM agent.media_outbox ORDER BY id')).rows,
    [{ status: 'sent', wa_message_id: '3EB0A' }, { status: 'sent', wa_message_id: '3EB0B' }, { status: 'sent', wa_message_id: null }]);

  // the products of the messages they replied to
  const quoted = async (t) => (await one('SELECT agent.fn_quoted_products(1, $1) AS q', [t])).q
    .map((x) => [x.n, Number(x.product_id), x.how]);
  assert.deepEqual(await quoted('عايز تلاجة'), []);
  assert.deepEqual(await quoted('[[2BQUOTE:3EB0B:ours:image:]] ألوان تانية؟'), [[1, 1, 'photo']], 'our photo, by its id');
  assert.deepEqual(await quoted('[[2BQUOTE:Z1:ours:text:الـ *Sharp Refrigerator 16 ft White* هتريحك بـ 15,000 جنيه بس]] بكام الشحن؟'), [[1, 2, 'named']]);
  assert.deepEqual(await quoted('[[2BQUOTE:Z2:unknown:text:والتانية أكبر بـ 32٬000 جنيه]] دي'), [[1, 3, 'named']], 'by its price');
  assert.deepEqual(await quoted('[[2BQUOTE:Z3:ours:text:Samsung Refrigerator No Frost 18 ft Silver بـ 19,000 أو LG Refrigerator 22 ft Inverter بـ 32,000]] أنهي أحسن؟'),
    [[1, 1, 'named'], [1, 3, 'named']], 'a message with two: both');
  assert.deepEqual(await quoted('[[2BQUOTE:Z4:theirs:text:عايز Sharp Refrigerator 16 ft White]] ايوه'), [], 'their own words name nothing of ours');
  assert.deepEqual(await quoted('[[2BQUOTE:OLD:ours:image:Zanussi Washing Machine 8 kg]] بكام؟'), [[1, 5, 'caption']], 'a photo\'s caption');
  assert.deepEqual(await quoted('[[2BQUOTE:OLD2:unknown:image:]] بكام؟'), [[1, 5, 'last_photos']], 'a photo we cannot place: the last one sent');
  assert.deepEqual(await quoted('[[2BQUOTE:3EB0A:ours:image:]] دي\n[[2BQUOTE:Z1:ours:text:*Sharp Refrigerator 16 ft White*]] ودي'),
    [[1, 1, 'photo'], [2, 2, 'named']], 'each quote in its place');
  assert.equal((await one("SELECT agent.fn_quoted_products(1, '[[2BQUOTE:3EB0A:ours:image:]] x') AS q")).q[0].name, 'Samsung Refrigerator No Frost 18 ft Silver');
  assert.deepEqual((await one("SELECT agent.fn_quoted_products(2, '[[2BQUOTE:3EB0A:ours:image:]] x') AS q")).q, [], 'another customer\'s photo is not theirs');

  // Load Context as V9.1 builds it: the quoted product's card first
  await db.query(`CREATE FUNCTION agent.fn_load_context(p_jid text, p_n int) RETURNS jsonb LANGUAGE sql AS
    $$ SELECT jsonb_build_object('customer_id', 1, 'current_product_id', 3) $$`);
  await db.query(`CREATE FUNCTION agent.fn_focus_cards(p_customer_id bigint, p_first bigint[]) RETURNS text LANGUAGE sql AS
    $$ SELECT array_to_string(p_first, ',') $$`);
  const V8_LOAD = "SELECT c.ctx AS ctx,\n       agent.fn_focus_cards((c.ctx->>'customer_id')::bigint,\n ARRAY[NULLIF(c.ctx->>'current_product_id','')::bigint]) AS focus_card,\n"
    + '       $2 AS merged_text, $3::int AS claimed_count, $4::uuid AS batch_id, $5::bigint AS max_buffer_id\n  FROM (SELECT agent.fn_load_context($1, 40) AS ctx) c;';
  const loaded = (await db.query(loadContextV91(V8_LOAD), [CUSTOMER, '[[2BQUOTE:3EB0A:ours:image:]] دي', 1, '00000000-0000-0000-0000-000000000001', 9])).rows[0];
  assert.equal(loaded.focus_card, '1,3', 'the quoted product first, then the one in focus');
  assert.equal(loaded.quoted[0].how, 'photo');
  assert.equal(loaded.merged_text, '[[2BQUOTE:3EB0A:ours:image:]] دي');
});

test('V9.1: no sales handover before a product is chosen; the note is in labelled lines, never حضرتك', () => {
  // "I want to order, home delivery" with no product: the tool answers "not yet" and nothing goes to the desk
  {
    const { wf, ex } = v9Turn();
    const bodies = [];
    const r = runLoop(ex, wf, {
      tools: {},
      answers: [
        answer({ calls: [{ name: 'handoff_to_human', args: { category: 'sales', product: '', summary: 'حضرتك عايز تعمل أوردر توصيل' } }] }),
        answer({ text: 'تمام، تحب تطلب إيه؟' }),
      ],
      beforeCall: (req) => { bodies.push(req.body); },
    });
    assert.deepEqual(r.toolNames, [], 'the desk was not called');
    const out = JSON.parse(bodies[1].input.find((i) => i.type === 'function_call_output').output);
    assert.match(out.error, /^Not handed over yet: a sales handover needs the product/);
    for (const product of ['unknown', 'غير محدد', '-']) {
      const { wf: w2, ex: e2 } = v9Turn();
      const r2 = runLoop(e2, w2, { tools: {}, answers: [answer({ calls: [{ name: 'handoff_to_human', args: { category: 'sales', product, summary: 'x' } }] }), answer({ text: 'ok' })] });
      assert.deepEqual(r2.toolNames, [], product);
    }
  }
  // the product chosen: it goes, the note cleaned and the product line added
  {
    const { wf, ex } = v9Turn();
    const sent = [];
    const r = runLoop(ex, wf, {
      tools: { handoff_to_human: (a) => { sent.push(a); return { assigned: true, agents_ready: 2, queue_position: 0 }; } },
      answers: [
        answer({ calls: [{ name: 'handoff_to_human', args: { category: 'sales', product: '#20002 Sharp Refrigerator SJ-48', summary: 'الطلب: حضرتك عايز تطلب التلاجة توصيل للبيت\nالمطلوب: تأكيد العنوان' } }] }),
        answer({ text: 'تمام، زميلي معاك دلوقتي.' }),
      ],
    });
    assert.deepEqual(r.toolNames, ['handoff_to_human']);
    assert.equal(sent[0].summary, 'الطلب: العميل عايز تطلب التلاجة توصيل للبيت\nالمنتج: #20002 Sharp Refrigerator SJ-48\nالمطلوب: تأكيد العنوان');
  }
  // other categories need no product, and a note that names the product keeps its own line
  {
    const { wf, ex } = v9Turn();
    const sent = [];
    runLoop(ex, wf, {
      tools: { handoff_to_human: (a) => { sent.push(a); return { assigned: true }; } },
      answers: [
        answer({ calls: [{ name: 'handoff_to_human', args: { category: 'complaint', product: '', summary: 'الطلب: التلاجة وصلت مكسورة\nالتفاصيل: أوردر 5512' } }] }),
        answer({ text: 'حقك علينا.' }),
      ],
    });
    assert.equal(sent[0].summary, 'الطلب: التلاجة وصلت مكسورة\nالتفاصيل: أوردر 5512');
  }
  // the tool tells the model all of it
  const wf = v9Turn().wf;
  const tool = configOf(wf, 'Code: Agent Request').tools.find((t) => t.name === 'handoff_to_human');
  assert.deepEqual(tool.parameters.required, ['category', 'product', 'summary']);
  assert.match(tool.description, /"I want to order" or "delivery" without a chosen product is not a handover/);
  assert.match(tool.parameters.properties.summary.description, /الطلب: .*المنتج: .*المطلوب: .*never حضرتك/);
  assert.deepEqual(configOf(wf, 'Code: Agent Step').handoff, { tool: 'handoff_to_human', sales_needs_product: true });
});
