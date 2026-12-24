// Bakes web/data/body.js from the CC0 MakeHuman data in the npm package "ara3d-data".
//   npm pack ara3d-data && tar xzf ara3d-data-*.tgz && node tools/build-body.mjs package/assets
// Only adult shapes are taken. Output: one JSON header + little-endian arrays, deflated.
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';

const src = process.argv[2];
const out = path.join(import.meta.dirname, '../web/data/body.js');
const TYPES = { Float32Array, Uint32Array, Uint16Array, Int16Array, Uint8Array };

function readPack(file) {
  const raw = zlib.gunzipSync(fs.readFileSync(path.join(src, file)));
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const len = dv.getUint32(4, true);
  const head = JSON.parse(raw.subarray(8, 8 + len).toString());
  const body = new Uint8Array(raw.subarray(8 + len)).slice();
  const arrays = {};
  for (const a of head.arrays) arrays[a.name] = new TYPES[a.type](body.buffer, a.offset, a.length);
  return { meta: head.meta, arrays };
}

const base = readPack('base.pack');
const tp = readPack('targets.pack');
const { positions, faceVerts, wOff, wBone, wVal } = base.arrays;
const NB = 13380; // vertices of the visible body; the rest are helper geometry

// ---- bones ---------------------------------------------------------------
const BONES = ['pelvis', 'spine', 'ribs', 'chest', 'neck', 'head', 'clavL', 'clavR', 'uarmL', 'uarmR',
  'larmL', 'larmR', 'handL', 'handR', 'ulegL', 'ulegR', 'llegL', 'llegR', 'footL', 'footR'];
const bi = n => BONES.indexOf(n);
function mapBone(n) {
  const s = n.endsWith('.L') ? 'L' : 'R';
  if (/^(root|pelvis|spine05)/.test(n)) return bi('pelvis');
  if (/^spine0[43]/.test(n)) return bi('spine');
  if (/^(spine02|breast)/.test(n)) return bi('ribs');
  if (/^spine01/.test(n)) return bi('chest');
  if (/^neck/.test(n)) return bi('neck');
  if (/^(clavicle|shoulder)/.test(n)) return bi('clav' + s);
  if (/^upperarm/.test(n)) return bi('uarm' + s);
  if (/^lowerarm/.test(n)) return bi('larm' + s);
  if (/^(wrist|metacarpal|finger)/.test(n)) return bi('hand' + s);
  if (/^upperleg/.test(n)) return bi('uleg' + s);
  if (/^lowerleg/.test(n)) return bi('lleg' + s);
  if (/^(foot|toe)/.test(n)) return bi('foot' + s);
  return bi('head');
}
const boneMap = base.meta.bones.map(b => mapBone(b.name));

const JOINTS = {
  pelvis: 'spine05____head', spine: 'spine04____head', ribs: 'spine02____head', chest: 'spine01____head',
  neck: 'neck01____head', head: 'head____head', headTop: 'head____tail',
  clavL: 'clavicle.L____head', clavR: 'clavicle.R____head', shoulderL: 'upperarm01.L____head', shoulderR: 'upperarm01.R____head',
  elbowL: 'lowerarm01.L____head', elbowR: 'lowerarm01.R____head', wristL: 'wrist.L____head', wristR: 'wrist.R____head',
  tipL: 'finger3-3.L____tail', tipR: 'finger3-3.R____tail',
  hipL: 'upperleg01.L____head', hipR: 'upperleg01.R____head', kneeL: 'lowerleg01.L____head', kneeR: 'lowerleg01.R____head',
  ankleL: 'foot.L____head', ankleR: 'foot.R____head', toeL: 'toe2-1.L____tail', toeR: 'toe2-1.R____tail',
  bustL: 'breast.L____tail', bustR: 'breast.R____tail',
};
const jn = Object.keys(JOINTS);
const N = NB + jn.length; // joints travel as extra vertices so every shape moves them too

const gather = full => {
  const o = new Float32Array(N * 3);
  o.set(full.subarray(0, NB * 3));
  jn.forEach((k, i) => {
    const vs = base.meta.joints[JOINTS[k]];
    if (!vs) throw new Error('joint ' + JOINTS[k]);
    for (const v of vs) for (let c = 0; c < 3; c++) o[(NB + i) * 3 + c] += full[v * 3 + c] / vs.length;
  });
  return o;
};

