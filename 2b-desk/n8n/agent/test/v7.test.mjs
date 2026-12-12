// The V7 agents, built from V6: fewer paid rounds per reply. Products are presented from
// the search lines, [[shown:ID]] records that a price was told, the chat comes with the
// cards of the products shown last, and the playbook is the shorter one you pass in.
// The SQL runs against a real Postgres.
//   node --test --test-concurrency=1 2b-desk/n8n/agent/test/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildWhatsApp, buildMeta, codeOf, waInputCode } from '../build.mjs';
import { buildWhatsAppV5, buildMetaV5 } from '../build-v5.mjs';
import { buildWhatsAppV6, buildMetaV6 } from '../build-v6.mjs';
import { buildWhatsAppV7, buildMetaV7, V7_TOOLS } from '../build-v7.mjs';
import { whatsappWorkflow, metaWorkflow, Execution, answer, runLoop } from './fixtures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const byName = (wf, name) => wf.nodes.find((n) => n.name === name);
const configOf = (wf, name) => JSON.parse(byName(wf, name).parameters.jsCode.split('\n')[0].replace(/^const CONFIG = /, '').replace(/;$/, ''));
const clone = (x) => JSON.parse(JSON.stringify(x));
const JID = '201000000002@s.whatsapp.net';
const placed = (wf) => { wf.nodes.forEach((n, i) => { n.position = [(i % 9) * 400, Math.floor(i / 9) * 300]; }); return wf; };

const POST_SAYS = 'Call product_details on THIS id before you write a single word.';
const v6WhatsApp = () => buildWhatsAppV6(buildWhatsAppV5(placed(buildWhatsApp(whatsappWorkflow({ tagTools: true })))).wf).wf;
const v6Meta = ({ postText = true } = {}) => {
  const wf = buildMetaV6(buildMetaV5(placed(buildMeta(metaWorkflow({ tagTools: true })))).wf).wf;
  // your Build Agent Input tells the model about the post in these words
  if (postText) byName(wf, 'Code: Build Agent Input').parameters.jsCode += `\nconst postSays = 'The customer commented on product #11. ${POST_SAYS}';`;
  return wf;
};
// a stand-in playbook: what V7 needs it to explain, and some length
const PLAYBOOK = '# ROLE\nYou are زياد from 2B.\n\n# HIDDEN TAGS\n- [[shown:ID]]: once for each product whose price this reply gives.\n'
  + '- [[link:ID]]: its link, on buying intent.\n- [[save:key=value]]: silent memory.\n\n# CONTEXT\nPRODUCT_IN_FOCUS: the cards of the products shown last.\n\n'
  + '# VOICE\n' + 'Polite Egyptian Arabic, one idea per line. '.repeat(12) + '\n';

function checkWorkflow(wf) {
  const names = new Set(wf.nodes.map((n) => n.name));
  assert.equal(names.size, wf.nodes.length, 'node names are unique');
  for (const [from, conns] of Object.entries(wf.connections)) {
    assert.ok(names.has(from), 'connection from a missing node ' + from);
    for (const outs of Object.values(conns)) for (const o of outs) for (const t of o || []) assert.ok(names.has(t.node), `${from} → missing ${t.node}`);
  }
  for (const n of wf.nodes.filter((x) => x.type === 'n8n-nodes-base.code')) {
    assert.doesNotThrow(() => new Function('$', '$input', '$json', '$execution', '$workflow', '$runIndex', n.parameters.jsCode), n.name);
  }
}
const changed = (a, b) => b.nodes.filter((n) => JSON.stringify(n) !== JSON.stringify(byName(a, n.name))).map((n) => n.name).sort();
// what may change, what must: the tests build V6 from today's node files, so the run
// record and Build Agent Input already read as V7 here (in your files they change too)
const onlyChanged = (before, after, may, must) => {
  const c = changed(before, after);
  for (const n of c) assert.ok(may.includes(n), n + ' changed');
  for (const n of must) assert.ok(c.includes(n), n + ' did not change');
  assert.equal(byName(after, 'Code: AI Run Record').parameters.jsCode, codeOf('ai_run_record.js', configOf(before, 'Code: AI Run Record')), 'the run record is today\'s');
};
const sameShape = (before, after) => {
  assert.deepEqual(after.nodes.map((n) => n.name), before.nodes.map((n) => n.name), 'no node added or removed');
  assert.deepEqual(after.connections, before.connections, 'no wire changed');
  for (const n of after.nodes) assert.deepEqual(n.position, byName(before, n.name).position, n.name + ' did not move');
};

