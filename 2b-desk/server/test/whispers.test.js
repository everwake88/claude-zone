// Whispers: private staff messages, and the supervisor's switch for whispers
// between agents.
import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/index.js';
import { createApi } from '../src/api.js';
import { createWhispers, AGENT_WHISPERS_OFF, MAX_WHISPER } from '../src/whispers.js';
import { setup, teardown, sharedDb, fakeClock } from './helpers.js';
import { hashPassword } from '../src/auth.js';

after(teardown);

async function world(opts) {
  const t = await setup(opts);
  const api = createApi({ db: t.db, desk: t.desk, settings: t.settings, clock: t.clock, config: {}, hub: t.hub });
  const w = createWhispers({ db: t.db, hub: t.hub, settings: t.settings, clock: t.clock, canView: api.canView });
  return { ...t, w };
}

const pushed = (hub, userId, type) =>
  hub.sent.filter((s) => s.kind === 'toUser' && s.userId === userId && s.payload.t === type).map((s) => s.payload);

const rejects = async (p, status, re) => {
  await assert.rejects(p, (err) => {
    assert.equal(err.status, status);
    if (re) assert.match(err.message, re);
    return true;
  });
};

describe('whispers', () => {
  test('an agent and a supervisor whisper both ways; unread counts and “Seen”', async () => {
    const { w, agent, hub } = await world();
    const ali = await agent('Ali');
    const sara = await agent('Sara', { role: 'supervisor', ready: false });

    const { whisper } = await w.send(ali, { to: sara.user.id, text: '  Can you check chat 12?  ' });
    assert.equal(whisper.body, 'Can you check chat 12?');
    assert.equal(whisper.from_name, 'Ali');
    assert.equal(whisper.about, null);
    // live to Sara, and to Ali's other tabs
    assert.equal(pushed(hub, sara.user.id, 'whisper').length, 1);
    assert.equal(pushed(hub, ali.user.id, 'whisper').length, 1);

    let list = await w.list(sara);
    assert.equal(list.threads.length, 1);
    assert.equal(list.threads[0].user_id, ali.user.id);
    assert.equal(list.threads[0].unread, 1);
    assert.equal(list.threads[0].can_send, true);

    await w.send(sara, { to: ali.user.id, text: 'On it.' });
    const th = await w.thread(ali, sara.user.id);
    assert.deepEqual(th.whispers.map((x) => x.body), ['Can you check chat 12?', 'On it.']);
    assert.equal(th.with.full_name, 'Sara');
    assert.equal(th.can_send, true);

    hub.clear();
    const r = await w.markRead(sara, ali.user.id);
    assert.equal(r.marked, 1);
    const [seen] = pushed(hub, ali.user.id, 'whisper_read');
    assert.equal(seen.reader, sara.user.id);
    assert.equal(seen.writer, ali.user.id);
    assert.equal(seen.upto, whisper.id);
    assert.equal(pushed(hub, sara.user.id, 'whisper_read').length, 1);
    list = await w.list(sara);
    assert.equal(list.threads[0].unread, 0);
    // nothing new to mark: nobody is told again
    hub.clear();
    assert.equal((await w.markRead(sara, ali.user.id)).marked, 0);
    assert.equal(hub.sent.length, 0);
  });

  test('agents whisper to each other only while a supervisor allows it', async () => {
    const { w, agent, hub, db } = await world();
    const ali = await agent('Ali');
    const mona = await agent('Mona');
    const sara = await agent('Sara', { role: 'supervisor', ready: false });

    await w.send(ali, { to: mona.user.id, text: 'Do we have the 16GB one?' });

    // an agent cannot switch it
    await rejects(w.setAgentWhispers(ali, false), 403);

    hub.clear();
    const res = await w.setAgentWhispers(sara, false);
    assert.equal(res.settings.agent_whispers, false);
    const all = hub.sent.filter((s) => s.kind === 'toAll');
    assert.equal(all.length, 1);
    assert.equal(all[0].payload.t, 'settings');
    assert.equal(all[0].payload.settings.agent_whispers, false);
    assert.deepEqual(
      { key: all[0].payload.changed.key, on: all[0].payload.changed.on, by: all[0].payload.changed.by },
      { key: 'agent_whispers', on: false, by: 'Sara' },
    );
    const ev = await db.one(`SELECT actor_id, data FROM desk.events WHERE type = 'whispers_switched'`);
    assert.equal(ev.actor_id, sara.user.id);
    assert.deepEqual(ev.data, { agent_whispers: false });

    // switching to what it already is: no broadcast, no extra event
    hub.clear();
    await w.setAgentWhispers(sara, false);
    assert.equal(hub.sent.filter((s) => s.kind === 'toAll').length, 0);

    await rejects(w.send(mona, { to: ali.user.id, text: 'yes' }), 403, /switched off/);
    // the old thread stays readable, marked as closed for sending
    const th = await w.thread(mona, ali.user.id);
    assert.equal(th.whispers.length, 1);
    assert.equal(th.can_send, false);
    assert.equal(th.blocked, AGENT_WHISPERS_OFF);
    assert.equal((await w.list(mona)).threads[0].can_send, false);
    assert.equal((await w.list(mona)).agent_whispers, false);

    // supervisors are always reachable, both ways
    await w.send(mona, { to: sara.user.id, text: 'Ali needs the 16GB stock' });
    await w.send(sara, { to: mona.user.id, text: 'Checking' });

    await w.setAgentWhispers(sara, true);
    await w.send(mona, { to: ali.user.id, text: 'yes, 3 left' });
    assert.equal((await w.thread(ali, mona.user.id)).whispers.length, 2);
  });

  test('an admin can switch it too', async () => {
    const { w, agent, settings } = await world();
    const boss = await agent('Boss', { role: 'admin', ready: false });
    await w.setAgentWhispers(boss, false);
    assert.equal((await settings.get(undefined, { fresh: true })).agent_whispers, false);
    await rejects(w.setAgentWhispers(boss, 'off'), 400);
  });

  test('bad whispers are refused with a clear reason', async () => {
    const { w, agent, db } = await world();
    const ali = await agent('Ali');
    const mona = await agent('Mona');

    await rejects(w.send(ali, { to: ali.user.id, text: 'hi' }), 400, /yourself/);
    await rejects(w.send(ali, { to: mona.user.id, text: '   ' }), 400, /Write something/);
    await rejects(w.send(ali, { to: 99999, text: 'hi' }), 404);
    await rejects(w.send(ali, { text: 'hi' }), 400, /Choose who/);
    await rejects(w.thread(ali, 99999), 404);

    const long = 'x'.repeat(MAX_WHISPER + 50);
    const { whisper } = await w.send(ali, { to: mona.user.id, text: long });
    assert.equal(whisper.body.length, MAX_WHISPER);

    await db.q('UPDATE desk.users SET is_active = false WHERE id = $1', [mona.user.id]);
    await rejects(w.send(ali, { to: mona.user.id, text: 'hi' }), 403, /no longer on the team/);
    assert.equal((await w.thread(ali, mona.user.id)).can_send, false);
  });

  test('a whisper can point at a chat the sender can open', async () => {
    const { w, agent, handoff } = await world();
    const ali = await agent('Ali');
    const sara = await agent('Sara', { role: 'supervisor', ready: false });
    const { conversation_id: convId } = await handoff({ customer_name: 'Omar' });
    const mona = await agent('Mona', { ready: false });

    const { whisper } = await w.send(ali, { to: sara.user.id, text: 'Angry customer', conversation_id: convId });
    assert.equal(whisper.conversation_id, convId);
    assert.equal(whisper.about.customer_name, 'Omar');
    assert.equal(whisper.about.channel, 'whatsapp');

    // Mona does not hold that chat
    await rejects(w.send(mona, { to: sara.user.id, text: 'hm', conversation_id: convId }), 403, /chat you can open/);
    await rejects(w.send(ali, { to: sara.user.id, text: 'hm', conversation_id: 999999 }), 404);
    // a supervisor can point at any chat
    const back = await w.send(sara, { to: mona.user.id, text: 'Please help Ali with this one', conversation_id: convId });
    assert.equal(back.whisper.about.id, convId);
  });

  test('long threads come a page at a time', async () => {
    const { w, agent } = await world();
    const ali = await agent('Ali');
    const sara = await agent('Sara', { role: 'supervisor', ready: false });
    for (let i = 1; i <= 105; i++) await w.send(i % 2 ? ali : sara, { to: i % 2 ? sara.user.id : ali.user.id, text: `m${i}` });

    const first = await w.thread(ali, sara.user.id);
    assert.equal(first.whispers.length, 100);
    assert.equal(first.older, true);
    assert.equal(first.whispers.at(-1).body, 'm105');
    assert.equal(first.whispers[0].body, 'm6');
    const rest = await w.thread(ali, sara.user.id, first.whispers[0].id);
    assert.deepEqual(rest.whispers.map((x) => x.body), ['m1', 'm2', 'm3', 'm4', 'm5']);
    assert.equal(rest.older, false);
    await rejects(w.thread(ali, sara.user.id, 'abc'), 400);
  });
});

