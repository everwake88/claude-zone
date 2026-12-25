// Garment measurements, fit against the body, grading and carrying hand edits from one draft to another.
import { bounds, chainLength, clone, flattenEdge, outline, pieceById, polyLen } from './pattern.js';
import { draft, GARMENTS } from './drafts.js';
import { follow } from './inside.js';

const pt = (p, ...ids) => { for (const i of ids) { const q = p?.pts.find(k => k.id === i); if (q) return q; } return null; };
const edge = (p, ...ids) => ids.reduce((s, id) => { const i = p.pts.findIndex(q => q.id === id); return i < 0 ? s : s + polyLen(flattenEdge(p.pts, i)); }, 0);
// width of a piece at a height; for a half front only the part from centre to side counts
function span(p, y, half) { const o = outline(p); let a = 1e9, b = -1e9; for (let i = 0; i < o.length; i++) { const u = o[i], v = o[(i + 1) % o.length]; if ((u[1] - y) * (v[1] - y) <= 0 && u[1] !== v[1]) { const x = u[0] + (v[0] - u[0]) * (y - u[1]) / (v[1] - u[1]); a = Math.min(a, x); b = Math.max(b, x); } } if (b < a) return 0; return half ? 2 * Math.max(Math.abs(a), Math.abs(b)) : b - a; }
const n = (en, ar) => ({ en, ar });

