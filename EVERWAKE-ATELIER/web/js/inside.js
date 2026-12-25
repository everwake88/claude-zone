// What is inside a garment: facings, chest canvas, lining and shoulder pads.
//   piece.bondOf    lies on another piece and moves with it (facing, canvas): adds weight and stiffness there
//   piece.liningOf  a cloth of its own that hangs inside another piece
//   g.pads          shoulder pads: hold the shell off the shoulder
import { clone, edgeLength, inside, mirrorPiece, outline, parseRef, refPolyline, splitEdge } from './pattern.js';
import { fabricOf } from './fabrics.js';
import { N, P, S, opt, pairR, piece, splitAt } from './blocks.js';

// ---- options ----
const choice = (id, en, ar, items, def) => ({ ...opt(id, en, ar, 0, items.length - 1, def, 1), items: items.map(q => N(...q)) });
export const INSIDE = {
  lining: d => choice('lining', 'Lining', 'البطانة', [['None', 'بدون'], ['Upper part', 'الجزء العلوي'], ['Full', 'كاملة']], d),
  canvas: d => choice('canvas', 'Chest canvas', 'حشو الصدر', [['None', 'بدون'], ['Half', 'نصفي'], ['Full', 'كامل']], d),
  pads: d => opt('pads', 'Shoulder pads', 'كتافات', 0, 2.5, d, 0.1),
};

// ---- drafting ----
const at = (p, id) => p.pts.find(q => q.id === id), shift = (c, y) => c && [c[0], c[1] + y];
// curve parameter where an edge passes a height
const atY = (p, id, y) => { const i = p.pts.findIndex(q => q.id === id), a = p.pts[i].y, b = p.pts[(i + 1) % p.pts.length].y, up = b > a; let lo = 0, hi = 1; for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (splitEdge(p.pts, i, m).p[1] < y === up) lo = m; else hi = m; } return splitEdge(p.pts, i, (lo + hi) / 2); };
const plain = f => ({ grain: f.grain, layer: f.layer, lines: [], place: { on: f.place.on, at: f.place.at, x: f.place.x, y: f.place.y, ref: f.place.ref, up: f.place.up } });
const twin = (g, L, name, of) => { const R = pairR(L, name), k = L.bondOf ? 'bondOf' : 'liningOf'; R[k] = of; R.layer = piece(g, of).layer; g.pieces.push(L, R); return R; };

