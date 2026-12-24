// Pattern drafting: every garment is drawn from body measurements (cm) and design options.
import { edgeLength, mirrorPiece, chainLength, splitEdge, outline } from './pattern.js';

const P = (id, x, y, c1, c2) => { const p = { id, x, y }; if (c1) p.c1 = c1; if (c2) p.c2 = c2; return p; };
const N = (en, ar) => ({ en, ar });
const elen = (piece, id) => edgeLength(piece.pts, piece.pts.findIndex(p => p.id === id));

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

const S = (id, a, b, x = {}) => ({ id, a, b, ...x });
const torsoSeams = () => [S('shoulderL', ['front:shL'], ['-back:shL']), S('shoulderR', ['front:shR'], ['-back:shR']), S('sideL', ['front:sideL'], ['-back:sideL']), S('sideR', ['front:sideR'], ['-back:sideR'])];
const sleeveSeams = () => ['L', 'R'].flatMap(s => [S('armF' + s, ['front:arm' + s], [`-sleeve${s}:capF`]), S('armB' + s, ['back:arm' + s], [`-sleeve${s}:capB`]), S('under' + s, [`sleeve${s}:ub`], [`-sleeve${s}:uf`])]);
const NECK = ['front:nkL', 'front:nkR', 'back:nkR', 'back:nkL'];
const HEM = ['front:hem', 'back:hem'];
const pairR = (l, name, on) => { const r = mirrorPiece(l, l.id.replace(/L$/, 'R'), name); r.place = { ...l.place, on: on || l.place.on.replace(/L$/, 'R') }; r.pair = l.id; l.pair = r.id; return r; };
const opt = (id, en, ar, min, max, def, step = 0.5) => ({ id, name: N(en, ar), min, max, def, step });

function topBase(m, o) {
  const W = (m.chest + o.ease) / 2, sh = m.shoulder + (o.dropShoulder || 0), slope = m.shoulder * 0.105 + (o.dropShoulder || 0) * 0.22, AD = m.chest * 0.125 + (m.gender === 'male' ? 12.6 : 11.4) + (o.ease - 8) * 0.1 + (o.depth || 0);
  const nw = m.neck * 0.42 + (o.neckW || 0);
  return { W, S: sh, slope, AD, nw };
}

// ---- building blocks ----------------------------------------------------
const lenOpt = (def, min = 40, max = 160) => opt('length', 'Body length', 'طول الجسم', min, max, def);
const O = {
  ease: d => opt('ease', 'Chest ease', 'راحة الصدر', -8, 60, d), sleeve: (d, a = 8, b = 72) => opt('sleeve', 'Sleeve length', 'طول الكم', a, b, d), sleeveW: d => opt('sleeveW', 'Sleeve width', 'عرض الكم', -6, 24, d),
  drop: d => opt('drop', 'Dropped shoulder', 'نزول الكتف', 0, 14, d), neckDrop: d => opt('neckDrop', 'Neck depth', 'عمق الرقبة', 4, 24, d), neckW: d => opt('neckW', 'Neck width', 'عرض الرقبة', -2, 14, d),
  hem: (d, a = -20, b = 90) => opt('hem', 'Hem flare', 'اتساع الذيل', a, b, d),
};
const fixed = v => (typeof v === 'function' ? v : () => v);

function top(m, o, x = {}) {
  const b = topBase(m, { ease: o.ease, dropShoulder: o.drop || 0, neckW: o.neckW || 0, depth: x.depth }), L = o.length || fixed(x.length)(m), hemW = b.W + (o.hem || 0) / 2;
  const common = { ...b, L, hemW, waistW: x.waistW, gap: x.gap, hemSA: x.hemSA, layer: x.layer, hemDrop: x.hemDrop };
  const front = bodice('front', N('Front', 'الأمام'), { side: 'front', ...common, drop: o.neckDrop, inset: x.insetF ?? 1.7, vneck: x.vneck }), back = bodice('back', N('Back', 'الظهر'), { side: 'back', ...common, drop: x.backDrop ?? 2, inset: x.insetB ?? 0.9 });
  const g = { pieces: [front, back], seams: torsoSeams() };
  if (o.sleeve) {
    const arm = elen(front, 'armL') + elen(back, 'armL'), B = m.bicep + (x.arm ?? 5) + o.ease * 0.2 + o.sleeveW, wrist = x.cuffW ? x.cuffW(m) : m.wrist + 10, t = Math.min(1, Math.max(0, (o.sleeve - 14) / 46));
    const sL = sleeve('sleeveL', N('Left sleeve', 'الكم الأيسر'), { B, hemW: x.sleeveHem ? x.sleeveHem(B) : B * 0.94 + (wrist - B * 0.94) * t, L: o.sleeve, armhole: arm, ease: x.capEase, hemSA: x.sleeveSA, gap: x.sleeveGap, layer: x.layer });
    g.pieces.push(sL, pairR(sL, N('Right sleeve', 'الكم الأيمن'))); g.seams.push(...sleeveSeams());
  }
  return g;
}
const piece = (g, id) => g.pieces.find(p => p.id === id);
const longSleeve = m => m.arm + 1.5;

