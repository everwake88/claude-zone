// JavaScript side of the cloth solver: loads a sewn mesh into WebAssembly and runs it.
import wasm from './cloth.wasm.js';
import { fabricOf } from './fabrics.js';
import { locator, weld } from './mesh.js';
import { acrossRoll, parseRef, rollLines } from './pattern.js';
import { bonded, padding } from './inside.js';

export async function createEngine() {
  const bin = Uint8Array.from(atob(wasm), c => c.charCodeAt(0));
  const { instance } = await WebAssembly.instantiate(bin, {});
  return instance.exports;
}

export const DEFAULTS = { substeps: 24, relax: 1.4, gravity: 9.81, damping: 1.2, viscosity: 0.012, maxSpeed: 4, compress: 0.35, stiffen: 12, grip: 1, push: 0.006, air: 1.2, wind: [0, 0, 0], self: true, skin: 0.0025, selfFriction: 0.25, dt: 1 / 60, searches: 2, loosen: 0.0012, hand: 5, tight: 400 };

export class Cloth {
  constructor(engine) { this.x = engine; this.o = { ...DEFAULTS }; this.seamT = 0; this.frames = 0; }

  // pos: vertex positions in metres. welded: sewn vertices become shared particles.
  load(g, mesh, pos, body, { welded = false, undone = false, vel } = {}) { // undone: sewn, but the buttons are still only pulled towards their holes
    const X = this.x, { nv, nt, tris, uv, triPiece, pieceOf } = mesh; this.g = g; this.mesh = mesh; this.welded = welded; this.undone = undone; this.body = body;
    X.reset();
    const W = welded ? weld(mesh, ['seam'], fastened(g, mesh, !undone)) : { map: Int32Array.from({ length: nv }, (_, i) => i), n: nv }, map = this.map = W.map, n = this.n = W.n;
    const fab = this.fab = g.pieces.map(p => ({ ...fabricOf(g, p.fabric), stiff: p.stiff || 1, grip: p.grip || 1, shrinkU: p.shrinkU ?? 1, shrinkV: p.shrinkV ?? 1, press: p.pressure || 0, layer: 2 * (p.layer || 0) + (p.liningOf ? 0 : 1), still: !!p.freeze, off: !!p.hidden }));
    // edges shared by two triangles bend
    const em = new Map(), E = [], bend = []; const area = new Float32Array(nt), mass = new Float32Array(n), room = this.room = new Float32Array(n), more = bonded(g, mesh), plus = (t, k) => more ? more[6 * t + k] : 0; // more: facings, canvas and pads
    const cot = (a, b, c) => { const ux = uv[2 * b] - uv[2 * a], uy = uv[2 * b + 1] - uv[2 * a + 1], vx = uv[2 * c] - uv[2 * a], vy = uv[2 * c + 1] - uv[2 * a + 1]; return (ux * vx + uy * vy) / Math.max(1e-9, Math.abs(ux * vy - uy * vx)); }; // at corner a
    for (let t = 0; t < nt; t++) {
      const [a, b, c] = tris.subarray(3 * t, 3 * t + 3), F = fab[triPiece[t]];
      area[t] = Math.abs((uv[2 * b] - uv[2 * a]) * (uv[2 * c + 1] - uv[2 * a + 1]) - (uv[2 * c] - uv[2 * a]) * (uv[2 * b + 1] - uv[2 * a + 1])) / 2;
      const m = area[t] * (F.gsm + plus(t, 0)) / 1000 / 3; for (const v of [a, b, c]) { mass[map[v]] += m; room[map[v]] += area[t] / 3; }
      for (const [i, j, k] of [[a, b, c], [b, c, a], [c, a, b]]) { const p = map[i], q = map[j], key = p < q ? p * 1048576 + q : q * 1048576 + p; const e = em.get(key); if (e) { if (e.length < 2) e.push([i, j, k, t]); } else em.set(key, [[i, j, k, t]]); }
    }
    // the tape itself, about 18 g a metre: without its weight it could not hold a garment up
    for (const p of g.pieces) for (const [id, e] of [...p.pts.map(q => [`${p.id}:${q.id}`, q.elastic]), ...(p.lines || []).flatMap(l => l.elastic ? l.pts.map((_, i) => [`${p.id}/${l.id}:${i}`, l.elastic]) : [])]) if (e) { const ids = mesh.ids(id); for (let i = 1; i < ids.length; i++) { const a = ids[i - 1], b = ids[i], m = 0.009 * Math.hypot(uv[2 * a] - uv[2 * b], uv[2 * a + 1] - uv[2 * b + 1]); mass[map[a]] += m; mass[map[b]] += m; } }
    const folds = this.foldEdges(g, mesh, map);
    const nb = Array.from({ length: n }, () => []);
    for (const [key, e] of em) {
      const p = Math.floor(key / 1048576), q = key % 1048576; nb[p].push(q); nb[q].push(p);
      if (e.length < 2) continue;
      // first triangle has the edge as p->q, second as q->p
      let [A, B] = e; if (map[A[0]] !== p) [A, B] = [B, A];
      const c01 = map[A[0]] === p ? cot(A[0], A[1], A[2]) : cot(A[1], A[0], A[2]), c03 = map[A[0]] === p ? cot(A[1], A[0], A[2]) : cot(A[0], A[1], A[2]);
      const c02 = map[B[0]] === p ? cot(B[0], B[1], B[2]) : cot(B[1], B[0], B[2]), c04 = map[B[0]] === p ? cot(B[1], B[0], B[2]) : cot(B[0], B[1], B[2]);
      const Fa = fab[triPiece[A[3]]], Fb = fab[triPiece[B[3]]], du = uv[2 * A[1]] - uv[2 * A[0]], dv = uv[2 * A[1] + 1] - uv[2 * A[0] + 1], l2 = du * du + dv * dv, cu = du * du / l2; // cu: edge along weft -> bends along warp
      const kb = (F, t) => ((F.bendWarp * F.stiff + plus(t, 1)) * cu + (F.bendWeft * F.stiff + plus(t, 2)) * (1 - cu)) * 1e-6, sewn = triPiece[A[3]] !== triPiece[B[3]] || A[0] !== B[1] && welded && (A[0] !== B[1] || A[1] !== B[0]);
      // on an even mesh the squared folds over one area add up to exactly curvature² × area, so the rigidity goes in as it is (no factor 3)
      const fold = folds.get(key); let k = (kb(Fa, A[3]) + kb(Fb, B[3])) / 2 / (area[A[3]] + area[B[3]]) * (sewn ? 2.5 : 1), rest = 0;
      if (fold) { k *= fold.strength ?? 12; rest = 2 * Math.sin(fold.angle * Math.PI / 360) * Math.sqrt(l2); }
      E.push(p, q, map[A[2]], map[B[2]]); bend.push(c03 + c04, c01 + c02, -c01 - c03, -c02 - c04, k, rest, 0.5 / Math.sqrt(l2), 0);
    }
    const ne = this.ne = E.length / 4, lines = this.lines(g, mesh, map), nl = lines.length / 4;
    const S = []; if (!welded) for (const s of mesh.seams) if (s.kind === 'seam' || (s.kind === 'zip' && !s.spec.open)) for (let i = 0; i < s.pairs.length; i += 2) if (map[s.pairs[i]] !== map[s.pairs[i + 1]]) S.push(map[s.pairs[i]], map[s.pairs[i + 1]]);
    const ns = S.length / 2, bd = body.d, nbt = bd.tris.length / 3, nbv = bd.nv;
    if (!bd.vt) { // body adjacency, built once
      const vt = Array.from({ length: nbv }, () => []); for (let t = 0; t < nbt; t++) for (let k = 0; k < 3; k++) vt[bd.tris[3 * t + k]].push(t);
      const vn = vt.map((l, v) => { const s = new Set(); for (const t of l) for (let k = 0; k < 3; k++) if (bd.tris[3 * t + k] !== v) s.add(bd.tris[3 * t + k]); return [...s]; }); bd.vt = csr(vt); bd.vn = csr(vn);
    }
    const hang = this.hang = this.hangs(g, mesh, map), nh = hang.length / 8;
    const eg = fours(shuffled(ne), 4, (e, k) => E[4 * e + k]), order = this.order = this.sorted ? sortedBy(nt, t => -(pos[3 * tris[3 * t] + 1] + pos[3 * tris[3 * t + 1] + 1] + pos[3 * tris[3 * t + 2] + 1])) : shuffled(nt), tg = fours(order.map((_, o) => o), 3, (o, k) => map[tris[3 * order[o] + k]]);
    const nbc = csr(nb), al = (T, len) => { const p = X.alloc(Math.max(16, len * 4)); if (!p) throw new Error('out of memory'); return { p, T, len }; };
    const F = Float32Array, I = Int32Array, a = {
      P: al(F, n * 4 + 64), X: al(F, n * 4), V: al(F, n * 4), T: al(I, nt * 4), TB: al(F, nt * 8), TK: al(F, nt * 8), E: al(I, ne * 4), EK: al(F, ne * 8), S: al(I, ns * 2), SR: al(F, ns), L: al(I, nl * 2), LK: al(F, nl * 4),
      D: al(I, 64), DT: al(F, 256), B0: al(F, nbv * 4), B1: al(F, nbv * 4), BN: al(F, nbv * 4), BT: al(I, nbt * 3), BO: al(I, nbv + 1), BI: al(I, bd.vt.i.length), BNO: al(I, nbv + 1), BNI: al(I, bd.vn.i.length),
      TH: al(F, n), FR: al(F, n), PR: al(F, n), LY: al(I, n), TP: al(F, nt), NO: al(I, n + 1), NI: al(I, nbc.i.length), VN: al(F, n * 4), PD: al(F, n), HI: al(I, nh * 4), HW: al(F, nh * 4), EB: al(I, eg.length * 16), EQ: al(F, eg.length * 28), TI: al(I, tg.length * 12), TQ: al(F, tg.length * 48), NA: al(I, nbc.i.length * 2), D0: al(F, 256), world: al(I, X.world_words()), opt: al(F, 40),
    };
    this.a = a; const v = k => this.view(k);
    const words = [n, nt, ne, ns, nl, 0, nbv, nbt]; for (const k of ['P', 'X', 'V', 'T', 'TB', 'TK', 'E', 'EK', 'S', 'SR', 'L', 'LK', 'D', 'DT', 'B0', 'B1', 'BN', 'BT', 'BO', 'BI', 'BNO', 'BNI', 'TH', 'FR', 'PR', 'LY', 'TP', 'NO', 'NI', 'VN', 'PD']) words.push(a[k].p); words.push(nh, a.HI.p, a.HW.p, eg.length, a.EB.p, a.EQ.p, tg.length, a.TI.p, a.TQ.p, a.NA.p, a.D0.p);
    X.setup((v('world').set(words), a.world.p)); this.words = words; X.work();
    // particles
    const P = v('P'), cnt = new Uint16Array(n), TH = v('TH'), FR = v('FR'), LY = v('LY'), Vv = v('V'); LY.fill(-1000); P.fill(0); v('PR').fill(0);
    for (let i = 0; i < nv; i++) { const p = map[i], f = fab[pieceOf[i]]; P[4 * p] += pos[3 * i]; P[4 * p + 1] += pos[3 * i + 1]; P[4 * p + 2] += pos[3 * i + 2]; cnt[p]++; TH[p] = Math.max(TH[p], Math.max(0.0018, f.thick / 1000 + 0.0008)); FR[p] = Math.max(FR[p], f.friction * f.grip); LY[p] = Math.max(LY[p], f.layer); }
    { const HI = v('HI'), HW = v('HW'); for (let k = 0; k < nh; k++) for (let c = 0; c < 4; c++) { HI[4 * k + c] = hang[8 * k + c]; HW[4 * k + c] = hang[8 * k + 4 + c]; } }
    const pads = padding(g), PD = v('PD'); PD.fill(0); g.pieces.forEach((p, pi) => { const D = pads.get(p.id) || [], q = mesh.parts[pi], under = g.pieces.some((x, i) => x.liningOf === p.id && mesh.parts[i].n) ? 0.0022 : 0; /* a lined shell leaves room for its lining */ if (D.length || under) for (let i = 0; i < q.n; i++) { const k = map[q.v0 + i]; PD[k] = Math.max(PD[k], under + Math.max(0, ...D.map(d => d(q.xy[2 * i], q.xy[2 * i + 1]) / 100))); } });
    const turned = this.turned = this.turns(g, mesh); for (const t of turned) LY[map[t.v]] = (LY[map[t.v]] & 2047) + (t.line ? 4096 : 2048);
    this.free = new Float32Array(n); for (let p = 0; p < n; p++) { const c = cnt[p] || 1; P[4 * p] /= c; P[4 * p + 1] /= c; P[4 * p + 2] /= c; this.free[p] = P[4 * p + 3] = mass[p] > 0 ? 1 / mass[p] : 0; }
    for (let i = 0; i < nv; i++) if (fab[pieceOf[i]].still) P[4 * map[i] + 3] = 0;
    if (vel) for (let i = 0; i < nv; i++) for (let c = 0; c < 3; c++) Vv[4 * map[i] + c] = vel[3 * i + c]; else Vv.fill(0);
    this.mass = mass; this.area = area;
    // triangles
    const T = v('T'), TB = v('TB'), TK = v('TK'), TP = v('TP');
    const gathers = this.gathers(g, mesh);
    order.forEach((t, o) => {
      const [i, j, k] = tris.subarray(3 * t, 3 * t + 3), f = fab[triPiece[t]], ax = uv[2 * i], ay = uv[2 * i + 1], bx = uv[2 * j] - ax, by = uv[2 * j + 1] - ay, cx = uv[2 * k] - ax, cy = uv[2 * k + 1] - ay, D = bx * cy - cx * by || 1e-12;
      const u1 = cy / D, u2 = -by / D, v1 = -cx / D, v2 = bx / D; T.set([map[i], map[j], map[k], triPiece[t]], 4 * o); TB.set([-u1 - u2, u1, u2, 0, -v1 - v2, v1, v2, 0], 8 * o);
      const A = area[t], st = Math.min(4, Math.sqrt(f.stiff)); TK.set([(f.weft * st + plus(t, 4)) * A, (f.warp * st + plus(t, 3)) * A, (f.shear * st + plus(t, 5)) * A, f.limit, f.limit, f.shrinkU, f.shrinkV, A], 8 * o); const flap = turned.length && [i, j, k].every(v => LY[map[v]] >= 2048); TP[o] = f.press + (flap ? 9 : 0);
      const G = gathers.get(triPiece[t]); if (G) { // cloth beside elastic folds up finer than the mesh can show, so there it narrows freely
        const mx = ax + (bx + cx) / 3, my = ay + (by + cy) / 3; let best = 9, e; for (const q of G) { const d = Math.hypot(q[0] - mx, q[1] - my); if (d < best) { best = d; e = q; } }
        if (best < G.reach) { const near = 1 - best / G.reach, w = near * near * (3 - 2 * near), k = Math.max(0.02, 0.4 - w * 1.2); for (let c = 0; c < 2; c++) { const a2 = e[2 + c] ** 2, r = 1 - (1 - e[4]) * w * a2; TK[8 * o + 5 + c] *= r; TK[8 * o + 3 + c] += 1 - r; TK[8 * o + c] *= 1 - (1 - k) * a2; } }
      }
    });
    const Ev = v('E'), Ek = v('EK'); for (let i = 0; i < 4 * ne; i++) Ev[i] = E[i]; for (let i = 0; i < 8 * ne; i++) Ek[i] = bend[i];
    // the same in fours that share no point, so the solver takes four at a time; empty places use spare points that never move
    { const EB = v('EB'), EQ = v('EQ'), TI = v('TI'), TQ = v('TQ'); for (let i = 0; i < 16; i++) P[4 * (n + i)] = i;
      eg.forEach((G, g) => { for (let l = 0; l < 4; l++) for (let k = 0; k < 4; k++) EB[16 * g + 4 * k + l] = l < G.length ? E[4 * G[l] + k] : n + 4 * l + k; for (let l = 0; l < G.length; l++) for (let k = 0; k < 7; k++) EQ[28 * g + 4 * k + l] = bend[8 * G[l] + k]; });
      tg.forEach((G, g) => { for (let l = 0; l < 4; l++) for (let k = 0; k < 3; k++) TI[12 * g + 4 * k + l] = l < G.length ? T[4 * G[l] + k] : n + 4 * l + k; for (let l = 0; l < G.length; l++) { const o = 8 * G[l]; [TB[o], TB[o + 1], TB[o + 2], TB[o + 4], TB[o + 5], TB[o + 6], TK[o], TK[o + 1], TK[o + 2], TK[o + 3], TK[o + 5], TK[o + 6]].forEach((x, k) => { TQ[48 * g + 4 * k + l] = x; }); } });
      const NA = v('NA').fill(-1); const at = (a, b) => { for (let k = nbc.o[a]; k < nbc.o[a + 1]; k++) if (nbc.i[k] === b) return k; }; for (const [key, e] of em) { const p = Math.floor(key / 1048576), q = key % 1048576; for (const k of [at(p, q), at(q, p)]) e.forEach((x, j) => { NA[2 * k + j] = map[x[2]]; }); } }
    v('S').set(S); const SR = v('SR'); for (let k = 0; k < ns; k++) SR[k] = this.dist(S[2 * k], S[2 * k + 1]);
    const Lv = v('L'), Lk = v('LK'); for (let k = 0; k < nl; k++) { Lv[2 * k] = lines[4 * k]; Lv[2 * k + 1] = lines[4 * k + 1]; Lk[4 * k] = lines[4 * k + 2]; Lk[4 * k + 1] = lines[4 * k + 3]; Lk[4 * k + 2] = lines[4 * k + 2] < 0.004 ? 1 : 0; }
    v('BT').set(bd.tris); v('BO').set(bd.vt.o); v('BI').set(bd.vt.i); v('BNO').set(bd.vn.o); v('BNI').set(bd.vn.i); v('NO').set(nbc.o); v('NI').set(nbc.i);
    this.setBody(this.bodyPos || body.lastPose, true);
    this.edgeMean = Math.sqrt(area.reduce((s, x) => s + x, 0) / nt * 2.31); this.seamT = 0; this.drag = null; this.nd = 0;
    return this;
  }

