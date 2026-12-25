// The cloth is simulated on one mesh and drawn on a finer one: every triangle becomes four, laid on a smooth surface (Loop's rule),
// so folds roll and hems curve instead of showing the triangles. Sewn pieces are smoothed as one surface; corners and points stay sharp.
const CORNER = Math.cos(28 * Math.PI / 180);

export function fineMesh(m) {
  const nv = m.nv, E = new Map(), parts = [], at = new Int32Array(nv).fill(-1), ends = []; let n = 0;
  const tris = new Uint32Array(m.tris.length * 4);
  for (const q of m.parts) {
    const v0 = n; for (let i = q.v0; i < q.v0 + q.n; i++) { at[i] = n++; ends.push(i, i); }
    for (let t = q.t0; t < q.t0 + q.nt; t++) {
      const [a, b, c] = [m.tris[3 * t], m.tris[3 * t + 1], m.tris[3 * t + 2]], mid = (i, j) => { const k = i < j ? i * nv + j : j * nv + i; let e = E.get(k); if (e === undefined) { e = n++; E.set(k, e); ends.push(i, j); } return e; };
      const x = mid(a, b), y = mid(b, c), z = mid(c, a), A = at[a], B = at[b], C = at[c]; tris.set([A, x, z, x, B, y, z, y, C, x, y, z], t * 12);
    }
    parts.push({ piece: q.piece, v0, n: n - v0, t0: q.t0 * 4, nt: q.nt * 4 });
  }
  const F = { nv: n, h: m.h, tris, parts, src: m, at, ends: Int32Array.from(ends), xy: null, uv: null, pos: new Float32Array(n * 3) };
  F.xy = spread(F, m.xy, 2); F.uv = spread(F, m.uv, 2); return F;
}
// values known on the simulated mesh, carried to the drawn one
export function spread(F, v, k = 1, out = new Float32Array(F.nv * k)) { const E = F.ends; for (let i = 0; i < F.nv; i++) for (let c = 0; c < k; c++) out[i * k + c] = (v[E[2 * i] * k + c] + v[E[2 * i + 1] * k + c]) / 2; return out; }