// x: { hem: width at the hem, shoulder: length on the shoulder, lining 0-2, canvas 0-2, hemUp, sleeveUp, free: hem hangs loose, pads: cm, head: cm }
export function tailor(g, x = {}) {
  const f = piece(g, 'frontL'), b = piece(g, 'back'), hem = f.pts[0], L = -hem.y, raise = 1, up = x.hemUp ?? 2.4, yH = x.lining === 1 ? at(f, 'arm').y - 14 : hem.y + up, shLen = edgeLength(f.pts, f.pts.findIndex(p => p.id === 'sh')), part = x.shoulder ?? 3.8, sewn = x.lining === 2 && !x.free;
  // the shoulder is divided where the facing ends
  const q = splitAt(f, 'sh', shLen - part), i = f.pts.findIndex(p => p.id === 'sh'), F = q.p; Object.assign(f.pts[i], q.first || {}); f.pts.splice(i + 1, 0, P('shf', ...F, q.second?.c1, q.second?.c2));
  const fx = x.hem ?? 8, c1 = [fx, -L * 0.55], c2 = [fx + 0.6, F[1] - 20], line = [P('a', fx, hem.y, c1, c2), P('b', ...F)], cut = splitEdge(line, 0, (() => { let lo = 0, hi = 1; for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (splitEdge(line, 0, m).p[1] < yH) lo = m; else hi = m; } return (lo + hi) / 2; })()), A = cut.p;
  f.lines.push({ id: 'facing', kind: 'internal', pts: [P('a', fx, hem.y, cut.first.c1, cut.first.c2), P('m', ...A, cut.second.c1, cut.second.c2), P('b', ...F)] });
  const side = atY(f, 'side', yH), sideB = atY(b, 'sideR', yH); if (sewn) { f.lines.push({ id: 'inhem', kind: 'internal', pts: [P('a', ...A), P('b', ...side.p)] }); b.lines.push({ id: 'inhem', kind: 'internal', pts: [P('a', -sideB.p[0], yH), P('b', ...sideB.p)] }); }
  { const R = piece(g, 'frontR'), m = mirrorPiece(f, 'frontR', R.name); m.layer = R.layer; m.place = R.place; m.stiff = f.stiff; m.pair = 'frontL'; g.pieces[g.pieces.indexOf(R)] = m; }
  for (const s of g.seams) if (s.id === 'shoulderL') s.a = ['frontL:sh', 'frontL:shf']; else if (s.id === 'shoulderR') s.a = ['frontR:shf', 'frontR:sh'];
  const front = f.pts.slice(f.pts.findIndex(p => p.id === 'nk')).map(clone), bare = p => { const o = clone(p); delete o.stitch; return o; };
  const hx = hem.c1 ? (() => { let lo = 0, hi = 1; for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (splitEdge(f.pts, 0, m).p[0] < fx) lo = m; else hi = m; } return splitEdge(f.pts, 0, lo); })() : { p: [fx, hem.y] };
  // facing: the inside of the front edge and the visible side of the lapel, cut in the main cloth
  twin(g, { id: 'facingL', name: N('Left front facing', 'سجاف الأمام الأيسر'), ...plain(f), fabric: 'main', bondOf: 'frontL', pts: [P('hem', hem.x, hem.y, hx.first?.c1, hx.first?.c2), P('in', ...hx.p, c1, c2), P('shf', ...F), ...front.map(bare)] }, N('Right front facing', 'سجاف الأمام الأيمن'), 'frontR');
  piece(g, 'facingL').pts[0].sa = piece(g, 'facingR').pts.find(p => p.id === 'hem').sa = hem.sa;
  if (x.canvas) { // hair canvas over the chest and through the lapel, cut without allowance; the full one runs down to the hem
    const cf = at(f, 'cf'), low = atY(f, 'side', at(f, 'arm').y - 6), y = cf.y - 9, bot = x.canvas === 2 ? [P('hem', hem.x, hem.y), P('low', fx + 2.5, hem.y, [fx + 3, hem.y * 0.6], [low.p[0] - 7, low.p[1] - 9])] : [P('low', hem.x, y, [6, y - 1], [low.p[0] - 9, low.p[1] - 6])];
    const L = { id: 'canvasL', name: N('Left chest canvas', 'حشو الصدر الأيسر'), ...plain(f), fabric: 'canvas', bondOf: 'frontL', pts: [...bot, P('side', ...low.p, low.second?.c1, low.second?.c2), ...f.pts.slice(2).map(bare)] }; for (const p of L.pts) p.sa = 0; twin(g, L, N('Right chest canvas', 'حشو الصدر الأيمن'), 'frontR');
  }
  // the collar is a sandwich: its own stiffness already counts the under collar and canvas, so here they are only there to be cut
  const co = piece(g, 'collar'); if (co) for (const [id, nm, fabric, on] of [['underCollar', N('Under collar', 'الياقة السفلية'), co.fabric, true], ['collarCanvas', N('Collar canvas', 'حشو الياقة'), 'canvas', x.canvas]]) if (on) g.pieces.push({ id, name: nm, ...plain(co), grain: 45, fabric, bondOf: 'collar', cutOnly: true, pts: co.pts.map(p => ({ ...bare(p), ...(fabric === 'canvas' ? { sa: 0 } : {}) })) });
  if (x.lining) lining(g, { f, b, A, F, cut, side, sideB, yH, raise, part, sewn, up: x.sleeveUp ?? 2.6 });
  if (x.pads > 0) g.pads = ['L', 'R'].map(s => ({ id: 'pad' + s, front: `front${s}:sh`, back: `back:sh${s}`, cap: [`sleeve${s}:capF`, `sleeve${s}:capB`], t: x.pads, l: x.padL ?? 11.5, w: x.padW ?? 9.5, head: x.head ?? 0.35 }));
}
function lining(g, { f, b, A, F, cut, side, sideB, yH, raise, part, sewn, up }) {
  const arm = at(f, 'arm'), sh = at(f, 'sh'), sa = sewn ? 1 : 2.5, ease = { fabric: 'lining' };
  // front: from the facing to the side, the armhole a little higher so it clears the seam of the shell
  twin(g, { id: 'liningFL', name: N('Left front lining', 'بطانة الأمام الأيسر'), ...plain(f), ...ease, liningOf: 'frontL', pts: [{ ...P('hem', ...A), sa }, P('side', ...side.p, side.second?.c1, shift(side.second?.c2, raise)), P('arm', arm.x, arm.y + raise, shift(arm.c1, raise), arm.c2), P('sh', sh.x, sh.y), P('fac', ...F, cut.second.c2, cut.second.c1)] }, N('Right front lining', 'بطانة الأمام الأيمن'), 'frontR');
  // back: a pleat down the middle gives the arms room; it is cut into the paper and lies closed on the body
  const n = id => at(b, id), nb = piece(g, 'back'), len = edgeLength(nb.pts, nb.pts.findIndex(p => p.id === 'shL')), l = splitAt(nb, 'shL', part), r = splitAt(nb, 'shR', len - part), m = v => [-v[0], v[1]], [a1, a2, a3, a4] = ['armR', 'shR', 'nkR', 'nkL'].map(n);
  g.pieces.push({ id: 'liningB', name: N('Back lining', 'بطانة الظهر'), ...plain(b), ...ease, liningOf: 'back', pleat: 2.5, pts: [{ ...P('hem', -sideB.p[0], yH), sa }, P('sideR', ...sideB.p, sideB.second?.c1, shift(sideB.second?.c2, raise)), P('armR', a1.x, a1.y + raise, shift(a1.c1, raise), a1.c2), P('shR', a2.x, a2.y), P('shR2', ...r.p), clone(a3), clone(a4), clone(n('shL')), P('shL2', ...l.p), P('armL', n('armL').x, n('armL').y, n('armL').c1, shift(n('armL').c2, raise)), P('sideL', n('sideL').x, n('sideL').y + raise, sideB.second && shift(m(sideB.second.c2), raise), sideB.second && m(sideB.second.c1))] });
  const sl = piece(g, 'sleeveL'), [h, ub, cb, cf, uf] = sl.pts, yS = h.y + up, w = ub.x + (cb.x - ub.x) * (yS - ub.y) / (cb.y - ub.y);
  for (const s of ['L', 'R']) { const p = piece(g, 'sleeve' + s); p.turnUp = yS; p.lines.push({ id: 'inhem', kind: 'internal', pts: [P('a', -w, yS), P('b', w, yS)] }); }
  if (sewn) for (const id of ['frontL', 'frontR', 'back']) piece(g, id).turnUp = yH;
  twin(g, { id: 'liningSL', name: N('Left sleeve lining', 'بطانة الكم الأيسر'), ...plain(sl), ...ease, liningOf: 'sleeveL', shrinkV: 1.025, pts: [{ ...P('hem', -w, yS), sa: 2.5 } /* 1.5 cm longer than it lies, so it never pulls the cuff up */, P('ub', w, yS), P('capB', cb.x, cb.y + raise, shift(cb.c1, raise), shift(cb.c2, -0.9)), P('capF', cf.x, cf.y - 0.9, shift(cf.c1, -0.9), shift(cf.c2, raise)), P('uf', uf.x, uf.y + raise)] }, N('Right sleeve lining', 'بطانة الكم الأيمن'), 'sleeveR');
  const q = g.seams; q.push(S('inNeck', ['liningB:nkR', 'liningB:nkL'], ['back:nkR', 'back:nkL']), S('inNeckL', ['frontL:shf'], ['-liningB:shL']), S('inNeckR', ['frontR:shf'], ['-liningB:shR2']), S('inFaceL', ['liningFL:fac'], ['-frontL/facing:1']), S('inFaceR', ['liningFR:fac'], ['frontR/facing:1']), S('inShL', ['liningFL:sh'], ['-liningB:shL2']), S('inShR', ['liningFR:sh'], ['-liningB:shR']), S('inSideL', ['liningFL:side'], ['-liningB:sideL']), S('inSideR', ['liningFR:side'], ['-liningB:sideR']));
  for (const s of ['L', 'R']) q.push(S('inArmF' + s, [`liningF${s}:arm`], [`-liningS${s}:capF`]), S('inArmB' + s, [`liningB:arm${s}`], [`-liningS${s}:capB`]), S('inUnder' + s, [`liningS${s}:ub`], [`-liningS${s}:uf`]), S('inCuff' + s, [`liningS${s}:hem`], [`sleeve${s}/inhem:0`]));
  // loose stitches hold the lining to the armhole all the way round
  g.tacks = ['L', 'R'].flatMap(s => [{ a: `front${s}:arm`, b: `liningF${s}:arm` }, { a: `back:arm${s}`, b: `liningB:arm${s}` }]);
  if (sewn) q.push(S('inHemL', ['liningFL:hem'], ['frontL/inhem:0']), S('inHemR', ['liningFR:hem'], ['-frontR/inhem:0']), S('inHemB', ['liningB:hem'], ['back/inhem:0']));
}

