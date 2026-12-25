// Weaves, knits and prints, drawn in code. Weave tiles hold UNITS repeats of the thread structure.
import * as THREE from '../vendor/three.js';
export const UNITS = 8;
const S = 256, frac = x => x - Math.floor(x), tau = Math.PI * 2;
const rnd = (x, y) => frac(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
function noise(x, y, p, py = p) { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g), m = (q, p) => ((q % p) + p) % p, r = (a, b) => rnd(m(a, p), m(b, py)); return (r(i, j) * (1 - u) + r(i + 1, j) * u) * (1 - v) + (r(i, j + 1) * (1 - u) + r(i + 1, j + 1) * u) * v; }
const thread = (over, a, b) => over ? Math.sqrt(Math.max(0, 1 - (2 * a - 1) ** 2)) * (0.55 + 0.45 * Math.sin(Math.PI * b)) : 0;

// height 0..1 at x, y counted in repeats
const H = {
  plain: (x, y) => { const i = Math.floor(x * 2), j = Math.floor(y * 2), a = frac(x * 2), b = frac(y * 2), o = (i + j) & 1; return Math.max(thread(o, a, b), thread(!o, b, a)); },
  canvas: (x, y) => H.plain(x, y),
  linen: (x, y) => { const w = noise(0, y * 1.0, 8) * 0.5 + 0.6, v = noise(x * 1.0, 3, 8) * 0.5 + 0.6; return H.plain(x, y) * (0.5 + 0.5 * Math.min(w, v)) + 0.1 * noise(x * 4, y * 4, 32); },
  twill: (x, y) => { const t = frac(x * 2 + y * 2), r = Math.sin(Math.PI * t); return 0.25 + 0.75 * r * (0.8 + 0.2 * Math.sin(tau * (y * 4 - x * 2))); },
  denim: (x, y) => { const t = frac(x * 2 - y * 2); return 0.2 + 0.8 * Math.sin(Math.PI * t) ** 0.8 * (0.8 + 0.2 * noise(x * 4, y * 16, 32, 128)); },
  satin: (x, y) => 0.6 + 0.4 * Math.abs(Math.sin(tau * x * 2)) * (0.85 + 0.15 * noise(x * 4, y * 1, 32, 8)),
  crepe: (x, y) => 0.4 * noise(x * 4, y * 4, 32) + 0.35 * noise(x * 8 + 3, y * 8, 64) + 0.25 * H.plain(x * 2, y * 2),
  chiffon: (x, y) => H.plain(x, y),
  ripstop: (x, y) => { const g = Math.max(Math.exp(-(((frac(x) - 0.5) * 14) ** 2)), Math.exp(-(((frac(y) - 0.5) * 14) ** 2))); return 0.35 * H.plain(x * 6, y * 6) + 0.65 * g; },
  jersey: (x, y) => { const a = frac(x * 2), s = a < 0.5 ? a * 2 : 2 - a * 2, t = frac(y * 2 + (a < 0.5 ? a : 1 - a) * 1.3); return Math.max(0, Math.sin(Math.PI * s)) ** 0.7 * (0.55 + 0.45 * Math.sin(Math.PI * t)); },
  rib: (x, y) => { const a = frac(x), r = a < 0.6 ? Math.sin(Math.PI * a / 0.6) : 0; return 0.8 * r + 0.2 * H.jersey(x * 2, y * 2); },
  pique: (x, y) => { const i = Math.floor(y * 2), a = frac(x * 2 + (i & 1) * 0.5) - 0.5, b = frac(y * 2) - 0.5, d = Math.abs(a) + Math.abs(b); return Math.min(1, d * 1.7) * 0.85 + 0.15 * H.jersey(x * 2, y * 2); },
  fleece: (x, y) => 0.5 * noise(x * 4, y * 4, 32) + 0.3 * noise(x * 8, y * 8, 64) + 0.2 * noise(x * 16, y * 16, 128),
  velvet: (x, y) => 0.6 * noise(x * 16, y * 16, 128) + 0.4 * noise(x * 4, y * 4, 32),
  leather: (x, y) => { let a = 9, b = 9; const X = x * 4, Y = y * 4, i = Math.floor(X), j = Math.floor(Y), p = 32, m = q => ((q % p) + p) % p; for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) { const d = Math.hypot(i + u + rnd(m(i + u), m(j + v)) - X, j + v + rnd(m(i + u) + 9, m(j + v)) - Y); if (d < a) { b = a; a = d; } else if (d < b) b = d; } return Math.min(1, (b - a) * 2.4) ** 0.6 * 0.9 + 0.1 * noise(X * 4, Y * 4, 128); },
};
const depth = { satin: 0.25, crepe: 0.9, fleece: 0.8, velvet: 0.5, leather: 1.2, ripstop: 0.8, jersey: 1.1, rib: 1.8, pique: 1.3, denim: 1.3, twill: 1, chiffon: 0.5, linen: 1.1, canvas: 1.4, plain: 0.8 };
const cache = new Map();
export function weave(kind, aniso = 8) {
  if (cache.has(kind)) return cache.get(kind);
  const h = H[kind] || H.plain, k = UNITS / S, a = new Float32Array(S * S); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) a[y * S + x] = h(x * k, y * k);
  const N = new Uint8Array(S * S * 4), C = new Uint8Array(S * S * 4), d = (depth[kind] || 1) * 2.2, at = (x, y) => a[((y + S) % S) * S + (x + S) % S];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const nx = (at(x - 1, y) - at(x + 1, y)) * d, ny = (at(x, y - 1) - at(x, y + 1)) * d, l = 1 / Math.hypot(nx, ny, 1), i = (y * S + x) * 4, v = a[y * S + x];
    N[i] = (nx * l * 0.5 + 0.5) * 255; N[i + 1] = (ny * l * 0.5 + 0.5) * 255; N[i + 2] = (l * 0.5 + 0.5) * 255; N[i + 3] = 255;
    let c = kind === 'velvet' ? 0.86 + 0.14 * v : 0.74 + 0.26 * v; C[i] = C[i + 1] = C[i + 2] = c * 255; C[i + 3] = 255;
    if (kind === 'denim') { const f = Math.max(0, 0.42 - v) * 1.5 * (0.6 + 0.8 * noise(x * k * 16, y * k * 4, 128, 32)); C[i] = Math.min(255, c * 255 * (1 + 1.6 * f)); C[i + 1] = Math.min(255, c * 255 * (1 + 1.1 * f)); C[i + 2] = Math.min(255, c * 255 * (1 + 0.6 * f)); }
  }
  const mk = (data, srgb) => { const t = new THREE.DataTexture(data, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = aniso; if (srgb) t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true; return t; };
  const o = { normal: mk(N), shade: mk(C, true) }; cache.set(kind, o); return o;
}

