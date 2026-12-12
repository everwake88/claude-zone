// AI costs: the price math, storing runs from n8n, the report, and who may see it.
import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/index.js';
import { priceFor, costOf, ingestRuns, aiCostReport, aiChat, savePricing, DEFAULT_PRICES } from '../src/aicosts.js';
import { setup, teardown, sharedDb, fakeClock } from './helpers.js';
import { hashPassword } from '../src/auth.js';

const close = (a, b, eps = 1e-12) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

const luna = (extra = {}) => ({ node: 'OpenAI Chat Model', model: 'gpt-6-luna', input: 6000, output: 300, ...extra });

let seq = 100;
function run(extra = {}) {
  seq += 1;
  return {
    execution_id: seq,
    workflow_id: 'wa-flow',
    channel: 'whatsapp',
    external_id: '201000000001@s.whatsapp.net',
    customer_name: 'Omar',
    started_at: '2026-10-11T07:00:00.000Z',
    finished_at: '2026-10-11T07:00:12.000Z',
    outcome: 'sent',
    messages_in: 1,
    incoming_text: 'عايز لابتوب',
    reply_text: 'أهلاً بحضرتك',
    tools: ['find_products'],
    calls: [luna()],
    llm_calls: 1,
    ...extra,
  };
}

describe('prices', () => {
  test('a dated snapshot uses its model price, a different model does not', () => {
    assert.equal(priceFor('gpt-6-luna-2026-05-18', DEFAULT_PRICES), DEFAULT_PRICES['gpt-6-luna']);
    assert.equal(priceFor('GPT-6-LUNA', DEFAULT_PRICES), DEFAULT_PRICES['gpt-6-luna']);
    assert.equal(priceFor('gpt-6-luna-pro', DEFAULT_PRICES), null);
    assert.equal(priceFor('', DEFAULT_PRICES), null);
  });

  test('cache unknown: every input token at the normal price', () => {
    const k = costOf([luna()], DEFAULT_PRICES);
    close(k.usd, (6000 * 0.1 + 300 * 0.5) / 1e6);
    close(k.saved, 0);
    assert.deepEqual(k.unpriced, []);
  });

  test('cache reads are 90% off, cache writes cost 25% more', () => {
    const hit = costOf([luna({ cached: 5000 })], DEFAULT_PRICES);
    close(hit.usd, (1000 * 0.1 + 5000 * 0.01 + 300 * 0.5) / 1e6);
    close(hit.saved, (5000 * (0.1 - 0.01)) / 1e6);
    const miss = costOf([luna({ cached: 0, cache_write: 5000 })], DEFAULT_PRICES);
    close(miss.usd, (1000 * 0.1 + 5000 * 0.125 + 300 * 0.5) / 1e6);
    close(miss.saved, -(5000 * 0.025) / 1e6);
  });

  test('flat per-call prices and models with no price', () => {
    const k = costOf([{ model: 'whisper-1' }, { model: 'mystery-model', input: 100, output: 10 }, luna()], DEFAULT_PRICES);
    close(k.usd, 0.003 + (6000 * 0.1 + 300 * 0.5) / 1e6);
    assert.deepEqual(k.unpriced, ['mystery-model']);
  });

  test('a voice note is priced by its length when the agent reports it', () => {
    close(costOf([{ model: 'whisper-1', seconds: 45 }], DEFAULT_PRICES).usd, (45 / 60) * 0.006);
    close(costOf([{ model: 'whisper-1', seconds: 0 }], DEFAULT_PRICES).usd, 0);
    // V6 voice notes: tokens, about half of whisper-1 for the same minute
    close(costOf([{ model: 'gpt-4o-mini-transcribe', input: 600, output: 60 }], DEFAULT_PRICES).usd, (600 * 1.25 + 60 * 5) / 1e6);
    close(costOf([{ model: 'whisper-1' }], DEFAULT_PRICES).usd, 0.003, 1e-12);
  });
});