// ------------------------------------------------------------------ the build

test('WhatsApp V7: the loop, the tags, the run record and the cards change; nothing moves', () => {
  const v6 = v6WhatsApp();
  const { wf } = buildWhatsAppV7(clone(v6), PLAYBOOK + '\r\n\r\n');
  checkWorkflow(wf);
  sameShape(v6, wf);
  onlyChanged(v6, wf, ['Code: AI Run Record', 'Code: Agent Request', 'Code: Build Agent Input', 'Code: Reply Tags', 'Postgres: Load Context'],
    ['Code: Agent Request', 'Code: Reply Tags', 'Postgres: Load Context']);
  assert.equal(byName(wf, 'Code: Build Agent Input').parameters.jsCode, waInputCode());
  assert.match(wf.name, / V7$/);
  assert.doesNotMatch(wf.name, /V6/);

  // the playbook you passed in, the same model, thinking and cache key
  const req = configOf(wf, 'Code: Agent Request');
  const before = configOf(v6, 'Code: Agent Request');
  assert.equal(req.instructions, PLAYBOOK.trim());
  for (const k of ['model', 'effort', 'efforts', 'effort_map', 'cache_key', 'max_output_tokens']) assert.deepEqual(req[k], before[k], k);

  // the tools: shorter descriptions, the same names, types and required arguments
  assert.deepEqual(req.tools.map((t) => t.name), before.tools.map((t) => t.name));
  for (const t of req.tools) {
    const old = before.tools.find((x) => x.name === t.name);
    assert.equal(t.description, V7_TOOLS[t.name].description, t.name);
    assert.deepEqual(t.parameters.required, old.parameters.required, t.name);
    assert.deepEqual(Object.keys(t.parameters.properties), Object.keys(old.parameters.properties), t.name);
    for (const [k, p] of Object.entries(t.parameters.properties)) {
      assert.equal(p.type, old.parameters.properties[k].type, `${t.name}.${k}`);
      if (V7_TOOLS[t.name].params[k]) assert.equal(p.description, V7_TOOLS[t.name].params[k]);
    }
  }
  assert.match(req.tools.find((t) => t.name === 'product_details').description, /Only for what the search line and PRODUCT_IN_FOCUS don't show\.$/);

  // [[shown]] is read; photos, the input node and the tool result settings stay
  assert.deepEqual(configOf(wf, 'Code: Reply Tags'), { ...configOf(v6, 'Code: Reply Tags'), shown: true });
  assert.equal(configOf(wf, 'Code: Reply Tags').photos, true);
  assert.deepEqual(configOf(wf, 'Code: Agent Tool Result'), { short_details: true });

  // the cards: the product in focus first, then the ones shown last
  const q = byName(wf, 'Postgres: Load Context').parameters.query;
  assert.match(q, /agent\.fn_focus_cards\(\(c\.ctx->>'customer_id'\)::bigint,\s*ARRAY\[NULLIF\(c\.ctx->>'current_product_id',''\)::bigint\]\) AS focus_card,/);
  assert.doesNotMatch(q, /fn_product_card/);
  assert.equal(q.replace(/agent\.fn_focus_cards\([\s\S]*?\]\)/, 'X'), byName(v6, 'Postgres: Load Context').parameters.query.replace(/agent\.fn_product_card\([\s\S]*?::bigint\)/, 'X'), 'the rest of the query is as it was');

  // built once only, from V6, with a playbook that explains the tags
  assert.throws(() => buildWhatsAppV7(clone(wf), PLAYBOOK), /already V7/);
  assert.throws(() => buildWhatsAppV7(buildWhatsAppV5(placed(buildWhatsApp(whatsappWorkflow({ tagTools: true })))).wf, PLAYBOOK), /not the V6 search/);
  assert.throws(() => buildWhatsAppV7(clone(v6), PLAYBOOK.replace('[[shown:ID]]', '[[shown]]')), /does not explain \[\[shown:ID\]\]/);
  assert.throws(() => buildWhatsAppV7(clone(v6), ''), /missing or too short/);
});

