// The developer account, one-time passwords, the account history, the key that
// unlocks one-time passwords, forgotten passwords and working hours.
import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createServer } from '../src/index.js';
import { sharedDb, teardown, fakeClock } from './helpers.js';
import { hashPassword } from '../src/auth.js';
import {
  normalizeShift, isOffHours, newDeveloperKey, relockDeveloperKey, checkDeveloperKey, seal, unseal,
} from '../src/accounts.js';

const KEY = '1234 5678 9012 3456';
const KEY2 = '6543210987654321';

describe('accounts helpers', () => {
  test('working hours: days off, overnight shifts, and "not set"', () => {
    const tz = 'Africa/Cairo';
    const day = normalizeShift({ days: { Saturday: ['09:00', '17:00'] } });
    assert.deepEqual(day, { days: { sat: ['09:00', '17:00'] } });
    assert.equal(isOffHours(day, '2026-12-12T10:00:00Z', tz), false, 'Sat 12:00 is inside');
    assert.equal(isOffHours(day, '2026-12-12T20:00:00Z', tz), true, 'Sat 22:00 is outside');
    assert.equal(isOffHours(day, '2026-12-13T10:00:00Z', tz), true, 'Sunday is a day off');
    const night = normalizeShift({ sat: { from: '21:00', to: '05:00' } });
    assert.equal(isOffHours(night, '2026-12-12T20:00:00Z', tz), false, 'Sat 22:00, the night shift has started');
    assert.equal(isOffHours(night, '2026-12-13T01:00:00Z', tz), false, 'Sun 03:00 is still Saturday night');
    assert.equal(isOffHours(night, '2026-12-13T04:00:00Z', tz), true, 'Sun 06:00 is after it');
    assert.equal(isOffHours(null, '2026-12-12T20:00:00Z', tz), null);
    assert.equal(normalizeShift({ days: {} }), null);
    assert.throws(() => normalizeShift({ sat: ['9am', '5pm'] }), /09:00/);
    assert.throws(() => normalizeShift({ someday: ['09:00', '17:00'] }), /not a day/);
  });

  test('the developer key seals, unlocks, and can be changed without losing anything', async () => {
    const row = await newDeveloperKey('1234567890123456');
    assert.ok(!JSON.stringify(row).includes('1234567890123456'), 'the code itself is not stored');
    const sealed = seal(row.public_key, 'mint-cobalt-4827');
    assert.ok(!sealed.includes('mint'));
    assert.equal(await unseal(row, '1234567890123456', sealed), 'mint-cobalt-4827');
    await assert.rejects(() => unseal(row, '0000000000000000', sealed));
    const moved = await relockDeveloperKey(row, '1234567890123456', '9999888877776666');
    assert.equal(await checkDeveloperKey(moved, '9999888877776666'), true);
    assert.equal(await checkDeveloperKey(moved, '1234567890123456'), false);
    assert.equal(await unseal(moved, '9999888877776666', sealed), 'mint-cobalt-4827', 'old secrets stay readable');
  });
});

