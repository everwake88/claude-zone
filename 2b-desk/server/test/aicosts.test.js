// AI costs: the price math, storing runs from n8n, the report, and who may see it.
import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/index.js';
import { priceFor, costOf, ingestRuns, aiCostReport, savePricing, DEFAULT_PRICES } from '../src/aicosts.js';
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
    const saved = await call('PUT', '/api/ai-costs/pricing', { token: abdel, body: { usd_egp_rate: 49 } });
    assert.equal(saved.data.usd_egp_rate, 49);
  });
});

after(teardown);
