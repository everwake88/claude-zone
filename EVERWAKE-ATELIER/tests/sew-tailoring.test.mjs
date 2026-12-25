import test from 'node:test';
import assert from 'node:assert/strict';
import { acrossRoll, rollLines } from '../web/js/pattern.js';
import { sewer } from './help.mjs';
const BODY = { male: await sewer('male'), female: await sewer('female') };
const near = (r, g, id, x, y) => { const i = g.pieces.findIndex(p => p.id === id); let at = -1, b = 1e9; for (let v = 0; v < r.mesh.nv; v++) if (r.mesh.pieceOf[v] === i) { const d = Math.hypot(r.mesh.xy[2 * v] - x, r.mesh.xy[2 * v + 1] - y); if (d < b) { b = d; at = v; } } return [0, 1, 2].map(c => r.P[3 * at + c] * 100); };
// height of a point above the outer face of a piece, cm (null when it is not over it)
const above = (r, g, id, p, skip = () => false) => {
  const P = v => [0, 1, 2].map(c => 100 * r.P[3 * v + c]), i = g.pieces.findIndex(q => q.id === id), m = r.mesh; let b = 2.5, h = null;
  for (let t = 0; t < m.nt; t++) { const v = [0, 1, 2].map(k => m.tris[3 * t + k]); if (m.pieceOf[v[0]] !== i || v.some(k => skip(m.xy[2 * k], m.xy[2 * k + 1]))) continue; const [A, B, C] = v.map(P), u = B.map((q, k) => q - A[k]), w = C.map((q, k) => q - A[k]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n) || 1, e = p.map((q, k) => q - A[k]), dot = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2], x = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], bw = dot(x(u, e), n) / l / l, bv = dot(x(e, w), n) / l / l, up = dot(e, n) / l; if (bw < -0.02 || bv < -0.02 || bv + bw > 1.02) continue; if (Math.abs(up) < b) { b = Math.abs(up); h = up; } }
  return h;
};
for (const [gender, kind] of [['male', 'blazer'], ['female', 'blazer'], ['female', 'coat']]) test(`${kind}, ${gender}: both lapels lie back on the chest and the collar stands behind the neck`, async () => {
  const S = BODY[gender], g = await S.draft(kind), r = await S.sew(g), of = id => g.pieces.find(p => p.id === id); assert.ok(r.finite); assert.ok(r.speed < 0.2);
  for (const id of ['frontL', 'frontR']) { // the lapel tip and the point of the chest it folds onto
    const p = of(id), R = rollLines(p)[0], T = p.pts.filter(q => acrossRoll(R, q.x, q.y).over).sort((a, b) => acrossRoll(R, b.x, b.y).d - acrossRoll(R, a.x, a.y).d)[0], { foot, d } = acrossRoll(R, T.x, T.y), a = near(r, g, id, T.x, T.y), b = near(r, g, id, 2 * foot[0] - T.x, 2 * foot[1] - T.y);
    assert.ok(d > 6); assert.ok(Math.hypot(...a.map((q, k) => q - b[k])) < 3.5, `${id}: tip ${Math.hypot(...a.map((q, k) => q - b[k])).toFixed(1)} cm off the chest`); assert.ok(above(r, g, id, a, (x, y) => acrossRoll(R, x, y).over) > 0, `${id}: lapel is outside`);
  }
  const back = near(r, g, 'collar', 0, 0), tip = near(r, g, 'collar', of('collar').pts.find(p => p.id === 'g1').x, of('collar').pts.find(p => p.id === 'g1').y); assert.ok(back[2] < tip[2] - 8, `collar back at ${back[2].toFixed(1)}, front at ${tip[2].toFixed(1)}`);
});
test('a zip opens as far as it is set', async () => {
  const S = BODY.male, gap = async closed => { const g = await S.draft('bomber'), z = g.seams.find(s => s.kind === 'zip'); z.closed = closed; const r = await S.sew(g), s = r.mesh.seams.find(q => q.id === z.id), n = s.pairs.length / 2, at = t => { const i = Math.round(t * (n - 1)), a = s.pairs[2 * i], b = s.pairs[2 * i + 1]; return 100 * Math.hypot(...[0, 1, 2].map(c => r.P[3 * a + c] - r.P[3 * b + c])); }; return [at(0.2), at(0.9)]; };
  const shut = await gap(1), half = await gap(0.5); assert.ok(shut[0] < 1 && shut[1] < 1, `closed: ${shut}`); assert.ok(half[0] < 1, `lower part: ${half[0]}`); assert.ok(half[1] > 1.5, `upper part: ${half[1]}`);
});
test('zips close to the top, neck buttons meet, and collar points lie over the front', async () => {
  const S = BODY.male, piece = (g, r, v) => g.pieces[r.mesh.pieceOf[v]].id, P = (r, v) => [0, 1, 2].map(c => 100 * r.P[3 * v + c]);
  for (const k of ['anorak', 'ziphoodie']) { const g = await S.draft(k), z = g.seams.find(s => s.kind === 'zip'); z.closed = 1; const r = await S.sew(g), q = r.mesh.seams.find(s => s.id === z.id); for (let i = 0; i < q.pairs.length; i += 2) assert.ok(Math.hypot(...P(r, q.pairs[i]).map((x, c) => x - P(r, q.pairs[i + 1])[c])) < 0.5, k); }
  const g = await S.draft('shirt'), r = await S.sew(g, 2); for (const b of g.buttons.filter(b => b.on !== false)) { const [x, y] = [b.a, b.b].map(q => near(r, g, q.piece, q.x, q.y)); assert.ok(Math.hypot(...x.map((v, c) => v - y[c])) < 0.5); }
  let under = 0; for (let v = 0; v < r.mesh.nv; v++) if (piece(g, r, v) === 'fall') for (const id of ['frontL', 'frontR']) { const h = above(r, g, id, P(r, v)); if (h !== null && h < -0.2) under++; } assert.ok(under < 2, `${under} points of the collar are under the front`);
});
test('a tailored collar still sews when one of its fronts was deleted', async () => { const S = BODY.male, g = await S.draft('blazer'), gone = q => q.replace('-', '').startsWith('frontL'); g.pieces = g.pieces.filter(p => p.id !== 'frontL' && p.patchOf !== 'frontL'); g.seams = g.seams.filter(s => ![...s.a, ...s.b].some(q => gone(q) || !g.pieces.some(p => p.id === q.replace('-', '').split(/[:/]/)[0]))); g.buttons = []; assert.ok((await S.sew(g)).finite); });
