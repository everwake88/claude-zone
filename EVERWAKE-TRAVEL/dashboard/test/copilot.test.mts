import test from 'node:test'; import assert from 'node:assert/strict';
import { figures, inside, redact, slim, unmatched } from '../src/lib/copilot-core.ts';
test('cost and profit never reach somebody who may not see them, at any depth', () => {
  const v = redact({ total: 500, cost: 400, money: { balance: 10, profit: 90, supplier_owed: 5 }, hotels: [{ options: [{ price: 283, source_cost: 246, priced: { nights: [{ cost: 82 }] } }] }], report: { margin_pct: 12, gross_profit: 3, sales: 9 } });
  assert.deepEqual(v, { total: 500, money: { balance: 10 }, hotels: [{ options: [{ price: 283 }] }], report: { sales: 9 } });
});
test('empty values and the price arithmetic are left out of what the model reads', () => assert.deepEqual(slim({ a: null, b: '', c: [], d: 0, e: false, priced: { x: 1 }, f: [{ g: null, h: 1 }] }), { d: 0, e: false, f: [{ h: 1 }] }));
test('figures are read in Western and Arabic digits, not in dates, codes, links or phones', () => { assert.deepEqual(figures('الإجمالي ١٬٢٥٠ دولار و 3,400.50 في 2027-02-01 لحجز B-1042، [اسم](/customers/123456)، 09:30، +201001234567'), [1250, 3400.5]); });
test('a figure that nobody looked up is caught; listed ones and their plain sum are not', () => {
  const src = ['{"total": 1250.00, "balance": 875, "left": 6}']; assert.deepEqual(unmatched('1,250 USD, 875 left to pay, in 2027', src), []); assert.deepEqual(unmatched('It is 1,300 USD', src), [1300]); assert.deepEqual(unmatched('1,250 and 875, together 2,125', src), []); assert.deepEqual(unmatched('٨٧٥ و ٩٩٩', src), [999]);
});
test('an answer can only link into this dashboard', () => { for (const x of ['/bookings/9b-1#money', '/inbox?c=12', '/customers/abc', '/leads?lead=1']) assert.ok(inside(x), x); for (const x of ['https://evil.example', '//evil.example/bookings', 'javascript:alert(1)', '/api/export/customers', '/login?next=//x', '/bookings\\evil']) assert.ok(!inside(x), x); });
