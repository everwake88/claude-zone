// The V5 agents, built from V4 (as your V4 files are): your layout is kept, the effort is
// chosen per turn, photos / link / memory are hidden tags, the product in focus is read
// with the chat, a thanks gets a ❤️ with no AI call, tool results are short lines, and the
// FB/IG prompt puts the chat first for the cache. The SQL runs against a real Postgres.
//   node --test --test-concurrency=1 2b-desk/n8n/agent/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildWhatsApp, buildMeta } from '../build.mjs';
import { buildWhatsAppV5, buildMetaV5, TAG_TOOLS } from '../build-v5.mjs';
import { whatsappWorkflow, metaWorkflow, Execution, answer, runLoop } from './fixtures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const byName = (wf, name) => wf.nodes.find((n) => n.name === name);
const targets = (wf, from, output = 0) => (wf.connections[from]?.main?.[output] || []).map((t) => t.node);
const configOf = (wf, name) => JSON.parse(byName(wf, name).parameters.jsCode.split('\n')[0].replace(/^const CONFIG = /, '').replace(/;$/, ''));
const cairo = (ms) => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(ms)).replace(',', '');
const minutesAgo = (m) => cairo(Date.now() - m * 60000);
const clone = (x) => JSON.parse(JSON.stringify(x));

// V4 as the build left it, with every node at its own place (like your organized files)
const placed = (wf) => { wf.nodes.forEach((n, i) => { n.position = [(i % 9) * 400, Math.floor(i / 9) * 300]; }); return wf; };
const v4WhatsApp = () => placed(buildWhatsApp(whatsappWorkflow({ tagTools: true })));
const v4Meta = () => placed(buildMeta(metaWorkflow({ tagTools: true })));

