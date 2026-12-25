// Several garments on one body. The first keeps its plain names; the ids of the others start with g2_, g3_…
import { clone, parseRef } from './pattern.js';
import { GARMENTS } from './drafts.js';

export const owner = id => /^g\d+_/.exec(id)?.[0] || '';
// thread, button and zip colour of each garment: the main one keeps them on the pattern itself, the others under their prefix
export const TRIMS = ['thread', 'buttonColor', 'zipColor'];
export const trimsOf = (g, id) => owner(id) ? g.trims?.[owner(id)] || {} : g;
export const setTrim = (g, pre, k, c) => { const o = pre ? ((g.trims ??= {})[pre] ??= {}) : g; if (c === undefined) delete o[k]; else o[k] = c; };
const pick = g => Object.fromEntries(TRIMS.filter(k => g[k] !== undefined).map(k => [k, g[k]]));
const rankOf = kind => GARMENTS[kind]?.rank ?? 1;
const ref = (r, f) => r.replace(/^(-?)(.*)$/, (_, m, s) => m + f(s));
export const refOwner = r => owner(parseRef(r).piece);
const keys = (o, f) => o && Object.fromEntries(Object.entries(o).map(([k, v]) => [f(k), v]));

function rename(g, f) {
  const o = clone(g); for (const p of o.pieces) { p.id = f(p.id); p.fabric = f(p.fabric); for (const k of ['pair', 'patchOf', 'liningOf', 'bondOf']) if (p[k]) p[k] = f(p[k]); if (typeof p.place?.group === 'string') p.place.group = f(p.place.group); if (p.place?.front) p.place.front = p.place.front.map(f); }
  for (const s of o.seams) { s.id = f(s.id); s.a = s.a.map(r => ref(r, f)); s.b = s.b.map(r => ref(r, f)); } for (const b of o.buttons || []) { b.a.piece = f(b.a.piece); b.b.piece = f(b.b.piece); } for (const b of o.studs || []) b.piece = f(b.piece); for (const t of o.tacks || []) { t.a = ref(t.a, f); t.b = ref(t.b, f); } for (const q of o.pads || []) { q.id = f(q.id); for (const k of ['front', 'back']) q[k] = ref(q[k], f); q.cap = q.cap.map(r => ref(r, f)); }
  o.fabrics = keys(o.fabrics, f); if (o.shrink) o.shrink = keys(o.shrink, f); if (o.rules) o.rules = keys(o.rules, f); if (o.poms) for (const q of o.poms) q.refs = q.refs.map(r => ref(r, f)); return o;
}
const filter = (g, keep) => {
  const o = { ...g, pieces: g.pieces.filter(p => keep(owner(p.id))), seams: g.seams.filter(s => keep(refOwner(s.a[0])) && keep(refOwner(s.b[0]))), buttons: (g.buttons || []).filter(b => keep(owner(b.a.piece))), studs: (g.studs || []).filter(b => keep(owner(b.piece))), tacks: (g.tacks || []).filter(t => keep(refOwner(t.a))), pads: (g.pads || []).filter(q => keep(refOwner(q.front))), fabrics: Object.fromEntries(Object.entries(g.fabrics).filter(([k]) => keep(owner(k)))) };
  for (const k of ['rules', 'shrink']) if (g[k]) o[k] = Object.fromEntries(Object.entries(g[k]).filter(([q]) => keep(owner(q)))); if (g.poms) o.poms = g.poms.filter(q => keep(refOwner(q.refs[0]))); if (g.trims) { o.trims = Object.fromEntries(Object.entries(g.trims).filter(([q]) => keep(q))); if (!Object.keys(o.trims).length) delete o.trims; } return o;
};
export const without = (g, pre) => filter(g, o => o !== pre);
// one garment on its own, under its plain names again
export const only = (g, pre) => { const o = filter(g, k => k === pre); if (pre) { for (const k of TRIMS) delete o[k]; Object.assign(o, trimsOf(g, pre)); delete o.trims; } return pre ? rename(o, s => s.startsWith(pre) ? s.slice(pre.length) : s) : o; };

// list: [{ pre, kind, g }], the main garment first. Trousers go under shirts, jackets over everything.
export function combine(list) {
  if (list.length < 2) return list[0].g; const order = list.map((q, i) => [rankOf(q.kind), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(q => q[1]), out = clone(list[0].g);
  const raise = (p, i, kind) => { const up = order.indexOf(i) * 4; if (!up) return; p.layer = (p.layer || 0) + up; if (rankOf(kind) > 1 && p.place) p.place.gap = (p.place.gap ?? 2) + 0.5; };
  for (const p of out.pieces) raise(p, 0, list[0].kind); out.buttons ??= []; out.studs ??= [];
  list.slice(1).forEach((q, k) => { const g = rename(q.g, s => q.pre + s); for (const p of g.pieces) { raise(p, k + 1, q.kind); } out.pieces.push(...g.pieces); out.seams.push(...g.seams); out.buttons.push(...(g.buttons || [])); out.studs.push(...(g.studs || [])); for (const k of ['tacks', 'pads']) if (g[k]?.length) out[k] = [...(out[k] || []), ...g[k]]; Object.assign(out.fabrics, g.fabrics); (out.trims ??= {})[q.pre] = pick(q.g); }); return out;
}
