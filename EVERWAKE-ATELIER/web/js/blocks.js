// Building blocks for pattern drafting: every garment is drawn from body measurements (cm) and design options.
import { along, edgeLength, flattenEdge, mirrorPiece, chainLength, splitEdge, outline } from './pattern.js';
export { chainLength };

export const P = (id, x, y, c1, c2) => { const p = { id, x, y }; if (c1) p.c1 = c1; if (c2) p.c2 = c2; return p; };
export const N = (en, ar) => ({ en, ar });
export const elen = (piece, id) => edgeLength(piece.pts, piece.pts.findIndex(p => p.id === id));

// front or back of an upper garment, drawn from the outside. y = 0 is the neck point of the shoulder.
export function bodice(id, name, o) {
  const f = o.side === 'front', a = f ? 'L' : 'R', b = f ? 'R' : 'L';
  const { W, L, S, nw, drop, slope, AD, inset = 1.4, hemW = W, waistW, waistY, hemDrop = 0 } = o;
  const xc = S / 2 - inset, mid = -slope - (AD - slope) * 0.56;
  const arm = (s, up) => up ? P('arm' + s, W / 2, -AD, [Math.max(xc, W / 2 - (W / 2 - xc) * 1.02), -AD], [xc, mid]) : P('arm' + s, -S / 2, -slope, [-xc, mid], [-Math.max(xc, W / 2 - (W / 2 - xc) * 1.02), -AD]);
  const side = (s, up) => { const q = up ? P('side' + s, hemW / 2, -L) : P('side' + s, -W / 2, -AD); if (waistW) { const k = waistW / 2 - (W + hemW) / 4, sg = up ? 1 : -1, y = waistY; void y; const c1 = [sg * (hemW / 2 + k * 1.33), -L + (L - AD) * 0.36], c2 = [sg * (W / 2 + k * 1.33), -AD - (L - AD) * 0.36]; if (up) { q.c1 = c1; q.c2 = c2; } else { q.c1 = c2; q.c2 = c1; } } return q; };
  const nk1 = o.vneck ? P('nk' + a, nw / 2, 0, [nw / 2 - 0.6, -drop * 0.35], [nw * 0.12, -drop * 0.86]) : P('nk' + a, nw / 2, 0, [nw / 2 - 0.2, -drop * 0.62], [nw * 0.29, -drop]);
  const nk2 = o.vneck ? P('nk' + b, 0, -drop, [-nw * 0.12, -drop * 0.86], [-nw / 2 + 0.6, -drop * 0.35]) : P('nk' + b, 0, -drop, [-nw * 0.29, -drop], [-nw / 2 + 0.2, -drop * 0.62]);
  const hem = P('hem', -hemW / 2, -L); if (hemDrop) { hem.c1 = [-hemW * 0.28, -L - hemDrop]; hem.c2 = [hemW * 0.28, -L - hemDrop]; }
  const p = { id, name, pts: [hem, side(a, true), arm(a, true), P('sh' + a, S / 2, -slope), nk1, nk2, P('sh' + b, -nw / 2, 0), arm(b, false), side(b, false)], lines: [], grain: 0, fabric: o.fabric || 'main', layer: o.layer || 0, place: { on: 'torso', at: f ? 0 : 0.5, x: 0, y: 0, ref: 'hps', gap: o.gap ?? 2 } };
  for (const e of ['hem']) p.pts.find(q => q.id === e).sa = o.hemSA ?? 2.5;
  return p;
}

// left sleeve, seen from the outside: the front of the arm is on the drawing's left
export function sleeve(id, name, o) {
  const make = H => { const { B, hemW, L } = o, k = B / 2; return { id, name, pts: [{ ...P('hem', -hemW / 2, -L), sa: o.hemSA ?? 2.5 }, P('ub', hemW / 2, -L), P('capB', k, -H, [k * 0.6, -H * 1.02], [k * 0.56, 0]), P('capF', 0, 0, [-k * 0.5, 0], [-k * 0.64, -H * 1.04]), P('uf', -k, -H)], lines: [], grain: 0, fabric: o.fabric || 'main', layer: o.layer || 0, place: { on: 'armL', at: 0, x: 0, y: 0, up: o.up ?? 3, gap: o.gap ?? 1.6 } }; };
  const want = o.armhole * (1 + (o.ease ?? 0.015)), len = H => { const p = make(H); return elen(p, 'capB') + elen(p, 'capF'); };
  let lo = 2, hi = 22; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (len(m) < want) lo = m; else hi = m; }
  return make((lo + hi) / 2);
}
export const strip = (id, name, w, h, o = {}) => ({ id, name, pts: [P('bot', -w / 2, 0), P('r', w / 2, 0), P('top', w / 2, h), P('l', -w / 2, h)], lines: [], grain: 0, fabric: 'main', layer: 0, ...o });

export const S = (id, a, b, x = {}) => ({ id, a, b, ...x });
export const torsoSeams = () => [S('shoulderL', ['front:shL'], ['-back:shL']), S('shoulderR', ['front:shR'], ['-back:shR']), S('sideL', ['front:sideL'], ['-back:sideL']), S('sideR', ['front:sideR'], ['-back:sideR'])];
export const sleeveSeams = () => ['L', 'R'].flatMap(s => [S('armF' + s, ['front:arm' + s], [`-sleeve${s}:capF`]), S('armB' + s, ['back:arm' + s], [`-sleeve${s}:capB`]), S('under' + s, [`sleeve${s}:ub`], [`-sleeve${s}:uf`])]);
export const NECK = ['front:nkL', 'front:nkR', 'back:nkR', 'back:nkL'];
export const HEM = ['front:hem', 'back:hem'];
export const pairR = (l, name, on) => { const r = mirrorPiece(l, l.id.replace(/L$/, 'R'), name); r.place = { ...l.place, on: on || l.place.on.replace(/L$/, 'R') }; r.pair = l.id; l.pair = r.id; return r; };
export const opt = (id, en, ar, min, max, def, step = 0.5) => ({ id, name: N(en, ar), min, max, def, step });

export function topBase(m, o) {
  const W = (m.chest + o.ease) / 2, sh = m.shoulder + (o.dropShoulder || 0), slope = m.shoulder * 0.105 + (o.dropShoulder || 0) * 0.22, AD = m.chest * 0.125 + (m.gender === 'male' ? 12.6 : 11.4) + (o.ease - 8) * 0.1 + (o.depth || 0);
  const nw = m.neck * 0.42 + (o.neckW || 0);
  return { W, S: sh, slope: Math.max(1, slope - (o.pads || 0) * 0.75), AD: AD + (o.pads || 0) * 0.15, nw }; // pads need room: a squarer shoulder
}

// ---- building blocks ----------------------------------------------------
export const lenOpt = (def, min = 40, max = 160) => opt('length', 'Body length', 'طول الجسم', min, max, def);
export const O = {
  ease: d => opt('ease', 'Chest ease', 'راحة الصدر', -8, 60, d), sleeve: (d, a = 8, b = 72) => opt('sleeve', 'Sleeve length', 'طول الكم', a, b, d), sleeveW: d => opt('sleeveW', 'Sleeve width', 'عرض الكم', -6, 24, d),
  drop: d => opt('drop', 'Dropped shoulder', 'نزول الكتف', 0, 14, d), neckDrop: d => opt('neckDrop', 'Neck depth', 'عمق الرقبة', 4, 24, d), neckW: d => opt('neckW', 'Neck width', 'عرض الرقبة', -2, 14, d),
  hem: (d, a = -20, b = 90) => opt('hem', 'Hem flare', 'اتساع الذيل', a, b, d),
};
export const fixed = v => (typeof v === 'function' ? v : () => v);

