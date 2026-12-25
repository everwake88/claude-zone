// Shared by the tests: the studio's own engine, run in Node without a browser.
import packed from '../web/data/body.js';
import { Core } from '../web/js/core.js';
import { Body, inflate, parseBody, sizeSpec } from '../web/js/body.js';
import { combine } from '../web/js/outfit.js';

const file = Buffer.from(packed, 'base64');
export const bodyData = async () => parseBody(await inflate(file));
export async function measures(gender, size) { return new Body(await bodyData()).build(sizeSpec(gender, size)).drafting(); }

export async function sewer(gender = 'male', size = 'M') {
  let g, rest, done, bad; const c = new Core(m => { if (m.t === 'frame') c.ack(); if (m.t === 'drafted') g = m.g; if (m.t === 'error') { bad = m; done?.(); } if (m.t === 'rest') { rest = m; done?.(); } });
  await c.handle({ t: 'init', body: file }); await c.handle({ t: 'body', spec: sizeSpec(gender, size), pose: 'stand' });
  const draft = async (kind, options = {}) => { await c.handle({ t: 'draft', kind, options }); return g; };
  // sews a pattern onto the body and reports how it ended up
  const sew = async (pattern, h = 2.4) => {
    rest = bad = null; const end = new Promise(r => { done = r; }); c.handle({ t: 'dress', g: pattern, h }); await end; if (bad) throw new Error('engine: ' + JSON.stringify(bad));
    const P = c.cloth.positions().slice(), mesh = c.cloth.mesh, s = [...rest.strain].sort((a, b) => a - b); let lo = 9, hi = -9, far = 0; for (let i = 0; i < P.length; i += 3) { lo = Math.min(lo, P[i + 1]); hi = Math.max(hi, P[i + 1]); far = Math.max(far, Math.hypot(P[i], P[i + 2])); }
    return { P, mesh, lo, hi, far, strain90: s[Math.floor(s.length * 0.9)], speed: rest.speed, finite: P.every(Number.isFinite), body: c.cloth.bodyPos };
  };
  // sends the engine a message and waits until it has come to rest or finished a round of a move
  const clip = async m => { bad = null; let got; const hear = c.post; c.post = (q, t) => { if (q.t === 'clip') { got = q; done?.(); } return hear.call(c, q, t); }; const end = new Promise(r => { done = r; }); c.handle(m); await end; c.post = hear; if (bad) throw new Error('engine: ' + JSON.stringify(bad)); return got; };
  return { core: c, clip, draft, sew, wear: async (...kinds) => combine(await Promise.resolve().then(async () => { const o = []; for (const [i, k] of kinds.entries()) o.push({ pre: i ? `g${i + 1}_` : '', kind: k, g: await draft(k) }); return o; })) };
}
// centimetres from the middle of a sleeve's lower end to the nearest skin: large means the arm slipped out
export function sleeveOff(r, g, id) {
  const i = g.pieces.findIndex(p => p.id === id), v = []; for (let k = 0; k < r.mesh.nv; k++) if (r.mesh.pieceOf[k] === i) v.push(k); v.sort((a, b) => r.P[3 * a + 1] - r.P[3 * b + 1]);
  const q = v.slice(0, Math.ceil(v.length * 0.15)), m = [0, 1, 2].map(d => q.reduce((s, k) => s + r.P[3 * k + d], 0) / q.length); let best = 9; for (let k = 0; k < r.body.length; k += 3) best = Math.min(best, Math.hypot(r.body[k] - m[0], r.body[k + 1] - m[1], r.body[k + 2] - m[2])); return best * 100;
}
