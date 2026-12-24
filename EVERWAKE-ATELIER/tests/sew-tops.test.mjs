import test from 'node:test';
import assert from 'node:assert/strict';
import { sewer, sleeveOff } from './help.mjs';
const S = await sewer('male');
// hem and top heights in metres on a male M
const want = { tshirt: [0.75, 0.9, 1.45], polo: [0.75, 0.9, 1.45], shirt: [0.68, 0.85, 1.45], hoodie: [0.68, 0.85, 1.6], bomber: [0.68, 0.88, 1.45], thobe: [0, 0.2, 1.45] };
for (const [k, [a, b, top]] of Object.entries(want)) test(`${k} sews, settles and hangs from the shoulders`, async () => { const g = await S.draft(k), r = await S.sew(g); assert.ok(r.finite); assert.ok(r.lo > a && r.lo < b, `hem at ${r.lo.toFixed(2)}`); assert.ok(r.hi > top, `top at ${r.hi.toFixed(2)}`); assert.ok(r.far < 0.9); assert.ok(r.strain90 < 0.1, `strain ${r.strain90}`); assert.ok(r.speed < 0.2, `still moving at ${r.speed}`); for (const id of g.pieces.filter(p => /^(sleeve|cuff)/.test(p.id)).map(p => p.id)) assert.ok(sleeveOff(r, g, id) < 5, `${id} is ${sleeveOff(r, g, id).toFixed(1)} cm from the arm`); });