export function top(m, o, x = {}) {
  const b = topBase(m, { ease: o.ease, dropShoulder: o.drop || 0, neckW: o.neckW || 0, depth: x.depth, pads: x.pads }), L = o.length || fixed(x.length)(m), hemW = b.W + (o.hem || 0) / 2;
  const common = { ...b, L, hemW, waistW: x.waistW, gap: x.gap, hemSA: x.hemSA, layer: x.layer, hemDrop: x.hemDrop };
  const front = bodice('front', N('Front', 'الأمام'), { side: 'front', ...common, drop: o.neckDrop, inset: x.insetF ?? 1.7, vneck: x.vneck }), back = bodice('back', N('Back', 'الظهر'), { side: 'back', ...common, drop: x.backDrop ?? 2, inset: x.insetB ?? 0.9 });
  const g = { pieces: [front, back], seams: torsoSeams() };
  if (o.sleeve) {
    const arm = elen(front, 'armL') + elen(back, 'armL'), B = m.bicep + (x.arm ?? 5) + o.ease * 0.2 + o.sleeveW, wrist = x.cuffW ? x.cuffW(m) : m.wrist + 10, t = Math.min(1, Math.max(0, (o.sleeve - 14) / 46));
    const sL = sleeve('sleeveL', N('Left sleeve', 'الكم الأيسر'), { B, hemW: x.sleeveHem ? x.sleeveHem(B) : B * 0.94 + (wrist - B * 0.94) * t, L: o.sleeve, armhole: arm, ease: x.capEase, hemSA: x.sleeveSA, gap: x.sleeveGap, layer: x.layer, fabric: x.sleeveFabric });
    g.pieces.push(sL, pairR(sL, N('Right sleeve', 'الكم الأيمن'))); g.seams.push(...sleeveSeams());
  }
  return g;
}
export const piece = (g, id) => g.pieces.find(p => p.id === id);
export const longSleeve = m => m.arm + 1.5;

export function cuffs(g, m, o = {}) {
  const hemW = elen(piece(g, 'sleeveL'), 'hem'), w = o.w ? o.w(m) : hemW * 0.72, sl = piece(g, 'sleeveL'), len = -sl.pts[0].y;
  const c = strip('cuffL', N('Left cuff', 'الأسورة اليسرى'), w, o.h ?? 6, { fabric: o.fabric || 'trim', stiff: o.stiff, place: { on: 'armL', at: 0, x: 0, y: (o.h ?? 6) + len, up: sl.place.up, gap: 1.2, group: 'cuff' } });
  g.pieces.push(c, pairR(c, N('Right cuff', 'الأسورة اليمنى')));
  for (const s of ['L', 'R']) g.seams.push(S('cuff' + s, [`sleeve${s}:hem`], [`-cuff${s}:top`]), S('cuffEnd' + s, [`cuff${s}:r`], [`-cuff${s}:l`]));
}
export function hemBand(g, h, ratio, fabric = 'trim', chain = HEM, open = false) {
  const n = chainLength(g, chain), w = n * ratio, L = -piece(g, chain[0].split(':')[0]).pts[0].y;
  g.pieces.push(strip('hemBand', N('Hem band', 'حزام الذيل'), w, h, { fabric, place: { on: 'torso', at: open ? 0.5 : 0.75, x: open ? 0 : -w / 2, y: h, ref: 'hps', dy: -L, gap: 2.2, group: 'band' } }));
  g.seams.push(S('band', chain, ['-hemBand:top'])); if (!open) g.seams.push(S('bandEnd', ['hemBand:r'], ['-hemBand:l']));
}
// a piece laid on top of another and stitched down along some of its edges
export function patch(g, parent, id, name, pts, sewn, x = {}) {
  const p = piece(g, parent), q = { id, name, pts: pts.map(a => P(...a)), lines: [], grain: 0, fabric: x.fabric || 'main', layer: (p.layer || 0) + 1, place: { ...p.place, gap: (p.place.gap ?? 2) + 0.9, solo: true }, patchOf: parent, ...(x.piece || {}) };
  p.lines.push({ id, kind: 'stitch', closed: true, patch: true, pts: q.pts.map(a => ({ ...a })) }); g.pieces.push(q);
  for (const e of sewn) g.seams.push(S(id + '-' + e, [`${id}:${e}`], [`${parent}/${id}:${q.pts.findIndex(a => a.id === e)}`], { patch: true }));
  return q;
}
// front opening: replaces the front by two halves that overlap by 2×ext at the centre
export function openFront(g, ext = 1.75, kind = 'button', x = {}) {
  const f = piece(g, 'front'), i0 = f.pts.findIndex(p => p.id === 'nkR'), left = f.pts.slice(1, i0).map(p => ({ ...p, id: p.id.replace(/L$/, '') })), hem = f.pts[0], cy = f.pts[i0].y, mid = hem.c1 ? splitEdge(f.pts, 0, 0.5) : null, L = { ...f, id: 'frontL', name: N('Left front', 'الأمام الأيسر'), lines: [], layer: (f.layer || 0) + (kind === 'button' ? 1 : 0) };
  L.pts = [{ id: 'hem', x: -ext, y: mid ? mid.p[1] : hem.y, sa: hem.sa, ...(mid && mid.second) }, ...left, ...(ext ? [P('nkx', 0, cy)] : []), P('cf', -ext, cy)];
  L.place = { ...f.place, at: 0, x: 0 };
  const R = mirrorPiece(L, 'frontR', N('Right front', 'الأمام الأيمن')); R.layer = f.layer || 0; R.place = { ...L.place }; L.pair = 'frontR'; R.pair = 'frontL';
  g.pieces.splice(g.pieces.indexOf(f), 1, L, R);
  const map = r => r.replace(/^(-?)front:(\w+)([LR])$/, (_, d, e, s) => `${d}front${s}:${e}`);
  for (const s of g.seams) { s.a = s.a.map(map); s.b = s.b.map(map); }
  if (kind === 'zip') { g.seams.push(S('zip', ['frontR:cf'], ['-frontL:cf'], { kind: 'zip', closed: x.closed ?? 1 })); }
  if (kind === 'button') { const n = x.n ?? 7, y0 = cy - (x.first ?? 6), y1 = hem.y + (x.last ?? 12); g.buttons = []; for (let i = 0; i < n; i++) { const y = y0 + (y1 - y0) * i / (n - 1); g.buttons.push({ id: 'b' + i, a: { piece: 'frontL', x: 0, y }, b: { piece: 'frontR', x: 0, y }, size: x.size ?? 1.1 }); } }
  return g;
}
export const openNeck = ext => [...(ext ? ['frontR:nkx'] : []), 'frontR:nk', 'back:nkR', 'back:nkL', 'frontL:nk', ...(ext ? ['frontL:nkx'] : [])];
// shirt collar: a stand and a fall that folds over it
export function shirtCollar(g, chain, x = {}) {
  const n = chainLength(g, chain), h = x.stand ?? 3, ext = x.ext ?? 1.75, d = x.fall ?? 4.6, pt = x.point ?? 2.6, w = n / 2, fab = x.fabric || 'main', wt = w - 0.8;
  const st = { id: 'stand', name: N('Collar stand', 'قاعدة الياقة'), pts: [P('bot', -w, 0, [-w * 0.5, -0.9], [w * 0.5, -0.9]), P('r', w, 0), P('tx2', wt, h), P('top', wt - ext, h), P('tx1', -wt + ext, h), P('l', -wt, h)], lines: [], grain: 90, fabric: fab, layer: 0, stiff: x.stiff ?? 9, place: { on: 'neck', at: 0.5, x: 0, y: 0, ref: 'hps', dy: 0, width: n * 1.03, slope: -0.26, flare: -0.05 } };
  if (!x.noFall) {
    const k = wt - ext, f = { id: 'fall', name: N('Collar', 'الياقة'), pts: [P('outer', -k - pt, -d - 1.6, [-k * 0.5, -d + 0.2], [k * 0.5, -d + 0.2]), P('pr', k + pt, -d - 1.6), P('seam', k, 0, [k * 0.5, 0.5], [-k * 0.5, 0.5]), P('pl', -k, 0)], lines: [], grain: 90, fabric: fab, layer: 3, stiff: x.stiffFall ?? 7, place: { on: 'neck', at: 0.5, x: 0, y: 0, ref: 'hps', dy: h, width: n * 1.03, gap: 1.1, slope: -0.26, flare: -0.32, group: 'fall' } };
    g.pieces.push(f); g.seams.push(S('collar', ['stand:top'], ['fall:seam'], { angle: 0, strength: 0.02, turn: true }));
  }
  g.pieces.push(st); g.seams.push(S('neck', chain, ['-stand:bot']));
  if (x.button !== false && ext) (g.buttons ??= []).push({ id: 'collar', a: { piece: 'stand', x: -w + ext, y: h / 2 - 0.3 }, b: { piece: 'stand', x: w - ext, y: h / 2 - 0.3 }, size: x.size ?? 1.1 });
}
// cuts a yoke off the top of the back
export function yoke(g, depth) {
  const b = piece(g, 'back'), split = (id, up) => { const i = b.pts.findIndex(p => p.id === id); let lo = 0, hi = 1; for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2, q = splitEdge(b.pts, i, m); if ((q.p[1] < -depth) === up) lo = m; else hi = m; } return splitEdge(b.pts, i, (lo + hi) / 2); };
  const r = split('armR', true), l = split('armL', false), at = id => b.pts.find(p => p.id === id);
  const y = { ...b, id: 'yoke', name: N('Back yoke', 'سفرة الظهر'), lines: [], grain: 90, pts: [P('seam', l.p[0], -depth), { id: 'armR', x: r.p[0], y: -depth, ...r.second }, { ...at('shR') }, { ...at('nkR') }, { ...at('nkL') }, { ...at('shL') }, { id: 'armL', x: at('armL').x, y: at('armL').y, ...l.first }], place: { ...b.place, group: 'yoke' } };
  b.pts = [at('hem'), at('sideR'), { ...at('armR'), ...r.first }, P('yk', r.p[0], -depth), { id: 'armL', x: l.p[0], y: -depth, ...l.second }, at('sideL')];
  g.pieces.push(y);
  const map = q => q.replace(/^(-?)back:(sh|nk)([LR])$/, '$1yoke:$2$3');
  for (const s of g.seams) { s.a = s.a.map(map); s.b = s.b.map(map).flatMap(q => q); }
  for (const s of ['L', 'R']) { const q = g.seams.find(e => e.id === 'armB' + s); if (q) q.a = s === 'L' ? ['yoke:armL', 'back:armL'] : ['back:armR', 'yoke:armR']; }
  g.seams.push(S('yoke', ['yoke:seam'], ['-back:yk']));
}

