// Pattern geometry. All lengths are centimetres, y points up (towards the head),
// pieces are drawn with the right side of the fabric facing you.
//
// piece = { id, name:{en,ar}, pts:[{id,x,y,c1?:[x,y],c2?:[x,y],sa?}], lines:[{id,kind,closed,pts}], grain, fabric, layer, pair?, place, pos }
//   an edge runs from a point to the next one; c1/c2 on the starting point make it a curve
// seam  = { id, a:[ref], b:[ref], kind:'seam'|'zip'|'open' }   ref = 'piece:point', '-piece:point' (walked backwards), 'piece/line:index'

export const clone = o => structuredClone(o);
const L2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const bez = (p, t) => { const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t; return [a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0], a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1]]; };

export function edgeCurve(pts, i, closed = true) {
  const a = pts[i], b = pts[(i + 1) % pts.length];
  if (!closed && i === pts.length - 1) return null;
  const A = [a.x, a.y], B = [b.x, b.y];
  if (!a.c1 && !a.c2) return [A, B];
  return [A, a.c1 || A, a.c2 || B, B];
}
export function flattenEdge(pts, i, closed = true, tol = 24) {
  const c = edgeCurve(pts, i, closed); if (!c) return [];
  if (c.length === 2) return c;
  const o = []; for (let k = 0; k <= tol; k++) o.push(bez(c, k / tol)); return o;
}
export const polyLen = p => { let s = 0; for (let i = 1; i < p.length; i++) s += L2(p[i - 1], p[i]); return s; };
export const edgeLength = (pts, i, closed = true) => polyLen(flattenEdge(pts, i, closed));
// a fold with `turn` (1 right, -1 left of its direction) turns that side back over the piece, as in a lapel or collar
export const rollLines = p => (p.lines || []).filter(l => l.kind === 'fold' && l.turn).map(l => ({ l, pts: [...l.pts.slice(0, -1).flatMap((_, i) => flattenEdge(l.pts, i, false, 12)), [l.pts.at(-1).x, l.pts.at(-1).y]] }));
export function acrossRoll({ l, pts }, x, y) { // distance to the roll line, its nearest point, and whether (x, y) is turned back
  let d = 1e9, q; for (let k = 1; k < pts.length; k++) { const [ax, ay] = pts[k - 1], [bx, by] = pts[k], dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy; if (L < 1e-9) continue; let t = ((x - ax) * dx + (y - ay) * dy) / L; if (k > 1) t = Math.max(0, t); if (k < pts.length - 1) t = Math.min(1, t); const e = Math.hypot(x - ax - t * dx, y - ay - t * dy); if (e < d) { d = e; q = [ax + t * dx, ay + t * dy, (x - ax) * dy - (y - ay) * dx]; } }
  return { d, foot: [q[0], q[1]], over: q[2] * l.turn > 1e-4 && d > 0.05 };
}
export function outline(piece, tol = 24) { const o = []; piece.pts.forEach((_, i) => { const f = flattenEdge(piece.pts, i, true, tol); f.pop(); o.push(...f); }); return o; }
export const area = poly => { let s = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
export function bounds(poly) { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const p of poly) { a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d = Math.max(d, p[1]); } return { x0: a, y0: b, x1: c, y1: d, w: c - a, h: d - b }; }
export function inside(poly, x, y) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
export function distSeg(p, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0; return { d: Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy), t }; }

// point at fraction t (by length) along an open polyline
export function along(poly, t) {
  const L = polyLen(poly); let s = Math.max(0, Math.min(1, t)) * L;
  for (let i = 1; i < poly.length; i++) { const d = L2(poly[i - 1], poly[i]); if (s <= d || i === poly.length - 1) { const f = d ? Math.min(1, s / d) : 0; return [poly[i - 1][0] + (poly[i][0] - poly[i - 1][0]) * f, poly[i - 1][1] + (poly[i][1] - poly[i - 1][1]) * f]; } s -= d; }
  return poly.at(-1);
}
// split a bezier/line edge at parameter t (curve parameter), returns the two halves' controls
export function splitEdge(pts, i, t) {
  const c = edgeCurve(pts, i);
  if (c.length === 2) return { p: [c[0][0] + (c[1][0] - c[0][0]) * t, c[0][1] + (c[1][1] - c[0][1]) * t] };
  const m = (a, b) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const a = m(c[0], c[1]), b = m(c[1], c[2]), d = m(c[2], c[3]), e = m(a, b), f = m(b, d), p = m(e, f);
  return { p, first: { c1: a, c2: e }, second: { c1: f, c2: d } };
}

