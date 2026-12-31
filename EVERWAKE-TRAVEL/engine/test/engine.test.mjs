// Everwake Travel · engine tests
// The built workflows' shape, and whole chats run through the real Code nodes
// and the real database functions, with a scripted stand-in for OpenAI (so the
// tests need no key and give the same answer every time).
//
//   PGHOST=localhost PGUSER=postgres PGPASSWORD=… npm test
// (expects the database built by ../database/tests/run.sh; works on a copy of it)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { buildMain, buildOutbox, buildEmail } from '../build.mjs';
import { AGENT_TOOLS } from '../tools.mjs';

const TEMPLATE = process.env.TEST_DB || 'everwake_travel_test', COPY = TEMPLATE + '_engine';
const main = buildMain(), outbox = buildOutbox(), email = buildEmail();
let db;
before(async () => {
  const admin = new pg.Client({ database: 'postgres' }); await admin.connect();
  await admin.query(`drop database if exists ${COPY} with (force)`); await admin.query(`create database ${COPY} template ${TEMPLATE}`); await admin.end();
  db = new pg.Client({ database: COPY }); await db.connect();
  await db.query("update travel.platform set n8n_url = 'http://n8n.test'");
});
after(async () => { await db.end(); });

// ---- nodes, run the way n8n runs them -------------------------------------------------
const nodeOf = (wf, name) => wf.nodes.find(n => n.name === name) || assert.fail(`no node ${name}`);
function runCode(wf, name, input, outputs) {
  const list = Array.isArray(input) ? input : [input];
  const $ = (n) => { if (!(n in outputs)) throw new Error(`${name} reads $('${n}'), which has not run`); const v = Array.isArray(outputs[n]) ? outputs[n] : [outputs[n]]; return { first: () => ({ json: v[0] }), all: () => v.map(json => ({ json })) }; };
  return new Function('$', '$input', 'Buffer', nodeOf(wf, name).parameters.jsCode)($, { first: () => ({ json: list[0] }), all: () => list.map(json => ({ json })) }, Buffer).map(i => i.json);
}
const runPg = async (wf, name, values = []) => (await db.query(nodeOf(wf, name).parameters.query, values)).rows;