// girth of the body at a height above the floor
export const girth = (m, h) => m.girthAt ? m.girthAt(h) : m.waist + (m.hips - m.waist) * Math.max(0, Math.min(1, (m.waistHeight - h) / (m.waistHeight - m.hipHeight)));
// trousers: y = 0 is the waist
export function trousers(m, o) {
  const rise = m.waistHeight - m.inseam + o.rise, hipY = -(m.waistHeight - m.hipHeight) - Math.min(0, 0), H = m.hips + o.ease, low = o.low || 0, W = girth(m, m.waistHeight - low) + (o.waistEase ?? 1);
  const Hf = H / 4 - 0.8, Hb = H / 4 + 0.8, ef = m.hips * 0.066 * (o.fork ?? 1), eb = m.hips * 0.108 * (o.fork ?? 1), yc = -rise, yh = yc - o.length, wf = W / 4 - 0.5, wb = W / 4 + 0.5, knee = yc - m.inseam * 0.42;
  const hw = o.hemW, kf = o.knee ? o.knee / 2 - 1 : Math.max(hw * 0.5 - 1, (Hf + ef) * (o.taper ?? 0.8)), xf = (Hf - ef) / 2, xb = -(Hb - eb) / 2, yt = -low, fu = 1.1 * (1 - low / 14); void knee;
  const legY = t => yc + (yh - yc) * t;
  // trousers narrow evenly about the crease; shorts hang straight at the side and narrow on the inside of the leg
  const sh = Math.max(0, Math.min(1, (48 - o.length) / 20)), mix = (a, b) => a + (b - a) * sh, kb = kf + 2.5, up = 2.2 * (1 - low / 14), more = Math.max(0, hw / 2 - 1 - (Hf + ef)) * 0.6;
  const So = Hf - 0.4 + more, Sb = -Hb + 0.4 - more, D = (So + ef + eb - Sb - hw) / 2, fo = mix(xf + hw / 4 - 0.5, So), fi = mix(xf - hw / 4 + 0.5, D - ef), bo = mix(xb - hw / 4 - 0.5, Sb), bi = mix(xb + hw / 4 + 0.5, eb - D), yb = yc - mix(0.6, 0);
  const F = { id: 'frontL', name: N('Left front', 'الأمام الأيسر'), pts: [{ ...P('hem', fi, yh), sa: 3 }, P('out1', fo, yh, [mix(xf + kf / 2, (fo + Hf) / 2), legY(0.5)], [Hf + mix(0.4, 0), hipY - (hipY - yh) * 0.22]), P('out2', Hf, hipY, [Hf, hipY * 0.6], [wf + 0.7, hipY * 0.25 + yt * 0.75]), P('waist', wf, yt), P('cf', 0.3, yt + fu, [0, yc * 0.72], [-ef * 0.25, yc + 0.6]), P('in', -ef, yc, [-ef * 0.72 + (fi + ef) * 0.14 * sh, legY(0.14)], [mix(xf - kf / 2 - 0.2, fi - (fi + ef) * 0.3), legY(0.5)])], lines: [], grain: 0, fabric: 'main', layer: 0, place: { on: 'pantL', side: 'front', at: 0, x: 0, y: 0, ref: 'waist', crotch: yc, gap: 2 } };
  const B = { id: 'backL', name: N('Left back', 'الخلف الأيسر'), pts: [{ ...P('hem', bo, yh), sa: 3 }, P('in', bi, yh, [mix(xb + kb / 2 + 0.4, bi + (eb - bi) * 0.3), legY(0.5)], [mix(eb * 0.74, eb - (eb - bi) * 0.3), legY(0.14)]), P('cb', eb, yb, [eb * 0.3, yc + 0.8], [-0.4, yc * 0.68]), P('waist', -2.6 * (1 - low / 16), yt + up), P('out2', -wb - 2.6 * (1 - low / 16), yt, [-wb - 3.2, hipY * 0.25 + yt * 0.75], [-Hb, hipY * 0.6]), P('out1', -Hb, hipY, [-Hb - mix(0.4, 0), hipY - (hipY - yh) * 0.22], [mix(xb - kb / 2, (bo - Hb) / 2), legY(0.5)])], lines: [], grain: 0, fabric: 'main', layer: 0, place: { on: 'pantL', side: 'back', at: 0.5, x: 0, y: 0, ref: 'waist', crotch: yc, gap: 2 } };
  const FR = pairR(F, N('Right front', 'الأمام الأيمن')), BR = pairR(B, N('Right back', 'الخلف الأيمن'));
  const g = { pieces: [F, FR, B, BR], seams: [] };
  for (const s of ['L', 'R']) g.seams.push(S('out1' + s, [`front${s}:out1`], [`-back${s}:out1`]), S('out2' + s, [`front${s}:out2`], [`-back${s}:out2`]), S('in' + s, [`front${s}:in`], [`-back${s}:in`]));
  g.seams.push(S('cf', ['frontL:cf'], ['-frontR:cf']), S('cb', ['backL:cb'], ['-backR:cb']));
  return g;
}
export const WAIST = ['frontL:waist', 'frontR:waist', 'backR:waist', 'backL:waist'];
export function waistband(g, chain, h, w, x = {}) {
  const b = strip('waistband', N('Waistband', 'حزام الوسط'), w, h, { fabric: x.fabric || 'main', stiff: x.stiff ?? 4, grip: 7 /* buttoned: it holds while the body moves */, place: { on: 'torso', at: 0.25, x: w / 2, y: 0, ref: 'waist', dy: x.dy ?? 0, gap: 1.6, group: 'band' } });
  if (x.elastic) { b.pts.find(p => p.id === 'top').elastic = { ratio: x.elastic, force: x.force ?? 22 }; b.pts.find(p => p.id === 'bot').elastic = { ratio: x.elastic, force: x.force ?? 22 }; b.lines.push({ id: 'el', kind: 'internal', pts: [P('a', -w / 2, h / 2), P('b', w / 2, h / 2)], elastic: { ratio: x.elastic, force: x.force ?? 22 } }); }
  g.pieces.push(b); g.seams.push(S('waist', chain, ['-waistband:bot']), S('waistEnd', ['waistband:r'], ['-waistband:l']));
}
// skirt panel with optional waist darts; front seen from the front
export function skirtPanel(id, name, { side, W, H, hemW, hipY, L, darts = 0, dartLen = 10, drop = 0 }) {
  const a = side === 'front' ? 'L' : 'R', b = side === 'front' ? 'R' : 'L', dw = darts ? Math.min(3, (H - W) / 2 / 2) : 0, w = W / 2 + dw, pts = [{ ...P('hem', -hemW / 2, -L), sa: 3 }, P('low' + a, hemW / 2, -L), P('hip' + a, H / 2, hipY, [H / 2, hipY * 0.55], [w + 0.4, hipY * 0.2])];
  if (dw) { const x = w * 0.5; pts.push(P('w1', w, 0.6, [w * 0.8, 0.2], [x + dw / 2 + 1, 0]), P('d1', x + dw / 2, 0), P('d2', x, -dartLen), P('w2', x - dw / 2, 0, [x - dw / 2 - 2, -drop], [-x + dw / 2 + 2, -drop]), P('d3', -x + dw / 2, 0), P('d4', -x, -dartLen), P('w3', -x - dw / 2, 0, [-x - dw / 2 - 1, 0], [-w * 0.8, 0.2])); } else pts.push(P('waist', w, 0.8, [w * 0.55, -drop], [-w * 0.55, -drop]));
  pts.push(P('hip' + b, -w, dw ? 0.6 : 0.8, [-w - 0.4, hipY * 0.2], [-H / 2, hipY * 0.55]), P('low' + b, -H / 2, hipY));
  return { id, name, pts, lines: [], grain: 0, fabric: 'main', layer: 0, place: { on: 'torso', at: side === 'front' ? 0 : 0.5, x: 0, y: 0, ref: 'waist', gap: 2 } };
}
export const skirtSides = () => ['L', 'R'].flatMap(s => [S('hip' + s, ['front:hip' + s], ['-back:hip' + s]), S('low' + s, ['front:low' + s], ['-back:low' + s])]);
export const dartSeams = p => [S(p + 'D1', [`${p}:d1`], [`-${p}:d2`]), S(p + 'D2', [`${p}:d3`], [`-${p}:d4`])];

