// Turns pattern pieces into a sewn cloth mesh.
import { Delaunator, Constrainautor } from '../vendor/geometry.js';
import { flattenEdge, polyLen, along, inside, distSeg, bounds, parseRef, refKey, outline } from './pattern.js';

// Every edge that takes part in a seam must be divided exactly like its partner.
// Returns Map(edgeKey -> sorted fractions 0..1)
function divideEdges(g, h, on) {
  const edges = new Map();
  const add = (key, poly, own) => edges.set(key, { key, poly, len: polyLen(poly), cuts: [0, 1], own });
  for (const p of g.pieces) if (on(p)) {
    p.pts.forEach((q, i) => add(`${p.id}:${q.id}`, flattenEdge(p.pts, i)));
    for (const l of p.lines || []) l.pts.forEach((q, i) => { const f = flattenEdge(l.pts, i, !!l.closed); if (f.length) add(`${p.id}/${l.id}:${i}`, f, l); });
    // inside lines that end on the outline share a point with it
    for (const l of p.lines || []) if (!l.closed) for (const e of [l.pts[0], l.pts.at(-1)]) p.pts.forEach((q, i) => {
      const E = edges.get(`${p.id}:${q.id}`); let s = 0;
      for (let k = 1; k < E.poly.length; k++) { const r = distSeg([e.x, e.y], E.poly[k - 1], E.poly[k]), d = Math.hypot(E.poly[k][0] - E.poly[k - 1][0], E.poly[k][1] - E.poly[k - 1][1]); if (r.d < 0.08) { cut(E, (s + r.t * d) / E.len); break; } s += d; }
    });
  }
  function cut(e, t) { if (t < 1e-4 || t > 1 - 1e-4) return false; if (e.cuts.some(c => Math.abs(c - t) * e.len < 0.02)) return false; e.cuts.push(t); e.cuts.sort((a, b) => a - b); return true; }
  const sides = [];
  for (const s of g.seams) {
    const mk = refs => { const l = refs.map(r => ({ e: edges.get(refKey(r)), rev: r[0] === '-' })).filter(x => x.e); return { l, L: l.reduce((a, x) => a + x.e.len, 0) }; };
    const a = mk(s.a), b = mk(s.b); if (a.l.length && b.l.length) sides.push({ s, a, b });
  }
  const marks = S => { const o = []; let t = 0; for (const x of S.l) { for (const c of x.e.cuts) o.push((t + (x.rev ? 1 - c : c) * x.e.len) / S.L); t += x.e.len; } return o; };
  const push = (S, m) => { let ch = false, t = 0; for (const x of S.l) { const a = t / S.L, b = (t + x.e.len) / S.L; for (const v of m) if (v > a && v < b) { let f = (v * S.L - t) / x.e.len; if (x.rev) f = 1 - f; if (cut(x.e, f)) ch = true; } t += x.e.len; } return ch; };
  for (let it = 0, ch = true; ch && it < 12; it++) { ch = false; for (const { a, b } of sides) { const ma = marks(a), mb = marks(b); if (push(a, mb)) ch = true; if (push(b, ma)) ch = true; } }
  // equal number of steps between matching cuts
  const segs = new Map(), par = [];
  const find = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  const need = [];
  for (const e of edges.values()) for (let k = 1; k < e.cuts.length; k++) { segs.set(e.key + '#' + k, par.length); need.push(Math.max(1, Math.round((e.cuts[k] - e.cuts[k - 1]) * e.len / h))); par.push(par.length); }
  const list = S => { const o = []; for (const x of S.l) { const n = x.e.cuts.length - 1; for (let k = 0; k < n; k++) o.push(segs.get(x.e.key + '#' + (x.rev ? n - k : k + 1))); } return o; };
  let bad = 0;
  for (const { a, b } of sides) { const A = list(a), B = list(b); if (A.length !== B.length) { bad++; continue; } A.forEach((s, i) => { const p = find(s), q = find(B[i]); if (p !== q) { const m = Math.max(need[p], need[q]); par[p] = q; need[q] = m; } }); }
  const out = new Map();
  for (const e of edges.values()) { const f = []; for (let k = 1; k < e.cuts.length; k++) { const n = need[find(segs.get(e.key + '#' + k))]; for (let j = 0; j < n; j++) f.push(e.cuts[k - 1] + (e.cuts[k] - e.cuts[k - 1]) * j / n); } f.push(1); out.set(e.key, f); }
  return { edges, frac: out, bad };
}

