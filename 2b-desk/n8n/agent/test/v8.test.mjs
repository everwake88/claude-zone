// The V8 agents, built from V7: one thinking effort on every turn (the cached start never
// changes), the whole chat from its first message while it fits the 40 messages Load
// Context reads, products whose price the reply gives counted as shown even without
// [[shown:ID]], and no list bullets or lone asterisks in a reply.
//   node --test --test-concurrency=1 2b-desk/n8n/agent/test/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWhatsApp, buildMeta, codeOf, waInputCode } from '../build.mjs';
import { buildWhatsAppV5, buildMetaV5 } from '../build-v5.mjs';
import { buildWhatsAppV6, buildMetaV6 } from '../build-v6.mjs';
import { buildWhatsAppV7, buildMetaV7, V7_TOOLS } from '../build-v7.mjs';
import { buildWhatsAppV8, buildMetaV8, V8_TOOL_NOTES, PLAYBOOK_EDITS } from '../build-v8.mjs';
import { whatsappWorkflow, metaWorkflow, Execution, answer, runLoop } from './fixtures.mjs';

const byName = (wf, name) => wf.nodes.find((n) => n.name === name);
const configOf = (wf, name) => JSON.parse(byName(wf, name).parameters.jsCode.split('\n')[0].replace(/^const CONFIG = /, '').replace(/;$/, ''));
const clone = (x) => JSON.parse(JSON.stringify(x));
const JID = '201000000002@s.whatsapp.net';
const placed = (wf) => { wf.nodes.forEach((n, i) => { n.position = [(i % 9) * 400, Math.floor(i / 9) * 300]; }); return wf; };

// a stand-in V7 playbook: what V7 needs, and the sentences V8 extends
const PLAYBOOK = '# ROLE\nYou are زياد from 2B.\n\n# OUTPUT (WhatsApp)\n- One idea per line, bold with single asterisks (*كده*). '
  + 'No headers, tables, "-" bullets, labels like "Price:", or emojis.\n\n# TOOLS\n'
  + "- find_products: before you mention a product you haven't looked up. Its lines are enough to present from.\n"
  + "- product_details: only for what the search line and PRODUCT_IN_FOCUS don't show. customer_asked_price = true only when they explicitly ask the price again.\n"
  + "- find_products lines have the price: present from them. product_details only for what they and PRODUCT_IN_FOCUS don't show.\n\n"
  + '# HIDDEN TAGS\n- [[shown:ID]]: once for each product whose price this reply gives.\n'
  + '- [[link:ID]]: its link, on buying intent.\n- [[save:key=value]]: silent memory.\n\n# CONTEXT\nPRODUCT_IN_FOCUS: the cards of the products shown last.\n\n'
  + '# VOICE\n' + 'Polite Egyptian Arabic, one idea per line. '.repeat(12) + '\n';

const v7WhatsApp = () => buildWhatsAppV7(buildWhatsAppV6(buildWhatsAppV5(placed(buildWhatsApp(whatsappWorkflow({ tagTools: true })))).wf).wf, PLAYBOOK).wf;
const v7Meta = () => buildMetaV7(buildMetaV6(buildMetaV5(placed(buildMeta(metaWorkflow({ tagTools: true })))).wf).wf, PLAYBOOK).wf;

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

