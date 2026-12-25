// The pattern table: draws the pieces on marking paper and edits them.
import { along, area, bounds, chainLength, clone, distSeg, edgeCurve, flattenEdge, inside, mirrorPiece, notches, allowanceOutline, outline, parseRef, polyLen, refKey, refPolyline, splitEdge } from './pattern.js';
import { fabricOf } from './fabrics.js';
import { stitchPaths } from './view3d.js';
import { loadImage } from './textures.js';

const inner = p => p.liningOf ? 1 : p.bondOf ? 2 : 0; // on a fresh table the outside comes first, then the lining, then what is hidden inside

const rot = (x, y, a) => { const c = Math.cos(a), s = Math.sin(a); return [c * x - s * y, s * x + c * y]; };
export const SEAM_HUES = ['#A33B32', '#2E7D5B', '#8A6B23', '#2C6E9B', '#7B4B94', '#B25C1E', '#3E6B6F', '#8E3B63'];

export class Plan {
  constructor(canvas, hooks) {
    this.c = canvas; this.x = canvas.getContext('2d'); this.h = hooks; this.z = 5; this.ox = 0; this.oy = 0; this.tool = 'select'; this.sel = null; this.hover = null; this.ptr = new Map(); this.show = { allowance: true, seams: true, names: true, stitches: true, grade: false }; this.draftPts = null; this.sew = null; this.grade = null;
    this.ink = '#0B222E'; const on = (e, f, o) => canvas.addEventListener(e, f, o);
    on('pointerdown', e => this.down(e)); on('pointermove', e => this.moveTo(e)); on('pointerup', e => this.up(e)); on('pointercancel', e => this.up(e)); on('pointerleave', () => { if (this.hover) { this.hover = null; this.draw(); } }); on('dblclick', e => this.dbl(e)); on('contextmenu', e => e.preventDefault());
    on('wheel', e => { e.preventDefault(); const p = this.pt(e); if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) >= 40 && !e.shiftKey && e.deltaX === 0) this.zoomAt(p, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016))); else { this.ox -= e.deltaX; this.oy -= e.deltaY; } this.draw(); }, { passive: false });
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement); this.resize();
  }
  resize() { const b = this.c.parentElement.getBoundingClientRect(), d = Math.min(3, devicePixelRatio || 1); if (b.width < 2 || b.height < 2) return; const first = !this.w; this.w = b.width; this.hgt = b.height; this.c.width = b.width * d; this.c.height = b.height * d; this.d = d; if ((first || this.unfit) && this.g) this.fit(); else this.draw(); }
  set(g, { keep } = {}) { this.g = g; this.place(); if (!keep) { this.sel = null; this.fit(); } else { if (this.sel && !this.valid(this.sel)) this.sel = null; this.draw(); } }
  valid(s) { const p = this.piece(s.piece); if (!p) return false; if (s.kind === 'edge' || s.kind === 'point') return !!this.poly(p, s).find(q => q.id === s.id || s.i != null); if (s.kind === 'line') return !!p.lines?.find(l => l.id === s.line); return true; }
  piece(id) { return this.g?.pieces.find(p => p.id === id); }
  poly(p, s) { return s.line ? p.lines.find(l => l.id === s.line)?.pts || [] : p.pts; }
  // lay new pieces out in rows, bodies first
  place() {
    const g = this.g, todo = g.pieces.filter(p => !p.at); if (!todo.length) return; const span = l => l.reduce((e, p) => { const b = bounds(allowanceOutline(p)); return { x0: Math.min(e.x0, p.at.x + b.x0), y0: Math.min(e.y0, p.at.y + b.y0), x1: Math.max(e.x1, p.at.x + b.x1), y1: Math.max(e.y1, p.at.y + b.y1) }; }, { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 }), old = g.pieces.some(p => p.at) && span(g.pieces.filter(p => p.at));
    const boxes = todo.map(p => ({ p, b: bounds(allowanceOutline(p)) })), tot = boxes.reduce((s, q) => s + (q.b.w + 5) * (q.b.h + 7), 0), W = Math.max(Math.sqrt(tot * 1.15), ...boxes.map(q => q.b.w)); let x = 0, y = 0, row = [], h = 0;
    const flush = () => { let k = 0; for (const q of row) { q.p.at = { x: k - q.b.x0, y: y - q.b.y1 - (h - q.b.h) * 0 , r: 0 }; k += q.b.w + 5; } y -= h + 7; x = 0; row = []; h = 0; };
    for (const q of boxes.sort((a, b) => inner(a.p) - inner(b.p) || Math.round((b.b.h - a.b.h) / 12))) { if (row.length && x + q.b.w > W) flush(); row.push(q); x += q.b.w + 5; h = Math.max(h, q.b.h); } flush();
    if (old) { // beside or below what is already there, whichever can be shown larger
      const e = span(todo), w = e.x1 - e.x0, t = e.y1 - e.y0, ow = old.x1 - old.x0, ot = old.y1 - old.y0, A = (this.w || 1) / (this.hgt || 1), beside = Math.max((ow + 14 + w) / A, Math.max(ot, t)) < Math.max(Math.max(ow, w) / A, ot + 8 + t);
      const dx = beside ? old.x1 + 14 - e.x0 : old.x0 - e.x0, dy = beside ? old.y1 - e.y1 : old.y0 - 8 - e.y1; for (const p of todo) { p.at.x += dx; p.at.y += dy; }
    }
  }
  extent() { const e = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 }; for (const p of this.g.pieces) for (const q of allowanceOutline(p)) { const [x, y] = this.toW(p, q[0], q[1]); e.x0 = Math.min(e.x0, x); e.x1 = Math.max(e.x1, x); e.y0 = Math.min(e.y0, y); e.y1 = Math.max(e.y1, y); } return e; }
  fit(pad = 34) { if (!this.g || !this.w) { this.unfit = true; return; } this.unfit = false; const e = this.g.pieces.length ? this.extent() : { x0: 0, y0: 0, x1: 130, y1: 110 }, tb = this.insets || { top: 0, bottom: 0 }; const H = this.hgt - tb.top - tb.bottom; this.z = Math.max(0.3, Math.min(24, (this.w - pad * 2) / (e.x1 - e.x0), (H - pad * 2) / (e.y1 - e.y0))); this.ox = this.w / 2 - (e.x0 + e.x1) / 2 * this.z; this.oy = tb.top + H / 2 + (e.y0 + e.y1) / 2 * this.z; this.draw(); }
  toW(p, x, y) { const a = p.at, [u, v] = rot(x, y, (a.r || 0) * Math.PI / 180); return [u + a.x, v + a.y]; }
  toP(p, x, y) { const a = p.at; return rot(x - a.x, y - a.y, -(a.r || 0) * Math.PI / 180); }
  S(x, y) { return [this.ox + x * this.z, this.oy - y * this.z]; }
  W(p) { return [(p[0] - this.ox) / this.z, (this.oy - p[1]) / this.z]; }
  PS(p, x, y) { return this.S(...this.toW(p, x, y)); }
  pt(e) { const r = this.c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  zoomAt(p, k) { const z = Math.max(0.6, Math.min(60, this.z * k)); k = z / this.z; this.ox = p[0] - (p[0] - this.ox) * k; this.oy = p[1] - (p[1] - this.oy) * k; this.z = z; }

  // ---- drawing ----
  draw() { if (this.queued) return; this.queued = true; requestAnimationFrame(() => { this.queued = false; this.paint(); }); }
  path(p, pts, close = true) { const x = this.x; x.beginPath(); pts.forEach((q, i) => { const s = this.PS(p, q[0], q[1]); i ? x.lineTo(...s) : x.moveTo(...s); }); if (close) x.closePath(); }
  paper() { // alphanumeric marking paper, 5 cm pitch
    const x = this.x, z = this.z, step = z < 1.4 ? 20 : z < 3 ? 10 : 5; x.fillStyle = '#FBFCFC'; x.fillRect(0, 0, this.w, this.hgt); const a = this.W([0, this.hgt]), b = this.W([this.w, 0]); x.fillStyle = '#B9C6CC'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = '9px ' + this.font;
    for (let i = Math.ceil(a[0] / step); i * step <= b[0]; i++) for (let j = Math.ceil(a[1] / step); j * step <= b[1]; j++) { const s = this.S(i * step, j * step); if ((i & 1) || (j & 1)) { x.fillRect(s[0] - 0.75, s[1] - 0.75, 1.5, 1.5); } else x.fillText(((j / 2) & 1) ? String(((i / 2 % 9) + 9) % 9 + 1) : String.fromCharCode(65 + ((i / 2 % 26) + 26) % 26), s[0], s[1]); }
  }
  get font() { return this._f ??= getComputedStyle(document.body).fontFamily; }
  paint() {
    if (!this.w) return; const x = this.x, g = this.g; x.setTransform(this.d, 0, 0, this.d, 0, 0); this.paper(); if (!g) return; x.lineJoin = x.lineCap = 'round'; const nt = notches(g), order = [...g.pieces].sort((a, b) => (this.isSel(a.id) ? 1 : 0) - (this.isSel(b.id) ? 1 : 0));
    if (this.grade && this.show.grade) for (const [n, q] of Object.entries(this.grade)) for (const p of q.pieces) { const me = this.piece(p.id); if (!me) continue; x.save(); this.path(me, outline(p, 12)); x.strokeStyle = 'rgba(138,107,35,.55)'; x.lineWidth = 0.9; x.stroke(); const b = outline(p, 4)[0], s = this.PS(me, b[0], b[1]); x.fillStyle = '#8A6B23'; x.font = '10px ' + this.font; x.textAlign = 'center'; if (this.z > 2.4) x.fillText(n, s[0], s[1] + 8); x.restore(); }
    for (const p of order) {
      const sel = this.isSel(p.id), f = fabricOf(g, p.fabric), o = outline(p, 20), hov = this.hover?.piece === p.id;
      if (this.show.allowance) { this.path(p, allowanceOutline(p)); x.fillStyle = 'rgba(255,255,255,.92)'; x.fill(); x.setLineDash([4, 3]); x.strokeStyle = '#8FA2AB'; x.lineWidth = 1; x.stroke(); x.setLineDash([]); }
      this.path(p, o); x.fillStyle = '#fff'; x.fill(); x.globalAlpha = p.hidden ? 0.05 : 0.24; x.fillStyle = f.color || '#ccc'; x.fill(); x.globalAlpha = 1; if (sel) { x.fillStyle = 'rgba(184,145,63,.10)'; x.fill(); } x.strokeStyle = this.ink; x.lineWidth = sel ? 1.8 : hov ? 1.5 : 1.1; x.stroke();
      if (this.show.stitches && this.z > 2.2) { x.strokeStyle = 'rgba(11,34,46,.42)'; x.lineWidth = 0.8; x.beginPath(); for (const s of stitchPaths(g, p)) for (const [a, b] of s.dashes) { x.moveTo(...this.PS(p, ...a)); x.lineTo(...this.PS(p, ...b)); } x.stroke(); }
      for (const l of p.lines || []) { if (l.kind === 'stitch' && !sel) x.strokeStyle = 'rgba(11,34,46,.30)'; else x.strokeStyle = l.kind === 'hole' ? '#A33B32' : 'rgba(11,34,46,.6)'; x.lineWidth = 1; x.setLineDash(l.kind === 'fold' ? [7, 3, 1.5, 3] : l.kind === 'hole' ? [] : [5, 3]); const n = l.closed ? l.pts.length : l.pts.length - 1; for (let i = 0; i < n; i++) { this.path(p, flattenEdge(l.pts, i, !!l.closed, 16), false); x.stroke(); } x.setLineDash([]); }
      x.strokeStyle = this.ink; x.lineWidth = 1.2; x.beginPath(); for (const n of nt[p.id] || []) { x.moveTo(...this.PS(p, n.x, n.y)); x.lineTo(...this.PS(p, n.x + n.nx * 0.7, n.y + n.ny * 0.7)); } x.stroke();
      for (const d of p.decals || []) { const s = this.PS(p, d.x, d.y), w = d.w * this.z, i = this.img(d.src), h = i?.width ? w * i.height / i.width : w; x.save(); x.translate(...s); x.rotate(-((d.rot || 0) + (p.at.r || 0)) * Math.PI / 180); x.globalAlpha = 0.85; if (i?.width) x.drawImage(i, -w / 2, -h / 2, w, h); if (this.sel?.kind === 'decal' && this.sel.piece === p.id && this.sel.id === d.id) { x.globalAlpha = 1; x.strokeStyle = '#B8913F'; x.lineWidth = 1.5; x.strokeRect(-w / 2, -h / 2, w, h); } x.restore(); }
      this.label(p, f, sel);
    }
    x.fillStyle = '#fff'; x.strokeStyle = this.ink; x.lineWidth = 1; for (const b of [...(g.buttons || []).flatMap(b => [b.a, b.b]), ...(g.studs || [])]) { const p = this.piece(b.piece); if (!p) continue; const s = this.PS(p, b.x, b.y); x.beginPath(); x.arc(s[0], s[1], Math.max(2, 0.55 * this.z), 0, 7); x.fill(); x.stroke(); }
    if (this.show.seams) this.drawSeams(); this.drawSel(); this.drawTool();
  }
  img(src) { const m = this.imgs ??= new Map(); if (!m.has(src)) { m.set(src, null); loadImage(src).then(i => { m.set(src, i); this.draw(); }).catch(() => {}); } return m.get(src); }
  label(p, f, sel) {
    const x = this.x, o = outline(p, 6), b = bounds(o), wpx = b.w * this.z, hpx = b.h * this.z; if (wpx < 34 || hpx < 14 || !this.show.names) return; let c = this.centre(p, o); const s = this.PS(p, ...c), name = p.name[this.h.lang()] || p.name.en || p.id, font = z => `${sel ? 600 : 500} ${z}px ${this.font}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.direction = this.h.lang() === 'ar' ? 'rtl' : 'ltr'; x.font = font(13); const full = x.measureText(name).width, size = Math.min(13, 13 * wpx * 0.86 / full), w = full * size / 13; if (size < 9.5) return; x.font = font(size);
    if (hpx > 60) { const a = ((p.grain || 0) + (p.at.r || 0) + 90) * Math.PI / 180, L = Math.min(hpx, wpx) * 0.17 + 10, dx = Math.cos(a), dy = -Math.sin(a), gx = s[0], gy = s[1] + size * 2.1 + L; x.strokeStyle = 'rgba(11,34,46,.5)'; x.lineWidth = 1; x.beginPath(); for (const k of [1, -1]) { const ex = gx + dx * L * k, ey = gy + dy * L * k; x.moveTo(gx, gy); x.lineTo(ex, ey); x.moveTo(ex - (dx * 5 - dy * 3) * k, ey - (dy * 5 + dx * 3) * k); x.lineTo(ex, ey); x.lineTo(ex - (dx * 5 + dy * 3) * k, ey - (dy * 5 - dx * 3) * k); } x.stroke(); }
    x.fillStyle = this.ink; x.fillText(name, s[0], s[1]); if (hpx > 60 && wpx > 90) { x.font = `400 ${size - 1.5}px ${this.font}`; x.fillStyle = '#51666F'; const n = f.name[this.h.lang()] || f.name.en; if (x.measureText(n).width < wpx) x.fillText(n, s[0], s[1] + size * 1.35); } x.direction = 'ltr';
  }
  centre(p, o) { const a = area(o) || 1; let cx = 0, cy = 0; for (let i = 0; i < o.length; i++) { const q = o[i], r = o[(i + 1) % o.length], k = q[0] * r[1] - r[0] * q[1]; cx += (q[0] + r[0]) * k; cy += (q[1] + r[1]) * k; } return [cx / 6 / a, cy / 6 / a]; }
  isSel(id) { return this.sel?.piece === id || this.sel?.more?.includes(id); }
  refPath(r) { const q = parseRef(r), p = this.piece(q.piece); if (!p) return null; const l = refPolyline(this.g, r); return l && { p, l }; }
  drawSeams() {
    const x = this.x, e = this.sel?.kind === 'edge' ? this.refOf(this.sel) : null; this.g.seams.forEach((s, i) => { if (s.patch && this.z < 4) return; const on = e && [...s.a, ...s.b].some(r => refKey(r) === e), col = SEAM_HUES[i % SEAM_HUES.length]; for (const r of [...s.a, ...s.b]) { const q = this.refPath(r); if (!q) continue; x.strokeStyle = col; x.globalAlpha = on ? 1 : this.tool === 'sew' ? 0.8 : 0.42; x.lineWidth = on ? 3.4 : 2; this.path(q.p, inset(q.l, (r[0] === '-' ? -1 : 1) * 2.4 / this.z), false); x.stroke(); }
      if (on || this.tool === 'sew' && !s.patch) { const A = this.refPath(s.a[0]), B = this.refPath(s.b[0]), Z = this.refPath(s.a.at(-1)), Y = this.refPath(s.b.at(-1)); if (A && B && Z && Y) { x.globalAlpha = on ? 0.9 : 0.35; x.lineWidth = 1; x.setLineDash([3, 3]); x.beginPath(); for (const [u, v] of [[[A.p, A.l[0]], [B.p, B.l[0]]], [[Z.p, Z.l.at(-1)], [Y.p, Y.l.at(-1)]]]) { x.moveTo(...this.PS(u[0], ...u[1])); x.lineTo(...this.PS(v[0], ...v[1])); } x.stroke(); x.setLineDash([]); } } x.globalAlpha = 1; });
  }
  refOf(s) { return s.line ? `${s.piece}/${s.line}:${s.i}` : `${s.piece}:${s.id}`; }
  edgeIndex(s) { const p = this.piece(s.piece); return s.line ? s.i : p.pts.findIndex(q => q.id === s.id); }
  drawSel() {
    const x = this.x, s = this.sel, gold = '#B8913F'; if (this.hover?.kind === 'edge' && !(s?.kind === 'edge' && s.id === this.hover.id && s.piece === this.hover.piece && s.i === this.hover.i)) { const p = this.piece(this.hover.piece); if (p) { this.path(p, flattenEdge(this.poly(p, this.hover), this.edgeIndex(this.hover), !this.hover.line || this.closed(p, this.hover), 20), false); x.strokeStyle = gold; x.globalAlpha = 0.55; x.lineWidth = 4; x.stroke(); x.globalAlpha = 1; } }
    if (!s) return; const ids = [s.piece, ...(s.more || [])]; for (const id of ids) { const p = this.piece(id); if (!p) continue; const lists = [{ pts: p.pts, closed: true }, ...(p.lines || []).filter(l => l.kind !== 'quilt').map(l => ({ pts: l.pts, line: l.id, closed: !!l.closed }))];
      if (s.kind === 'edge' && id === s.piece) { const q = this.poly(p, s), i = this.edgeIndex(s), f = flattenEdge(q, i, this.closed(p, s), 20); this.path(p, f, false); x.strokeStyle = gold; x.lineWidth = 3.2; x.stroke(); const m = along(f, 0.5), a = this.PS(p, ...m); this.tag(a[0], a[1], this.h.num(polyLen(f)) + ' cm'); if (q[i].c1 || q[i].c2) { const c = edgeCurve(q, i, this.closed(p, s)); for (const [u, v] of [[0, 1], [3, 2]]) { const A = this.PS(p, ...c[u]), B = this.PS(p, ...c[v]); x.strokeStyle = '#8A6B23'; x.lineWidth = 1; x.beginPath(); x.moveTo(...A); x.lineTo(...B); x.stroke(); x.beginPath(); x.arc(...B, 4.5, 0, 7); x.fillStyle = '#fff'; x.fill(); x.stroke(); } } }
      for (const L of lists) for (const [i, q] of L.pts.entries()) { const a = this.PS(p, q.x, q.y), on = s.kind === 'point' && id === s.piece && (s.line || null) === (L.line || null) && s.i === i; x.beginPath(); x.rect(a[0] - (on ? 5 : 3.5), a[1] - (on ? 5 : 3.5), on ? 10 : 7, on ? 10 : 7); x.fillStyle = on ? gold : '#fff'; x.fill(); x.strokeStyle = this.ink; x.lineWidth = 1.2; x.stroke(); } }
  }
  closed(p, s) { return s.line ? !!p.lines.find(l => l.id === s.line)?.closed : true; }
  tag(a, b, t) { const x = this.x; x.font = '600 12px ' + this.font; const w = x.measureText(t).width + 12; x.fillStyle = this.ink; x.beginPath(); x.roundRect(a - w / 2, b - 30, w, 20, 4); x.fill(); x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(t, a, b - 19.5); }
  drawTool() {
    const x = this.x, m = this.cur; if (this.draftPts?.length) { x.strokeStyle = '#8A6B23'; x.lineWidth = 1.6; x.beginPath(); this.draftPts.forEach((q, i) => { const a = this.S(q.x, q.y); i ? x.lineTo(...a) : x.moveTo(...a); }); if (m) x.lineTo(...this.S(...m)); x.stroke(); for (const q of this.draftPts) { const a = this.S(q.x, q.y); x.fillStyle = '#fff'; x.fillRect(a[0] - 3.5, a[1] - 3.5, 7, 7); x.strokeRect(a[0] - 3.5, a[1] - 3.5, 7, 7); } if (m) { const q = this.draftPts.at(-1), a = this.S(...m); this.tag(a[0], a[1], this.h.num(Math.hypot(m[0] - q.x, m[1] - q.y)) + ' cm'); } }
    if (this.box) { const [a, b] = this.box.map(q => this.S(...q)); x.strokeStyle = '#8A6B23'; x.lineWidth = 1.4; x.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])); this.tag((a[0] + b[0]) / 2, Math.min(a[1], b[1]), `${this.h.num(Math.abs(this.box[0][0] - this.box[1][0]))} × ${this.h.num(Math.abs(this.box[0][1] - this.box[1][1]))} cm`); }
    if (this.sew) { const q = this.refPath(this.sew.ref); if (q) { this.path(q.p, q.l, false); x.strokeStyle = '#2E7D5B'; x.lineWidth = 4; x.stroke(); if (this.curS) { x.setLineDash([4, 3]); x.lineWidth = 1.4; x.beginPath(); x.moveTo(...this.PS(q.p, ...along(q.l, 0.5))); x.lineTo(...this.curS); x.stroke(); x.setLineDash([]); } } }
    if (this.ruler) { const [a, b] = this.ruler, A = this.S(...a), B = this.S(...b); x.strokeStyle = '#A33B32'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(...A); x.lineTo(...B); x.stroke(); for (const q of [A, B]) { x.beginPath(); x.arc(...q, 3, 0, 7); x.fillStyle = '#A33B32'; x.fill(); } this.tag((A[0] + B[0]) / 2, (A[1] + B[1]) / 2, this.h.num(Math.hypot(a[0] - b[0], a[1] - b[1])) + ' cm'); }
    if (this.mark3) { const p = this.piece(this.mark3.piece); if (p) { const a = this.PS(p, ...this.mark3.xy); x.strokeStyle = '#A33B32'; x.lineWidth = 1.5; x.beginPath(); x.arc(...a, 6, 0, 7); x.moveTo(a[0] - 9, a[1]); x.lineTo(a[0] + 9, a[1]); x.moveTo(a[0], a[1] - 9); x.lineTo(a[0], a[1] + 9); x.stroke(); } }
  }

  // ---- hit testing ----
  hit(s, touch) {
    if (!this.g) return null; const R = touch ? 18 : 8, W = this.W(s), near = (p, x, y, r = R) => { const a = this.PS(p, x, y); return Math.hypot(a[0] - s[0], a[1] - s[1]) < r; }, sel = this.sel, sp = sel && this.piece(sel.piece);
    if (sp && this.tool === 'select') { if (sel.kind === 'edge') { const q = this.poly(sp, sel), i = this.edgeIndex(sel); if (i >= 0 && (q[i].c1 || q[i].c2)) { const c = edgeCurve(q, i, this.closed(sp, sel)); if (near(sp, ...c[1])) return { ...sel, kind: 'handle', which: 'c1', i }; if (near(sp, ...c[2])) return { ...sel, kind: 'handle', which: 'c2', i }; } }
      for (const d of sp.decals || []) { const [u, v] = this.toP(sp, ...W); if (Math.abs(u - d.x) < d.w / 2 && Math.abs(v - d.y) < d.w / 2) return { kind: 'decal', piece: sp.id, id: d.id }; } }
    const ps = [...this.g.pieces].reverse().sort((a, b) => (this.isSel(b.id) ? 1 : 0) - (this.isSel(a.id) ? 1 : 0));
    if (this.tool !== 'sew') for (const p of ps) if (this.isSel(p.id) || this.tool === 'point') for (const L of [{ pts: p.pts }, ...(p.lines || []).filter(l => l.kind !== 'quilt').map(l => ({ pts: l.pts, line: l.id }))]) for (const [i, q] of L.pts.entries()) if (near(p, q.x, q.y, touch ? 16 : 7)) return { kind: 'point', piece: p.id, id: q.id, i, line: L.line };
    let best = null, bd = R * 0.9 / this.z; for (const p of ps) { const [u, v] = this.toP(p, ...W); for (const L of [{ pts: p.pts, closed: true }, ...(p.lines || []).filter(l => l.kind !== 'quilt').map(l => ({ pts: l.pts, line: l.id, closed: !!l.closed }))]) for (let i = 0; i < (L.closed ? L.pts.length : L.pts.length - 1); i++) { const f = flattenEdge(L.pts, i, L.closed, 16); let run = 0; const tot = polyLen(f); for (let k = 1; k < f.length; k++) { const q = distSeg([u, v], f[k - 1], f[k]), l = Math.hypot(f[k][0] - f[k - 1][0], f[k][1] - f[k - 1][1]); if (q.d < bd - (this.isSel(p.id) ? 0 : 0.01)) { bd = q.d; best = { kind: 'edge', piece: p.id, id: L.pts[i].id, i, line: L.line, t: (run + q.t * l) / (tot || 1) }; } run += l; } } }
    if (best) return best; let bp = null, ba = 1e9; for (const p of ps) { const o = outline(p, 8), [u, v] = this.toP(p, ...W); if (inside(o, u, v)) { const a = Math.abs(area(o)); if (a < ba) { ba = a; bp = p; } } } return bp && { kind: 'piece', piece: bp.id };
  }
  select(s, quiet) { this.sel = s && { ...s }; if (!quiet) this.h.select(this.sel); this.draw(); }

  // ---- pointer ----
  down(e) {
    this.c.setPointerCapture?.(e.pointerId); const s = this.pt(e); this.ptr.set(e.pointerId, s); this.c.focus({ preventScroll: true }); if (this.ptr.size === 2) { this.cancelDrag(); const [a, b] = [...this.ptr.values()]; this.pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; return; } if (this.ptr.size > 2) return;
    const touch = e.pointerType === 'touch', W = this.W(s); if (e.button === 1 || e.button === 2 || this.tool === 'hand' || e.altKey || this.space) { this.drag = { kind: 'pan', s }; return; }
    if (!this.g) return; const T = this.tool, h = this.hit(s, touch);
    if (T === 'select') { if (h?.kind === 'piece' && e.shiftKey && this.sel) { const m = new Set([this.sel.piece, ...(this.sel.more || [])]); m.has(h.piece) && m.size > 1 ? m.delete(h.piece) : m.add(h.piece); const [a, ...r] = m; this.select({ kind: 'piece', piece: a, more: r }); return; } if (!h) { this.drag = { kind: 'pan', s, tap: true }; return; } const keep = h.kind === 'piece' && this.isSel(h.piece) && this.sel.more?.length; if (h.kind !== 'handle' && !keep) this.select(h.kind === 'edge' ? { kind: 'edge', piece: h.piece, id: h.id, i: h.i, line: h.line } : h); this.drag = { kind: h.kind, h, s, W, moved: false, touch, before: clone(this.g), start: clone(this.piece(h.piece)), ids: keep ? [this.sel.piece, ...this.sel.more] : [h.piece] }; }
    else if (T === 'point') { if (h?.kind === 'edge') { this.h.edit('addPoint', g => { const p = g.pieces.find(q => q.id === h.piece); insertPoint(g, p, h, h.t); }); this.select({ kind: 'point', piece: h.piece, line: h.line, i: h.i + 1, id: this.poly(this.piece(h.piece), h)[h.i + 1].id }); } else if (h) this.select(h); }
    else if (T === 'draw' || T === 'line') { const q = this.snap(W); if (T === 'line' && !this.draftPts) { const p = h && this.piece(h.piece); if (!p) return; this.linePiece = p.id; } if (this.draftPts?.length > 2) { const a = this.S(this.draftPts[0].x, this.draftPts[0].y); if (Math.hypot(a[0] - s[0], a[1] - s[1]) < (touch ? 22 : 11)) return this.finish(true); } (this.draftPts ??= []).push({ x: q[0], y: q[1] }); this.cur = q; this.draw(); }
    else if (T === 'rect' || T === 'dart' && false) { const q = this.snap(W); this.box = [q, q]; this.drag = { kind: 'box', s }; }
    else if (T === 'dart') { if (h?.kind === 'edge' && !h.line) { this.h.edit('dart', g => addDart(g, g.pieces.find(q => q.id === h.piece), h, 3, 9)); this.select({ kind: 'piece', piece: h.piece }); this.h.toolDone(); } }
    else if (T === 'measure') { this.ruler = [this.magnet(s, W), this.magnet(s, W)]; this.drag = { kind: 'ruler', s }; this.draw(); }
    else if (T === 'sew') { if (h?.kind !== 'edge') { this.sew = null; this.draw(); return; } const ref = this.refOf(h); if (!this.sew) { this.sew = { ref, t: h.t }; this.curS = s; this.h.hint('sew2'); } else if (this.sew.ref !== ref) { const a = this.sew; this.sew = null; this.h.edit('sew', g => { // sewn ends: the ends nearest to each click meet
            const free = r => { for (const q of g.seams) { q.a = q.a.filter(k => refKey(k) !== r); q.b = q.b.filter(k => refKey(k) !== r); } g.seams = g.seams.filter(q => q.a.length && q.b.length); }; free(a.ref); free(ref); g.seams.push({ id: 'u' + Date.now().toString(36), a: [a.ref], b: [(a.t < 0.5) === (h.t < 0.5) ? ref : '-' + ref], user: true }); }); this.h.hint('sewn'); this.select({ kind: 'edge', piece: h.piece, id: h.id, i: h.i, line: h.line }); } this.draw(); }
  }
  moveTo(e) {
    const s = this.pt(e); this.curS = s; if (this.ptr.has(e.pointerId)) this.ptr.set(e.pointerId, s); if (this.pinch && this.ptr.size >= 2) { const [a, b] = [...this.ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; this.ox += m[0] - this.pinch.m[0]; this.oy += m[1] - this.pinch.m[1]; this.zoomAt(m, d / this.pinch.d); this.pinch = { d, m }; this.draw(); return; }
    const W = this.W(s), d = this.drag; if (!d) { if (e.pointerType === 'touch') return; if (this.draftPts) { this.cur = this.snap(W, e.shiftKey); this.draw(); return; } const h = this.hit(s); const k = JSON.stringify(h && [h.kind, h.piece, h.id, h.i, h.line]); if (k !== this.hk) { this.hk = k; this.hover = h; this.c.style.cursor = this.tool === 'hand' ? 'grab' : this.tool !== 'select' ? (h?.kind === 'edge' || this.tool === 'draw' || this.tool === 'rect' || this.tool === 'measure' ? 'crosshair' : 'default') : h ? (h.kind === 'piece' || h.kind === 'decal' ? 'move' : 'pointer') : 'default'; this.draw(); } else if (this.sew) this.draw(); return; }
    if (d.kind === 'pan') { this.ox += s[0] - d.s[0]; this.oy += s[1] - d.s[1]; if (Math.hypot(s[0] - d.s[0], s[1] - d.s[1]) > 2) d.tap = false; d.s = s; this.draw(); return; }
    if (d.kind === 'box') { this.box[1] = this.snap(W); this.draw(); return; } if (d.kind === 'ruler') { this.ruler[1] = this.magnet(s, W); this.draw(); return; }
    if (!d.moved && Math.hypot(s[0] - d.s[0], s[1] - d.s[1]) < (d.touch ? 7 : 3)) return; d.moved = true; const p = this.piece(d.h.piece), o = d.start; let dx = W[0] - d.W[0], dy = W[1] - d.W[1]; if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    if (d.kind === 'piece') { for (const id of d.ids) { const q = this.piece(id), b = d.before.pieces.find(k => k.id === id); q.at = { ...b.at, x: b.at.x + dx, y: b.at.y + dy }; } this.draw(); return; }
    const [lx, ly] = rot(dx, dy, -(p.at.r || 0) * Math.PI / 180), r1 = v => Math.round(v * 10) / 10, pts = this.poly(p, d.h), src = d.h.line ? o.lines.find(l => l.id === d.h.line).pts : o.pts, n = pts.length;
    if (d.kind === 'decal') { const a = p.decals.find(k => k.id === d.h.id), b = o.decals.find(k => k.id === d.h.id); a.x = r1(b.x + lx); a.y = r1(b.y + ly); this.h.live('decal'); }
    else { const shift = (i, X, Y) => { const a = pts[i], b = src[i], pr = (i + n - 1) % n; a.x = r1(b.x + X); a.y = r1(b.y + Y); const ax = a.x - b.x, ay = a.y - b.y; if (b.c1) a.c1 = [b.c1[0] + ax, b.c1[1] + ay]; if (src[pr].c2) pts[pr].c2 = [src[pr].c2[0] + ax, src[pr].c2[1] + ay]; };
      if (d.kind === 'point') shift(d.h.i, lx, ly); else if (d.kind === 'edge') { const i = this.edgeIndex(d.h), j = (i + 1) % n; shift(i, lx, ly); shift(j, lx, ly); } else if (d.kind === 'handle') { const i = d.h.i, w = d.h.which, c = edgeCurve(src, i, this.closed(o, d.h)); pts[i].c1 ??= c[1]; pts[i].c2 ??= c[2]; pts[i][w] = [r1(c[w === 'c1' ? 1 : 2][0] + lx), r1(c[w === 'c1' ? 1 : 2][1] + ly)]; }
      this.mirrorEdit(p, d.h); this.h.live('shape'); }
    this.draw();
  }
  // pieces cut as a pair stay each other's mirror image
  mirrorEdit(p) { if (!p.pair || p.unlinked) return; const q = this.piece(p.pair); if (q) syncPair(p, q); }
  up(e) {
    this.ptr.delete(e.pointerId); if (this.pinch) { if (this.ptr.size < 2) this.pinch = null; return; } const d = this.drag; this.drag = null; if (!d) return;
    if (d.kind === 'pan') { if (d.tap && this.sel) this.select(null); return; } if (d.kind === 'box') { const [a, b] = this.box; this.box = null; const w = Math.abs(a[0] - b[0]), h = Math.abs(a[1] - b[1]); if (w > 1 && h > 1) this.h.newPiece([[0, 0], [w, 0], [w, h], [0, h]].map(q => ({ x: q[0] - w / 2, y: q[1] })), { x: Math.min(a[0], b[0]) + w / 2, y: Math.min(a[1], b[1]) }); this.draw(); return; }
    if (d.kind === 'ruler') { this.draw(); return; } if (d.moved) { this.h.commit(d.before, d.kind === 'piece' ? 'layout' : d.kind === 'decal' ? 'decal' : 'shape'); this.h.select(this.sel); }
  }
  cancelDrag() { if (this.drag?.before && this.drag.moved) this.h.restore(this.drag.before); this.drag = null; this.box = null; }
  dbl(e) { if (this.draftPts) { this.draftPts.pop(); this.finish(this.tool === 'draw'); return; } const h = this.hit(this.pt(e)); if (!h) this.fit(); }
  snap(W, axis) { let [x, y] = W; const q = this.draftPts?.at(-1); if (axis && q) { if (Math.abs(x - q.x) > Math.abs(y - q.y)) y = q.y; else x = q.x; } return [Math.round(x * 2) / 2, Math.round(y * 2) / 2]; }
  magnet(s, W) { for (const p of this.g.pieces) for (const q of p.pts) { const a = this.PS(p, q.x, q.y); if (Math.hypot(a[0] - s[0], a[1] - s[1]) < 10) return this.toW(p, q.x, q.y); } return W; }
  finish(close) { const q = this.draftPts; this.draftPts = null; this.cur = null; if (this.tool === 'draw' && q?.length > 2) { const c = q.reduce((a, b) => [a[0] + b.x / q.length, a[1] + b.y / q.length], [0, 0]); this.h.newPiece(q.map(k => ({ x: k.x - c[0], y: k.y - c[1] })), { x: c[0], y: c[1] }); } else if (this.tool === 'line' && q?.length > 1) { const id = this.linePiece, p = this.piece(id), pts = q.map((k, i) => { const [x, y] = this.toP(p, k.x, k.y); return { id: 'p' + i, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }; }); this.h.edit('line', g => { const r = g.pieces.find(k => k.id === id), l = { id: 'l' + Date.now().toString(36), kind: 'internal', pts, closed: !!close && pts.length > 2 }; (r.lines ??= []).push(l); this.sel = { kind: 'line', piece: id, line: l.id }; }); this.h.select(this.sel); } this.h.toolDone(); this.draw(); }
  setTool(t) { this.tool = t; this.draftPts = null; this.sew = null; this.box = null; this.ruler = null; this.hk = null; this.c.style.cursor = t === 'hand' ? 'grab' : ''; this.draw(); }
}
const inset = (l, d) => l.map((p, i) => { const a = l[Math.max(0, i - 1)], b = l[Math.min(l.length - 1, i + 1)], n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [p[0] - (b[1] - a[1]) / n * d, p[1] + (b[0] - a[0]) / n * d]; });

// ---- edits shared with the panels ----
// The other half of a pair takes over every change, mirrored. A pocket keeps its own side: one that is there on both sides has a name and an order of
// corners of its own over there, which its seams know, and one that is only on one side stays alone
const onPatch = l => l.patch || /^(pocket|chest|cargo|flap|band)/.test(l.id), across = id => id.replace(/[LR](?=$|Flap$)/, c => c === 'L' ? 'R' : 'L');
export function syncPair(p, q) {
  const m = mirrorPiece(p, q.id, q.name), way = sameWay(p, q), old = q.lines || [], stay = new Set(old.filter(l => l.solo)), out = []; q.pts = way ? m.pts.map(k => ({ ...k, id: ends(k.id) })) : m.pts; q.grain = m.grain;
  for (const l of m.lines) { if (l.solo) continue; const twin = old.find(k => k.id === l.id); const o = twin || onPatch(l) && old.find(k => k.id === across(l.id)); if (o) out.push(inOrder(l, o)); else if (!onPatch(l)) out.push(l); }
  for (const l of old) if (onPatch(l) && !out.some(k => k.id === l.id)) stay.add(l);
  q.lines = [...out, ...stay];
}
// Halves cut from one strip, such as an open hem band, are both drawn the same way round: there the left end of one is the right end of the other
const ends = id => id === 'l' ? 'r' : id === 'r' ? 'l' : id;
function sameWay(p, q) { const a = p.pts.map(k => k.id), b = q.pts.map(k => k.id).filter(k => a.includes(k)), c = a.filter(k => b.includes(k)); if (c.length < 3) return false; const i = b.indexOf(c[0]); return b[(i + 1) % b.length] === c[1]; }
const over = (p, q, id) => sameWay(p, q) ? ends(id) : id;
// a mirrored line, walked the way its own side walks it, because seams count its edges from there
function inOrder(l, o) {
  const A = l.pts, n = A.length; if (o.pts.length !== n) return { ...l, id: o.id }; const mid = L => [L.reduce((s, q) => s + q.x, 0) / n, L.reduce((s, q) => s + q.y, 0) / n], a = mid(A), b = mid(o.pts), at = (d, s, k) => A[(((d > 0 ? k : n - 1 - k) + s) % n + n) % n]; let best = 1e9, d = 1, s = 0;
  for (const e of [1, -1]) for (let t = 0; t < (l.closed ? n : 1); t++) { let sum = 0; for (let k = 0; k < n; k++) { const u = at(e, t, k), v = o.pts[k]; sum += (u.x - a[0] - v.x + b[0]) ** 2 + (u.y - a[1] - v.y + b[1]) ** 2; } if (sum < best - 1e-6) { best = sum; d = e; s = t; } }
  return { ...l, id: o.id, ...(d < 0 && l.turn && { turn: -l.turn }), pts: o.pts.map((v, k) => { const p = at(d, s, k), e = d > 0 ? p : at(d, s, k + 1), last = !l.closed && k === n - 1, q = { ...p, id: v.id }; for (const c of ['c1', 'c2', 'elastic', 'stitch', 'sa']) delete q[c]; if (last) return q; for (const c of ['elastic', 'stitch', 'sa']) if (e[c] !== undefined) q[c] = e[c]; const [f, g] = d > 0 ? [e.c1, e.c2] : [e.c2, e.c1]; if (f) q.c1 = f; if (g) q.c2 = g; return q; }) };
}
const uid = () => 'n' + Date.now().toString(36).slice(-5) + Math.floor(Math.random() * 1296).toString(36);
export function insertPoint(g, p, s, t) {
  const pts = s.line ? p.lines.find(l => l.id === s.line).pts : p.pts, i = s.line ? s.i : pts.findIndex(q => q.id === s.id), r = splitEdge(pts, i, t), id = uid(), old = pts[i], nw = { id, x: r.p[0], y: r.p[1] }; if (old.sa != null) nw.sa = old.sa; if (old.stitch) nw.stitch = clone(old.stitch); if (old.elastic) nw.elastic = clone(old.elastic);
  const had = old.c1 || old.c2; if (had) { Object.assign(old, r.first); Object.assign(nw, r.second); } pts.splice(i + 1, 0, nw);
  // seams using this edge now run over both halves
  if (!s.line) reseam(g, `${p.id}:${old.id}`, [`${p.id}:${old.id}`, `${p.id}:${id}`]); else for (let k = pts.length - 2; k > i; k--) { reseam(g, `${p.id}/${s.line}:${k}`, [`${p.id}/${s.line}:${k + 1}`]); } if (s.line) reseam(g, `${p.id}/${s.line}:${i}`, [`${p.id}/${s.line}:${i}`, `${p.id}/${s.line}:${i + 1}`]);
  if (p.pair && !p.unlinked && !s.line) { const q = g.pieces.find(k => k.id === p.pair); const e = q && over(p, q, old.id); if (q && q.pts.some(k => k.id === e)) { reseam(g, `${q.id}:${e}`, [`${q.id}:${id}`, `${q.id}:${e}`]); syncPair(p, q); } } return id;
}
function reseam(g, key, to) { for (const s of g.seams) for (const k of ['a', 'b']) s[k] = s[k].flatMap(r => refKey(r) !== key ? [r] : r[0] === '-' ? to.slice().reverse().map(x => '-' + x) : to); }
export function removePoint(g, p, id) {
  if (p.pts.length <= 3) return false; const go = (p, id) => { const i = p.pts.findIndex(q => q.id === id); if (i < 0) return; const n = p.pts.length, pr = p.pts[(i + n - 1) % n], q = p.pts[i]; if (pr.c1 || q.c2) { pr.c2 = q.c2 || pr.c2; pr.c1 = pr.c1 || q.c1; if (!pr.c1 || !pr.c2) { delete pr.c1; delete pr.c2; } } p.pts.splice(i, 1); for (const s of g.seams) for (const k of ['a', 'b']) s[k] = s[k].filter(r => refKey(r) !== `${p.id}:${id}`); }; const q = p.pair && !p.unlinked && g.pieces.find(k => k.id === p.pair), there = q && over(p, q, id); go(p, id); if (q) go(q, there); g.seams = g.seams.filter(s => s.a.length && s.b.length); return true;
}
export function removePiece(g, id) { g.pieces = g.pieces.filter(p => p.id !== id && p.patchOf !== id && p.liningOf !== id && p.bondOf !== id); const has = r => { const q = parseRef(r), p = g.pieces.find(k => k.id === q.piece); return p && (!q.line || p.lines?.some(l => l.id === q.line)); }; for (const p of g.pieces) { if (p.pair === id) delete p.pair; if (p.lines) p.lines = p.lines.filter(l => l.kind !== 'stitch' || l.id !== id.replace(/^.*\./, '')); } for (const s of g.seams) { s.a = s.a.filter(has); s.b = s.b.filter(has); } g.seams = g.seams.filter(s => s.a.length && s.b.length); g.buttons = (g.buttons || []).filter(b => g.pieces.some(p => p.id === b.a.piece) && g.pieces.some(p => p.id === b.b.piece)); g.studs = (g.studs || []).filter(b => g.pieces.some(p => p.id === b.piece)); }
// a dart: opens the edge by `w`, pointing `len` into the piece, its two legs sewn together
export function addDart(g, p, s, w, len) {
  const f = flattenEdge(p.pts, p.pts.findIndex(q => q.id === s.id), true, 40), L = polyLen(f), t0 = Math.max(0.02, s.t - w / 2 / L), t1 = Math.min(0.98, s.t + w / 2 / L), a = insertPoint(g, p, s, t0), b = insertPoint(g, p, { ...s, id: a }, (t1 - t0) / (1 - t0)); const A = p.pts.find(q => q.id === a), B = p.pts.find(q => q.id === b), tip = uid(), nx = -(B.y - A.y), ny = B.x - A.x, n = Math.hypot(nx, ny) || 1;
  delete A.c1; delete A.c2; const i = p.pts.indexOf(A); p.pts.splice(i + 1, 0, { id: tip, x: (A.x + B.x) / 2 + nx / n * len, y: (A.y + B.y) / 2 + ny / n * len }); A.sa = A.sa ?? 1; for (const q of g.seams) for (const k of ['a', 'b']) q[k] = q[k].filter(r => refKey(r) !== `${p.id}:${a}`); g.seams.push({ id: 'd' + a, a: [`${p.id}:${a}`], b: [`-${p.id}:${tip}`], dart: true });
  const q = p.pair && !p.unlinked && g.pieces.find(k => k.id === p.pair); if (q) { const c = over(p, q, a); for (const e of g.seams) for (const k of ['a', 'b']) e[k] = e[k].filter(r => refKey(r) !== `${q.id}:${c}`); syncPair(p, q); g.seams.push({ id: 'd' + a + 'm', a: [`${q.id}:${c}`], b: [`-${q.id}:${tip}`], dart: true }); }
}
export function setEdgeLength(p, s, len) { const pts = s.line ? p.lines.find(l => l.id === s.line).pts : p.pts, i = s.line ? s.i : pts.findIndex(q => q.id === s.id), n = pts.length, j = (i + 1) % n, L = polyLen(flattenEdge(pts, i, true, 40)); if (!L || !(len > 0)) return; const k = len / L, a = pts[i], b = pts[j], ox = b.x, oy = b.y, f = (x, y) => [a.x + (x - a.x) * k, a.y + (y - a.y) * k]; if (a.c1) a.c1 = f(...a.c1); if (a.c2) a.c2 = f(...a.c2); [b.x, b.y] = f(ox, oy); if (b.c1) b.c1 = [b.c1[0] + b.x - ox, b.c1[1] + b.y - oy]; }
export function toggleCurve(p, s, on) { const pts = s.line ? p.lines.find(l => l.id === s.line).pts : p.pts, i = s.line ? s.i : pts.findIndex(q => q.id === s.id), a = pts[i], b = pts[(i + 1) % pts.length]; if (!on) { delete a.c1; delete a.c2; return; } const dx = b.x - a.x, dy = b.y - a.y; a.c1 = [a.x + dx / 3 + dy * 0.08, a.y + dy / 3 - dx * 0.08]; a.c2 = [a.x + dx * 2 / 3 + dy * 0.08, a.y + dy * 2 / 3 - dx * 0.08]; }
export { chainLength };