// ---- on the body ----
export const hangs = g => g.pieces.some(p => p.liningOf);
const ease = t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
// how far the pads hold each piece off the body, cm: Map(piece id -> [(x, y) => cm])
export function padding(g) {
  const o = new Map(), put = (id, fn) => o.set(id, [...(o.get(id) || []), fn]);
  for (const q of g.pads || []) {
    for (const r of [q.front, q.back]) { const e = refPolyline(g, r); if (!e) continue; let T = e[0], K = e.at(-1); if (Math.abs(K[0]) > Math.abs(T[0])) [T, K] = [K, T]; const l = Math.hypot(K[0] - T[0], K[1] - T[1]) || 1, d = [(K[0] - T[0]) / l, (K[1] - T[1]) / l], n = d[0] > 0 ? [d[1], -d[0]] : [-d[1], d[0]];
      put(parseRef(r).piece, (x, y) => { const a = x - T[0], b = y - T[1]; return q.t * (1 - ease(Math.hypot(Math.max(0, a * d[0] + b * d[1]) / q.l, (a * n[0] + b * n[1]) / q.w))); }); }
    const caps = q.cap.map(r => { const e = refPolyline(g, r); return e && (Math.abs(e.at(-1)[0]) < Math.abs(e[0][0]) ? e.slice().reverse() : e); }).filter(Boolean); // each half of the sleeve cap, from its top down
    if (caps.length) put(parseRef(q.cap[0]).piece, (x, y) => { let D = 99, s = 0; for (const c of caps) { let t = 0; for (let k = 1; k < c.length; k++) { const [ax, ay] = c[k - 1], dx = c[k][0] - ax, dy = c[k][1] - ay, l = Math.hypot(dx, dy); if (!l) continue; const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l / l)), e = Math.hypot(x - ax - u * dx, y - ay - u * dy); if (e < D) { D = e; s = t + u * l; } t += l; } } return Math.max(q.t * (1 - ease(Math.hypot(D / 2.8, s / q.w))), q.head * (1 - ease(D / 4)) * (1 - ease(s / 12))); }); // the pad reaches a little into the sleeve, a strip of wadding fills its head
  }
  return o;
}
// what bonded pieces and pads add to each triangle: weight g/m², bending µN·m along warp and weft, tension and shear N/m
export function bonded(g, mesh) {
  const on = new Map(); for (const p of g.pieces) if (p.bondOf && !p.cutOnly) on.set(p.bondOf, [...(on.get(p.bondOf) || []), { poly: outline(p, 12), f: fabricOf(g, p.fabric), k: p.stiff || 1 }]);
  const pads = padding(g), firm = g.pieces.some(p => p.turnUp != null); if (!on.size && !pads.size && !firm) return null; const o = new Float32Array(mesh.nt * 6);
  g.pieces.forEach((p, pi) => { const L = on.get(p.id) || [], D = pads.get(p.id) || [], m = mesh.parts[pi]; if (!L.length && !D.length && p.turnUp == null) return; const F = fabricOf(g, p.fabric); for (let t = 0; t < m.tri.length / 3; t++) { let x = 0, y = 0; for (let k = 0; k < 3; k++) { x += m.xy[2 * m.tri[3 * t + k]] / 3; y += m.xy[2 * m.tri[3 * t + k] + 1] / 3; } const j = 6 * (m.t0 + t), add = (a, b, c, d, e, h) => { o[j] += a; o[j + 1] += b; o[j + 2] += c; o[j + 3] += d; o[j + 4] += e; o[j + 5] += h; }; for (const { poly, f, k } of L) if (inside(poly, x, y)) add(f.gsm, f.bendWarp * k, f.bendWeft * k, f.warp, f.weft, f.shear); if (y < p.turnUp) add(F.gsm, F.bendWarp * 7, F.bendWeft * 7, 0, 0, 0); /* a turned-up hem: two layers held together bend like one twice as thick, 8 times as stiff */ const d = Math.max(0, ...D.map(q => q(x, y))); if (d > 0.05) add(120 * d, 90 * d, 90 * d, 0, 0, 0); } }); return o;
}
