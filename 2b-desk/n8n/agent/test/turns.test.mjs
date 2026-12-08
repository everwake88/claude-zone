// agent-v4.sql against a real Postgres: one reply per burst, and the reply really saved.
// Uses the desk's test database (TEST_DATABASE_URL, default the local desk_test) and
// builds a small "agent" schema there with the tables and side effects the agent uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { logOutboundQuery } from '../build.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../../../server/package.json'));
const pg = require('pg');
const DB = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/desk_test';
const JID = '201000000000@s.whatsapp.net';

// The agent tables V4 touches, and small copies of the tools' side effects.
const SCHEMA = `
DROP SCHEMA IF EXISTS agent CASCADE;
CREATE SCHEMA agent;
CREATE TABLE agent.customers (id bigserial PRIMARY KEY, wa_jid text UNIQUE, stage text, current_product_id bigint,
  budget_max numeric, profile jsonb DEFAULT '{}'::jsonb, last_agent_reply_at timestamptz, last_seen_at timestamptz);
CREATE TABLE agent.msg_buffer (id bigserial PRIMARY KEY, wa_jid text, customer_id bigint, wa_message_id text, content text,
  received_at timestamptz DEFAULT now(), processed boolean DEFAULT false, claimed_at timestamptz, batch_id uuid);
CREATE TABLE agent.messages (id bigserial PRIMARY KEY, customer_id bigint, wa_message_id text, direction text, msg_type text,
  content text, batch_id uuid, created_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX ON agent.messages (wa_message_id) WHERE wa_message_id IS NOT NULL;
CREATE TABLE agent.sent_artifacts (id bigserial PRIMARY KEY, customer_id bigint, product_id bigint, artifact_type text,
  times_sent int DEFAULT 1, first_sent_at timestamptz DEFAULT now(), last_sent_at timestamptz DEFAULT now(),
  UNIQUE (customer_id, product_id, artifact_type));
CREATE TABLE agent.media_outbox (id bigserial PRIMARY KEY, customer_id bigint, product_id bigint, status text DEFAULT 'queued',
  batch_id uuid, error text);
CREATE TABLE agent.agent_runs (id bigserial PRIMARY KEY, customer_id bigint, batch_id uuid, input_text text, output_text text,
  tools_used jsonb, model text, latency_ms int);

CREATE FUNCTION agent.share(p_cid bigint, p_pid bigint, p_type text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO agent.sent_artifacts (customer_id, product_id, artifact_type) VALUES (p_cid, p_pid, p_type)
  ON CONFLICT (customer_id, product_id, artifact_type)
  DO UPDATE SET times_sent = agent.sent_artifacts.times_sent + 1, last_sent_at = now() $$;
-- product_details: price shared, product in focus
CREATE FUNCTION agent.fn_product_details(p_cid bigint, p_pid bigint) RETURNS void LANGUAGE sql AS $$
  SELECT agent.share(p_cid, p_pid, 'price');
  UPDATE agent.customers SET current_product_id = p_pid WHERE id = p_cid $$;
-- get_product_link: link shared, stage post_link
CREATE FUNCTION agent.fn_get_link(p_cid bigint, p_pid bigint) RETURNS void LANGUAGE sql AS $$
  SELECT agent.share(p_cid, p_pid, 'link');
  UPDATE agent.customers SET stage = 'post_link' WHERE id = p_cid $$;
-- send_product_photos: photos queued with the batch, photos shared
CREATE FUNCTION agent.fn_queue_images(p_cid bigint, p_pid bigint, p_batch uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO agent.media_outbox (customer_id, product_id, batch_id) VALUES (p_cid, p_pid, p_batch), (p_cid, p_pid, p_batch);
  SELECT agent.share(p_cid, p_pid, 'images') $$;
-- update_customer_profile: a question asked, a budget learned
CREATE FUNCTION agent.fn_update_profile(p_cid bigint, p_asked text, p_budget numeric) RETURNS void LANGUAGE sql AS $$
  UPDATE agent.customers c SET budget_max = COALESCE(p_budget, c.budget_max),
    profile = c.profile || jsonb_build_object('asked_questions', COALESCE(c.profile->'asked_questions', '[]'::jsonb) || to_jsonb(p_asked))
  WHERE c.id = p_cid $$;
-- the real fn_log_outbound's effect: the reply in the history, the customer's last reply time
CREATE FUNCTION agent.fn_log_outbound(p_customer_id bigint, p_text text, p_batch uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  INSERT INTO agent.messages (customer_id, direction, msg_type, content, batch_id) VALUES (p_customer_id, 'out', 'text', p_text, p_batch);
  UPDATE agent.customers SET last_agent_reply_at = now() WHERE id = p_customer_id;
END $f$;
`;

let db;
let cid;
const q = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
const buffer = async (text, waId) => (await one(
  'INSERT INTO agent.msg_buffer (wa_jid, customer_id, wa_message_id, content) VALUES ($1, $2, $3, $4) RETURNING id',
  [JID, cid, waId || 'wa-' + Math.random(), text])).id;