  dist(i, j) { const P = this.view('P'); return Math.hypot(P[4 * i] - P[4 * j], P[4 * i + 1] - P[4 * j + 1], P[4 * i + 2] - P[4 * j + 2]); }
  view(k) { const a = this.a[k]; return new a.T(this.x.memory.buffer, a.p, a.len); }

  foldEdges(g, mesh, map) {
    const o = new Map(), put = (ids, f) => { for (let i = 1; i < ids.length; i++) { const p = map[ids[i - 1]], q = map[ids[i]]; o.set(p < q ? p * 1048576 + q : q * 1048576 + p, f); } };
    for (const p of g.pieces) for (const l of p.lines || []) if (l.kind === 'fold' && l.angle != null) l.pts.forEach((_, i) => put(mesh.ids(`${p.id}/${l.id}:${i}`), l));
    for (const s of g.seams) if (s.angle != null) for (const r of s.a) put(mesh.ids(r), s);
    return o;
  }
  // linings: [point, triangle, weights in it, 1] keeps a lining behind the spot of the shell it was cut for, with -1 the shell stays in front of its lining
  hangs(g, mesh, map) {
    const o = [], L = this.spots = []; this.around = []; if (!g.pieces.some((p, i) => p.liningOf && mesh.parts[i].n)) return o; const own = [new Set(), new Set()]; mesh.parts.forEach((q, i) => { const s = own[g.pieces[i].liningOf ? 1 : 0]; for (let v = q.v0; v < q.v0 + q.n; v++) s.add(map[v]); });
    const put = (q, s, sign, other) => { const find = locator(s, mesh.h * 1.5); for (let v = 0; v < q.n; v++) { if (other.has(map[q.v0 + v])) continue; const hit = find(q.xy[2 * v], q.xy[2 * v + 1]); if (hit && hit[2] > -0.05) { if (sign > 0) L.push({ k: o.length / 8, s: q, x: q.xy[2 * v], y: q.xy[2 * v + 1] }); o.push(map[q.v0 + v], ...[0, 1, 2].map(k => map[s.v0 + s.tri[3 * hit[0] + k]]), ...hit[1], sign); } } };
    g.pieces.forEach((p, i) => { const q = mesh.parts[i], s = p.liningOf && mesh.parts[g.pieces.findIndex(x => x.id === p.liningOf)]; if (!s?.n || !q.n) return; put(q, s, 1, own[0]); put(s, q, -1, own[1]); });
    const R = 5, G = new Map(), key = (s, x, y) => s.v0 + ' ' + x + ' ' + y; L.forEach((p, i) => { const k = key(p.s, Math.floor(p.x / R), Math.floor(p.y / R)); G.get(k)?.push(i) ?? G.set(k, [i]); }); // the lining points around each one, 5 cm on the pattern
    this.around = L.map(p => { const a = Math.floor(p.x / R), b = Math.floor(p.y / R), l = []; for (let x = a - 1; x <= a + 1; x++) for (let y = b - 1; y <= b + 1; y++) for (const j of G.get(key(p.s, x, y)) || []) if (Math.hypot(L[j].x - p.x, L[j].y - p.y) < R) l.push(j); return l; }); return o;
  }
  // cloth beyond a roll line (fold with `turn`): vertex, and the vertex it comes to lie on
  turns(g, mesh) {
    const o = []; g.pieces.forEach((p, pi) => { for (const R of rollLines(p)) {
      const m = mesh.parts[pi], F = [], T = []; for (let i = 0; i < m.xy.length / 2; i++) { const x = m.xy[2 * i], y = m.xy[2 * i + 1], { d, foot, over } = acrossRoll(R, x, y); if (over) T.push([i, 2 * foot[0] - x, 2 * foot[1] - y]); else if (d <= 0.05) o.push({ v: m.v0 + i, on: -1, line: true }); else F.push(i); }
      for (const [i, x, y] of T) { let b = 1.6, at = -1; for (const k of F) { const d = Math.hypot(m.xy[2 * k] - x, m.xy[2 * k + 1] - y); if (d < b) { b = d; at = k; } } o.push({ v: m.v0 + i, on: at < 0 ? -1 : m.v0 + at, d: b / 100, press: R.l.press ?? 1 }); } } }); return o;
  }
  // points along every elastic edge: [x, y, direction x, y, ratio] by piece
  gathers(g, mesh) {
    const o = new Map(), uv = mesh.uv, full = new Map(), run = refs => refs.reduce((s, q) => { const v = mesh.ids(q); for (let i = 1; i < v.length; i++) s += Math.hypot(uv[2 * v[i]] - uv[2 * v[i - 1]], uv[2 * v[i] + 1] - uv[2 * v[i - 1] + 1]); return s; }, 0);
    for (const s of g.seams) if (!s.kind || s.kind === 'seam') { const a = run(s.a), b = run(s.b); for (const [q, x, y] of [[s.a, a, b], [s.b, b, a]]) if (x > y * 1.15 && y > 0) for (const e of q) { const k = parseRef(e).piece; full.set(k, [...(full.get(k) || []), [e, y / x]]); } } // the fuller side of a gathered seam
    g.pieces.forEach((p, pi) => {
      const list = [], put = (ids, r) => { for (let i = 1; i < ids.length; i++) { const a = ids[i - 1], b = ids[i], dx = uv[2 * b] - uv[2 * a], dy = uv[2 * b + 1] - uv[2 * a + 1], l = Math.hypot(dx, dy) || 1; list.push([(uv[2 * a] + uv[2 * b]) / 2, (uv[2 * a + 1] + uv[2 * b + 1]) / 2, dx / l, dy / l, r]); list.step = l; } };
      p.pts.forEach(q => { if (q.elastic) put(mesh.ids(`${p.id}:${q.id}`), q.elastic.ratio); }); for (const l of p.lines || []) if (l.elastic) l.pts.forEach((_, i) => put(mesh.ids(`${p.id}/${l.id}:${i}`), l.elastic.ratio));
      for (const [e, k] of full.get(p.id) || []) put(mesh.ids(e), k);
      if (list.length) { list.reach = Math.max(full.has(p.id) ? 0.09 : 0.05, list.step * 2.8); o.set(pi, list); }
    }); return o;
  }
  // elastic and pad stitches: [particle, particle, rest length m, stiffness N/m]
  lines(g, mesh, map) {
    const o = [], uv = mesh.uv, len = (a, b) => Math.hypot(uv[2 * a] - uv[2 * b], uv[2 * a + 1] - uv[2 * b + 1]);
    const elastic = (ids, e) => { for (let i = 1; i < ids.length; i++) { const l = len(ids[i - 1], ids[i]); if (l > 0) o.push(map[ids[i - 1]], map[ids[i]], l * e.ratio, (e.force ?? 14) / l); } };
    for (const p of g.pieces) { p.pts.forEach(q => { if (q.elastic) elastic(mesh.ids(`${p.id}:${q.id}`), q.elastic); }); for (const l of p.lines || []) if (l.elastic) l.pts.forEach((_, i) => elastic(mesh.ids(`${p.id}/${l.id}:${i}`), l.elastic)); }
    for (const t of this.turns(g, mesh)) if (t.on >= 0 && t.press) o.push(map[t.v], map[t.on], t.d + 0.0045, 3 * t.press); // pad stitching keeps a lapel down
    for (const t of g.tacks || []) { const A = mesh.ids(t.a), B = mesh.ids(t.b); if (A.length) B.forEach((b, i) => { const a = A[Math.round(i / (B.length - 1) * (A.length - 1))]; if (map[a] !== map[b]) o.push(map[a], map[b], Math.hypot(mesh.xy[2 * a] - mesh.xy[2 * b], mesh.xy[2 * a + 1] - mesh.xy[2 * b + 1]) / 100 + 0.002, 400); }); } // loose stitches between a lining and its shell
    if (this.undone) for (const [a, b] of buttonPairs(g, mesh)) o.push(map[a], map[b], 0.0025, 900);
    return o;
  }

