// The standard drape test on the fabrics that mark the range from fluid to stiff.
import test from 'node:test';
import assert from 'node:assert/strict';
import { drapeCoefficient } from './drape.mjs';
import { createEngine } from '../web/js/sim.js';
test('fluid cloth hangs, stiff cloth stands', async () => { const e = await createEngine(), dc = {}; for (const f of ['crepe', 'jersey', 'poplin', 'denim']) dc[f] = (await drapeCoefficient(f, 0.9, 160, e)).dc; assert.ok(dc.crepe < dc.poplin && dc.jersey < dc.denim && dc.poplin < dc.denim, JSON.stringify(dc)); assert.ok(dc.crepe < 50 && dc.denim > 60, JSON.stringify(dc)); });