test('every link and every $(…) reference names a node that exists', () => {
  for (const wf of [main, outbox, email]) {
    const names = new Set(wf.nodes.map(n => n.name));
    for (const [from, c] of Object.entries(wf.connections)) { assert.ok(names.has(from), from); for (const l of c.main.flat()) assert.ok(names.has(l.node), `${from} → ${l.node}`); }
    for (const m of JSON.stringify(wf.nodes).matchAll(/\$\(\\?'([^'\\]+)\\?'\)/g)) assert.ok(names.has(m[1]), `reference to ${m[1]}`);
    const fed = new Set(Object.values(wf.connections).flatMap(c => c.main.flat().map(l => l.node)));
    for (const n of wf.nodes) {
      if (n.type.endsWith('.code')) { assert.doesNotThrow(() => new Function('$', '$input', n.parameters.jsCode), n.name); assert.ok(!/__[A-Z][A-Z_]+__/.test(n.parameters.jsCode), `${n.name} has an unfilled placeholder`); }
      if (!/stickyNote|webhook$|Trigger$|emailReadImap/.test(n.type)) assert.ok(fed.has(n.name), `${n.name} is never reached`);
    }
  }
});

test('every tool the agent is given exists in the database, and no other', async () => {
  const { rows: [{ d }] } = await db.query("select pg_get_functiondef('travel.agent_tool'::regproc) as d");
  assert.deepEqual([...d.matchAll(/^\s+when '(\w+)' then/gm)].map(m => m[1]).sort(), AGENT_TOOLS.map(t => t.name).sort());
});

// ---- what each provider sends -------------------------------------------------------------
const intakeOf = (j) => JSON.parse(Buffer.from(j.b64_intake, 'base64').toString('utf8'));
const normalize = (body, token = 'T') => { const [o] = runCode(main, 'Normalize Inbound', { query: { token }, body }, {}); return { ...o, in: intakeOf(o) }; };
const evo = (message, key = {}, data = {}) => ({ event: 'messages.upsert', instance: 'sahab', data: { key: { remoteJid: '201007770001@s.whatsapp.net', id: 'M' + Math.random(), fromMe: false, ...key }, pushName: 'Test', message, ...data } });

test('Normalize Inbound reads every provider', () => {
  let o = normalize(evo({ conversation: 'أهلاً' })); assert.equal(o.in[0].text, 'أهلاً'); assert.equal(o.in[0].token, 'T'); assert.deepEqual(o.in[0].identities, [{ kind: 'phone', value: '201007770001' }]);
  o = normalize(evo({ conversation: 'hi' }, { remoteJid: '99887766@lid' })); assert.equal(o.in[0].reply_to, '99887766@lid'); assert.deepEqual(o.in[0].identities, [{ kind: 'wa_lid', value: '99887766@lid' }]);
  o = normalize(evo({ conversation: 'hi' }, { remoteJid: '99887766@lid', remoteJidAlt: '201007770001@s.whatsapp.net' })); assert.equal(o.in[0].thread_key, '201007770001'); assert.equal(o.in[0].identities.length, 2);
  o = normalize(evo({ audioMessage: { mimetype: 'audio/ogg; codecs=opus', seconds: 7 } })); assert.equal(o.in[0].text, '[voice note]'); assert.equal(o.media[0].kind, 'voice'); assert.equal(o.media[0].mime, 'audio/ogg');
  o = normalize(evo({ documentWithCaptionMessage: { message: { documentMessage: { mimetype: 'application/pdf', fileName: 'passport.pdf', caption: 'الجواز' } } } })); assert.equal(o.in[0].text, 'الجواز'); assert.equal(o.media[0].file_name, 'passport.pdf');
  o = normalize(evo({ extendedTextMessage: { text: 'ده', contextInfo: { quotedMessage: { conversation: 'Coral Reef' } } } })); assert.equal(o.in[0].about, 'Coral Reef');
  o = normalize(evo({ locationMessage: { degreesLatitude: 30.1, degreesLongitude: 31.2 } })); assert.equal(o.in[0].text, '[location pin: 30.1, 31.2]');
  assert.equal(normalize(evo({ conversation: 'x' }, { fromMe: true })).in[0].from_me, true);
  for (const b of [evo({ reactionMessage: { text: '👍' } }), evo({ conversation: 'x' }, { remoteJid: '1@g.us' }), { event: 'connection.update', data: {} }, {}]) assert.equal(normalize(b).ignorable, true);
  o = normalize({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: { metadata: { phone_number_id: '55' }, contacts: [{ wa_id: '966500000001', profile: { name: 'Sara' } }], messages: [{ from: '966500000001', id: 'w1', type: 'text', text: { body: 'one' } }, { from: '966500000001', id: 'w2', type: 'image', image: { id: 'MEDIA', mime_type: 'image/jpeg', caption: 'two' } }] } }] }] });
  assert.equal(o.in.length, 2); assert.equal(o.in[0].external_key, '55'); assert.equal(o.in[0].name, 'Sara'); assert.equal(o.media[0].media_id, 'MEDIA');
  assert.equal(normalize({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: { statuses: [{ id: 'x' }] } }] }] }).ignorable, true);
  o = normalize({ object: 'instagram', entry: [{ id: 'demo-ig', messaging: [{ sender: { id: '77' }, recipient: { id: 'demo-ig' }, message: { mid: 'm1', text: 'hi' } }] }] }); assert.deepEqual(o.in[0].identities, [{ kind: 'instagram', value: '77' }]);
  o = normalize({ object: 'page', entry: [{ id: 'p', messaging: [{ sender: { id: 'p' }, recipient: { id: '78' }, message: { mid: 'm2', text: 'hi', is_echo: true } }] }] }); assert.equal(o.in[0].thread_key, '78'); assert.equal(o.in[0].from_me, true);
  o = normalize({ provider: 'email', from: 'A@B.com', name: 'A', subject: 'Trip', text: 'Hello\n\nOn Monday, X wrote:\n> old', message_id: 'e1' }); assert.equal(o.in[0].text, '[subject: Trip]\nHello'); assert.equal(o.in[0].thread_key, 'a@b.com');
  assert.deepEqual(normalize({ provider: 'wake', conversation_id: 'c' }).in[0].conversation_id, 'c');
});