const rnd = seed => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

// one piece -> { xy:Float64Array, tri:Uint32Array, edge:Map(key -> vertex indices) }
function meshPiece(p, div, h, spots) {
  const xs = [], ys = [], cons = [], edge = new Map(), grid = new Map(), key = (x, y) => Math.round(x * 50) + ',' + Math.round(y * 50);
  const vert = (x, y) => { for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) { const i = grid.get((Math.round(x * 50) + dx) + ',' + (Math.round(y * 50) + dy)); if (i != null && Math.hypot(xs[i] - x, ys[i] - y) < 0.025) return i; } xs.push(x); ys.push(y); grid.set(key(x, y), xs.length - 1); return xs.length - 1; };
  const put = k => { const e = div.edges.get(k); if (!e) return; const ids = div.frac.get(k).map(t => { const q = along(e.poly, t); return vert(q[0], q[1]); }); edge.set(k, ids); for (let i = 1; i < ids.length; i++) if (ids[i] !== ids[i - 1]) cons.push([ids[i - 1], ids[i]]); };
  for (const q of p.pts) put(`${p.id}:${q.id}`);
  const nb = xs.length, poly = []; for (const q of p.pts) { const ids = edge.get(`${p.id}:${q.id}`); for (let i = 0; i < ids.length - 1; i++) poly.push([xs[ids[i]], ys[ids[i]]]); }
  const holes = [];
  for (const l of p.lines || []) { l.pts.forEach((_, i) => put(`${p.id}/${l.id}:${i}`)); if (l.kind === 'hole') holes.push(l.pts.flatMap((_, i) => (edge.get(`${p.id}/${l.id}:${i}`) || []).slice(0, -1).map(v => [xs[v], ys[v]]))); }
  const isIn = (x, y) => inside(poly, x, y) && !holes.some(H => inside(H, x, y));
  // inner points on a triangular lattice, kept clear of the outline
  const b = bounds(poly), r = rnd(7 + p.id.length * 131), cell = h, near = new Map(), ck = (x, y) => Math.floor(x / cell) + ',' + Math.floor(y / cell);
  for (let i = 0; i < xs.length; i++) { const k = ck(xs[i], ys[i]); (near.get(k) || near.set(k, []).get(k)).push(i); }
  // buttons and buttonholes get a point of their own, so fastening them never pulls the cloth out of line
  for (const [x, y] of spots) if (isIn(x, y) && !xs.some((q, i) => Math.hypot(q - x, ys[i] - y) < h * 0.3)) { const k = ck(x, y); (near.get(k) || near.set(k, []).get(k)).push(xs.length); xs.push(x); ys.push(y); }
  const dy = h * 0.866, first = xs.length;
  for (let j = 0, y = b.y0 + dy * 0.5; y < b.y1; y += dy, j++) for (let x = b.x0 + (j % 2 ? h * 0.5 : 0); x < b.x1; x += h) {
    const px = x + (r() - 0.5) * h * 0.24, py = y + (r() - 0.5) * h * 0.24; if (!isIn(px, py)) continue;
    let ok = true; const cx = Math.floor(px / cell), cy = Math.floor(py / cell);
    for (let a = -1; a <= 1 && ok; a++) for (let c = -1; c <= 1 && ok; c++) for (const i of near.get((cx + a) + ',' + (cy + c)) || []) if (Math.hypot(xs[i] - px, ys[i] - py) < h * 0.62) { ok = false; break; }
    if (ok) { xs.push(px); ys.push(py); }
  }
  const coords = new Float64Array(xs.length * 2); for (let i = 0; i < xs.length; i++) { coords[2 * i] = xs[i]; coords[2 * i + 1] = ys[i]; }
  const triangulate = () => {
    const d = new Delaunator(coords); try { const c = new Constrainautor(d); for (const [a, q] of cons) { try { c.constrainOne(a, q); } catch { /* crossing lines: keep going */ } } } catch { /* degenerate */ }
    const t = []; for (let i = 0; i < d.triangles.length; i += 3) { const [u, v, w] = [d.triangles[i], d.triangles[i + 1], d.triangles[i + 2]]; const ax = coords[2 * u], ay = coords[2 * u + 1], bx = coords[2 * v], by = coords[2 * v + 1], cx = coords[2 * w], cy = coords[2 * w + 1]; const A = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay); if (Math.abs(A) < 1e-5 * h * h) continue; if (!isIn((ax + bx + cx) / 3, (ay + by + cy) / 3)) continue; if (A > 0) t.push(u, v, w); else t.push(u, w, v); }
    return t;
  };
  let tri = triangulate();
  for (let it = 0; it < 2; it++) { // even out the inner points
    const sx = new Float64Array(xs.length), sy = new Float64Array(xs.length), n = new Uint16Array(xs.length);
    for (let i = 0; i < tri.length; i += 3) for (let k = 0; k < 3; k++) { const a = tri[i + k], q = tri[i + (k + 1) % 3]; sx[a] += coords[2 * q]; sy[a] += coords[2 * q + 1]; n[a]++; }
    for (let i = first; i < xs.length; i++) if (n[i]) { coords[2 * i] = coords[2 * i] * 0.4 + sx[i] / n[i] * 0.6; coords[2 * i + 1] = coords[2 * i + 1] * 0.4 + sy[i] / n[i] * 0.6; }
    tri = triangulate();
  }
  turnCorners(tri, coords, cons); return { xy: coords, tri: new Uint32Array(tri), edge, nb };
}