function cuffs(g, m, o = {}) {
  const hemW = elen(piece(g, 'sleeveL'), 'hem'), w = o.w ? o.w(m) : hemW * 0.72, sl = piece(g, 'sleeveL'), len = -sl.pts[0].y;
  const c = strip('cuffL', N('Left cuff', 'الأسورة اليسرى'), w, o.h ?? 6, { fabric: o.fabric || 'trim', stiff: o.stiff, place: { on: 'armL', at: 0, x: 0, y: (o.h ?? 6) + len, up: sl.place.up, gap: 1.2, group: 'cuff' } });
  g.pieces.push(c, pairR(c, N('Right cuff', 'الأسورة اليمنى')));
  for (const s of ['L', 'R']) g.seams.push(S('cuff' + s, [`sleeve${s}:hem`], [`-cuff${s}:top`]), S('cuffEnd' + s, [`cuff${s}:r`], [`-cuff${s}:l`]));
}
function hemBand(g, h, ratio, fabric = 'trim', chain = HEM, open = false) {
  const n = chainLength(g, chain), w = n * ratio, L = -piece(g, chain[0].split(':')[0]).pts[0].y;
  g.pieces.push(strip('hemBand', N('Hem band', 'حزام الذيل'), w, h, { fabric, place: { on: 'torso', at: open ? 0.5 : 0.75, x: open ? 0 : -w / 2, y: h, ref: 'hps', dy: -L, gap: 2.2, group: 'band' } }));
  g.seams.push(S('band', chain, ['-hemBand:top'])); if (!open) g.seams.push(S('bandEnd', ['hemBand:r'], ['-hemBand:l']));
}
// a piece laid on top of another and stitched down along some of its edges
function patch(g, parent, id, name, pts, sewn, x = {}) {
  const p = piece(g, parent), q = { id, name, pts: pts.map(a => P(...a)), lines: [], grain: 0, fabric: x.fabric || 'main', layer: (p.layer || 0) + 1, place: { ...p.place, gap: (p.place.gap ?? 2) + 0.9, solo: true }, patchOf: parent, ...(x.piece || {}) };
  p.lines.push({ id, kind: 'stitch', closed: true, pts: q.pts.map(a => ({ ...a })) }); g.pieces.push(q);
  for (const e of sewn) g.seams.push(S(id + '-' + e, [`${id}:${e}`], [`${parent}/${id}:${q.pts.findIndex(a => a.id === e)}`], { patch: true }));
  return q;
}
// front opening: replaces the front by two halves that overlap by 2×ext at the centre
function openFront(g, ext = 1.75, kind = 'button', x = {}) {
  const f = piece(g, 'front'), at = id => f.pts.find(p => p.id === id), hem = at('hem'), cx = [0, at('nkR').y], L = { ...f, id: 'frontL', name: N('Left front', 'الأمام الأيسر'), lines: [], layer: (f.layer || 0) + (kind === 'button' ? 1 : 0) };
  const nm = { sideL: 'side', armL: 'arm', shL: 'sh', nkL: 'nk' };
  L.pts = [{ id: 'hem', x: -ext, y: hem.y, sa: hem.sa }, ...['sideL', 'armL', 'shL', 'nkL'].map(k => ({ ...at(k), id: nm[k] })), ...(ext ? [P('nkx', cx[0], cx[1])] : []), P('cf', -ext, cx[1])];
  if (hem.c1) { L.pts[0].c1 = [-ext + 6, hem.c1[1] + (hem.y - hem.c1[1]) * 0.2]; L.pts[0].c2 = hem.c2; }
  L.place = { ...f.place, at: 0, x: 0 };
  const R = mirrorPiece(L, 'frontR', N('Right front', 'الأمام الأيمن')); R.layer = f.layer || 0; R.place = { ...L.place }; L.pair = 'frontR'; R.pair = 'frontL';
  g.pieces.splice(g.pieces.indexOf(f), 1, L, R);
  const map = r => r.replace(/^(-?)front:(side|arm|sh|nk)([LR])$/, (_, d, e, s) => `${d}front${s}:${e}`);
  for (const s of g.seams) { s.a = s.a.map(map); s.b = s.b.map(map); }
  if (kind === 'zip') { g.seams.push(S('zip', ['frontR:cf'], ['-frontL:cf'], { kind: 'zip', closed: x.closed ?? 1, fromTop: false })); }
  if (kind === 'button') { const n = x.n ?? 7, y0 = cx[1] - (x.first ?? 6), y1 = hem.y + (x.last ?? 12); g.buttons = []; for (let i = 0; i < n; i++) { const y = y0 + (y1 - y0) * i / (n - 1); g.buttons.push({ id: 'b' + i, a: { piece: 'frontL', x: 0, y }, b: { piece: 'frontR', x: 0, y }, size: x.size ?? 1.1 }); } }
  return g;
}
const openNeck = ext => [...(ext ? ['frontR:nkx'] : []), 'frontR:nk', 'back:nkR', 'back:nkL', 'frontL:nk', ...(ext ? ['frontL:nkx'] : [])];
// shirt collar: a stand and a fall that folds over it
function shirtCollar(g, chain, x = {}) {
  const n = chainLength(g, chain), h = x.stand ?? 3, ext = x.ext ?? 1.75, d = x.fall ?? 4.6, pt = x.point ?? 2.6, w = n / 2, fab = x.fabric || 'main', wt = w - 0.8;
  const st = { id: 'stand', name: N('Collar stand', 'قاعدة الياقة'), pts: [P('bot', -w, 0, [-w * 0.5, -0.9], [w * 0.5, -0.9]), P('r', w, 0), P('tx2', wt, h), P('top', wt - ext, h), P('tx1', -wt + ext, h), P('l', -wt, h)], lines: [], grain: 90, fabric: fab, layer: 0, stiff: x.stiff ?? 9, place: { on: 'neck', at: 0.5, x: 0, y: 0, ref: 'hps', dy: 0, width: n * 1.03, slope: -0.26, flare: -0.05 } };
  if (!x.noFall) {
    const k = wt - ext, f = { id: 'fall', name: N('Collar', 'الياقة'), pts: [P('outer', -k - pt, -d - 1.6, [-k * 0.5, -d + 0.2], [k * 0.5, -d + 0.2]), P('pr', k + pt, -d - 1.6), P('seam', k, 0, [k * 0.5, 0.5], [-k * 0.5, 0.5]), P('pl', -k, 0)], lines: [], grain: 90, fabric: fab, layer: 1, stiff: x.stiffFall ?? 7, place: { on: 'neck', at: 0.5, x: 0, y: 0, ref: 'hps', dy: h, width: n * 1.03, gap: 1.1, slope: -0.26, flare: -0.32, group: 'fall' } };
    g.pieces.push(f); g.seams.push(S('collar', ['stand:top'], ['fall:seam'], { angle: 0, strength: 0.02, turn: true }));
  }
  g.pieces.push(st); g.seams.push(S('neck', chain, ['-stand:bot']));
  if (x.button !== false && ext) (g.buttons ??= []).push({ id: 'collar', a: { piece: 'stand', x: -w + ext, y: h / 2 - 0.3 }, b: { piece: 'stand', x: w - ext, y: h / 2 - 0.3 }, size: x.size ?? 1.1 });
}
// cuts a yoke off the top of the back
function yoke(g, depth) {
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
const girth = (m, h) => m.girthAt ? m.girthAt(h) : m.waist + (m.hips - m.waist) * Math.max(0, Math.min(1, (m.waistHeight - h) / (m.waistHeight - m.hipHeight)));
// trousers: y = 0 is the waist
function trousers(m, o) {
  const rise = m.waistHeight - m.inseam + o.rise, hipY = -(m.waistHeight - m.hipHeight) - Math.min(0, 0), H = m.hips + o.ease, low = o.low || 0, W = girth(m, m.waistHeight - low) + (o.waistEase ?? 1);
  const Hf = H / 4 - 0.8, Hb = H / 4 + 0.8, ef = m.hips * 0.066, eb = m.hips * 0.108, yc = -rise, yh = yc - o.length, wf = W / 4 - 0.5, wb = W / 4 + 0.5, knee = yc - m.inseam * 0.42;
  const hw = o.hemW, kf = Math.max(hw * 0.5 - 1, (Hf + ef) * (o.taper ?? 0.8)), xf = (Hf - ef) / 2, xb = -(Hb - eb) / 2, yt = -low, fu = 1.1 * (1 - low / 14); void knee;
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
const WAIST = ['frontL:waist', 'frontR:waist', 'backR:waist', 'backL:waist'];
function waistband(g, chain, h, w, x = {}) {
  const b = strip('waistband', N('Waistband', 'حزام الوسط'), w, h, { fabric: x.fabric || 'main', stiff: x.stiff ?? 4, grip: 2.5, place: { on: 'torso', at: 0.25, x: w / 2, y: 0, ref: 'waist', dy: x.dy ?? 0, gap: 1.6, group: 'band' } });
  if (x.elastic) { b.pts.find(p => p.id === 'top').elastic = { ratio: x.elastic, force: x.force ?? 22 }; b.pts.find(p => p.id === 'bot').elastic = { ratio: x.elastic, force: x.force ?? 22 }; b.lines.push({ id: 'el', kind: 'internal', pts: [P('a', -w / 2, h / 2), P('b', w / 2, h / 2)], elastic: { ratio: x.elastic, force: x.force ?? 22 } }); }
  g.pieces.push(b); g.seams.push(S('waist', chain, ['-waistband:bot']), S('waistEnd', ['waistband:r'], ['-waistband:l']));
}
// skirt panel with optional waist darts; front seen from the front
function skirtPanel(id, name, { side, W, H, hemW, hipY, L, darts = 0, dartLen = 10, drop = 0 }) {
  const a = side === 'front' ? 'L' : 'R', b = side === 'front' ? 'R' : 'L', dw = darts ? Math.min(3, (H - W) / 2 / 2) : 0, w = W / 2 + dw, pts = [{ ...P('hem', -hemW / 2, -L), sa: 3 }, P('low' + a, hemW / 2, -L), P('hip' + a, H / 2, hipY, [H / 2, hipY * 0.55], [w + 0.4, hipY * 0.2])];
  if (dw) { const x = w * 0.5; pts.push(P('w1', w, 0.6, [w * 0.8, 0.2], [x + dw / 2 + 1, 0]), P('d1', x + dw / 2, 0), P('d2', x, -dartLen), P('w2', x - dw / 2, 0, [x - dw / 2 - 2, -drop], [-x + dw / 2 + 2, -drop]), P('d3', -x + dw / 2, 0), P('d4', -x, -dartLen), P('w3', -x - dw / 2, 0, [-x - dw / 2 - 1, 0], [-w * 0.8, 0.2])); } else pts.push(P('waist', w, 0.8, [w * 0.55, -drop], [-w * 0.55, -drop]));
  pts.push(P('hip' + b, -w, dw ? 0.6 : 0.8, [-w - 0.4, hipY * 0.2], [-H / 2, hipY * 0.55]), P('low' + b, -H / 2, hipY));
  return { id, name, pts, lines: [], grain: 0, fabric: 'main', layer: 0, place: { on: 'torso', at: side === 'front' ? 0 : 0.5, x: 0, y: 0, ref: 'waist', gap: 2 } };
}
const skirtSides = () => ['L', 'R'].flatMap(s => [S('hip' + s, ['front:hip' + s], ['-back:hip' + s]), S('low' + s, ['front:low' + s], ['-back:low' + s])]);
const dartSeams = p => [S(p + 'D1', [`${p}:d1`], [`-${p}:d2`]), S(p + 'D2', [`${p}:d3`], [`-${p}:d4`])];

// quilted filling: an inner copy of a piece, joined at its outline and along quilting lines, blown up between
function quilt(g, ids, step, pressure) {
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

const F1 = (base, color, extra) => ({ base, color, ...extra });
const TOPS = N('Tops', 'علوي'), BOTTOMS = N('Bottoms', 'سفلي'), DRESSES = N('Dresses and modest wear', 'فساتين وملابس محتشمة'), OUTER = N('Outerwear', 'ملابس خارجية');
export const GROUPS = [TOPS, BOTTOMS, DRESSES, OUTER];

export const GARMENTS = {
  tshirt: {
    name: N('T-shirt', 'تيشيرت'), group: TOPS, gender: 'both',
    options: [O.ease(12), lenOpt(0, 0, 100), O.sleeve(22), O.sleeveW(2), O.drop(1), O.neckDrop(9), O.neckW(2)],
    fabrics: { main: F1('jersey', '#f1efe9'), trim: F1('rib', '#f1efe9') },
    draft(m, o) { const g = top(m, o, { length: m => m.height * (m.gender === 'male' ? 0.4 : 0.37) }); collarRib(g, 0.88, 2.2); return g; },
  },
  oversized: {
    name: N('Oversized T-shirt', 'تيشيرت أوفر سايز'), group: TOPS, gender: 'both',
    options: [O.ease(32), lenOpt(0, 0, 100), O.sleeve(24), O.sleeveW(6), O.drop(8), O.neckDrop(9), O.neckW(2)],
    fabrics: { main: F1('heavyJersey', '#24343c'), trim: F1('rib', '#24343c') },
    draft(m, o) { const g = top(m, o, { length: m => m.height * (m.gender === 'male' ? 0.42 : 0.4) }); collarRib(g, 0.87, 2.6); return g; },
  },
  tank: {
    name: N('Tank top', 'توب بحمالات'), group: TOPS, gender: 'both',
    options: [O.ease(4), lenOpt(0, 0, 100), O.neckDrop(15), O.neckW(4)],
    fabrics: { main: F1('rib', '#c9b59b') },
    draft(m, o) { const g = top({ ...m, shoulder: m.shoulder - 7 }, { ...o, sleeve: 0 }, { length: m => m.height * 0.37, backDrop: 8, insetF: 2.4, insetB: 2, depth: -1 }); return g; },
  },
  polo: {
    name: N('Polo shirt', 'بولو'), group: TOPS, gender: 'both',
    options: [O.ease(12), lenOpt(0, 0, 100), O.sleeve(22), O.sleeveW(1), O.drop(0), O.neckDrop(8), O.neckW(0)],
    fabrics: { main: F1('pique', '#1f4e5f'), trim: F1('rib', '#1f4e5f') },
    draft(m, o) {
      const g = top(m, o, { length: m => m.height * (m.gender === 'male' ? 0.4 : 0.37) }), y = piece(g, 'front').pts.find(p => p.id === 'nkR').y;
      patch(g, 'front', 'placket', N('Placket', 'المرد'), [['bot', -1.6, y - 15], ['r', 1.6, y - 15], ['top', 1.6, y - 0.3], ['l', -1.6, y - 0.3]], ['bot', 'r', 'top', 'l'], { piece: { stiff: 3 } });
      const chain = ['front:nkR', 'back:nkR', 'back:nkL', 'front:nkL']; shirtCollar(g, chain, { stand: 2.6, fall: 5, point: 1.6, ext: 0, fabric: 'trim', stiff: 5, stiffFall: 3, button: false });
      g.studs = [3.5, 8.5].map((d, i) => ({ id: 's' + i, piece: 'placket', x: 0, y: y - d, size: 1.1 }));
      return g;
    },
  },
  shirt: {
    name: N('Button-down shirt', 'قميص'), group: TOPS, gender: 'both',
    options: [O.ease(16), lenOpt(0, 0, 100), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 72, 0), O.sleeveW(2), O.drop(1), O.neckDrop(8), opt('neckW', 'Neck width', 'عرض الرقبة', -2, 6, 0)],
    fabrics: { main: F1('poplin', '#dfe8ee'), trim: F1('poplin', '#dfe8ee') },
    draft(m, o) {
      const g = top(m, { ...o, sleeve: (o.sleeve || longSleeve(m)) - 6 }, { length: m => m.height * (m.gender === 'male' ? 0.43 : 0.4), cuffW: m => m.wrist + 12, hemDrop: 0, arm: 6, sleeveSA: 1, hemSA: 1.5 });
      openFront(g, 1.75, 'button', { n: 7 }); yoke(g, 9);
      cuffs(g, m, { h: 6, w: m => m.wrist + 6.5, fabric: 'main', stiff: 6 });
      const ch = openNeck(1.75).map(r => r.replace('back:', 'yoke:')); shirtCollar(g, ch, {});
      const y = -m.chest * 0.17 - 4; patch(g, 'frontL', 'pocket', N('Chest pocket', 'جيب الصدر'), [['b1', 5, y - 11], ['b2', 10.5, y - 12.5], ['r', 16, y - 11], ['open', 16, y], ['l', 5, y]], ['b1', 'b2', 'r', 'l']);
      return g;
    },
  },
  sweatshirt: {
    name: N('Sweatshirt', 'سويت شيرت'), group: TOPS, gender: 'both',
    options: [O.ease(24), lenOpt(0, 0, 100), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 72, 0), O.sleeveW(4), O.drop(5), O.neckDrop(8), O.neckW(2)],
    fabrics: { main: F1('fleece', '#8c9a86'), trim: F1('rib', '#8c9a86') },
    draft(m, o) { const g = top(m, { ...o, sleeve: (o.sleeve || longSleeve(m)) - 6 }, { length: m => m.height * (m.gender === 'male' ? 0.38 : 0.35) - 6, cuffW: m => m.wrist + 12, arm: 7, sleeveSA: 1, hemSA: 1 }); collarRib(g, 0.86, 2.8); cuffs(g, m, { h: 6.5, w: m => m.wrist + 3 }); hemBand(g, 6.5, 0.84); return g; },
  },
  hoodie: {
    name: N('Hoodie', 'هودي'), group: TOPS, gender: 'both',
    options: [O.ease(28), lenOpt(0, 0, 100), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 72, 0), O.sleeveW(5), O.drop(6), O.neckDrop(9), O.neckW(3), opt('hood', 'Hood height', 'ارتفاع الهود', 30, 42, 35)],
    fabrics: { main: F1('fleece', '#b8913f'), trim: F1('rib', '#b8913f') },
    draft(m, o) {
      const g = top(m, { ...o, sleeve: (o.sleeve || longSleeve(m)) - 6 }, { length: m => m.height * (m.gender === 'male' ? 0.39 : 0.36) - 6, cuffW: m => m.wrist + 12, arm: 7, sleeveSA: 1, hemSA: 1 });
      const n = chainLength(g, ['front:nkL', 'back:nkL']), h = o.hood, w = 25.5, mk = k => ({ id: 'hoodL', name: N('Left hood', 'الهود الأيسر'), pts: [P('neck', 0, 0, [k * 0.35, 1.2], [k * 0.7, 1.4]), P('cs', k, 2.6, [w + 1.5, h * 0.42], [w + 1.5, h * 1.06]), P('top', w * 0.42, h, [w * 0.25, h - 0.2], [w * 0.1, h - 0.6]), P('face', 0.5, h - 1.6, [-1.5, h * 0.6], [-1.6, h * 0.3])], lines: [], grain: 0, fabric: 'main', layer: 0, place: { on: 'flat', x: 11.5, y: 0, ref: 'hps', dy: 0, o: [14.5, 'hps', 0.5], r: [0, 0, -1], u: [0, 1, 0], bend: 0.012 } });
      let lo = 10, hi = 40; for (let i = 0; i < 24; i++) { const k = (lo + hi) / 2; if (elen(mk(k), 'neck') < n) lo = k; else hi = k; }
      const HL = mk(lo), HR = mirrorPiece(HL, 'hoodR', N('Right hood', 'الهود الأيمن')); HR.place = { ...HL.place, x: -11.5, o: [-14.5, 'hps', 0.5], r: [0, 0, 1] }; HL.pair = 'hoodR'; HR.pair = 'hoodL'; g.pieces.push(HL, HR);
      g.seams.push(S('hoodNL', ['back:nkL', 'front:nkL'], ['-hoodL:neck']), S('hoodNR', ['front:nkR', 'back:nkR'], ['-hoodR:neck']), S('hoodC', ['hoodL:cs', 'hoodL:top'], ['-hoodR:cs', '-hoodR:top']));
      const y = piece(g, 'front').pts[0].y + 0.6, t = 13; patch(g, 'front', 'pocket', N('Kangaroo pocket', 'جيب الكنغر'), [['bot', -16, y], ['r1', 16, y], ['r2', 16, y + 7], ['top', t - 2, y + 19], ['l2', -t + 2, y + 19], ['l1', -16, y + 7]], ['bot', 'r1', 'top', 'l1']);
      cuffs(g, m, { h: 6.5, w: m => m.wrist + 3 }); hemBand(g, 6.5, 0.84); return g;
    },
  },
  trousers: {
    name: N('Straight trousers', 'بنطلون مستقيم'), group: BOTTOMS, gender: 'both',
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', 0, 40, 7), opt('length', 'Inside leg', 'طول الرجل الداخلي', 0, 95, 0), opt('hemW', 'Hem width', 'عرض الذيل', 28, 90, 42), opt('rise', 'Crotch ease', 'راحة الحجر', 0, 12, 1.5), opt('low', 'Lower waist', 'خفض الوسط', 0, 14, 6)],
    fabrics: { main: F1('suiting', '#4b5057') },
    draft(m, o) { const g = trousers(m, { ...o, length: o.length || m.inseam - 5, taper: 0.86 }); waistband(g, WAIST, 3.8, chainLength(g, WAIST) * 0.985, { dy: -o.low + 0.4 }); return g; },
  },
  jeans: {
    name: N('Jeans', 'جينز'), group: BOTTOMS, gender: 'both',
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', -2, 30, 4), opt('length', 'Inside leg', 'طول الرجل الداخلي', 0, 95, 0), opt('hemW', 'Hem width', 'عرض الذيل', 26, 70, 38), opt('rise', 'Crotch ease', 'راحة الحجر', 0, 10, 0.8), opt('low', 'Lower waist', 'خفض الوسط', 0, 14, 7)],
    fabrics: { main: F1('denim', '#33506e') },
    draft(m, o) {
      const g = trousers(m, { ...o, length: o.length || m.inseam - 4, taper: 0.76 }); waistband(g, WAIST, 4, chainLength(g, WAIST) * 0.98, { dy: -o.low + 0.4 });
      const x = -m.hips * 0.145, y = -(m.waistHeight - m.hipHeight) * 0.62 - o.low * 0.3;
      for (const s of ['L', 'R']) { const k = s === 'L' ? 1 : -1, a = [[-7, y], [7, y], [6.4, y - 12.5], [0, y - 15], [-6.4, y - 12.5]].map(q => [x * k + q[0], q[1]]); patch(g, 'back' + s, 'pocket' + s, s === 'L' ? N('Left back pocket', 'الجيب الخلفي الأيسر') : N('Right back pocket', 'الجيب الخلفي الأيمن'), [['b1', ...a[4]], ['b2', ...a[3]], ['r', ...a[2]], ['open', ...a[1]], ['l', ...a[0]]], ['b1', 'b2', 'r', 'l']); }
      return g;
    },
  },
  wide: {
    name: N('Wide-leg trousers', 'بنطلون واسع'), group: BOTTOMS, gender: 'both',
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', 0, 40, 12), opt('length', 'Inside leg', 'طول الرجل الداخلي', 0, 95, 0), opt('hemW', 'Hem width', 'عرض الذيل', 40, 110, 66), opt('rise', 'Crotch ease', 'راحة الحجر', 0, 12, 2), opt('low', 'Lower waist', 'خفض الوسط', 0, 14, 1)],
    fabrics: { main: F1('crepe', '#d8cdbd') },
    draft(m, o) { const g = trousers(m, { ...o, length: o.length || m.inseam - 4, taper: 1 }); waistband(g, WAIST, 4, chainLength(g, WAIST) * 0.985, { dy: -o.low + 0.4 }); return g; },
  },
  joggers: {
    name: N('Joggers', 'بنطلون رياضي'), group: BOTTOMS, gender: 'both',
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', 0, 40, 14), opt('length', 'Inside leg', 'طول الرجل الداخلي', 0, 95, 0), opt('hemW', 'Leg opening', 'فتحة الرجل', 26, 60, 36), opt('rise', 'Crotch ease', 'راحة الحجر', 0, 12, 3), opt('low', 'Lower waist', 'خفض الوسط', 0, 14, 5)],
    fabrics: { main: F1('fleece', '#9aa3a8'), trim: F1('rib', '#9aa3a8') },
    draft(m, o) {
      const g = trousers(m, { ...o, length: (o.length || m.inseam - 6) - 6, taper: 0.8, waistEase: 18 }); waistband(g, WAIST, 4.5, chainLength(g, WAIST), { dy: -o.low + 0.4, elastic: girth(m, m.waistHeight - o.low) * 0.9 / chainLength(g, WAIST), force: 45, stiff: 1.5, fabric: 'main' });
      const yh = piece(g, 'frontL').pts[0].y, w = m.calf * 0.66, x = 0; for (const s of ['L', 'R']) { g.pieces.push(strip('ankle' + s, s === 'L' ? N('Left ankle rib', 'ريب الكاحل الأيسر') : N('Right ankle rib', 'ريب الكاحل الأيمن'), w, 6, { fabric: 'trim', place: { on: 'leg' + s, at: s === 'L' ? 0.25 : -0.25, x: s === 'L' ? w / 2 : -w / 2, y: 6, ref: 'waist', dy: yh, gap: 1.5 }, pair: 'ankle' + (s === 'L' ? 'R' : 'L') })); void x; }
      g.seams.push(S('ankL', ['backL:hem', 'frontL:hem'], ['-ankleL:top']), S('ankLe', ['ankleL:r'], ['-ankleL:l']), S('ankR', ['frontR:hem', 'backR:hem'], ['-ankleR:top']), S('ankRe', ['ankleR:r'], ['-ankleR:l']));
      return g;
    },
  },
  shorts: {
    name: N('Shorts', 'شورت'), group: BOTTOMS, gender: 'both',
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', 0, 40, 12), opt('length', 'Inside leg', 'طول الرجل الداخلي', 6, 40, 18), opt('hemW', 'Leg opening', 'فتحة الرجل', 48, 90, 64), opt('rise', 'Crotch ease', 'راحة الحجر', 0, 12, 2.5), opt('low', 'Lower waist', 'خفض الوسط', 0, 14, 5)],
    fabrics: { main: F1('twill', '#a68a64') },
    draft(m, o) { const g = trousers(m, { ...o, taper: 1.04, waistEase: 14 }); waistband(g, WAIST, 4, chainLength(g, WAIST), { dy: -o.low + 0.4, elastic: girth(m, m.waistHeight - o.low) * 0.92 / chainLength(g, WAIST), force: 40, stiff: 2 }); return g; },
  },
  pencil: {
    name: N('Pencil skirt with darts', 'تنورة ضيقة ببنسات'), group: BOTTOMS, gender: 'female',
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', 0, 20, 4), opt('length', 'Length', 'الطول', 38, 100, 60), opt('taper', 'Hem taper', 'تضييق الذيل', -6, 12, 4)],
    fabrics: { main: F1('suiting', '#6e2f3a') },
    draft(m, o) { const H = (m.hips + o.ease) / 2, W = (m.waist + 1.5) / 2, hy = -(m.waistHeight - m.hipHeight), a = { W, H, hemW: H - o.taper, hipY: hy, L: o.length, darts: 2 }; const front = skirtPanel('front', N('Front', 'الأمام'), { side: 'front', ...a, dartLen: 9, drop: 0.8 }), back = skirtPanel('back', N('Back', 'الخلف'), { side: 'back', ...a, dartLen: 12, drop: 1 }); const g = { pieces: [front, back], seams: [...skirtSides(), ...dartSeams('front'), ...dartSeams('back')] }; const ch = ['front:w1', 'front:w2', 'front:w3', 'back:w1', 'back:w2', 'back:w3']; waistband(g, ch, 3.5, chainLength(g, ch) * 0.99, { dy: 0.4 }); return g; },
  },
  aline: {
    name: N('A-line skirt', 'تنورة كلوش'), group: BOTTOMS, gender: 'female',
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', 2, 30, 8), opt('length', 'Length', 'الطول', 35, 105, 70), opt('flare', 'Hem flare', 'اتساع الذيل', 0, 120, 60)],
    fabrics: { main: F1('viscose', '#a3b18a') },
    draft(m, o) { const H = (m.hips + o.ease) / 2, W = (m.waist + 1.5) / 2, hy = -(m.waistHeight - m.hipHeight), a = { W, H, hemW: H + o.flare / 2, hipY: hy, L: o.length, drop: 1.2 }; const g = { pieces: [skirtPanel('front', N('Front', 'الأمام'), { side: 'front', ...a }), skirtPanel('back', N('Back', 'الخلف'), { side: 'back', ...a })], seams: skirtSides() }; for (const p of g.pieces) { const h = p.pts[0]; h.c1 = [-a.hemW * 0.2, -o.length - o.flare * 0.045]; h.c2 = [a.hemW * 0.2, -o.length - o.flare * 0.045]; } waistband(g, ['front:waist', 'back:waist'], 3.5, chainLength(g, ['front:waist', 'back:waist']) * 0.99, { dy: 0.4 }); return g; },
  },
  circle: {
    name: N('Circle skirt', 'تنورة دائرية'), group: BOTTOMS, gender: 'female',
    options: [opt('length', 'Length', 'الطول', 30, 95, 62), opt('fullness', 'Fullness (degrees)', 'الاتساع (درجة)', 150, 360, 320, 10)],
    fabrics: { main: F1('satin', '#2f5d50') },
    draft(m, o) {
      const span = o.fullness * Math.PI / 180, r = (m.waist + 1.5) / span, half = span / 4, R = r + o.length, k = (a) => 4 / 3 * Math.tan(a / 4), pt = (q, a) => [q * Math.sin(a), -q * Math.cos(a)];
      const mk = (id, name, at) => { const A = pt(R, -half), B = pt(R, half), C = pt(r, half), D = pt(r, -half), M = pt(R, 0), Q = pt(r, 0), t = k(half), T = (q, a, s) => { const p = pt(q, a); return [p[0] + s * q * t * Math.cos(a), p[1] + s * q * t * Math.sin(a)]; }; const f = id === 'front', a = f ? 'L' : 'R', b = f ? 'R' : 'L'; return { id, name, pts: [{ ...P('hem', ...A, T(R, -half, 1), T(R, 0, -1)), sa: 1 }, { ...P('hem2', ...M, T(R, 0, 1), T(R, half, -1)), sa: 1 }, P('side' + a, ...B), P('waist', ...C, T(r, half, -1), T(r, 0, 1)), P('waist2', ...Q, T(r, 0, -1), T(r, -half, 1)), P('side' + b, ...D)], lines: [], grain: 0, fabric: 'main', layer: 0, place: { on: 'cone', at, cx: 0, cy: 0, r, span, ref: 'waist', gap: 1.6 } }; };
      const g = { pieces: [mk('front', N('Front', 'الأمام'), 0), mk('back', N('Back', 'الخلف'), 0.5)], seams: [S('sideL', ['front:sideL'], ['-back:sideL']), S('sideR', ['front:sideR'], ['-back:sideR'])] };
      waistband(g, ['front:waist', 'front:waist2', 'back:waist', 'back:waist2'], 3.5, m.waist + 1.5, { dy: 0.4 }); return g;
    },
  },
  dress: {
    name: N('A-line dress', 'فستان'), group: DRESSES, gender: 'female',
    options: [O.ease(7), lenOpt(0, 0, 150), opt('waist', 'Waist shaping', 'تحديد الوسط', 0, 14, 7), O.hem(46), O.neckDrop(12), O.neckW(6), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 66, 0)],
    fabrics: { main: F1('crepe', '#7a2e3b') },
    draft(m, o) { const b = topBase(m, { ease: o.ease }), L = o.length || m.height * 0.6; const g = top({ ...m, shoulder: m.shoulder - (o.sleeve ? 0 : 2.5) }, { ...o, sleeveW: 2 }, { length: () => L, backDrop: 4, waistW: b.W + o.hem / 4 - o.waist, insetF: 2, insetB: 1.4, hemDrop: o.hem * 0.05, hemSA: 2 }); return g; },
  },
  abaya: {
    name: N('Abaya', 'عباية'), group: DRESSES, gender: 'female',
    options: [O.ease(34), lenOpt(0, 0, 165), O.hem(70), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 72, 0), opt('cuff', 'Sleeve opening', 'فتحة الكم', 26, 80, 46), O.drop(6), O.neckDrop(8), O.neckW(2)],
    fabrics: { main: F1('nida', '#17191c') },
    draft(m, o) { const g = top(m, { ...o, sleeveW: 8, sleeve: o.sleeve || m.arm }, { length: m => m.height - (m.height - m.waistHeight - m.backLength) - 1 - 3, sleeveHem: () => o.cuff, arm: 8, hemDrop: o.hem * 0.045, hemSA: 2 }); return g; },
  },
  thobe: {
    name: N('Thobe', 'ثوب'), group: DRESSES, gender: 'male',
    options: [O.ease(22), lenOpt(0, 0, 165), O.hem(34), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 74, 0), O.sleeveW(3), O.neckDrop(7), opt('neckW', 'Neck width', 'عرض الرقبة', -2, 6, -0.5)],
    fabrics: { main: F1('poplin', '#f3f3ef', { props: { gsm: 145, bendWarp: 11, bendWeft: 8 } }) },
    draft(m, o) {
      const g = top(m, { ...o, drop: 1, sleeve: o.sleeve || m.arm + 3 }, { length: m => m.waistHeight + m.backLength - 7, cuffW: m => m.wrist + 9, arm: 7, hemDrop: o.hem * 0.03, hemSA: 4 }), y = piece(g, 'front').pts.find(p => p.id === 'nkR').y;
      patch(g, 'front', 'placket', N('Placket', 'المرد'), [['bot', -1.7, y - 30], ['r', 1.7, y - 30], ['top', 1.7, y - 0.3], ['l', -1.7, y - 0.3]], ['bot', 'r', 'top', 'l'], { piece: { stiff: 3 } });
      shirtCollar(g, ['front:nkR', 'back:nkR', 'back:nkL', 'front:nkL'], { stand: 3.8, ext: 0, noFall: true, stiff: 14, button: false });
      g.studs = [3, 10, 17, 24].map((d, i) => ({ id: 's' + i, piece: 'placket', x: 0, y: y - d, size: 1 })); return g;
    },
  },
  bomber: {
    name: N('Bomber jacket', 'جاكيت بومبر'), group: OUTER, gender: 'both',
    options: [O.ease(28), lenOpt(0, 0, 100), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 74, 0), O.sleeveW(6), O.drop(3), O.neckDrop(8), O.neckW(3), opt('zip', 'Zip closed (%)', 'إغلاق السحاب (%)', 0, 100, 60, 5)],
    fabrics: { main: F1('nylon', '#3f4a3c', { props: { gsm: 210, bendWarp: 28, bendWeft: 24, thick: 0.9 } }), trim: F1('rib', '#2f382d') },
    draft(m, o) {
      const g = top(m, { ...o, sleeve: (o.sleeve || longSleeve(m) + 1) - 6 }, { length: m => m.height * (m.gender === 'male' ? 0.385 : 0.355) - 6, cuffW: m => m.wrist + 13, arm: 9, sleeveSA: 1, hemSA: 1, gap: 3.2, sleeveGap: 2.4 });
      openFront(g, 0, 'zip', { closed: o.zip / 100 }); const ch = openNeck(0), n = chainLength(g, ch), w = n * 0.9;
      const r = strip('neckRib', N('Neck rib', 'ريب الرقبة'), w, 6, { fabric: 'trim', stiff: 2, place: { on: 'neck', at: 0.5, x: 0, y: 0, ref: 'hps', dy: 0, width: n * 1.02, slope: -0.28, flare: -0.12 } }); g.pieces.push(r); g.seams.push(S('neck', ch, ['-neckRib:bot']));
      cuffs(g, m, { h: 6.5, w: m => m.wrist + 4 }); hemBand(g, 6.5, 0.86, 'trim', ['frontR:hem', 'back:hem', 'frontL:hem'], true); fixBand(g); return g;
    },
  },
  puffer: {
    name: N('Puffer vest', 'صديري منفوخ'), group: OUTER, gender: 'both',
    options: [O.ease(26), lenOpt(0, 0, 100), O.neckDrop(6), O.neckW(4), opt('step', 'Quilting distance', 'مسافة التنجيد', 5, 16, 9), opt('fill', 'Filling (Pa)', 'قوة الحشو (باسكال)', 0, 60, 24, 2), opt('zip', 'Zip closed (%)', 'إغلاق السحاب (%)', 0, 100, 100, 5)],
    fabrics: { main: F1('nylon', '#c2552d'), lining: F1('nylon', '#2b2f33') },
    draft(m, o) {
      const g = top({ ...m, shoulder: m.shoulder - 3 }, { ...o, sleeve: 0 }, { length: m => m.height * (m.gender === 'male' ? 0.385 : 0.36), depth: 2.5, gap: 3.4, hemSA: 1 }); openFront(g, 0, 'zip', { closed: o.zip / 100 });
      const ch = openNeck(0), n = chainLength(g, ch), r = strip('collar', N('Collar', 'الياقة'), n * 0.98, 6.5, { stiff: 5, place: { on: 'neck', at: 0.5, x: 0, y: 0, ref: 'hps', dy: 0, width: n * 1.05, slope: -0.28, flare: -0.05 } }); g.pieces.push(r); g.seams.push(S('neck', ch, ['-collar:bot']));
      quilt(g, ['frontL', 'frontR', 'back'], o.step, o.fill); return g;
    },
  },
};
// an open hem band starts and ends at the centre front
function fixBand(g) { const b = piece(g, 'hemBand'), s = g.seams.find(q => q.id === 'band'); b.place.at = 0.5; b.place.x = 0; s.a = ['frontL:hem', 'back:hem', 'frontR:hem']; }

// ribbed band sewn to the neckline
function collarRib(g, ratio, h, fabric = 'trim', extra = {}) {
  const n = chainLength(g, NECK), w = n * ratio, r = strip('neckRib', N('Neck rib', 'ريب الرقبة'), w, h, { fabric, place: { on: 'neck', at: 0.25, x: w / 2, y: 0, ref: 'hps', dy: 0, width: n * 1.02, slope: -0.3, flare: -0.25 }, ...extra });
  r.pts.forEach(p => { p.sa = 1; });
  g.pieces.push(r); g.seams.push(S('neck', NECK, ['-neckRib:bot']), S('neckEnd', ['neckRib:r'], ['-neckRib:l']));
}

export function defaults(kind) { const o = {}; for (const x of GARMENTS[kind].options) o[x.id] = x.def; return o; }
export function draft(kind, m, opts = {}) {
  const G = GARMENTS[kind], o = { ...defaults(kind), ...opts }, g = G.draft(m, o);
  return { kind, name: G.name, options: o, buttons: [], studs: [], fabrics: structuredClone(G.fabrics), ...g };
}