// quilted filling: an inner copy of a piece, joined at its outline and along quilting lines, blown up between
export function quilt(g, ids, step, pressure) {
  for (const id of ids) {
    const p = piece(g, id), ys = p.pts.map(a => a.y), y0 = Math.min(...ys), y1 = Math.max(...ys), poly = outline(p, 16); let n = 0;
    for (let y = y0 + step; y < y1 - step * 0.45; y += step) {
      const xs = []; for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; if ((a[1] > y) !== (c[1] > y)) xs.push(a[0] + (c[0] - a[0]) * (y - a[1]) / (c[1] - a[1])); }
      xs.sort((a, b) => a - b); if (xs.length < 2 || xs.at(-1) - xs[0] < 5) continue;
      p.lines.push({ id: 'q' + n++, kind: 'quilt', pts: [P('a', xs[0], y), P('b', xs.at(-1), y)] });
    }
    const c = structuredClone(p); c.id = id + 'In'; c.name = N(p.name.en + ' lining', 'بطانة ' + p.name.ar); c.fabric = 'lining'; c.layer = p.layer || 0; p.layer = (p.layer || 0) + 1; p.pressure = pressure; c.pressure = -pressure; c.place = { ...p.place, gap: (p.place.gap ?? 2) - 0.6, solo: true }; if (p.pair) c.pair = p.pair + 'In'; c.liningOf = id;
    g.pieces.push(c);
    for (const e of p.pts) g.seams.push(S(`${id}-in-${e.id}`, [`${id}:${e.id}`], [`${c.id}:${e.id}`], { patch: true, angle: 0, strength: 0.05 }));
    for (const l of p.lines) if (l.kind === 'quilt') g.seams.push(S(`${id}-${l.id}`, [`${id}/${l.id}:0`], [`${c.id}/${l.id}:0`], { patch: true }));
  }
}

// an open hem band starts and ends at the centre front
export function fixBand(g) { const b = piece(g, 'hemBand'), s = g.seams.find(q => q.id === 'band'); b.place.at = 0.5; b.place.x = 0; s.a = ['frontL:hem', 'back:hem', 'frontR:hem']; }

// ribbed band sewn to the neckline
export function collarRib(g, ratio, h, fabric = 'trim', extra = {}, row = NECK) {
  const n = chainLength(g, row), w = n * ratio, r = strip('neckRib', N('Neck rib', 'ريب الرقبة'), w, h, { fabric, place: { on: 'neck', at: 0.25, x: w / 2, y: 0, ref: 'hps', dy: 0, width: n * 1.02, slope: -0.3, flare: -0.25 }, ...extra });
  r.pts.forEach(p => { p.sa = 1; });
  g.pieces.push(r); g.seams.push(S('neck', row, ['-neckRib:bot']), S('neckEnd', ['neckRib:r'], ['-neckRib:l']));
}

export const F1 = (base, color, extra) => ({ base, color, ...extra });

// ---- further blocks ------------------------------------------------------
// the point `len` cm along an edge, with the curves of both halves
export function splitAt(p, id, len) {
  const i = p.pts.findIndex(q => q.id === id), a = p.pts[i], L = elen(p, id), upto = t => { const q = splitEdge(p.pts, i, t); return edgeLength([{ id: 'a', x: a.x, y: a.y, ...q.first }, { id: 'b', x: q.p[0], y: q.p[1] }], 0, false); };
  let lo = 0, hi = 1; const want = Math.max(0, Math.min(L, len)); for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (upto(m) < want) lo = m; else hi = m; } return splitEdge(p.pts, i, (lo + hi) / 2);
}
const solve = (f, want, lo, hi) => { for (let i = 0; i < 34; i++) { const m = (lo + hi) / 2; if (f(m) < want) lo = m; else hi = m; } return (lo + hi) / 2; };
export const SHOULDER_ROW = ['front:nkL', 'front:nkR', 'sleeveR:top', 'back:nkR', 'back:nkL', 'sleeveL:top'];