// A corner cut off by one triangle cannot bend with the rest: turn the edge behind it so the corner is joined to the inside.
function turnCorners(tri, xy, cons) {
  const key = (a, b) => a < b ? a * 1048576 + b : b * 1048576 + a, fixed = new Set(cons.map(([a, b]) => key(a, b))), at = new Map(); for (let i = 0; i < tri.length; i++) { const t = i - i % 3, k = key(tri[i], tri[t + (i + 1) % 3]); at.has(k) ? at.get(k).push(t) : at.set(k, [t]); }
  const turn = (a, b, c) => (xy[2 * b] - xy[2 * a]) * (xy[2 * c + 1] - xy[2 * a + 1]) - (xy[2 * c] - xy[2 * a]) * (xy[2 * b + 1] - xy[2 * a + 1]), used = new Set();
  for (let t = 0; t < tri.length; t += 3) { if (used.has(t)) continue; let inner = -1, n = 0; for (let k = 0; k < 3; k++) if (at.get(key(tri[t + k], tri[t + (k + 1) % 3])).length > 1) { inner = k; n++; } if (n !== 1) continue;
    const a = tri[t + inner], b = tri[t + (inner + 1) % 3], tip = tri[t + (inner + 2) % 3], o = at.get(key(a, b)).find(q => q !== t); if (fixed.has(key(a, b)) || o === undefined || used.has(o)) continue; const far = [0, 1, 2].map(k => tri[o + k]).find(v => v !== a && v !== b);
    const A = turn(tip, a, far), B = turn(tip, far, b), whole = turn(tip, a, b) + Math.abs(turn(a, far, b)); if (A < whole * 0.12 || B < whole * 0.12) continue; tri.splice(t, 3, tip, a, far); tri.splice(o, 3, tip, far, b); used.add(t); used.add(o);
    for (const [x, y] of [[a, b], [a, far], [b, far], [tip, far]]) at.delete(key(x, y)); for (const q of [t, o]) for (let k = 0; k < 3; k++) { const e = key(tri[q + k], tri[q + (k + 1) % 3]); if (!at.has(e)) at.set(e, [q]); else if (!at.get(e).includes(q)) at.get(e).push(q); } for (const [x, y] of [[a, far], [b, far]]) at.get(key(x, y)).push(-1);
  }
}