describe('whispers over HTTP', () => {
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
        ingestSecret: 's',
        n8nSendUrl: '',
        bootstrapAdmin: { username: 'boss', password: 'boss-password-1', fullName: 'Boss', employeeId: '2B-000' },
        corsOrigins: [],
      },
    });
    const hash = await hashPassword('agent-password-1');
    for (const [emp, user, name, role] of [
      ['2B-101', 'ali', 'Ali', 'agent'],
      ['2B-102', 'mona', 'Mona', 'agent'],
      ['2B-103', 'sara', 'Sara', 'supervisor'],
    ]) {
      await db.q(
        `INSERT INTO desk.users (employee_id, username, full_name, role, password_hash) VALUES ($1, $2, $3, $4, $5)`,
        [emp, user, name, role, hash],
      );
    }
    base = `http://127.0.0.1:${await app.listen(0)}`;
  });

  after(async () => {
    await app?.close();
  });

  async function call(method, path, { token, body } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json() };
  }
  const login = async (username) =>
    (await call('POST', '/api/auth/login', { body: { username, password: 'agent-password-1' } })).data;

  test('send, read, and the switch, with the right people allowed', async () => {
    const ali = await login('ali');
    const mona = await login('mona');
    const sara = await login('sara');
    assert.ok(ali.token && mona.token && sara.token);

    assert.equal((await call('GET', '/api/whispers')).status, 401);
    assert.equal((await call('GET', '/api/settings', { token: ali.token })).data.settings.agent_whispers, true);

    const sent = await call('POST', '/api/whispers', { token: ali.token, body: { to: mona.user.id, text: 'hi Mona' } });
    assert.equal(sent.status, 200);
    assert.equal(sent.data.whisper.body, 'hi Mona');

    const list = await call('GET', '/api/whispers', { token: mona.token });
    assert.equal(list.data.threads[0].unread, 1);
    assert.equal((await call('POST', `/api/whispers/${ali.user.id}/read`, { token: mona.token })).data.marked, 1);

    assert.equal((await call('PUT', '/api/whispers/agents', { token: ali.token, body: { on: false } })).status, 403);
    const off = await call('PUT', '/api/whispers/agents', { token: sara.token, body: { on: false } });
    assert.equal(off.status, 200);
    assert.equal(off.data.settings.agent_whispers, false);
    assert.equal((await call('GET', '/api/me', { token: ali.token })).data.settings.agent_whispers, false);

    const blocked = await call('POST', '/api/whispers', { token: mona.token, body: { to: ali.user.id, text: 'hey' } });
    assert.equal(blocked.status, 403);
    assert.match(blocked.data.error, /switched off/);
    const toLead = await call('POST', '/api/whispers', { token: mona.token, body: { to: sara.user.id, text: 'help' } });
    assert.equal(toLead.status, 200);

    const th = await call('GET', `/api/whispers/${ali.user.id}`, { token: mona.token });
    assert.equal(th.status, 200);
    assert.equal(th.data.whispers.length, 1);
    assert.equal(th.data.can_send, false);
    assert.equal((await call('GET', '/api/whispers/abc', { token: mona.token })).status, 404);
  });
});
