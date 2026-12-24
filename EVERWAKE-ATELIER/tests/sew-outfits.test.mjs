import test from 'node:test';
import assert from 'node:assert/strict';
import { sewer, sleeveOff } from './help.mjs';
const S = await sewer('male');
for (const kinds of [['tshirt', 'jeans'], ['tshirt', 'bomber'], ['tshirt', 'jeans', 'bomber'], ['shirt', 'puffer']]) test(kinds.join(' + '), async () => { const g = await S.wear(...kinds), r = await S.sew(g); assert.ok(r.finite); assert.ok(r.strain90 < 0.1, `strain ${r.strain90}`); assert.ok(r.speed < 0.25, `still moving at ${r.speed}`); for (const p of g.pieces) if (/(^|_)(sleeve|cuff)/.test(p.id)) assert.ok(sleeveOff(r, g, p.id) < 5, `${p.id} is ${sleeveOff(r, g, p.id).toFixed(1)} cm from the arm`); });