// raglan: the sleeve runs up to the neck, the shoulder belongs to the sleeve
export function raglan(m, o, x = {}) {
  const b = topBase(m, { ease: o.ease, neckW: o.neckW || 0, depth: x.depth ?? 1 }), L = o.length || x.length(m), hemW = b.W + (o.hem || 0) / 2, fa = 3.6, ba = 2.4, ux = b.W / 2, uy = -b.AD;
  const mk = (id, name, side, drop, at) => {
    const p = bodice(id, name, { side, ...b, L, hemW, drop, hemSA: x.hemSA, gap: x.gap }), a = side === 'front' ? 'L' : 'R', c = a === 'L' ? 'R' : 'L', q1 = splitAt(p, 'nk' + a, at), q2 = splitAt(p, 'nk' + c, elen(p, 'nk' + c) - at), [X, Y] = q1.p, get = i => p.pts.find(q => q.id === i);
    const low = [ux - 5, uy + 0.8], high = [X + (ux - X) * 0.4, Y + (uy - Y) * 0.46];
    p.pts = [get('hem'), get('side' + a), P('arm' + a, ux, uy, low, high), P('nk' + a, X, Y, q1.second.c1, q1.second.c2), { ...get('nk' + c), ...q2.first }, P('arm' + c, q2.p[0], q2.p[1], [-high[0], high[1]], [-low[0], low[1]]), get('side' + c)]; return p;
  };
  const front = mk('front', N('Front', 'الأمام'), 'front', o.neckDrop, fa), back = mk('back', N('Back', 'الظهر'), 'back', x.backDrop ?? 2, ba), F = elen(front, 'armL'), K = elen(back, 'armL');
  const B = m.bicep + (x.arm ?? 6) + o.ease * 0.2 + o.sleeveW, k = B / 2, tw = (fa + ba) / 2 + 0.2, reach = Math.hypot(b.S / 2 - b.nw / 2, b.slope), t = Math.min(1, Math.max(0, (o.sleeve - 14) / 46)), wrist = x.cuffW ? x.cuffW(m) : m.wrist + 10, hw = B * 0.94 + (wrist - B * 0.94) * t, SL = o.sleeve + reach;
  const make = (H, d) => ({ id: 'sleeveL', name: N('Left sleeve', 'الكم الأيسر'), pts: [{ ...P('hem', -hw / 2, -SL), sa: x.sleeveSA ?? 2.5 }, P('ub', hw / 2, -SL), P('capB', k, -H, [k - 5, -H + 1.6], [tw + (k - tw) * 0.52, -H * 0.46]), P('top', tw, 0, [tw * 0.4, -0.5], [-tw * 0.4, -0.5 - d * 0.6]), P('capF', -tw, -d, [-tw - (k - tw) * 0.52, -d + (d - H) * 0.46], [-k + 5, -H + 1.6]), P('uf', -k, -H)], lines: [], grain: 0, fabric: x.sleeveFabric || 'main', layer: 0, place: { on: 'armL', at: 0, x: 0, y: 0, up: 3 + reach * 0.86, gap: x.sleeveGap ?? 1.8 } });
  const H = solve(h => elen(make(h, 0), 'capB'), K, 8, 60), d = -solve(e => elen(make(H, -e), 'capF'), F, -20, 20), sL = make(H, d), g = { pieces: [front, back, sL], seams: torsoSeams().filter(s => s.id.startsWith('side')) };
  g.pieces.push(pairR(sL, N('Right sleeve', 'الكم الأيمن'))); g.seams.push(...sleeveSeams()); return g;
}

// front and back cut in one with the sleeves, as for kaftans and cloaks
export function batwing(m, o, x = {}) {
  const W = (m.chest + o.ease) / 2, nw = m.neck * 0.42 + (o.neckW || 0), L = o.length || x.length(m), hw = (W + (o.hem || 0) / 2) / 2, r = Math.PI / 180 * (x.slope ?? 14), sn = Math.sin(r), cs = Math.cos(r), reach = m.shoulder / 2 + (o.sleeve || x.sleeve(m)) - nw / 2, E = [nw / 2 + reach * cs, -reach * sn], A = [E[0] - o.cuff * sn, E[1] - o.cuff * cs], U = [W / 2 + (x.wide ?? 3), Math.min(-(m.chest * 0.125 + 12 + (o.depth || 0)), A[1] + 1)];
  const mk = (id, name, side, drop) => {
    const p = bodice(id, name, { side, W, L, S: m.shoulder, nw, drop, slope: 4, AD: 20, hemW: hw * 2, hemDrop: x.hemDrop || 0, hemSA: x.hemSA ?? 2, vneck: side === 'front' && x.vneck }), a = side === 'front' ? 'L' : 'R', c = a === 'L' ? 'R' : 'L', get = i => p.pts.find(q => q.id === i), rd = 0.42;
    const s1 = [hw + (U[0] - hw) * 0.3, -L + (L + U[1]) * 0.33], s2 = [U[0], U[1] - (L + U[1]) * 0.12], u1 = [U[0], U[1] + 5], u2 = [A[0] - (A[0] - U[0]) * rd, A[1] + (A[0] - U[0]) * rd * sn / cs], neg = q => [-q[0], q[1]];
    p.pts = [{ ...get('hem'), x: -hw, ...(x.hemDrop && { c1: [-hw * 0.56, -L - x.hemDrop], c2: [hw * 0.56, -L - x.hemDrop] }) }, P('side' + a, hw, -L, s1, s2), P('under' + a, ...U, u1, u2), { ...P('cuff' + a, ...A), sa: 2 }, P('sh' + a, ...E), get('nk' + a), get('nk' + c), P('sh' + c, -nw / 2, 0), { ...P('cuff' + c, ...neg(E)), sa: 2 }, P('under' + c, ...neg(A), neg(u2), neg(u1)), P('side' + c, ...neg(U), neg(s2), neg(s1))];
    p.place = { on: 'sheet', side, x: 0, y: 0, ref: 'hps', gap: x.gap ?? 2.5, slope: x.slope ?? 14 }; return p;
  };
  return { pieces: [mk('front', N('Front', 'الأمام'), 'front', o.neckDrop), mk('back', N('Back', 'الظهر'), 'back', x.backDrop ?? 2)], seams: ['sh', 'side', 'under'].flatMap(e => ['L', 'R'].map(s => S(e + s, [`front:${e}${s}`], [`-back:${e}${s}`]))) };
}

// opens the top of a front that stays in one piece, with a stand collar the zip runs into
export function quarterZip(g, z, closed, h, x = {}) {
  const f = piece(g, 'front'), i = f.pts.findIndex(p => p.id === 'nkR'), c = f.pts[i], w = 0.4, y = c.y; f.pts.splice(i, 1, P('zl', w, y), P('zr', 0, y - z), { ...c, x: -w, c1: c.c1 && [c.c1[0] - w, c.c1[1]] });
  if (f.pts[i - 1].c2) f.pts[i - 1].c2[0] += w;
  const row = x.row || ['front:nkR', 'back:nkR', 'back:nkL', 'front:nkL'], n = chainLength(g, row), k = n * 0.97; if (h) { g.pieces.push(strip('collar', N('Collar', 'الياقة'), k, h, { fabric: x.fabric || 'main', stiff: x.stiff ?? 3, place: { on: 'neck', at: 0.5, x: 0, y: 0, ref: 'hps', dy: 0, width: n * 1.03, slope: -0.26, flare: -0.1 } })); g.seams.push(S('neck', row, ['-collar:bot'])); }
  g.seams.push(S('zip', [...(h ? ['collar:l'] : []), 'front:zl'], [...(h ? ['-collar:r'] : []), '-front:zr'], { kind: 'zip', closed, fromTop: true }));
}

// two-part hood on the neckline, from the back centre to the front on each side
export function hood(g, h, left = ['back:nkL', 'front:nkL'], right = ['front:nkR', 'back:nkR'], x = {}) {
  const n = chainLength(g, left), w = x.w ?? 25.5, peak = x.peak || 0, mk = k => ({ id: 'hoodL', name: N('Left hood', 'الهود الأيسر'), pts: [P('neck', 0, 0, [k * 0.35, 1.2], [k * 0.7, 1.4]), P('cs', k, 2.6, [w + 1.5 + peak, h * 0.42], [w + 1.5 + peak * 1.6, h * 1.06]), P('top', w * 0.42, h, [w * 0.25, h - 0.2], [w * 0.1, h - 0.6]), P('face', 0.5, h - 1.6, [-1.5, h * 0.6], [-1.6, h * 0.3])], lines: [], grain: 0, fabric: x.fabric || 'main', layer: 0, place: { on: 'flat', x: 11.5, y: 0, ref: 'hps', dy: 0, o: [14.5, 'hps', 0.5], r: [0, 0, -1], u: [0, 1, 0], bend: 0.012 } });
  const HL = mk(solve(k => elen(mk(k), 'neck'), n, 8, 44)), HR = mirrorPiece(HL, 'hoodR', N('Right hood', 'الهود الأيمن')); HR.place = { ...HL.place, x: -11.5, o: [-14.5, 'hps', 0.5], r: [0, 0, 1] }; HL.pair = 'hoodR'; HR.pair = 'hoodL'; g.pieces.push(HL, HR);
  g.seams.push(S('hoodNL', left, ['-hoodL:neck']), S('hoodNR', right, ['-hoodR:neck']), S('hoodC', ['hoodL:cs', 'hoodL:top'], ['-hoodR:cs', '-hoodR:top']));
}

