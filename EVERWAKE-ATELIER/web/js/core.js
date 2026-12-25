// Everything heavy: the avatar, drafting, sewing and cloth motion. Runs in a worker, or on the page if workers are blocked.
import { Body, inflate, parseBody, sizeSpec } from './body.js';
import { createEngine, Cloth } from './sim.js';
import { draft } from './drafts.js';
import { startDressing, startRefine } from './dress.js';
import { buildMesh, transfer } from './mesh.js';

export class Core {
  constructor(post) { this.post = post; this.opts = {}; this.pose = 'stand'; this.waiting = 0; this.token = 0; }

  async handle(m) { try { await this[m.t]?.(m); } catch (e) { this.job = null; this.post({ t: 'error', of: m.t, id: m.id, message: String(e?.message || e) }); } }

  async init({ body }) { this.data = parseBody(await inflate(body)); this.engine = await createEngine(); this.post({ t: 'ready', tris: this.data.tris.slice(), nv: this.data.nv }); }

  body({ spec, pose, id }) {
    this.stop(); this.spec = spec; this.bd = new Body(this.data).build(spec); if (pose) this.pose = pose; this.m = this.bd.drafting();
    this.posed = this.bd.pose(this.bd.poseAngles(this.pose)); this.bd.lastPose = this.posed.positions; this.cloth = null; this.g = null;
    const L = this.bd.landmarks(), { girthAt, ...m } = this.m; void girthAt;
    this.post({ t: 'body', id, pos: this.posed.positions.slice(), rest: this.bd.rest.slice(0, this.data.nv * 3), measures: m, marks: { floor: L.floor, bust: L.bust, waist: L.waist, hips: L.hips, crotch: L.crotch, top: L.top, neckY: L.neckY }, trunk: this.bd.trunk() });
  }

  draft({ id, kind, options }) { this.post({ t: 'drafted', id, g: draft(kind, this.m, options) }); }

  // the same garment drafted for other sizes
  grade({ id, kind, options, gender, sizes }) { const out = {}; for (const s of sizes) { const b = new Body(this.data).build(sizeSpec(gender, s)); out[s] = draft(kind, b.drafting(), options); } this.post({ t: 'graded', id, out }); }

  dress({ g, h = 1.9 }) {
    this.stop(); this.g = g; this.job = startDressing(this.engine, this.bd, g, { h, pose: this.pose, phase: 0 }); this.cloth = this.job.cloth; this.h = h; this.sendMesh(); this.loop();
  }

  fine({ h = 1.1 }) { if (!this.cloth) return; this.stop(); this.job = startRefine(this.engine, this.bd, this.g, this.cloth, { h }); this.cloth = this.job.cloth; this.h = h; this.sendMesh(); this.loop(); }

  // pattern or fabric changed: keep the cloth where it is and let it adapt
  sync({ g, h }) {
    if (!this.cloth || !this.cloth.welded) return this.dress({ g, h });
    const old = this.cloth, names = x => x.pieces.map(p => p.id).join() + '|' + x.seams.map(s => s.id + s.a + s.b).join();
    if (names(g) !== names(this.g)) return this.dress({ g, h: h || this.h });
    this.stop(); const mesh = buildMesh(g, h || this.h), prev = this.g, moved = {};
    // points keep their place on the cloth: old outline boxes map to new ones
    for (const p of g.pieces) { const q = prev.pieces.find(x => x.id === p.id), A = box(p), B = box(q); moved[p.id] = (x, y) => [B.x0 + (x - A.x0) / (A.w || 1) * B.w, B.y0 + (y - A.y0) / (A.h || 1) * B.h]; }
    const pos = transfer(old.mesh, old.positions(), mesh, g, moved).pos, c = new Cloth(this.engine); c.bodyPos = old.bodyPos; c.load(g, mesh, pos, this.bd, { welded: true });
    this.g = g; this.cloth = c; this.sendMesh(); let k = 0; const N = 60;
    this.job = { stage: 'settle', cloth: c, next() { k++; c.step({ damping: k < 15 ? 8 : k < 40 ? 2.5 : 5, push: 0.004 }); if (k >= N) this.stage = 'done'; return { stage: this.stage, t: k / N }; } };
    this.loop();
  }