const claim = (myId, client = db) => client.query(
  'SELECT * FROM agent.fn_claim_turn($1, $2::bigint, gen_random_uuid())', [JID, myId]).then((r) => r.rows[0]);

test.before(async () => {
  db = new pg.Client({ connectionString: DB });
  await db.connect();
  await db.query(SCHEMA);
  await db.query(fs.readFileSync(path.join(here, '..', 'agent-v4.sql'), 'utf8'));
  // running it again changes nothing
  await db.query(fs.readFileSync(path.join(here, '..', 'agent-v4.sql'), 'utf8'));
});
test.after(async () => {
  await db.query('DROP SCHEMA IF EXISTS agent CASCADE');
  await db.end();
});
test.beforeEach(async () => {
  await db.query('TRUNCATE agent.customers, agent.msg_buffer, agent.messages, agent.sent_artifacts, agent.media_outbox, agent.agent_runs, agent.turns RESTART IDENTITY');
  cid = (await one(`INSERT INTO agent.customers (wa_jid, stage, profile) VALUES ($1, 'discovering', '{"asked_questions":["budget"],"facts":{"city":"Giza"}}') RETURNING id`, [JID])).id;
});

test('a burst is claimed once, by its newest message', async () => {
  const a = await buffer('عايز لابتوب');
  const b = await buffer('في حدود 30 ألف');
  assert.equal((await claim(a)).status, 'later', 'the older message leaves it to the newer one');
  const r = await claim(b);
  assert.equal(r.status, 'claimed');
  assert.equal(r.claimed_count, 2);
  assert.equal(r.merged_text, 'عايز لابتوب\nفي حدود 30 ألف');
  assert.equal(Number(r.customer_id), Number(cid));
  assert.equal(Number(r.max_buffer_id), Number(b));
  const ins = await q("SELECT content FROM agent.messages WHERE direction = 'in' ORDER BY id");
  assert.deepEqual(ins.map((x) => x.content), ['عايز لابتوب', 'في حدود 30 ألف']);
  const turn = await one('SELECT * FROM agent.turns');
  assert.equal(turn.batch_id, r.batch_id);
  assert.deepEqual(turn.snapshot.customer, { stage: 'discovering', current_product_id: null, asked_questions: ['budget'] });
  assert.equal((await claim(b)).status, 'busy', 'a second claim waits for the reply in progress');
});

test('a message that arrives while the reply is written: drop, restore, then one reply for all', async () => {
  // earlier: the customer already saw the price of product 5 once
  await db.query("SELECT agent.share($1, 5, 'price')", [cid]);
  await db.query("UPDATE agent.sent_artifacts SET last_sent_at = '2026-12-01T10:00:00Z'");
  const first = await claim(await buffer('عايز لابتوب'));
  const batch = first.batch_id;
  // the reply in progress uses its tools
  await db.query('SELECT agent.fn_product_details($1, 5)', [cid]);
  await db.query('SELECT agent.fn_product_details($1, 11)', [cid]);
  await db.query('SELECT agent.fn_get_link($1, 11)', [cid]);
  await db.query('SELECT agent.fn_queue_images($1, 11, $2)', [cid, batch]);
  await db.query("SELECT agent.fn_update_profile($1, 'use_case', 30000)", [cid]);
  assert.equal((await one('SELECT agent.fn_turn_superseded($1, $2) AS v', [JID, first.max_buffer_id])).v, false);

  const late = await buffer('ولا أحسن حاجة للجيمنج؟');
  assert.equal((await one('SELECT agent.fn_turn_superseded($1, $2) AS v', [JID, first.max_buffer_id])).v, true);
  assert.equal((await claim(late)).status, 'busy', 'the new message waits while the old reply is still out there');

  const dropped = (await one('SELECT agent.fn_drop_turn($1, $2) AS r', [JID, batch])).r;
  assert.deepEqual(dropped, { dropped: true, photos_cancelled: 2, restored: true });
  // nothing the customer never saw counts as shared
  const arts = await q('SELECT product_id, artifact_type, times_sent, last_sent_at FROM agent.sent_artifacts ORDER BY product_id, artifact_type');
  assert.equal(arts.length, 1);
  assert.equal(Number(arts[0].product_id), 5);
  assert.equal(arts[0].times_sent, 1);
  assert.equal(arts[0].last_sent_at.toISOString(), '2026-12-01T10:00:00.000Z');
  const c = await one('SELECT stage, current_product_id, budget_max, profile FROM agent.customers');
  assert.equal(c.stage, 'discovering');
  assert.equal(c.current_product_id, null);
  assert.deepEqual(c.profile.asked_questions, ['budget']);
  assert.deepEqual(c.profile.facts, { city: 'Giza' }, 'what the customer told us is kept');
  assert.equal(Number(c.budget_max), 30000, 'what the customer told us is kept');
  const photos = await q('SELECT status, error FROM agent.media_outbox');
  assert.ok(photos.every((p) => p.status === 'failed' && /dropped/.test(p.error)));
  assert.equal((await q('SELECT 1 FROM agent.turns')).length, 0);

  // the waiting message now claims, and its reply answers both
  const next = await claim(late);
  assert.equal(next.status, 'claimed');
  assert.equal(next.merged_text, 'ولا أحسن حاجة للجيمنج؟');
  const history = await q("SELECT content FROM agent.messages WHERE direction = 'in' ORDER BY id");
  assert.deepEqual(history.map((x) => x.content), ['عايز لابتوب', 'ولا أحسن حاجة للجيمنج؟'], 'the first message is in the history, unanswered');
});