// neck rib of a V-neck: joined and mitred at the point of the V
export function vRib(g, m, drop, h, ratio = 0.93) {
  const row = ['front:nkR', 'back:nkR', 'back:nkL', 'front:nkL'], n = chainLength(g, row), w = n * ratio, nw = piece(g, 'front').pts.find(p => p.id === 'nkL').x * 2, cut = Math.min(h * 1.6, h * drop * 0.14 / (nw * 0.12)); void m;
  g.pieces.push({ ...strip('neckRib', N('Neck rib', 'ريب الرقبة'), w, h), fabric: 'trim', pts: [P('bot', -w / 2, 0), P('r', w / 2, 0), P('top', w / 2 - cut, h), P('l', -w / 2 + cut, h)].map(p => ({ ...p, sa: 1 })), place: { on: 'neck', at: 0.5, x: 0, y: 0, ref: 'hps', dy: 0, width: n * 1.02, slope: -Math.min(0.9, drop / 22), flare: -0.25 } });
  g.seams.push(S('neck', row, ['-neckRib:bot']), S('neckEnd', ['neckRib:r'], ['-neckRib:l']));
}

// a pocket or fastening flap: held by its top edge only
export function flap(g, parent, id, name, [x0, x1, y, h], x = {}) {
  const p = piece(g, parent), c = x.point ?? 1, mid = (x0 + x1) / 2, a = name.ar;
  p.lines.push({ id, kind: 'stitch', patch: true, pts: [P('a', x1, y), P('b', x0, y)] });
  g.pieces.push({ id, name: N(name.en, a), pts: [P('b1', x0, y - h + c), P('b2', mid, y - h), P('r', x1, y - h + c), P('top', x1, y), P('l', x0, y)], lines: [], grain: 0, fabric: x.fabric || 'main', stiff: x.stiff ?? 3, layer: (p.layer || 0) + 2, place: { ...p.place, gap: (p.place.gap ?? 2) + 1.2, solo: true }, patchOf: parent });
  g.seams.push(S(id + '-top', [`${id}:top`], [`${parent}/${id}:0`], { patch: true })); if (x.stud !== false) (g.studs ??= []).push({ id: id + 's', piece: id, x: mid, y: y - h + c + 1.2, size: x.stud ?? 1.3 });
}
// pocket with a flap over it, on one piece
export function flapPocket(g, parent, id, names, [x0, x1, y, h], x = {}) {
  const c = x.cut ?? 0; patch(g, parent, id, names[0], c ? [['b1', x0, y - h + c], ['b2', (x0 + x1) / 2, y - h], ['r', x1, y - h + c], ['open', x1, y], ['l', x0, y]] : [['b1', x0, y - h], ['r', x1, y - h], ['open', x1, y], ['l', x0, y]], c ? ['b1', 'b2', 'r', 'l'] : ['b1', 'r', 'l'], { fabric: x.fabric });
  flap(g, parent, id + 'Flap', names[1], [x0 - 0.3, x1 + 0.3, y + 1.6, x.flap ?? 6], x);
}
// the same pocket on the left and on the right front or back
export const both = (fn) => ['L', 'R'].forEach(s => fn(s, s === 'L' ? 1 : -1));
export const side2 = (k, a, b) => k > 0 ? [a, b] : [-b, -a];

// hem band that opens with the front: left and right halves joined at the centre back, overlapping by 2×ext in front
export function hemBandOpen(g, h, ratio, x = {}) {
  const b = piece(g, 'back'), i = b.pts.findIndex(p => p.id === 'hem'), q = splitAt(b, 'hem', elen(b, 'hem') / 2), L = -b.pts[i].y, ext = x.ext ?? 1.5, fab = x.fabric || 'trim'; b.pts.splice(i, 1, { ...b.pts[i], c1: undefined, c2: undefined, ...q.first }, { id: 'hem2', x: q.p[0], y: q.p[1], sa: b.pts[i].sa, ...q.second });
  const body = chainLength(g, ['frontL:hem', 'back:hem']) - ext, w = body * ratio + ext, mk = (s, k) => strip('hemBand' + s, k > 0 ? N('Left hem band', 'حزام الذيل الأيسر') : N('Right hem band', 'حزام الذيل الأيمن'), w, h, { fabric: fab, stiff: x.stiff, layer: k > 0 ? 1 : 0, place: { on: 'torso', at: k > 0 ? 0 : 1, x: k * (-w / 2 + ext), y: h, ref: 'hps', dy: -L, gap: 2.2, group: 'band' + s, solo: false } });
  g.pieces.push(mk('L', 1), mk('R', -1)); piece(g, 'hemBandL').pair = 'hemBandR'; piece(g, 'hemBandR').pair = 'hemBandL';
  g.seams.push(S('bandL', ['frontL:hem', 'back:hem'], ['-hemBandL:top']), S('bandR', ['back:hem2', 'frontR:hem'], ['-hemBandR:top']), S('bandC', ['hemBandL:r'], ['-hemBandR:l']));
  (g.buttons ??= []).push({ id: 'band', a: { piece: 'hemBandL', x: -w / 2 + ext, y: h / 2 }, b: { piece: 'hemBandR', x: w / 2 - ext, y: h / 2 }, size: x.size ?? 1.3 });
}

// a tie or belt closed round the waist
export function belt(g, girthCm, h, dy = 0, x = {}) {
  const w = girthCm; g.pieces.push(strip('belt', N('Belt', 'حزام'), w, h, { fabric: x.fabric || 'main', stiff: x.stiff ?? 5, layer: 3, grip: 2, place: { on: 'torso', at: 0.5, x: 0, y: h / 2, ref: 'waist', dy, gap: 2.4, group: 'belt', wrap: true, over: true } })); g.seams.push(S('beltEnd', ['belt:r'], ['-belt:l']));
}

// rows of straight cloth, each gathered into the one above. rows: [[half width, height], …], the first joins `chain`
export function tiers(g, rows, chain, x = {}) {
  let y = x.y0 || 0, prev = chain; const ids = (x.ids || (i => [i ? 'front' + (i + 1) : 'front', i ? 'back' + (i + 1) : 'back']));
  rows.forEach(([w, h], i) => {
    const [f, b] = ids(i), last = i === rows.length - 1, num = rows.length > 1 ? ` ${i + 1}` : '', mk = (id, name, at) => { const a = at ? 'R' : 'L', c = at ? 'L' : 'R'; return { id, name, pts: [{ ...P('hem', -w / 2, -h), sa: last ? 2 : 1 }, P('side' + a, w / 2, -h), P('waist', w / 2, 0), P('side' + c, -w / 2, 0)], lines: [], grain: 0, fabric: x.fabric || 'main', layer: 0, tier: i, place: { on: 'torso', at, x: 0, y: 0, ref: x.ref || 'waist', dy: -y, gap: 2, group: 'tier' + i } }; };
    g.pieces.push(mk(f, x.names ? x.names(0) : N('Front tier' + num, 'طبقة الأمام' + num), 0), mk(b, x.names ? x.names(1) : N('Back tier' + num, 'طبقة الخلف' + num), 0.5));
    for (const s of ['L', 'R']) g.seams.push(S(`tier${i}${s}`, [`${f}:side${s}`], [`-${b}:side${s}`])); if (prev) g.seams.push(S('join' + i, prev, ['-' + f + ':waist', '-' + b + ':waist'])); prev = [f + ':hem', b + ':hem']; y += h;
  });
}