// ---- a whole turn ------------------------------------------------------------------------------
const say = (text) => ({ model: 'gpt-6-luna-2026-10-01', status: 'completed', usage: { input_tokens: 9000, input_tokens_details: { cached_tokens: 7000, cache_write_tokens: 500 }, output_tokens: 200 }, output: [{ type: 'reasoning', encrypted_content: 'x' }, { type: 'message', content: [{ type: 'output_text', text }] }] });
let callNo = 0;
const call = (...calls) => ({ ...say(''), output: calls.map(([name, args]) => ({ type: 'function_call', call_id: 'c' + ++callNo, name, arguments: typeof args === 'string' ? args : JSON.stringify(args) })) });
const lastOutputs = (body) => body.input.filter(i => i.type === 'function_call_output').map(i => JSON.parse(i.output));

async function turn(body, model, { token = 'demo-whatsapp-token', provider = () => ({ statusCode: 201, body: { key: { id: 'OUT' + Math.random() } } }) } = {}) {
  const out = {}, sent = [];
  [out['Normalize Inbound']] = runCode(main, 'Normalize Inbound', { query: { token }, body }, out);
  if (out['Normalize Inbound'].ignorable) return { route: 'ignored' };
  [out['Intake']] = await runPg(main, 'Intake', [out['Normalize Inbound'].b64_intake]);
  [out['Read Intake']] = runCode(main, 'Read Intake', out['Intake'], out);
  const inn = out['Read Intake'], key = [inn.conversation_id, inn.message_id];
  if (!inn.agent) return { route: inn.route, inn };
  if (!(await runPg(main, 'Claim Turn', key))[0].r.go) return { route: 'superseded', inn };
  [out['Load Turn Context']] = await runPg(main, 'Load Turn Context', key);
  let input = out['Load Turn Context']; const requests = [];
  for (let n = 0; n < 25; n++) {
    [out['Agent Request']] = runCode(main, 'Agent Request', input, out);
    requests.push(out['Agent Request'].body);
    if (!(await runPg(main, 'Still Newest? (Before AI)', key))[0].r.go) return { route: 'they_wrote_again', inn, requests };
    [out['Agent Step']] = runCode(main, 'Agent Step', { statusCode: 200, body: await model(out['Agent Request'].body, requests.length - 1) }, out);
    const st = out['Agent Step'];
    if (st.next === 'again') { input = st; continue; }
    if (st.next === 'tools') { const [r] = await runPg(main, 'Run Tools', [inn.conversation_id, st.b64_calls]); [out['Tool Results']] = runCode(main, 'Tool Results', r, out); input = out['Tool Results']; continue; }
    [out['Check Reply']] = runCode(main, 'Check Reply', st, out);
    if (out['Check Reply'].next === 'again') { input = out['Check Reply']; continue; }
    break;
  }
  if (!(await runPg(main, 'Still Newest? (Before Sending)', key))[0].r.go) return { route: 'they_wrote_again', inn, requests };
  const items = runCode(main, 'Prepare Send', {}, out);
  const results = items.map(i => (i.call ? (sent.push(i), provider(i)) : i));
  [out['Record Reply']] = runCode(main, 'Record Reply', results, out);
  const [log] = await runPg(main, 'Log Reply', [out['Record Reply'].b64_log]);
  return { route: 'agent', inn, requests, check: out['Check Reply'], text: out['Check Reply'].text, sent, log: log.r };
}
const wa = (text, phone = '201007770001') => evo({ conversation: text }, { remoteJid: phone + '@s.whatsapp.net' });
const one = async (sql, v = []) => (await db.query(sql, v)).rows[0];
const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

