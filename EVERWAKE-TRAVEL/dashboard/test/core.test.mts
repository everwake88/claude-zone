import test from 'node:test'; import assert from 'node:assert/strict'; import { createHmac } from 'node:crypto';
import { parseMrz, checkDigit } from '../src/lib/mrz.ts'; import { brand, contrast } from '../src/lib/brand.ts'; import { leg } from '../src/lib/leg.ts'; import { allow, ipOf } from '../src/lib/limit.ts';
import { hideNumbers } from '../src/lib/hide.ts'; import { privateIp } from '../src/lib/private-ip.ts'; import { dots, money, range } from '../src/lib/format.ts'; import { factsFromGet, factsFromPost, getReader, postReader, signedText } from '../src/lib/paymob-core.ts';

const L1 = 'P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<', L2 = 'L898902C36UTO7408122F1204159ZE184226B<<<<<10';   // the specimen in ICAO 9303
test('the passport specimen of ICAO 9303 reads whole and every check digit agrees', () => {
  const m = parseMrz(L1, L2, new Date('2010-01-01'))!; assert.equal(m.surname, 'ERIKSSON'); assert.equal(m.given, 'ANNA MARIA'); assert.equal(m.number, 'L898902C3'); assert.equal(m.nationality, 'UTO'); assert.equal(m.birth_date, '1974-08-12'); assert.equal(m.expiry_date, '2012-04-15'); assert.equal(m.sex, 'F'); assert.deepEqual(m.checks, { number: true, birth: true, expiry: true, all: true }); assert.equal(checkDigit('520727'), 3);
});
test('one letter read wrongly is caught, and the field it sits in is named', () => {
  const m = parseMrz(L1, L2.replace('L898902C3', 'L898902G3'), new Date('2010-01-01'))!; assert.equal(m.checks.number, false); assert.equal(m.checks.birth, true); assert.equal(m.checks.all, false);
  assert.equal(parseMrz(L1, L2.replace('740812', '740813'), new Date('2010-01-01'))!.checks.birth, false);
});
test('a camera’s O for 0 in a date is put right; spaces and quotes for < too; a line that is not a passport is refused', () => {
  const m = parseMrz(L1.replaceAll('<', '«'), `${L2.slice(0, 13)}74O812${L2.slice(19)}`.replace(/(.{11})/g, '$1 '), new Date('2010-01-01'))!; assert.equal(m.birth_date, '1974-08-12'); assert.equal(m.surname, 'ERIKSSON'); assert.equal(m.checks.birth, true);
  assert.equal(parseMrz('HELLO', 'WORLD'), null); assert.equal(parseMrz(L1, L2.slice(0, 30)), null);
});
test('words stay readable on whatever colour an agency picks', () => {
  for (const c of ['#000000', '#ffffff', '#f5b800', '#ff0000', '#0a5564', '#7fd4ff', '#808080', '#00a651']) { const b = brand(c); assert.ok(contrast(b.bg, b.on) >= 3.9, `${c} ${contrast(b.bg, b.on)}`); assert.ok(contrast(b.ink, '#ffffff') >= 4.5, c); }
  for (const x of [null, 'red', '#12', 'url(x)', '#12345g']) assert.equal(brand(x).bg, '#0a5564');
});
test('a flight line is taken apart; anything else is left alone', () => {
  assert.deepEqual(leg('Horus Air HX 901 CAI → MLE', '2027-01-22 22:40 → 07:20 · direct · 2 × 23 kg', '2027-01-22', '2027-01-23'), { airline: 'Horus Air HX 901', from: 'CAI', to: 'MLE', leaves: '22:40', lands: '07:20', nextDay: 1, stops: 0, baggage: '2 × 23 kg' });
  assert.equal(leg('Horus Air HX 10 CAI → IST', '08:00 → 11:00 · 1 stop')!.stops, 1); assert.equal(leg('Private van, Antalya airport ↔ Lara'), null);
});
test('the brake: so many in a window, then no, then yes again; the address is the one our own proxy wrote', () => {
  const now = 1_000_000; for (let i = 0; i < 3; i++) assert.ok(allow('k', 3, 60, now + i)); assert.equal(allow('k', 3, 60, now + 5), false); assert.ok(allow('other', 3, 60, now + 5)); assert.ok(allow('k', 3, 60, now + 60_001));
  assert.equal(ipOf(new Headers({ 'x-forwarded-for': '1.1.1.1, 9.9.9.9' })), '9.9.9.9'); assert.equal(ipOf(new Headers({ 'x-real-ip': '8.8.8.8', 'x-forwarded-for': '1.1.1.1' })), '8.8.8.8');
});
test('document numbers never reach the chat log; dates, amounts and names do', () => {
  assert.equal(hideNumbers('Passport of ANNA ERIKSSON, number L898902C3, valid to 2031-04-15'), 'Passport of ANNA ERIKSSON, number …, valid to 2031-04-15'); assert.equal(hideNumbers('بطاقة رقم 29808120102345 باسم سارة'), 'بطاقة رقم … باسم سارة'); assert.equal(hideNumbers('1,500 EGP on 22 Dec'), '1,500 EGP on 22 Dec');
});
test('addresses inside a network are never fetched', () => { for (const x of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.9.9', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', '::ffff:10.0.0.1', 'fd00::1', 'fe80::1', '224.0.0.1']) assert.ok(privateIp(x), x); for (const x of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111']) assert.equal(privateIp(x), false, x); });
test('money and dates', () => {
  const bare = (s: string) => s.replace(/[\u2066-\u2069]/g, ''); assert.equal(bare(money(4070, 'USD')), '4,070 USD'); assert.equal(bare(money(4070.5, 'USD')), '4,070.50 USD'); assert.equal(money(null, 'USD'), '—'); assert.equal(bare(dots(['a', null, false, 'b'])), 'a · b'); assert.match(range('2031-01-22', '2031-01-30', 'en'), /^22 – 30 Jan 2031$/); assert.match(range('2031-01-30', '2031-02-02', 'en'), /^30 Jan 2031 – 2 Feb 2031$/);
});
test('Paymob signs the same text whether it posts or sends the customer back', () => {
  const o = { amount_cents: 1000, created_at: 'x', currency: 'EGP', error_occured: false, has_parent_transaction: false, id: 5, integration_id: 1, is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false, order: { id: 7, merchant_order_id: 'B-1' }, owner: 2, pending: false, source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' }, success: true };
  const q = new URLSearchParams(Object.entries(o).filter(([k]) => !['order', 'source_data'].includes(k)).map(([k, v]) => [k, String(v)])); q.set('order', '7'); q.set('merchant_order_id', 'B-1'); for (const [k, v] of Object.entries(o.source_data)) q.set(`source_data.${k}`, v);
  const a = signedText(postReader(o)), b = signedText(getReader(q)); assert.equal(a, b); assert.equal(createHmac('sha512', 'k').update(a).digest('hex').length, 128); assert.deepEqual(factsFromPost(o), { ...factsFromGet(q) }); assert.equal(factsFromPost(o).merchant_order_id, 'B-1');
});