export function poms(g) {
  const P = id => pieceById(g, id), out = [], add = (id, name, v, tol = 1, girth) => { if (v > 0.1) out.push({ id, name, v, tol, girth }); };
  const f = P('front'), fT = P('frontL'), F = f || fT, b = P('back'), half = !f && !!fT, legs = !!P('legFL'), fL = P('legFL') || fT, bL = P('legBL') || P('backL'), sl = P('sleeveL'), band = P('hemBand') || P('hemBandL'), Y1 = P('yokeFL'), wb = P('waistband'), cuff = P('cuffL'), yoke = P('yoke');
  const h = p => { const q = p && bounds(outline(p)); return q ? q.h : 0; };
  if (F && b && pt(F, 'armL', 'arm', 'underL', 'under')) {
    const wing = pt(F, 'underL', 'under'), arm = wing || pt(F, 'armL', 'arm'), hem = pt(F, 'hem'), nk = pt(F, 'nkL', 'nk'), bb = bounds(outline(F)), rag = !wing && !Y1 && !pt(F, 'shL', 'sh'), W = y => (span(F, y, half) + span(b, y)) / 2;
    if (rag) bb.y1 = 0; if (Y1) bb.y1 = bounds(outline(Y1)).y1; bb.h = bb.y1 - bb.y0; const yA = wing ? Math.min(wing.y, pt(F, 'cuffL', 'cuff').y) : arm.y; const top = yoke ? Math.max(...yoke.pts.map(q => q.y)) : bb.y1, skirt = P('skirtF'), skirt2 = P('skirtF1');
    add('chest', n('Chest width, 1 cm below armhole', 'عرض الصدر أسفل الإبط بـ 1 سم'), W(yA - 1), 1, 'chest'); if (bb.h > 55) add('waist', n('Waist width', 'عرض الوسط'), W(yA - (bb.h > 90 ? 18 : 16)), 1, 'waist'); if (bb.h > 90) add('hip', n('Hip width', 'عرض الأرداف'), W(yA - 38), 1, 'hips');
    const bw = band && bounds(outline(band)).w, low2 = skirt2 || skirt; if (legs || skirt) add('seamW', n('Waist seam width', 'عرض خياطة الوسط'), W(hem.y + 0.3), 1); if (!legs) add('hem', n('Hem width', 'عرض الذيل'), low2 ? edge(low2, 'hem') : band ? (P('hemBandL') ? bw - 1.5 : bw / 2) : W(hem.y + 0.3), 1); void nk;
    add('length', legs ? n('Shoulder at neck to waist seam', 'من الكتف عند الرقبة إلى خياطة الوسط') : n('Length from shoulder at neck', 'الطول من الكتف عند الرقبة'), (yoke ? Math.max(bb.y1, top) : bb.y1) - bb.y0 + (band ? h(band) : 0) + h(skirt) + h(skirt2), 1); if (wing) { const e = pt(b, 'shL') && pt(b, 'cuffL'); if (e) { add('reach', n('Centre back to sleeve end', 'من منتصف الظهر إلى نهاية الكم'), Math.abs(e.x), 1); add('cuff', n('Sleeve opening', 'فتحة الكم'), edge(b, 'cuffL'), 0.7); } }
    const Y = yoke || b, sR = pt(Y, 'shR'), aR = pt(Y, 'shL'), s1 = yoke ? pt(Y, 'armR') : pt(Y, 'shR'), s2 = yoke ? pt(Y, 'shL') : pt(Y, 'armL'); void sR; void aR; if (sl && s1 && !rag) { const xs = yoke ? [pt(yoke, 'shR').x, pt(yoke, 'armL').x] : [pt(b, 'shR').x, pt(b, 'armL').x]; void s2; add('shoulder', n('Shoulder to shoulder', 'من كتف لكتف'), Math.abs(xs[0] - xs[1]), 1); }
    const nR = pt(Y, 'nkR'), nL = pt(Y, 'shL'); if (nR && nL) add('neckW', n('Neck width', 'عرض الرقبة'), Math.abs(nR.x - nL.x), 0.5); const Fn = Y1 || F, low = half ? pt(Fn, 'nkx') || pt(Fn, 'cf') || pt(Fn, 'nk') : pt(F, 'nkR'); if (low) add('neckD', n('Front neck depth', 'عمق الرقبة من الأمام'), bb.y1 - Math.min(...outline(Fn).filter(q => !pt(F, 'zr')).filter(q => Math.abs(q[0]) < 0.6 && q[1] > bb.y1 - 30).map(q => q[1]), low.y), 0.5);
  }
  if (sl) { const bb = bounds(outline(sl)), ub = pt(sl, 'capB', 'ub'); add('sleeve', pt(sl, 'top') ? n('Sleeve length from neck', 'طول الكم من الرقبة') : n('Sleeve length from shoulder', 'طول الكم من الكتف'), bb.h + h(cuff), 1); add('bicep', n('Upper arm width', 'عرض الكم من الأعلى'), span(sl, ub.y - 0.5) / 2, 0.7, 'bicep'); add('cuff', n('Sleeve opening', 'فتحة الكم'), cuff ? bounds(outline(cuff)).w / 2 : edge(sl, 'hem') / 2, 0.5, 'wrist'); }
  if (fL && bL && pt(fL, 'cf') && pt(fL, 'in')) {
    const ci = pt(fL, 'in'), wbh = h(wb), y = ci.y; if (!legs) add('waistB', n('Waistband width', 'عرض الوسط'), wb ? bounds(outline(wb)).w / 2 : (edge(fL, 'waist') + edge(bL, 'waist')), 1, 'waistAt'); add('hipB', n('Hip width', 'عرض الأرداف'), span(fL, y + 8) + span(bL, y + 8), 1, 'hips'); add('thigh', n('Thigh width at crotch', 'عرض الفخذ عند الحجر'), (span(fL, y - 1) + span(bL, y - 1)) / 2, 0.7, 'thigh'); const hy = pt(fL, 'hem').y; if (y - hy > 45) add('knee', n('Knee width', 'عرض الركبة'), (span(fL, y - 36) + span(bL, y - 36)) / 2, 0.7); add('hemB', n('Hem width', 'عرض الذيل'), (edge(fL, 'hem') + edge(bL, 'hem')) / 2, 0.5);
    add('inseam', n('Inside leg', 'طول الرجل الداخلي'), edge(fL, 'in') + h(P('ankleL')), 1); add('outseam', n('Outside leg with waistband', 'طول الرجل الخارجي مع الوسط'), edge(fL, 'out1', 'out2') + wbh + h(P('ankleL')), 1); add('riseF', n('Front rise with waistband', 'الحجر الأمامي مع الوسط'), edge(fL, 'cf', 'cfz') + wbh, 0.7); add('riseB', n('Back rise with waistband', 'الحجر الخلفي مع الوسط'), edge(bL, 'cb') + wbh, 0.7);
  } else if (f && wb && !pt(f, 'shL')) {
    const bb = bounds(outline(f)), hp = pt(f, 'hipL'); add('waistB', n('Waistband width', 'عرض الوسط'), bounds(outline(wb)).w / 2, 1, 'waist'); if (hp) add('hipB', n('Hip width', 'عرض الأرداف'), (span(f, hp.y) + span(b, hp.y)) / 2, 1, 'hips'); const hems = ['hem', 'hem2'], T = g.pieces.filter(p => p.tier != null && p.place?.at === 0).sort((a, c) => a.tier - c.tier), lastT = T.at(-1); add('sweep', n('Hem sweep, full', 'دوران الذيل الكامل'), lastT ? 2 * edge(lastT, 'hem') : edge(f, ...hems) + edge(b, ...hems), 2); const len = lastT ? T.reduce((s, p) => s + h(p), 0) : hp ? bb.h : edge(f, 'sideL'); add('length', n('Length with waistband', 'الطول مع الوسط'), len + h(wb), 1);
  }
  const col = P('stand') || P('neckRib') || P('collar'); if (col) add('neck', n('Neck seam, full', 'خياطة الرقبة كاملة'), edge(col, 'bot', 'g1', 'n1', 'b1', 'b2', 'n2', 'g2'), 0.5, 'neck');
  for (const m of g.poms || []) { const v = chainLength(g, m.refs); if (v) out.push({ id: m.id, name: m.name, v, tol: m.tol ?? 1, own: true }); }
  if (!out.length) for (const p of g.pieces) { const q = bounds(outline(p)); out.push({ id: p.id + '-w', name: n(`${p.name.en}, width`, `${p.name.ar}، العرض`), v: q.w, tol: 1 }, { id: p.id + '-h', name: n(`${p.name.en}, length`, `${p.name.ar}، الطول`), v: q.h, tol: 1 }); }
  return out;
}
// full garment girth against the body, with the ease most makers aim for
const AIM = { chest: [4, 30], waist: [2, 40], hips: [4, 40], bicep: [3, 24], neck: [0.5, 14], thigh: [2, 30], wrist: [1, 30], waistAt: [-3, 4] };
export function fit(g, m) { const o = []; for (const p of poms(g)) if (p.girth) { const body = p.girth === 'waistAt' ? null : m[p.girth]; if (!body) continue; const full = p.id === 'neck' ? p.v : p.v * 2, e = full - body, [a, b] = AIM[p.girth], knit = Object.values(g.fabrics)[0] && false; void knit; o.push({ id: p.id, name: p.name, girth: p.girth, body, garment: full, ease: e, state: e < a - 6 ? 'tight' : e < a ? 'close' : e > b ? 'loose' : 'good' }); } return o; }