test('from hello to a booking request: search, offer, book, all with real figures', async () => {
  let t = await turn(wa('السلام عليكم، عايزين أنطاليا أسبوع فردين'), (b, n) => {
    if (n === 0) {
      assert.equal(b.model, 'gpt-6-luna'); assert.equal(b.store, false); assert.equal(b.tools.length, AGENT_TOOLS.length); assert.equal(b.input[0].role, 'developer');
      const all = JSON.stringify(b.input); assert.match(all, /Sahab Travel/); assert.match(all, /Antalya/); assert.ok(all.includes('name not given'), 'a display name is not a name'); assert.doesNotMatch(b.input[1].content.map(c => c.text).join(''), /markup|margin|undefined|\[object/i);
      return call(['update_trip', { destination: 'أنطاليا', adults: 2, nights: 7, start_date: inDays(60) }], ['search_hotels', { destination: 'أنطاليا', adults: 2, nights: 7, check_in: inDays(60), child_ages: [] }]);
    }
    const [saved, found] = lastOutputs(b); assert.equal(saved.ok, true); const h = found.hotels[0], o = h.options[0];
    assert.match(o.ref, /^H\d+$/);
    return say(`وعليكم السلام، أنا ليلى من سحاب للسياحة.\n**${h.hotel}** — ${o.room}: ${o.total.toLocaleString('en-US')} دولار للفردين، يعني ${Math.round(o.total / 2).toLocaleString('en-US')} دولار للفرد.\nأجهز العرض؟`);
  });
  assert.equal(t.route, 'agent'); assert.deepEqual(t.check.violations, []); assert.match(t.text, /^وعليكم/); assert.match(t.text, /\n\*[^*]/, 'one asterisk for bold');
  assert.equal(t.sent[0].url, 'https://evolution.example/message/sendText/sahab'); assert.equal(t.sent[0].body.number, '201007770001');
  assert.ok(t.inn.has_typing);

  let link;
  t = await turn(wa('تمام جهزي العرض'), (b, n) => {
    if (n === 0) { const ref = JSON.stringify(b.input).match(/(H\d+) = /)[1]; return call(['build_offer', { options: [ref], title: 'أنطاليا' }]); }
    const o = lastOutputs(b).pop(); link = o.link; return say(`العرض جاهز بإجمالي ${o.total.toLocaleString('en-US')} دولار، والمقدم ${o.deposit.toLocaleString('en-US')} دولار، والمتبقي ${(o.total - o.deposit).toLocaleString('en-US')} دولار.`);
  });
  assert.deepEqual(t.check.violations, [], 'the remaining amount is arithmetic, not an invention'); assert.ok(t.text.includes(link), 'the link she forgot was added');
  assert.equal((await one("select status from travel.quotes where position(token in $1) > 0", [link])).status, 'sent');

  t = await turn(wa('موافق، احجز. اسمي أحمد فؤاد'), (b, n) => {
    const offer = JSON.stringify(b.input).match(/Q-\d{4}-\d{4}/)[0];
    if (n === 0) return call(['update_trip', { customer_name: 'أحمد فؤاد' }], ['book_offer', { offer, customer_said_yes: true, travelers: [{ full_name: 'Ahmed Fouad', kind: 'adult' }] }]);
    const r = lastOutputs(b).pop(); assert.equal(r.ok, true); assert.match(r.status, /NOT confirmed/);
    return n === 1 ? say(`تم تأكيد الحجز رقم ${r.booking}.`) : say(`سجلت طلب الحجز رقم ${r.booking}، والفريق بيراجع التوافر وهيوصل التأكيد هنا.`);
  });
  assert.equal(t.check.repaired, true); assert.match(t.check.violations.join(' '), /none of their bookings is/); assert.match(t.text, /طلب الحجز/); assert.match(t.text, /\/t\//, 'the trip page');
  const turnLog = await one("select tools, violations, repaired, ms from travel.agent_turns order by id desc limit 1"); assert.equal(turnLog.repaired, true); assert.deepEqual(turnLog.tools.map(x => x.name), ['update_trip', 'book_offer']);
  assert.ok(Number((await one("select sum(cost_usd) as c from travel.ai_usage where conversation_id = $1", [t.inn.conversation_id])).c) > 0);
});

test('a price nobody gave never goes out', async () => {
  let t = await turn(wa('كام الرحلة لدبي؟', '201007770002'), (b, n) => (n === 0 ? say('رحلة دبي بـ 1,234 دولار شاملة الطيران.\nإمتى السفر المناسب؟') : say('أسعار دبي حسب التاريخ وعدد الأفراد.\nإمتى السفر المناسب؟')));
  assert.equal(t.check.repaired, true); assert.match(t.requests[1].input.at(-1).content[0].text, /1,234/); assert.doesNotMatch(t.text, /1,234/);
  // she insists: only the lines that are wrong are dropped
  t = await turn(wa('طب تقريباً؟', '201007770002'), () => say('السعر حوالي ١٬٢٣٤ دولار.\nالأدق أعرف التاريخ وعدد الأفراد علشان أجيب السعر الفعلي.'));
  assert.equal(t.check.dropped, true); assert.match(t.text, /^الأدق/);
  // nothing true left: one moment, and a person is called
  t = await turn(wa('كام؟', '201007770002'), () => say('السعر 1,234 دولار، خصم 35%'));
  assert.equal(t.check.fallback, true); assert.match(t.text, /زميل/); assert.equal((await one('select attention from travel.conversations where id = $1', [t.inn.conversation_id])).attention, 'handoff');
});

test('Check Reply knows a true sentence from a false one', async () => {
  const ctx = { trip: { adults: 2, child_ages: [6], nights: 7 }, offers: [{ offer: 'Q-2026-0001', total: 3900, deposit: 1170, link: 'http://x.test/q/abc' }], bookings: [], refs: ['H3 = Coral'], agency: { website: 'https://sahab.example', deposit_pct: 30 }, history: [{ who: 'customer', text: 'my budget is 4000 USD', new: true }] };
  const check = (text, more = {}, loop = {}) => runCode(main, 'Check Reply', { text, agent_loop: { round: 1, repairs: 0, outputs: [], ...loop } }, { 'Load Turn Context': { r: { ...ctx, ...more } } })[0];
  for (const ok of ['The total is USD 3,900 for everyone, USD 1,300 each.', 'It is $100 less than your budget of 4,000 USD.', 'You will get the confirmation here once the booking is confirmed.', 'لما الحجز يتأكد هنبلغ حضرتك هنا.', 'العربون 30% يعني 1,170 دولار', 'التأكيد بعد استلام العربون', 'See http://x.test/q/abc.', 'السفر يوم 12 مارس 2027، والوزن المسموح 30 كيلو', 'محتاجين 4 غرف؟'])
    assert.deepEqual(check(ok).violations || [], [], ok);
  for (const bad of ['Your booking is confirmed.', 'حجز حضرتك مؤكد', 'تم استلام الدفعة، شكراً', 'I have booked it for you.', 'الإجمالي 4 آلاف و 500 دولار', 'خصم 15%', 'https://evil.example/pay', 'I would take H3.', 'I used search_hotels.', 'It costs 5,200 EGP'])
    assert.equal(check(bad).next, 'again', bad);
  assert.equal(check('Your booking is confirmed.', { bookings: [{ status: 'confirmed', booking: 'B-1' }] }).next, 'send');
  assert.equal(check('Payment received, thank you.', { bookings: [{ status: 'confirmed', money: { paid: 500 } }] }).next, 'send');
});

test('they write again while she thinks: one reply, to everything', async () => {
  const phone = '201007770003'; let second;
  const first = await turn(wa('عايز اسطنبول', phone), async () => { second = turn(wa('4 أيام في مارس', phone), (b) => { const open = JSON.stringify(b.input).match(/\(new\)/g).length; assert.ok(open >= 2); return say('إسطنبول في مارس جميلة. كام فرد مسافر؟'); }); await second; return say('كام يوم؟'); });
  assert.equal(first.route, 'they_wrote_again'); assert.equal((await second).route, 'agent');
  const m = await one("select count(*) filter (where direction = 'out')::int as outs, count(*) filter (where direction = 'in' and not answered)::int as open from travel.messages where conversation_id = $1", [first.inn.conversation_id]);
  assert.deepEqual(m, { outs: 1, open: 0 });
});

test('OpenAI down, a bad tool call, WhatsApp refusing: the customer is never left on read', async () => {
  const phone = '201007770004';
  let t = await turn(wa('hello, a trip please', phone), () => ({ error: { message: 'overloaded' } })); assert.equal(t.check.fallback, true); assert.match(t.text, /One moment/); assert.match((await one('select error from travel.agent_turns order by id desc limit 1')).error, /overloaded/);
  t = await turn(wa('hello again', phone), (b, n) => (n === 0 ? call(['drop_tables', {}], ['search_hotels', 'not json']) : n === 1 ? call(['search_hotels', { destination: 'Antalya', check_in: 'soon', nights: 'many', adults: 2 }]) : (assert.match(JSON.stringify(lastOutputs(b)), /no tool called drop_tables.*not a JSON object.*need_dates/), say('When would you like to travel?')))); assert.equal(t.text, 'When would you like to travel?');
  t = await turn(wa('march', phone), () => say('How many of you?'), { provider: () => ({ statusCode: 401, body: { response: { message: ['Unauthorized'] } } }) }); assert.match((await one("select send_error from travel.messages where conversation_id = $1 order by id desc limit 1", [t.inn.conversation_id])).send_error, /401.*Unauthorized/);
});

test('the website chat needs no provider; Instagram gets short parts', async () => {
  let t = await turn({ provider: 'web', visitor: 'v-1', text: 'Hi', message_id: 'w1' }, () => say('Hello, this is Layla from Sahab Travel. Where would you like to go?'), { token: 'demo-web-token' });
  assert.equal(t.route, 'agent'); assert.equal(t.sent.length, 0); assert.equal((await one("select text, send_error from travel.messages where conversation_id = $1 and direction = 'out'", [t.inn.conversation_id])).send_error, null);
  await db.query("update travel.channels set config = config || '{\"token\": \"t\"}' where webhook_token = 'demo-ig-token'");
  t = await turn({ object: 'instagram', entry: [{ id: 'demo-ig', messaging: [{ sender: { id: '900' }, message: { mid: 'g1', text: 'hi' } }] }] }, () => say(Array(6).fill('A calm place by the sea with everything close by. '.repeat(5).trim()).join('\n\n')), { token: 'demo-ig-token', provider: () => ({ statusCode: 200, body: { message_id: 'x' } }) });
  assert.ok(t.sent.length >= 2); assert.ok(t.sent.every(s => s.body.message.text.length <= 950 && s.body.recipient.id === '900'));
});

// ---- the outbox ----------------------------------------------------------------------------------
test('the outbox sends each message its own way and records what happened', async () => {
  const c = await one("select c.id, c.reply_to from travel.conversations c join travel.channels h on h.id = c.channel_id where h.provider = 'evolution' order by c.last_inbound_at desc limit 1");
  await db.query('delete from travel.outbox');
  await db.query("select travel.queue_message($1, 'صورة', 'photo', '{}', null, now(), 'http://x.test/a.jpg', 'image')", [c.id]);
  await db.query("select travel.queue_message($1, 'hello', 'staff')", [c.id]);
  await db.query("insert into travel.outbox (agency_id, to_address, kind, subject, body) select id, 'hotel@example.com', 'email', 'Request', 'Please confirm' from travel.agencies limit 1");
  assert.equal((await runPg(outbox, 'Due Now (Woken)', ['wrong'])).length, 0, 'a ping without the secret does nothing');
  const { engine_secret } = await one('select engine_secret from travel.platform');
  const out = { 'Prepare Sends': runCode(outbox, 'Prepare Sends', await runPg(outbox, 'Due Now (Woken)', [engine_secret]), {}) }, all = out['Prepare Sends'];
  assert.equal(all.length, 3); assert.equal(all[0].body.text, 'hello', 'staff first');
  const calls = all.filter(m => m.call); assert.deepEqual(calls.map(m => m.url.split('/').at(-2)), ['sendText', 'sendMedia']); assert.equal(all.find(m => m.email).from_name, 'Sahab Travel');
  const record = async (name, res) => { const [r] = runCode(outbox, name, res, out); await runPg(outbox, 'Record Results', [r.b64_results]); };
  await record('Results: Providers', [{ statusCode: 201, body: { key: { id: 'A1' } } }, { statusCode: 500, body: {} }]); await record('Results: Email', [{ messageId: '<m1>' }]);
  const rows = (await db.query('select kind, status, external_id, attempts from travel.outbox order by id')).rows;
  assert.deepEqual(rows.map(r => [r.kind, r.status, r.external_id]), [['image', 'queued', null], ['text', 'sent', 'A1'], ['email', 'sent', '<m1>']]);
  assert.deepEqual(runCode(outbox, 'Prepare Sends', [{ success: true }], {}), [], 'nothing due');
});

test('email in: real mail passes, robots do not', () => {
  const r = runCode(email, 'Read Email', [{ from: '"Mona A" <mona@example.com>', subject: 'Re: Umrah', textPlain: 'We are four', metadata: { 'message-id': '<1>' } }, { from: 'no-reply@bank.example', subject: 'x', textPlain: 'y' }, { from: 'news@shop.example', textPlain: 'sale', metadata: { 'list-unsubscribe': '<x>' } }], {});
  assert.equal(r.length, 1); assert.deepEqual([r[0].from, r[0].name, r[0].subject], ['mona@example.com', 'Mona A', 'Umrah']);
});
