// The AI reply limit: after N AI replies the desk hands the customer to the team itself.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, MIN } from './helpers.js';
import { cleanHandover } from '../src/settings.js';

after(teardown);
const settle = () => new Promise((r) => setTimeout(r, 40)); // the note to the customer leaves after the answer to n8n

let execId = 1000;
async function aiReplies(t, n, { channel = 'whatsapp', external_id = '201000000001@s.whatsapp.net', customer_ref = '77', minutesAgo = 30, outcome = 'sent' } = {}) {
  const at = t.clock.now().getTime();
  for (let i = 0; i < n; i++) {
    const started = new Date(at - (minutesAgo - i) * MIN);
    await t.db.q(
      `INSERT INTO desk.ai_runs (execution_id, workflow_id, agent, channel, external_id, customer_ref, started_at,
                                 finished_at, outcome, incoming_text, reply_text)
       VALUES ($1, 'wf', $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [execId++, channel === 'whatsapp' ? 'whatsapp' : 'meta', channel, external_id, customer_ref, started,
        new Date(started.getTime() + 20_000), outcome, `question ${i + 1}`, `answer ${i + 1}`],
    );
  }
}

const msg = (text, extra = {}) => ({
  channel: 'whatsapp', external_id: '201000000001@s.whatsapp.net', customer_ref: '77', customer_name: 'Mona',
  text, external_message_id: `wamid.${Math.random()}`, ...extra,
});

test('below the limit the AI keeps the customer', async () => {
  const t = await setup();
  await t.agent('Sara');
  await aiReplies(t, 9);
  const res = await t.desk.ingestMessage(msg('one more question'));
  assert.equal(res.human_active, false);
  assert.equal((await t.db.one('SELECT count(*)::int AS n FROM desk.conversations')).n, 0);
});

test('at the limit the desk opens the chat with the AI history, tells the customer, and the AI goes quiet', async () => {
  const t = await setup();
  const sara = await t.agent('Sara');
  await aiReplies(t, 10);
  const res = await t.desk.ingestMessage(msg('and the warranty?'));
  assert.equal(res.human_active, true);
  assert.equal(res.handed_over, 'reply_limit');
  assert.equal(res.ai_replies, 10);
  assert.equal(res.note, undefined, 'n8n gets no internal objects');
  const c = await t.conv(res.conversation_id);
  assert.equal(c.status, 'assigned');
  assert.equal(c.assigned_to, sara.user.id);
  const msgs = await t.db.q('SELECT sender, body, delivery FROM desk.messages WHERE conversation_id = $1 ORDER BY created_at, id', [c.id]);
  assert.equal(msgs.length, 22);
  assert.deepEqual(msgs.slice(0, 2).map((m) => [m.sender, m.body]), [['customer', 'question 1'], ['ai', 'answer 1']]);
  assert.deepEqual([msgs[20].sender, msgs[20].body], ['customer', 'and the warranty?']);
  assert.equal(msgs[21].sender, 'ai');
  assert.match(msgs[21].body, /دلوقتي/, 'somebody is Ready: "a colleague is with you now"');

  await settle();
  assert.equal(t.outbound.sent.length, 1, 'the note went to the customer through n8n');
  assert.equal(t.outbound.sent[0].text, msgs[21].body);
  const note = await t.db.one(`SELECT delivery FROM desk.messages WHERE conversation_id = $1 AND sender = 'ai' ORDER BY id DESC LIMIT 1`, [c.id]);
  assert.equal(note.delivery, 'sent');
  const fresh = await t.conv(c.id);
  assert.ok(fresh.waiting_since, 'the note is not a human reply: the customer is still waiting');
  assert.equal(fresh.first_reply_at, null);

  const next = await t.desk.ingestMessage(msg('hello?'));
  assert.equal(next.human_active, true);
  assert.equal(next.conversation_id, c.id);
  assert.equal(next.handed_over, undefined);
});

test('nobody Ready: "handover" queues the chat with the working-hours note; "keep_ai" lets the AI go on', async () => {
  const t = await setup();
  await aiReplies(t, 12);
  await t.settings.updateDev({ ai_handover: { when_nobody_ready: 'keep_ai' } });
  const kept = await t.desk.ingestMessage(msg('still there?'));
  assert.equal(kept.human_active, false, 'keep_ai: nobody Ready, the AI answers');

  await t.settings.updateDev({ ai_handover: { when_nobody_ready: 'handover' } });
  const res = await t.desk.ingestMessage(msg('still there??'));
  assert.equal(res.human_active, true);
  const c = await t.conv(res.conversation_id);
  assert.equal(c.status, 'queued');
  const note = await t.db.one(`SELECT body FROM desk.messages WHERE conversation_id = $1 AND sender = 'ai' ORDER BY id DESC LIMIT 1`, [c.id]);
  assert.match(note.body, /مواعيد العمل/);
  await settle();
});

test('keep_ai hands over as soon as somebody is Ready', async () => {
  const t = await setup();
  await t.settings.updateDev({ ai_handover: { when_nobody_ready: 'keep_ai' } });
  await aiReplies(t, 10);
  assert.equal((await t.desk.ingestMessage(msg('a'))).human_active, false);
  await t.agent('Omar');
  const res = await t.desk.ingestMessage(msg('b'));
  assert.equal(res.handed_over, 'reply_limit');
  await settle();
});

test('only sent replies count, only within the window, and only since a human last resolved a chat', async () => {
  const t = await setup();
  const sara = await t.agent('Sara');
  await aiReplies(t, 6, { outcome: 'dropped' });
  await aiReplies(t, 6, { minutesAgo: 60 * 30 }); // 30 hours ago: outside the 24-hour window
  await aiReplies(t, 9);
  assert.equal((await t.desk.ingestMessage(msg('x'))).human_active, false);

  await aiReplies(t, 1, { minutesAgo: 1 });
  const res = await t.desk.ingestMessage(msg('y'));
  assert.equal(res.handed_over, 'reply_limit');
  await t.desk.sendReply(sara, res.conversation_id, 'أهلاً بحضرتك');
  await settle();
  await t.desk.close(sara, res.conversation_id);

  // A new AI conversation starts counting from zero after the resolve.
  t.clock.advance(MIN);
  await aiReplies(t, 3, { minutesAgo: 0.5 });
  assert.equal((await t.desk.ingestMessage(msg('back again'))).human_active, false);
  await settle();
});

test('the same person through a comment id is counted by customer number; comments never trigger it', async () => {
  const t = await setup();
  await t.agent('Sara');
  await aiReplies(t, 10, { channel: 'messenger', external_id: 'COMMENTER-1', customer_ref: '501' });
  const comment = await t.desk.ingestMessage({ channel: 'messenger', external_id: 'PSID-9', customer_ref: '501', text: 'price?', kind: 'comment' });
  assert.equal(comment.human_active, false);
  const dm = await t.desk.ingestMessage({ channel: 'messenger', external_id: 'PSID-9', customer_ref: '501', text: 'price?' });
  assert.equal(dm.handed_over, 'reply_limit');
  await settle();
});

test('limit 0 switches it off; settings are checked', async () => {
  const t = await setup();
  await t.agent('Sara');
  await t.settings.updateDev({ ai_handover: { reply_limit: 0 } });
  await aiReplies(t, 40);
  assert.equal((await t.desk.ingestMessage(msg('z'))).human_active, false);
  assert.throws(() => cleanHandover({ reply_limit: -1 }), /0 \(no limit\) to 200/);
  assert.throws(() => cleanHandover({ when_nobody_ready: 'maybe' }), /handover/);
  assert.throws(() => cleanHandover({ note_ready: '   ' }), /cannot be empty/);
  const s = await t.settings.get(undefined, { fresh: true });
  assert.equal(s.ai_handover.reply_limit, 0);
  assert.equal(s.ai_handover.when_nobody_ready, 'handover', 'untouched values keep their defaults');
});