function checkWorkflow(wf) {
  const names = new Set(wf.nodes.map((n) => n.name));
  assert.equal(names.size, wf.nodes.length, 'node names are unique');
  for (const [from, conns] of Object.entries(wf.connections)) {
    assert.ok(names.has(from), 'connection from a missing node ' + from);
    for (const outs of Object.values(conns)) for (const o of outs) for (const t of o || []) assert.ok(names.has(t.node), `${from} → missing ${t.node}`);
  }
  for (const n of wf.nodes) {
    for (const m of JSON.stringify(n.parameters).matchAll(/\$\('([^']+)'\)/g)) assert.ok(names.has(m[1]), `${n.name} reads missing node ${m[1]}`);
  }
  for (const n of wf.nodes.filter((x) => x.type === 'n8n-nodes-base.code')) {
    assert.doesNotThrow(() => new Function('$', '$input', '$json', '$execution', '$workflow', '$runIndex', n.parameters.jsCode), n.name);
  }
  const spots = new Set();
  for (const n of wf.nodes) {
    const k = n.position.join(',');
    assert.ok(!spots.has(k), `${n.name} sits on top of another node`);
    spots.add(k);
  }
}

// ------------------------------------------------------------------ the build

test('WhatsApp V5: every node stays where you put it; only the three tag tools go', () => {
  const v4 = v4WhatsApp();
  const before = new Map(v4.nodes.map((n) => [n.name, n.position.join(',')]));
  const { wf, removed } = buildWhatsAppV5(clone(v4));
  checkWorkflow(wf);
  assert.deepEqual(removed, TAG_TOOLS);
  for (const [name, pos] of before) {
    if (TAG_TOOLS.includes(name)) assert.ok(!byName(wf, name), name + ' is gone');
    else assert.equal(byName(wf, name).position.join(','), pos, name + ' did not move');
  }
  const added = wf.nodes.filter((n) => !before.has(n.name)).map((n) => n.name).sort();
  assert.deepEqual(added, ['Code: Reply Tags', 'HTTP: React With Heart', 'IF: Just Thanks?', 'Postgres: Log Reaction', 'Postgres: Reply Actions']);

  // the loop without the tag tools
  const sw = wf.connections['Switch: Which Tool?'].main.map((o) => o[0].node);
  assert.deepEqual(sw, ['find_products', 'product_details', 'list_categories', 'handoff_to_human', 'Code: Agent Request', 'Code: Agent Finish']);
  assert.deepEqual(byName(wf, 'Switch: Which Tool?').parameters.rules.values.map((r) => r.outputKey), ['find_products', 'product_details', 'list_categories', 'handoff_to_human', 'again']);
  const req = configOf(wf, 'Code: Agent Request');
  assert.deepEqual(req.tools.map((t) => t.name), ['find_products', 'product_details', 'list_categories', 'handoff_to_human']);
  assert.deepEqual(configOf(wf, 'Code: Agent Step').tools, ['find_products', 'product_details', 'list_categories', 'handoff_to_human']);
  assert.deepEqual(req.efforts, ['low', 'medium']);
  assert.equal(req.effort, 'medium');

  // the system message: the tools became tags, nothing points at them any more
  const sys = req.instructions;
  assert.doesNotMatch(sys, /send_product_photos|get_product_link|update_customer_profile/);
  assert.match(sys, /- Photos: write \[\[photos:ID\]\] once per product/);
  assert.match(sys, /- Link: write \[\[link:ID\]\] only on buying intent \(how to buy, "هاخده"\)\. It becomes the link, on its own final line\./);
  assert.match(sys, /- Memory: write \[\[save:\.\.\.\]\] in the same reply where you learn a budget or a use, and whenever you ask a question \(asked=its key\)\./);
  assert.match(sys, /\(for example find_products for two different needs, or product_details for two products\)/);
  assert.match(sys, /Write \[\[link:ID\]\] on its own line, even if you sent it before\./);
  assert.match(sys, /answer from PRODUCT_IN_FOCUS/);
  assert.match(sys, /- PRODUCT_IN_FOCUS \(when there is one\)/);
  assert.match(sys, /# HIDDEN TAGS[\s\S]*\[\[photos:ID\]\][\s\S]*\[\[link:ID\]\][\s\S]*\[\[save:key=value\|key=value\]\]/);

  // ❤️ path: Build Agent Input → IF: Just Thanks? → ❤️ → log, or → the AI as before
  assert.deepEqual(targets(wf, 'Code: Build Agent Input'), ['IF: Just Thanks?']);
  assert.deepEqual(targets(wf, 'IF: Just Thanks?', 0), ['HTTP: React With Heart']);
  assert.deepEqual(targets(wf, 'IF: Just Thanks?', 1), ['Code: Agent Request']);
  assert.deepEqual(targets(wf, 'HTTP: React With Heart'), ['Postgres: Log Reaction']);
  const heart = byName(wf, 'HTTP: React With Heart');
  assert.equal(heart.parameters.url, 'https://evo.example.test/message/sendReaction/x');
  assert.match(heart.parameters.jsonBody, /react_key, reaction: '❤️'/);
  assert.equal(heart.onError, 'continueRegularOutput');

  // tags are done after the last "did they write again?" check, right before formatting
  assert.deepEqual(targets(wf, 'IF: Wrote Again Before Sending?', 1), ['Code: Reply Tags']);
  assert.deepEqual(targets(wf, 'IF: Wrote Again Before Sending?', 0), ['Postgres: Drop Turn']);
  assert.deepEqual(targets(wf, 'Code: Reply Tags'), ['Postgres: Reply Actions']);
  assert.deepEqual(targets(wf, 'Postgres: Reply Actions'), ['Code: Format & Chunk Reply']);
  assert.equal(byName(wf, 'Postgres: Reply Actions').parameters.query, 'SELECT agent.fn_reply_actions($1::jsonb) AS done;');
  assert.equal(byName(wf, 'Postgres: Reply Actions').onError, 'continueRegularOutput');
  const fmt = byName(wf, 'Code: Format & Chunk Reply').parameters.jsCode;
  assert.match(fmt, /\$\('Code: Reply Tags'\)/);
  assert.doesNotMatch(fmt, /^const \$agent = \$\('Code: Agent Finish'\)\.first\(\)\.json;$/m);

  // a handoff shows the desk readable history
  const body = byName(wf, 'handoff_to_human').parameters.jsonBody.replace(/^=\{\{/, '').replace(/\}\}$/, '');
  const $ = (n) => ({ first: () => ({ json: n === 'Postgres: Load Context'
    ? { ctx: { history: [{ role: 'customer', text: '[[2BMEDIA:image:abc]] زي ده', at: 'x' }, { role: 'agent', text: '[[2BREACT:❤️]]', at: 'y' }] } } : {} }) });
  const sent = JSON.parse(new Function('$', '$json', 'return ' + body)($, { tool_args: { category: 'sales', summary: 'wants it' } }));
  assert.deepEqual(sent.history.map((h) => h.text), ['[Photo] زي ده', '[reacted ❤️]']);
  assert.equal(sent.category, 'sales');

  // the product in focus comes with the chat
  assert.match(byName(wf, 'Postgres: Load Context').parameters.query, /agent\.fn_product_card\([\s\S]*AS focus_card[\s\S]*fn_load_context\(\$1, 40\)/);
  assert.match(wf.name, / V5$/);
  assert.throws(() => buildWhatsAppV5(wf), /already V5/);
  assert.throws(() => buildWhatsAppV5(whatsappWorkflow()), /no node called "Code: Agent Request"/);
});

test('Meta V5: same, no photos; the chat leaves the template; the card joins Load Context', () => {
  const v4 = v4Meta();
  const before = new Map(v4.nodes.map((n) => [n.name, n.position.join(',')]));
  const { wf, removed } = buildMetaV5(clone(v4));
  checkWorkflow(wf);
  assert.deepEqual(removed, ['get_product_link', 'update_customer_profile']);
  assert.ok(!byName(wf, 'send_product_photos'));
  for (const [name, pos] of before) if (byName(wf, name)) assert.equal(byName(wf, name).position.join(','), pos, name + ' did not move');
  assert.deepEqual(targets(wf, 'IF: Reply Ready?', 0), ['Code: Reply Tags']);
  assert.deepEqual(targets(wf, 'IF: Reply Ready?', 1), ['HTTP: Fallback DM']);
  assert.deepEqual(targets(wf, 'Postgres: Reply Actions'), ['Code: Format Social Reply']);
  assert.equal(configOf(wf, 'Code: Reply Tags').photos, false);
  const sys = configOf(wf, 'Code: Agent Request').instructions;
  assert.match(sys, /# HIDDEN TAGS/);
  assert.doesNotMatch(sys, /\[\[photos:/);
  const q = byName(wf, 'Postgres: Load Context').parameters.query;
  assert.match(q, /fn_load_context\(\$1::jsonb->>'jid', 40\)/);
  assert.match(q, /AS post_ctx,\n\s+agent\.fn_product_card\(\(\$1::jsonb->>'customer_id'\)::bigint,[\s\S]*\) AS focus_card,/);
  const prompt = byName(wf, 'Code: Agent Prompt').parameters.jsCode;
  assert.match(prompt, /const AGENT_TEMPLATE = `<POST_CONTEXT>/);
  assert.doesNotMatch(prompt.split('const AGENT_TEMPLATE')[1].split('\n// =====')[0], /CONVERSATION_HISTORY|history_text/);
  assert.ok(!byName(wf, 'IF: Just Thanks?'), 'no ❤️ on Messenger / Instagram');
});

// ------------------------------------------------------------------ a WhatsApp turn

const JID = '201000000000@s.whatsapp.net';
function v5Turn({ history = [], merged = 'عايز لابتوب للمذاكرة', claimed = 1, stage = 'discovering', focus_card = null } = {}) {
  const { wf } = buildWhatsAppV5(v4WhatsApp());
  const ex = new Execution();
  ex.record('Webhook', [{ body: { event: 'messages.upsert', data: { key: { remoteJid: '987654321@lid', fromMe: false, id: 'WAMSG1' } } } }]);
  ex.record('Code: Normalize Inbound', [{ wa_jid: JID, wa_message_id: 'WAMSG1', push_name: 'Omar', received_at: new Date(Date.now() - 12000).toISOString() }]);
  const burst = merged.split('\n').map((text, i, all) => ({ role: 'customer', text, at: minutesAgo(0), i, all }))
    .slice(-claimed).map(({ role, text, at }) => ({ role, text, at }));
  const loaded = {
    ctx: {
      customer_id: 7, wa_jid: JID, name: 'Omar', stage, profile: {},
      current_product_id: focus_card ? 11 : null, current_product_name: focus_card ? 'Lenovo IdeaPad 3' : null,
      history: history.concat(burst),
    },
    focus_card, merged_text: merged, claimed_count: claimed, batch_id: 'b-1', max_buffer_id: 55,
  };
  ex.record('Postgres: Load Context', [loaded]);
  const b = ex.code(wf, 'Code: Build Agent Input', [loaded])[0].json;
  return { wf, ex, b };
}
const told = (text, m = 20) => [
  { role: 'customer', text: 'عايز لابتوب للمذاكرة', at: minutesAgo(m + 2) },
  { role: 'agent', text, at: minutesAgo(m) },
];

test('effort per turn: small talk thinks low, shopping thinks medium, the whole turn keeps it', () => {
  const effortOf = (merged, opts = {}) => v5Turn({ merged, ...opts }).b.effort;
  assert.equal(effortOf('مساء الخير'), 'low');
  assert.equal(effortOf('فين الفرع؟'), 'low');
  assert.equal(effortOf('تمام ماشي'), 'low');
  assert.equal(effortOf('عايز لابتوب للمذاكرة'), 'medium');
  assert.equal(effortOf('في حدود 30 ألف'), 'medium');
  assert.equal(effortOf('ايه الفرق بينهم'), 'medium');
  assert.equal(effortOf('rtx 4060 ولا 4050'), 'medium');
  assert.equal(effortOf('[Photo: a laptop box]'), 'medium');
  assert.equal(effortOf('ماشي', { stage: 'objection' }), 'medium');
  assert.equal(effortOf('ممكن تقولي مواعيد الفرع ايه وهل فيه مكان اركن فيه العربية قريب منكم ولا لأ عشان جاي من بعيد'), 'medium');

  const { wf, ex, b } = v5Turn({ history: told('أهلاً بحضرتك'), merged: 'فين الفرع؟' });
  assert.equal(b.effort, 'low');
  const r = runLoop(ex, wf, {
    tools: { list_categories: () => ({ categories: [] }) },
    answers: [answer({ calls: [{ name: 'list_categories', args: {} }] }), answer({ text: 'فروعنا في مدينة نصر وجسر السويس' })],
  });
  assert.equal(r.fin.ok, true);
  const efforts = [0, 1].map((i) => ex.$('Code: Agent Request').all(0, i)[0].json.body.reasoning.effort);
  assert.deepEqual(efforts, ['low', 'low'], 'every round of the turn uses the turn\'s effort');
  assert.deepEqual(r.fin.ai_calls.map((c) => c.effort), ['low', 'low']);
});

test('❤️ instead of a reply: only a thanks or ok after a message that asked nothing', () => {
  const link = 'اللينك فيه كل التفاصيل\nhttps://2b.com.eg/ar/x.html';
  const reacts = (history, merged) => v5Turn({ history, merged }).b.react;
  assert.equal(reacts(told(link), 'شكرا يا زياد 🙏'), true);
  assert.equal(reacts(told(link), 'تمام'), true);
  assert.equal(reacts(told(link), 'وشكرا ليك'), true);
  assert.equal(reacts(told(link), '👍'), true);
  assert.equal(reacts(told(link), 'Thanks!'), true);
  assert.equal(reacts(told('تحب أبعتلك اللينك؟'), 'تمام'), false, 'after a question, "تمام" is an answer');
  assert.equal(reacts(told(link), 'تمام بس عايز اعرف الضمان'), false);
  assert.equal(reacts(told(link), 'شكرا؟'), false);
  assert.equal(reacts([], 'شكرا'), false, 'Ziad has not said anything yet');
  assert.equal(reacts(told(link).concat([{ role: 'customer', text: 'وبيجي بشنطة؟', at: minutesAgo(3) }]), 'شكرا'), false,
    'an earlier message is still unanswered');
  assert.equal(reacts(told(link), '[Photo: a receipt]'), false);

  const { b } = v5Turn({ history: told(link), merged: 'شكرا' });
  assert.deepEqual(b.react_key, { remoteJid: '987654321@lid', fromMe: false, id: 'WAMSG1' }, 'the reaction goes on the message as WhatsApp knows it');
});

test('the product in focus is read with the chat, after the customer state', () => {
  const card = '#11 Lenovo IdeaPad 3 | Lenovo | Intel Core i5 1235U, 8GB RAM | in stock | price not told yet: call product_details before you say it | already shared: nothing';
  const { b } = v5Turn({ merged: 'بطاريته كويسة؟', focus_card: card });
  assert.match(b.agent_rest, /<\/CUSTOMER_STATE>\n\n<PRODUCT_IN_FOCUS note="[^"]+">\n#11 Lenovo IdeaPad 3 \| Lenovo[^\n]*\n<\/PRODUCT_IN_FOCUS>\n\n<KNOWN_ABOUT_CUSTOMER/);
  assert.doesNotMatch(v5Turn({ merged: 'بطاريته كويسة؟' }).b.agent_rest, /PRODUCT_IN_FOCUS/);
});

test('hidden tags: photos queued, link put in place, memory saved; the customer sees none of it', () => {
  const { wf, ex } = v5Turn({ merged: 'عايز لابتوب للمذاكرة في حدود 30 ألف' });
  const r = runLoop(ex, wf, {
    tools: { find_products: () => ({ results: [{ id: 11, name: 'Lenovo IdeaPad 3', price: 24999, in_stock: true }] }) },
    answers: [
      answer({ calls: [{ name: 'find_products', args: { keywords: 'laptop', budget_max: '30000' } }] }),
      answer({ text: 'عندي Lenovo IdeaPad 3 بـ 24,999 جنيه، مناسب جداً للمذاكرة. [[photos:11]]\nلو حابب تطلبه: [[link:11]]\n\n[[save:budget_max=30 ألف|use_cases=study|asked=top_priority|fact=job:طالب]] [[save:stage=closing]] [[mood:happy]]' }),
    ],
  });
  assert.equal(r.fin.ok, true);
  assert.equal(r.left, 0, 'two calls: the tags needed no extra rounds');
  const tags = ex.code(wf, 'Code: Reply Tags', [{}])[0].json;
  assert.deepEqual(tags.actions, {
    customer_id: 7, batch_id: 'b-1',
    photos: [{ product_id: 11, force: false }],
    links: [11],
    saves: [{ fact_key: 'job', fact_value: 'طالب' }, { budget_max: 30000, use_cases: 'study', asked: 'top_priority' }, { stage: 'closing' }],
  });
  assert.equal(tags.text, 'عندي Lenovo IdeaPad 3 بـ 24,999 جنيه، مناسب جداً للمذاكرة.\nلو حابب تطلبه: [[link:11]]');
  assert.deepEqual(tags.tools, ['send_product_photos', 'get_product_link', 'update_customer_profile', 'update_customer_profile']);

  ex.record('Postgres: Reply Actions', [{ done: { links: { 11: { status: 'ok', url: 'https://2b.com.eg/ar/lenovo-ideapad-3.html' } }, photos: [{ product_id: 11, result: { status: 'queued', count: 3 } }], saves: 3 } }]);
  const fmt = ex.code(wf, 'Code: Format & Chunk Reply', [{}])[0].json;
  assert.equal(fmt.full_text, 'عندي Lenovo IdeaPad 3 بـ 24,999 جنيه، مناسب جداً للمذاكرة.\nلو حابب تطلبه:\nhttps://2b.com.eg/ar/lenovo-ideapad-3.html');
  assert.deepEqual(fmt.tools_used, ['find_products', 'get_product_link', 'send_product_photos', 'update_customer_profile', 'update_customer_profile', 'update_customer_profile']);

  ex.record('HTTP: Send Text', [{ key: { id: 'X1' } }]);
  ex.record('Postgres: Log Outbound', [{ run_id: 1 }]);
  const run = ex.code(wf, 'Code: AI Run Record', [{}])[0].json.runs[0];
  assert.equal(run.outcome, 'sent');
  assert.deepEqual(run.tools, ['find_products', 'send_product_photos', 'get_product_link', 'update_customer_profile', 'update_customer_profile']);
  assert.equal(run.reply_text, fmt.full_text);
  // what each tool was asked and what it answered, tags marked as costing no round
  assert.deepEqual(run.tool_calls, [
    { tool: 'find_products', input: { keywords: 'laptop', budget_max: '30000' }, result: '1 found: #11 Lenovo IdeaPad 3' },
    { tool: 'send_product_photos', input: { product_id: 11 }, result: '3 photos sent', tag: true },
    { tool: 'get_product_link', input: { product_id: 11 }, result: 'link added to the reply', tag: true },
    { tool: 'update_customer_profile', input: { fact_key: 'job', fact_value: 'طالب' }, result: 'saved', tag: true },
    { tool: 'update_customer_profile', input: { budget_max: 30000, use_cases: 'study', asked: 'top_priority' }, result: 'saved', tag: true },
    { tool: 'update_customer_profile', input: { stage: 'closing' }, result: 'saved', tag: true },
  ]);
});

test('hidden tags: if the database step fails, the link is left out and no tag shows', () => {
  const { wf, ex } = v5Turn();
  runLoop(ex, wf, { answers: [answer({ text: 'ده لينك الجهاز:\n[[link:11]]\n[[photos:11:again]]' })] });
  const tags = ex.code(wf, 'Code: Reply Tags', [{}])[0].json;
  assert.deepEqual(tags.actions.photos, [{ product_id: 11, force: true }]);
  ex.record('Postgres: Reply Actions', [{ error: 'connection terminated' }]);
  const fmt = ex.code(wf, 'Code: Format & Chunk Reply', [{}])[0].json;
  assert.equal(fmt.full_text, 'ده لينك الجهاز:');
  ex.record('HTTP: Send Text', [{ key: { id: 'X1' } }]);
  ex.record('Postgres: Log Outbound', [{ run_id: 1 }]);
  const run = ex.code(wf, 'Code: AI Run Record', [{}])[0].json.runs[0];
  assert.deepEqual(run.tool_calls, [
    { tool: 'send_product_photos', input: { product_id: 11, again: true }, result: null, tag: true },
    { tool: 'get_product_link', input: { product_id: 11 }, result: null, tag: true },
  ]);
});

test('the costs page learns why a photo was not sent again', () => {
  const { wf, ex } = v5Turn();
  runLoop(ex, wf, {
    tools: { find_products: () => ({ results: { nothing_in_budget: true, instruction: 'Say so.', cheapest_available: [{ id: 12, name: 'HP 250', price: 21000, in_stock: true }] } }) },
    answers: [
      answer({ calls: [{ name: 'find_products', args: { keywords: 'laptop', budget_max: '15000' } }] }),
      answer({ text: 'أرخص جهاز عندنا HP 250 [[photos:12]]' }),
    ],
  });
  ex.code(wf, 'Code: Reply Tags', [{}]);
  ex.record('Postgres: Reply Actions', [{ done: JSON.stringify({ links: {}, photos: [{ product_id: 12, result: { status: 'already_sent', instruction: 'x' } }], saves: 0 }) }]);
  ex.code(wf, 'Code: Format & Chunk Reply', [{}]);
  ex.record('HTTP: Send Text', [{ key: { id: 'X1' } }]);
  ex.record('Postgres: Log Outbound', [{ run_id: 1 }]);
  const run = ex.code(wf, 'Code: AI Run Record', [{}])[0].json.runs[0];
  assert.deepEqual(run.tool_calls, [
    { tool: 'find_products', input: { keywords: 'laptop', budget_max: '15000' }, result: 'nothing in budget; cheapest: #12 HP 250' },
    { tool: 'send_product_photos', input: { product_id: 12 }, result: 'already sent before, not sent again', tag: true },
  ]);
});

test('tool results come back as short lines', () => {
  const { wf, ex } = v5Turn({ merged: 'عايز لابتوب جيمنج في حدود 40 ألف' });
  const details = {
    product_id: 11, sku: 'LN-1', name: 'Lenovo LOQ 15', brand: 'Lenovo', category: 'gaming-laptops', in_stock: true, stock_label: 'In stock',
    specs: { Weight: '2.4 kg' },
    parsed: { cpu: 'Intel Core i5 12450HX', ram_gb: 16, storage: '512GB SSD', gpu: 'NVIDIA RTX 4050 6GB', screen: '15.6" FHD 144Hz IPS', os: 'Windows 11', color: '' },
    description: 'A gaming laptop.', options: null, warranty: '2 years', marketing: { angle: 'smooth gaming' }, images_count: 4,
    already_sent_to_this_customer: { price: false, link: false, images: true },
    price: 41999, price_before: 44999, discount_pct: 6.7, currency: 'EGP', installment: null, price_instruction: 'STATE THE PRICE ONCE.',
  };
  runLoop(ex, wf, {
    tools: {
      find_products: () => ({ results: [
        { id: 11, sku: 'LN-1', name: 'Lenovo LOQ 15', brand: 'Lenovo', category: 'gaming-laptops', price: 41999, price_before: 44999, discount_pct: 6.7, in_stock: true, ram_gb: 16, storage_gb: 512, storage_type: 'SSD', cpu_family: 'Intel Core i5', cpu_model: '12450HX', gpu_model: 'NVIDIA RTX 4050', gpu_vram_gb: 6, screen_size_in: 15.6, screen_res: 'FHD', screen_hz: 144, screen_panel: 'IPS', os_name: 'Windows 11', color: null, above_budget: true, overshoot_egp: 1999, match_score: 77.5 },
        { id: 12, name: 'HP Victus 15', brand: 'HP', category: 'gaming-laptops', price: 38500, price_before: 38500, in_stock: false, ram_gb: 8, above_budget: false, overshoot_egp: 0 },
      ] }),
      product_details: (a) => ({ details: a.product_id === 11 ? details : { error: 'product_not_found', product_id: a.product_id } }),
      list_categories: () => ({ results: { nothing_in_budget: true, instruction: 'NOTHING exists at this budget.', cheapest_available: [{ id: 3, name: 'Acer Aspire 3', price: 15999, in_stock: true, is_cheapest_available: true }] } }),
    },
    answers: [
      answer({ calls: [{ name: 'find_products', args: {} }] }),
      answer({ calls: [{ name: 'product_details', args: { product_id: 11 } }, { name: 'product_details', args: { product_id: 99 } }] }),
      answer({ text: 'تمام' }),
    ],
  });
  const outs = ex.$('Code: Agent Request').all(0, 2)[0].json.body.input.filter((i) => i.type === 'function_call_output').map((i) => i.output);
  assert.equal(outs[0], 'Matches, best first:\n'
    + '#11 Lenovo LOQ 15 | gaming-laptops | 41,999 EGP (was 44,999, -7%) | Intel Core i5 12450HX, 16GB RAM, 512GB SSD, NVIDIA RTX 4050 6GB, 15.6" FHD 144Hz IPS, Windows 11 | in stock | above budget by 1,999 EGP\n'
    + '#12 HP Victus 15 | gaming-laptops | 38,500 EGP | 8GB RAM | OUT OF STOCK');
  assert.equal(outs[1], '#11 Lenovo LOQ 15 | Lenovo | gaming-laptops | in stock In stock\n'
    + 'specs: Intel Core i5 12450HX, 16GB RAM, 512GB SSD, NVIDIA RTX 4050 6GB, 15.6" FHD 144Hz IPS, Windows 11\n'
    + 'spec sheet: {"Weight":"2.4 kg"}\n'
    + 'price: 41,999 EGP (was 44,999, -7%) | STATE THE PRICE ONCE.\n'
    + 'warranty: 2 years\n'
    + 'description: A gaming laptop.\n'
    + 'marketing: {"angle":"smooth gaming"}\n'
    + 'photos stored: 4 | already sent to this customer: price no, link no, photos yes');
  assert.equal(outs[2], JSON.stringify({ details: { error: 'product_not_found', product_id: 99 } }), 'anything else stays JSON');

  const t = v5Turn();
  runLoop(t.ex, t.wf, {
    tools: {
      find_products: () => ({ results: { nothing_in_budget: true, instruction: 'NOTHING exists at this budget.', cheapest_available: [{ id: 3, name: 'Acer Aspire 3', price: 15999, in_stock: true }] } }),
      product_details: () => ({ details: { ...details, price: 'ALREADY_STATED', price_instruction: 'You already told this customer the price.' } }),
    },
    answers: [answer({ calls: [{ name: 'find_products', args: {} }, { name: 'product_details', args: { product_id: 11 } }] }), answer({ text: 'تمام' })],
  });
  const outs2 = t.ex.$('Code: Agent Request').all(0, 1)[0].json.body.input.filter((i) => i.type === 'function_call_output').map((i) => i.output);
  assert.equal(outs2[0], 'NOTHING_IN_BUDGET: NOTHING exists at this budget.\nCheapest available:\n#3 Acer Aspire 3 | 15,999 EGP | in stock');
  assert.match(outs2[1], /\nprice: ALREADY_STATED\. You already told this customer the price\.\n/);
  assert.doesNotMatch(outs2[1], /41,999/);
});

// ------------------------------------------------------------------ a Meta turn

test('Meta: the chat goes first in cached blocks, the template follows, the burst is not repeated', () => {
  const { wf } = buildMetaV5(v4Meta());
  // fixed times: where the chat splits into blocks depends on each message's text and time
  const chat = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'agent' : 'customer', text: `رسالة ${i}`, at: `2026-12-01 10:${String(10 + i)}` }));
  const turn = (history, incoming, extra = {}) => {
    const ex = new Execution();
    ex.record('Postgres: Load Context', [{ ctx: { customer_id: 9, history }, focus_card: '#11 Lenovo IdeaPad 3 | in stock', merged_text: incoming }]);
    ex.record('Code: Build Agent Input', [{
      customer_id: 9, jid: 'ig:1', psid: '1', channel: 'instagram', platform: 'instagram', kind: 'dm', batch_id: 'b-9',
      post_context: 'Direct DM — no post context.', sender_name: 'Mona', profile: {}, history_text: 'OLD', stage: 'recommending',
      incoming_text: incoming, message_count_in_batch: 1, ...extra,
    }]);
    const p = ex.code(wf, 'Code: Agent Prompt', ex.$('Code: Build Agent Input').all())[0].json;
    return { ex, p };
  };
  const now = { role: 'customer', text: 'بكام؟', at: minutesAgo(0) };
  const { ex, p } = turn(chat.concat([now]), 'بكام؟');
  assert.ok(p.chat_blocks.length >= 3, 'this chat splits into blocks');
  assert.ok(p.chat_blocks[0].startsWith('<CONVERSATION_HISTORY>\n['));
  assert.match(p.chat_blocks.join('\n'), /رسالة 11/);
  assert.doesNotMatch(p.chat_blocks.join('\n'), /بكام؟/, 'the new message is not in the chat blocks');
  assert.equal(p.agent_rest, '</CONVERSATION_HISTORY>\n\n'
    + '<PRODUCT_IN_FOCUS note="the product you are talking about: its main specs and what was already shared">\n#11 Lenovo IdeaPad 3 | in stock\n</PRODUCT_IN_FOCUS>\n\n'
    + '<POST_CONTEXT>\nDirect DM — no post context.\n</POST_CONTEXT>\nname: Mona\nfacts: {}\nA `tick` and ${not} a placeholder, path C:\\temp\n<NEW_CUSTOMER_MESSAGE>\nبكام؟\n</NEW_CUSTOMER_MESSAGE>');
  assert.equal(p.effort, 'medium');

  const r = runLoop(ex, wf, { answers: [answer({ text: 'السعر 25,000 جنيه\n[[photos:11]][[save:stage=closing]]' })] });
  const req = ex.$('Code: Agent Request').first().json.body;
  assert.deepEqual(req.input[1].content.map((c) => c.text), p.chat_blocks.concat([p.agent_rest]));
  assert.ok(req.input[1].content.some((c) => c.prompt_cache_breakpoint), 'the complete chat blocks are cache breakpoints');
  assert.equal(r.fin.ok, true);
  const tags = ex.code(wf, 'Code: Reply Tags', [{}])[0].json;
  assert.deepEqual(tags.actions, { customer_id: 9, batch_id: 'b-9', photos: [], links: [], saves: [{ stage: 'closing' }] }, 'no photos on Messenger / Instagram');
  assert.equal(tags.text, 'السعر 25,000 جنيه');

  // two messages later, the complete blocks read the same (the cache finds them)
  const later = turn(chat.concat([now, { role: 'agent', text: 'السعر 25,000 جنيه', at: minutesAgo(0) }, { role: 'customer', text: 'تمام', at: minutesAgo(0) }]), 'تمام');
  assert.deepEqual(later.p.chat_blocks.slice(0, p.chat_blocks.length - 1), p.chat_blocks.slice(0, -1));
  assert.equal(later.p.effort, 'low');
  // the first private reply after a comment: full effort, no product-in-focus card
  const lead = turn([{ role: 'customer', text: 'بكام؟', at: minutesAgo(0) }], 'بكام؟', { kind: 'comment' });
  assert.equal(lead.p.effort, 'medium');
  assert.doesNotMatch(lead.p.agent_rest, /PRODUCT_IN_FOCUS/);
  assert.deepEqual(lead.p.chat_blocks, ['<CONVERSATION_HISTORY>\n(no earlier messages)']);
});

// ------------------------------------------------------------------ agent-v5.sql

const require = createRequire(path.join(here, '../../../server/package.json'));
const DB = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/desk_test';

// The tables V5 reads and small stand-ins (same signatures and side effects) for the
// agent's own functions.
const SCHEMA = `
DROP SCHEMA IF EXISTS agent CASCADE;
CREATE SCHEMA agent;
CREATE TABLE agent.customers (id bigserial PRIMARY KEY, wa_jid text UNIQUE, stage text, current_product_id bigint,
  budget_max numeric, profile jsonb DEFAULT '{}'::jsonb);
CREATE TABLE agent.products (id bigint PRIMARY KEY, name_en text, brand text, cpu_family text, cpu_model text, ram_gb int,
  storage_gb int, storage_type text, gpu_model text, gpu_vram_gb int, screen_size_in numeric, screen_res text, screen_hz int,
  screen_panel text, os_name text, color text, in_stock boolean, stock_label text, warranty text, price_effective numeric,
  currency text, url_ar text);
CREATE TABLE agent.sent_artifacts (id bigserial PRIMARY KEY, customer_id bigint, product_id bigint, artifact_type text,
  times_sent int DEFAULT 1, last_sent_at timestamptz DEFAULT now(), UNIQUE (customer_id, product_id, artifact_type));
CREATE TABLE agent.media_outbox (id bigserial PRIMARY KEY, customer_id bigint, product_id bigint, status text DEFAULT 'queued', batch_id uuid);
CREATE TABLE agent.messages (id bigserial PRIMARY KEY, customer_id bigint, wa_message_id text, direction text, msg_type text,
  content text, batch_id uuid, created_at timestamptz DEFAULT now());
CREATE TABLE agent.msg_buffer (id bigserial PRIMARY KEY, wa_jid text, customer_id bigint, wa_message_id text, content text, processed boolean DEFAULT false);

CREATE FUNCTION agent.share(p_cid bigint, p_pid bigint, p_type text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO agent.sent_artifacts (customer_id, product_id, artifact_type) VALUES (p_cid, p_pid, p_type)
  ON CONFLICT (customer_id, product_id, artifact_type) DO UPDATE SET times_sent = agent.sent_artifacts.times_sent + 1 $$;
CREATE FUNCTION agent.fn_update_profile(p_customer_id bigint, p_stage text DEFAULT NULL, p_category text DEFAULT NULL,
  p_budget_min numeric DEFAULT NULL, p_budget_max numeric DEFAULT NULL, p_use_cases text DEFAULT NULL, p_priorities text DEFAULT NULL,
  p_asked text DEFAULT NULL, p_fact_key text DEFAULT NULL, p_fact_value text DEFAULT NULL, p_rejected_id bigint DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql AS $$
  UPDATE agent.customers c SET stage = COALESCE(p_stage, c.stage), budget_max = COALESCE(p_budget_max, c.budget_max),
    profile = c.profile || CASE WHEN p_fact_key IS NULL THEN '{}'::jsonb
      ELSE jsonb_build_object('facts', COALESCE(c.profile->'facts', '{}'::jsonb) || jsonb_build_object(p_fact_key, p_fact_value)) END
  WHERE c.id = p_customer_id;
  SELECT '{"status":"saved"}'::jsonb $$;
CREATE FUNCTION agent.fn_queue_images(p_customer_id bigint, p_product_id bigint, p_force boolean DEFAULT false,
  p_max_images int DEFAULT 3, p_batch_id uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $f$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM agent.products WHERE id = p_product_id) THEN
    RETURN '{"status":"error","reason":"product_not_found"}'::jsonb;
  END IF;
  INSERT INTO agent.media_outbox (customer_id, product_id, batch_id) SELECT p_customer_id, p_product_id, p_batch_id FROM generate_series(1, p_max_images);
  PERFORM agent.share(p_customer_id, p_product_id, 'images');
  RETURN jsonb_build_object('status', 'queued', 'count', p_max_images);
END $f$;
CREATE FUNCTION agent.fn_get_link(p_customer_id bigint, p_product_id bigint, p_force boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_url text;
BEGIN
  SELECT url_ar INTO v_url FROM agent.products WHERE id = p_product_id;
  IF v_url IS NULL THEN RETURN '{"status":"error","reason":"no_url"}'::jsonb; END IF;
  PERFORM agent.share(p_customer_id, p_product_id, 'link');
  UPDATE agent.customers SET stage = 'post_link' WHERE id = p_customer_id;
  RETURN jsonb_build_object('status', 'ok', 'url', v_url);
END $f$;
`;

test('agent-v5.sql: the product card, and every tag done in one call', async (t) => {
  const pg = require('pg');
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  t.after(async () => { await db.query('DROP SCHEMA IF EXISTS agent CASCADE'); await db.end(); });
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  await db.query(SCHEMA);
  await db.query(fs.readFileSync(path.join(here, '..', 'agent-v4.sql'), 'utf8'));
  await db.query(fs.readFileSync(path.join(here, '..', 'agent-v5.sql'), 'utf8'));
  await db.query(fs.readFileSync(path.join(here, '..', 'agent-v5.sql'), 'utf8'));
  const cid = (await one("INSERT INTO agent.customers (wa_jid, stage) VALUES ($1, 'recommending') RETURNING id", [JID])).id;
  await db.query(`INSERT INTO agent.products VALUES
    (11, 'Lenovo IdeaPad 3', 'Lenovo', 'Intel Core i5', '1235U', 8, 512, 'SSD', 'NVIDIA MX550', 2, 15.60, 'FHD', 120, 'IPS', 'Windows 11', 'Grey', true, NULL, ' 1 year ', 24999.00, 'EGP', 'https://2b.com.eg/ar/lenovo-ideapad-3.html'),
    (12, 'Basic Mouse', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 16.0, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, 199, NULL, NULL)`);

  const card = async (pid) => (await one('SELECT agent.fn_product_card($1, $2) AS c', [cid, pid])).c;
  assert.equal(await card(11), '#11 Lenovo IdeaPad 3 | Lenovo | Intel Core i5 1235U, 8GB RAM, 512GB SSD, NVIDIA MX550 2GB, 15.6" FHD 120Hz IPS, Windows 11, Grey | in stock | warranty: 1 year | price not told yet: call product_details before you say it | already shared: nothing');
  await db.query("SELECT agent.share($1, 11, 'price'), agent.share($1, 11, 'images')", [cid]);
  assert.equal(await card(11), '#11 Lenovo IdeaPad 3 | Lenovo | Intel Core i5 1235U, 8GB RAM, 512GB SSD, NVIDIA MX550 2GB, 15.6" FHD 120Hz IPS, Windows 11, Grey | in stock | warranty: 1 year | price already told: 24,999 EGP (do not repeat it unless they ask) | already shared: images, price');
  assert.equal(await card(12), '#12 Basic Mouse | 16" | OUT OF STOCK | price not told yet: call product_details before you say it | already shared: nothing');
  assert.equal(await card(404), null);
  assert.equal(await card(null), null);

  // the tags of one reply
  const batch = '6f1c1d2e-0000-4000-8000-000000000001';
  const done = (await one('SELECT agent.fn_reply_actions($1::jsonb) AS d', [JSON.stringify({
    customer_id: cid, batch_id: batch,
    saves: [{ fact_key: 'job', fact_value: 'طالب' }, { budget_max: 'not a number' }, { budget_max: 30000, stage: 'closing' }],
    photos: [{ product_id: 12, force: false }, { product_id: 404, force: true }],
    links: [11, 12],
  })])).d;
  assert.deepEqual(done.links, {
    11: { status: 'ok', url: 'https://2b.com.eg/ar/lenovo-ideapad-3.html' },
    12: { status: 'error', reason: 'no_url' },
  });
  assert.deepEqual(done.photos, [
    { product_id: 12, result: { status: 'queued', count: 3 } },
    { product_id: 404, result: { status: 'error', reason: 'product_not_found' } },
  ]);
  assert.equal(done.saves, 2, 'the broken save is skipped, the others are kept');
  assert.equal(done.errors.length, 1);
  assert.match(done.errors[0].error, /invalid input syntax for type numeric/);
  const c = await one('SELECT stage, budget_max, profile FROM agent.customers WHERE id = $1', [cid]);
  assert.equal(c.stage, 'post_link', 'the link comes after the saves');
  assert.equal(Number(c.budget_max), 30000);
  assert.deepEqual(c.profile.facts, { job: 'طالب' });
  assert.equal((await one('SELECT count(*)::int AS n FROM agent.media_outbox WHERE batch_id = $1 AND product_id = 12', [batch])).n, 3);
  assert.deepEqual((await one('SELECT agent.fn_reply_actions($1::jsonb) AS d', ['{"customer_id": null}'])).d, { error: 'no customer_id' });
  assert.deepEqual((await one('SELECT agent.fn_reply_actions($1::jsonb) AS d', [JSON.stringify({ customer_id: cid })])).d, { links: {}, photos: [], saves: 0 });

  // the ❤️'s log: the reaction joins the chat and the turn closes; if the ❤️ failed, only the turn closes
  const { wf } = buildWhatsAppV5(v4WhatsApp());
  const logQuery = byName(wf, 'Postgres: Log Reaction').parameters.query;
  const turn = async (b) => db.query("INSERT INTO agent.turns (wa_jid, batch_id, max_buffer_id) VALUES ($1, $2, 1) ON CONFLICT (wa_jid) DO UPDATE SET batch_id = EXCLUDED.batch_id", [JID, b]);
  await turn(batch);
  let r = await one(logQuery, [JSON.stringify({ customer_id: cid, wa_jid: JID, batch_id: batch, reacted: true })]);
  assert.equal(r.finished, true);
  assert.ok(r.message_id);
  assert.equal((await one("SELECT content FROM agent.messages WHERE direction = 'out'")).content, '[[2BREACT:❤️]]');
  assert.equal((await one('SELECT count(*)::int AS n FROM agent.turns')).n, 0);
  const batch2 = '6f1c1d2e-0000-4000-8000-000000000002';
  await turn(batch2);
  r = await one(logQuery, [JSON.stringify({ customer_id: cid, wa_jid: JID, batch_id: batch2, reacted: false })]);
  assert.equal(r.finished, true);
  assert.equal(r.message_id, null);
  assert.equal((await one("SELECT count(*)::int AS n FROM agent.messages WHERE direction = 'out'")).n, 1);
});
