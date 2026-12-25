// The inside of a tailored jacket: lining, facing, canvas and shoulder pads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sewer } from './help.mjs';
import { area, bounds, checkSeams, outline } from '../web/js/pattern.js';
import { bonded, padding } from '../web/js/inside.js';
import { cutList, families, opened } from '../web/js/outputs.js';
import { combine, only, without } from '../web/js/outfit.js';
import { buildMesh, locator } from '../web/js/mesh.js';

const S = await sewer('male'), ids = g => g.pieces.map(p => p.id), has = (g, re) => ids(g).filter(k => re.test(k)).length;
const tip = (r, g) => { const q = r.mesh.parts[ids(g).indexOf('frontL')], v = r.mesh.ids('frontL:arm').at(-1); assert.ok(v >= q.v0 && v < q.v0 + q.n); return r.P[3 * v + 1] * 100; };

test('the options add and remove the inside', async () => {
  const full = await S.draft('blazer'), none = await S.draft('blazer', { lining: 0, canvas: 0, pads: 0 });
  assert.equal(has(full, /^lining/), 5); assert.equal(has(full, /^canvas/), 2); assert.equal(has(full, /^facing/), 2); assert.equal(full.pads.length, 2);
  assert.equal(has(none, /^(lining|canvas)/), 0); assert.ok(!none.pads?.length); assert.equal(has(none, /^facing/), 2, 'an open front is always faced');
  const half = await S.draft('blazer', { lining: 1 }), h = g => bounds(outline(g.pieces.find(p => p.id === 'liningB'))).h; assert.ok(h(half) < h(full) * 0.6);
});
test('every seam of the inside fits', async () => {
  for (const k of ['blazer', 'coat']) for (const o of [{}, { pads: 0 }, { pads: 2.5, lining: 1, canvas: 2 }]) { const off = checkSeams(await S.draft(k, o)).filter(s => Math.abs(s.ease) > 0.035); assert.deepEqual(off.map(s => s.id), [], `${k} ${JSON.stringify(o)}`); }
});
test('the cutting table gets every layer, the back lining with its pleat', async () => {
  const g = await S.draft('coat'), f = families(cutList(g)), q = id => f.find(p => p.id === id); assert.equal(q('facingL').qty, 2); assert.equal(q('facingL').fabric, 'main'); assert.equal(q('canvasL').fabric, 'canvas'); assert.equal(q('liningSL').fabric, 'lining'); assert.equal(q('underCollar').fabric, 'main'); assert.equal(q('collarCanvas').fabric, 'canvas');
  const b = g.pieces.find(p => p.id === 'liningB'), o = opened(b); assert.ok(Math.abs(bounds(outline(o)).w - bounds(outline(b)).w - 2.5) < 0.01); const grown = Math.abs(area(outline(o))) - Math.abs(area(outline(b))); assert.ok(Math.abs(grown - 2.5 * bounds(outline(b)).h) < 12, `${grown}`);
});
test('canvas and pads add weight and body only where they lie', async () => {
  const g = await S.draft('blazer'), m = buildMesh(g, 2.4), B = bonded(g, m), at = id => { const q = m.parts[ids(g).indexOf(id)]; let a = 0, n = q.tri.length / 3; for (let t = q.t0; t < q.t0 + n; t++) if (B[6 * t] > 0) a++; return a / n; };
  assert.ok(at('frontL') > 0.3 && at('frontL') < 1); assert.ok(at('back') > 0 && at('back') < 0.3); assert.equal(at('liningB'), 0); assert.equal(at('collar'), 0, 'the collar cloth already counts its own under collar and canvas');
  const P = padding(g); assert.ok(P.get('frontL').length && P.get('back').length === 2 && P.get('sleeveL').length);
});
test('an outfit carries the inside along and gives it back', async () => {
  const a = await S.draft('shirt'), b = await S.draft('blazer'), g = combine([{ pre: '', kind: 'shirt', g: a }, { pre: 'g2_', kind: 'blazer', g: b }]);
  assert.ok(g.tacks.length === 4 && g.tacks.every(t => /^g2_/.test(t.a) && /^g2_/.test(t.b))); assert.ok(g.pads.every(p => p.front.startsWith('g2_') && p.cap.every(c => c.startsWith('g2_')))); assert.equal(g.pieces.find(p => p.id === 'g2_canvasL').bondOf, 'g2_frontL');
  assert.ok(!without(g, 'g2_').pads.length); assert.deepEqual(only(g, 'g2_').pads, b.pads);
});
test('sewn on the body: the lining hangs inside its shell', async () => {
  for (const k of ['blazer', 'coat']) {
    const g = await S.draft(k), r = await S.sew(g, 2.4), m = r.mesh; assert.ok(r.finite); assert.ok(r.strain90 < 0.05, `${r.strain90}`); let out = 0, all = 0;
    for (const p of g.pieces) { if (!p.liningOf || /liningS/.test(p.id)) continue; const q = m.parts[ids(g).indexOf(p.id)], s = m.parts[ids(g).indexOf(p.liningOf)], at = v => [0, 1, 2].map(c => r.P[3 * v + c]);
      for (let v = q.v0; v < q.v0 + q.n; v++) { const a = at(v); let b = 1e9, w = 0; for (let t = 0; t < s.tri.length; t += 3) { const T = [0, 1, 2].map(i => at(s.v0 + s.tri[t + i])), c = [0, 1, 2].map(i => (T[0][i] + T[1][i] + T[2][i]) / 3), d = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]); if (d < b) { b = d; const e = [0, 1, 2].map(i => T[1][i] - T[0][i]), f = [0, 1, 2].map(i => T[2][i] - T[0][i]), n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = Math.hypot(...n) || 1; w = ((a[0] - c[0]) * n[0] + (a[1] - c[1]) * n[1] + (a[2] - c[2]) * n[2]) / l; } } all++; if (w > 0.004) out++; } }
    assert.ok(out / all < 0.01, `${k}: ${out} of ${all} lining points in front of the shell`);
  }
});
test('the lining is never handed to the view in front of its own shell, sleeves included', async () => {
  const g = await S.draft('blazer'), r = await S.sew(g, 2.4), m = r.mesh, at = v => [0, 1, 2].map(c => r.P[3 * v + c] * 100); let out = 0, all = 0; // in a tight crease it lies under the whole crease: only the height over its own spot counts
  for (const p of g.pieces) { if (!p.liningOf) continue; const q = m.parts[ids(g).indexOf(p.id)], s = m.parts[ids(g).indexOf(p.liningOf)], find = locator(s, 3);
    for (let v = 0; v < q.n; v++) { const hit = find(q.xy[2 * v], q.xy[2 * v + 1]); if (!hit || hit[2] < -0.05) continue; const [A, B, C] = [0, 1, 2].map(k => at(s.v0 + s.tri[3 * hit[0] + k])), a = at(q.v0 + v), e = B.map((x, i) => x - A[i]), f = C.map((x, i) => x - A[i]), n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = Math.hypot(...n); all++;
      if (a.reduce((x, y, i) => x + (y - hit[1][0] * A[i] - hit[1][1] * B[i] - hit[1][2] * C[i]) * n[i] / l, 0) > 0.05) out++; } }
  assert.ok(all > 1200 && out / all < 0.003, `${out} of ${all} lining points in front of their own spot`)
});
test('shoulder pads lift the shoulder by about their thickness', async () => {
  const h = []; for (const pads of [0, 2]) { const g = await S.draft('blazer', { pads }); h.push(tip(await S.sew(g, 2.6), g)); } assert.ok(h[1] - h[0] > 1 && h[1] - h[0] < 3.5, `${h.map(x => x.toFixed(1))}`);
});
test('cuffs stay round when the arms come down, also on the coarse mesh phones use', async () => {
  for (const size of ['XS', 'M']) { // both used to fold over at the corner of the sleeve seam
    const W = await sewer('female', size), g = await W.draft('blazer'), r = await W.sew(g, 2.4), m = r.mesh;
    for (const id of ['sleeveL', 'sleeveR']) {
      const q = m.parts[ids(g).indexOf(id)], at = v => [0, 1, 2].map(c => r.P[3 * v + c]), all = [...Array(q.n).keys()].map(i => q.v0 + i), low = Math.min(...all.map(v => m.xy[2 * v + 1])), up = v => m.xy[2 * v + 1] - low, mid = L => [0, 1, 2].map(c => L.reduce((s, v) => s + at(v)[c], 0) / L.length);
      const A = mid(all.filter(v => up(v) < 2.5)), C = mid(all.filter(v => up(v) > 10 && up(v) < 13)), ax = C.map((x, c) => x - A[c]), L2 = ax.reduce((s, x) => s + x * x, 0); let turned = 0;
      for (let t = 0; t < q.tri.length; t += 3) { const v = [0, 1, 2].map(j => q.v0 + q.tri[t + j]); if (v.some(w => up(w) > 9)) continue; const T = v.map(at), e = T[1].map((x, c) => x - T[0][c]), f = T[2].map((x, c) => x - T[0][c]), n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], d = [0, 1, 2].map(c => (T[0][c] + T[1][c] + T[2][c]) / 3 - A[c]), s = d.reduce((u, x, c) => u + x * ax[c], 0) / L2, o = d.map((x, c) => x - s * ax[c]); if (n.reduce((u, x, c) => u + x * o[c], 0) < -0.2 * Math.hypot(...n) * Math.hypot(...o)) turned++; }
      assert.equal(turned, 0, `${size} ${id}: ${turned} triangles face the arm`);
    }
  }
});
