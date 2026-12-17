// The AI reply limit: after N AI replies the desk hands the customer to the team itself.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, MIN } from './helpers.js';
import { cleanHandover } from '../src/settings.js';
import { createHandoverNotes, noteFromChat, cleanNote, plainText, chatForNote } from '../src/handover.js';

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

  // The note says what the case is, never that a limit was reached.
  assert.equal(c.category, 'inquiry');
  assert.equal(c.summary, 'آخر طلب من العميل: «and the warranty?»\nقبلها: «question 10» · «question 9» · «question 8»\nآخر رد من المساعد: «answer 10»');
  const opened = await t.db.one(`SELECT data FROM desk.events WHERE conversation_id = $1 AND type = 'opened'`, [c.id]);
  assert.equal(opened.data.summary, c.summary);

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

// ------------------------------------------------------- the AI hand-off note

const fakeSettings = { get: async () => ({ qa: { model: 'gpt-6-luna' } }) };

function fakeOpenAI(answer, calls = []) {
  return async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    if (answer instanceof Error) throw answer;
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({
        model: 'gpt-6-luna',
        output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer) }] }],
        usage: { input_tokens: 900, output_tokens: 120 },
      }),
    };
  };
}

test('the AI sums the chat up in place of the plain note and picks the category', async () => {
  const calls = [];
  const notes = createHandoverNotes({
    settings: fakeSettings, config: { openaiApiKey: 'sk-test', brandName: 'Kaza' }, log: { warn() {} },
    fetchImpl: fakeOpenAI({
      category: 'sales',
      note: 'الطلب: حضرتك عايز تشتري تلاجة شارب 18 قدم\nالمنتج: #20002 Sharp SJ-48، 32,999 جنيه\nالمطلوب: تأكيد الأوردر والعنوان',
    }, calls),
  });
  const t = await setup({ notes });
  await t.agent('Sara');
  await aiReplies(t, 10);
  const res = await t.desk.ingestMessage(msg('تمام هاخدها'));
  t.hub.clear();
  await t.desk.notesIdle();
  const c = await t.conv(res.conversation_id);
  assert.equal(c.summary, 'الطلب: العميل عايز تشتري تلاجة شارب 18 قدم\nالمنتج: #20002 Sharp SJ-48، 32,999 جنيه\nالمطلوب: تأكيد الأوردر والعنوان');
  assert.equal(c.category, 'sales');
  assert.equal(c.ai_category, 'sales');
  assert.ok(t.hub.sent.some((x) => x.kind === 'conv'), 'the team sees the new note at once');

  const req = calls[0].body;
  assert.equal(calls[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(req.reasoning.effort, 'low');
  assert.equal(req.store, false);
  assert.match(req.instructions, /Never write حضرتك/);
  assert.match(req.instructions, /Do not say why the chat reached the team/);
  const chat = req.input[0].content[0].text;
  assert.match(chat, /Customer: question 1\nAssistant: answer 1/);
  assert.match(chat, /Customer: تمام هاخدها/);
  assert.doesNotMatch(chat, /limit/i);
  await settle();
});

test('the AI note never overwrites a note the AI handed over with, nor a category a human set', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const slow = fakeOpenAI({ category: 'complaint', note: 'الطلب: شكوى' });
  const notes = createHandoverNotes({
    settings: fakeSettings, config: { openaiApiKey: 'sk-test' }, log: { warn() {} },
    fetchImpl: async (...a) => { await gate; return slow(...a); },
  });
  const t = await setup({ notes });
  const sara = await t.agent('Sara');
  await aiReplies(t, 10);
  const res = await t.desk.ingestMessage(msg('x'));
  await t.desk.setCategory(sara, res.conversation_id, 'followup');
  release();
  await t.desk.notesIdle();
  let c = await t.conv(res.conversation_id);
  assert.equal(c.category, 'followup', 'the human choice stays');
  assert.equal(c.summary, 'الطلب: شكوى');

  // No key, or a failed call: the plain note stays.
  for (const n of [
    createHandoverNotes({ settings: fakeSettings, config: {}, fetchImpl: fakeOpenAI({ category: 'sales', note: 'x' }) }),
    createHandoverNotes({ settings: fakeSettings, config: { openaiApiKey: 'k' }, log: { warn() {} }, fetchImpl: fakeOpenAI(new Error('down')) }),
  ]) assert.equal(await n.write([{ sender: 'customer', body: 'hi' }]), null);
  await settle();
});

test('the plain note and the cleaning', () => {
  assert.equal(noteFromChat([]), null);
  assert.equal(
    noteFromChat([{ sender: 'customer', body: '[[2BQUOTE:ab:ours:image:]] ممكن صور تانية؟' }, { sender: 'ai', body: 'أكيد [[photos:5]]' }]),
    'آخر طلب من العميل: «ممكن صور تانية؟»\nآخر رد من المساعد: «أكيد»',
  );
  assert.equal(plainText('[[2BMEDIA:image:abc]] دي'), '[صورة] دي');
  assert.equal(cleanNote('الطلب: حضرتك عايز لابتوب\nملحوظة: the AI reached its reply limit\n\nالمطلوب: ترشيح'), 'الطلب: العميل عايز لابتوب\nالمطلوب: ترشيح');
  assert.equal(cleanNote('  '), null);
  assert.match(chatForNote([{ sender: 'customer', body: 'x'.repeat(20000) }]), /^<chat>\n\[… start left out\]/);
});