describe('storing runs and the report', () => {
  let t;
  before(async () => {
    t = await setup();
  });

  test('the same execution sent twice is stored once, with the newer data', async () => {
    const r = run({ execution_id: 1 });
    await ingestRuns(t.db, { runs: [r] });
    await ingestRuns(t.db, { runs: [{ ...r, reply_text: 'updated' }] });
    const rows = await t.db.q('SELECT * FROM desk.ai_runs WHERE execution_id = 1');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].reply_text, 'updated');
    assert.equal(rows[0].input_tokens, 6000);
    assert.equal(rows[0].cached_tokens, null, 'cache not reported stays unknown');
    close(Number(rows[0].cost_usd), (6000 * 0.1 + 300 * 0.5) / 1e6, 1e-9);
  });

  test('each call keeps what the agent reported about it', async () => {
    await ingestRuns(t.db, { runs: [run({
      execution_id: 2,
      calls: [
        { node: 'Transcribe Voice Note (OpenAI)', model: 'whisper-1', input: 0, output: 0, seconds: 12.34, status: 200, ms: 900 },
        luna({ node: 'AI agent', cached: 5000, cache_write: 600, reasoning: 120, effort: 'medium', round: 1, status: 200, ms: 3100 }),
        luna({ node: 'AI agent', input: 0, output: 0, effort: 'medium', round: 2, status: 429, ms: 400, error: 'Rate limit reached', junk: 'x' }),
      ],
    })] });
    const row = await t.db.one('SELECT calls, cached_tokens, cost_usd FROM desk.ai_runs WHERE execution_id = 2');
    assert.deepEqual(row.calls[0], { node: 'Transcribe Voice Note (OpenAI)', model: 'whisper-1', input: 0, cached: null, cache_write: null, output: 0, reasoning: null, estimated: false, seconds: 12.3, status: 200, ms: 900 });
    assert.deepEqual(row.calls[1], { node: 'AI agent', model: 'gpt-6-luna', input: 6000, cached: 5000, cache_write: 600, output: 300, reasoning: 120, estimated: false, effort: 'medium', round: 1, status: 200, ms: 3100 });
    assert.equal(row.calls[2].error, 'Rate limit reached');
    assert.equal(row.calls[2].status, 429);
    assert.equal(row.calls[2].junk, undefined);
    assert.equal(row.cached_tokens, 5000);
    close(Number(row.cost_usd), (12.3 / 60) * 0.006 + (400 * 0.1 + 5000 * 0.01 + 600 * 0.125 + 300 * 0.5) / 1e6, 1e-9);
  });

  test('what each tool was asked is kept, small and clean', async () => {
    const long = { keywords: 'x'.repeat(900) };
    await ingestRuns(t.db, { runs: [run({
      execution_id: 3,
      tool_calls: [
        { tool: 'find_products', input: { keywords: 'gaming laptop', budget_max: 45000 }, result: '2 found: #5 ASUS TUF, #9 HP Victus' },
        { tool: 'send_product_photos', input: { product_id: 5 }, result: 'already sent before, not sent again', tag: true },
        { tool: 'product_details', input: long },
        { tool: 'get_product_link', input: 'raw text args' },
        { input: { no: 'tool name' } },
        'junk',
      ],
    })] });
    const row = await t.db.one('SELECT tool_calls FROM desk.ai_runs WHERE execution_id = 3');
    assert.deepEqual(row.tool_calls[0], { tool: 'find_products', input: { keywords: 'gaming laptop', budget_max: 45000 }, result: '2 found: #5 ASUS TUF, #9 HP Victus', tag: false });
    assert.deepEqual(row.tool_calls[1], { tool: 'send_product_photos', input: { product_id: 5 }, result: 'already sent before, not sent again', tag: true });
    assert.equal(typeof row.tool_calls[2].input, 'string', 'a huge input is cut down to text');
    assert.ok(row.tool_calls[2].input.length <= 401);
    assert.equal(row.tool_calls[2].result, null);
    assert.equal(row.tool_calls[3].input, 'raw text args');
    assert.equal(row.tool_calls.length, 4, 'entries without a tool name are dropped');
    // older agents send no tool_calls
    await ingestRuns(t.db, { runs: [run({ execution_id: 4 })] });
    assert.deepEqual((await t.db.one('SELECT tool_calls FROM desk.ai_runs WHERE execution_id = 4')).tool_calls, []);
  });

  test('bad input is refused with a clear message', async () => {
    await assert.rejects(ingestRuns(t.db, { runs: [run({ outcome: 'maybe' })] }), /outcome/);
    await assert.rejects(ingestRuns(t.db, { runs: [run({ channel: 'telegram' })] }), /channel/);
    await assert.rejects(ingestRuns(t.db, { runs: [run({ execution_id: 'x' })] }), /execution_id/);
  });

  test('a dropped reply points to the run that answered both messages', async () => {
    await t.db.q('DELETE FROM desk.ai_runs');
    const chat = { external_id: '201000000002@s.whatsapp.net', customer_name: 'Mona' };
    await ingestRuns(t.db, {
      runs: [
        run({ execution_id: 10, ...chat, started_at: '2026-10-11T08:00:00Z', outcome: 'sent' }),
        run({ execution_id: 11, ...chat, started_at: '2026-10-11T09:00:00Z', outcome: 'dropped' }),
        run({ execution_id: 12, ...chat, started_at: '2026-10-11T09:00:20Z', outcome: 'dropped' }),
        run({ execution_id: 13, ...chat, started_at: '2026-10-11T09:00:40Z', outcome: 'sent', messages_in: 3, calls: [luna({ cached: 5000 })] }),
        // another customer at the same time is not mixed in
        run({ execution_id: 14, external_id: 'other@s.whatsapp.net', started_at: '2026-10-11T09:00:30Z' }),
      ],
    });
    const rep = await aiCostReport(t.db, { at: t.clock.now(), tz: 'Africa/Cairo' });
    const byId = Object.fromEntries(rep.runs.map((r) => [r.execution_id, r]));
    assert.equal(byId[11].replaced_by, 13);
    assert.equal(byId[12].replaced_by, 13);
    assert.deepEqual(byId[13].answers_dropped.map((d) => d.execution_id), [11, 12]);
    assert.equal(byId[10].answers_dropped, null);
    assert.equal(byId[14].answers_dropped, null);

    assert.equal(rep.totals.runs, 5);
    assert.equal(rep.totals.sent, 3);
    assert.equal(rep.totals.dropped, 2);
    const plain = (6000 * 0.1 + 300 * 0.5) / 1e6;
    const cachedRun = (1000 * 0.1 + 5000 * 0.01 + 300 * 0.5) / 1e6;
    close(rep.totals.cost_usd, plain * 4 + cachedRun, 1e-9);
    close(rep.totals.dropped_usd, plain * 2, 1e-9);
    close(rep.totals.per_reply_usd, (plain * 4 + cachedRun) / 3, 1e-9);
    close(rep.totals.cost_egp, rep.totals.cost_usd * 50, 1e-9);
    // Only run 13 reported its cache: 5000 of its 6000 input tokens.
    close(rep.totals.cache_hit_share, 5000 / 6000);
    assert.equal(rep.by_channel[0].key, 'whatsapp');
  });

  test('days follow Cairo time, not UTC', async () => {
    await t.db.q('DELETE FROM desk.ai_runs');
    await ingestRuns(t.db, {
      runs: [
        run({ execution_id: 20, started_at: '2026-10-10T20:59:00Z' }), // 23:59 Cairo, 10 Oct
        run({ execution_id: 21, started_at: '2026-10-10T21:01:00Z' }), // 00:01 Cairo, 11 Oct
      ],
    });
    const oct11 = await aiCostReport(t.db, { at: t.clock.now(), tz: 'Africa/Cairo', from: '2026-10-11' });
    assert.deepEqual(oct11.runs.map((r) => r.execution_id), [21]);
    const both = await aiCostReport(t.db, { at: t.clock.now(), tz: 'Africa/Cairo', from: '2026-10-10', to: '2026-10-11' });
    assert.equal(both.totals.runs, 2);
    assert.deepEqual(both.by_day.map((d) => [d.day, d.sent]), [['2026-10-10', 1], ['2026-10-11', 1]]);
    await assert.rejects(aiCostReport(t.db, { at: t.clock.now(), tz: 'Africa/Cairo', from: '2026-10-12', to: '2026-10-11' }), /after/);
  });

  test('by customer: one row per chat, its cost in the period and since it started', async () => {
    await t.db.q('DELETE FROM desk.ai_runs');
    const mona = { external_id: 'mona@s.whatsapp.net', customer_name: 'Mona' };
    const sara = { channel: 'instagram', external_id: 'ig-sara', customer_name: 'Sara' };
    const cached = [luna({ cached: 5000 })];
    await ingestRuns(t.db, {
      runs: [
        // Mona: one reply the day before (23:58 Cairo), three today, one of them dropped
        run({ execution_id: 40, ...mona, started_at: '2026-10-10T20:58:00Z', incoming_text: 'مساء الخير' }),
        run({ execution_id: 41, ...mona, started_at: '2026-10-11T07:00:00Z', outcome: 'dropped' }),
        run({ execution_id: 42, ...mona, started_at: '2026-10-11T07:00:30Z', incoming_text: 'للالعاب والجرافيك', calls: cached }),
        run({ execution_id: 43, ...mona, started_at: '2026-10-11T07:02:00Z', incoming_text: 'قارن بين الاسوس والماك', tool_calls: [{ tool: 'product_details', input: { product_id: 5 } }] }),
        // Sara: one expensive reply
        run({ execution_id: 50, ...sara, started_at: '2026-10-11T06:00:00Z', calls: [luna({ input: 60000, output: 3000 })] }),
        // a chat whose agent did not know who wrote
        run({ execution_id: 60, external_id: null, customer_name: null, started_at: '2026-10-11T05:00:00Z' }),
      ],
    });
    const plain = (6000 * 0.1 + 300 * 0.5) / 1e6;
    const cachedRun = (1000 * 0.1 + 5000 * 0.01 + 300 * 0.5) / 1e6;

    const rep = await aiCostReport(t.db, { at: t.clock.now(), tz: 'Africa/Cairo', view: 'chats' });
    assert.equal(rep.view, 'chats');
    assert.deepEqual(rep.runs, [], 'the reply list is not read for this view');
    assert.equal(rep.matching, 3);
    assert.deepEqual(rep.chats.map((c) => c.external_id), ['mona@s.whatsapp.net', 'ig-sara', null], 'newest chat first');
    const m = rep.chats[0];
    assert.equal(m.customer_name, 'Mona');
    assert.equal(m.channel, 'whatsapp');
    assert.deepEqual([m.runs, m.sent, m.dropped, m.failed], [3, 2, 1, 0], 'today only');
    close(m.cost_usd, plain * 2 + cachedRun, 1e-9);
    close(m.per_reply_usd, (plain * 2 + cachedRun) / 2, 1e-9);
    assert.equal(m.last_text, 'قارن بين الاسوس والماك');
    assert.equal(m.all_runs, 4, 'since the chat started, yesterday included');
    close(m.all_cost_usd, plain * 3 + cachedRun, 1e-9);
    assert.equal(new Date(m.since).toISOString(), '2026-10-10T20:58:00.000Z');
    close(m.cache_hit_share, 5000 / 6000);

    const byCost = await aiCostReport(t.db, { at: t.clock.now(), tz: 'Africa/Cairo', view: 'chats', sort: 'cost' });
    assert.equal(byCost.chats[0].external_id, 'ig-sara');
    const ig = await aiCostReport(t.db, { at: t.clock.now(), tz: 'Africa/Cairo', view: 'chats', channel: 'instagram' });
    assert.deepEqual(ig.chats.map((c) => c.customer_name), ['Sara']);
    // a search finds the chat and still counts all of its replies in the period
    const found = await aiCostReport(t.db, { at: t.clock.now(), tz: 'Africa/Cairo', view: 'chats', q: 'الماك' });
    assert.deepEqual(found.chats.map((c) => [c.customer_name, c.runs]), [['Mona', 3]]);
    const byRun = await aiCostReport(t.db, { at: t.clock.now(), tz: 'Africa/Cairo', view: 'chats', q: '#50' });
    assert.deepEqual(byRun.chats.map((c) => c.customer_name), ['Sara']);

    // the whole chat, oldest first, whatever the period
    const chat = await aiChat(t.db, { channel: 'whatsapp', externalId: 'mona@s.whatsapp.net' });
    assert.equal(chat.customer_name, 'Mona');
    assert.deepEqual(chat.runs.map((r) => r.execution_id), [40, 41, 42, 43]);
    assert.equal(chat.runs[0].incoming_text, 'مساء الخير');
    assert.deepEqual(chat.runs[3].tool_calls, [{ tool: 'product_details', input: { product_id: 5 }, result: null, tag: false }]);
    assert.equal(chat.totals.runs, 4);
    assert.equal(chat.totals.sent, 3);
    close(chat.totals.cost_usd, plain * 3 + cachedRun, 1e-9);
    assert.equal(chat.older, 0);
    assert.deepEqual((await aiChat(t.db, { channel: 'whatsapp', externalId: null })).runs.map((r) => r.execution_id), [60]);
    await assert.rejects(aiChat(t.db, { channel: 'whatsapp', externalId: 'nobody' }), /No AI replies/);
    await assert.rejects(aiChat(t.db, { channel: 'fax', externalId: 'x' }), /channel/);
  });

  test('new prices are applied to stored runs; the exchange rate is saved', async () => {
    await t.db.q('DELETE FROM desk.ai_runs');
    await ingestRuns(t.db, { runs: [run({ execution_id: 30, calls: [{ node: 'x', model: 'gpt-5.6-luna', input: 1000, output: 100 }] })] });
    let rep = await aiCostReport(t.db, { at: t.clock.now(), tz: 'Africa/Cairo' });
    assert.deepEqual(rep.unpriced_models, ['gpt-5.6-luna']);
    assert.equal(rep.totals.cost_usd, 0);

    const saved = await savePricing(t.db, {
      prices: { ...DEFAULT_PRICES, 'gpt-5.6-luna': { input: 0.2, output: 1 } },
      usd_egp_rate: 48.5,
    });
    assert.equal(saved.usd_egp_rate, 48.5);
    rep = await aiCostReport(t.db, { at: t.clock.now(), tz: 'Africa/Cairo' });
    assert.deepEqual(rep.unpriced_models, []);
    close(rep.totals.cost_usd, (1000 * 0.2 + 100 * 1) / 1e6, 1e-9);
    close(rep.totals.cost_egp, rep.totals.cost_usd * 48.5, 1e-9);

    await assert.rejects(savePricing(t.db, { prices: { 'bad model!': { input: 1 } } }), /model name/);
    await assert.rejects(savePricing(t.db, { usd_egp_rate: -1 }), /exchange rate/);
  });

  test('a model added later gets its default price, even when prices were saved before it', async () => {
    await t.db.q('DELETE FROM desk.ai_runs');
    // saved before V6: no price for the new voice model
    await savePricing(t.db, { prices: { 'gpt-6-luna': { input: 0.2, cached_input: 0.02, output: 1 } } });
    const voice = { node: 'Transcribe Voice Note (OpenAI)', model: 'gpt-4o-mini-transcribe', input: 140, output: 12 };
    await ingestRuns(t.db, { runs: [run({ execution_id: 31, calls: [voice, { node: 'x', model: 'gpt-6-luna', input: 1000, output: 100 }] })] });
    const rep = await aiCostReport(t.db, { at: t.clock.now(), tz: 'Africa/Cairo' });
    assert.deepEqual(rep.unpriced_models, []);
    close(rep.totals.cost_usd, (140 * 1.25 + 12 * 5) / 1e6 + (1000 * 0.2 + 100 * 1) / 1e6, 1e-9);
    const { prices } = await savePricing(t.db, { usd_egp_rate: 50 });
    assert.deepEqual(prices['gpt-6-luna'], { input: 0.2, cached_input: 0.02, output: 1 }, 'what was saved wins');
    assert.deepEqual(prices['gpt-4o-mini-transcribe'], { input: 1.25, output: 5 });
  });
});

