// Places flat pattern pieces around the body before sewing.
import { hull2d, perimeter } from './body.js';
import { outline, bounds } from './pattern.js';

const lerp = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => v < a ? a : v > b ? b : v, smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], len = a => Math.hypot(...a), norm = a => mul(a, 1 / (len(a) || 1)), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Heights and axes of a posed body, in centimetres.
export function bodyFrame(body, posed) {
  const { positions: p, joints: J } = posed, nv = body.d.nv, L = body.landmarks(), drop = body.drop * 100, f = {};
  const j = n => mul(J[n], 100); f.j = j;
  f.waist = L.waist * 100 + drop; f.hips = L.hips * 100 + drop; f.bust = L.bust * 100 + drop; f.crotch = L.crotch * 100 + drop; f.neck = j('neck')[1]; f.nape = L.nape[1] * 100 + drop; f.throat = L.throat[1] * 100 + drop;
  const trunk = body.trunk(), v = i => [p[i * 3] * 100, p[i * 3 + 1] * 100, p[i * 3 + 2] * 100];
  const neckR = body.restMeasures.neck / (2 * Math.PI);
  let hps = 0; for (let i = 0; i < nv; i++) if (trunk[i] > 0.5) { const q = v(i); if (Math.abs(Math.abs(q[0]) - neckR - 2.2) < 1.2 && q[1] > hps && q[1] < f.neck + 9) hps = q[1]; }
  f.hps = hps; f.neckR = neckR;
  // convex outline of the trunk seen from above
  const ring = (y0, y1, w = trunk, lim = 0.6) => { const pts = []; for (let i = 0; i < nv; i++) if (w[i] > lim) { const q = v(i); if (q[1] > y0 && q[1] < y1) pts.push([q[0], q[2]]); } return hull2d(pts); };
  f.torsoHull = ring(f.crotch - 2, f.bust + 4); f.hipHull = ring(f.crotch - 2, f.waist); f.chestHull = ring(f.waist, f.bust + 5);
  f.headHull = ring(j('head')[1] + 2, 400);
  f.ring = ring; f.top = L.top * 100 + drop;
  f.limb = (a, b, w) => { // widest reach of the limb from its axis, by distance along it
    const A = j(a), B = j(b), n = norm(sub(B, A)), l = len(sub(B, A)), r = new Float32Array(24);
    for (let i = 0; i < nv; i++) if (w[i] > 0.5) { const q = sub(v(i), A), t = dot(q, n), k = Math.floor(t / l * 20) + 1; if (k >= 0 && k < 24) r[k] = Math.max(r[k], len(sub(q, mul(n, t)))); }
    return t => { const k = clamp(t / l * 20 + 0.5, 0, 22), i = Math.floor(k); return lerp(r[i] || 6, r[i + 1] || r[i] || 6, k - i); };
  };
  f.body = body;
  return f;
}

// offset convex curve, by arc length from the front centre towards the wearer's left
function curve(hull, d) {
  const n = 240, pts = [], cum = [0];
  for (let k = 0; k <= n; k++) { const a = k / n * Math.PI * 2, nx = Math.sin(a), nz = Math.cos(a); let b = -1e9, q; for (const h of hull) { const s = h[0] * nx + h[1] * nz; if (s > b) { b = s; q = h; } } pts.push([q[0] + nx * d, q[1] + nz * d]); if (k) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1])); }
  const P = cum[n]; let s0 = 0; { let m = 1e9; for (let k = 0; k <= n; k++) if (pts[k][1] > 0 && Math.abs(pts[k][0]) < m) { m = Math.abs(pts[k][0]); s0 = cum[k]; } }
  return { P, at: s => { s = (((s + s0) % P) + P) % P; let lo = 0, hi = n; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; } const f = (s - cum[lo]) / (cum[hi] - cum[lo] || 1); return [lerp(pts[lo][0], pts[hi][0], f), lerp(pts[lo][1], pts[hi][1], f)]; } };
}

