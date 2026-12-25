// The smooth surface the cloth is drawn on, and what follows a change made by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { measures } from './help.mjs';
import { draft } from '../web/js/drafts.js';
import { fineMesh, fineMove, fineWeld } from '../web/js/fine.js';
import { follow } from '../web/js/inside.js';
import { buildMesh } from '../web/js/mesh.js';
import { chainLength, checkSeams, clone, outline } from '../web/js/pattern.js';
import { cutList } from '../web/js/outputs.js';
import { syncPair } from '../web/js/plan.js';

const M = await measures('male', 'M'), get = (g, id) => g.pieces.find(p => p.id === id), at = (g, id, k) => get(g, id).pts.find(q => q.id === k);
const flat = m => { const P = new Float32Array(m.nv * 3); for (let i = 0; i < m.nv; i++) { P[3 * i] = m.xy[2 * i] / 100; P[3 * i + 1] = m.xy[2 * i + 1] / 100; } return P; };

test('the drawn surface has four triangles for one, and flat cloth stays flat', () => {
  const m = buildMesh(draft('tshirt', M, {}), 2.4), f = fineMesh(m); assert.equal(f.tris.length, m.tris.length * 4); fineWeld(f, Int32Array.from({ length: m.nv }, (_, i) => i)); const P = fineMove(f, flat(m)); let off = 0; for (let i = 0; i < f.nv; i++) off = Math.max(off, Math.abs(P[3 * i + 2]), Math.abs(P[3 * i] * 100 - f.xy[2 * i]), Math.abs(P[3 * i + 1] * 100 - f.xy[2 * i + 1])); assert.ok(off < 0.35, `${off}`);
});
test('smoothing rounds a fold but opens no seam', () => {
  const g = draft('tshirt', M, {}), m = buildMesh(g, 2.4), group = Int32Array.from({ length: m.nv }, (_, i) => i), find = i => { while (group[i] !== i) i = group[i]; return i; }; for (const s of m.seams) for (let i = 0; i < s.pairs.length; i += 2) group[find(s.pairs[i])] = find(s.pairs[i + 1]); for (let i = 0; i < m.nv; i++) group[i] = find(i);
  const f = fineMesh(m), w = fineWeld(f, group), P = flat(m); for (let i = 0; i < m.nv; i++) P[3 * i + 2] = 0.01 * Math.sin(P[3 * i] * 90); for (let i = 0; i < m.nv; i++) if (group[i] !== i) for (let c = 0; c < 3; c++) P[3 * i + c] = P[3 * group[i] + c]; const Q = fineMove(f, P); let gap = 0, bad = 0; for (let i = 0; i < f.nv; i++) { const j = w[i]; if (j !== i) gap = Math.max(gap, Math.hypot(Q[3 * i] - Q[3 * j], Q[3 * i + 1] - Q[3 * j + 1], Q[3 * i + 2] - Q[3 * j + 2])); if (!Number.isFinite(Q[3 * i])) bad++; } assert.equal(bad, 0); assert.ok(gap < 1e-5, `${gap}`);
});
test('facing, canvas and lining follow a front changed by hand', () => {
  for (const k of ['blazer', 'bomber']) {
    const g = draft(k, M, {}), fit = g => Object.fromEntries(g.seams.filter(s => /^in[A-Z]/.test(s.id)).map(s => [s.id, chainLength(g, s.a) - chainLength(g, s.b)])), was = fit(g), b = clone(g); at(g, 'frontL', 'side').x += 3; at(g, 'frontL', 'hem').y -= 5; syncPair(get(g, 'frontL'), get(g, 'frontR')); follow(g, b); const now = fit(g);
    for (const s of ['inFaceL', 'inFaceR', 'inHemL', 'inHemR', 'inNeckL', 'inArmFL', 'inCuffL']) assert.ok(Math.abs(now[s] - was[s]) < 0.12, `${k} ${s}: ${was[s].toFixed(2)} became ${now[s].toFixed(2)}`); assert.ok(at(g, 'facingL', 'hem').y < at(b, 'facingL', 'hem').y - 4.5); assert.ok(at(g, 'liningFL', 'side').x > at(b, 'liningFL', 'side').x + 2.5); assert.deepEqual(get(g, 'liningB').pts, get(b, 'liningB').pts, 'the back was not touched');
  }
});
test('nothing moves when nothing was changed, and a lining put by hand stays put', () => {
  const g = draft('blazer', M, {}), b = clone(g); follow(g, b); assert.deepEqual(g, b); at(g, 'liningFL', 'side').x -= 1; const mine = clone(get(g, 'liningFL').pts); at(g, 'frontL', 'side').x += 2; follow(g, b); assert.deepEqual(get(g, 'liningFL').pts, mine);
});
test('bomber and varsity: a quilted lining, cut like any other but part of its shell', () => {
  for (const k of ['bomber', 'varsity']) { const g = draft(k, M, {}), L = g.pieces.filter(p => p.backing), cut = cutList(g).map(p => p.id); assert.equal(L.length, 5); assert.ok(L.every(p => p.bondOf && !p.liningOf && p.fabric === 'lining' && cut.includes(p.id))); assert.deepEqual(checkSeams(g).filter(s => /^in[A-Z]/.test(s.id) && Math.abs(s.ease) > 0.035), []); const m = buildMesh(g, 2.4); assert.ok(L.every(p => !m.parts[g.pieces.indexOf(p)].n), 'it adds nothing to sew on the body'); assert.ok(!draft(k, M, { lining: 0 }).pieces.some(p => p.backing || /^facing/.test(p.id))); }
});
test('jeans: scoop pockets, yoke and one fly', () => {
  const g = draft('jeans', M, {}), ids = id => (get(g, id).lines || []).map(l => l.id), L = ids('frontL'), R = ids('frontR'); const solo = get(g, 'frontL').lines.filter(l => l.solo); assert.equal(solo.length, 1); assert.ok(!R.includes(solo[0].id)); assert.ok(L.length > 1 && R.length === L.length - 1); for (const p of g.pieces) for (const l of p.lines || []) if (l.seam) for (const q of l.pts) { const o = outline(p), xs = o.map(a => a[0]), ys = o.map(a => a[1]); assert.ok(q.x > Math.min(...xs) - 0.1 && q.x < Math.max(...xs) + 0.1 && q.y > Math.min(...ys) - 0.1 && q.y < Math.max(...ys) + 0.1, `${p.id} ${l.id}`); }
});