// What shows between the threads and the folds, 24 cm to a tile: small creases (red, green) and uneven yarn (blue)
export const GRAIN = 0.24;
const crease = (x, y) => { const u = x + 0.05 * noise(x * 4, y * 4, 4, 4), v = y + 0.05 * noise(x * 4 + 9, y * 4 + 5, 4, 4); return 0.5 * noise(u * 5, v * 3, 5, 3) + 0.3 * noise(u * 8, v * 14, 8, 14) + 0.1 * noise(u * 26, v * 22, 26, 22) + 0.12 * (1 - Math.abs(2 * noise(u * 4, v * 6, 4, 6) - 1)) ** 3; };
const soft = (x, y) => 0.6 * noise(x * 5, y * 4, 5, 4) + 0.3 * noise(x * 13, y * 9, 13, 9) + 0.1 * noise(x * 40, y * 40, 40, 40);
const YARN = {
  denim: (x, y) => 0.55 * noise(x * 256, y * 7, 256, 7) + 0.25 * noise(x * 128, y * 24, 128, 24) + 0.2 * noise(x * 9, y * 6, 9, 6),
  linen: (x, y) => 0.4 * noise(x * 170, y * 6, 170, 6) + 0.4 * noise(x * 6, y * 170, 6, 170) + 0.2 * noise(x * 60, y * 60, 60, 60),
  canvas: (x, y) => 0.5 * noise(x * 128, y * 10, 128, 10) + 0.5 * noise(x * 10, y * 128, 10, 128),
  twill: (x, y) => 0.5 * noise(x * 200, y * 12, 200, 12) + 0.5 * noise(x * 40, y * 40, 40, 40),
  jersey: (x, y) => 0.45 * noise(x * 128, y * 16, 128, 16) + 0.35 * noise(x * 70, y * 70, 70, 70) + 0.2 * noise(x * 11, y * 11, 11, 11),
  fleece: (x, y) => 0.5 * noise(x * 96, y * 96, 96, 96) + 0.3 * noise(x * 30, y * 30, 30, 30) + 0.2 * noise(x * 8, y * 8, 8, 8),
  leather: (x, y) => 0.6 * noise(x * 9, y * 9, 9, 9) + 0.4 * noise(x * 40, y * 40, 40, 40),
  plain: (x, y) => 0.4 * noise(x * 180, y * 9, 180, 9) + 0.4 * noise(x * 9, y * 180, 9, 180) + 0.2 * noise(x * 14, y * 14, 14, 14),
};
Object.assign(YARN, { pique: YARN.jersey, rib: YARN.jersey, velvet: YARN.fleece });
// how much each cloth creases, and how uneven its yarn is
export const HAND = { denim: [0.5, 0.3], linen: [1, 0.16], canvas: [0.7, 0.12], twill: [0.42, 0.08], jersey: [0.34, 0.07], rib: [0.2, 0.05], pique: [0.3, 0.05], fleece: [0.3, 0.1], velvet: [0.25, 0.12], leather: [0.6, 0.1], plain: [0.6, 0.05], ripstop: [1, 0.04], satin: [0.3, 0.05], crepe: [0.3, 0.05], chiffon: [0.2, 0.04] };
export function grain(kind, aniso = 8) {
  const knit = /jersey|rib|pique|fleece|velvet/.test(kind), id = (knit ? 'k' : 'w') + (YARN[kind] ? kind : 'plain'); if (cache.has(id)) return cache.get(id); const n = 384, a = new Float32Array(n * n), D = new Uint8Array(n * n * 4), yarn = YARN[kind] || YARN.plain, form = knit ? soft : crease, at = (x, y) => a[((y + n) % n) * n + (x + n) % n];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) a[y * n + x] = form(x / n, y / n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = (y * n + x) * 4; D[i] = Math.max(0, Math.min(255, 128 + (at(x - 1, y) - at(x + 1, y)) * 1500)); D[i + 1] = Math.max(0, Math.min(255, 128 + (at(x, y - 1) - at(x, y + 1)) * 1500)); D[i + 2] = yarn(x / n, y / n) * 255; D[i + 3] = 255; }
  const t = new THREE.DataTexture(D, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = aniso; t.needsUpdate = true; cache.set(id, t); return t;
}