// trousers sewn to the bottom of an open bodice; the front zip carries on into the rise
export function joinTrousers(g, m, o, zip = 14) {
  const hemHalf = elen(piece(g, 'back'), 'hem'), t = trousers(m, { ...o, low: 0, waistEase: hemHalf * 2 - girth(m, m.waistHeight) }), to = { frontL: 'legFL', frontR: 'legFR', backL: 'legBL', backR: 'legBR' }, f = piece(t, 'frontL'), i = f.pts.findIndex(p => p.id === 'cf'), q = splitAt(f, 'cf', zip);
  f.pts.splice(i, 1, { ...f.pts[i], id: 'cfz', ...q.first }, { id: 'cf', x: q.p[0], y: q.p[1], ...q.second }); t.pieces[1] = pairR(f, t.pieces[1].name);
  const nm = { frontL: N('Left front leg', 'الرجل اليسرى من الأمام'), frontR: N('Right front leg', 'الرجل اليمنى من الأمام'), backL: N('Left back leg', 'الرجل اليسرى من الخلف'), backR: N('Right back leg', 'الرجل اليمنى من الخلف') };
  for (const p of t.pieces) { p.name = nm[p.id]; p.id = to[p.id]; p.pair = to[p.pair] || p.pair; } const ref = r => r.replace(/^(-?)(\w+):/, (_, d, id) => d + to[id] + ':'); for (const s of t.seams) g.seams.push({ ...s, id: 't-' + s.id, a: s.a.map(ref), b: s.b.map(ref) }); g.pieces.push(...t.pieces);
  g.seams.push(S('waist', ['frontL:hem', 'back:hem', 'frontR:hem'], ['-legFL:waist', '-legBL:waist', '-legBR:waist', '-legFR:waist']));
  const z = g.seams.find(s => s.id === 'zip'); if (z) { z.a = ['frontL:cf', 'legFL:cfz']; z.b = ['-frontR:cf', '-legFR:cfz']; z.fromTop = true; }
}
// ribs at the ankles of trousers; `w` is the finished girth
export function ankleRibs(g, w, h = 6, x = {}) {
  const yh = piece(g, 'frontL').pts[0].y; for (const s of ['L', 'R']) g.pieces.push(strip('ankle' + s, s === 'L' ? N('Left ankle rib', 'ريب الكاحل الأيسر') : N('Right ankle rib', 'ريب الكاحل الأيمن'), w, h, { fabric: x.fabric || 'trim', stiff: x.stiff, place: { on: 'leg' + s, at: s === 'L' ? 0.25 : -0.25, x: s === 'L' ? w / 2 : -w / 2, y: h, ref: 'waist', dy: yh, gap: 1.5 }, pair: 'ankle' + (s === 'L' ? 'R' : 'L') }));
  g.seams.push(S('ankL', ['backL:hem', 'frontL:hem'], ['-ankleL:top']), S('ankLe', ['ankleL:r'], ['-ankleL:l']), S('ankR', ['frontR:hem', 'backR:hem'], ['-ankleR:top']), S('ankRe', ['ankleR:r'], ['-ankleR:l']));
}

// same pocket on left and right parents, drawn for the left; straight edges, mirrored edges keep their names
export function patchPair(g, parent, id, en, ar, pts, sewn, x) {
  const n = pts.length; patch(g, parent + 'L', id + 'L', N('Left ' + en, ar + ' الأيسر'), pts, sewn, x);
  patch(g, parent + 'R', id + 'R', N('Right ' + en, ar + ' الأيمن'), pts.map((_, k) => { const e = pts[n - 1 - k], end = pts[(n - k) % n]; return [e[0], -end[1], end[2]]; }), sewn, x);
  piece(g, id + 'L').pair = id + 'R'; piece(g, id + 'R').pair = id + 'L';
}
// front yokes: cuts the top off both halves of an open front
export function frontYokes(g, depth) {
  const f = piece(g, 'frontL'), at = id => f.pts.find(p => p.id === id), arm = at('arm'), i = f.pts.indexOf(arm), t = solve(k => splitEdge(f.pts, i, k).p[1], -depth, 0, 1), q = splitEdge(f.pts, i, t), cf = at('cf');
  const y = { ...f, id: 'yokeFL', name: N('Left front yoke', 'سفرة الأمام اليسرى'), lines: [], pts: [P('seam', cf.x, -depth), { id: 'arm', x: q.p[0], y: q.p[1], ...q.second }, ...f.pts.slice(i + 1, -1), P('cf', cf.x, cf.y)], place: { ...f.place, group: 'yokeF' } };
  f.pts = [at('hem'), at('side'), { ...arm, ...q.first }, P('yk', q.p[0], q.p[1]), P('cf', cf.x, -depth)];
  const yR = mirrorPiece(y, 'yokeFR', N('Right front yoke', 'سفرة الأمام اليمنى')), r = piece(g, 'frontR'), fr = mirrorPiece(f, 'frontR', r.name); yR.layer = fr.layer = r.layer; fr.place = r.place; fr.lines = []; fr.pair = 'frontL'; y.pair = 'yokeFR'; yR.pair = 'yokeFL'; g.pieces[g.pieces.indexOf(r)] = fr; g.pieces.push(y, yR);
  const map = r => r.replace(/^(-?)front([LR]):(sh|nk|nkx)$/, '$1yokeF$2:$3'); for (const s of g.seams) { s.a = s.a.map(map); s.b = s.b.map(map); }
  g.seams.find(s => s.id === 'armFL').a = ['frontL:arm', 'yokeFL:arm']; g.seams.find(s => s.id === 'armFR').a = ['yokeFR:arm', 'frontR:arm'];
  for (const s of ['L', 'R']) g.seams.push(S('yokeF' + s, ['yokeF' + s + ':seam'], [`-front${s}:yk`]));
  for (const b of g.buttons || []) for (const e of [b.a, b.b]) if (e.y > -depth && /^front/.test(e.piece)) e.piece = 'yokeF' + e.piece.at(-1);
}
const kind = (id, en, ar, short, shortAr) => ({ id, ...N(en, ar), short: N(short, shortAr) });
export const GROUP = {
  tops: kind('tops', 'T-shirts and tops', 'تيشيرتات وقطع علوية', 'Tops', 'علوية'), sweats: kind('sweats', 'Sweatshirts and knitwear', 'سويت شيرت وتريكو', 'Sweats', 'سويت شيرت'), trousers: kind('trousers', 'Trousers and shorts', 'بناطيل وشورتات', 'Trousers', 'بناطيل'), skirts: kind('skirts', 'Skirts', 'تنانير', 'Skirts', 'تنانير'),
  dresses: kind('dresses', 'Dresses and jumpsuits', 'فساتين وأفرولات', 'Dresses', 'فساتين'), modest: kind('modest', 'Modest and traditional', 'ملابس محتشمة وتراثية', 'Modest', 'محتشمة'), outer: kind('outer', 'Jackets and coats', 'جاكيتات ومعاطف', 'Jackets', 'جاكيتات'),
};

// leaves the front open by 2×gap at the centre
export function apart(g, gap) {
  const L = piece(g, 'frontL'), i = L.pts.findIndex(p => p.id === 'nk'), h = L.pts[0], t = solve(k => -splitEdge(L.pts, i, k).p[0], -gap, 0, 1), q = splitEdge(L.pts, i, t), u = h.c1 ? solve(k => splitEdge(L.pts, 0, k).p[0], gap, 0, 1) : 0, e = u ? splitEdge(L.pts, 0, u) : { p: [gap, h.y] };
  L.pts[i] = { ...L.pts[i], ...q.first }; L.pts[0] = { ...h, x: e.p[0], y: e.p[1], ...(u && e.second) }; const cf = L.pts.at(-1); cf.x = q.p[0]; cf.y = q.p[1];
  const R = piece(g, 'frontR'), n = mirrorPiece(L, 'frontR', R.name); n.place = R.place; n.layer = R.layer; n.pair = 'frontL'; g.pieces[g.pieces.indexOf(R)] = n;
}