test('WhatsApp V8: one effort, the playbook and tool notes, the tags; nothing else changes', () => {
  const v7 = v7WhatsApp();
  const { wf, added } = buildWhatsAppV8(clone(v7));
  sameShape(v7, wf);
  for (const n of changed(v7, wf)) assert.ok(['Code: Agent Request', 'Code: Agent Step', 'Code: Reply Tags', 'Code: Build Agent Input'].includes(n), n + ' changed');
  assert.ok(changed(v7, wf).includes('Code: Agent Request') && changed(v7, wf).includes('Code: Reply Tags'));
  assert.equal(byName(wf, 'Code: Build Agent Input').parameters.jsCode, waInputCode());
  assert.match(wf.name, / V8$/);
  assert.doesNotMatch(wf.name, /V7/);

  const req = configOf(wf, 'Code: Agent Request');
  const before = configOf(v7, 'Code: Agent Request');
  assert.deepEqual([req.effort, req.efforts, req.effort_map], ['low', ['low'], { low: 'low', medium: 'low' }]);
  for (const k of ['model', 'max_output_tokens', 'cache_key', 'input_node']) assert.equal(req[k], before[k], k + ' is kept');
  assert.deepEqual(added, [], 'every sentence was found');
  for (const e of PLAYBOOK_EDITS.whatsapp) assert.ok(req.instructions.includes(e.to), e.to);
  assert.doesNotMatch(req.instructions, /"-" bullets/);
  const tool = (name) => req.tools.find((t) => t.name === name);
  assert.equal(tool('find_products').description, V7_TOOLS.find_products.description + ' ' + V8_TOOL_NOTES.find_products);
  assert.equal(tool('product_details').description, V7_TOOLS.product_details.description + ' ' + V8_TOOL_NOTES.product_details);
  assert.deepEqual(tool('find_products').parameters, before.tools.find((t) => t.name === 'find_products').parameters, 'the arguments are kept');

  assert.deepEqual(configOf(wf, 'Code: Reply Tags'), { ...configOf(v7, 'Code: Reply Tags'), auto_shown: true, prompt_node: 'Code: Build Agent Input', tidy: true });
  assert.equal(byName(wf, 'Code: Reply Tags').parameters.jsCode, codeOf('reply_tags.js', configOf(wf, 'Code: Reply Tags')));

  // the "none" build: the same, without thinking
  const none = configOf(buildWhatsAppV8(clone(v7), { effort: 'none' }).wf, 'Code: Agent Request');
  assert.deepEqual([none.effort, none.efforts, none.effort_map], ['none', ['none'], { low: 'none', medium: 'none' }]);
  assert.throws(() => buildWhatsAppV8(clone(v7), { effort: 'medium' }), /effort must be one of/);
  assert.throws(() => buildWhatsAppV8(clone(wf)), /already V8/);
  assert.throws(() => buildWhatsAppV8(buildWhatsAppV6(buildWhatsAppV5(placed(buildWhatsApp(whatsappWorkflow({ tagTools: true })))).wf).wf), /not V7/);
});

test('V8: a playbook sentence you changed is not lost: its rule is added at the end', () => {
  const v7 = v7WhatsApp();
  const req = configOf(v7, 'Code: Agent Request');
  const node = byName(v7, 'Code: Agent Request');
  const edited = { ...req, instructions: req.instructions.replace('"-" bullets', 'bullets') };
  node.parameters.jsCode = node.parameters.jsCode.replace(/^const CONFIG = .*;\n/, () => `const CONFIG = ${JSON.stringify(edited)};\n`);
  const { wf, added } = buildWhatsAppV8(v7);
  assert.deepEqual(added, [PLAYBOOK_EDITS.whatsapp[0].rule]);
  const text = configOf(wf, 'Code: Agent Request').instructions;
  assert.ok(text.endsWith('\n\n# ALSO\n- ' + PLAYBOOK_EDITS.whatsapp[0].rule), text.slice(-300));
  assert.ok(text.includes(PLAYBOOK_EDITS.whatsapp[1].to), 'the others are still edited in place');
});

