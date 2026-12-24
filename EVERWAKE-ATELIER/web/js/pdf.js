// A small PDF writer: vector paths in points, Helvetica text, JPEG pictures and one-colour text masks for Arabic.
const enc = s => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); b[i] = c < 256 ? c : 63; } return b; };
const f2 = v => (Math.round(v * 100) / 100).toString();
export const CM = 72 / 2.54;
export class PDF {
  constructor(title = 'Everwake Atelier') { this.objs = []; this.pages = []; this.title = title; this.font = this.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'); this.bold = this.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'); this.tree = this.add(null); this.masks = new Map(); }
  add(head, data) { this.objs.push({ head, data }); return this.objs.length; }
  page(w, h) { const p = new Page(this, w, h); this.pages.push(p); return p; }
  jpeg(bytes, w, h) { return this.add(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>`, bytes); }
  mask(text, bold) { // text the built-in fonts cannot write is drawn by the browser and kept as a stencil
    const k = text + bold; if (this.masks.has(k)) return this.masks.get(k); if (typeof document === 'undefined') return null; const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true }), F = `${bold ? 700 : 400} 64px -apple-system, "SF Arabic", "IBM Plex Sans Arabic", "Noto Sans Arabic", Tahoma, sans-serif`; x.font = F; const w = c.width = Math.ceil(x.measureText(text).width) + 8, h = c.height = 96; x.font = F; x.direction = /[\u0600-\u06ff]/.test(text) ? 'rtl' : 'ltr'; x.textAlign = 'center'; x.textBaseline = 'alphabetic'; x.fillText(text, w / 2, 68);
    const d = x.getImageData(0, 0, w, h).data, row = Math.ceil(w / 8), b = new Uint8Array(row * h); for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) if (d[(i * w + j) * 4 + 3] > 110) b[i * row + (j >> 3)] |= 128 >> (j & 7); const o = { id: this.add(`<< /Type /XObject /Subtype /Image /ImageMask true /Width ${w} /Height ${h} /BitsPerComponent 1 /Decode [1 0] /Interpolate true /Length ${b.length} >>`, b), w: w / 64, h: h / 64 }; this.masks.set(k, o); return o; }
  bytes() {
    const kids = this.pages.map(p => { const c = enc(p.ops.join('\n')), s = this.add(`<< /Length ${c.length} >>`, c); return this.add(`<< /Type /Page /Parent ${this.tree} 0 R /MediaBox [0 0 ${f2(p.w)} ${f2(p.h)}] /Contents ${s} 0 R /Resources << /Font << /F1 ${this.font} 0 R /F2 ${this.bold} 0 R >> /XObject << ${[...p.x].map(i => `/X${i} ${i} 0 R`).join(' ')} >> >> >>`); });
    this.objs[this.tree - 1].head = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map(k => k + ' 0 R').join(' ')}] >>`; const root = this.add(`<< /Type /Catalog /Pages ${this.tree} 0 R /ViewerPreferences << /PrintScaling /None >> >>`), info = this.add(`<< /Title (${esc(this.title)}) /Creator (Everwake Atelier) >>`);
    const parts = [enc('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n')], at = []; let n = parts[0].length; const put = b => { parts.push(b); n += b.length; };
    this.objs.forEach((o, i) => { at.push(n); put(enc(`${i + 1} 0 obj\n${o.head}\n`)); if (o.data) { put(enc('stream\n')); put(o.data); put(enc('\nendstream\n')); } put(enc('endobj\n')); });
    const x = n; put(enc(`xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map(a => String(a).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${at.length + 1} /Root ${root} 0 R /Info ${info} 0 R >>\nstartxref\n${x}\n%%EOF\n`)); const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o;
  }
}
const esc = s => s.replace(/[()\\]/g, '\\$&').replace(/[\u2013\u2014]/g, '-').replace(/[^\x20-\xff]/g, '?');
const rgb = c => { const h = c.replace('#', ''); return [0, 2, 4].map(i => f2(parseInt(h.slice(i, i + 2), 16) / 255)).join(' '); };
class Page {
  constructor(doc, w, h) { Object.assign(this, { doc, w, h, ops: [], x: new Set() }); }
  op(s) { this.ops.push(s); return this; }
  save() { return this.op('q'); } restore() { return this.op('Q'); }
  clip(x, y, w, h) { return this.op(`${f2(x)} ${f2(y)} ${f2(w)} ${f2(h)} re W n`); }
  style({ stroke, fill, width, dash } = {}) { if (stroke) this.op(rgb(stroke) + ' RG'); if (fill) this.op(rgb(fill) + ' rg'); if (width != null) this.op(f2(width) + ' w'); if (dash !== undefined) this.op(`[${(dash || []).join(' ')}] 0 d`); return this; }
  poly(pts, { close = true, paint = 'S' } = {}) { if (pts.length < 2) return this; this.op(pts.map((p, i) => `${f2(p[0])} ${f2(p[1])} ${i ? 'l' : 'm'}`).join(' ') + (close ? ' h ' : ' ') + paint); return this; }
  line(a, b, c, d) { return this.op(`${f2(a)} ${f2(b)} m ${f2(c)} ${f2(d)} l S`); }
  rect(x, y, w, h, paint = 'S') { return this.op(`${f2(x)} ${f2(y)} ${f2(w)} ${f2(h)} re ${paint}`); }
  text(s, x, y, { size = 9, bold = false, align = 'left', color = '#0B222E' } = {}) { s = String(s); if (!s) return this; if (/[^\x20-\xff\u2013\u2014]/.test(s)) { const m = this.doc.mask(s, bold); if (m) { this.x.add(m.id); const w = m.w * size, h = m.h * size, X = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x; return this.op(`q ${rgb(color)} rg ${f2(w)} 0 0 ${f2(h)} ${f2(X)} ${f2(y - size * 0.44)} cm /X${m.id} Do Q`); } } const w = width(s, bold) * size, X = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x; return this.op(`BT /${bold ? 'F2' : 'F1'} ${f2(size)} Tf ${rgb(color)} rg ${f2(X)} ${f2(y)} Td (${esc(s)}) Tj ET`); }
  image(id, x, y, w, h) { this.x.add(id); return this.op(`q ${f2(w)} 0 0 ${f2(h)} ${f2(x)} ${f2(y)} cm /X${id} Do Q`); }
}
const W = '278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584'.split(' ').map(Number);
export const width = (s, b) => { let t = 0; for (const c of s) t += (W[c.charCodeAt(0) - 32] ?? 556) / 1000; return t * (b ? 1.06 : 1); };