  setPose({ name, phase }) {
    const from = this.bd.poseAngles(this.pose, this.phase || 0); this.stop(); this.pose = name; this.phase = phase || 0; const to = this.bd.poseAngles(name, this.phase);
    if (!this.cloth) { this.posed = this.bd.pose(to); this.bd.lastPose = this.posed.positions; this.post({ t: 'pose', pos: this.posed.positions.slice() }); return; }
    this.move(from, to, 45, 60); this.loop();
  }
  move(from, to, N, rest) {
    const { cloth, bd } = this, self = this; let k = 0;
    this.job = { stage: 'pose', cloth, moves: true, next() { k++; if (k <= N) { const c = k / N, P = bd.pose(bd.blendAngles(from, to, c * c * (3 - 2 * c))); self.posed = P; bd.lastPose = P.positions; cloth.setBody(P.positions); cloth.step({ damping: 2.5 }); this.moves = true; } else { this.moves = false; cloth.step({ damping: k < N + rest / 2 ? 1.5 : 4 }); } if (k >= N + rest) this.stage = 'done'; return { stage: this.stage, t: k / (N + rest) }; } };
  }

  // walk: one warm-up step cycle, then one recorded cycle that loops
  walk({ frames = 36 }) {
    if (!this.cloth) return; this.stop(); const { cloth, bd } = this, self = this, from = bd.poseAngles(this.pose, 0), sub = 2, cyc = frames * sub, rec = [], recB = []; let k = 0; const A = 40;
    this.job = {
      stage: 'walk', cloth, moves: true, next() {
        k++; let P; if (k <= A) P = bd.pose(bd.blendAngles(from, bd.poseAngles('walk', 0), k / A)); else P = bd.pose(bd.poseAngles('walk', ((k - A) / cyc) % 1));
        self.posed = P; cloth.setBody(P.positions); cloth.step({ damping: 1, maxSpeed: 6 });
        const c = k - A - cyc; if (c > 0 && c % sub === 0) { rec.push(cloth.positions()); recB.push(P.positions.slice()); }
        if (rec.length >= frames) {
          this.stage = 'done'; const n = 8, first = rec[0]; void first; // ease the last frames into the first so the loop has no jump
          const lastErr = rec.at(-1).map((v, i) => rec[0][i] - v); for (let j = 0; j < n; j++) { const w = ((j + 1) / (n + 1)) ** 2, f = rec[frames - n + j]; for (let i = 0; i < f.length; i++) f[i] += lastErr[i] * w; }
          self.post({ t: 'clip', frames: rec, body: recB, fps: 30 }, [...rec, ...recB].map(a => a.buffer));
        }
        return { stage: this.stage, t: Math.min(1, k / (A + 2 * cyc)) };
      },
    };
    this.walking = true; this.loop();
  }
  endWalk() { this.walking = false; if (this.cloth) { const from = this.bd.poseAngles('walk', 0), to = this.bd.poseAngles(this.pose, 0); this.stop(); this.move(from, to, 30, 60); this.loop(); } }

  // simulate until told otherwise, or until the cloth has come to rest
  live({ on }) {
    if (!on) { this.stop(); this.finish(); return; } if (!this.cloth) return; this.stop(); const { cloth } = this, self = this; let calm = 0;
    this.job = { stage: 'live', cloth, next() { cloth.step({ damping: self.dragging ? 3 : 1.2 }); const s = cloth.speed(); calm = s < 0.02 && !self.dragging && !self.opts.wind?.some(Boolean) ? calm + 1 : 0; if (calm > 25) this.stage = 'done'; return { stage: this.stage, t: 1 }; } };
    this.loop();
  }
  grab({ p }) { if (!this.cloth) return; this.dragging = this.cloth.grab(p, 0.035); this.post({ t: 'grabbed', ok: this.dragging }); if (this.dragging && this.job?.stage !== 'live') this.live({ on: true }); }
  pull({ p }) { if (this.dragging) this.cloth.pull(p); }
  drop() { this.dragging = false; this.cloth?.release(); }
  options({ o }) { Object.assign(this.opts, o); if (this.cloth) { Object.assign(this.cloth.o, o); if (o.wind && !this.job) this.live({ on: true }); } }