// place = { on, at, x, y, ref, gap, group, ... }
//   on:   torso | armL | armR | legL | legR | pantL | pantR | neck | collar | head | sheet | flat | cone
//   at:   0 front, .25 wearer's left, .5 back, .75 right (fraction of the way round)
//   x, y: the pattern point that lands there; ref: height on the body (hps, waist, hips, crotch, bust, neck or a number)
export function arrange(g, mesh, F) {
  const out = new Float32Array(mesh.nv * 3), groups = {}, H = r => typeof r === 'number' ? r : F[r];
  const layerGap = p => { const l = p.layer || 0, worn = l > 3 ? Math.floor(l / 4) : 0; return (p.place.gap ?? 2) + (l - worn * 4) * 1.3 + worn * 1.2; }; // every garment worn under this one takes four layers
  // a tailored collar whose fronts are gone goes round the neck like any other
  if (g.pieces.some(p => p.place?.on === 'collar')) g = { ...g, pieces: g.pieces.map(p => !p.bondOf && p.place?.on === 'collar' && !p.place.front.every(id => g.pieces.find(q => q.id === id)?.place?.fold) ? { ...p, place: { ...p.place, on: 'neck' } } : p) };
  // total width of everything on the same ring, by height
  for (const [i, p] of g.pieces.entries()) {
    const pl = p.place; if (!pl || !mesh.parts[i].n || !['torso', 'pantL', 'pantR', 'armL', 'armR', 'legL', 'legR', 'neck', 'head'].includes(pl.on)) continue;
    const key = (pl.on.startsWith('pant') ? 'torso' : pl.on) + '|' + (pl.group ?? p.layer ?? 0), G = groups[key] ??= { w: new Map(), leg: { pantL: new Map(), pantR: new Map() }, gap: 0 }; G.gap = Math.max(G.gap, layerGap(p));
    if (pl.solo) continue;
    const poly = outline(p, 10), b = bounds(poly), Y0 = H(pl.ref) + (pl.dy || 0);
    for (let y = Math.ceil(b.y0); y <= b.y1; y++) {
      const xs = []; for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; if ((a[1] > y) !== (c[1] > y)) xs.push(a[0] + (c[0] - a[0]) * (y - a[1]) / (c[1] - a[1])); }
      if (xs.length < 2) continue; const w = Math.max(...xs) - Math.min(...xs), k = pl.on.startsWith('arm') || pl.on.startsWith('leg') ? Math.round(pl.y - y) : Math.round(Y0 + y - pl.y);
      G.w.set(k, (G.w.get(k) || 0) + w); if (pl.on.startsWith('pant')) { const m = G.leg[pl.on], e = m.get(k) || { w: 0 }; e.w += w; e[p.id] = [Math.min(...xs), Math.max(...xs)]; m.set(k, e); }
    }
  }
  const widthAt = (G, k, spread = 5) => { let m = 0; for (let i = -spread; i <= spread; i++) m = Math.max(m, G.w.get(Math.round(k) + i) || 0); return m; };
  const cache = new Map(), torso = (G, Y, extra = 0) => {
    const kY = Math.round(Y / 2) * 2, ck = G.gap + '|' + kY + '|' + extra + '|' + (G.id ??= Math.random()); if (cache.has(ck)) return cache.get(ck);
    const hp = perimeter(F.torsoHull), d = Math.max(G.gap, (widthAt(G, kY) - hp) / (2 * Math.PI)) + extra, c = curve(F.torsoHull, d); cache.set(ck, c); return c;
  };
  const between = (G, Y, s) => { const a = Math.floor(Y / 2) * 2, f = (Y - a) / 2, A = torso(G, a), B = torso(G, a + 2), p = A.at(s * A.P / 1), q = B.at(s * B.P / 1); return [lerp(p[0], q[0], f), lerp(p[1], q[1], f)]; };
  // `wrap` pulls narrower (stretch) cloth all the way round; `over` starts outside the garment it closes on
  const worn = y => { let w = 0; for (const [k, g] of Object.entries(groups)) if (k.startsWith('torso|') && !k.includes('belt')) w = Math.max(w, widthAt(g, y)); return w; };
  const torsoPt = (G, pl, x, y) => {
    const Y = H(pl.ref) + (pl.dy || 0) + y - pl.y, a = Math.floor(Y / 2) * 2, f = (Y - a) / 2, more = pl.over ? (G.over ??= Math.max(0, (worn(a) - perimeter(F.torsoHull)) / (2 * Math.PI) - G.gap) + 3) : pl.lift || 0, A = torso(G, a, more), B = torso(G, a + 2, more), s = C => pl.wrap ? Math.max(1, C.P / (widthAt(G, Y) || C.P)) : 1, p = A.at(pl.at * A.P + (x - pl.x) * s(A)), q = B.at(pl.at * B.P + (x - pl.x) * s(B)); return [lerp(p[0], q[0], f), Y, lerp(p[1], q[1], f)]; };
  void between;
  // a front whose lapel is already turned back over the roll line pl.fold = [from, to, side]
  const turnedPt = (G, pl, up, most) => { const [A, B, sg] = pl.fold, L = Math.hypot(B[0] - A[0], B[1] - A[1]), nx = (B[1] - A[1]) / L, ny = -(B[0] - A[0]) / L, l0 = pl.lift || 0; return (x, y) => { const s = ((x - A[0]) * nx + (y - A[1]) * ny) * sg; return s <= 0 ? torsoPt(G, pl, x, y) : torsoPt(G, { ...pl, lift: l0 + Math.min(most, s * up) }, x - 2 * s * nx * sg, y - 2 * s * ny * sg); }; };

  const tube = (A, dir, c, R, x, t) => { const r = cross(mul(c, -1), mul(dir, -1)), a = x / R; return add(add(A, mul(dir, t)), add(mul(c, Math.cos(a) * R), mul(r, Math.sin(a) * R))); };
  mesh.parts.forEach((m, pi) => {
    if (!m.n) return; const p = g.pieces[pi], pl = p.place || { on: 'flat', x: 0, y: 0 }, G = groups[(pl.on.startsWith('pant') ? 'torso' : pl.on) + '|' + (pl.group ?? p.layer ?? 0)], gap = layerGap({ place: pl, layer: p.layer });
    let fn;
    if (pl.on === 'torso' && pl.fold) { // a lapel starts already turned back over its roll line
      fn = turnedPt(G, pl, 0.7, 1.4);
    } else if (pl.on === 'collar') { // tailored collar: over the fronts it lies where it was drawn, behind it stands round the neck and falls over
      const S = pl.front.map(id => g.pieces.find(q => q.id === id)), GF = S.map(q => groups['torso|' + (q.place.group ?? q.layer ?? 0)]), on = S.map((q, i) => turnedPt(GF[i], { ...q.place, lift: 0.6 }, 0.8, 2)), J = F.j('neck'), Y0 = H(pl.ref) + (pl.dy || 0), R0 = pl.width / (2 * Math.PI) + pl.gap, neck = F.ring(Y0 - 0.5, Y0 + 4, F.body.trunk(), 0.2).filter(q => Math.abs(q[0]) < 9), zb = Math.min(...neck.map(q => q[1])), zc = zb + R0 * 1.02 - pl.gap - 1.6;
      fn = (x, y) => { const s = x > 0 ? 1 : 0, ax = -Math.abs(x), qx = pl.E[0] + pl.d[0] * ax + pl.p[0] * y, qy = pl.E[1] + pl.d[1] * ax + pl.p[1] * y, k = smooth((ax - pl.nk + 9) / 10), a = on[s](s ? -qx : qx, qy); if (k <= 0) return a;
        const h = y > pl.stand ? 2 * pl.stand - y : y, R = R0 + (y > pl.stand ? Math.min(1.8, (y - pl.stand) * 0.8) : 0), t = x / R0 + Math.PI, b = [J[0] + Math.sin(t) * R, Y0 + h * 0.97 + Math.cos(t) * R * pl.slope, zc + Math.cos(t) * R * 1.02 + h * 0.2]; return a.map((v, c) => lerp(v, b[c], k)); };
    } else if (pl.on === 'torso') fn = (x, y) => torsoPt(G, pl, x, y);
    else if (pl.on === 'cone') { // flared panel cut from a ring: pl.cx, pl.cy centre of the ring, pl.r inner radius, pl.span total angle of all panels
      const c0 = curve(F.torsoHull, gap), Y0 = H(pl.ref) + (pl.dy || 0), k = pl.span / (2 * Math.PI), sn = Math.min(k, 0.4), cs = Math.sqrt(1 - sn * sn), flutes = Math.max(4, Math.round(2 + k * 8));
      fn = (x, y) => {
        const dx = x - pl.cx, dy = pl.cy - y, r = Math.hypot(dx, dy), a = Math.atan2(dx, dy), u = pl.at + a / pl.span, q = c0.at(u * c0.P), e = 0.004 * c0.P, f0 = c0.at(u * c0.P - e), f1 = c0.at(u * c0.P + e), t = norm([f1[0] - f0[0], 0, f1[1] - f0[1]]), n = [t[2], 0, -t[0]], sg = n[0] * q[0] + n[2] * q[1] > 0 ? 1 : -1;
        // cloth wider than the cone it hangs from falls in flutes
        const C = c0.P + 2 * Math.PI * (r - pl.r) * sn, rho = Math.max(1, r * pl.span / C), A = r > pl.r ? C / (Math.PI * flutes) * Math.sqrt(rho * rho - 1) * 0.7 : 0, o = ((r - pl.r) * sn + A * (1 + Math.cos(u * flutes * 2 * Math.PI)) * Math.min(1, (r - pl.r) / 8)) * sg;
        return [q[0] + n[0] * o, Y0 - (r - pl.r) * cs, q[1] + n[2] * o];
      };
    } else if (pl.on === 'sheet') { // cut in one with the sleeves: lies flat in front of or behind the outstretched arms
      const X = F.torsoHull.map(q => q[0]), Z = F.torsoHull.map(q => q[1]), cw = Math.max(...X), z0 = Math.min(...Z), z1 = Math.max(...Z), sh = F.j('shoulderL'), wr = F.j('wristL'), back = pl.side === 'back' ? -1 : 1, Y0 = H(pl.ref) + (pl.dy || 0);
      fn = (x, y) => { const a = Math.abs(x), s = smooth((a - cw + 2) / 14), az = lerp(sh[2], wr[2], clamp((a - sh[0]) / (wr[0] - sh[0]), 0, 1)), mid = lerp((z0 + z1) / 2, az, s), half = lerp((z1 - z0) / 2, 7, s) + gap; return [x * back, Y0 + y - pl.y, mid + half * back]; };
    } else if (pl.on.startsWith('arm')) {
      const s = pl.on.at(-1), A = F.j('shoulder' + s), B = F.j('wrist' + s), dir = norm(sub(B, A)), sg = s === 'L' ? 1 : -1;
      const c = norm(cross([0, 0, sg], dir)), cc = c[1] < 0 ? mul(c, -1) : c, w = F.body.armW[s], r = F.limb('shoulder' + s, 'wrist' + s, w);
      fn = (x, y) => { const t = pl.y - y - (pl.up ?? 4), R = Math.max(r(clamp(t, 3, 60)) + gap, widthAt(G, pl.y - y, 2) / (2 * Math.PI)); return tube(A, dir, cc, R, x - pl.x + (pl.at || 0) * 2 * Math.PI * R, t); };
    } else if (pl.on.startsWith('leg') || pl.on.startsWith('pant')) {
      const s = pl.on.at(-1), sg = s === 'L' ? 1 : -1, hip = F.j('hip' + s), ank = F.j('ankle' + s), Y0 = H(pl.ref) + (pl.dy || 0), r = F.limb('hip' + s, 'ankle' + s, F.body.legW[s]), l = len(sub(ank, hip)), back = pl.side === 'back';
      const axis = Y => { const t = (hip[1] - Y) / (hip[1] - ank[1]); return [lerp(hip[0], ank[0], t), lerp(hip[2], ank[2], t)]; };
      const m2 = G.leg?.[pl.on];
      const legPt = (x, Y) => {
        const e = m2?.get(Math.round(Y)) || nearest(m2, Y), q = axis(Y), rr = r(clamp((hip[1] - Y) / (hip[1] - ank[1]) * l, 8, l)), R = Math.max(rr + gap, (e ? e.w : 0) / (2 * Math.PI)); let xm = pl.x; if (e && e[p.id]) xm = (e[p.id][0] + e[p.id][1]) / 2;
        const a = (x - xm) / R * (pl.wrap && e ? Math.max(1, 2 * Math.PI * R / e.w) : 1) + (back ? Math.PI : 0); return [q[0] + Math.sin(a) * R, Y, q[1] + Math.cos(a) * R];
      };
      if (pl.on.startsWith('leg')) fn = (x, y) => { const Y = Y0 + y - pl.y, q = axis(Y), R = Math.max(r(clamp((hip[1] - Y) / (hip[1] - ank[1]) * l, 8, l)) + gap, widthAt(G, Y, 2) / (2 * Math.PI)); const a = (x - pl.x) / R + pl.at * 2 * Math.PI; return [q[0] + Math.sin(a) * R, Y, q[1] + Math.cos(a) * R]; };
      else { const yc = pl.crotch; void sg; fn = (x, y) => { const Y = Y0 + y - pl.y, k = smooth((yc + 7 - y) / 9), A = torsoPt(G, pl, x, y), B = legPt(x, Y); return [lerp(A[0], B[0], k), Y, lerp(A[2], B[2], k)]; }; }
    } else if (pl.on === 'neck' || pl.on === 'head') {
      const J = F.j('neck'), top = F.j('head'), axis = norm(sub(top, J)), Y0 = pl.ref ? H(pl.ref) + (pl.dy || 0) : F.hps;
      const u = norm([0, 1, pl.tilt ?? 0.18]), w = widthAt(G, Y0, 60) || 40; void axis;
      fn = (x, y) => { const h = y - pl.y, R0 = (pl.width || w) / (2 * Math.PI) + (pl.gap || 0), R = R0 + (pl.flare || 0) * h, a = (x - pl.x) / R0 + pl.at * 2 * Math.PI; const c = [J[0], Y0, J[2] + (pl.dz || 0)]; return [c[0] + Math.sin(a) * R, Y0 + h * u[1] * (pl.down ? -1 : 1) + Math.cos(a) * R * (pl.slope ?? -0.28), c[2] + Math.cos(a) * R * 1.02 + h * u[2]]; };
    } else { const o = pl.o || [0, F.waist, 30], r = pl.r || [1, 0, 0], u = pl.u || [0, 1, 0], n = cross(r, u); fn = (x, y) => { const dx = x - pl.x, dy = y - pl.y, b = (pl.bend || 0) * dx * dx; return add(add(typeof o === 'function' ? o(F) : resolve(o), add(mul(r, dx), mul(u, dy))), mul(n, -b)); }; }
    function resolve(o) { return [o[0], typeof o[1] === 'string' ? H(o[1]) + (pl.dy || 0) : o[1], o[2]]; }
    for (let i = 0; i < m.n; i++) { const q = fn(m.xy[2 * i], m.xy[2 * i + 1]), o = (m.v0 + i) * 3; out[o] = q[0] / 100; out[o + 1] = q[1] / 100; out[o + 2] = q[2] / 100; }
  });
  return out;
}
function nearest(m, Y) { let b = null, d = 9; if (m) for (const [k, e] of m) if (Math.abs(k - Y) < d) { d = Math.abs(k - Y); b = e; } return b; }
