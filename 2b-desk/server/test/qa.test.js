// QA: picking resolved chats, scoring them with the AI (a fake OpenAI here),
// who sees the score, and a supervisor's corrections.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, MIN } from './helpers.js';
import { createQa, scoreOf, instructionsFor, schemaFor, chatText } from '../src/qa.js';
import { QA_DEFAULTS, cleanQa } from '../src/settings.js';

after(teardown);

// A stand-in for OpenAI's Responses API.
function fakeOpenAi(answer = null) {
  const calls = [];
  let respond = (req) => {
    const points = answer ?? req.text.format.schema.properties.points.items.properties.key.enum.map((key) => ({
      key, pass: key === 'upsell' ? false : key === 'close_sale' ? null : true, reason: `because ${key}`,
    }));
    return {
      status: 200,
      body: {
        model: 'gpt-6-luna-2026-11-01',
        output: [
          { type: 'reasoning', summary: [] },
          { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ points, summary: 'Polite and quick; offer an add-on next time.' }) }] },
        ],
        usage: { input_tokens: 3000, input_tokens_details: { cached_tokens: 2000 }, output_tokens: 500, output_tokens_details: { reasoning_tokens: 200 } },
      },
    };
  };
  const fetchImpl = async (url, opts) => {
    const req = JSON.parse(opts.body);
    calls.push({ url, headers: opts.headers, req });
    const { status, body } = respond(req);
    return { ok: status < 400, status, text: async () => JSON.stringify(body) };
  };
  return { calls, fetchImpl, set: (fn) => (respond = fn) };
}

async function makeQa(t, { random = () => 0, key = 'sk-test', ai = fakeOpenAi() } = {}) {
  const qa = createQa({
    db: t.db, settings: t.settings, clock: t.clock,
    config: { openaiApiKey: key, brandName: 'Kaza' },
    log: { info() {}, warn() {}, error: console.error },
    fetchImpl: ai.fetchImpl, random,
  });
  return { qa, ai };
}

// A chat the AI handed over, answered and resolved by `auth`.
async function resolvedChat(t, auth, { replies = 2 } = {}) {
  const res = await t.handoff();
  for (let i = 0; i < replies; i++) await t.reply(auth, res.conversation_id, `reply ${i + 1}`);
  await t.desk.close(auth, res.conversation_id);
  return res.conversation_id;
}

test('the score counts passed weight out of the points that apply', () => {
  const items = QA_DEFAULTS.criteria.map((c) => ({ ...c, pass: c.key === 'upsell' ? false : c.key === 'close_sale' ? null : true }));
  // 100 - 10 (not applicable) = 90 applicable; 90 - 20 failed = 70 earned
  assert.equal(scoreOf(items), 77.78);
  assert.equal(scoreOf(items.map((i) => ({ ...i, pass: null }))), null);
  assert.equal(QA_DEFAULTS.criteria.reduce((a, c) => a + c.weight, 0), 100, 'the card adds up to 100 like the sheet');
});