describe('who can see it, over HTTP', () => {
  const SECRET = 'ingest-secret';
  let app;
  let base;

  before(async () => {
    const db = await sharedDb();
    await db.q('DROP SCHEMA IF EXISTS desk CASCADE');
    app = await createServer({
      db,
      clock: fakeClock(),
      log: { info() {}, warn() {}, error: console.error },
      config: {
        ingestSecret: SECRET,
        n8nSendUrl: '',
        aiCostsUsers: ['abdel_admin'],
        bootstrapAdmin: { username: 'boss', password: 'boss-password-1', fullName: 'Boss', employeeId: '2B-000' },
        corsOrigins: [],
      },
    });
    await db.q(
      `INSERT INTO desk.users (employee_id, username, full_name, role, password_hash)
       VALUES ('2B-001', 'abdel_admin', 'Abdel', 'admin', $1)`,
      [await hashPassword('abdel-password-1')],
    );
    base = `http://127.0.0.1:${await app.listen(0)}`;
  });

  after(async () => {
    await app?.close();
    await teardown();
  });

  async function call(method, path, { token, body, headers = {} } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json() };
  }
  const login = async (username, password) => (await call('POST', '/api/auth/login', { body: { username, password } })).data.token;

  test('the agents send each run with the ingest secret', async () => {
    const denied = await call('POST', '/api/ingest/ai-runs', { body: { runs: [run()] } });
    assert.equal(denied.status, 401);
    const headers = { 'x-desk-secret': SECRET };
    const ok = await call('POST', '/api/ingest/ai-runs', { headers, body: { runs: [run({ execution_id: 500 })] } });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.stored, 1);
    // the collector's read position is gone with the collector
    assert.equal((await call('GET', '/api/ingest/ai-runs/cursor', { headers })).status, 404);
  });

  test('only abdel_admin sees the page; another admin gets 403', async () => {
    const boss = await login('boss', 'boss-password-1');
    const abdel = await login('abdel_admin', 'abdel-password-1');

    assert.equal((await call('GET', '/api/me', { token: boss })).data.can_see_ai_costs, false);
    assert.equal((await call('GET', '/api/me', { token: abdel })).data.can_see_ai_costs, true);

    assert.equal((await call('GET', '/api/ai-costs', { token: boss })).status, 403);
    assert.equal((await call('PUT', '/api/ai-costs/pricing', { token: boss, body: { usd_egp_rate: 1 } })).status, 403);

    const rep = await call('GET', '/api/ai-costs?from=2026-10-11', { token: abdel });
    assert.equal(rep.status, 200);
    assert.equal(rep.data.totals.sent, 1);
    assert.equal(Number(rep.data.latest.execution_id), 500, 'the page shows when n8n last sent a run');
    assert.ok(rep.data.latest.received_at);
    assert.equal(rep.data.runs[0].execution_id, 500);
    const chats = await call('GET', '/api/ai-costs?from=2026-10-11&view=chats', { token: abdel });
    assert.equal(chats.data.chats[0].external_id, '201000000001@s.whatsapp.net');
    const path = `/api/ai-costs/chat?channel=whatsapp&external_id=${encodeURIComponent('201000000001@s.whatsapp.net')}`;
    assert.equal((await call('GET', path, { token: boss })).status, 403);
    const chat = await call('GET', path, { token: abdel });
    assert.equal(chat.status, 200);
    assert.deepEqual(chat.data.runs.map((x) => Number(x.execution_id)), [500]);
    assert.equal((await call('GET', '/api/ai-costs/chat?channel=whatsapp&external_id=nobody', { token: abdel })).status, 404);
    const saved = await call('PUT', '/api/ai-costs/pricing', { token: abdel, body: { usd_egp_rate: 49 } });
    assert.equal(saved.data.usd_egp_rate, 49);
  });
});

after(teardown);
