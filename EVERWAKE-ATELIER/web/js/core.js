// Everything heavy: the avatar, drafting, sewing and cloth motion. Runs in a worker, or on the page if workers are blocked.
import { Body, inflate, MOVES, parseBody, sizeSpec } from './body.js';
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
    this.cloth = null; this.g = null; this.to(this.bd.poseAngles(this.pose)); this.post({ t: 'seat', seat: this.seatOf(this.pose), now: true });
    const L = this.bd.landmarks(), { girthAt, ...m } = this.m; void girthAt;
    this.post({ t: 'body', id, pos: this.posed.positions.slice(), rest: this.bd.rest.slice(0, this.data.nv * 3), measures: m, marks: { floor: L.floor, bust: L.bust, waist: L.waist, hips: L.hips, crotch: L.crotch, top: L.top, neckY: L.neckY }, trunk: this.bd.trunk() });
  }

  draft({ id, kind, options }) { this.post({ t: 'drafted', id, g: draft(kind, this.m, options) }); }

  // the same garment drafted for other sizes
  grade({ id, kind, options, gender, sizes }) { const out = {}; for (const s of sizes) { const b = new Body(this.data).build(sizeSpec(gender, s)); out[s] = draft(kind, b.drafting(), options); } this.post({ t: 'graded', id, out }); }

  dress({ g, h = 1.9 }) {
    this.stop(); this.next = null; this.g = g; this.now = this.bd.poseAngles(this.pose); this.job = startDressing(this.engine, this.bd, g, { h, pose: this.pose, seat: this.seatOf(this.pose) }); this.cloth = this.job.cloth; this.h = h; this.sendMesh(); this.loop();
  }

  fine({ h = 1.1 }) { if (!this.cloth) return; this.stop(); this.job = startRefine(this.engine, this.bd, this.g, this.cloth, { h }); this.job.posed = this.posed; this.cloth = this.job.cloth; this.h = h; this.sendMesh(); this.loop(); }

  // pattern or fabric changed: keep the cloth where it is and let it adapt
  sync({ g, h }) {
    if (!this.cloth || !this.cloth.welded) return this.dress({ g, h });
    const old = this.cloth, names = x => x.pieces.map(p => p.id).join() + '|' + x.seams.map(s => s.id + s.a + s.b).join();
    if (names(g) !== names(this.g)) return this.dress({ g, h: h || this.h });
    this.stop(); const mesh = buildMesh(g, h || this.h), prev = this.g, moved = {};
    // points keep their place on the cloth: old outline boxes map to new ones
    for (const p of g.pieces) { const q = prev.pieces.find(x => x.id === p.id), A = box(p), B = box(q); moved[p.id] = (x, y) => [B.x0 + (x - A.x0) / (A.w || 1) * B.w, B.y0 + (y - A.y0) / (A.h || 1) * B.h]; }
    const pos = transfer(old.mesh, old.positions(), mesh, g, moved).pos, c = new Cloth(this.engine); c.bodyPos = old.bodyPos; c.o.seat = old.o.seat; c.load(g, mesh, pos, this.bd, { welded: true });
    this.g = g; this.cloth = c; this.sendMesh(); let k = 0; const N = 60;
    this.job = { stage: 'settle', cloth: c, next() { k++; c.step({ damping: k < 15 ? 8 : k < 40 ? 2.5 : 5, push: 0.004 }); if (k >= N) this.stage = 'done'; return { stage: this.stage, t: k / N }; } };
    this.loop();
  }

  // ---- moving the avatar. Every change starts from where the body is right now, so a new choice in the middle of a move flows on from there
  setPose({ name }) {
    if (this.sewing({ t: 'setPose', name })) return; this.stop(); this.pose = name; const seat = this.seatOf(name); if (!this.cloth) { this.to(this.bd.poseAngles(name)); this.post({ t: 'seat', seat, now: true }); this.post({ t: 'pose', pos: this.posed.positions.slice() }); return; }
    const blend = this.blend(name), rest = 60, self = this, { cloth } = this; let k = 0; if (seat) this.sit(seat); // the block is there before the body reaches it and goes once the body has left it
    this.job = { stage: 'pose', cloth, moves: true, next() {
      k++; if (k <= blend.n) { self.to(blend.at(k / blend.n)); cloth.step({ damping: 2.5 }); this.moves = true; } else { this.moves = false; if (k === blend.n + 1) self.sit(seat); cloth.step({ damping: k < blend.n + rest / 2 ? 1.5 : 4 }); }
      if (k >= blend.n + rest) this.stage = 'done'; return { stage: this.stage, t: k / (blend.n + rest) }; } };
    this.loop();
  }
  to(P) { this.now = P; this.posed = this.bd.pose(P); this.bd.lastPose = this.posed.positions; this.cloth?.setBody(this.posed.positions); }
  seatOf(name) { return this.bd.seat(this.bd.pose(this.bd.poseAngles(name), this.scratch ??= new Float32Array(this.data.nv * 3)), name); }
  sit(seat) { if (this.cloth) this.cloth.o.seat = seat; this.post({ t: 'seat', seat }); }
  // a garment is sewn to the end before the body moves on
  sewing(m) { const j = this.job; if (!j?.pose || j.stage === 'settle') return false; this.next = m; return true; }
  // the way from the present stance to another: the further the limbs go the longer it takes, and the back leans forward to sit down and to get up
  blend(name) {
    const { bd } = this, from = this.now, to = bd.poseAngles(name, 0), far = Math.max(...['armL', 'armR', 'legL', 'legR'].flatMap(k => ['out', 'fwd', 'bend'].map(j => Math.abs((from[k][j] ?? 0) - (to[k][j] ?? 0))))) * 180 / Math.PI, lean = Math.abs(from.legL.fwd - to.legL.fwd) > 0.7 && Math.abs(from.plant - to.plant) > 0.5 ? 0.4 : 0;
    return { n: Math.round(Math.max(34, Math.min(84, 26 + far * 0.62))), at: c => { const e = c * c * (3 - 2 * c), P = bd.blendAngles(from, to, e), b = lean * Math.sin(Math.PI * e) ** 2; P.pelvisX += b; P.nod -= b * 0.6; return P; } };
  }

  // A move that repeats: into it, one round to find its rhythm, then one round recorded that plays as an even loop
  walk({ name = 'walk' }) {
    if (!this.cloth || this.sewing({ t: 'walk', name })) return; this.stop(); const { cloth, bd } = this, self = this, { frames } = MOVES[name], blend = this.blend(name), rec = [], recB = []; let k = 0, sub = 2, cost = 0, warm = 0, r = 0; const had = cloth.o.seat;
    this.job = {
      stage: 'walk', cloth, moves: true, next() {
        const t0 = performance.now(), dt = sub === 1 ? 1 / 30 : 1 / 60, S = { damping: 1, maxSpeed: 6, dt, searches: sub === 1 ? 4 : 3 };
        if (k < blend.n) { k += sub === 1 ? 2 : 1; self.to(blend.at(Math.min(1, k / blend.n))); cloth.step(S); if (k >= blend.n && had) self.sit(null); cost = Math.max(cost, k > 6 ? 0 : performance.now() - t0); if (k === 6 && cost > 26) sub = 1; return { stage: 'walk', t: 0.2 * k / blend.n }; } // a slow device takes one step a picture
        const n = frames * sub; if (warm < n) { warm++; self.to(bd.poseAngles(name, warm / n % 1)); cloth.step(S); return { stage: 'walk', t: 0.2 + 0.4 * warm / n }; }
        r++; self.to(bd.poseAngles(name, r / n % 1)); cloth.step(S); if (r % sub === 0) { rec.push(cloth.positions()); recB.push(self.posed.positions.slice()); }
        if (rec.length >= frames) {
          this.stage = 'done'; rec.unshift(rec.pop()); recB.unshift(recB.pop()); // starts at the beginning of the round
          const m = Math.min(10, frames >> 2), jump = rec.at(-1).map((v, i) => v + (rec.at(-1)[i] - rec.at(-2)[i]) - rec[0][i]); for (let j = 0; j < m; j++) { const w = ((j + 1) / (m + 1)) ** 2 * (3 - 2 * (j + 1) / (m + 1)), f = rec[frames - m + j]; for (let i = 0; i < f.length; i++) f[i] -= jump[i] * w; } // the last pictures ease into the first so the loop has no jump
          self.post({ t: 'clip', name, frames: rec, body: recB, fps: 30 }, [...rec, ...recB].map(a => a.buffer));
        }
        return { stage: this.stage, t: 0.6 + 0.4 * r / n };
      },
    };
    this.loop();
  }

  // Simulate until told otherwise, or until the cloth has come to rest. A slow device takes fewer, larger steps so that the cloth stays under the finger.
  // Once let go, the cloth falls freely, then calms down; what a pull has left in a knot is eased back to how it lay before
  live({ on }) {
    if (this.job?.moves) return; if (!on) { this.stop(); this.finish(); return; } if (!this.cloth) return; this.stop(); const { cloth } = this, self = this; let calm = 0, free = 0, cost = 0, sub = this.quick ?? 24;
    this.job = { stage: 'live', cloth, next() {
      const wind = self.opts.wind?.some(Boolean), t0 = performance.now(); free = self.dragging ? 0 : free + 1; if (self.dragging) cloth.path = null; cloth.step({ damping: self.dragging ? 2.5 : wind ? 1.2 : 1.2 + Math.max(0, free - 60) * 0.06, maxSpeed: self.dragging ? 2.5 : 4, grip: self.dragging || free > 90 ? cloth.o.grip : cloth.o.grip * 0.4, substeps: sub, searches: self.dragging || free < 90 ? 4 : 2 });
      const tied = !cloth.back() && [[30, 0.08], [80, 0.16], [130, 0.4]].some(([f, wide]) => f === free && cloth.untie(wide)) || cloth.path;
      cost = cost ? cost * 0.9 + (performance.now() - t0) * 0.1 : performance.now() - t0; if (cost > 24 && sub > 12) { sub = Math.max(12, sub - 1); } else if (cost < 15 && sub < 24) sub++; self.quick = sub;
      const s = cloth.speed(); calm = s < 0.02 && !tied && free !== 1 && !self.dragging && !wind ? calm + 1 : 0; if (calm > 25 || free > 240 && !wind) this.stage = 'done'; return { stage: this.stage, t: 1 }; } };
    this.loop();
  }
  grab({ p }) { if (!this.cloth) return; if (this.job && !['live', 'settle', 'refine'].includes(this.job.stage) && (this.job.moves || this.job.stage !== 'pose')) return this.post({ t: 'grabbed', ok: false }); // not while the body moves or the garment is being sewn
    if (this.job?.stage !== 'live') this.cloth.remember(); this.dragging = this.cloth.grab(p); this.post({ t: 'grabbed', ok: this.dragging }); if (this.dragging && this.job?.stage !== 'live') this.live({ on: true }); }
  pull({ p }) { if (this.dragging) this.cloth.pull(p); }
  drop() { this.dragging = false; this.cloth?.release(); }
  options({ o }) { Object.assign(this.opts, o); if (this.cloth) { Object.assign(this.cloth.o, o); if (o.wind && !this.job) this.live({ on: true }); } }

  sendMesh() {
    const { mesh } = this.cloth, f = this.cloth.view; void f; Object.assign(this.cloth.o, this.opts);
    this.post({ t: 'mesh', fresh: !this.cloth.welded, nv: mesh.nv, h: mesh.h, tris: mesh.tris.slice(), xy: mesh.xy.slice(), uv: mesh.uv.slice(), pieceOf: mesh.pieceOf.slice(), weld: weldMap(this.cloth, mesh), parts: mesh.parts.map(p => ({ piece: p.piece, v0: p.v0, n: p.n, t0: p.t0, nt: p.tri.length / 3, edge: [...p.edge].map(([k, v]) => [k, Array.from(v)]) })), pos: this.cloth.positions(), body: this.marks(), warnings: mesh.warnings });
  }
  marks() { const j = this.posed.joints; return j && [j.neck[1], j.pelvis[1]]; }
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
      if (st.stage === 'done') { this.job = null; const n = this.next; this.next = null; if (n) this.handle(n); else this.finish(); break; }
      await new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
    }
    if (bad) { this.job = null; this.cloth = null; this.post({ t: 'error', of: 'cloth', message: 'unstable' }); }
  }
  stop() { this.token++; this.job = null; }
  finish() { if (this.cloth) { const a = this.cloth.analyse(); this.post({ t: 'rest', ...a, ease: this.ease(), body: this.marks(), speed: this.cloth.speed() }); } }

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