test('Meta V8: the same; your template is kept and the cards are read from Agent Prompt', () => {
  const v7 = v7Meta();
  const { wf, added } = buildMetaV8(clone(v7));
  sameShape(v7, wf);
  for (const n of changed(v7, wf)) assert.ok(['Code: Agent Request', 'Code: Agent Step', 'Code: Reply Tags', 'Code: Agent Prompt'].includes(n), n + ' changed');
  assert.match(wf.name, / V8$/);
  assert.deepEqual(added, []);
  const req = configOf(wf, 'Code: Agent Request');
  assert.deepEqual([req.effort, req.efforts], ['low', ['low']]);
  assert.ok(req.instructions.includes(PLAYBOOK_EDITS.meta[0].to));
  const tags = configOf(wf, 'Code: Reply Tags');
  assert.deepEqual([tags.photos, tags.shown, tags.auto_shown, tags.prompt_node, tags.tidy], [false, true, true, 'Code: Agent Prompt', true]);
  const prompt = byName(wf, 'Code: Agent Prompt').parameters.jsCode;
  assert.ok(prompt.startsWith('const CONFIG = {"focus_on_comment":true};\n'));
  const tpl = (js) => js.slice(js.indexOf('const AGENT_TEMPLATE = `'), js.indexOf('`;\n', js.indexOf('const AGENT_TEMPLATE = `')) + 3);
  assert.equal(tpl(prompt), tpl(byName(v7, 'Code: Agent Prompt').parameters.jsCode));
  assert.throws(() => buildMetaV8(clone(wf)), /already V8/);
});

// ------------------------------------------------------------------ a WhatsApp turn

function v8Turn({ merged = 'عايز لابتوب للمذاكرة', history = null, focus_card = null, effort = 'low' } = {}) {
  const wf = buildWhatsAppV8(v7WhatsApp(), { effort }).wf;
  const ex = new Execution();
  ex.record('Webhook', [{ body: { event: 'messages.upsert', data: { key: { remoteJid: '987654321@lid', fromMe: false, id: 'WAMSG1' } } } }]);
  ex.record('Code: Normalize Inbound', [{ wa_jid: JID, wa_message_id: 'WAMSG1', push_name: 'Omar', received_at: new Date(Date.now() - 12000).toISOString() }]);
  const loaded = {
    ctx: { customer_id: 7, wa_jid: JID, name: 'Omar', stage: 'recommending', profile: {}, current_product_id: focus_card ? 11 : null,
      history: history || [{ role: 'customer', text: merged, at: '2026-12-12 10:00' }] },
    focus_card, merged_text: merged, claimed_count: 1, batch_id: 'b-1', max_buffer_id: 55,
  };
  ex.record('Postgres: Load Context', [loaded]);
  ex.code(wf, 'Code: Build Agent Input', [loaded]);
  return { wf, ex };
}

test('small talk and shopping ask OpenAI with the same effort, so the cached start is the same', () => {
  const bodyFor = (merged, effort) => {
    const { wf, ex } = v8Turn({ merged, effort });
    return ex.code(wf, 'Code: Agent Request', ex.$('Code: Build Agent Input').all())[0].json.body;
  };
  for (const effort of ['low', 'none']) {
    const talk = bodyFor('تمام شكرا', effort);
    const shop = bodyFor('عايز لابتوب للبرمجة في حدود 30 ألف', effort);
    assert.deepEqual(talk.reasoning, { effort });
    assert.deepEqual(shop.reasoning, { effort });
    assert.deepEqual(talk.include, shop.include);
    assert.equal(talk.input[0].content[0].text, shop.input[0].content[0].text, 'the same playbook first');
    assert.deepEqual(talk.tools, shop.tools, 'and the same tools');
  }
  assert.equal(bodyFor('تمام', 'none').include, undefined, 'no thinking asked back without thinking');
});

test('while the chat fits the 40 messages read, every turn keeps its start, word for word', () => {
  const chat = (n) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'agent' : 'customer', text: `رسالة ${i}`, at: `2026-12-12 08:${String(i).padStart(2, '0')}` }));
  const blocksFor = (n) => {
    const h = chat(n).concat([{ role: 'customer', text: 'جديد', at: '2026-12-12 09:30' }]);
    return v8Turn({ merged: 'جديد', history: h }).ex.$('Code: Build Agent Input').first().json.chat_blocks;
  };
  for (let n = 14; n <= 36; n += 2) {
    const a = blocksFor(n);
    const b = blocksFor(n + 2);
    assert.ok(a[0].startsWith('<CONVERSATION_HISTORY>\n[2026-12-12 08:00] العميل: رسالة 0'), `${n} messages: from the first one`);
    assert.deepEqual(b.slice(0, a.length - 1), a.slice(0, -1), `${n} → ${n + 2} messages: every complete block is kept`);
  }
});

