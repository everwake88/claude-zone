// The hand on the cloth, and the mannequin in motion.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sewer } from './help.mjs';

const F = await sewer('female'), M = await sewer('male');
const top = c => { const X = c.cloth.positions(); let y = -9; for (let i = 1; i < X.length; i += 3) y = Math.max(y, X[i]); return y; }, hip = c => c.posed.joints.pelvis[1];
// edges folded back on themselves, all over the garment
const folds = (c, g) => { const m = c.cloth.mesh, X = c.cloth.positions(); let n = 0; g.pieces.forEach((p, i) => { const q = m.parts[i]; if (!q?.n) return; const E = new Map(), N = []; for (let t = 0; t < q.tri.length / 3; t++) { const T = [0, 1, 2].map(j => q.v0 + q.tri[3 * t + j]), P = T.map(v => [X[3 * v], X[3 * v + 1], X[3 * v + 2]]), u = P[1].map((x, d) => x - P[0][d]), w = P[2].map((x, d) => x - P[0][d]), z = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...z) || 1; N.push(z.map(x => x / l)); for (let j = 0; j < 3; j++) { const a = q.tri[3 * t + j], b = q.tri[3 * t + (j + 1) % 3], e = Math.min(a, b) + '_' + Math.max(a, b); E.has(e) ? E.get(e).push(t) : E.set(e, [t]); } } for (const l of E.values()) if (l.length > 1 && N[l[0]].reduce((x, y, k) => x + y * N[l[1]][k], 0) < -0.2) n++; }); return n; };

test('cloth pulled by hand follows, does not tear, and falls back without a tangle', async () => {
  const c = M.core, g = await M.draft('tshirt'), r = await M.sew(g), before = c.cloth.positions().slice(), was = folds(c, g), X = before; let b = 0, bd = 9; for (let i = 0; i < X.length / 3; i++) { const d = Math.hypot(X[3 * i] - 0.08, X[3 * i + 1] - r.lo - 0.02, (X[3 * i + 2] - 0.2) * 0.4); if (d < bd) { bd = d; b = i; } }
  const p = [X[3 * b], X[3 * b + 1], X[3 * b + 2]]; c.grab({ p }); const job = c.job; c.stop(); let over = false; const step = () => { if (!over && job.next().stage === 'done') over = true; };
  for (let i = 1; i <= 15; i++) { c.pull({ p: [p[0], p[1] + 0.35 * i / 15, p[2] + 0.1 * i / 15] }); step(); } for (let i = 0; i < 30; i++) step();
  const held = c.cloth.positions(), up = held[3 * b + 1] - p[1]; assert.ok(up > 0.12, `the cloth follows the hand: ${(up * 100).toFixed(0)} cm`); assert.ok(held.every(Number.isFinite));
  c.drop(); c.stop(); for (let i = 0; i < 260; i++) step(); const X2 = c.cloth.positions(); let far = 0; for (let i = 0; i < X2.length; i += 3) far = Math.max(far, Math.hypot(X2[i] - before[i], X2[i + 1] - before[i + 1], X2[i + 2] - before[i + 2]));
  assert.ok(folds(c, g) <= was + 8, `${folds(c, g)} folded edges after, ${was} before`); assert.ok(far < 0.14, `nothing is left hanging: ${(far * 100).toFixed(1)} cm`);
});
test('waistbands hold while the body walks and jogs, and the round closes', async () => {
  for (const [k, name] of [['circle', 'walk'], ['pencil', 'walk'], ['circle', 'jog']]) {
    const c = F.core, g = await F.draft(k); await F.sew(g); const a = top(c) - hip(c), m = await F.clip({ t: 'walk', name }); assert.equal(m.name, name); const slip = (a - top(c) + hip(c)) * 100; assert.ok(slip < 2.6, `${k} ${name}: slid ${slip.toFixed(1)} cm`);
    const R = m.frames, jump = (p, q) => { let s = 0; for (let i = 0; i < p.length; i += 3) s = Math.max(s, Math.hypot(p[i] - q[i], p[i + 1] - q[i + 1], p[i + 2] - q[i + 2])); return s; }, most = L => Math.max(...L.slice(1).map((f, i) => jump(L[i], f))); assert.ok(R.length >= 20); for (const [what, L] of [['cloth', R], ['body', m.body]]) assert.ok(jump(L.at(-1), L[0]) < most(L) * 1.3 + 0.002, `${k} ${name}: the last picture of the ${what} runs into the first, ${(jump(L.at(-1), L[0]) * 100).toFixed(1)} cm against ${(most(L) * 100).toFixed(1)} cm`);
    await F.clip({ t: 'setPose', name: 'stand' });
  }
});
test('sitting: the seat carries the body and the skirt lies over the lap', async () => {
  const c = F.core, g = await F.draft('aline'); await F.sew(g); const y0 = hip(c); await F.clip({ t: 'setPose', name: 'sit' }); const seat = c.cloth.o.seat; assert.ok(seat && seat.top > 0.25 && seat.top < 0.7); assert.ok(y0 - hip(c) > 0.2, 'the hips come down');
  const X = c.cloth.positions(); let under = 0, n = 0; for (let i = 0; i < X.length; i += 3) { n++; if (Math.hypot(X[i] - seat.x, X[i + 2] - seat.z) < seat.r - 0.02 && X[i + 1] < seat.top - 0.02) under++; } assert.ok(under / n < 0.01, `${under} of ${n} points inside the seat`);
  await F.clip({ t: 'setPose', name: 'stand' }); assert.ok(!c.cloth.o.seat, 'the seat leaves with the pose'); assert.ok(Math.abs(hip(c) - y0) < 0.02);
});
