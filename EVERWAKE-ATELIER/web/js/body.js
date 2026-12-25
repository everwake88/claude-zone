// The avatar: an adult body built to exact tape measurements, then posed.
// All lengths are metres, y is up, the body faces +z. Works in the browser and in Node.

const TYPES = { Float32Array, Uint32Array, Uint16Array, Int16Array, Uint8Array };
export const POSES = ['fitting', 'stand', 'relaxed', 'tpose', 'hips', 'stride', 'sit', 'up'];
// what the avatar can do over and over: pictures in one round at 30 a second, and whether it is a gait (needs a run-up before it repeats evenly)
export const MOVES = { walk: { frames: 36, gait: true }, jog: { frames: 22, gait: true }, reach: { frames: 96 }, twist: { frames: 96 }, squat: { frames: 96 } };
export const MEASURES = ['height', 'chest', 'waist', 'hips', 'neck', 'shoulder', 'arm', 'bicep', 'wrist', 'thigh', 'calf', 'inseam'];

export async function inflate(buf) {
  const s = new Blob([buf]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export function parseBody(raw) {
  const len = new DataView(raw.buffer, raw.byteOffset, 4).getUint32(0, true);
  const meta = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + len)));
  const data = raw.slice(4 + len), a = {};
  for (const d of meta.arrays) a[d.name] = new TYPES[d.type](data.buffer, d.offset, d.length);
  const N = meta.vertices + meta.joints.length, shapes = {};
  for (const k in meta.scales) {
    const q = a['t:' + k], f = new Float32Array(N * 3), s = meta.scales[k];
    for (let c = 0; c < 3; c++) { let p = 0; for (let i = 0; i < N; i++) { p = (p + q[c * N + i]) << 16 >> 16; f[i * 3 + c] = p * s; } }
    shapes[k] = f;
  }
  const quads = a.quads, tris = new Uint32Array(quads.length / 4 * 6);
  for (let i = 0, t = 0; i < quads.length; i += 4) {
    const [q0, q1, q2, q3] = quads.subarray(i, i + 4);
    tris[t++] = q0; tris[t++] = q1; tris[t++] = q2; tris[t++] = q0; tris[t++] = q2; tris[t++] = q3;
  }
  return { nv: meta.vertices, N, joints: meta.joints, bones: meta.bones, base: a.base, shapes, quads, tris, skinIndex: a.skinIndex, skinWeight: a.skinWeight };
}

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// perimeter and outline of the convex hull: a tape measure bridges hollows exactly like this
export function hull2d(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const half = arr => { const h = []; for (const q of arr) { while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (q[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (q[0] - h.at(-2)[0]) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
  return half(p).concat(half(p.reverse()));
}
export const perimeter = h => h.reduce((s, p, i) => { const q = h[(i + 1) % h.length]; return s + Math.hypot(p[0] - q[0], p[1] - q[1]); }, 0);

// weights of the nine muscle/weight corner shapes
function corner(v) { return v < 0.5 ? { min: 1 - v * 2, average: v * 2, max: 0 } : { min: 0, average: 2 - v * 2, max: v * 2 - 1 }; }

export class Body {
  constructor(data) {
    this.d = data;
    const { nv, skinIndex: I, skinWeight: W, bones } = data;
    const g = { torso: ['pelvis', 'spine', 'ribs', 'chest'], neck: ['neck'], head: ['head'] };
    this.w = {};
    for (const b of bones) this.w[b] = new Float32Array(nv);
    for (let v = 0; v < nv; v++) for (let k = 0; k < 4; k++) this.w[bones[I[v * 4 + k]]][v] += W[v * 4 + k] / 255;
    const sum = l => { const o = new Float32Array(nv); for (const b of l) for (let v = 0; v < nv; v++) o[v] += this.w[b][v]; return o; };
    this.torsoW = sum(g.torso);
    this.armW = { L: sum(['uarmL', 'larmL', 'handL']), R: sum(['uarmR', 'larmR', 'handR']) };
    this.legW = { L: sum(['ulegL', 'llegL', 'footL']), R: sum(['ulegR', 'llegR', 'footR']) };
    // neighbours, for smoothing
    const nb = Array.from({ length: nv }, () => new Set());
    const q = data.quads;
    for (let i = 0; i < q.length; i += 4) for (let k = 0; k < 4; k++) { nb[q[i + k]].add(q[i + (k + 1) % 4]); nb[q[i + (k + 1) % 4]].add(q[i + k]); }
    this.nb = nb.map(s => [...s]);
  }

  joint(name, p = this.rest) { const i = (this.d.nv + this.d.joints.indexOf(name)) * 3; return [p[i], p[i + 1], p[i + 2]]; }

  // spec: { gender, height, chest, waist, hips, neck, shoulder, arm, bicep, thigh, calf, inseam (cm), muscle 0-1, cup 0-1, maternity 0-1 }
  build(spec) {
    const { d } = this, { base, shapes } = d, n = d.N * 3, g = spec.gender === 'male' ? 'male' : 'female';
    this.spec = spec; this.lockY = null;
    const muscle = clamp(spec.muscle ?? 0.5, 0, 1);
    const shape = (weight, tall) => {
      const p = new Float32Array(base);
      const put = (k, w) => { if (w) { const s = shapes[k]; for (let i = 0; i < n; i++) p[i] += s[i] * w; } };
      put(g, 1);
      const m = corner(muscle), w = corner(weight);
      for (const a in m) for (const b in w) put(`${g}-${a}-${b}`, m[a] * w[b]);
      put(`${g}-height-${tall < 0 ? 'min' : 'max'}`, Math.abs(tall));
      put(`${g}-ideal`, spec.ideal ?? 0.5);
      if (g === 'female') { const c = spec.cup ?? 0.45; if (c < 0.5) put('cup-min', 1 - c * 2); else put('cup-max', c * 2 - 1); if (spec.maternity) put('maternity', spec.maternity); }
      return p;
    };
    // pick the natural weight for these girths, then trim to the tape
    const target = (spec.chest + spec.waist + spec.hips) / spec.height;
    let lo = 0, hi = 1, p;
    for (let k = 0; k < 7; k++) {
      const w = (lo + hi) / 2; p = shape(w, 0); this.rest = p;
      const m = this.measure(p);
      if ((m.chest + m.waist + m.hips) / m.height < target) lo = w; else hi = w;
    }
    this.smoothTorso(p);
    this.softenFlank(p);
    this.fit(p, spec);
    this.fillThighs(p); // then back to the tape, so the thigh keeps its girth
    this.fit(p, spec);
    this.rest = p;
    this.restMeasures = this.measure(p);
    return this;
  }

  smoothTorso(p) {
    const { nv } = this.d, mask = new Float32Array(nv);
    for (const s of ['L', 'R']) {
      const b = this.joint('bust' + s, p); let best = -1, z = -9;
      for (let v = 0; v < nv; v++) if (Math.hypot(p[v * 3] - b[0], p[v * 3 + 1] - b[1]) < 0.035 && p[v * 3 + 2] > z) { z = p[v * 3 + 2]; best = v; }
      if (best < 0) continue;
      const c = [p[best * 3], p[best * 3 + 1], p[best * 3 + 2]];
      for (let v = 0; v < nv; v++) mask[v] = Math.max(mask[v], smooth(1.7 - Math.hypot(p[v * 3] - c[0], p[v * 3 + 1] - c[1], p[v * 3 + 2] - c[2]) / 0.032));
    }
    const hy = this.joint('hipL', p)[1];
    for (let v = 0; v < nv; v++) if (this.torsoW[v] + this.legW.L[v] + this.legW.R[v] > 0.9) {
      const r = Math.hypot(p[v * 3] / 0.06, (p[v * 3 + 1] - (hy - 0.055)) / 0.08);
      mask[v] = Math.max(mask[v], smooth(1.5 - r));
    }
    const list = []; for (let v = 0; v < nv; v++) if (mask[v] > 0) list.push(v);
    const q = p.slice(0, nv * 3);
    for (let it = 0; it < 160; it++) {
      for (const v of list) {
        const a = this.nb[v]; let x = 0, y = 0, z = 0;
        for (const u of a) { x += q[u * 3]; y += q[u * 3 + 1]; z += q[u * 3 + 2]; }
        const m = Math.min(1, mask[v]) ** (1 + it / 40) * 0.9;
        q[v * 3] = lerp(q[v * 3], x / a.length, m); q[v * 3 + 1] = lerp(q[v * 3 + 1], y / a.length, m); q[v * 3 + 2] = lerp(q[v * 3 + 2], z / a.length, m);
      }
    }
    p.set(q);
  }

  // Smoothing the crotch also eats into the top of the inner thighs. Real thighs are fullest there
  // and part slowly further down, so the inner half of each leg is moved back to that line.
  fillThighs(p) {
    this.lockY = null;
    const { nv } = this.d, c = this.landmarks(p).crotch, step = 0.005, n = 40, cut = [];
    for (let k = 0; k <= n; k++) { let m = 9; for (const q of this.slice(p, c - 0.002 - k * step)) m = Math.min(m, Math.abs(q[0])); cut.push(m); }
    const want = h => (0.005 + 0.15 * h + 0.7 * h * h) / 2; // half the gap, h metres under the crotch
    let d = cut.map((m, k) => m > 1 ? 0 : Math.max(0, m - want(k * step)) * smooth((0.17 - k * step) / 0.06));
    for (let it = 0; it < 6; it++) d = d.map((v, k) => k && k < n ? (d[k - 1] + 2 * v + d[k + 1]) / 4 : v);
    const xa = Math.abs(this.joint('hipL', p)[0]), at = (a, f) => { const i = clamp(Math.floor(f), 0, n - 1); return lerp(a[i], a[i + 1], clamp(f - i, 0, 1)); }, near = [];
    for (let v = 0; v < nv; v++) {
      const h = c - p[v * 3 + 1], x = Math.abs(p[v * 3]); if (h < -0.03 || h > n * step || x > xa || this.armW.L[v] + this.armW.R[v] > 0.1) continue;
      const f = Math.max(0, h - 0.002) / step, xi = Math.min(at(cut, f), xa * 0.8), w = smooth((xa - x) / (xa - xi)) * smooth(x / Math.max(0.004, xi * 0.7)) * smooth((h + 0.03) / 0.03);
      p[v * 3] = Math.sign(p[v * 3]) * Math.max(Math.min(x, 0.002), x - at(d, f) * w); if (w > 0.02 && h > -0.02) near.push([v, Math.min(1, w * 1.2) * smooth((0.19 - h) / 0.05)]);
    }
    for (let it = 0; it < 4; it++) for (const [v, w] of near) for (let k = 1; k < 3; k++) { let a = 0; for (const u of this.nb[v]) a += p[u * 3 + k]; p[v * 3 + k] = lerp(p[v * 3 + k], a / this.nb[v].length, w * 0.35); }
  }

  // evens out the hip-bone ridge that slim shapes show between waist and hip
  softenFlank(p) {
    const { waist, hips } = this.landmarks(p), { nv } = this.d, w = new Float32Array(nv), list = [];
    for (let v = 0; v < nv; v++) {
      const f = (p[v * 3 + 1] - hips) / (waist - hips);
      w[v] = this.torsoW[v] * smooth((f + 0.1) / 0.35) * smooth((1.35 - f) / 0.35) * smooth((Math.abs(p[v * 3]) - 0.045) / 0.04) * 0.6;
      if (w[v] > 0.01) list.push(v);
    }
    for (let it = 0; it < 14; it++) for (const v of list) for (let c = 0; c < 3; c++) { let a = 0; for (const u of this.nb[v]) a += p[u * 3 + c]; p[v * 3 + c] = lerp(p[v * 3 + c], a / this.nb[v].length, w[v]); }
  }

  // outline of a body region at height y (metres), as [x, z] points
  slice(p, y, weight, min = 0.5, pick) {
    const { tris } = this.d, out = [];
    for (let t = 0; t < tris.length; t += 3) {
      const v = [tris[t], tris[t + 1], tris[t + 2]];
      if (weight && (weight[v[0]] + weight[v[1]] + weight[v[2]]) / 3 < min) continue;
      const ys = v.map(i => p[i * 3 + 1] - y);
      if ((ys[0] > 0) === (ys[1] > 0) && (ys[1] > 0) === (ys[2] > 0)) continue;
      for (let k = 0; k < 3; k++) {
        const a = k, b = (k + 1) % 3;
        if ((ys[a] > 0) !== (ys[b] > 0)) {
          const f = ys[a] / (ys[a] - ys[b]);
          const q = [lerp(p[v[a] * 3], p[v[b] * 3], f), lerp(p[v[a] * 3 + 2], p[v[b] * 3 + 2], f)];
          if (!pick || pick(q)) out.push(q);
        }
      }
    }
    return out;
  }

  // girth around a limb, cutting square to the bone from a to b at fraction f
  limbGirth(p, weight, a, b, f) {
    const { tris } = this.d, o = [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)], n = norm(sub(b, a));
    const u = norm(cross(n, Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), w = cross(n, u), out = [];
    const pos = i => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
    for (let t = 0; t < tris.length; t += 3) {
      const v = [tris[t], tris[t + 1], tris[t + 2]];
      if ((weight[v[0]] + weight[v[1]] + weight[v[2]]) / 3 < 0.5) continue;
      const q = v.map(i => sub(pos(i), o)), h = q.map(x => dot(x, n));
      if ((h[0] > 0) === (h[1] > 0) && (h[1] > 0) === (h[2] > 0)) continue;
      for (let k = 0; k < 3; k++) { const i = k, j = (k + 1) % 3; if ((h[i] > 0) !== (h[j] > 0)) { const s = h[i] / (h[i] - h[j]); const r = [0, 1, 2].map(c => lerp(q[i][c], q[j][c], s)); if (len(r) < 0.25) out.push([dot(r, u), dot(r, w)]); } }
    }
    return perimeter(hull2d(out));
  }

  // where the tape goes, in metres
  landmarks(p = this.rest) {
    const J = n => this.joint(n, p), { nv } = this.d, L = {};
    let floor = 9, top = -9;
    for (let v = 0; v < nv; v++) { floor = Math.min(floor, p[v * 3 + 1]); top = Math.max(top, p[v * 3 + 1]); }
    L.floor = floor; L.top = top;
    L.bust = (J('bustL')[1] + J('bustR')[1]) / 2;
    const hip = (J('hipL')[1] + J('hipR')[1]) / 2;
    const g = y => perimeter(hull2d(this.slice(p, y, this.trunkW ??= this.trunk(), 0.5)));
    L.girthAt = g;
    if (this.lockY) { Object.assign(L, this.lockY); L.crotch = this.crotchY(p, floor, top); return this.points(p, L); }
    L.crotch = this.crotchY(p, floor, top);
    L.waist = lerp(L.crotch, J('neck')[1], this.spec?.gender === 'male' ? 0.42 : 0.455);
    let best;
    best = 0; L.hips = hip;
    for (let k = 0; k <= 8; k++) { const y = hip + lerp(-0.055, 0.06, k / 8), c = g(y); if (c > best) { best = c; L.hips = y; } }
    return this.points(p, L);
  }

  // the lowest point between the legs on the centre line of the body
  crotchY(p, floor, top) {
    const { tris } = this.d, min = floor + (top - floor) * 0.3, lw = v => this.legW.L[v] + this.legW.R[v]; let c = 9;
    for (let t = 0; t < tris.length; t += 3) for (let k = 0; k < 3; k++) {
      const a = tris[t + k], b = tris[t + (k + 1) % 3], xa = p[a * 3], xb = p[b * 3]; if ((xa > 0) === (xb > 0) && Math.abs(xa) > 1e-5) continue;
      const f = Math.abs(xa) <= 1e-5 ? 0 : xa / (xa - xb), y = lerp(p[a * 3 + 1], p[b * 3 + 1], f); if (y > min && y < c && lerp(lw(a), lw(b), f) < 0.9) c = y;
    }
    return c;
  }

  points(p, L) {
    const J = n => this.joint(n, p), { nv } = this.d;
    // nape and front neck
    const nk = J('neck'); L.neckY = nk[1];
    let bz = 9, fz = -9; for (const q of this.slice(p, nk[1] + 0.01, this.w.neck, 0.2)) { if (Math.abs(q[0]) < 0.03) { bz = Math.min(bz, q[1]); fz = Math.max(fz, q[1]); } }
    L.nape = [0, nk[1] + 0.01, bz]; L.throat = [0, nk[1] - 0.02, fz];
    // shoulder points: the highest skin over the shoulder joint
    for (const s of ['L', 'R']) {
      const j = J('shoulder' + s); let y = -9, z = 0;
      for (let v = 0; v < nv; v++) if (Math.hypot(p[v * 3] - j[0], p[v * 3 + 2] - j[2]) < 0.022 && p[v * 3 + 1] > y && p[v * 3 + 1] < j[1] + 0.12) { y = p[v * 3 + 1]; z = p[v * 3 + 2]; }
      L['shoulder' + s] = [j[0] + (s === 'L' ? 0.012 : -0.012), y, z];
    }
    return L;
  }

  trunk() { const { nv } = this.d, t = new Float32Array(nv); for (let v = 0; v < nv; v++) t[v] = 1 - this.armW.L[v] - this.armW.R[v]; return t; }

  // everything a pattern draft needs: measurements plus the girth at any height (cm)
  drafting() { const L = this.landmarks(), c = new Map(); return { ...this.restMeasures, gender: this.spec.gender, girthAt: h => { const k = Math.round(h * 2); if (!c.has(k)) c.set(k, L.girthAt(k / 200 + (L.floor || 0)) * 100); return c.get(k); } }; }
  measure(p = this.rest) {
    const J = n => this.joint(n, p), L = this.landmarks(p), cm = v => Math.round(v * 1000) / 10, m = {};
    const avg = f => (f('L') + f('R')) / 2;
    m.height = cm(L.top - L.floor);
    m.chest = cm(L.girthAt(L.bust)); m.waist = cm(L.girthAt(L.waist)); m.hips = cm(L.girthAt(L.hips));
    m.neck = cm(perimeter(hull2d(this.slice(p, lerp(J('neck')[1], J('head')[1], 0.2), null, 0, q => Math.abs(q[0]) < 0.11))));
    m.shoulder = cm(len(sub(L.shoulderL, L.nape)) + len(sub(L.shoulderR, L.nape)));
    m.arm = cm(avg(s => len(sub(L['shoulder' + s], J('elbow' + s))) + len(sub(J('elbow' + s), J('wrist' + s)))));
    m.bicep = cm(avg(s => this.limbGirth(p, this.armW[s], J('shoulder' + s), J('elbow' + s), 0.5)));
    m.wrist = cm(avg(s => this.limbGirth(p, this.armW[s], J('elbow' + s), J('wrist' + s), 0.96)));
    m.thigh = cm(avg(s => this.limbGirth(p, this.legW[s], J('hip' + s), J('knee' + s), 0.3)));
    m.calf = cm(avg(s => this.limbGirth(p, this.legW[s], J('knee' + s), J('ankle' + s), 0.3)));
    m.inseam = cm(L.crotch - L.floor);
    m.backLength = cm(L.nape[1] - L.waist); m.waistHeight = cm(L.waist - L.floor); m.hipHeight = cm(L.hips - L.floor);
    return m;
  }

  // reshape p so the tape reads the requested numbers
  fit(p, spec) {
    const { nv, N, joints } = this.d, J = n => this.joint(n, p);
    const scaleAll = s => { for (let i = 0; i < N * 3; i++) p[i] *= s; };
    // overall height and the split between leg and torso
    let L = this.landmarks(p); const fl = L.floor;
    for (let i = 0; i < N; i++) p[i * 3 + 1] -= fl;
    scaleAll(spec.height / 100 / (L.top - fl));
    if (spec.inseam) {
      L = this.landmarks(p);
      const c = L.crotch, H = spec.height / 100, t = clamp(spec.inseam / 100, c * 0.88, c * 1.12), a = t / c, b = (H - t) / (H - c);
      const foot = J('ankleL')[1];
      for (let i = 0; i < N; i++) { const y = p[i * 3 + 1]; p[i * 3 + 1] = y < foot ? y : y < c ? lerp(foot, t, (y - foot) / (c - foot)) : t + (y - c) * b; }
    }
    // girth control points up the torso
    const k = { neck: 1, chest: 1, waist: 1, hips: 1 }, orig = p.slice();
    L = this.landmarks(p);
    this.lockY = { waist: L.waist, hips: L.hips, bust: L.bust };
    const ys = [[L.crotch - 0.1, 'hips'], [L.hips, 'hips'], [L.waist, 'waist'], [L.bust, 'chest'], [J('chest')[1], 'chest'], [J('neck')[1] - 0.015, 'neck'], [J('head')[1] + 0.02, 'neck'], [J('head')[1] + 0.06, null], [3, null]];
    const cy = [J('pelvis'), J('spine'), J('ribs'), J('chest'), J('neck'), J('head')].map(q => [q[1], q[2]]);
    const cz = y => { if (y <= cy[0][0]) return cy[0][1]; for (let i = 1; i < cy.length; i++) if (y < cy[i][0]) return lerp(cy[i - 1][1], cy[i][1], (y - cy[i - 1][0]) / (cy[i][0] - cy[i - 1][0])); return cy.at(-1)[1]; };
    const sc = y => { const v = i => ys[i][1] ? k[ys[i][1]] : 1; if (y <= ys[0][0]) return v(0); for (let i = 1; i < ys.length; i++) if (y < ys[i][0]) return lerp(v(i - 1), v(i), smooth((y - ys[i - 1][0]) / (ys[i][0] - ys[i - 1][0]))); return 1; };
    const limb = { bicep: 1, wrist: 1, thigh: 1, calf: 1, shoulder: 0, arm: 1 };
    const JO = n => this.joint(n, orig);
    const apply = () => {
      const jd = {};
      for (const s of ['L', 'R']) {
        const sg = s === 'L' ? 1 : -1, sh = JO('shoulder' + s), hp = JO('hip' + s);
        const f = sc(L.bust) ** 0.35; // broad chests carry slightly broader shoulders
        jd['arm' + s] = [sg * limb.shoulder + sh[0] * (f - 1), 0, (sh[2] - cz(sh[1])) * (sc(L.bust) - 1) * 0.5];
        jd['leg' + s] = [hp[0] * (k.hips - 1) * 0.8, 0, (hp[2] - cz(hp[1])) * (k.hips - 1)];
      }
      const move = (i, ta, tl, tt, hw) => {
        const o = [orig[i * 3], orig[i * 3 + 1], orig[i * 3 + 2]]; let dx = 0, dy = 0, dz = 0;
        if (tt > 0) { const s = (sc(o[1]) - 1) * (1 - hw); dx += tt * o[0] * s; dz += tt * (o[2] - cz(o[1])) * s; }
        for (const s of ['L', 'R']) {
          if (ta[s] > 0) {
            const a = JO('shoulder' + s), e = JO('elbow' + s), w = JO('wrist' + s);
            const d1 = norm(sub(e, a)), l1 = len(sub(e, a)), t1 = dot(sub(o, a), d1), d2 = norm(sub(w, e)), l2 = len(sub(w, e)), t2 = dot(sub(o, e), d2);
            const up = t1 < l1, c = up ? add(a, mul(d1, t1)) : add(e, mul(d2, t2)), f = up ? clamp(t1 / l1, 0, 1) : 0, h = up ? 0 : clamp(t2 / l2, 0, 1);
            const r = up ? lerp(1 + (limb.bicep - 1) * 0.4, limb.bicep, smooth(f / 0.35)) : t2 > l2 ? 1 : lerp(limb.bicep, limb.wrist, smooth(h));
            const ax = (limb.arm - 1) * (up ? Math.max(0, t1) : l1), ax2 = up ? 0 : (limb.arm - 1) * Math.min(t2, l2);
            const j = jd['arm' + s];
            dx += ta[s] * (j[0] + (o[0] - c[0]) * (r - 1) + d1[0] * ax + d2[0] * ax2);
            dy += ta[s] * (j[1] + (o[1] - c[1]) * (r - 1) + d1[1] * ax + d2[1] * ax2);
            dz += ta[s] * (j[2] + (o[2] - c[2]) * (r - 1) + d1[2] * ax + d2[2] * ax2);
          }
          if (tl[s] > 0) {
            const a = JO('hip' + s), kn = JO('knee' + s), an = JO('ankle' + s), up = o[1] > kn[1];
            const f = up ? (o[1] - kn[1]) / (a[1] - kn[1]) : (o[1] - an[1]) / (kn[1] - an[1]);
            const c = up ? [lerp(kn[0], a[0], f), 0, lerp(kn[2], a[2], f)] : [lerp(an[0], kn[0], f), 0, lerp(an[2], kn[2], f)];
            const kn1 = (limb.thigh + limb.calf) / 2;
            const r = up ? (f > 0.7 ? lerp(limb.thigh, (limb.thigh + k.hips) / 2, smooth((f - 0.7) / 0.3)) : lerp(kn1, limb.thigh, smooth(f / 0.55))) : o[1] < an[1] ? 1 : f > 0.7 ? lerp(limb.calf, kn1, smooth((f - 0.7) / 0.3)) : lerp(1, limb.calf, smooth(f / 0.5));
            const j = jd['leg' + s];
            dx += tl[s] * (j[0] + (o[0] - c[0]) * (r - 1)); dz += tl[s] * (j[2] + (o[2] - c[2]) * (r - 1));
          }
        }
        p[i * 3] = o[0] + dx; p[i * 3 + 1] = o[1] + dy; p[i * 3 + 2] = o[2] + dz;
      };
      for (let v = 0; v < nv; v++) move(v, { L: this.armW.L[v], R: this.armW.R[v] }, { L: this.legW.L[v], R: this.legW.R[v] }, Math.max(0, 1 - this.armW.L[v] - this.armW.R[v] - this.legW.L[v] - this.legW.R[v]), this.w.head[v]);
      joints.forEach((n, i) => {
        const s = n.at(-1), arm = /^(shoulder|elbow|wrist|tip)/.test(n), leg = /^(hip|knee|ankle|toe)/.test(n);
        move(nv + i, { L: arm && s === 'L' ? 1 : 0, R: arm && s === 'R' ? 1 : 0 }, { L: leg && s === 'L' ? 1 : 0, R: leg && s === 'R' ? 1 : 0 }, arm || leg ? 0 : 1, n.startsWith('head') ? 1 : 0);
      });
    };
    for (let it = 0; it < 7; it++) {
      const m = this.measure(p);
      const adj = (o, key, lo, hi, g = 1) => { if (spec[key]) o[key] = clamp(o[key] * (1 + (spec[key] / m[key] - 1) * g), lo, hi); };
      adj(k, 'hips', 0.7, 1.6); adj(k, 'waist', 0.6, 1.8); adj(k, 'chest', 0.7, 1.6); adj(k, 'neck', 0.7, 1.5);
      adj(limb, 'thigh', 0.7, 1.5); adj(limb, 'calf', 0.7, 1.5); adj(limb, 'bicep', 0.7, 1.6); adj(limb, 'wrist', 0.8, 1.3); adj(limb, 'arm', 0.85, 1.15);
      if (spec.shoulder) limb.shoulder = clamp(limb.shoulder + (spec.shoulder - m.shoulder) / 200, -0.04, 0.05);
      apply();
    }
    let f2 = 9; for (let v = 0; v < nv; v++) f2 = Math.min(f2, p[v * 3 + 1]);
    for (let i = 0; i < N; i++) p[i * 3 + 1] -= f2;
    for (const q in this.lockY) this.lockY[q] -= f2;
  }

  // ---- posing -------------------------------------------------------------
  // t is the phase of a walk (0-1) for pose 'walk'; blend mixes from the fitting pose.
  poseAngles(name, t = 0) {
    const rad = Math.PI / 180, dirs = {};
    // out = degrees away from straight down (sideways), fwd = degrees forward, bend = elbow bend
    const arm = (out, fwd, bend, inn = 0) => ({ out: out * rad, fwd: fwd * rad, bend: bend * rad, inn: inn * rad });
    const leg = (out, fwd, bend) => ({ out: out * rad, fwd: fwd * rad, bend: bend * rad });
    // plant: the feet stay where they are and the hips move, toe: how far the foot points down with the shin
    const P = { armL: arm(46, 0, 6), armR: arm(46, 0, 6), legL: leg(6, 0, 0), legR: leg(6, 0, 0), spineX: 0, spineY: 0, spineZ: 0, pelvisX: 0, pelvisY: 0, pelvisZ: 0, lift: 0, head: 0, nod: 0, plant: 0, toe: 0.55 };
    const both = (a, l) => { P.armL = P.armR = a; if (l) P.legL = P.legR = l; }, round = (1 - Math.cos(t * Math.PI * 2)) / 2; // 0, 1 and back
    if (name === 'stand') both(arm(14, 2, 10, 2), leg(3.5, 0, 0));
    if (name === 'relaxed') { P.armL = arm(13, 4, 18, 4); P.armR = arm(15, -2, 12, 2); P.legL = leg(8, 6, 6); P.legR = leg(0, -1, 0); P.pelvisZ = 3.2 * rad; P.spineZ = -4.5 * rad; P.head = 2 * rad; }
    if (name === 'tpose') both(arm(88, 0, 3));
    if (name === 'up') both(arm(152, 0, 12), leg(4, 0, 0));
    if (name === 'hips') { P.armL = P.armR = arm(42, -14, 88, 78); P.legL = leg(7, 4, 4); P.legR = leg(3, 0, 0); }
    if (name === 'stride') { P.armL = arm(13, -20, 14); P.armR = arm(13, 20, 22); P.legL = leg(2, 21, 5); P.legR = leg(2, -17, 12); P.pelvisY = -5 * rad; P.spineY = 9 * rad; }
    if (name === 'sit') { both(arm(13, 24, 46, 6), leg(9, 84, 86)); P.pelvisX = 4 * rad; P.toe = 0; P.plant = 1; }
    if (name === 'walk' || name === 'jog') {
      const a = t * Math.PI * 2, s = Math.sin(a), c = Math.cos(a), J = name === 'jog';
      const sw = (ph) => { const q = a + ph, up = Math.max(0, Math.cos(q)), dn = Math.max(0, -Math.cos(q)); return J ? leg(1.5, 27 * Math.sin(q) + 11, 20 + 62 * up ** 1.5 + 12 * dn ** 2) : leg(1.2, 21 * Math.sin(q) + 3, 5 + 26 * up ** 1.6 + 6 * dn ** 2); };
      P.legL = sw(0); P.legR = sw(Math.PI);
      if (J) { P.armL = arm(14, -30 * s - 6, 82 - 8 * s, 12); P.armR = arm(14, 30 * s - 6, 82 + 8 * s, 12); P.pelvisX = 5 * rad; P.spineX = 3 * rad; P.pelvisY = -6 * s * rad; P.spineY = 10 * s * rad; P.pelvisZ = 2.4 * c * rad; P.spineZ = -3.4 * c * rad; P.lift = 0.022 * (1 + Math.cos(2 * a + 0.5)); }
      else { P.armL = arm(12, -17 * s + 1, 16 - 6 * s, 2); P.armR = arm(12, 17 * s + 1, 16 + 6 * s, 2); P.pelvisY = -5 * s * rad; P.spineY = 9 * s * rad; P.pelvisZ = 2.6 * c * rad; P.spineZ = -3.6 * c * rad; }
    }
    if (name === 'reach') both(arm(14 + 138 * round, 2, 10 + 2 * round, 2), leg(3.5, 0, 0)); // arms up and down again: does it ride up, does it pull under the arm?
    if (name === 'twist') { const s = Math.sin(t * Math.PI * 2), w = Math.abs(s); P.armL = arm(14 + 10 * w, 2 + 26 * s, 10 + 24 * w, 2 + 10 * w); P.armR = arm(14 + 10 * w, 2 - 26 * s, 10 + 24 * w, 2 + 10 * w); P.legL = P.legR = leg(5, 0, 0); P.pelvisY = 9 * s * rad; P.spineY = 40 * s * rad; }
    if (name === 'squat') { both(arm(14 + 2 * round, 2 + 66 * round, 10 + 8 * round, 2), leg(3.5 + 9 * round, 72 * round, 98 * round)); P.pelvisX = 26 * round * rad; P.spineX = 6 * round * rad; P.toe = 0.55 * (1 - round); P.plant = 1; P.nod = -18 * round * rad; }
    return Object.assign(P, dirs);
  }

  blendAngles(a, b, t) {
    const o = {}; for (const k in a) if (typeof a[k] === 'object') { o[k] = {}; for (const j in a[k]) o[k][j] = lerp(a[k][j] ?? 0, b[k][j] ?? 0, t); } else o[k] = lerp(a[k], b[k], t); return o;
  }

  // the round block the avatar sits on: centre, height of its top and radius, or null for poses that need none
  seat(P, name) {
    if (name !== 'sit') return null; const p = P.positions, h = P.joints, x = (h.hipL[0] + h.hipR[0]) / 2, z = (h.hipL[2] + h.hipR[2]) / 2 + 0.03, r = 0.2; let top = 9;
    for (let v = 0; v < this.d.nv; v++) if (Math.hypot(p[3 * v] - x, p[3 * v + 2] - z) < r * 0.92) top = Math.min(top, p[3 * v + 1]); return { x, z, top: top - 0.004, r };
  }

  // writes posed vertices to out (nv*3); returns joint positions
  pose(P, out = new Float32Array(this.d.nv * 3)) {
    const { nv, bones, skinIndex: I, skinWeight: W } = this.d, r = this.rest, J = n => this.joint(n, r);
    const rotTo = (a, b) => { a = norm(a); b = norm(b); const v = cross(a, b), c = dot(a, b), k = 1 / (1 + Math.max(c, -0.9999)); return [v[0] * v[0] * k + c, v[0] * v[1] * k - v[2], v[0] * v[2] * k + v[1], v[1] * v[0] * k + v[2], v[1] * v[1] * k + c, v[1] * v[2] * k - v[0], v[2] * v[0] * k - v[1], v[2] * v[1] * k + v[0], v[2] * v[2] * k + c]; };
    const eul = (x, y, z) => { const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z); return [c * e, -c * f, d, a * f + b * d * e, a * e - b * d * f, -b * c, b * f - a * d * e, b * e + a * d * f, a * c]; };
    const mm = (A, B) => { const o = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]; return o; };
    const mv = (A, v) => [A[0] * v[0] + A[1] * v[1] + A[2] * v[2], A[3] * v[0] + A[4] * v[1] + A[5] * v[2], A[6] * v[0] + A[7] * v[1] + A[8] * v[2]];
    const T = {}, joints = {};
    const set = (b, R, restHead, head) => { T[b] = { R, t: sub(head, mv(R, restHead)) }; };
    const at = (b, v) => add(mv(T[b].R, v), T[b].t);
    const pel = J('pelvis'), Rp = eul(P.pelvisX, P.pelvisY, P.pelvisZ), nod = P.pelvisX + P.spineX;
    set('pelvis', Rp, pel, pel);
    const part = f => eul(P.pelvisX + P.spineX * f, lerp(P.pelvisY, P.spineY, f), lerp(P.pelvisZ, P.pelvisZ + P.spineZ, f));
    let R = part(0.33); set('spine', R, J('spine'), at('pelvis', J('spine')));
    R = part(0.7); set('ribs', R, J('ribs'), at('spine', J('ribs')));
    R = part(1); set('chest', R, J('chest'), at('ribs', J('chest')));
    set('neck', eul(nod * 0.6 + P.nod * 0.5, P.spineY * 0.7, P.head * 0.5), J('neck'), at('chest', J('neck')));
    set('head', eul(nod * 0.25 + P.nod, P.spineY * 0.35, P.head), J('head'), at('neck', J('head')));
    for (const s of ['L', 'R']) {
      const sg = s === 'L' ? 1 : -1, a = P['arm' + s], l = P['leg' + s];
      const sh = J('shoulder' + s), el = J('elbow' + s), wr = J('wrist' + s), tip = J('tip' + s);
      // the collar bone lifts with a raised arm
      const lift = clamp((a.out - 0.8) * 0.35, -0.12, 0.35), Rc = mm(T.chest.R, eul(0, 0, sg * lift));
      set('clav' + s, Rc, J('clav' + s), at('chest', J('clav' + s)));
      const dir = (out, fwd) => [sg * Math.sin(out), -Math.cos(out) * Math.cos(fwd), Math.cos(out) * Math.sin(fwd)];
      const d1 = mv(T.chest.R, dir(a.out, a.fwd));
      const front = norm(sub([-sg * Math.sin(a.inn), 0, Math.cos(a.inn)], mul(d1, dot([-sg * Math.sin(a.inn), 0, Math.cos(a.inn)], d1))));
      const d2 = add(mul(d1, Math.cos(a.bend)), mul(front, Math.sin(a.bend)));
      const R1 = rotTo(sub(el, sh), d1), shp = at('clav' + s, sh); set('uarm' + s, R1, sh, shp);
      const e0 = mv(R1, sub(wr, el)), R2 = mm(rotTo(e0, d2), R1), elp = at('uarm' + s, el); set('larm' + s, R2, el, elp);
      const h0 = mv(R2, sub(tip, wr)), d3 = norm(add(mul(d2, 0.8), [0, -0.12, 0])), R3 = mm(rotTo(h0, d3), R2); set('hand' + s, R3, wr, at('larm' + s, wr));
      joints['shoulder' + s] = shp; joints['elbow' + s] = elp; joints['wrist' + s] = at('larm' + s, wr); joints['tip' + s] = at('hand' + s, tip);
      const hp = J('hip' + s), kn = J('knee' + s), an = J('ankle' + s);
      const ld = [sg * Math.sin(l.out), -Math.cos(l.out) * Math.cos(l.fwd), Math.cos(l.out) * Math.sin(l.fwd)];
      const lb = l.fwd - l.bend, ld2 = [sg * Math.sin(l.out), -Math.cos(l.out) * Math.cos(lb), Math.cos(l.out) * Math.sin(lb)];
      const hpp = at('pelvis', hp), Rl = rotTo(sub(kn, hp), ld); set('uleg' + s, Rl, hp, hpp);
      const knp = at('uleg' + s, kn), Rk = mm(rotTo(mv(Rl, sub(an, kn)), ld2), Rl); set('lleg' + s, Rk, kn, knp);
      const anp = at('lleg' + s, an), pitch = clamp(lb < 0 ? -lb * P.toe : 0, 0, 0.9); set('foot' + s, eul(name2(pitch), 0, 0), an, anp);
      joints['hip' + s] = hpp; joints['knee' + s] = knp; joints['ankle' + s] = anp;
    }
    function name2(x) { return x; }
    const M = bones.map(b => [...T[b].R, ...T[b].t]);
    let floor = 9;
    for (let v = 0; v < nv; v++) {
      const x = r[v * 3], y = r[v * 3 + 1], z = r[v * 3 + 2]; let ox = 0, oy = 0, oz = 0;
      for (let k = 0; k < 4; k++) { const w = W[v * 4 + k]; if (!w) continue; const m = M[I[v * 4 + k]], f = w / 255; ox += f * (m[0] * x + m[1] * y + m[2] * z + m[9]); oy += f * (m[3] * x + m[4] * y + m[5] * z + m[10]); oz += f * (m[6] * x + m[7] * y + m[8] * z + m[11]); }
      out[v * 3] = ox; out[v * 3 + 1] = oy; out[v * 3 + 2] = oz; if (oy < floor) floor = oy;
    }
    // stay on the floor
    const drop = -floor + P.lift, foot = r2 => (r2('ankleL')[2] + r2('ankleR')[2]) / 2, shift = (foot(J) - foot(n => joints[n])) * P.plant; for (let v = 0; v < nv; v++) { out[v * 3 + 1] += drop; out[v * 3 + 2] += shift; }
    for (const k in joints) { joints[k][1] += drop; joints[k][2] += shift; }
    for (const b of ['pelvis', 'spine', 'ribs', 'chest', 'neck', 'head']) { const q = at(b, J(b)); q[1] += drop; q[2] += shift; joints[b] = q; }
    joints.headTop = at('head', J('headTop')); joints.headTop[1] += drop; joints.headTop[2] += shift;
    this.T = T; this.drop = drop; this.shift = shift;
    return { positions: out, joints };
  }
}

// Body size charts in centimetres (adult, regular height).
const row = (gender, height, chest, waist, hips, neck, shoulder, arm, bicep, wrist, thigh, calf, inseam) => ({ gender, height, chest, waist, hips, neck, shoulder, arm, bicep, wrist, thigh, calf, inseam });
export const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
export const SIZE_CHART = {
  female: {
    XS: row('female', 166, 80, 62, 88, 31.5, 37.5, 55.5, 25.5, 15, 51, 33.5, 76),
    S: row('female', 167, 84, 66, 92, 32.5, 38.5, 56, 26.5, 15.4, 53, 34.5, 76.5),
    M: row('female', 168, 90, 72, 98, 33.5, 39.5, 56.5, 28, 15.8, 56, 36, 77),
    L: row('female', 169, 97, 79, 105, 35, 40.7, 57, 30, 16.4, 59.5, 37.5, 77),
    XL: row('female', 170, 105, 88, 113, 36.5, 42, 57.5, 32.5, 17, 63.5, 39.5, 77),
    XXL: row('female', 170, 114, 98, 122, 38, 43.3, 58, 35.5, 17.7, 68, 41.5, 77),
  },
  male: {
    XS: row('male', 174, 86, 71, 88, 35.5, 43, 58.5, 27.5, 16.2, 51, 34.5, 79),
    S: row('male', 176, 92, 77, 93, 37, 44.5, 59.3, 29.5, 16.8, 53.5, 36, 80),
    M: row('male', 178, 99, 84, 99, 38.5, 46, 60, 31.5, 17.4, 56.5, 37.5, 81),
    L: row('male', 180, 106, 92, 105, 40.5, 47.7, 60.8, 33.8, 18, 60, 39, 82),
    XL: row('male', 182, 114, 101, 112, 42.5, 49.5, 61.5, 36, 18.7, 63.5, 40.8, 82.5),
    XXL: row('male', 183, 123, 111, 120, 44.5, 51.3, 62, 38.5, 19.4, 67.5, 42.5, 82.5),
  },
};
export const sizeSpec = (gender, size) => ({ ...SIZE_CHART[gender][size], muscle: gender === 'male' ? 0.6 : 0.5 });