test('the reply is sent once: the final answer only, the same text once, a doubled reply kept once', () => {
  const REPLY = 'مساء النور، معاك زياد من 2B. حضرتك حاطط ميزانية تقريبية كام؟ [[save:category=laptops]]';
  const textOf = (output) => {
    const { wf, ex } = v8Turn({ merged: 'مساء الخير', effort: 'none' });
    const res = answer({ text: 'x', usage: { reasoning: 0 } });
    res.body.output = output;
    const r = runLoop(ex, wf, { answers: [res] });
    return { text: r.fin.output, tags: ex.code(wf, 'Code: Reply Tags', [{}])[0].json };
  };
  const msg = (text, phase) => ({ type: 'message', role: 'assistant', ...(phase ? { phase } : {}), content: [{ type: 'output_text', text }] });
  // what happened in the test: the same reply twice, back to back
  const twice = textOf([msg(REPLY), msg(REPLY)]);
  assert.equal(twice.text, REPLY);
  assert.deepEqual(twice.tags.actions.saves, [{ category: 'laptops' }], 'one save, not two');
  assert.equal(textOf([msg(REPLY + ' ' + REPLY)]).text, REPLY, 'written twice in one message');
  assert.equal(textOf([msg(REPLY + '\n\n' + REPLY)]).text, REPLY);
  // a preamble and the final answer: only the final answer goes out
  assert.equal(textOf([msg('ثانية أشوفلك', 'commentary'), msg(REPLY, 'final_answer')]).text, REPLY);
  // two different parts are both kept
  assert.equal(textOf([msg('أهلاً بحضرتك.'), msg('تحب أساعدك في إيه؟')]).text, 'أهلاً بحضرتك.\n\nتحب أساعدك في إيه؟');
  // a short reply that only looks doubled is left alone
  assert.equal(textOf([msg('تمام تمام')]).text, 'تمام تمام');
});

// a search, the model's reply, and what Reply Tags makes of it
function replied(text, { focus_card = null, details = null } = {}) {
  const { wf, ex } = v8Turn({ merged: 'عايز لابتوب للبرمجة', focus_card });
  const calls = [{ name: 'find_products', args: { use_case: 'coding' } }];
  if (details) calls.push({ name: 'product_details', args: { product_id: String(details.product_id) } });
  runLoop(ex, wf, {
    tools: {
      find_products: () => ({ results: [
        { id: 21, name: 'Acer Aspire Go 14', price: 23199, in_stock: true },
        { id: 22, name: 'ASUS Vivobook 15', price: 29999, price_before: 31999, discount_pct: 6, in_stock: true },
        { id: 23, name: 'Acer Aspire Lite', price: 31799, in_stock: true },
      ] }),
      product_details: () => ({ details }),
    },
    answers: [answer({ calls }), answer({ text })],
  });
  return ex.code(wf, 'Code: Reply Tags', [{}])[0].json;
}

test('a product whose price the reply gives counts as shown, even without [[shown:ID]]', () => {
  const t = replied('أوفر اختيار *Acer Aspire Go 14* بـ *23,199 جنيه*.\n\nولو تقدر تزود، *ASUS Vivobook 15* بـ ٢٩٬٩٩٩ جنيه.');
  assert.deepEqual(t.actions.shown, [21, 22], 'in the order the reply gives them; 31,799 was not said');
  // the model's own tags come first and stay first (the first one is the product in focus)
  assert.deepEqual(replied('الـ Vivobook بـ 29999 والـ Go بـ 23,199 [[shown:22]]').actions.shown, [22, 21]);
  // the price before a discount is not that product's price, and a budget is not a price
  assert.equal(replied('كان سعره 31,999 وميزانيتك 30 ألف.').actions.shown, undefined);
  // no price, no product
  assert.equal(replied('تحب أوضحلك الفرق بينهم؟').actions.shown, undefined);
});