  setBody(p, still = false) { this.bodyPos = p; const n = this.body.d.nv, B0 = this.view('B0'), B1 = this.view('B1'); if (still) for (let i = 0; i < n; i++) { B0[4 * i] = B1[4 * i] = p[3 * i]; B0[4 * i + 1] = B1[4 * i + 1] = p[3 * i + 1]; B0[4 * i + 2] = B1[4 * i + 2] = p[3 * i + 2]; } else { B0.set(B1); for (let i = 0; i < n; i++) { B1[4 * i] = p[3 * i]; B1[4 * i + 1] = p[3 * i + 1]; B1[4 * i + 2] = p[3 * i + 2]; } } this.x.body_moved(); this.still = still; }

  // one frame. opts override the defaults
  step(over = {}) {
    const o = { ...this.o, ...over }, O = this.view('opt');
    O.set([o.dt, o.substeps, o.gravity, o.damping, o.viscosity, o.maxSpeed, o.compress, this.seamT, o.seamPull ?? 0.6, o.body === false ? 0 : 1, o.self ? 1 : 0, Math.max(0.008, this.edgeMean * 1.15), Math.max(0.005, this.edgeMean * 0.45), o.wind[0], o.wind[1], o.wind[2], o.stiffen, o.grip, o.push, o.air, o.selfFriction, o.skin, o.seamStep ?? 0.001, o.relax ?? 1, 0, o.fill ?? 1, Math.max(1, Math.round(o.substeps / o.searches)), o.loosen, o.hand, o.tight, ...(o.seat ? [o.seat.x, o.seat.z, o.seat.top, o.seat.r] : [0, 0, 0, 0])]);
    if (this.drag) this.reach(o.dt);
    this.x.step(this.a.opt.p); if (!this.still) this.settleBody(); this.frames++;
  }
  settleBody() { this.view('B0').set(this.view('B1')); this.still = true; }