export function parseRef(r) { const rev = r[0] === '-'; if (rev) r = r.slice(1); const k = r.lastIndexOf(':'); const path = r.slice(0, k), e = r.slice(k + 1), s = path.indexOf('/'); return s < 0 ? { piece: path, edge: e, rev } : { piece: path.slice(0, s), line: path.slice(s + 1), edge: e, rev }; }
export const refKey = r => r[0] === '-' ? r.slice(1) : r;
export const pieceById = (g, id) => g.pieces.find(p => p.id === id);
export function refPolyline(g, ref) {
  const r = parseRef(ref), p = pieceById(g, r.piece); if (!p) return null;
  let poly;
  if (r.line) { const l = p.lines?.find(q => q.id === r.line); if (!l) return null; poly = flattenEdge(l.pts, +r.edge, !!l.closed); }
  else { const i = p.pts.findIndex(q => q.id === r.edge); if (i < 0) return null; poly = flattenEdge(p.pts, i); }
  return r.rev ? poly.slice().reverse() : poly;
}
export const refLength = (g, ref) => { const p = refPolyline(g, ref); return p ? polyLen(p) : 0; };
export const chainLength = (g, refs) => refs.reduce((s, r) => s + refLength(g, r), 0);

// mirrored copy of a piece: same point ids, walked the other way so the outline stays anticlockwise
export function mirrorPiece(p, id, name) {
  const q = clone(p); q.id = id; if (name) q.name = name;
  q.pts = mirrorPts(p.pts, true);
  q.lines = (p.lines || []).map(l => ({ ...clone(l), ...(l.turn && { turn: -l.turn }), pts: l.pts.map(a => ({ ...a, x: -a.x, c1: a.c1 && [-a.c1[0], a.c1[1]], c2: a.c2 && [-a.c2[0], a.c2[1]] })) }));
  q.grain = -(p.grain || 0);
  if (q.marks) q.marks = q.marks.map(m => ({ ...m, x: -m.x }));
  return q;
}
// ids: an edge keeps the id of the point it starts from in the original, so mirrored seams use the same names
function mirrorPts(pts) {
  const n = pts.length, o = [];
  for (let k = 0; k < n; k++) {
    const i = (n - 1 - k), e = pts[i], end = pts[(i + 1) % n];
    const r = { id: e.id, x: -end.x, y: end.y };
    if (e.sa != null) r.sa = e.sa; if (e.elastic) r.elastic = clone(e.elastic); if (e.stitch) r.stitch = clone(e.stitch);
    if (e.c1 || e.c2) { const c = edgeCurve(pts, i); r.c1 = [-c[2][0], c[2][1]]; r.c2 = [-c[1][0], c[1][1]]; }
    o.push(r);
  }
  return o;
}

// outline with seam allowance: each edge pushed out by its own allowance and joined with mitred corners
export function allowanceOutline(piece, def = 1) {
  const segs = [];
  piece.pts.forEach((p, i) => { const f = flattenEdge(piece.pts, i, true, p.c1 || p.c2 ? 16 : 1), d = p.sa ?? def; for (let k = 1; k < f.length; k++) if (L2(f[k - 1], f[k]) > 1e-6) segs.push({ a: f[k - 1], b: f[k], d }); });
  const off = segs.map(s => { const l = L2(s.a, s.b), nx = (s.b[1] - s.a[1]) / l, ny = -(s.b[0] - s.a[0]) / l; return { a: [s.a[0] + nx * s.d, s.a[1] + ny * s.d], b: [s.b[0] + nx * s.d, s.b[1] + ny * s.d], d: s.d }; });
  const out = [];
  for (let i = 0; i < off.length; i++) {
    const p = off[(i + off.length - 1) % off.length], q = off[i], r = [p.b[0] - p.a[0], p.b[1] - p.a[1]], s = [q.b[0] - q.a[0], q.b[1] - q.a[1]], den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-6) { out.push(p.b); if (L2(p.b, q.a) > 1e-4) out.push(q.a); continue; }
    const t = ((q.a[0] - p.a[0]) * s[1] - (q.a[1] - p.a[1]) * s[0]) / den, x = [p.a[0] + r[0] * t, p.a[1] + r[1] * t], lim = Math.max(p.d, q.d) * 2.2 + 0.05;
    const corner = segs[i].a;
    if (L2(x, corner) > lim) out.push(p.b, q.a); else out.push(x);
  }
  return out;
}

// where two sewn edges meet a matching mark is cut in both
export function notches(g) {
  const out = {};
  const put = (refs, frac) => { const L = chainLength(g, refs); let s = frac * L; for (const r of refs) { const l = refLength(g, r); if (s <= l + 1e-6) { const f = refPolyline(g, r), p = along(f, s / l), q = along(f, Math.min(1, s / l + 0.01)), o = along(f, Math.max(0, s / l - 0.01)), rf = parseRef(r); if (rf.line) return; const d = L2(o, q) || 1; (out[rf.piece] ??= []).push({ x: p[0], y: p[1], nx: (q[1] - o[1]) / d * (rf.rev ? -1 : 1), ny: -(q[0] - o[0]) / d * (rf.rev ? -1 : 1) }); return; } s -= l; } };
  for (const s of g.seams) {
    const L = Math.max(chainLength(g, s.a), chainLength(g, s.b)); if (L < 14) continue;
    const at = L > 45 ? [1 / 3, 2 / 3] : [0.5];
    for (const f of at) { put(s.a, f); put(s.b, f); }
  }
  return out;
}

export function checkSeams(g) {
  return g.seams.map(s => { const a = chainLength(g, s.a), b = chainLength(g, s.b); return { id: s.id, a, b, diff: a - b, ease: b ? (a - b) / Math.min(a, b) : 0 }; });
}