// group: which vertices are sewn into one. Returns the same for the drawn mesh and remembers how each point follows its neighbours
export function fineWeld(F, group) {
  const { src: m, at, ends } = F, nv = m.nv, first = new Map(), rep = new Int32Array(nv); for (let i = 0; i < nv; i++) { if (!first.has(group[i])) first.set(group[i], i); rep[i] = first.get(group[i]); }
  const edges = new Map(), T = m.tris, X = m.xy, key = (i, j) => i < j ? i * nv + j : j * nv + i;
  for (let t = 0; t < T.length; t += 3) for (let e = 0; e < 3; e++) { const a = T[t + e], b = T[t + (e + 1) % 3], c = T[t + (e + 2) % 3], ra = rep[a], rb = rep[b]; if (ra === rb) continue; const k = key(ra, rb), q = edges.get(k); if (q) { q.n++; q.d = rep[c]; if (q.i !== b || q.j !== a) q.sewn = true; } else edges.set(k, { a: ra, b: rb, c: rep[c], d: -1, n: 1, i: a, j: b, sewn: false }); }
  // neighbours round every point, and the open or layered edges that pass through it
  const deg = new Int32Array(nv), rim = Array(nv), sew = Array(nv); for (const q of edges.values()) { deg[q.a]++; deg[q.b]++; if (q.n === 2 && q.sewn) { (sew[q.a] ??= []).push(q.b); (sew[q.b] ??= []).push(q.a); } if (q.n !== 2) { (rim[q.a] ??= []).push(q.b, q.i, q.j); (rim[q.b] ??= []).push(q.a, q.j, q.i); } }
  const start = new Int32Array(nv + 1); for (let i = 0; i < nv; i++) start[i + 1] = start[i] + deg[i]; const list = new Int32Array(start[nv]), fill = start.slice(); for (const q of edges.values()) { list[fill[q.a]++] = q.b; list[fill[q.b]++] = q.a; }
  const rule = new Uint8Array(nv), l = new Int32Array(nv * 2); for (let r = 0; r < nv; r++) { if (rep[r] !== r || !deg[r]) continue; const k = rim[r]; if (!k) { const w = sew[r]; rule[r] = 1; if (w?.length === 2) { rule[r] = 3; l[2 * r] = w[0]; l[2 * r + 1] = w[1]; } continue; } if (k.length !== 6) continue;
    const u = [X[2 * k[2]] - X[2 * k[1]], X[2 * k[2] + 1] - X[2 * k[1] + 1]], v = [X[2 * k[5]] - X[2 * k[4]], X[2 * k[5] + 1] - X[2 * k[4] + 1]], c = -(u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v) || 1); if (c > CORNER) { rule[r] = 2; l[2 * r] = k[0]; l[2 * r + 1] = k[3]; } }
  // drawn points: a simulated point, or the middle of an edge with the two points across from it
  const M = new Int32Array(F.nv * 4).fill(-1), weld = new Int32Array(F.nv), seen = new Map(); for (let f = 0; f < F.nv; f++) { const i = ends[2 * f], j = ends[2 * f + 1], a = rep[i], b = rep[j]; M[4 * f] = a; M[4 * f + 1] = b; if (i === j || a === b) { weld[f] = at[a]; continue; } const k = key(a, b), q = edges.get(k); if (q.n === 2) { M[4 * f + 2] = q.c; M[4 * f + 3] = q.d; } if (!seen.has(k)) seen.set(k, f); weld[f] = seen.get(k); }
  Object.assign(F, { rep, start, list, rule, l, M, weld, D: new Float32Array(nv * 3), G: new Float32Array(nv * 3), W: new Float32Array(nv) }); return weld;
}
export function fineMove(F, P, out = F.pos) {
  const { rep, start, list, rule, l, M, D, G, W, ends } = F, nv = F.src.nv, T = F.src.tris;
  // which way the surface faces at each simulated point: only the bulge is smoothed, never the place along the cloth, so weave, prints and stitches do not drift
  // Where the cloth is folded flat on itself there is no such direction: its length says how far it can be trusted
  G.fill(0); W.fill(0); for (let t = 0; t < T.length; t += 3) { const i = 3 * rep[T[t]], j = 3 * rep[T[t + 1]], k = 3 * rep[T[t + 2]], ux = P[j] - P[i], uy = P[j + 1] - P[i + 1], uz = P[j + 2] - P[i + 2], vx = P[k] - P[i], vy = P[k + 1] - P[i + 1], vz = P[k + 2] - P[i + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, w = Math.sqrt(x * x + y * y + z * z); W[i / 3] += w; W[j / 3] += w; W[k / 3] += w; G[i] += x; G[i + 1] += y; G[i + 2] += z; G[j] += x; G[j + 1] += y; G[j + 2] += z; G[k] += x; G[k + 1] += y; G[k + 2] += z; }
  for (let i = 0; i < G.length; i += 3) { const g = Math.sqrt(G[i] * G[i] + G[i + 1] * G[i + 1] + G[i + 2] * G[i + 2]), t = Math.max(0, Math.min(1, (g / (W[i / 3] || 1) - 0.55) / 0.3)), n = Math.sqrt(t) / (g || 1); G[i] *= n; G[i + 1] *= n; G[i + 2] *= n; }
  for (let r = 0; r < nv; r++) { const o = 3 * r, u = rule[r]; if (!u) { D[o] = P[o]; D[o + 1] = P[o + 1]; D[o + 2] = P[o + 2]; continue; } let x = 0, y = 0, z = 0, k;
    if (u !== 2) { const s = start[r], e = start[r + 1]; for (let q = s; q < e; q++) { const j = 3 * list[q]; x += P[j]; y += P[j + 1]; z += P[j + 2]; } const n = e - s; k = n === 3 ? 0.5625 : 0.375; x /= n; y /= n; z /= n; } else { const i = 3 * l[2 * r], j = 3 * l[2 * r + 1]; x = (P[i] + P[j]) / 2; y = (P[i + 1] + P[j + 1]) / 2; z = (P[i + 2] + P[j + 2]) / 2; k = 0.25; }
    x = (x - P[o]) * k; y = (y - P[o + 1]) * k; z = (z - P[o + 2]) * k;
    if (u === 1) { const h = x * G[o] + y * G[o + 1] + z * G[o + 2]; x = h * G[o]; y = h * G[o + 1]; z = h * G[o + 2]; } else if (u === 3) { const i = 3 * l[2 * r], j = 3 * l[2 * r + 1], a = ((P[i] + P[j]) / 2 - P[o]) * 0.25, b = ((P[i + 1] + P[j + 1]) / 2 - P[o + 1]) * 0.25, c = ((P[i + 2] + P[j + 2]) / 2 - P[o + 2]) * 0.25, h = (x - a) * G[o] + (y - b) * G[o + 1] + (z - c) * G[o + 2]; x = a + h * G[o]; y = b + h * G[o + 1]; z = c + h * G[o + 2]; }
    D[o] = P[o] + x; D[o + 1] = P[o + 1] + y; D[o + 2] = P[o + 2] + z; }
  for (let f = 0; f < F.nv; f++) { const o = 3 * f, a = 3 * M[4 * f], b = 3 * M[4 * f + 1];
    if (ends[2 * f] === ends[2 * f + 1]) { const i = 3 * rep[ends[2 * f]]; out[o] = D[i]; out[o + 1] = D[i + 1]; out[o + 2] = D[i + 2]; continue; }
    const c = 3 * M[4 * f + 2], d = 3 * M[4 * f + 3]; if (c < 0) { for (let q = 0; q < 3; q++) out[o + q] = (P[a + q] + P[b + q]) / 2; } else {
      const nx = G[a] + G[b], ny = G[a + 1] + G[b + 1], nz = G[a + 2] + G[b + 2], h = 0.125 / 4 * ((P[c] + P[d] - P[a] - P[b]) * nx + (P[c + 1] + P[d + 1] - P[a + 1] - P[b + 1]) * ny + (P[c + 2] + P[d + 2] - P[a + 2] - P[b + 2]) * nz);
      out[o] = (P[a] + P[b]) / 2 + h * nx; out[o + 1] = (P[a + 1] + P[b + 1]) / 2 + h * ny; out[o + 2] = (P[a + 2] + P[b + 2]) / 2 + h * nz; } }
  return out;
}
// every picture of a move on the drawn surface, for files
export const fineFrames = (F, frames) => frames.map(P => fineMove(F, P, new Float32Array(F.nv * 3)));