test('the scorer reads the card and the company reference first, so they are cached', () => {
  const qa = { ...QA_DEFAULTS, reference: 'Returns: 14 days, sealed.' };
  const text = instructionsFor(qa, 'Kaza');
  assert.match(text, /Kaza's customer service/);
  assert.match(text, /\[upsell\] Used upselling\/cross-selling techniques — Sales Performance, weight 20/);
  assert.match(text, /<reference>\nReturns: 14 days, sealed.\n<\/reference>/);
  assert.deepEqual(schemaFor(qa).properties.points.items.properties.key.enum.length, 13);
  assert.throws(() => cleanQa({ criteria: [{ label: 'x', weight: 0 }] }), /weight above 0/);
  assert.throws(() => cleanQa({ effort: 'high' }), /none, low or medium/);
  const c = cleanQa({ criteria: [{ label: 'Greets', weight: 50 }, { key: 'greets', label: 'Again', weight: 50 }] });
  assert.deepEqual(c.criteria.map((x) => x.key), ['p1', 'greets']);
});

test('the chat the scorer reads: facts, times, and the scored agent marked', () => {
  const names = new Map([[1, 'Sara Adel'], [2, 'Omar Ali']]);
  const at = (m) => new Date(Date.UTC(2026, 9, 11, 8, m));
  const text = chatText({
    conv: { channel: 'whatsapp', category: 'sales', summary: 'Wants a TV', transfers: 1, late_cycles: 0, closed_at: at(30), closed_by: 1 },
    messages: [
      { sender: 'customer', body: 'عايز تلفزيون', created_at: at(0) },
      { sender: 'ai', body: 'تحت أمرك', created_at: at(1) },
      { sender: 'agent', user_id: 2, body: 'أهلاً', created_at: at(5), delivery: 'sent' },
      { sender: 'agent', user_id: 1, body: 'أهلاً بحضرتك', created_at: at(9), delivery: 'sent' },
    ],
    events: [{ type: 'opened', data: { by: 'ai' } }],
    scored: 1, names, tz: 'Africa/Cairo',
  });
  assert.match(text, /Scored agent: Sara Adel \(their messages are marked ★\)\. Their first reply came 9 minutes after/);
  assert.match(text, /Other team members in this chat: Omar Ali/);
  assert.match(text, /\[11:09\] ★ Sara: أهلاً بحضرتك/);
  assert.match(text, /\[11:05\] Omar \(colleague\): أهلاً/);
  assert.match(text, /\[11:01\] AI assistant: تحت أمرك/);
});

test('resolved chats are picked up to the daily number per agent, then scored', async () => {
  const t = await setup();
  await t.settings.updateDev({ qa: { per_agent_per_day: 2 } });
  const sara = await t.agent('Sara');
  const { qa, ai } = await makeQa(t);
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push(await resolvedChat(t, sara));
  const empty = await t.handoff();
  await t.desk.close(sara, empty.conversation_id); // no reply: nothing to score

  assert.equal((await qa.pick()).picked, 0, 'too fresh: chats are picked 2 minutes after they were resolved');
  t.clock.advance(3 * MIN);
  assert.equal((await qa.pick()).picked, 2);
  assert.equal((await qa.pick()).picked, 0, 'the same chats are never looked at twice');
  const rows = await t.db.q('SELECT conversation_id, user_id, status, how FROM desk.qa_reviews ORDER BY conversation_id');
  assert.deepEqual(rows.map((r) => Number(r.conversation_id)), ids.slice(0, 2).map(Number));
  assert.ok(rows.every((r) => r.user_id === sara.user.id && r.status === 'pending' && r.how === 'sample'));

  assert.equal(await qa.scorePending(), 2);
  assert.equal(ai.calls.length, 2);
  const { req, headers, url } = ai.calls[0];
  assert.equal(url, 'https://api.openai.com/v1/responses');
  assert.equal(headers.authorization, 'Bearer sk-test');
  assert.equal(req.model, 'gpt-6-luna');
  assert.deepEqual(req.reasoning, { effort: 'low' });
  assert.equal(req.store, false);
  assert.equal(req.prompt_cache_key, 'desk-qa');
  assert.equal(req.text.format.type, 'json_schema');
  assert.match(req.input[0].content[0].text, /★ Sara: reply 1/);

  const r = await t.db.one('SELECT * FROM desk.qa_reviews WHERE conversation_id = $1', [ids[0]]);
  assert.equal(r.status, 'scored');
  assert.equal(Number(r.score), 77.78);
  assert.equal(r.items.length, 13);
  assert.equal(r.items.find((i) => i.key === 'close_sale').pass, null);
  assert.equal(r.summary, 'Polite and quick; offer an add-on next time.');
  assert.equal(r.model, 'gpt-6-luna-2026-11-01');
  // 1000 plain × 0.10 + 2000 cached × 0.01 + 500 out × 0.50, per million
  assert.equal(Number(r.cost_usd), (1000 * 0.1 + 2000 * 0.01 + 500 * 0.5) / 1e6);
});

test('the chance spreads picks over the day; yesterday is filled up after midnight', async () => {
  const t = await setup();
  await t.settings.updateDev({ qa: { per_agent_per_day: 2 } });
  const sara = await t.agent('Sara');
  const { qa } = await makeQa(t, { random: () => 0.999 });
  for (let i = 0; i < 4; i++) await resolvedChat(t, sara);
  t.clock.advance(3 * MIN);
  // No history yet: a new agent's chats are all candidates (chance 1).
  assert.equal((await qa.pick()).picked, 2);
  await t.db.q('DELETE FROM desk.qa_reviews');

  // The next day after midnight (Cairo): yesterday's shortfall is filled once.
  await t.db.q(`DELETE FROM desk.settings WHERE key = 'qa_topped_up'`);
  t.clock.set('2026-10-11T22:30:00.000Z'); // 00:30 or 01:30 in Cairo, the next day
  assert.equal((await qa.pick()).picked, 2, 'two of yesterday\'s four chats');
  const how = await t.db.q('SELECT how, day::text FROM desk.qa_reviews');
  assert.deepEqual(how.map((h) => h.how), ['top_up', 'top_up']);
  assert.ok(how.every((h) => h.day === '2026-10-11'));
  assert.equal((await qa.pick()).picked, 0, 'only once');
});

test('without an OpenAI key, or switched off, nothing is picked', async () => {
  const t = await setup();
  const sara = await t.agent('Sara');
  await resolvedChat(t, sara);
  t.clock.advance(3 * MIN);
  const { qa: noKey } = await makeQa(t, { key: '' });
  assert.equal((await noKey.pick()).picked, 0);
  await t.settings.updateDev({ qa: { enabled: false } });
  const { qa } = await makeQa(t);
  assert.equal((await qa.pick()).picked, 0);
});

test('a failing scorer is tried 3 times, then the review is marked failed', async () => {
  const t = await setup();
  const sara = await t.agent('Sara');
  const { qa, ai } = await makeQa(t);
  await resolvedChat(t, sara);
  t.clock.advance(3 * MIN);
  await qa.pick();
  ai.set(() => ({ status: 500, body: { error: { message: 'The server had an error' } } }));
  for (let i = 0; i < 4; i++) await qa.scorePending();
  assert.equal(ai.calls.length, 3);
  const r = await t.db.one('SELECT status, attempts, error FROM desk.qa_reviews');
  assert.deepEqual(r, { status: 'failed', attempts: 3, error: 'The server had an error' });
});

test('who sees a score, asking for one, and a supervisor correcting a point', async () => {
  const t = await setup();
  const sara = await t.agent('Sara');
  const omar = await t.agent('Omar');
  const boss = await t.agent('Boss', { role: 'supervisor', ready: false });
  await t.settings.updateDev({ qa: { per_agent_per_day: 0 } }); // nothing picked at random
  const { qa } = await makeQa(t);
  const convId = await resolvedChat(t, sara);
  t.clock.advance(3 * MIN);
  assert.equal(await qa.forChat(boss, convId), null);
  await assert.rejects(qa.ask(sara, convId), /Supervisors only/);
  const asked = await qa.ask(boss, convId);
  assert.equal(asked.status, 'pending');
  assert.equal(asked.how, 'asked');
  await qa.idle();
  await qa.scorePending();
  const mine = await qa.forChat(sara, convId);
  assert.equal(mine.status, 'scored');
  assert.equal(mine.score, 77.78);
  assert.equal(await qa.forChat(omar, convId), null, 'another agent does not see it');
  await assert.rejects(qa.ask(boss, convId), /already has a QA score/);

  const fixed = await qa.adjust(boss, convId, { items: [{ key: 'upsell', pass: true }] });
  assert.equal(fixed.score, 100);
  const up = fixed.items.find((i) => i.key === 'upsell');
  assert.deepEqual([up.pass, up.by, up.ai_pass], [true, 'human', false]);
  assert.equal(fixed.edited_by_name, 'Boss');
  await assert.rejects(qa.adjust(sara, convId, { items: [{ key: 'upsell', pass: false }] }), /Supervisors only/);

  const scores = await qa.agentScores('2026-10-11');
  assert.equal(scores[sara.user.id].day_avg, 100);
  assert.equal(scores[sara.user.id].day_count, 1);
  const status = await qa.status();
  assert.equal(status.scored_today, 1);
  assert.ok(status.cost_today_usd > 0);
});