export const PRINTS = ['solid', 'stripe', 'breton', 'pinstripe', 'gingham', 'check', 'dots', 'herringbone', 'image'];
// draws one repeat of a print into a canvas; ground is the fabric colour
export function printTile(p, ground, img, px = 512) {
  const c = document.createElement('canvas'); c.width = c.height = px; const x = c.getContext('2d'), a = p.color || '#0B222E', b = p.color2 || a, u = px;
  x.fillStyle = ground; x.fillRect(0, 0, u, u); x.fillStyle = a;
  if (p.type === 'stripe') x.fillRect(0, 0, u * (p.width ?? 0.5), u);
  else if (p.type === 'breton') x.fillRect(0, 0, u, u * (p.width ?? 0.35));
  else if (p.type === 'pinstripe') x.fillRect(u * 0.47, 0, u * 0.06, u);
  else if (p.type === 'gingham') { x.globalAlpha = 0.5; x.fillRect(0, 0, u / 2, u); x.fillRect(0, 0, u, u / 2); }
  else if (p.type === 'check') { x.globalAlpha = 0.55; x.fillRect(0, 0, u * 0.36, u); x.fillRect(0, 0, u, u * 0.36); x.globalAlpha = 0.9; x.fillStyle = b; x.fillRect(u * 0.66, 0, u * 0.035, u); x.fillRect(0, u * 0.66, u, u * 0.035); x.globalAlpha = 0.35; x.fillStyle = a; x.fillRect(u * 0.45, 0, u * 0.07, u); x.fillRect(0, u * 0.45, u, u * 0.07); }
  else if (p.type === 'dots') for (const [i, j] of [[0.25, 0.25], [0.75, 0.75]]) { x.beginPath(); x.arc(u * i, u * j, u * 0.25 * (p.width ?? 0.5), 0, tau); x.fill(); }
  else if (p.type === 'herringbone') { x.lineWidth = u * 0.045; x.strokeStyle = a; for (let k = -4; k < 12; k++) { x.beginPath(); x.moveTo(0, u * k / 8); x.lineTo(u / 2, u * (k + 4) / 8); x.lineTo(u, u * k / 8); x.stroke(); } }
  else if (p.type === 'image' && img) { const r = img.width / img.height, w = r >= 1 ? u : u * r, h = r >= 1 ? u / r : u; x.drawImage(img, (u - w) / 2, (u - h) / 2, w, h); }
  return c;
}
export function texture(canvas, repeat = true, aniso = 8) { const t = new THREE.CanvasTexture(canvas); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; }
const imgs = new Map();
// pictures live once in `assets`; pieces and fabrics only keep the key
export const assets = new Map();
export function loadImage(key) { const src = assets.get(key) || key; if (!imgs.has(src)) imgs.set(src, new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; })); return imgs.get(src); }

// tension, pressure and ease maps share one scale, readable without red-green vision
export const RAMP = [[0.16, 0.25, 0.55], [0.13, 0.52, 0.66], [0.55, 0.75, 0.5], [0.97, 0.8, 0.27], [0.78, 0.19, 0.16]];
export const rampCss = v => { const t = Math.max(0, Math.min(1, v)) * 4, i = Math.min(3, Math.floor(t)), f = t - i; return 'rgb(' + RAMP[i].map((a, k) => Math.round((a + (RAMP[i + 1][k] - a) * f) * 255)).join(' ') + ')'; };
