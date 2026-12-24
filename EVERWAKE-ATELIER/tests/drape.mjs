// Cusick drape test: a 30 cm disc of fabric on an 18 cm plate. The drape coefficient is the
// shadow area of the hanging ring over its flat area (100% = board, 20% = very fluid).
import { createEngine, Cloth } from '../web/js/sim.js';
import { buildMesh } from '../web/js/mesh.js';
import { FABRICS } from '../web/js/fabrics.js';

export function plate(r = 0.09, y = 1) { // round table as a stand-in for the body
  const P = [], T = [], rings = 7, seg = 40; P.push([0, y, 0]);
  for (let i = 1; i <= rings; i++) for (let k = 0; k < seg; k++) { const a = k / seg * 2 * Math.PI; P.push([Math.cos(a) * r * i / rings, y, Math.sin(a) * r * i / rings]); }
  const id = (i, k) => i === 0 ? 0 : 1 + (i - 1) * seg + ((k % seg) + seg) % seg;
  for (let k = 0; k < seg; k++) T.push(0, id(1, k + 1), id(1, k));
  for (let i = 1; i < rings; i++) for (let k = 0; k < seg; k++) T.push(id(i, k), id(i, k + 1), id(i + 1, k), id(i, k + 1), id(i + 1, k + 1), id(i + 1, k));
  const base = P.length; for (let d = 1; d <= 4; d++) for (let k = 0; k < seg; k++) { const a = k / seg * 2 * Math.PI; P.push([Math.cos(a) * r, y - d * 0.008, Math.sin(a) * r]); }
  const low = (d, k) => d === 0 ? id(rings, k) : base + (d - 1) * seg + ((k % seg) + seg) % seg;
  for (let d = 0; d < 4; d++) for (let k = 0; k < seg; k++) T.push(low(d, k), low(d, k + 1), low(d + 1, k), low(d, k + 1), low(d + 1, k + 1), low(d + 1, k));
  const pos = new Float32Array(P.flat()); return { d: { nv: P.length, tris: new Uint32Array(T) }, lastPose: pos };
}
export function disc(fabric, R = 15) {
  const n = 12, k = 4 / 3 * Math.tan(Math.PI / (2 * n)) * R, pts = [];
  for (let i = 0; i < n; i++) { const a = i / n * 2 * Math.PI, b = (i + 1) / n * 2 * Math.PI; pts.push({ id: 'p' + i, x: R * Math.cos(a), y: R * Math.sin(a), c1: [R * Math.cos(a) - k * Math.sin(a), R * Math.sin(a) + k * Math.cos(a)], c2: [R * Math.cos(b) + k * Math.sin(b), R * Math.sin(b) - k * Math.cos(b)] }); }
  return { pieces: [{ id: 'disc', pts, lines: [], fabric: 'main', layer: 0 }], seams: [], fabrics: { main: { base: fabric, color: '#fff' } } };
}
export async function drapeCoefficient(fabric, h = 0.9, frames = 200, engine) {
  const g = disc(fabric), mesh = buildMesh(g, h), body = plate(), pos = new Float32Array(mesh.nv * 3);
  for (let i = 0; i < mesh.nv; i++) { pos[3 * i] = mesh.xy[2 * i] / 100; pos[3 * i + 1] = 1.004 + 0.0004 * Math.sin(i * 12.9898); pos[3 * i + 2] = -mesh.xy[2 * i + 1] / 100; }
  const c = new Cloth(engine || await createEngine()); c.load(g, mesh, pos, body, { welded: true });
  for (let k = 0; k < frames; k++) c.step({ damping: k < frames * 0.6 ? 1.5 : 4 });
  // shadow area from the rim
  const P = c.positions(), rim = []; for (let i = 0; i < 12; i++) rim.push(...mesh.ids(`disc:p${i}`).slice(0, -1));
  let A = 0; rim.forEach((v, i) => { const w = rim[(i + 1) % rim.length]; A += P[3 * v] * P[3 * w + 2] - P[3 * w] * P[3 * v + 2]; });
  let y = 0; for (const v of rim) y += P[3 * v + 1] / rim.length; const a0 = Math.PI * 0.09 ** 2, a1 = Math.PI * 0.15 ** 2;
  return { dc: (Math.abs(A / 2) - a0) / (a1 - a0) * 100, drop: (1 - y) * 100, P, mesh };
}
if (process.argv[1]?.endsWith('drape.mjs')) {
  const only = process.argv.slice(2), e = await createEngine();
  for (const f of only.length ? only : Object.keys(FABRICS)) { const t = Date.now(), r = await drapeCoefficient(f, 0.9, 200, e); console.log(f.padEnd(12), 'drape', r.dc.toFixed(0).padStart(3) + '%', ' rim drop', r.drop.toFixed(1), 'cm ', Date.now() - t, 'ms'); }
}