// ---- carrying edits ----
const same = (a, b) => a.pieces.map(p => p.id).join() === b.pieces.map(p => p.id).join() && a.seams.map(s => s.id).join() === b.seams.map(s => s.id).join();
const addPt = (q, d, k = 1) => { q.x += d.x * k; q.y += d.y * k; if (q.c1 && d.c1) q.c1 = [q.c1[0] + d.c1[0] * k, q.c1[1] + d.c1[1] * k]; else if (q.c1) q.c1 = [q.c1[0] + d.x * k, q.c1[1] + d.y * k]; if (q.c2 && d.c2) q.c2 = [q.c2[0] + d.c2[0] * k, q.c2[1] + d.c2[1] * k]; else if (q.c2) q.c2 = [q.c2[0] + d.x * k, q.c2[1] + d.y * k]; };
const sub = (a, b) => ({ x: b.x - a.x, y: b.y - a.y, c1: a.c1 && b.c1 && [b.c1[0] - a.c1[0], b.c1[1] - a.c1[1]], c2: a.c2 && b.c2 && [b.c2[0] - a.c2[0], b.c2[1] - a.c2[1]] });
const KEEP = ['name', 'fabric', 'grain', 'layer', 'stiff', 'hidden', 'freeze', 'decals', 'at', 'unlinked', 'pressure', 'stiffUser', 'own'];

