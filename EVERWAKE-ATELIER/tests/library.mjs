// Sews every garment of some groups on the body and checks that it stays on, closes and comes to rest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GARMENTS } from '../web/js/drafts.js';
import { fabricOf } from '../web/js/fabrics.js';
import { sewer } from './help.mjs';

export async function library(gender, kinds) {
  const S = await sewer(gender);
  for (const k of kinds) test(`${GARMENTS[k].name.en} on the ${gender} body`, async () => {
    const g = await S.draft(k), r = await S.sew(g), high = g.pieces.some(p => ['hps', 'neck'].includes(p.place?.ref)), knit = fabricOf(g, 'main').group !== 'woven';
    assert.ok(r.finite); assert.ok(r.hi > (high ? 1.36 : 0.95), `top at ${r.hi.toFixed(2)} m`); assert.ok(r.far < 1, `cloth ${r.far.toFixed(2)} m away`);
    assert.ok(r.strain90 < (k === 'leggings' ? 0.25 : knit ? 0.12 : 0.07), `stretched ${(r.strain90 * 100).toFixed(1)} %`); assert.ok(r.speed < 0.25, `still moving at ${r.speed.toFixed(2)} m/s`);
  });
}