  sendMesh() {
    const { mesh } = this.cloth, f = this.cloth.view; void f; Object.assign(this.cloth.o, this.opts);
    this.post({ t: 'mesh', fresh: !this.cloth.welded, nv: mesh.nv, h: mesh.h, tris: mesh.tris.slice(), xy: mesh.xy.slice(), uv: mesh.uv.slice(), pieceOf: mesh.pieceOf.slice(), weld: weldMap(this.cloth, mesh), parts: mesh.parts.map(p => ({ piece: p.piece, v0: p.v0, n: p.n, t0: p.t0, nt: p.tri.length / 3, edge: [...p.edge].map(([k, v]) => [k, Array.from(v)]) })), pos: this.cloth.positions(), warnings: mesh.warnings });
  }
  frame(st) { const pos = this.cloth.positions(), m = { t: 'frame', pos, stage: st.stage, k: st.t, gap: this.cloth.welded ? 0 : this.cloth.seamGap() }, tr = [pos.buffer]; if (this.job?.moves || st.stage === 'sew' && !this.sentPose || st.stage === 'pose') { const b = (this.job?.posed || this.posed)?.positions?.slice(); if (b) { m.body = b; tr.push(b.buffer); } } this.sentPose = st.stage === 'sew'; this.waiting++; this.post(m, tr); }
  ack() { this.waiting = Math.max(0, this.waiting - 1); }

  async loop() {
    const mine = ++this.token; this.waiting = 0; let was = this.cloth.map, cut = this.cloth.mesh, bad = 0;
    while (this.job && mine === this.token) {
      const j = this.job, st = j.next(); this.cloth = j.cloth; if (j.posed) this.posed = j.posed;
      if (!Number.isFinite(this.cloth.speed())) { bad = 1; break; }
      if (this.cloth.mesh !== cut) { cut = this.cloth.mesh; was = this.cloth.map; this.sendMesh(); } // the lining has gone in
      if (this.cloth.map !== was) { was = this.cloth.map; this.post({ t: 'weld', weld: weldMap(this.cloth, this.cloth.mesh) }); }
      if (this.waiting < 2 || st.stage === 'done') this.frame(st);
      if (st.stage === 'done') { this.job = null; this.finish(); break; }
      await new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
    }
    if (bad) { this.job = null; this.cloth = null; this.post({ t: 'error', of: 'cloth', message: 'unstable' }); }
  }
  stop() { this.token++; this.job = null; }
  finish() { if (this.cloth) { const a = this.cloth.analyse(); this.post({ t: 'rest', ...a, ease: this.ease(), speed: this.cloth.speed() }); } }

  // distance from the skin, in centimetres
  ease() {
    const p = this.cloth.bodyPos, nv = this.data.nv, C = 0.05, grid = new Map(), key = (x, y, z) => (x + 512) * 1048576 + (y + 512) * 1024 + z + 512, P = this.cloth.positions(), n = P.length / 3, out = new Float32Array(n);
    this.used ??= (() => { const u = new Uint8Array(nv); for (const i of this.data.tris) u[i] = 1; return u; })();
    for (let i = 0; i < nv; i++) if (this.used[i]) { const k = key(Math.floor(p[3 * i] / C), Math.floor(p[3 * i + 1] / C), Math.floor(p[3 * i + 2] / C)); (grid.get(k) || grid.set(k, []).get(k)).push(i); }
    for (let i = 0; i < n; i++) { const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2], a = Math.floor(x / C), b = Math.floor(y / C), c = Math.floor(z / C); let m = 1; for (let R = 1; R <= 3 && m === 1; R++) for (let u = -R; u <= R; u++) for (let v = -R; v <= R; v++) for (let w = -R; w <= R; w++) for (const j of grid.get(key(a + u, b + v, c + w)) || []) { const d = Math.hypot(p[3 * j] - x, p[3 * j + 1] - y, p[3 * j + 2] - z); if (d < m) m = d; } out[i] = Math.min(15, Math.max(0, m * 100 - 0.6)); }
    return out;
  }
}
// pattern vertices that share a particle; before sewing every vertex stands alone but seams still shade as one
function weldMap(cloth, mesh) { if (cloth.welded) return cloth.map.slice(); return Int32Array.from({ length: mesh.nv }, (_, i) => i); }
function box(p) { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const q of p.pts) { a = Math.min(a, q.x); b = Math.min(b, q.y); c = Math.max(c, q.x); d = Math.max(d, q.y); } return { x0: a, y0: b, w: c - a, h: d - b }; }