test('the reply is saved and the turn closes in one statement (the old query skipped the save)', async () => {
  const t = await claim(await buffer('السلام عليكم'));
  const payload = JSON.stringify({
    customer_id: t.customer_id, wa_jid: JID, full_text: 'وعليكم السلام، معاك زياد من 2B', batch_id: t.batch_id,
    input_text: 'السلام عليكم', tools_used: ['find_products'], model: 'gpt-6-luna', latency_ms: 4200,
  });
  // the query V3 had: its WITH part is never read, so Postgres never ran fn_log_outbound
  const old = `WITH logged AS (SELECT agent.fn_log_outbound(($1::jsonb->>'customer_id')::bigint, $1::jsonb->>'full_text', ($1::jsonb->>'batch_id')::uuid))
    INSERT INTO agent.agent_runs (customer_id, output_text) VALUES (($1::jsonb->>'customer_id')::bigint, $1::jsonb->>'full_text') RETURNING id AS run_id`;
  await db.query(old, [payload]);
  assert.equal((await q("SELECT 1 FROM agent.messages WHERE direction = 'out'")).length, 0);

  const r = await one(logOutboundQuery(true), [payload]);
  assert.ok(r.run_id);
  const out = await q("SELECT content, batch_id FROM agent.messages WHERE direction = 'out'");
  assert.deepEqual(out, [{ content: 'وعليكم السلام، معاك زياد من 2B', batch_id: t.batch_id }]);
  const run = await one('SELECT * FROM agent.agent_runs WHERE id = $1', [r.run_id]);
  assert.deepEqual(run.tools_used, ['find_products']);
  assert.equal(run.latency_ms, 4200);
  assert.equal(run.model, 'gpt-6-luna');
  assert.ok((await one('SELECT last_agent_reply_at FROM agent.customers')).last_agent_reply_at);
  assert.equal((await q('SELECT 1 FROM agent.turns')).length, 0, 'the turn is closed');

  // the Meta version saves the reply too, without a turn
  const r2 = await one(logOutboundQuery(false), [payload]);
  assert.ok(r2.run_id);
  assert.equal((await q("SELECT 1 FROM agent.messages WHERE direction = 'out'")).length, 2);
});

test('nothing left to answer: empty; a stale turn does not block the customer', async () => {
  const id = await buffer('hi');
  const t = await claim(id);
  assert.equal(t.status, 'claimed');
  assert.equal(await one('SELECT agent.fn_finish_turn($1, gen_random_uuid()) AS v', [JID]).then((x) => x.v), false, 'another batch cannot close it');
  assert.equal(await one('SELECT agent.fn_finish_turn($1, $2) AS v', [JID, t.batch_id]).then((x) => x.v), true);
  assert.equal((await claim(id)).status, 'empty');

  // a turn whose execution died: after the timeout the next message goes ahead
  const t2 = await claim(await buffer('تاني'));
  assert.equal(t2.status, 'claimed');
  const id3 = await buffer('حد هنا؟');
  assert.equal((await claim(id3)).status, 'busy');
  await db.query("UPDATE agent.turns SET seen_at = now() - interval '151 seconds'");
  const t3 = await claim(id3);
  assert.equal(t3.status, 'claimed');
  assert.equal(t3.merged_text, 'حد هنا؟');
  // the dead turn's late drop does not touch the new turn
  const late = (await one('SELECT agent.fn_drop_turn($1, $2) AS r', [JID, t2.batch_id])).r;
  assert.equal(late.restored, false);
  assert.equal((await one('SELECT batch_id FROM agent.turns')).batch_id, t3.batch_id);
});

test('a live turn checks in, so it is not taken for dead', async () => {
  const t = await claim(await buffer('hi'));
  await db.query("UPDATE agent.turns SET seen_at = now() - interval '140 seconds'");
  await db.query('SELECT agent.fn_turn_superseded($1, $2)', [JID, t.max_buffer_id]);
  const age = await one("SELECT extract(epoch FROM now() - seen_at) AS s FROM agent.turns");
  assert.ok(Number(age.s) < 5);
});

test('two claims at the same moment: exactly one reply', async () => {
  const id = await buffer('hi');
  const c1 = new pg.Client({ connectionString: DB });
  const c2 = new pg.Client({ connectionString: DB });
  await Promise.all([c1.connect(), c2.connect()]);
  try {
    const rs = await Promise.all([claim(id, c1), claim(id, c2)]);
    const statuses = rs.map((r) => r.status).sort();
    assert.deepEqual(statuses, ['busy', 'claimed']);
  } finally {
    await Promise.all([c1.end(), c2.end()]);
  }
});