// move a pattern `cur` (made from draft `a`, perhaps edited) by the difference between draft `a` and draft `b`
export function carry(cur, a, b) {
  if (!same(a, b)) { const g = clone(b); for (const p of g.pieces) { const c = pieceById(cur, p.id), o = pieceById(a, p.id); if (!c) continue; for (const k of KEEP) if (c[k] !== undefined && JSON.stringify(c[k]) !== JSON.stringify(o?.[k])) p[k] = clone(c[k]); if (o) p.pts.forEach(q => { const u = o.pts.find(k => k.id === q.id), v = c.pts.find(k => k.id === q.id); if (u && v) addPt(q, sub(u, v)); if (v) for (const k of ['sa', 'stitch', 'elastic']) if (v[k] !== undefined) q[k] = clone(v[k]); }); } g.fabrics = { ...g.fabrics, ...clone(cur.fabrics) }; for (const k of ['thread', 'buttonColor', 'zipColor', 'autoStitch', 'poms', 'rules', 'shrink']) if (cur[k] !== undefined) g[k] = clone(cur[k]); if (cur.trims) g.trims = { ...g.trims, ...clone(cur.trims) }; return follow(g, b, id => !!pieceById(cur, id)); } // an inside added to an edited shell is cut for the edited shell
  const g = clone(cur); for (const p of g.pieces) { const A = pieceById(a, p.id), B = pieceById(b, p.id); if (!A || !B) continue; nudge(p.pts, A.pts, B.pts, true);
    for (const l of p.lines || []) { const u = A.lines?.find(k => k.id === l.id), v = B.lines?.find(k => k.id === l.id); if (u && v) { if (u.pts.length === l.pts.length && v.pts.length === l.pts.length) l.pts.forEach((q, i) => addPt(q, sub(u.pts[i], v.pts[i]))); } } if (B.place && A.place) p.place = p.placed ? p.place : clone(B.place); }
  for (const k of ['buttons', 'studs']) (g[k] || []).forEach((q, i) => { const u = a[k]?.[i], v = b[k]?.[i]; if (!u || !v) return; for (const [x, y, z] of k === 'buttons' ? [[q.a, u.a, v.a], [q.b, u.b, v.b]] : [[q, u, v]]) { x.x += z.x - y.x; x.y += z.y - y.y; } });
  for (const s of g.seams) { const v = b.seams.find(k => k.id === s.id); if (v?.closed != null) s.closed = v.closed; } for (const k of ['tacks', 'pads']) { if (b[k]) g[k] = clone(b[k]); else delete g[k]; } g.options = clone(b.options); return g;
}
function nudge(pts, A, B, closed) {
  const d = pts.map(q => { const u = A.find(k => k.id === q.id), v = B.find(k => k.id === q.id); return u && v ? sub(u, v) : null; }), N = pts.length; if (!d.some(Boolean)) return;
  const near = (i, s) => { for (let k = 1; k < N; k++) { const j = i + s * k; if (!closed && (j < 0 || j >= N)) return null; const w = ((j % N) + N) % N; if (d[w]) return [w, k]; } return null; };
  const src = pts.map(q => [q.x, q.y]); pts.forEach((q, i) => { if (d[i]) return addPt(q, d[i]); const a = near(i, -1), b = near(i, 1); if (!a || !b) return; const la = Math.hypot(src[i][0] - src[a[0]][0], src[i][1] - src[a[0]][1]), lb = Math.hypot(src[i][0] - src[b[0]][0], src[i][1] - src[b[0]][1]), t = la / (la + lb || 1), u = d[a[0]], v = d[b[0]]; addPt(q, { x: u.x * (1 - t) + v.x * t, y: u.y * (1 - t) + v.y * t }); });
}

// every size of the pattern: `base` and `sets[size]` are plain drafts; hand-made pieces grow with the size chart
export function gradeNest(cur, base, sets, chart, baseSize, sizes) {
  const out = {}, bi = sizes.indexOf(baseSize); for (const s of Object.keys(sets)) {
    const g = s === baseSize ? clone(cur) : carry(cur, base, sets[s]), kx = chart[s].chest / chart[baseSize].chest, ky = chart[s].height / chart[baseSize].height, step = sizes.indexOf(s) - bi;
    if (s !== baseSize) for (const p of g.pieces) if (!pieceById(base, p.id)) for (const L of [p.pts, ...(p.lines || []).map(l => l.pts)]) for (const q of L) { q.x *= kx; q.y *= ky; if (q.c1) q.c1 = [q.c1[0] * kx, q.c1[1] * ky]; if (q.c2) q.c2 = [q.c2[0] * kx, q.c2[1] * ky]; }
    // own grading steps for single points, in centimetres per size
    const plain = s !== baseSize && Object.keys(cur.rules || {}).length ? { pieces: g.pieces.map(p => ({ id: p.id, pts: clone(p.pts) })) } : null;
    for (const [k, r] of Object.entries(cur.rules || {})) { const [pid, id] = k.split(':'), p = pieceById(g, pid), q = p?.pts.find(e => e.id === id); if (!q) continue; addPt(q, { x: r[0], y: r[1] }, step); const m = p.pair && !p.unlinked && pieceById(g, p.pair); if (m) { const o = pieceById(cur, m.id), w = o && mirrorPoint(cur, p, m, id); const t = w && m.pts.find(e => e.id === w); if (t) addPt(t, { x: -r[0], y: r[1] }, step); } }
    if (plain) follow(g, plain); out[s] = g;
  } return out;
}
export function mirrorPoint(g, p, m, id) { const q = p.pts.find(e => e.id === id); let b = null, bd = 0.05; for (const e of m.pts) { const d = Math.hypot(e.x + q.x, e.y - q.y); if (d < bd) { bd = d; b = e.id; } } return b; }
export const localDraft = (kind, m, o) => GARMENTS[kind] ? draft(kind, m, o) : null;
