// Weaves, knits and prints, drawn in code. Weave tiles hold UNITS repeats of the thread structure.
import * as THREE from '../vendor/three.js';
export const UNITS = 8;
const S = 256, frac = x => x - Math.floor(x), tau = Math.PI * 2;
const rnd = (x, y) => frac(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
function noise(x, y, p) { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g), m = q => ((q % p) + p) % p, r = (a, b) => rnd(m(a), m(b)); return (r(i, j) * (1 - u) + r(i + 1, j) * u) * (1 - v) + (r(i, j + 1) * (1 - u) + r(i + 1, j + 1) * u) * v; }
const thread = (over, a, b) => over ? Math.sqrt(Math.max(0, 1 - (2 * a - 1) ** 2)) * (0.55 + 0.45 * Math.sin(Math.PI * b)) : 0;

// height 0..1 at x, y counted in repeats
const H = {
  plain: (x, y) => { const i = Math.floor(x * 2), j = Math.floor(y * 2), a = frac(x * 2), b = frac(y * 2), o = (i + j) & 1; return Math.max(thread(o, a, b), thread(!o, b, a)); },
  canvas: (x, y) => H.plain(x, y),
  linen: (x, y) => { const w = noise(0, y * 1.0, 8) * 0.5 + 0.6, v = noise(x * 1.0, 3, 8) * 0.5 + 0.6; return H.plain(x, y) * (0.5 + 0.5 * Math.min(w, v)) + 0.1 * noise(x * 4, y * 4, 32); },
  twill: (x, y) => { const t = frac(x * 2 + y * 2), r = Math.sin(Math.PI * t); return 0.25 + 0.75 * r * (0.8 + 0.2 * Math.sin(tau * (y * 4 - x * 2))); },
  denim: (x, y) => { const t = frac(x * 2 - y * 2); return 0.2 + 0.8 * Math.sin(Math.PI * t) ** 0.8 * (0.8 + 0.2 * noise(x * 4, y * 16, 128)); },
  satin: (x, y) => 0.6 + 0.4 * Math.abs(Math.sin(tau * x * 2)) * (0.85 + 0.15 * noise(x * 4, y * 1, 32)),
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
    if (kind === 'denim') { const f = Math.max(0, 0.42 - v) * 1.5 * (0.6 + 0.8 * noise(x * k * 16, y * k * 4, 128)); C[i] = Math.min(255, c * 255 * (1 + 1.6 * f)); C[i + 1] = Math.min(255, c * 255 * (1 + 1.1 * f)); C[i + 2] = Math.min(255, c * 255 * (1 + 0.6 * f)); }
  }
  const mk = (data, srgb) => { const t = new THREE.DataTexture(data, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = aniso; if (srgb) t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true; return t; };
  const o = { normal: mk(N), shade: mk(C, true) }; cache.set(kind, o); return o;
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