test('Meta V7: the same, the cards on the first reply after a comment, and the post product read from its card', () => {
  const v6 = v6Meta();
  const { wf, postFixed } = buildMetaV7(clone(v6), PLAYBOOK);
  checkWorkflow(wf);
  sameShape(v6, wf);
  onlyChanged(v6, wf, ['Code: AI Run Record', 'Code: Agent Prompt', 'Code: Agent Request', 'Code: Build Agent Input', 'Code: Reply Tags', 'Postgres: Load Context'],
    ['Code: Agent Prompt', 'Code: Agent Request', 'Code: Build Agent Input', 'Code: Reply Tags', 'Postgres: Load Context']);
  assert.match(wf.name, / V7$/);
  assert.equal(configOf(wf, 'Code: Reply Tags').photos, false, 'still no photos on Messenger / Instagram');
  assert.equal(configOf(wf, 'Code: Reply Tags').shown, true);
  assert.equal(configOf(wf, 'Code: Agent Request').instructions, PLAYBOOK.trim());

  // on a comment the post's product comes first; in a DM the one in focus
  const q = byName(wf, 'Postgres: Load Context').parameters.query;
  assert.match(q, /AS post_ctx,\n\s+agent\.fn_focus_cards\(\(\$1::jsonb->>'customer_id'\)::bigint,\n\s+CASE WHEN \$1::jsonb->>'kind' = 'comment'/);
  assert.doesNotMatch(q, /fn_product_card/);
  assert.doesNotMatch(q, /\$'/, 'no $\' in the query (n8n would read it as a placeholder)');

  // the prompt keeps your template and turns the cards on for comments
  const prompt = byName(wf, 'Code: Agent Prompt').parameters.jsCode;
  assert.ok(prompt.startsWith('const CONFIG = {"focus_on_comment":true};\n'));
  const tpl = (js) => js.slice(js.indexOf('const AGENT_TEMPLATE = `'), js.indexOf('`;\n', js.indexOf('const AGENT_TEMPLATE = `')) + 3);
  assert.equal(tpl(prompt), tpl(byName(v6, 'Code: Agent Prompt').parameters.jsCode));

  // the post context: write from the card, product_details only for what it lacks
  assert.equal(postFixed, true);
  const input = byName(wf, 'Code: Build Agent Input').parameters.jsCode;
  assert.doesNotMatch(input, /before you write a single word/);
  assert.match(input, /Its card \(price, main specs, stock\) is first in PRODUCT_IN_FOCUS: write from it\. Call product_details on this id first only if there is no card for it or they ask for what the card does not show\./);
  assert.equal(buildMetaV7(v6Meta({ postText: false }), PLAYBOOK).postFixed, false, 'told, not failed, when your text differs');
  assert.throws(() => buildMetaV7(clone(wf), PLAYBOOK), /already V7/);
});

// ------------------------------------------------------------------ a WhatsApp turn

function v7Turn({ merged = 'عايز لابتوب للمذاكرة', focus_card = null, build = (v6) => buildWhatsAppV7(v6, PLAYBOOK).wf } = {}) {
  const wf = build(v6WhatsApp());
  const ex = new Execution();
  ex.record('Webhook', [{ body: { event: 'messages.upsert', data: { key: { remoteJid: '987654321@lid', fromMe: false, id: 'WAMSG1' } } } }]);
  ex.record('Code: Normalize Inbound', [{ wa_jid: JID, wa_message_id: 'WAMSG1', push_name: 'Omar', received_at: new Date(Date.now() - 12000).toISOString() }]);
  const loaded = {
    ctx: { customer_id: 7, wa_jid: JID, name: 'Omar', stage: 'recommending', profile: {}, current_product_id: focus_card ? 11 : null,
      history: [{ role: 'customer', text: merged, at: '2026-12-12 10:00' }] },
    focus_card, merged_text: merged, claimed_count: 1, batch_id: 'b-1', max_buffer_id: 55,
  };
  ex.record('Postgres: Load Context', [loaded]);
  ex.code(wf, 'Code: Build Agent Input', [loaded]);
  return { wf, ex };
}

test('the cards of the products shown last come with the chat', () => {
  const cards = '#11 Lenovo IdeaPad 3 | Lenovo | 8GB RAM | in stock | warranty: 1 year | price: 24,999 EGP (was 27,999, -11%), already told: do not repeat it unless they ask\n'
    + '#12 HP 250 G9 | HP | 8GB RAM | in stock | price: 18,000 EGP, not told yet';
  const { ex } = v7Turn({ merged: 'أنهي أحسن؟', focus_card: cards });
  const rest = ex.$('Code: Build Agent Input').first().json.agent_rest;
  assert.ok(rest.includes('<PRODUCT_IN_FOCUS note="the products you talked about last, the one in focus first: main specs, stock, warranty, price and whether it was told">\n'
    + cards + '\n</PRODUCT_IN_FOCUS>'), rest);
  // one V7 card reads the same way; a V5 card keeps its note
  const one = v7Turn({ focus_card: cards.split('\n')[1] }).ex.$('Code: Build Agent Input').first().json.agent_rest;
  assert.match(one, /<PRODUCT_IN_FOCUS note="the products you talked about last/);
  const v5card = v7Turn({ focus_card: '#11 Lenovo IdeaPad 3 | in stock | price not told yet: call product_details before you say it' }).ex.$('Code: Build Agent Input').first().json.agent_rest;
  assert.match(v5card, /<PRODUCT_IN_FOCUS note="the product you are talking about: its main specs and what was already shared">/);
});

test('[[shown:ID]]: presented from the search in two rounds, the price counted as told, the costs page told', () => {
  const { wf, ex } = v7Turn({ merged: 'عايز لابتوب للمذاكرة في حدود 30 ألف' });
  const r = runLoop(ex, wf, {
    tools: {
      find_products: () => ({ results: [
        { id: 11, name: 'Lenovo IdeaPad 3', price: 24999, price_before: 27999, discount_pct: 10.7, in_stock: true },
        { id: 12, name: 'HP 250 G9', price: 18000, in_stock: true, widened: 'does not match "IdeaPad"' },
        { id: 13, name: 'Acer Aspire 3', price: 15000, in_stock: true, widened: 'does not match "IdeaPad"' },
      ] }),
    },
    answers: [
      answer({ calls: [{ name: 'find_products', args: { keywords: 'IdeaPad', budget_max: '30000' } }] }),
      answer({ text: 'الـ IdeaPad 3 بـ 24,999 بدل 27,999.\n\nولو حابب توفر، الـ HP 250 بـ 18,000.\n[[shown:11]] [[shown:12]] [[photos:11]] [[photos:14]] [[shown:11]] [[save:budget_max=30000]]' }),
    ],
  });
  assert.equal(r.fin.ok, true);
  assert.equal(r.left, 0, 'two rounds: no product_details call');
  const tags = ex.code(wf, 'Code: Reply Tags', [{}])[0].json;
  assert.equal(tags.text, 'الـ IdeaPad 3 بـ 24,999 بدل 27,999.\n\nولو حابب توفر، الـ HP 250 بـ 18,000.');
  assert.deepEqual(tags.actions, {
    customer_id: 7, batch_id: 'b-1',
    photos: [{ product_id: 11, force: false }, { product_id: 14, force: false }],
    links: [],
    saves: [{ budget_max: 30000 }],
    shown: [11, 12, 14],
  }, 'each once, in order; a product whose photos go out counts as shown');

  ex.record('Postgres: Reply Actions', [{ done: { links: {}, photos: [{ product_id: 11, result: { status: 'queued', count: 3 } }, { product_id: 14, result: { status: 'error', reason: 'product_not_found' } }], saves: 1, shown: [11, 12] } }]);
  ex.code(wf, 'Code: Format & Chunk Reply', [{}]);
  ex.record('HTTP: Send Text', [{ key: { id: 'X1' } }]);
  ex.record('Postgres: Log Outbound', [{ run_id: 1 }]);
  const run = ex.code(wf, 'Code: AI Run Record', [{}])[0].json.runs[0];
  assert.deepEqual(run.tool_calls.filter((c) => c.tool === 'find_products' || c.tool === 'shown_product'), [
    { tool: 'find_products', input: { keywords: 'IdeaPad', budget_max: '30000' }, result: '3 found (2 close, not exact): #11 Lenovo IdeaPad 3, #12 HP 250 G9, #13 Acer Aspire 3' },
    { tool: 'shown_product', input: { product_id: 11 }, result: 'price counted as told, product in focus', tag: true },
    { tool: 'shown_product', input: { product_id: 12 }, result: 'price counted as told, product in focus', tag: true },
    { tool: 'shown_product', input: { product_id: 14 }, result: 'not found', tag: true },
  ]);
});

test('V6 files ignore [[shown]]: the tag is taken out, nothing else changes', () => {
  const { wf, ex } = v7Turn({ build: (v6) => v6 });
  runLoop(ex, wf, { answers: [answer({ text: 'الـ IdeaPad 3 بـ 24,999 [[shown:11]] [[photos:11]]' })] });
  const tags = ex.code(wf, 'Code: Reply Tags', [{}])[0].json;
  assert.equal(tags.text, 'الـ IdeaPad 3 بـ 24,999');
  assert.deepEqual(tags.actions, { customer_id: 7, batch_id: 'b-1', photos: [{ product_id: 11, force: false }], links: [], saves: [] });
});

// ------------------------------------------------------------------ a Meta turn

test('Meta: the first reply after a comment reads the post product\'s card', () => {
  const card = '#11 Lenovo IdeaPad 3 | in stock | price: 24,999 EGP, not told yet';
  const promptOf = (wf, kind) => {
    const ex = new Execution();
    ex.record('Postgres: Load Context', [{ ctx: { customer_id: 9, history: [] }, focus_card: card, merged_text: 'كام' }]);
    ex.record('Code: Build Agent Input', [{
      customer_id: 9, jid: 'fb:1', psid: '1', channel: 'facebook', platform: 'facebook', kind, batch_id: 'b-9',
      post_context: 'Post product #11.', sender_name: 'Mona', profile: {}, history_text: '', stage: 'discovering', incoming_text: 'كام',
    }]);
    return ex.code(wf, 'Code: Agent Prompt', ex.$('Code: Build Agent Input').all())[0].json.agent_rest;
  };
  const v6 = v6Meta();
  const v7 = buildMetaV7(clone(v6), PLAYBOOK).wf;
  assert.doesNotMatch(promptOf(v6, 'comment'), /PRODUCT_IN_FOCUS/, 'V6: no card on a comment');
  assert.ok(promptOf(v7, 'comment').includes('<PRODUCT_IN_FOCUS note="the products you talked about last, the one in focus first: main specs, stock, warranty, price and whether it was told">\n' + card + '\n</PRODUCT_IN_FOCUS>'));
  assert.match(promptOf(v7, 'dm'), /PRODUCT_IN_FOCUS/);
});

// ------------------------------------------------------------------ agent-v7.sql

const require = createRequire(path.join(here, '../../../server/package.json'));
const DB = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/desk_test';

// The tables V7 reads, and stand-ins (same signatures and side effects) for the agent's
// own functions that fn_reply_actions calls.
const SCHEMA = `
DROP SCHEMA IF EXISTS agent CASCADE;
CREATE SCHEMA agent;
CREATE TABLE agent.customers (id bigserial PRIMARY KEY, wa_jid text UNIQUE, stage text, current_product_id bigint,
  budget_max numeric, profile jsonb DEFAULT '{}'::jsonb);
CREATE TABLE agent.products (id bigint PRIMARY KEY, name_en text, brand text, cpu_family text, cpu_model text, ram_gb int,
  storage_gb int, storage_type text, gpu_model text, gpu_vram_gb int, screen_size_in numeric, screen_res text, screen_hz int,
  screen_panel text, os_name text, color text, in_stock boolean, stock_label text, warranty text, price_effective numeric,
  price_regular numeric, discount_pct numeric, currency text, url_ar text);
CREATE TABLE agent.sent_artifacts (id bigserial PRIMARY KEY, customer_id bigint, product_id bigint, artifact_type text,
  times_sent int DEFAULT 1, last_sent_at timestamptz DEFAULT now(), UNIQUE (customer_id, product_id, artifact_type));
CREATE FUNCTION agent.fn_update_profile(p_customer_id bigint, p_stage text DEFAULT NULL, p_category text DEFAULT NULL,
  p_budget_min numeric DEFAULT NULL, p_budget_max numeric DEFAULT NULL, p_use_cases text DEFAULT NULL, p_priorities text DEFAULT NULL,
  p_asked text DEFAULT NULL, p_fact_key text DEFAULT NULL, p_fact_value text DEFAULT NULL, p_rejected_id bigint DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql AS $$
  UPDATE agent.customers c SET stage = COALESCE(p_stage, c.stage), budget_max = COALESCE(p_budget_max, c.budget_max) WHERE c.id = p_customer_id;
  SELECT '{"status":"saved"}'::jsonb $$;
CREATE FUNCTION agent.fn_queue_images(p_customer_id bigint, p_product_id bigint, p_force boolean DEFAULT false,
  p_max_images int DEFAULT 3, p_batch_id uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"status":"queued"}'::jsonb $$;
CREATE FUNCTION agent.fn_get_link(p_customer_id bigint, p_product_id bigint, p_force boolean DEFAULT false)
 RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('status', 'ok', 'url', 'https://2b.example.test/' || p_product_id) $$;
-- the post they commented on last, as your fn_social_last_post gives it
CREATE FUNCTION agent.fn_social_last_post(p_customer_id bigint) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE WHEN p_customer_id = 1 THEN '{"post_id":"p1","product_id":"12"}'::jsonb ELSE '{}'::jsonb END $$;
`;

test('agent-v7.sql: the price card, the cards of the products shown last, and [[shown]]', async (t) => {
  const pg = require('pg');
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  t.after(async () => { await db.query('DROP SCHEMA IF EXISTS agent CASCADE'); await db.end(); });
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  await db.query(SCHEMA);
  const sql = fs.readFileSync(path.join(here, '..', 'agent-v7.sql'), 'utf8');
  await db.query(sql);
  await db.query(sql);
  const cid = (await one("INSERT INTO agent.customers (wa_jid, stage) VALUES ($1, 'recommending') RETURNING id", [JID])).id;
  assert.equal(Number(cid), 1);
  await db.query(`INSERT INTO agent.products (id, name_en, brand, cpu_family, cpu_model, ram_gb, storage_gb, storage_type, gpu_model, gpu_vram_gb,
      screen_size_in, screen_res, screen_hz, screen_panel, os_name, color, in_stock, stock_label, warranty, price_effective, price_regular, discount_pct, currency) VALUES
    (11, 'Lenovo IdeaPad 3', 'Lenovo', 'Intel Core i5', '1235U', 8, 512, 'SSD', 'NVIDIA MX550', 2, 15.60, 'FHD', 120, 'IPS', 'Windows 11', 'Grey', true, NULL, ' 1 year ', 24999.00, 27999.00, 10.7, 'EGP'),
    (12, 'HP 250 G9', 'HP', NULL, NULL, 8, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, true, 'Few left', NULL, 18000, 18000, 0, NULL),
    (13, 'Acer Aspire 3', 'Acer', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, 15000, NULL, NULL, 'EGP'),
    (14, 'Basic Mouse', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, true, NULL, NULL, NULL, NULL, NULL, NULL)`);

  // one product in one line, with its price and whether it was told
  const card = async (pid) => (await one('SELECT agent.fn_price_card($1, $2) AS c', [cid, pid])).c;
  assert.equal(await card(11), '#11 Lenovo IdeaPad 3 | Lenovo | Intel Core i5 1235U, 8GB RAM, 512GB SSD, NVIDIA MX550 2GB, 15.6" FHD 120Hz IPS, Windows 11, Grey | in stock | warranty: 1 year | price: 24,999 EGP (was 27,999, -11%), not told yet');
  assert.equal(await card(12), '#12 HP 250 G9 | HP | 8GB RAM | in stock Few left | price: 18,000 EGP, not told yet');
  assert.equal(await card(13), '#13 Acer Aspire 3 | Acer | OUT OF STOCK | price: 15,000 EGP, not told yet');
  assert.equal(await card(14), '#14 Basic Mouse | in stock');
  assert.equal(await card(404), null);

  // the cards: the ones given first, then the ones shown most recently, 3 at most
  const cards = async (first) => (await one('SELECT agent.fn_focus_cards($1, $2::bigint[]) AS c', [cid, first])).c;
  const ids = (c) => (c == null ? null : c.split('\n').map((l) => Number(l.match(/^#(\d+)/)[1])));
  assert.equal(await cards([]), null);
  assert.equal(await cards([null]), null);
  assert.equal((await one('SELECT agent.fn_focus_cards($1) AS c', [cid])).c, null);
  assert.deepEqual(ids(await cards([11])), [11]);
  assert.deepEqual(ids(await cards([404, 11])), [11], 'a product that is gone is skipped');
  await db.query(`INSERT INTO agent.sent_artifacts (customer_id, product_id, artifact_type, last_sent_at) VALUES
    ($1, 12, 'images', now() - interval '3 hours'), ($1, 12, 'price', now() - interval '2 hours'),
    ($1, 13, 'price', now() - interval '1 hour'), ($1, 14, 'link', now() - interval '5 hours'), ($1, 404, 'price', now())`, [cid]);
  assert.deepEqual(ids(await cards([])), [13, 12, 14], 'most recent first');
  assert.deepEqual(ids(await cards([11])), [11, 13, 12], 'the one in focus first, 3 at most');
  assert.deepEqual(ids(await cards([12, null])), [12, 13, 14], 'once each');
  assert.match(await cards([12]), /^#12 HP 250 G9 \| HP \| 8GB RAM \| in stock Few left \| price: 18,000 EGP, already told: do not repeat it unless they ask$/m);

  // the queries the builds write, as they are
  const v7wa = buildWhatsAppV7(v6WhatsApp(), PLAYBOOK).wf;
  const waExpr = byName(v7wa, 'Postgres: Load Context').parameters.query.match(/agent\.fn_focus_cards\([\s\S]*?\]\)/)[0];
  const wa = async (ctx) => (await one(`SELECT ${waExpr} AS c FROM (SELECT $1::jsonb AS ctx) c`, [JSON.stringify(ctx)])).c;
  assert.deepEqual(ids(await wa({ customer_id: String(cid), current_product_id: '11' })), [11, 13, 12]);
  assert.deepEqual(ids(await wa({ customer_id: String(cid), current_product_id: '' })), [13, 12, 14]);
  assert.deepEqual(ids(await wa({ customer_id: String(cid), current_product_id: null })), [13, 12, 14]);

  const v7meta = buildMetaV7(v6Meta(), PLAYBOOK).wf;
  const metaExpr = byName(v7meta, 'Postgres: Load Context').parameters.query.match(/agent\.fn_focus_cards\([\s\S]*?END\)/)[0];
  const meta = async (p) => ids((await one(`SELECT ${metaExpr} AS c`, [JSON.stringify(p)])).c);
  await db.query('UPDATE agent.customers SET current_product_id = 11 WHERE id = $1', [cid]);
  assert.deepEqual(await meta({ customer_id: cid, kind: 'comment', product_id: '13' }), [13, 11, 12], 'a comment: the post\'s product first');
  assert.deepEqual(await meta({ customer_id: cid, kind: 'dm', product_id: '13' }), [11, 13, 12], 'a DM: the one in focus first');
  assert.deepEqual(await meta({ customer_id: cid, kind: 'comment' }), [12, 11, 13], 'no product on the event: the last post they commented on');
  assert.deepEqual(await meta({ customer_id: cid, kind: 'comment', product_id: 'abc' }), [11, 13, 12], 'not an id: left out');

  // [[shown]]: the price counts as told, the first is in focus; twice is fine
  const act = async (p) => (await one('SELECT agent.fn_reply_actions($1::jsonb) AS d', [JSON.stringify(p)])).d;
  await db.query('UPDATE agent.customers SET current_product_id = NULL WHERE id = $1', [cid]);
  for (let i = 1; i <= 2; i++) {
    const d = await act({ customer_id: cid, batch_id: null, saves: [{ stage: 'recommending' }], photos: [], links: [11], shown: [14, 404, 11] });
    assert.deepEqual(d, { links: { 11: { status: 'ok', url: 'https://2b.example.test/11' } }, photos: [], saves: 1, shown: [14, 11] });
    const told = await db.query("SELECT product_id::int AS id, times_sent FROM agent.sent_artifacts WHERE customer_id = $1 AND artifact_type = 'price' AND product_id IN (11, 14) ORDER BY 1", [cid]);
    assert.deepEqual(told.rows, [{ id: 11, times_sent: i }, { id: 14, times_sent: i }]);
  }
  assert.equal(Number((await one('SELECT current_product_id FROM agent.customers WHERE id = $1', [cid])).current_product_id), 14);
  assert.match(await card(11), /already told: do not repeat it unless they ask$/);

  // a reply with no [[shown]] (V5, V6): the same answer as before, focus untouched
  assert.deepEqual(await act({ customer_id: cid }), { links: {}, photos: [], saves: 0 });
  assert.deepEqual(await act({ customer_id: cid, shown: [] }), { links: {}, photos: [], saves: 0, shown: [] });
  const bad = await act({ customer_id: cid, shown: ['abc', 11] });
  assert.deepEqual(bad.shown, [11]);
  assert.equal(bad.errors.length, 1);
  assert.equal(bad.errors[0].shown, 'abc');
  assert.equal(Number((await one('SELECT current_product_id FROM agent.customers WHERE id = $1', [cid])).current_product_id), 11);
  assert.deepEqual(await act({ customer_id: null }), { error: 'no customer_id' });
});