test('the products on the cards and in product_details count too', () => {
  const cards = '#11 Acer Nitro V15 | Acer | Core i9, 16GB RAM | in stock | price: 59,999 EGP, already told: do not repeat it unless they ask\n'
    + '#12 HP OMEN 16 | HP | Core i7, 16GB RAM | in stock | warranty: 2 years | price: 65,999 EGP (was 69,999, -6%), not told yet';
  const t = replied('الـ OMEN بـ 65,999 والـ Nitro بـ 59,999.', { focus_card: cards });
  assert.deepEqual(t.actions.shown, [12, 11], 'from the cards, so they stay on the cards next turn');
  const d = replied('الـ Lite بـ 31,799 وعليه ضمان سنتين.', {
    details: { product_id: 24, name: 'Acer Aspire Lite 15', price: 31799, in_stock: true, parsed: {} },
  });
  assert.deepEqual(d.actions.shown, [23, 24], 'the search line and the details give the same price');
});

test('WhatsApp formatting: no list bullets, and no asterisk left alone on a line', () => {
  const t = replied([
    '* Acer Nitro V15* بمعالج *Core i9* وشاشة 165Hz.',
    '* *HP OMEN 16* بمعالج *Core i7*.',
    '- أوفر اختيار',
    '• شاشة أكبر',
    'الاتنين بـ *16GB RAM* و*512GB SSD.',
    '*تحب تقارن بينهم؟*',
    '[[link:21]]',
  ].join('\n'));
  assert.equal(t.text, [
    '*Acer Nitro V15* بمعالج *Core i9* وشاشة 165Hz.',
    '*HP OMEN 16* بمعالج *Core i7*.',
    'أوفر اختيار',
    'شاشة أكبر',
    'الاتنين بـ *16GB RAM* و512GB SSD.',
    '*تحب تقارن بينهم؟*',
    '[[link:21]]',
  ].join('\n'));
  assert.equal(replied('عادي *جدا* بدون مشاكل').text, 'عادي *جدا* بدون مشاكل', 'a well-formed reply is left as it is');
});

// ------------------------------------------------------------------ a Meta turn

test('Meta: the cards Agent Prompt read count too, and the reply is tidied before the asterisks are taken out', () => {
  const card = '#11 Lenovo IdeaPad 3 | in stock | price: 24,999 EGP, not told yet';
  const wf = buildMetaV8(v7Meta()).wf;
  const ex = new Execution();
  ex.record('Postgres: Load Context', [{ ctx: { customer_id: 9, history: [] }, focus_card: card, merged_text: 'كام' }]);
  ex.record('Code: Build Agent Input', [{
    customer_id: 9, jid: 'fb:1', psid: '1', channel: 'facebook', platform: 'facebook', kind: 'dm', batch_id: 'b-9',
    post_context: 'Direct DM — no post context.', sender_name: 'Mona', profile: {}, history_text: '', stage: 'discovering', incoming_text: 'كام',
  }]);
  ex.code(wf, 'Code: Agent Prompt', ex.$('Code: Build Agent Input').all());
  runLoop(ex, wf, { answers: [answer({ text: '* IdeaPad 3* بـ 24,999 جنيه.' })] });
  const tags = ex.code(wf, 'Code: Reply Tags', [{}])[0].json;
  assert.deepEqual(tags.actions.shown, [11]);
  assert.equal(tags.text, '*IdeaPad 3* بـ 24,999 جنيه.');
});
