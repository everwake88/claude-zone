// Several garments on one body. The first keeps its plain names; the ids of the others start with g2_, g3_…
import { clone, parseRef } from './pattern.js';

export const owner = id => /^g\d+_/.exec(id)?.[0] || '';
const RANK = { sweatshirt: 2, hoodie: 2, bomber: 3, puffer: 4, trousers: 0, jeans: 0, wide: 0, joggers: 0, shorts: 0, pencil: 0, aline: 0, circle: 0 };
const ref = (r, f) => r.replace(/^(-?)(.*)$/, (_, m, s) => m + f(s)), refOwner = r => owner(parseRef(r).piece);
const keys = (o, f) => o && Object.fromEntries(Object.entries(o).map(([k, v]) => [f(k), v]));

function rename(g, f) {
  const o = clone(g); for (const p of o.pieces) { p.id = f(p.id); p.fabric = f(p.fabric); for (const k of ['pair', 'patchOf', 'liningOf']) if (p[k]) p[k] = f(p[k]); if (typeof p.place?.group === 'string') p.place.group = f(p.place.group); }
  for (const s of o.seams) { s.id = f(s.id); s.a = s.a.map(r => ref(r, f)); s.b = s.b.map(r => ref(r, f)); } for (const b of o.buttons || []) { b.a.piece = f(b.a.piece); b.b.piece = f(b.b.piece); } for (const b of o.studs || []) b.piece = f(b.piece);
  o.fabrics = keys(o.fabrics, f); if (o.shrink) o.shrink = keys(o.shrink, f); if (o.rules) o.rules = keys(o.rules, f); if (o.poms) for (const q of o.poms) q.refs = q.refs.map(r => ref(r, f)); return o;
}
const filter = (g, keep) => {
  const o = { ...g, pieces: g.pieces.filter(p => keep(owner(p.id))), seams: g.seams.filter(s => keep(refOwner(s.a[0])) && keep(refOwner(s.b[0]))), buttons: (g.buttons || []).filter(b => keep(owner(b.a.piece))), studs: (g.studs || []).filter(b => keep(owner(b.piece))), fabrics: Object.fromEntries(Object.entries(g.fabrics).filter(([k]) => keep(owner(k)))) };
  for (const k of ['rules', 'shrink']) if (g[k]) o[k] = Object.fromEntries(Object.entries(g[k]).filter(([q]) => keep(owner(q)))); if (g.poms) o.poms = g.poms.filter(q => keep(refOwner(q.refs[0]))); return o;
};
export const without = (g, pre) => filter(g, o => o !== pre);
// one garment on its own, under its plain names again
export const only = (g, pre) => { const o = filter(g, k => k === pre); return pre ? rename(o, s => s.startsWith(pre) ? s.slice(pre.length) : s) : o; };

// list: [{ pre, kind, g }], the main garment first. Trousers go under shirts, jackets over everything.
export function combine(list) {
  if (list.length < 2) return list[0].g; const order = list.map((q, i) => [RANK[q.kind] ?? 1, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(q => q[1]), out = clone(list[0].g);
  const raise = (p, i, kind) => { const up = order.indexOf(i) * 4; if (!up) return; p.layer = (p.layer || 0) + up; if ((RANK[kind] ?? 1) > 1 && p.place) p.place.gap = (p.place.gap ?? 2) + 0.5; };
  for (const p of out.pieces) raise(p, 0, list[0].kind); out.buttons ??= []; out.studs ??= [];
  list.slice(1).forEach((q, k) => { const g = rename(q.g, s => q.pre + s); for (const p of g.pieces) { raise(p, k + 1, q.kind); } out.pieces.push(...g.pieces); out.seams.push(...g.seams); out.buttons.push(...(g.buttons || [])); out.studs.push(...(g.studs || [])); Object.assign(out.fabrics, g.fabrics); }); return out;
}