// whole garment. h = particle distance in cm. Pieces bonded to another one, and those `on` leaves out, get an empty part, so the numbering stays.
export function buildMesh(g, h, on = () => true) {
  const has = p => !p.bondOf && on(p), div = divideEdges(g, h, has), parts = [], warnings = [], gone = new Set(g.pieces.filter(p => !has(p)).map(p => p.id)); if (div.bad) warnings.push('seam-division');
  let nv = 0, nt = 0;
  for (const p of g.pieces) { const m = gone.has(p.id) ? { xy: new Float64Array(0), tri: new Uint32Array(0), edge: new Map(), nb: 0 } : meshPiece(p, div, h, (g.buttons || []).filter(b => b.on !== false).flatMap(b => [b.a, b.b]).filter(q => q.piece === p.id).map(q => [q.x, q.y])); m.piece = p.id; m.v0 = nv; m.t0 = nt; nv += m.xy.length / 2; nt += m.tri.length / 3; parts.push(m); }
  const uv = new Float32Array(nv * 2), xy = new Float32Array(nv * 2), pieceOf = new Uint16Array(nv), tris = new Uint32Array(nt * 3), triPiece = new Uint16Array(nt);
  parts.forEach((m, pi) => {
    const p = g.pieces[pi], a = (p.grain || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), n = m.xy.length / 2;
    for (let i = 0; i < n; i++) { const x = m.xy[2 * i], y = m.xy[2 * i + 1], v = m.v0 + i; xy[2 * v] = x; xy[2 * v + 1] = y; uv[2 * v] = (c * x + s * y) / 100; uv[2 * v + 1] = (-s * x + c * y) / 100; pieceOf[v] = pi; }
    for (let i = 0; i < m.tri.length; i++) tris[m.t0 * 3 + i] = m.tri[i] + m.v0;
    triPiece.fill(pi, m.t0, m.t0 + m.tri.length / 3); m.n = n;
  });
  const ids = ref => { const r = parseRef(ref), i = g.pieces.findIndex(p => p.id === r.piece); if (i < 0) return []; const l = parts[i].edge.get(refKey(ref)); if (!l) return []; const o = l.map(v => v + parts[i].v0); return r.rev ? o.reverse() : o; };
  const chain = refs => { const o = []; for (const r of refs) { const l = ids(r); o.push(...(o.length ? l.slice(1) : l)); o.breaks ??= []; o.breaks.push(o.length - 1); if (o.length > l.length) { /* joined ends of neighbouring pieces */ } } return o; };
  const seams = [];
  for (const s of g.seams) {
    if (gone.size && [...s.a, ...s.b].some(r => gone.has(parseRef(r).piece))) continue;
    const a = chain(s.a), b = chain(s.b); if (!a.length || !b.length) { warnings.push('seam-missing:' + s.id); continue; }
    // ends of consecutive refs may be different vertices (two pieces already sewn together): pair both
    const pa = pairs(s.a), pb = pairs(s.b), n = Math.min(pa.length, pb.length), pr = [];
    for (let k = 0; k < n; k++) { const A = pa[k], B = pb[k]; const m = Math.min(A.length, B.length); for (let i = 0; i < m; i++) pr.push(A[i], B[i]); }
    if (pa.length !== pb.length) warnings.push('seam-pairing:' + s.id);
    seams.push({ id: s.id, kind: s.kind || 'seam', pairs: pr, a, b, spec: s });
  }
  // segments between all cuts, so both sides line up even when one side is made of several edges
  function pairs(refs) { const o = []; for (const r of refs) { const l = ids(r), e = div.edges.get(refKey(r)), f = div.frac.get(refKey(r)), rev = r[0] === '-'; if (!l.length) continue; const cutIdx = e.cuts.map(c => f.findIndex(x => Math.abs(x - c) < 1e-9)); const n = f.length - 1; const ci = rev ? cutIdx.map(i => n - i).reverse() : cutIdx; for (let k = 1; k < ci.length; k++) o.push(l.slice(ci[k - 1], ci[k] + 1)); } return o; }
  return { h, parts, nv, nt, uv, xy, pieceOf, tris, triPiece, seams, ids, chain, warnings };
}

// merges sewn vertices into shared particles; `more` adds pairs that are joined some other way (zips, buttons)
export function weld(mesh, kinds = ['seam'], more = []) {
  const par = new Int32Array(mesh.nv).map((_, i) => i), find = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  const join = l => { for (let i = 0; i < l.length; i += 2) { const a = find(l[i]), b = find(l[i + 1]); if (a !== b) par[Math.max(a, b)] = Math.min(a, b); } };
  for (const s of mesh.seams) if (kinds.includes(s.kind)) join(s.pairs); join(more);
  const map = new Int32Array(mesh.nv).fill(-1); let n = 0;
  for (let i = 0; i < mesh.nv; i++) { const r = find(i); if (map[r] < 0) map[r] = n++; map[i] = map[r]; }
  return { map, n };
}