// ---- targets -------------------------------------------------------------
const ta = tp.arrays, tn = ta.xlo.length;
const D = [new Int16Array(tn), new Int16Array(tn), new Int16Array(tn)];
const planes = [[ta.xlo, ta.xhi], [ta.ylo, ta.yhi], [ta.zlo, ta.zhi]];
for (const [o, n] of Object.values(tp.meta.targets)) for (let k = 0; k < 3; k++) {
  let c = 0;
  for (let i = o; i < o + n; i++) { c = (c + (planes[k][0][i] | planes[k][1][i] << 8)) & 65535; D[k][i] = c << 16 >> 16; }
}
function target(name) {
  const t = tp.meta.targets[name];
  if (!t) throw new Error('target ' + name);
  const f = new Float32Array(positions.length);
  // vertex numbers are stored as differences from the previous one
  for (let i = t[0], v = 0; i < t[0] + t[1]; i++) { v += ta.idx[i]; for (let k = 0; k < 3; k++) f[v * 3 + k] = D[k][i] * t[2]; }
  return f;
}
const mix = (list) => { const f = new Float32Array(positions.length); for (const [n, w] of list) { const t = target(n); for (let i = 0; i < f.length; i++) f[i] += t[i] * w; } return f; };

const shapes = {};
const eyes = [['expression/units/caucasian/eye-left-closure', 1], ['expression/units/caucasian/eye-right-closure', 1]];
for (const g of ['female', 'male']) {
  shapes[`${g}`] = mix([...['caucasian', 'african', 'asian'].map(r => [`macrodetails/${r}-${g}-young`, 1 / 3]), ...eyes]);
  for (const m of ['min', 'average', 'max']) for (const w of ['min', 'average', 'max'])
    shapes[`${g}-${m}-${w}`] = target(`macrodetails/universal-${g}-young-${m}muscle-${w}weight`);
  for (const h of ['min', 'max']) shapes[`${g}-height-${h}`] = target(`macrodetails/height/${g}-young-averagemuscle-averageweight-${h}height`);
  shapes[`${g}-ideal`] = target(`macrodetails/proportions/${g}-young-averagemuscle-averageweight-idealproportions`);
}
for (const c of ['min', 'max']) shapes[`cup-${c}`] = target(`breast/female-young-averagemuscle-averageweight-${c}cup-averagefirmness`);
shapes['maternity'] = target('stomach/stomach-pregnant-incr');
for (const c of ['decr', 'incr']) shapes[`seat-${c}`] = target(`buttocks/buttocks-volume-${c}`);

const arrays = [], chunks = [];
let off = 0;
const add = (name, a) => { const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength); arrays.push({ name, type: a.constructor.name, offset: off, length: a.length }); chunks.push(b); off += b.length; const p = (4 - off % 4) % 4; if (p) { chunks.push(Buffer.alloc(p)); off += p; } };

const M = 0.1; // decimetres to metres
const bpos = gather(positions).map(v => v * M);
add('base', bpos);
const scales = {};
for (const [k, f] of Object.entries(shapes)) {
  const g = gather(f); let mx = 1e-9;
  for (let i = 0; i < g.length; i++) { g[i] *= M; mx = Math.max(mx, Math.abs(g[i])); }
  const q = new Int16Array(g.length), s = mx / 32767;
  for (let i = 0; i < g.length; i++) q[i] = Math.round(g[i] / s);
  // plane-split delta coding packs far better
  const pl = new Int16Array(g.length);
  for (let c = 0; c < 3; c++) { let prev = 0; for (let i = 0; i < N; i++) { const v = q[i * 3 + c]; pl[c * N + i] = v - prev; prev = v; } }
  scales[k] = s; add('t:' + k, pl);
}
const quads = new Uint16Array(faceVerts); add('quads', quads);
const skI = new Uint8Array(NB * 4), skW = new Uint8Array(NB * 4);
for (let v = 0; v < NB; v++) {
  const acc = {};
  for (let i = wOff[v]; i < wOff[v + 1]; i++) { const b = boneMap[wBone[i]]; acc[b] = (acc[b] || 0) + wVal[i]; }
  const l = Object.entries(acc).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const sum = l.reduce((a, b) => a + b[1], 0) || 1; let left = 255;
  l.forEach(([b, w], i) => { const q = i === l.length - 1 ? left : Math.min(left, Math.round(w / sum * 255)); skI[v * 4 + i] = +b; skW[v * 4 + i] = q; left -= q; });
}
add('skinIndex', skI); add('skinWeight', skW);

const head = Buffer.from(JSON.stringify({ vertices: NB, joints: jn, bones: BONES, scales, arrays, source: 'MakeHuman base mesh and targets, CC0 1.0' }));
const h2 = Buffer.concat([head, Buffer.alloc((4 - (head.length + 4) % 4) % 4, 32)]);
const len = Buffer.alloc(4); len.writeUInt32LE(h2.length);
const z = zlib.deflateSync(Buffer.concat([len, h2, ...chunks]), { level: 9 });
fs.writeFileSync(out, `// Made by tools/build-body.mjs: the mannequin (CC0 MakeHuman data), deflated, as text so any host serves it.\nexport default '${z.toString('base64')}';\n`);
console.log('shapes', Object.keys(shapes).length, 'raw', (off / 1e6).toFixed(1) + 'MB', 'packed', (z.length / 1e6).toFixed(2) + 'MB');