  // Pull the cloth by hand. The hand holds a soft patch of the cloth it touches, measured along the cloth so it never pinches a layer behind it,
  // moves no faster than a hand can, and waits when the cloth is pulled tight instead of tearing at it
  grab(p, radius = 0.05) {
    const P = this.view('P'), LY = this.view('LY'), NO = this.view('NO'), NI = this.view('NI'), at = i => Math.hypot(P[4 * i] - p[0], P[4 * i + 1] - p[1], P[4 * i + 2] - p[2]); let near = 1e9; for (let i = 0; i < this.n; i++) near = Math.min(near, at(i)); if (near > 0.08) return false;
    let c = -1, best = 1e9; for (let i = 0; i < this.n; i++) { const d = at(i); if (d > near + 0.012 || LY[i] < -900) continue; const v = d - 0.006 * (LY[i] % 2048); if (v < best) { best = v; c = i; } } if (c < 0) return false; // the outer cloth, not its lining
    const far = new Map([[c, 0]]), open = [c], held = []; while (open.length && held.length < 64) { let k = 0; for (let j = 1; j < open.length; j++) if (far.get(open[j]) < far.get(open[k])) k = j; const [i] = open.splice(k, 1), d = far.get(i); if (P[4 * i + 3] > 0) held.push(i); for (let e = NO[i]; e < NO[i + 1]; e++) { const j = NI[e], q = d + Math.hypot(P[4 * j] - P[4 * i], P[4 * j + 1] - P[4 * i + 1], P[4 * j + 2] - P[4 * i + 2]); if (q < radius && q < (far.get(j) ?? 1e9)) { if (!far.has(j)) open.push(j); far.set(j, q); } } }
    const o = [P[4 * c], P[4 * c + 1], P[4 * c + 2]]; this.drag = held.map(i => { const w = 1 - (far.get(i) / radius) ** 2; return { i, o: [P[4 * i] - o[0], P[4 * i + 1] - o[1], P[4 * i + 2] - o[2]], w: 0.3 * w * w + 0.004 }; }); this.drag.sum = this.drag.reduce((q, d) => q + d.w, 0);
    this.hold = { at: o, goal: [...o], v: [0, 0, 0], slip: o.map((x, k) => p[k] - x) }; const D = this.view('D'); this.drag.forEach((d, k) => { D[k] = d.i; }); this.setCount(this.drag.length); return true;
  }
  pull(t) { if (this.drag) this.hold.goal = t.map((x, k) => x - this.hold.slip[k]); }
  reach(dt) {
    const H = this.hold, P = this.view('P'), DT = this.view('DT'), D0 = this.view('D0'), was = H.at, c = [0, 0, 0]; for (const d of this.drag) for (let k = 0; k < 3; k++) c[k] += (P[4 * d.i + k] - d.o[k]) * d.w / this.drag.sum;
    const to = H.goal.map((x, k) => x - was[k]), l = Math.hypot(...to), step = l * (1 - Math.exp(-dt / 0.05)), most = Math.min(1.5 * dt, Math.hypot(...H.v) + 0.12 * dt); // gathers speed, arrives gently
    H.v = to.map(x => l > 1e-7 ? x / l * Math.min(step, most) : 0); let at = was.map((x, k) => x + H.v[k]); const lead = at.map((x, k) => x - c[k]), m = Math.hypot(...lead); if (m > 0.02) { at = at.map((x, k) => c[k] + lead[k] * 0.02 / m); H.v = at.map((x, k) => x - was[k]); }
    H.at = at; this.drag.forEach((d, k) => { for (let j = 0; j < 3; j++) { D0[4 * k + j] = was[j] + d.o[j]; DT[4 * k + j] = at[j] + d.o[j]; } DT[4 * k + 3] = d.w; });
  }
  release() { this.drag = null; this.hold = null; this.setCount(0); }
  // points where the cloth runs through itself or is folded sharply back on itself
  knots(out = new Uint8Array(this.n)) {
    const tg = new Int32Array(this.x.memory.buffer, this.x.tangled(), this.n), E = this.view('E'), P = this.view('P'), at = i => 4 * i; for (let i = 0; i < this.n; i++) out[i] = tg[i] > 0 ? 1 : 0;
    for (let e = 0; e < this.ne; e++) {
      const p = at(E[4 * e]), q = at(E[4 * e + 1]), a = at(E[4 * e + 2]), b = at(E[4 * e + 3]), ex = P[q] - P[p], ey = P[q + 1] - P[p + 1], ez = P[q + 2] - P[p + 2], ax = P[a] - P[p], ay = P[a + 1] - P[p + 1], az = P[a + 2] - P[p + 2], bx = P[b] - P[p], by = P[b + 1] - P[p + 1], bz = P[b + 2] - P[p + 2];
      const nx = ey * az - ez * ay, ny = ez * ax - ex * az, nz = ex * ay - ey * ax, mx = by * ez - bz * ey, my = bz * ex - bx * ez, mz = bx * ey - by * ex, d = nx * mx + ny * my + nz * mz; if (d < 0 && d * d > 0.04 * (nx * nx + ny * ny + nz * nz) * (mx * mx + my * my + mz * mz)) for (let k = 0; k < 4; k++) out[E[4 * e + k]] = 1;
    } return out;
  }
  // How the cloth lay before it was touched, and the way back for the parts that a pull has left in a knot. The rest stays where it was put
  remember() { this.home = { P: this.view('P').slice(0, this.n * 4), knots: this.knots() }; this.path = null; }
  // starts the way back if there is a knot; wide: how far around it the cloth goes along, in metres
  untie(wide, frames = 32) {
    const H = this.home; if (!H) return false; const NO = this.view('NO'), NI = this.view('NI'), P = this.view('P'), W = new Float32Array(this.n), now = this.knots(), off = i => Math.hypot(P[4 * i] - H.P[4 * i], P[4 * i + 1] - H.P[4 * i + 1], P[4 * i + 2] - H.P[4 * i + 2]);
    let ring = [], some = 0; for (let i = 0; i < this.n; i++) if (now[i] && !H.knots[i] && off(i) > 0.004) { W[i] = 1; ring.push(i); some++; } if (some < 4) return false;
    const R = Math.max(4, Math.round(wide / this.edgeMean)); for (let r = 1; r <= R; r++) { const next = [], k = Math.min(1, 2 * (1 - r / (R + 1))), w = k * k * (3 - 2 * k); for (const i of ring) for (let e = NO[i]; e < NO[i + 1]; e++) { const j = NI[e]; if (W[j] < w) { W[j] = w; next.push(j); } } ring = next; }
    this.path = { W, from: P.slice(0, this.n * 4), k: 0, n: frames }; return true;
  }
  // one frame of it, after the step. False once it is over
  back() {
    const Q = this.path; if (!Q) return false; const { W, from, n } = Q, H = this.home.P, P = this.view('P'), V = this.view('V'), fr = new Int32Array(this.x.memory.buffer, this.x.freed(), this.n), t = Math.min(1, ++Q.k / n), e = t * t * (3 - 2 * t);
    for (let i = 0; i < this.n; i++) { const w = W[i]; if (!w || P[4 * i + 3] <= 0) continue; if (w > 0.1) fr[i] = 6; const hold = w * Math.min(1, Q.k / 6); for (let c = 0; c < 3; c++) { const o = 4 * i + c, x = from[o] + (H[o] - from[o]) * e; P[o] += (x - P[o]) * hold; V[o] *= 1 - hold; } }
    if (t >= 1) this.path = null; return true;
  }
  setCount(n) { this.words[5] = n; this.view('world').set(this.words); this.x.setup(this.a.world.p); }