// notched lapels: the open front turns back along a roll line and meets a collar cut in one with its stand
export function lapels(g, x = {}) {
  const f = piece(g, 'frontL'), at = id => f.pts.find(p => p.id === id), nk = at('nk'), hem = f.pts[0], ext = -at('cf').x, by = x.breakY, w = x.width ?? 8.6, R0 = [nk.x - 2.2, 0.8], B = [-ext, by], L = Math.hypot(R0[0] - B[0], R0[1] - B[1]), u = [(R0[0] - B[0]) / L, (R0[1] - B[1]) / L], n = [u[1], -u[0]];
  const roll = y => [B[0] + (y - B[1]) * u[0] / u[1], y], off = (p, d) => [p[0] + n[0] * d, p[1] + n[1] * d], gy = x.gorge ?? -7, G = off(roll(gy), 1), T = off(roll(gy - 2.4), -w), gl = Math.hypot(T[0] - G[0], T[1] - G[1]), notch = x.notch ?? 3.8, K = [G[0] + (T[0] - G[0]) * (1 - notch / gl), G[1] + (T[1] - G[1]) * (1 - notch / gl)], t = 1 / ((G[0] - K[0]) * n[0] + (G[1] - K[1]) * n[1]), X = [G[0] + (K[0] - G[0]) * t, G[1] + (K[1] - G[1]) * t];
  const e1 = [T[0] + (B[0] - T[0]) * 0.22 - 1.1, T[1] + (B[1] - T[1]) * 0.3], e2 = [B[0] + (T[0] - B[0]) * 0.18 - 0.5, B[1] + (T[1] - B[1]) * 0.3];
  f.pts = [hem, at('side'), at('arm'), at('sh'), P('nk', nk.x, nk.y, [nk.x - 0.3, nk.y - 2.4], [G[0] + 0.7, G[1] + 2]), P('gorge', ...G), P('notch', ...K), P('lapel', ...T, e1, e2), P('cf', ...B)];
  f.lines.push({ id: 'roll', kind: 'fold', angle: 0, strength: 0.1, turn: -1, pts: [P('a', ...B), P('b', ...X)] }); const st = x.stitch || { d: 0.7, rows: 1 }; for (const q of f.pts) if (['notch', 'lapel', 'cf'].includes(q.id)) q.stitch = st; f.stiff = x.stiff ?? 1.5; f.place = { ...f.place, fold: [B, X, -1] };
  const R = piece(g, 'frontR'), m = mirrorPiece(f, 'frontR', R.name); m.layer = R.layer; m.place = { ...R.place, fold: [[-B[0], B[1]], [-X[0], X[1]], 1] }; m.pair = 'frontL'; f.pair = 'frontR'; g.pieces[g.pieces.indexOf(R)] = m;
  // the collar is drawn onto the front, so its edge meets the gorge corner exactly; past the neck point it swings open by `spring`
  const row = ['frontR:gorge', 'frontR:nk', 'back:nkR', 'back:nkL', 'frontL:nk', 'frontL:gorge'], stand = x.stand ?? 3, fall = x.fall ?? 4.8, a = (x.spring ?? 16) * Math.PI / 180, d = [u[0] * Math.cos(a) + u[1] * Math.sin(a), u[1] * Math.cos(a) - u[0] * Math.sin(a)], p = [-d[1], d[0]], N0 = [nk.x, nk.y], add = (q, v, k) => [q[0] + v[0] * k, q[1] + v[1] * k], M = [(u[0] + d[0]) / 2, (u[1] + d[1]) / 2], half = elen(piece(g, 'back'), 'nkL');
  const swing = l => { const E = add(N0, M, l); return P('b1', ...N0, add(N0, u, l * 0.33), add(E, d, -l * 0.33)); }, l = solve(k => elen({ pts: [swing(k), P('e', ...add(N0, M, k))] }, 'b1'), half, 3, 20), E = add(N0, M, l), s = swing(l), c = q => [(q[0] - E[0]) * d[0] + (q[1] - E[1]) * d[1], (q[0] - E[0]) * p[0] + (q[1] - E[1]) * p[1]], f2 = f.pts.find(q => q.id === 'nk');
  const kt = Math.atan2(T[1] - K[1], T[0] - K[0]) - (x.open ?? 62) * Math.PI / 180, tip = [K[0] + Math.cos(kt) * (x.end ?? 3.6), K[1] + Math.sin(kt) * (x.end ?? 3.6)], H = stand + fall, tc = c(tip), mir = q => [-q[0], q[1]], S0 = roll(nk.y + 0.4), sc = c(S0), rx = c(X), ru = [(sc[0] - rx[0]) / Math.hypot(sc[0] - rx[0], sc[1] - rx[1]), (sc[1] - rx[1]) / Math.hypot(sc[0] - rx[0], sc[1] - rx[1])], q3 = -sc[0] * 0.4;
  const cg = c(G), cn = c(N0), ck = c(K), n1 = c(f2.c2), n2 = c(f2.c1), b1 = c(s.c1), b2 = c(s.c2), t1 = [tc[0] * 0.62, tc[1] * 0.35 + H * 0.65], t2 = [tc[0] * 0.3, H];
  g.pieces.push({ id: 'collar', name: N('Collar', 'الياقة'), pts: [P('g1', ...ck), P('n1', ...cg, n1, n2), P('b1', ...cn, b1, b2), P('b2', 0, 0, mir(b2), mir(b1)), P('n2', ...mir(cn), mir(n2), mir(n1)), P('g2', ...mir(cg)), P('endR', ...mir(ck)), P('top1', ...mir(tc), mir(t1), mir(t2)), P('top2', 0, H, t2, t1), P('endL', ...tc)], grain: 90, fabric: x.fabric || 'main', layer: 1, stiff: x.stiffCollar ?? 9,
    lines: [{ id: 'roll', kind: 'fold', angle: 0, strength: 0.1, turn: -1, pts: [P('a', ...rx), P('b', ...sc, add(sc, ru, q3), [-q3, stand]), P('c', 0, stand, [q3, stand], mir(add(sc, ru, q3))), P('d', ...mir(sc)), P('e', ...mir(rx))] }],
    place: { on: 'collar', at: 0.5, x: 0, y: 0, ref: 'hps', dy: 0, width: half * 4, gap: 0.8, slope: x.slope ?? -0.3, stand, E, d, p, nk: cn[0], front: ['frontL', 'frontR'], group: 'collar' } });
  for (const q of g.pieces.at(-1).pts) if (/^(end|top)/.test(q.id)) q.stitch = st;
  g.seams = g.seams.filter(q => q.id !== 'neck'); g.seams.push(S('neck', row, ['-collar:g2', '-collar:n2', '-collar:b2', '-collar:b1', '-collar:n1', '-collar:g1']));
}

// what makes trousers jeans: scoop pockets, a back yoke, the fly and double rows of tobacco thread
export function jeansDetail(g) {
  const row = { d: 0.25, rows: 2, gap: 0.6 }, at = (p, id, cm, end) => { const i = p.pts.findIndex(e => e.id === id), L = edgeLength(p.pts, i); return along(flattenEdge(p.pts, i, true, 30), end ? 1 - cm / L : cm / L); };
  for (const s of ['L', 'R']) { // the outline runs the other way round on the right, so lengths are taken from the other end
    const l = s === 'L', k = l ? 1 : -1, F = piece(g, 'front' + s), B = piece(g, 'back' + s), a = at(F, 'waist', 10.5, !l), b = at(F, 'out2', 7.5, l), c = at(B, 'cb', 6.5, l), d = at(B, 'out2', 3.4, !l);
    F.lines.push({ id: 'scoop', kind: 'internal', seam: true, stitch: { ...row }, pts: [P('a', ...a, [a[0] + k * 0.6, a[1] - 4.6], [b[0] - k * 5.4, b[1] - 0.7]), P('b', ...b)] });
    B.lines.push({ id: 'yoke', kind: 'internal', seam: true, stitch: { ...row }, pts: [P('a', ...c), P('b', ...d)] });
  }
  const L = piece(g, 'frontL'), w = at(L, 'waist', 3.7, true), c = at(L, 'cf', 15.5);
  L.lines.push({ id: 'fly', kind: 'stitch', solo: true, stitch: { d: 0, rows: 2, gap: 0.6 }, pts: [P('a', ...w), P('b', w[0] - 0.2, w[1] - 10.2, [w[0] - 0.4, w[1] - 13.4], [c[0] + 1.6, c[1] - 0.2]), P('c', ...c)] });
  for (const [p, id] of [['frontL', 'cf'], ['backL', 'cb'], ['frontL', 'in'], ['frontR', 'in']]) piece(g, p).pts.find(e => e.id === id).stitch = { ...row };
  g.thread = '#c08a4a'; return g;
}