// finds the triangle of a meshed piece at (or nearest to) a pattern point: [triangle, weights, how far inside]
export function locator(op, h) {
  const cells = new Map(), n = op.tri.length / 3, X = op.xy;
  for (let t = 0; t < n; t++) { const [a, b, c] = op.tri.subarray(3 * t, 3 * t + 3); const x0 = Math.min(X[2 * a], X[2 * b], X[2 * c]), x1 = Math.max(X[2 * a], X[2 * b], X[2 * c]), y0 = Math.min(X[2 * a + 1], X[2 * b + 1], X[2 * c + 1]), y1 = Math.max(X[2 * a + 1], X[2 * b + 1], X[2 * c + 1]); for (let i = Math.floor(x0 / h); i <= Math.floor(x1 / h); i++) for (let j = Math.floor(y0 / h); j <= Math.floor(y1 / h); j++) { const k = i + ',' + j; (cells.get(k) || cells.set(k, []).get(k)).push(t); } }
  return (x, y) => {
    let best = -1, bs = -1e9, bb = null; const cx = Math.floor(x / h), cy = Math.floor(y / h);
    for (let R = 0; R < 14; R++) {
      for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) { if (Math.max(Math.abs(i), Math.abs(j)) !== R) continue; for (const t of cells.get((cx + i) + ',' + (cy + j)) || []) { const [a, b, c] = op.tri.subarray(3 * t, 3 * t + 3), ax = X[2 * a], ay = X[2 * a + 1], bx = X[2 * b] - ax, by = X[2 * b + 1] - ay, qx = X[2 * c] - ax, qy = X[2 * c + 1] - ay, D = bx * qy - qx * by, u = ((x - ax) * qy - qx * (y - ay)) / D, w = (bx * (y - ay) - (x - ax) * by) / D, m = Math.min(u, w, 1 - u - w); if (m > bs) { bs = m; best = t; bb = [1 - u - w, u, w]; } } }
      if (best >= 0 && (bs > -1e-3 || R > 0)) break;
    }
    return best < 0 ? null : [best, bb, bs];
  };
}

// finds a point of the old mesh for every point of the new one (same piece), so a garment keeps its drape after edits.
// A lining that was not there yet starts just inside the piece it lines.
export function transfer(oldM, oldPos, newM, g, moved) {
  const out = new Float32Array(newM.nv * 3), index = new Map();
  oldM.parts.forEach((p, i) => index.set(p.piece, i));
  const miss = [];
  newM.parts.forEach((np, ni) => {
    if (!np.n) return; const has = id => oldM.parts[index.get(id)]?.n ? index.get(id) : null, outer = g?.pieces[ni]?.liningOf; let oi = has(np.piece), tuck = 0; if (oi == null && outer) { oi = has(outer); tuck = 0.0018; } if (oi == null) { miss.push(np.piece); return; }
    const op = oldM.parts[oi], find = locator(op, Math.max(oldM.h, 0.5) * 1.5), map = moved?.[np.piece];
    for (let v = 0; v < np.n; v++) {
      let x = np.xy[2 * v], y = np.xy[2 * v + 1]; if (map) [x, y] = map(x, y);
      const hit = find(x, y); if (!hit) continue; let [best, bb, bs] = hit;
      const q = op.tri.subarray(3 * best, 3 * best + 3), o = (np.v0 + v) * 3;
      if (bs < -3) bb = bb.map(k => Math.max(-1, Math.min(2, k)));
      if (tuck && bs < 0) { bb = bb.map(k => Math.max(0, k)); const t = bb[0] + bb[1] + bb[2]; bb = bb.map(k => k / t); } // cut wider than its shell: starts on the shell's edge, not out in the air
      for (let c = 0; c < 3; c++) out[o + c] = bb[0] * oldPos[(op.v0 + q[0]) * 3 + c] + bb[1] * oldPos[(op.v0 + q[1]) * 3 + c] + bb[2] * oldPos[(op.v0 + q[2]) * 3 + c];
      if (tuck) { const [A, B, C] = [0, 1, 2].map(k => oldPos.subarray((op.v0 + q[k]) * 3, (op.v0 + q[k]) * 3 + 3)), u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], w = [C[0] - A[0], C[1] - A[1], C[2] - A[2]], N = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...N) || 1; for (let c = 0; c < 3; c++) out[o + c] -= N[c] / l * tuck; }
    }
  });
  return { pos: out, miss };
}
export { outline };