describe('over HTTP', () => {
  let app;
  let base;
  let db;
  const clock = fakeClock('2026-12-12T10:00:00Z'); // Saturday 12:00 in Cairo
  const ids = {};

  before(async () => {
    db = await sharedDb();
    await db.q('DROP SCHEMA IF EXISTS desk CASCADE');
    app = await createServer({
      db,
      clock,
      log: { info() {}, warn() {}, error: console.error },
      config: {
        ingestSecret: 's',
        n8nSendUrl: '',
        bootstrapAdmin: { username: 'boss', password: 'boss-password-1', fullName: 'Boss', employeeId: '2B-000' },
        corsOrigins: [],
      },
    });
    const hash = await hashPassword('old-password-1');
    for (const [emp, user, name, role] of [
      ['EW-1', 'abdel_admin', 'Abdelrhman Basem', 'admin'],
      ['2B-200', 'sup', 'Sup Visor', 'supervisor'],
      ['2B-201', 'ali', 'Ali', 'agent'],
    ]) {
      const r = await db.one(
        `INSERT INTO desk.users (employee_id, username, full_name, role, password_hash) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [emp, user, name, role, hash],
      );
      ids[user] = r.id;
    }
    ids.boss = (await db.one(`SELECT id FROM desk.users WHERE username = 'boss'`)).id;
    base = `http://127.0.0.1:${await app.listen(0)}`;
  });

  after(async () => {
    await app?.close();
    await teardown();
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
  const login = async (username, password = 'old-password-1') =>
    (await call('POST', '/api/auth/login', { body: { username, password } })).data;
  const tokens = {};

  function socket(token) {
    return new Promise((resolve) => {
      const ws = new WebSocket(base.replace('http', 'ws') + '/ws');
      const got = [];
      ws.on('message', (raw) => {
        got.push(JSON.parse(String(raw)));
        if (got.at(-1).t === 'hello' || got.at(-1).t === 'bye') resolve({ ws, got });
      });
      ws.on('open', () => ws.send(JSON.stringify({ t: 'auth', token })));
    });
  }

  test('DEVELOPER_USERNAMES turns abdel_admin into the developer, who leaves the team', async () => {
    tokens.abdel = (await login('abdel_admin')).token;
    await call('POST', '/api/me/status', { token: tokens.abdel, body: { status: 'ready' } });
    const res = await app.desk.setDevelopers(['abdel_admin']);
    assert.deepEqual(res.promoted, ['abdel_admin']);
    const st = await db.one('SELECT status FROM desk.agent_state WHERE user_id = $1', [ids.abdel_admin]);
    assert.equal(st.status, 'offline', 'no status any more');
    assert.deepEqual((await app.desk.setDevelopers(['abdel_admin'])).promoted, [], 'running it again changes nothing');
    const me = await call('GET', '/api/me', { token: tokens.abdel });
    assert.equal(me.data.user.role, 'developer');
    assert.equal(me.data.can_see_ai_costs, true, 'the developer sees AI costs');
  });

  test('nobody on the team can see or touch the developer', async () => {
    tokens.boss = (await login('boss', 'boss-password-1')).token;
    tokens.ali = (await login('ali')).token;
    const team = await call('GET', '/api/team', { token: tokens.boss });
    assert.ok(!team.data.team.some((u) => u.id === ids.abdel_admin), 'not on the team');
    const users = await call('GET', '/api/users', { token: tokens.boss });
    assert.ok(!users.data.users.some((u) => u.id === ids.abdel_admin), 'not in the people list');
    const board = await call('GET', '/api/board', { token: tokens.boss });
    assert.ok(!board.data.team.some((u) => u.id === ids.abdel_admin));
    const report = await call('GET', '/api/reports/day', { token: tokens.boss });
    assert.ok(!JSON.stringify(report.data).includes('Abdelrhman'), 'not in the reports');
    const edit = await call('PATCH', `/api/users/${ids.abdel_admin}`, { token: tokens.boss, body: { is_active: false } });
    assert.equal(edit.status, 404, 'an admin cannot switch it off — it does not exist for them');
    const reset = await call('PATCH', `/api/users/${ids.abdel_admin}`, { token: tokens.boss, body: { reset_password: true } });
    assert.equal(reset.status, 404);
    const whisper = await call('POST', '/api/whispers', { token: tokens.ali, body: { to: ids.abdel_admin, text: 'hi' } });
    assert.equal(whisper.status, 403);
    const dev = await call('GET', '/api/dev/accounts', { token: tokens.boss });
    assert.equal(dev.status, 404, 'the developer pages do not exist for an admin');

    // The developer sees everyone, the board and the reports.
    const all = await call('GET', '/api/users', { token: tokens.abdel });
    assert.ok(all.data.users.some((u) => u.id === ids.abdel_admin));
    assert.equal((await call('GET', '/api/board', { token: tokens.abdel })).status, 200);
    assert.equal((await call('GET', '/api/reports/day', { token: tokens.abdel })).status, 200);
  });

  test('only the developer sees and changes the AI reply limit and the QA card', async () => {
    const boss = await call('GET', '/api/dev/ai-settings', { token: tokens.boss });
    assert.equal(boss.status, 404);
    const put = await call('PUT', '/api/dev/ai-settings', { token: tokens.boss, body: { ai_handover: { reply_limit: 3 } } });
    assert.equal(put.status, 404);
    const got = await call('GET', '/api/dev/ai-settings', { token: tokens.abdel });
    assert.equal(got.status, 200);
    assert.equal(got.data.ai_handover.reply_limit, 10);
    assert.equal(got.data.ai_handover.when_nobody_ready, 'handover');
    assert.equal(got.data.qa.per_agent_per_day, 10);
    assert.equal(got.data.qa.criteria.length, 13);
    assert.equal(got.data.qa_status.key_set, false);
    assert.deepEqual(got.data.handed_over, { today: 0, last_30_days: 0 });
    const saved = await call('PUT', '/api/dev/ai-settings', {
      token: tokens.abdel, body: { ai_handover: { reply_limit: 12, when_nobody_ready: 'keep_ai' }, qa: { per_agent_per_day: 5 } },
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.ai_handover.reply_limit, 12);
    assert.equal(saved.data.ai_handover.when_nobody_ready, 'keep_ai');
    assert.equal(saved.data.qa.per_agent_per_day, 5);
    const bad = await call('PUT', '/api/dev/ai-settings', { token: tokens.abdel, body: { ai_handover: { reply_limit: 'ten' } } });
    assert.equal(bad.status, 400);
    const me = await call('GET', '/api/settings', { token: tokens.ali });
    assert.ok(!('ai_handover' in me.data.settings) && !('qa' in me.data.settings), 'the team never receives them');
    await call('PUT', '/api/dev/ai-settings', { token: tokens.abdel, body: { ai_handover: { reply_limit: 10, when_nobody_ready: 'handover' }, qa: { per_agent_per_day: 10 } } });
  });

  test('the developer only watches: no status, no replies, and reading leaves the unread count', async () => {
    const status = await call('POST', '/api/me/status', { token: tokens.abdel, body: { status: 'ready' } });
    assert.equal(status.status, 403);
    await call('POST', '/api/me/status', { token: tokens.ali, body: { status: 'ready' } });
    const s = await socket(tokens.ali);
    const hand = await fetch(base + '/api/ingest/handoff', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-desk-secret': 's' },
      body: JSON.stringify({ channel: 'whatsapp', external_id: '201000000001@s.whatsapp.net', customer_name: 'Mai' }),
    }).then((r) => r.json());
    const conv = hand.conversation_id;
    await fetch(base + '/api/ingest/message', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-desk-secret': 's' },
      body: JSON.stringify({ channel: 'whatsapp', external_id: '201000000001@s.whatsapp.net', text: 'hello?' }),
    });
    const row = await db.one('SELECT assigned_to, unread FROM desk.conversations WHERE id = $1', [conv]);
    assert.equal(row.assigned_to, ids.ali, 'chats never go to the developer');
    assert.equal((await call('GET', `/api/conversations/${conv}`, { token: tokens.abdel })).status, 200, 'can open any chat');
    await call('POST', `/api/conversations/${conv}/read`, { token: tokens.abdel });
    assert.equal((await db.one('SELECT unread FROM desk.conversations WHERE id = $1', [conv])).unread, row.unread);
    const reply = await call('POST', `/api/conversations/${conv}/messages`, { token: tokens.abdel, body: { text: 'hi' } });
    assert.equal(reply.status, 403);
    assert.equal((await call('POST', `/api/conversations/${conv}/close`, { token: tokens.abdel, body: {} })).status, 403);
    assert.equal((await call('POST', `/api/conversations/${conv}/requeue`, { token: tokens.abdel })).status, 403);
    s.ws.close();
  });

  test('one-time passwords: one sign-in, then the person chooses a password nobody can read', async () => {
    const noKey = await call('POST', '/api/users', {
      token: tokens.boss, body: { full_name: 'Early Bird', username: 'early', employee_id: '2B-210' },
    });
    assert.equal(noKey.status, 200);

    // The developer sets the 16-digit key.
    assert.equal((await call('GET', '/api/dev/key', { token: tokens.abdel })).data.set, false);
    const bad = await call('PUT', '/api/dev/key', { token: tokens.abdel, body: { next: '1234' } });
    assert.equal(bad.status, 400);
    const set = await call('PUT', '/api/dev/key', { token: tokens.abdel, body: { next: KEY } });
    assert.equal(set.status, 200);

    // A supervisor creates an agent and cannot choose the password.
    const made = await call('POST', '/api/users', {
      token: tokens.boss,
      body: { full_name: 'Sara Adel', username: 'sara', employee_id: '2B-211', password: 'boss-picked-it' },
    });
    assert.equal(made.status, 200);
    ids.sara = made.data.user.id;
    const temp = made.data.password;
    assert.notEqual(temp, 'boss-picked-it');
    assert.equal(made.data.user.must_change_password, true);

    // The developer sees who made it, and can read the one-time password with the key.
    const hist = await call('GET', `/api/dev/events?type=account_created&user=${ids.sara}`, { token: tokens.abdel });
    const created = hist.data.events[0];
    assert.equal(created.actor_name, 'Boss');
    assert.equal(created.has_secret, true);
    assert.equal(created.secret_enc, undefined, 'the sealed value never leaves the server');
    const early = await call('GET', '/api/dev/events?type=account_created', { token: tokens.abdel });
    assert.equal(early.data.events.find((e) => e.data.username === 'early').has_secret, false, 'made before the key: not kept');
    const wrong = await call('POST', '/api/dev/reveal', { token: tokens.abdel, body: { event_id: created.id, key: KEY2 } });
    assert.equal(wrong.status, 403);
    const shown = await call('POST', '/api/dev/reveal', { token: tokens.abdel, body: { event_id: created.id, key: KEY } });
    assert.equal(shown.data.password, temp);
    const notBoss = await call('POST', '/api/dev/reveal', { token: tokens.boss, body: { event_id: created.id, key: KEY } });
    assert.equal(notBoss.status, 404);

    // Sara signs in once, chooses her password; the one-time password is now dead.
    const first = await login('sara', temp);
    assert.equal(first.must_change_password, true);
    const s = await socket(first.token);
    assert.equal(s.got.at(-1).reason, 'must_change_password', 'no live dashboard before choosing');
    const again = await call('POST', '/api/auth/login', { body: { username: 'sara', password: temp } });
    assert.equal(again.status, 401);
    const chosen = await call('POST', '/api/me/first-password', { token: first.token, body: { next: 'sara-own-pass-1' } });
    assert.equal(chosen.status, 200);
    assert.equal((await call('GET', '/api/conversations?scope=mine', { token: first.token })).status, 200);
    tokens.sara = first.token;

    const types = (await call('GET', `/api/dev/events?user=${ids.sara}`, { token: tokens.abdel })).data.events.map((e) => e.type);
    for (const t of ['account_created', 'secret_revealed', 'temp_password_used', 'login_failed', 'password_set']) {
      assert.ok(types.includes(t), `history has ${t}`);
    }
    const everything = JSON.stringify(await db.q('SELECT * FROM desk.auth_events'));
    assert.ok(!everything.includes('sara-own-pass-1'), 'the password she chose is stored nowhere readable');
    assert.ok(!everything.includes(temp), 'the one-time password is only stored sealed');
    const accounts = (await call('GET', '/api/dev/accounts', { token: tokens.abdel })).data.accounts;
    const sara = accounts.find((a) => a.id === ids.sara);
    assert.equal(sara.created_by.full_name, 'Boss');
    assert.ok(sara.password_set_at);
    assert.ok(sara.temp_used_at);
    assert.equal(sara.password_hash, undefined);

    // Changing the key needs the current one; old one-time passwords stay readable.
    const noCurrent = await call('PUT', '/api/dev/key', { token: tokens.abdel, body: { current: KEY2, next: KEY2 } });
    assert.equal(noCurrent.status, 403);
    const changed = await call('PUT', '/api/dev/key', { token: tokens.abdel, body: { current: KEY, next: KEY2 } });
    assert.equal(changed.status, 200);
    const later = await call('POST', '/api/dev/reveal', { token: tokens.abdel, body: { event_id: created.id, key: KEY2 } });
    assert.equal(later.data.password, temp);
    s.ws.close();
  });

  test('forgot password: a request to the supervisors, a new one-time password, the cycle again', async () => {
    const sent = await call('POST', '/api/auth/forgot', { body: { username: 'sara' } });
    assert.equal(sent.status, 200);
    const ghost = await call('POST', '/api/auth/forgot', { body: { username: 'nobody-here' } });
    assert.equal(ghost.data.message, sent.data.message, 'the same answer for an unknown username');
    await call('POST', '/api/auth/forgot', { body: { username: 'abdel_admin' } });

    const seen = await call('GET', '/api/password-requests', { token: tokens.boss });
    assert.deepEqual(seen.data.requests.map((r) => r.username), ['sara'], "the developer's request is not shown to the team");
    const devSees = await call('GET', '/api/password-requests', { token: tokens.abdel });
    assert.equal(devSees.data.requests.length, 2);

    const issued = await call('POST', `/api/password-requests/${seen.data.requests[0].id}/resolve`, {
      token: tokens.boss, body: { action: 'issue' },
    });
    assert.equal(issued.status, 200);
    assert.ok(issued.data.password);
    assert.equal((await call('GET', '/api/password-requests', { token: tokens.boss })).data.requests.length, 0);
    assert.equal((await call('GET', '/api/me', { token: tokens.sara })).status, 401, 'her old session ended');
    const old = await call('POST', '/api/auth/login', { body: { username: 'sara', password: 'sara-own-pass-1' } });
    assert.equal(old.status, 401, 'her old password no longer works');
    const fresh = await login('sara', issued.data.password);
    assert.equal(fresh.must_change_password, true);
    await call('POST', '/api/me/first-password', { token: fresh.token, body: { next: 'sara-new-pass-2' } });
    tokens.sara = fresh.token;
    const types = (await call('GET', `/api/dev/events?user=${ids.sara}`, { token: tokens.abdel })).data.events.map((e) => e.type);
    assert.ok(types.includes('forgot_requested') && types.includes('password_reset'));
    const devReq = devSees.data.requests.find((r) => r.username === 'abdel_admin');
    const dismissed = await call('POST', `/api/password-requests/${devReq.id}/resolve`, {
      token: tokens.abdel, body: { action: 'dismiss' },
    });
    assert.equal(dismissed.status, 200);
  });

  test('a supervisor resets agents only; the developer suspends and resets anyone', async () => {
    tokens.sup = (await login('sup')).token;
    const supOnAdmin = await call('PATCH', `/api/users/${ids.boss}`, { token: tokens.sup, body: { reset_password: true } });
    assert.equal(supOnAdmin.status, 403);
    const off = await call('PATCH', `/api/users/${ids.boss}`, { token: tokens.abdel, body: { is_active: false } });
    assert.equal(off.status, 200);
    const blocked = await call('POST', '/api/auth/login', { body: { username: 'boss', password: 'boss-password-1' } });
    assert.equal(blocked.status, 403);
    await call('PATCH', `/api/users/${ids.boss}`, { token: tokens.abdel, body: { is_active: true } });
    const reset = await call('PATCH', `/api/users/${ids.boss}`, { token: tokens.abdel, body: { reset_password: true } });
    assert.ok(reset.data.password);
    const self = await call('PATCH', `/api/users/${ids.abdel_admin}`, { token: tokens.abdel, body: { is_active: false } });
    assert.equal(self.status, 400, 'the developer cannot switch off its own account');
    const role = await call('PATCH', `/api/users/${ids.abdel_admin}`, { token: tokens.abdel, body: { role: 'admin' } });
    assert.equal(role.status, 400);
    const types = (await call('GET', `/api/dev/events?user=${ids.boss}`, { token: tokens.abdel })).data.events.map((e) => e.type);
    assert.ok(types.includes('account_suspended') && types.includes('account_restored') && types.includes('password_reset'));
  });

  test('working hours: sign-ins and dashboards opened outside them are flagged', async () => {
    const shift = await call('PUT', `/api/dev/shifts/${ids.ali}`, {
      token: tokens.abdel, body: { shift: { days: { sat: ['09:00', '17:00'] } } },
    });
    assert.deepEqual(shift.data.shift, { days: { sat: ['09:00', '17:00'] } });
    const denied = await call('PUT', `/api/dev/shifts/${ids.ali}`, { token: tokens.sup, body: { shift: null } });
    assert.equal(denied.status, 404);

    await login('ali'); // Saturday 12:00: inside
    clock.set('2026-12-12T20:00:00Z'); // Saturday 22:00 in Cairo: outside
    const late = await login('ali');
    const s = await socket(late.token);
    const sessions = (await call('GET', `/api/dev/sessions?off_hours=1&user=${ids.ali}`, { token: tokens.abdel })).data.sessions;
    assert.equal(sessions.length, 1, 'only the late sign-in');
    assert.equal(sessions[0].off_hours, true);
    assert.equal(sessions[0].off_hours_opens, 1, 'the dashboard opened at night is noted');
    const all = (await call('GET', `/api/dev/sessions?user=${ids.ali}`, { token: tokens.abdel })).data.sessions;
    assert.ok(all.length >= 3, 'every check-in is listed');
    assert.ok(all.some((x) => x.checkout_reason === 'replaced' && x.checked_out_at), 'with when and why it ended');
    const opens = await call('GET', '/api/dev/events?type=dashboard_open&off_hours=1', { token: tokens.abdel });
    assert.equal(opens.data.events[0].user_name, 'Ali');
    s.ws.close();
  });

  test('taking the name out of DEVELOPER_USERNAMES turns the account back into an admin', async () => {
    assert.deepEqual(await app.desk.setDevelopers([]), { promoted: [], demoted: ['abdel_admin'] });
    const row = await db.one('SELECT role FROM desk.users WHERE id = $1', [ids.abdel_admin]);
    assert.equal(row.role, 'admin');
    assert.deepEqual(await app.desk.setDevelopers([]), { promoted: [], demoted: [] }, 'nothing left to change');
  });
});