  // per pattern vertex, metres
  positions(out = new Float32Array(this.mesh.nv * 3)) { const P = this.view('P'), m = this.map; for (let i = 0; i < m.length; i++) { const p = 4 * m[i]; out[3 * i] = P[p]; out[3 * i + 1] = P[p + 1]; out[3 * i + 2] = P[p + 2]; } return this.tuck(P, out); }
  // A lining never shows outside its own shell. The solver lets go of it in tight creases, so the points are handed out at their place:
  // just behind the cloth, and where the cloth rolls over in a crease, flat underneath the whole crease as a real lining lies
  tuck(P, out) {
    const H = this.hang, L = this.spots, n = L?.length; if (!n) return out; const S = new Float32Array(n * 3), N = new Float32Array(n * 3), O = this.around, at = new Map();
    for (let q = 0; q < n; q++) {
      const k = 8 * L[q].k, a = 4 * H[k + 1], b = 4 * H[k + 2], c = 4 * H[k + 3], ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], wx = P[c] - P[a], wy = P[c + 1] - P[a + 1], wz = P[c + 2] - P[a + 2], nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, l = Math.hypot(nx, ny, nz) || 1;
      N.set([nx / l, ny / l, nz / l], 3 * q); for (let d = 0; d < 3; d++) S[3 * q + d] = H[k + 4] * P[a + d] + H[k + 5] * P[b + d] + H[k + 6] * P[c + d];
    }
    for (let q = 0; q < n; q++) {
      const o = 3 * q, i = 4 * H[8 * L[q].k]; let x = 0, y = 0, z = 0; for (const j of O[q]) { x += N[3 * j]; y += N[3 * j + 1]; z += N[3 * j + 2]; } const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
      if (N[o] * x + N[o + 1] * y + N[o + 2] * z < 0.35) { let low = 0; for (const j of O[q]) low = Math.min(low, (S[3 * j] - S[o]) * x + (S[3 * j + 1] - S[o + 1]) * y + (S[3 * j + 2] - S[o + 2]) * z); low -= 0.002; at.set(i / 4, [S[o] + x * low, S[o + 1] + y * low, S[o + 2] + z * low]); }
      else if ((P[i] - S[o]) * N[o] + (P[i + 1] - S[o + 1]) * N[o + 1] + (P[i + 2] - S[o + 2]) * N[o + 2] > -0.0004) at.set(i / 4, [0, 1, 2].map(d => S[o + d] - N[o + d] * 0.0018));
    }
    if (at.size) this.map.forEach((p, v) => { const q = at.get(p); if (q) out.set(q, 3 * v); }); return out;
  }
  velocities(out = new Float32Array(this.mesh.nv * 3)) { const P = this.view('V'), m = this.map; for (let i = 0; i < m.length; i++) { const p = 4 * m[i]; out[3 * i] = P[p]; out[3 * i + 1] = P[p + 1]; out[3 * i + 2] = P[p + 2]; } return out; }
  speed() { const V = this.view('V'); let s = 0; for (let i = 0; i < this.n; i++) s += V[4 * i] ** 2 + V[4 * i + 1] ** 2 + V[4 * i + 2] ** 2; return Math.sqrt(s / this.n); }
  worstSeams() { const S = this.view('S'), o = []; let k = 0; for (const s of this.mesh.seams) { if (s.kind !== 'seam') continue; let m = 0, at = 0; for (let i = 0; i < s.pairs.length; i += 2) { const d = this.dist(this.map[s.pairs[i]], this.map[s.pairs[i + 1]]); if (d > m) { m = d; at = i / s.pairs.length; } } o.push([s.id, +(m * 1000).toFixed(1), +at.toFixed(2)]); k++; } void S; return o.sort((a, b) => b[1] - a[1]); }
  seamGap() { if (this.welded) return 0; const S = this.view('S'); let m = 0; for (let k = 0; k < S.length; k += 2) m = Math.max(m, this.dist(S[k], S[k + 1])); return S.length ? m : 0; }

  // stretch (fraction), tension (N/m) and pressure on the body (kPa), per pattern vertex
  analyse() {
    const { mesh } = this, { nv, nt, tris, triPiece } = mesh, P = this.view('P'), TB = this.view('TB'), strain = new Float32Array(nv), stress = new Float32Array(nv), w = new Float32Array(nv), PR = this.view('PR'), press = new Float32Array(nv);
    this.order.forEach((t, o) => { const f = this.fab[triPiece[t]], B = TB.subarray(8 * o, 8 * o + 8), v = [0, 1, 2].map(k => 4 * this.map[tris[3 * t + k]]); const F = [0, 0, 0, 0, 0, 0]; for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) { F[c] += B[k] * P[v[k] + c]; F[3 + c] += B[4 + k] * P[v[k] + c]; } const u = Math.hypot(F[0], F[1], F[2]) - 1, q = Math.hypot(F[3], F[4], F[5]) - 1, e = Math.max(u, q), s = Math.max(0, u) * f.weft + Math.max(0, q) * f.warp, A = this.area[t]; for (let k = 0; k < 3; k++) { const i = tris[3 * t + k]; strain[i] += e * A; stress[i] += s * A; w[i] += A; } });
    for (let i = 0; i < nv; i++) { if (w[i]) { strain[i] /= w[i]; stress[i] /= w[i]; } const p = this.map[i], a = this.room[p]; press[i] = PR[p] / Math.max(a, 1e-6) / 1000; }
    // seams share their value
    const acc = new Float32Array(this.n * 3), c = new Uint16Array(this.n); for (let i = 0; i < nv; i++) { const p = this.map[i]; acc[3 * p] += strain[i]; acc[3 * p + 1] += stress[i]; acc[3 * p + 2] += press[i]; c[p]++; } for (let i = 0; i < nv; i++) { const p = this.map[i]; strain[i] = acc[3 * p] / c[p]; stress[i] = acc[3 * p + 1] / c[p]; press[i] = acc[3 * p + 2] / c[p]; }
    return { strain, stress, press };
  }
}
// what zips and buttons hold together, as vertex pairs. A tie between two edge points is far too weak to carry a garment, so they are joined like a seam
export function fastened(g, mesh, buttons = true) {
  const o = []; for (const s of mesh.seams) if (s.kind === 'zip' && !s.spec.open) { const n = s.pairs.length / 2, c = Math.round(n * (s.spec.closed ?? 1)); /* closed from the bottom up */ for (let i = 0; i < n; i++) if (s.spec.fromTop ? i >= n - c : i < c) o.push(s.pairs[2 * i], s.pairs[2 * i + 1]); }
  return buttons ? o.concat(buttonPairs(g, mesh).flat()) : o;
}
const buttonPairs = (g, mesh) => (g.buttons || []).filter(b => b.on !== false).map(b => [nearestV(mesh, g, b.a), nearestV(mesh, g, b.b)]).filter(([a, b]) => a >= 0 && b >= 0);
export function nearestV(mesh, g, q) { const i = g.pieces.findIndex(p => p.id === q.piece); if (i < 0 || !mesh.parts[i].n) return -1; const m = mesh.parts[i]; let b = 1e9, r = -1; for (let k = 0; k < m.n; k++) { const d = (m.xy[2 * k] - q.x) ** 2 + (m.xy[2 * k + 1] - q.y) ** 2; if (d < b) { b = d; r = k + m.v0; } } return r; }
// groups of four elements without a common point
function fours(order, k, point) {
  const open = [], out = [];
  for (const e of order) {
    const v = []; for (let i = 0; i < k; i++) v.push(point(e, i)); let g = null; for (const q of open) if (v.every(p => !q.p.has(p))) { g = q; break; }
    if (!g) { g = { l: [], p: new Set() }; open.push(g); } g.l.push(e); for (const p of v) g.p.add(p);
    if (g.l.length === 4) { out.push(g.l); open.splice(open.indexOf(g), 1); }
  }
  for (const g of open) out.push(g.l); return out;
}
function csr(l) { const o = new Int32Array(l.length + 1); let n = 0; l.forEach((a, i) => { o[i] = n; n += a.length; }); o[l.length] = n; const i = new Int32Array(n); n = 0; for (const a of l) for (const v of a) i[n++] = v; return { o, i }; }
function sortedBy(n, f) { const k = Float32Array.from({ length: n }, (_, i) => f(i)); return Array.from({ length: n }, (_, i) => i).sort((a, b) => k[a] - k[b]); }
function shuffled(n) { const a = Array.from({ length: n }, (_, i) => i); let s = 12345; for (let i = n - 1; i > 0; i--) { s = (s * 1664525 + 1013904223) >>> 0; const j = s % (i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
