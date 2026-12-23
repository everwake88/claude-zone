import test from 'node:test';
import assert from 'node:assert/strict';
import { at, expandPriceList, guess, isoDate, key, mapRows, norm, number, orderLines, parseCsv, table } from '../src/lib/connect/shape.ts';

test('dates: day before month, Excel day numbers, Arabic digits, and nothing invented', () => {
  assert.equal(isoDate('2027-01-15'), '2027-01-15'); assert.equal(isoDate('15/01/2027'), '2027-01-15'); assert.equal(isoDate('5-1-27'), '2027-01-05'); assert.equal(isoDate('15 Jan 2027'), '2027-01-15'); assert.equal(isoDate('١٥/٠١/٢٠٢٧'), '2027-01-15');
  assert.equal(isoDate(46037), '2026-01-15'); assert.equal(isoDate('31/02/2027'), null); assert.equal(isoDate('soon'), null); assert.equal(isoDate('01/15/2027'), null);
});
test('numbers: both ways of writing thousands, currencies, and no wrong price from words', () => {
  assert.equal(number('1,250.50'), 1250.5); assert.equal(number('1.250,50'), 1250.5); assert.equal(number('EGP 12 500'), 12500); assert.equal(number('٣٥٠'), 350); assert.equal(number('12,5'), 12.5); assert.equal(number('1,250'), 1250); assert.equal(number('on request'), null); assert.equal(number('10-20'), null); assert.equal(number(''), null);
});
test('CSV with quotes, line breaks in a cell and semicolons', () => {
  assert.deepEqual(parseCsv('\ufeffa;b\r\n"x;1";"say ""hi""\nthere"\r\n\r\n'), [['a', 'b'], ['x;1', 'say "hi"\nthere']]);
});
test('a title above the table is not taken for the headings', () => {
  const t = table([['Winter contract 2027'], [], ['Hotel', 'Room', 'Net', 'Net'], ['Palm', 'Double', 80, 90]]); assert.deepEqual(t.headers, ['Hotel', 'Room', 'Net', 'Net (2)']); assert.equal(t.rows.length, 1); assert.equal(t.rows[0].Net, 80); assert.equal((t.rows[0] as { line?: number }).line, 4, 'its number in the file is kept for the error list'); assert.deepEqual(Object.keys(t.rows[0]), t.headers);
});
test('headings find their field in English and Arabic, each used once', () => {
  assert.deepEqual(guess(['Hotel Name', 'City', 'Room Type', 'Board', 'From', 'To', 'Net Rate USD'], 'pricelist'), { hotel: 'Hotel Name', destination: 'City', room: 'Room Type', meal_plan: 'Board', valid_from: 'From', valid_to: 'To', cost: 'Net Rate USD' });
  const g = guess(['اسم الفندق', 'المدينة', 'نوع الغرفة', 'من تاريخ', 'إلى تاريخ', 'السعر', 'العملة'], 'pricelist'); assert.equal(g.hotel, 'اسم الفندق'); assert.equal(g.valid_to, 'إلى تاريخ'); assert.equal(g.cost, 'السعر'); assert.equal(new Set(Object.values(g)).size, Object.keys(g).length);
});
test('values inside an Odoo or REST record', () => {
  const r = { name: 'X', partner_id: [7, 'Mona'], phone: false, address: { city: 'Giza' }, lines: [{ price: 5 }], 'a.b': 1 }; assert.equal(at(r, 'partner_id'), 7); assert.equal(at(r, 'partner_id.name'), 'Mona'); assert.equal(at(r, 'phone'), null); assert.equal(at(r, 'address.city'), 'Giza'); assert.equal(at(r, 'lines[0].price'), 5); assert.equal(at(r, '=USD'), 'USD'); assert.equal(at(r, 'a.b'), 1); assert.equal(at(r, 'no.such'), null);
});
test('one price list becomes hotels, rooms and prices, with merged hotel cells filled down', () => {
  const x = expandPriceList([{ H: 'Palm Bay', R: 'Double', B: 'HB', F: '01/01/2027', T: '31/01/2027', N: '80', L: 5 }, { H: null, R: 'Double', B: 'HB', F: '01/02/2027', T: '28/02/2027', N: '95' }, { H: 'Crescent', R: 'Suite', B: 'AI', F: '01/01/2027', T: '31/01/2027', N: 'call' }], { hotel: 'H', room: 'R', meal_plan: 'B', valid_from: 'F', valid_to: 'T', cost: 'N', left: 'L' });
  assert.equal(x.hotels.length, 2); assert.equal(x.rooms.length, 2); assert.equal(x.rates.length, 3); assert.equal(x.availability.length, 1); assert.equal(x.rates[1].hotel_id, 'palm-bay'); assert.equal(x.rates[1].valid_from, '2027-02-01'); assert.equal(x.rates[2].cost, 'call', 'a word stays a word, so the database refuses the row and says why');
});
test('the same row gets the same code on every import, and refers to its hotel by name', () => {
  const m = { entity: 'rates' as const, fields: { hotel_id: 'H', room_id: 'R', valid_from: 'F', valid_to: 'T', cost: 'N' } }; const row = { H: 'Palm Bay ', R: 'Double', F: '1/1/2027', T: '31/1/2027', N: 80 }; const [a] = mapRows([row], m, true), [b] = mapRows([{ ...row, H: 'palm-bay', N: 90 }], m, true); assert.equal(a.id, b.id); assert.equal(a.hotel_id, 'palm-bay'); assert.equal(a.room_id, key('palm-bay', 'Double')); assert.equal(norm('Hôtel  الأقصى'), 'hotel الاقصي');
});
test('a sales order: a part priced for all of it becomes a price for one, and the order always adds up to the booking', () => {
  const sum = (x: { qty: number; unit: number }[]) => Math.round(x.reduce((a, l) => a + l.qty * l.unit, 0) * 100) / 100;
  assert.deepEqual(orderLines([{ title: 'Umrah', start_date: '2027-01-15', qty: 4, price: 4280 }], 4280), [{ name: 'Umrah · 2027-01-15', qty: 4, unit: 1070 }]);
  const odd = orderLines([{ title: 'Flights', qty: 3, price: 1000 }, { title: 'Hotel', qty: 1, price: 250.5 }], 1200); assert.deepEqual(odd[0], { name: 'Flights × 3', qty: 1, unit: 1000 }); assert.deepEqual(odd[2], { name: 'Discount', qty: 1, unit: -50.5 }); assert.equal(sum(odd), 1200);
  assert.equal(sum(orderLines([], 90)), 90); assert.equal(orderLines([{ title: 'Tour', qty: 2, price: 80 }], 80).length, 1);
});
