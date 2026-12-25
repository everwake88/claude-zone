// The fitting room: avatar, cloth, trims, light, picking and high-quality pictures.
import * as THREE from '../vendor/three.js';
import { fabricOf } from './fabrics.js';
import { owner, trimsOf } from './outfit.js';
import { acrossRoll, distSeg, flattenEdge, inside, outline, parseRef, rollLines } from './pattern.js';
import { weave, printTile, texture, loadImage, RAMP, UNITS, grain, GRAIN, HAND } from './textures.js';
import { fineMesh, fineMove, fineWeld, spread } from './fine.js';

const V3 = THREE.Vector3, M4 = THREE.Matrix4;
export const TONES = { porcelain: '#dcc8bc', sand: '#c9ab97', honey: '#a98468', chestnut: '#7a5644', espresso: '#4c372e', mannequin: '#d9dcdd' };

const KEY = 2.5, ENV = 0.55, DOME = 2.35, PASSES = 56;
const FLAT = 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0., 1.); }', MIX = () => ({ uniforms: { a: { value: null }, b: { value: null }, k: { value: 0 } }, vertexShader: FLAT, fragmentShader: 'varying vec2 v; uniform sampler2D a, b; uniform float k; void main(){ vec4 p = texture2D(a, v), q = texture2D(b, v); bool ok = q.r >= 0. && q.g >= 0. && q.b >= 0. && q.r + q.g + q.b < 60.; q.rgb *= min(1., 3. / max(max(q.r, q.g), max(q.b, .001))); gl_FragColor = ok ? mix(p, q, k) : p; }' /* one bad pixel in one pass must not stay in the picture */, depthTest: false, depthWrite: false });
// the same tones as on screen (three's neutral curve), then the background behind it
const TONE = `vec3 neutral(vec3 c){ c *= e; float s = .8 - .04, d = .15; float x = min(c.r, min(c.g, c.b)); float o = x < .08 ? x - 6.25*x*x : .04; c -= o; float p = max(c.r, max(c.g, c.b)); if (p < s) return c; float q = 1. - s; float n = 1. - q*q/(p + q - s); c *= n/p; float g = 1. - 1./(d*(p - n) + 1.); return mix(c, vec3(n), g); }
  vec3 screen(vec4 t){ vec3 c = neutral(t.a > .001 ? t.rgb / max(t.a, .001) : t.rgb); return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.)), vec3(1./2.4)) - .055, step(vec3(.0031308), c)); }`;
const SHOW = () => ({ uniforms: { a: { value: null }, e: { value: 1 }, k: { value: 1 }, g: { value: new THREE.Color() } }, vertexShader: FLAT, fragmentShader: `varying vec2 v; uniform sampler2D a; uniform float e, k; uniform vec3 g; ${TONE} void main(){ vec4 t = texture2D(a, v); gl_FragColor = vec4(mix(g, screen(t), clamp(t.a, 0., 1.)), k); }`, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
export class View {
  constructor(canvas, { small = false } = {}) {
    this.canvas = canvas; this.small = small; const r = this.r = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = 1.02; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.setPixelRatio(Math.min(devicePixelRatio || 1, small ? 2 : 2));
    this.aniso = Math.min(8, r.capabilities.getMaxAnisotropy()); this.uAO = { value: 1 };
    const s = this.scene = new THREE.Scene(); s.background = new THREE.Color('#dfe4e6'); s.environment = studio(r); s.environmentIntensity = ENV;
    this.cam = new THREE.PerspectiveCamera(24, 1, 0.05, 60); this.cam.position.set(1.1, 1.25, 4.6); this.ctl = new THREE.OrbitControls(this.cam, canvas); Object.assign(this.ctl, { enableDamping: true, dampingFactor: 0.12, minDistance: 0.35, maxDistance: 9, zoomSpeed: 0.8, panSpeed: 0.8 }); this.ctl.target.set(0, 0.95, 0); this.ctl.addEventListener('change', () => this.dirty = true);
    const key = this.key = new THREE.DirectionalLight('#fffaf4', KEY); key.position.set(2.2, 4.3, 2.7); key.target.position.set(0, 0.9, 0); key.castShadow = true; key.shadow.mapSize.setScalar(small ? 1024 : 2048); Object.assign(key.shadow.camera, { left: -1.15, right: 1.15, top: 1.25, bottom: -1.25, near: 1, far: 9 }); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.006; key.shadow.radius = 3;
    const rim = this.rim = new THREE.DirectionalLight('#dfeaf5', 0.9); rim.position.set(-3, 2.6, -2.6); const dome = this.dome = new THREE.DirectionalLight('#f4f8fb', 0); dome.castShadow = true; dome.shadow.mapSize.setScalar(small ? 512 : 1024); Object.assign(dome.shadow.camera, { left: -1.3, right: 1.3, top: 1.3, bottom: -1.3, near: 1, far: 9 }); dome.shadow.bias = -0.0008; dome.shadow.normalBias = 0.01; dome.shadow.autoUpdate = false; dome.shadow.needsUpdate = true; dome.target = key.target; s.add(key, key.target, rim, dome);
    const fl = this.floor = new THREE.Mesh(new THREE.CircleGeometry(6, 64), new THREE.ShadowMaterial({ opacity: 0.16 })); fl.rotation.x = -Math.PI / 2; fl.receiveShadow = true; s.add(fl);
    this.wearer = new THREE.Group(); s.add(this.wearer); this.garment = new THREE.Group(); s.add(this.garment); this.trims = new THREE.Group(); s.add(this.trims);
    this.pieces = []; this.dirty = true; this.map = 'off'; this.heatRange = [0, 1]; this.tone = 'sand'; this.sel = null; this.show = { body: true, stitches: true, inside: false }; this.ray = new THREE.Raycaster();
    const loop = () => { this.raf = requestAnimationFrame(loop); if (document.hidden) return; this.tick?.(); this.play?.(); this.rise?.(); this.ctl.update(); if (this.busy) return; if (this.dirty) { this.dirty = false; this.pass = 0; this.quiet = performance.now(); this.draw(); } else if (this.pass < PASSES && !this.slow && performance.now() - this.quiet > 140) this.polish(); }; loop();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement); this.resize();
  }
  resize() { if (this.fixed) return; const b = this.canvas.parentElement.getBoundingClientRect(); if (b.width < 2 || b.height < 2) return; this.r.setSize(b.width, b.height, false); this.cam.aspect = b.width / b.height; this.cam.updateProjectionMatrix(); this.dirty = true; }
  // the lamp turns with the camera, so the back of a garment is lit as well as the front
  light(cam) { const c = this.ctl.target, a = Math.atan2(cam.position.x - c.x, cam.position.z - c.z), s = Math.sin(a), k = Math.cos(a); this.key.position.set(2.2 * k + 2.7 * s, 4.3, 2.7 * k - 2.2 * s); this.rim.position.set(-3 * k - 2.6 * s, 2.6, -2.6 * k + 3 * s); }
  draw() { this.light(this.cam); this.r.render(this.scene, this.cam); }
  // One of many soft-light passes: the lamp is as wide as a softbox, and light from the whole room reaches a point only where nothing stands in its way
  soft(i, cam, w, h) {
    this.light(cam); const f = (a, k = i + 1) => (0.5 + a * k) % 1, s = this.scene, K = this.key, D = this.dome, a = f(0.7548776662) * Math.PI * 2, q = Math.sqrt(f(0.5698402910)) * 0.95, kp = K.position.clone(), y = 0.05 + 0.95 * f(0.8191725134), z = f(0.6710436067) * Math.PI * 2, r = Math.sqrt(1 - y * y), I = [K.intensity, s.environmentIntensity, K.shadow.radius, s.background];
    cam.setViewOffset(w, h, f(0.2451223338) - 0.5, f(0.4198034018) - 0.5, w, h); K.position.set(kp.x + Math.cos(a) * q, kp.y + Math.sin(a) * q * 0.8, kp.z + Math.sin(a) * q * 0.4); K.intensity = KEY * 0.92; K.shadow.radius = 1; D.position.set(Math.cos(z) * r * 5, 0.9 + y * 5, Math.sin(z) * r * 5); D.intensity = DOME; D.shadow.needsUpdate = true; s.environmentIntensity = ENV * 0.42; this.uAO.value = 0.25; s.background = null; this.r.setClearColor(0, 0);
    return () => { [K.intensity, s.environmentIntensity, K.shadow.radius, s.background] = I; K.position.copy(kp); D.intensity = 0; this.uAO.value = 1; cam.clearViewOffset(); };
  }
  // once nothing moves, the picture on screen is lit softly as well, a pass for every frame, and fades in over the quick one
  polish() {
    const r = this.r, z = r.getDrawingBufferSize(new THREE.Vector2()), { x: w, y: h } = z, n = performance.now(); let q = this.film;
    if (!q || q.w !== w || q.h !== h) { q?.T.forEach(t => t.dispose()); const o = { type: THREE.HalfFloatType }; q = this.film = { w, h, T: [new THREE.WebGLRenderTarget(w, h, o), new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: false }), new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: false })], add: new THREE.ShaderMaterial(MIX()), show: new THREE.ShaderMaterial(SHOW()), quad: new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), s: new THREE.Scene(), c: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1) }; q.quad.frustumCulled = false; q.s.add(q.quad); }
    const i = this.pass++; if (i === 0) this.t0 = n; if (i === 5 && !this.patient && (n - this.t0) / 5 > 170) { this.slow = true; this.dirty = true; return; } // a slow device keeps the quick picture
    const back = this.soft(i, this.cam, w, h), [t, A, B] = q.T; r.setRenderTarget(t); r.render(this.scene, this.cam); back(); q.T = [t, B, A];
    q.quad.material = q.add; q.add.uniforms.a.value = A.texture; q.add.uniforms.b.value = t.texture; q.add.uniforms.k.value = 1 / (i + 1); r.setRenderTarget(B); r.render(q.s, q.c); r.setRenderTarget(null);
    const k = Math.min(1, Math.max(0, (i - 2) / 14)); if (!k) return; if (k < 1) this.draw(); const auto = r.autoClear; r.autoClear = k >= 1; q.quad.material = q.show; const u = q.show.uniforms; u.a.value = B.texture; u.e.value = r.toneMappingExposure; u.k.value = k * k * (3 - 2 * k); u.g.value.copy(this.scene.background).convertLinearToSRGB(); r.render(q.s, q.c); r.autoClear = auto;
  }
  look(name, ms = 380) {
    const [c, d] = this.frameBox(), dirs = { front: [0, 0.04, 1], back: [0, 0.04, -1], left: [1, 0.04, 0], right: [-1, 0.04, 0], three: [0.42, 0.08, 1] }, v = new V3(...(dirs[name] || dirs.three)).normalize().multiplyScalar(d).add(c), p0 = this.cam.position.clone(), t0 = this.ctl.target.clone(), s0 = performance.now(), still = matchMedia('(prefers-reduced-motion: reduce)').matches || !ms;
    // turn around the body, not through it
    const a0 = Math.atan2(p0.x - t0.x, p0.z - t0.z), a1 = Math.atan2(v.x - c.x, v.z - c.z), da = ((a1 - a0 + Math.PI * 3) % (Math.PI * 2)) - Math.PI, r0 = Math.hypot(p0.x - t0.x, p0.z - t0.z), r1 = Math.hypot(v.x - c.x, v.z - c.z);
    this.tick = () => { let k = still ? 1 : Math.min(1, (performance.now() - s0) / ms); const e = 1 - (1 - k) ** 3, a = a0 + da * e, r = r0 + (r1 - r0) * e; this.ctl.target.lerpVectors(t0, c, e); this.cam.position.set(this.ctl.target.x + Math.sin(a) * r, p0.y + (v.y - p0.y) * e, this.ctl.target.z + Math.cos(a) * r); this.dirty = true; if (k >= 1) this.tick = null; };
  }
  frameBox() { let y0 = 0, y1 = 1.8; const P = this.pos; if (P && this.zoomGarment) { y0 = 9; y1 = 0; for (let i = 1; i < P.length; i += 3) { y0 = Math.min(y0, P[i]); y1 = Math.max(y1, P[i]); } } else if (this.bodyTop) y1 = this.bodyTop; const sp = this.small ? 1.3 : 1.12, up = this.small ? 0.07 * (y1 - y0) : 0, h = (y1 - y0) * sp, /* a phone has the moves and the state above the head */ t = Math.tan(this.cam.fov * Math.PI / 360), w = Math.max(0.75, h * 0.5); return [new V3(0, (y0 + y1) / 2 + up, this.cz || 0), Math.max(h / 2 / t, w / 2 / t / this.cam.aspect) + 0.2]; }

  // ---- avatar ----
  setBodyMesh(tris) {
    this.bodyTris = tris; const g = this.bg = new THREE.BufferGeometry(); g.setIndex(new THREE.BufferAttribute(tris, 1)); const m = this.skin = new THREE.MeshStandardMaterial({ color: TONES[this.tone], roughness: 0.62, envMapIntensity: 0.9 });
    m.onBeforeCompile = sh => {
      this.skinU = sh.uniforms; Object.assign(sh.uniforms, this.wearU ??= { uL: { value: new THREE.Vector4(1.3, 1.05, 0.9, 0.8) }, uF: { value: 1 }, uW: { value: new THREE.Color('#8d9aa0') } });
      sh.vertexShader = 'attribute vec3 rest; attribute float trunk; varying vec3 vR; varying float vT;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vR = rest; vT = trunk; vec4 back = mvPosition; back.z -= 0.0075; vec4 pb = projectionMatrix * back; gl_Position.z = pb.z / pb.w * gl_Position.w;');
      sh.fragmentShader = 'varying vec3 vR; varying float vT; uniform vec4 uL; uniform float uF; uniform vec3 uW;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        float w = 0.0;
        if (uF > 0.5) { float top = uL.x + 0.07, bot = uL.x - 0.095; w = max(w, step(0.5, vT) * smoothstep(bot - 0.0015, bot, vR.y) * (1.0 - smoothstep(top - 0.0015, top, vR.y))); }
        float st = uL.z + 0.035, sb = uL.w - 0.085; w = max(w, smoothstep(sb - 0.0015, sb, vR.y) * (1.0 - smoothstep(st - 0.0015, st, vR.y)) * step(0.3, vT));
        diffuseColor.rgb = mix(diffuseColor.rgb, uW, w);`);
    };
    this.bm = new THREE.Mesh(g, m); this.bm.castShadow = this.bm.receiveShadow = true; { const d = this.bm.customDepthMaterial = new THREE.MeshDepthMaterial(); d.onBeforeCompile = sh => { sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed -= normalize(normal) * 0.007;'); }; } /* skin casts its shadow from a little below, so cloth lying on it stays clean */ this.bm.frustumCulled = false; this.wearer.add(this.bm);
  }
  setBody(m, female) {
    const g = this.bg, n = m.pos.length / 3; if (!this.small && !this.bf) { const xy = new Float32Array(n * 2); this.bf = fineMesh({ nv: n, h: 1, tris: this.bodyTris, xy, uv: xy, parts: [{ piece: 'body', v0: 0, n, t0: 0, nt: this.bodyTris.length / 3 }] }); fineWeld(this.bf, Int32Array.from({ length: n }, (_, i) => i)); g.setIndex(new THREE.BufferAttribute(this.bf.tris, 1)); }
    const F = this.bf, up = (v, k) => F ? spread(F, v, k) : v; g.setAttribute('position', new THREE.BufferAttribute(F ? fineMove(F, m.pos).slice() : m.pos, 3)); g.setAttribute('rest', new THREE.BufferAttribute(up(m.rest, 3), 3)); g.setAttribute('trunk', new THREE.BufferAttribute(up(Float32Array.from(m.trunk), 1), 1)); g.computeVertexNormals(); this.skin.needsUpdate = true; /* a picture drawn before the first body has no smooth normals to shade with */
    this.wearU ??= { uL: { value: new THREE.Vector4() }, uF: { value: 1 }, uW: { value: new THREE.Color('#8d9aa0') } }; this.wearU.uL.value.set(m.marks.bust, m.marks.waist, m.marks.hips, m.marks.crotch); this.wearU.uF.value = female ? 1 : 0; this.bodyTop = m.marks.top; this.setTone(this.tone); this.dirty = true;
  }
  moveBody(pos) { const a = this.bg.attributes.position, F = this.bf; if (F ? pos.length === F.src.nv * 3 : a.array.length === pos.length) { if (F) fineMove(F, pos, a.array); else a.array.set(pos); a.needsUpdate = true; this.bg.computeVertexNormals(); this.dirty = true; } }
  // the block the avatar sits on: it comes up from the floor and goes back into it, and the camera follows the body to its place
  setSeat(q, now) {
    const still = now || matchMedia('(prefers-reduced-motion: reduce)').matches, z = q ? q.z * 0.6 : 0; if (q) {
      this.block?.geometry.dispose(); const R = q.r, H = q.top, c = 0.012, L = [[0, 0], [R, 0], [R, H - c]]; for (let i = 1; i <= 6; i++) { const a = i / 6 * Math.PI / 2; L.push([R - c + Math.cos(a) * c, H - c + Math.sin(a) * c]); } L.push([0, H]); const g = new THREE.LatheGeometry(L.map(p => new THREE.Vector2(...p)), 72);
      if (!this.block) { this.block = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#c9d1d4', roughness: 0.85 })); this.block.castShadow = this.block.receiveShadow = true; this.wearer.add(this.block); this.block.scale.y = 0.001; } this.block.geometry = g; this.block.position.set(q.x, 0, q.z);
    } else if (!this.block && !this.cz) return;
    const s0 = this.block?.scale.y ?? 0, s1 = q ? 1 : 0.001, z0 = this.cz || 0, t0 = performance.now(); let zz = z0; this.cz = z; if (this.block) this.block.visible = true;
    this.rise = () => { const k = still ? 1 : Math.min(1, (performance.now() - t0) / 900), e = k * k * (3 - 2 * k), u = 1 - (1 - Math.min(1, k * 2.4)) ** 3, n = z0 + (z - z0) * e; if (this.block) this.block.scale.y = s0 + (s1 - s0) * u; this.ctl.target.z += n - zz; this.cam.position.z += n - zz; zz = n; this.dirty = true; if (k >= 1) { this.rise = null; if (!q && this.block) this.block.visible = false; } };
  }
  setTone(t) { this.tone = t; if (this.skin) { this.skin.color.set(TONES[t]); this.wearU?.uW.value.set(TONES[t]).lerp(new THREE.Color('#74828a'), t === 'mannequin' ? 0.45 : 0.9); this.skin.roughness = t === 'mannequin' ? 0.5 : 0.62; } this.dirty = true; }

  // ---- cloth ----
  clear() { for (const p of this.pieces) { this.garment.remove(p.mesh); p.mesh.geometry.dispose(); p.mat.dispose(); } this.pieces = []; this.trims.clear(); this.stitch = this.lineSeg = null; this.fast = null; this.m = null; this.pos = null; this.dirty = true; }
  setMesh(m, g) {
    this.clear(); const src = m; m = this.m = fineMesh(src); this.g = g; const nv = m.nv, P = this.P = new THREE.BufferAttribute(new Float32Array(nv * 6), 3), N = this.N = new THREE.BufferAttribute(new Float32Array(nv * 6), 3); P.setUsage(THREE.DynamicDrawUsage); N.setUsage(THREE.DynamicDrawUsage);
    const uv = new Float32Array(nv * 4), xy = new Float32Array(nv * 4), side = new Float32Array(nv * 2), ed = new Float32Array(nv * 2).fill(9), hem = new Float32Array(nv * 2), cav = this.C = new THREE.BufferAttribute(new Float32Array(nv * 2), 1); cav.setUsage(THREE.DynamicDrawUsage); this.H = new THREE.BufferAttribute(new Float32Array(nv * 2), 1);
    uv.set(m.uv); uv.set(m.uv, nv * 2); xy.set(m.xy); xy.set(m.xy, nv * 2); side.fill(1, 0, nv); side.fill(-1, nv);
    // distance to stitched edges and hems shapes seams and folded edges
    m.parts.forEach((q, pi) => { const p = g.pieces[pi]; if (!p) return; const segs = []; p.pts.forEach((e, i) => { const f = flattenEdge(p.pts, i, true, 10), h = (e.sa ?? 1) >= 1.5 ? e.sa : 0; for (let k = 1; k < f.length; k++) segs.push([f[k - 1], f[k], h]); }); for (const l of p.lines || []) if (l.seam) l.pts.slice(0, -1).forEach((_, i) => { const f = flattenEdge(l.pts, i, false, 14); for (let k = 1; k < f.length; k++) segs.push([f[k - 1], f[k], 0]); });
      for (let i = q.v0; i < q.v0 + q.n; i++) { const x = m.xy[2 * i], y = m.xy[2 * i + 1], e0 = m.at[m.ends[2 * i]], e1 = m.at[m.ends[2 * i + 1]]; let b = 9, hh = 0; if (e0 !== e1 && (ed[e0] > 0.05 || ed[e1] > 0.05)) { ed[i] = ed[i + nv] = (ed[e0] + ed[e1]) / 2; hem[i] = hem[i + nv] = (hem[e0] + hem[e1]) / 2; continue; } for (const [a, c, h] of segs) { const dx = c[0] - a[0], dy = c[1] - a[1], L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L)) : 0, d = Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy); if (d < b) b = d; if (h && d < h + 0.05) hh = 1; } ed[i] = ed[i + nv] = b; hem[i] = hem[i + nv] = hh; } });
    const at = { position: P, normal: N, uv: new THREE.BufferAttribute(uv, 2), aXY: new THREE.BufferAttribute(xy, 2), aSide: new THREE.BufferAttribute(side, 1), aEdge: new THREE.BufferAttribute(ed, 1), aHem: new THREE.BufferAttribute(hem, 1), aCav: cav, aHeat: this.H, aBk: new THREE.BufferAttribute(backing(m, g), 1), aLap: new THREE.BufferAttribute(laps(m, g), 1) }; this.at = at;
    // on a roll line both faces cancel out, so the drawing direction there is taken from where the two flaps lie
    this.rolls = []; m.parts.forEach((q, pi) => { const ls = rollLines(g.pieces[pi] || {}); if (!ls.length) return; const on = new Map(); for (let i = q.v0; i < q.v0 + q.n; i++) if (ls.some(l => acrossRoll(l, m.xy[2 * i], m.xy[2 * i + 1]).d <= 0.05)) on.set(i, new Set());
      for (let t = q.t0; t < q.t0 + q.nt; t++) for (let a = 0; a < 3; a++) { const s = on.get(m.tris[3 * t + a]); if (s) for (let b = 0; b < 3; b++) if (!on.has(m.tris[3 * t + b])) s.add(m.tris[3 * t + b]); } for (const [i, s] of on) if (s.size) this.rolls.push([i, [...s], [...s].filter(k => ls.some(l => acrossRoll(l, m.xy[2 * k], m.xy[2 * k + 1]).over))]); });
    this.setWeld(src.weld);
    m.parts.forEach((q, pi) => {
      const geo = new THREE.BufferGeometry(); for (const k in at) geo.setAttribute(k, at[k]);
      const T = m.tris.subarray(q.t0 * 3, (q.t0 + q.nt) * 3), cnt = new Map(), idx = [], back = [], inn = [], R = rollLines(g.pieces[pi] || {}), over = i => R.some(l => acrossRoll(l, m.xy[2 * i], m.xy[2 * i + 1]).over); for (let t = 0; t < T.length; t += 3) { const [a, b, c] = [T[t], T[t + 1], T[t + 2]]; idx.push(a, b, c); (R.length && (over(a) || over(b) || over(c)) ? back : inn).push(a + nv, c + nv, b + nv); for (const [i, j] of [[a, b], [b, c], [c, a]]) { const k = i < j ? i * nv + j : j * nv + i; cnt.set(k, cnt.has(k) ? null : [i, j]); } }
      for (const e of cnt.values()) if (e) { idx.push(e[0], e[0] + nv, e[1], e[1], e[0] + nv, e[1] + nv); for (const i of e) ed[i] = ed[i + nv] = 0; }
      for (const i of back) side[i] = -0.5; // turned to the outside
      const out = idx.length + back.length, all = new Uint32Array(out + inn.length); all.set(idx); all.set(back, idx.length); all.set(inn, out); geo.setIndex(new THREE.BufferAttribute(all, 1)); const mat = this.material(pi), mesh = new THREE.Mesh(geo, mat); mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.userData.piece = m.parts[pi].piece; this.garment.add(mesh); this.pieces.push({ id: q.piece, mesh, mat, out, all: all.length });
    });
    this.setInside(this.show.inside); this.buildTrims(); this.move(src.pos); this.paint();
  }
  // the side of a lining that lies against its shell is never seen, unless the shell itself is hidden
  faces(q) {
    const p = this.g.pieces.find(x => x.id === q.id), s = p?.liningOf && this.g.pieces.find(x => x.id === p.liningOf), only = this.show.inside || s && !s.hidden, own = x => owner(x.id), G = this.g.pieces;
    // looking inside an outfit: only the lined garment, or what is worn under it would hide the lining
    if (p) q.mesh.visible = !p.hidden && !(this.show.inside && G.some(hung) && !G.some(x => hung(x) && own(x) === own(p)));
    q.mesh.geometry.setDrawRange(only ? q.out : 0, only ? q.all - q.out : Infinity);
  }
  // turned towards you: no body, no outer faces, no lapels, only what the wearer would see on taking it off
  setInside(on) {
    this.show.inside = on; for (const q of this.pieces) { this.faces(q); q.mesh.castShadow = !on; q.mat.userData.u.uFlip.value = on ? -1 : 1; }
    if (this.bm) this.bm.visible = this.show.body && !on; this.showTrims(); this.dirty = true;
  }
  setBodyShown(on) { this.show.body = on; this.bm.visible = on && !this.show.inside; this.dirty = true; }
  showTrims() { this.trims.visible = this.map === 'off' && !this.show.inside; }
  // sewn cloth shades as one surface, but a lining keeps its own: it hangs from the shell, it does not continue it
  setWeld(w) { const o = Int32Array.from(w), nv = o.length; this.m.src.parts.forEach((q, i) => { if (this.g.pieces[i]?.liningOf) for (let v = q.v0; v < q.v0 + q.n; v++) o[v] += nv; }); this.weld = fineWeld(this.m, o); this.acc = null; }
  move(pos) {
    if (!this.m || pos.length !== this.m.src.nv * 3) return; pos = this.pos = fineMove(this.m, pos); const nv = this.m.nv, P = this.P.array, N = this.N.array, T = this.m.tris, w = this.weld; P.set(pos); P.set(pos, nv * 3);
    const A = this.acc ??= new Float32Array(nv * 3); A.fill(0);
    for (let t = 0; t < T.length; t += 3) { const a = T[t] * 3, b = T[t + 1] * 3, c = T[t + 2] * 3, ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; for (const q of [w[T[t]] * 3, w[T[t + 1]] * 3, w[T[t + 2]] * 3]) { A[q] += x; A[q + 1] += y; A[q + 2] += z; } }
    for (let i = 0; i < nv; i++) { const q = w[i] * 3, l = 1 / (Math.hypot(A[q], A[q + 1], A[q + 2]) || 1), o = i * 3, e = o + nv * 3; N[o] = A[q] * l; N[o + 1] = A[q + 1] * l; N[o + 2] = A[q + 2] * l; N[e] = -N[o]; N[e + 1] = -N[o + 1]; N[e + 2] = -N[o + 2]; }
    for (const [i, s, top] of this.rolls) { const d = [0, 0, 0], f = [0, 0, 0]; for (const k of s) for (let c = 0; c < 3; c++) d[c] += pos[3 * k + c] - pos[3 * i + c]; const l = 1 / (Math.hypot(...d) || 1); for (const k of top) for (let c = 0; c < 3; c++) f[c] += N[3 * (k + nv) + c]; const n = 1.6 / (Math.hypot(...f) || 1);
      for (let c = 0; c < 3; c++) { N[3 * i + c] = d[c] * l; f[c] = f[c] * n - d[c] * l; } const q = 1 / (Math.hypot(...f) || 1); for (let c = 0; c < 3; c++) N[3 * (i + nv) + c] = f[c] * q; } // a roll is tighter than the mesh, so the lapel keeps its own light almost up to it
    hollows(this.m, N, this.C.array); this.P.needsUpdate = this.N.needsUpdate = this.C.needsUpdate = true; this.moveTrims(); this.dirty = true;
  }

  material(pi) {
    const m = new THREE.MeshPhysicalMaterial({ side: THREE.FrontSide }); const u = m.userData.u = { uMap: { value: null }, uPrint: { value: 0 }, uPr: { value: new THREE.Matrix3() }, uIn: { value: 1 }, uTh: { value: 0.0006 }, uHemT: { value: 0.0006 }, uBias: { value: 0 }, uBack: { value: 0 }, uFlip: { value: 1 }, uLine: { value: 0 }, uUnder: { value: 0 }, uHeat: { value: 0 }, uSel: { value: 0 }, uBk: { value: new THREE.Vector4() }, uBPr: { value: 0 }, uBMap: { value: null }, uBPm: { value: new THREE.Matrix3() }, uShade: { value: null }, uGrain: { value: null }, uGr: { value: 1 }, uHand: { value: new THREE.Vector4() }, uAO: this.uAO, uWv: { value: 1 }, uRamp: { value: RAMP.map(c => new V3(...c)) }, uD: { value: [null, null, null] }, uDm: { value: [new THREE.Matrix3(), new THREE.Matrix3(), new THREE.Matrix3()] }, uDn: { value: 0 }, uNP: { value: new THREE.Matrix3() } };
    void pi; m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = 'attribute vec2 aXY; attribute float aSide, aEdge, aHem, aHeat, aCav, aBk, aLap; varying vec2 vXY; varying float vSide, vEdge, vHeat, vCav, vBk; uniform float uTh, uHemT, uBias, uFlip, uLine, uBack;\n' + sh.vertexShader
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n float puff = smoothstep(0.0, 0.55, aEdge); transformed += objectNormal * (uTh * (0.55 + 0.45 * puff) + uHemT * aHem - aSide * uLine * 0.0025 * puff);\n vXY = aXY; vSide = aSide; vEdge = aEdge; vHeat = aHeat; vCav = aCav; vBk = aBk;')
        .replace('#include <project_vertex>', '#include <project_vertex>\n float nr = (uBias - aLap) * uFlip + (uFlip < 0.0 ? 0.01 : aSide > 0.0 ? -0.027 : -0.003) * uLine - (aSide < -0.75 && uFlip > 0.0 ? uBack : 0.0) + (aSide < 0.0 && aSide > -0.75 && uFlip > 0.0 ? 0.008 : 0.0) /* a lapel lies on its front, never in it */; if (nr != 0.0) { vec4 bk = mvPosition; bk.z += nr; vec4 pb = projectionMatrix * bk; gl_Position.z = pb.z / pb.w * gl_Position.w; }');
      sh.fragmentShader = `varying vec2 vXY; varying float vSide, vEdge, vHeat, vCav, vBk; uniform vec4 uBk; uniform float uBPr; uniform sampler2D uBMap; uniform mat3 uBPm; float quilted; uniform sampler2D uMap, uShade, uGrain; uniform vec4 uHand; uniform float uGr, uAO, uPrint, uIn, uHeat, uSel, uWv, uLine, uUnder, uFlip; uniform mat3 uPr; uniform vec3 uRamp[5]; uniform sampler2D uD[3]; uniform mat3 uDm[3]; uniform int uDn;
        vec4 dec(sampler2D s, mat3 m, vec4 c) { vec2 q = (m * vec3(vXY, 1.0)).xy; vec4 t = texture2D(s, q); float in1 = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0); return vec4(mix(c.rgb, t.rgb, t.a * in1), max(c.a, t.a * in1)); }\n` + sh.fragmentShader
        .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normalize( vNormal )', 'normalize( vNormal + vec3( 0.0, 0.0, 1e-3 ) )') + `
#ifdef USE_NORMALMAP_TANGENTSPACE
{ float tl = dot( tbn[ 0 ], tbn[ 0 ] ) * dot( tbn[ 1 ], tbn[ 1 ] ); if ( ! ( tl > 1e-6 && tl < 1e6 ) ) { vec3 tq = normalize( cross( normal, vec3( 0.31, 0.94, 0.11 ) ) ); tbn[ 0 ] = tq; tbn[ 1 ] = cross( normal, tq ); } }
#endif`) // a cut edge has no surface direction or weave direction of its own
        .replace('#include <map_fragment>', `
        // a covered layer seen edge on has no dependable depth and would prick through as single dots
        if (uUnder > 0.5 && uFlip > 0.0) { vec3 fc = cross(dFdx(vViewPosition), dFdy(vViewPosition)); if (abs(fc.z) < 0.12 * length(fc)) discard; }
        if (uPrint > 0.5) { vec3 pr = texture2D(uMap, (uPr * vec3(vXY, 1.0)).xy).rgb; diffuseColor.rgb = vSide > 0.0 != uLine > 0.5 ? pr : mix(diffuseColor.rgb, pr, 0.45); }
        
#ifdef USE_NORMALMAP
vec3 sd = texture2D(uShade, vNormalMapUv).rgb; diffuseColor.rgb *= sd * 1.12;
vec3 gr = texture2D(uGrain, vNormalMapUv * uGr).rgb; diffuseColor.rgb *= 1.0 + uHand.y * (gr.b * 2.0 - 1.0) + uHand.w * smoothstep(0.05, 0.2, vEdge) * (1.0 - smoothstep(0.2, 0.75, vEdge)) * (0.4 + texture2D(uGrain, vNormalMapUv * uGr * 2.3).b);
#endif

        if (vSide > 0.0 != uLine > 0.5) { if (uDn > 0) diffuseColor = dec(uD[0], uDm[0], diffuseColor); if (uDn > 1) diffuseColor = dec(uD[1], uDm[1], diffuseColor); if (uDn > 2) diffuseColor = dec(uD[2], uDm[2], diffuseColor); }
        else diffuseColor.rgb *= uIn;
        // a lining quilted to its shell is the inside of the shell, up to the facing it is sewn to
        quilted = uBk.a > 0.5 && vSide < -0.75 ? smoothstep(-0.02, 0.02, vBk) : 0.0;
        if (quilted > 0.0) { vec3 bc = uBPr > 0.5 ? texture2D(uBMap, (uBPm * vec3(vXY, 1.0)).xy).rgb : uBk.rgb; vec2 qd = abs(fract(vec2(vXY.x + vXY.y, vXY.x - vXY.y) / 7.0) - 0.5) * 4.95; float ql = min(qd.x, qd.y); diffuseColor.rgb = mix(diffuseColor.rgb, bc * (0.66 + 0.34 * smoothstep(0.0, 0.5, ql)), quilted); }
        if (uBk.a > 0.5 && vSide < -0.75) diffuseColor.rgb *= 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.1, abs(vBk)));
        diffuseColor.rgb *= 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.16, vEdge));
        if (uHeat > 0.5) { float h = clamp(vHeat, 0.0, 1.0) * 4.0; int i = int(min(3.0, floor(h))); vec3 a = i == 0 ? uRamp[0] : i == 1 ? uRamp[1] : i == 2 ? uRamp[2] : uRamp[3], b = i == 0 ? uRamp[1] : i == 1 ? uRamp[2] : i == 2 ? uRamp[3] : uRamp[4]; diffuseColor.rgb = mix(a, b, h - float(i)); }`)
        // the threads, the small creases of the cloth, and the pull of the stitching beside a seam
        .replace('#include <normal_fragment_maps>', `
#ifdef USE_NORMALMAP_TANGENTSPACE
        { vec3 mapN = texture2D(normalMap, vNormalMapUv).xyz * 2.0 - 1.0; mapN.xy *= normalScale; vec2 g1 = texture2D(uGrain, vNormalMapUv * uGr).rg * 2.0 - 1.0, g2 = texture2D(uGrain, vNormalMapUv * uGr * 3.7 + 0.37).rg * 2.0 - 1.0; float nearSeam = smoothstep(0.08, 0.3, vEdge) * (1.0 - smoothstep(0.5, 1.7, vEdge));
          mapN.xy += g1 * uHand.x + g2 * uHand.z * nearSeam; mapN.z = max(mapN.z, 0.25);
          if (quilted > 0.0) { vec2 q = fract(vec2(vXY.x + vXY.y, vXY.x - vXY.y) / 7.0) - 0.5, e = abs(q) * 4.95, s = sign(q) * exp(-e * 2.6) * 0.75; vec2 puffed = e.x < e.y ? vec2(s.x, s.x) : vec2(s.y, -s.y); mapN = normalize(mix(mapN, vec3(mapN.xy * 0.25 + vec2(-puffed.x, puffed.y) * 0.7, 1.0), quilted)); }
          normal = normalize(tbn * mapN); }
#endif
        { vec3 ev = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPosition); float nv = dot(normal, ev); if (nv < 0.06) normal = normalize(normal + ev * (0.06 - nv)); } // what is seen faces the eye: a cut edge that seems to face away would shine as white dots`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, 0.38, quilted);')
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        { float hol = clamp(vCav * uAO, -0.35, 1.0); float ao = hol > 0.0 ? 1.0 / (1.0 + 1.9 * hol) : 1.0 - 0.45 * hol; reflectedLight.indirectDiffuse *= ao; reflectedLight.directDiffuse *= mix(1.0, ao, 0.45); reflectedLight.indirectSpecular *= min(ao, 1.0); }`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n if (uSel > 0.5) totalEmissiveRadiance += vec3(0.62, 0.42, 0.12) * (0.012 + 0.95 * (1.0 - smoothstep(0.15, 0.55, vEdge)));');
    };
    return m;
  }
  async paint(g = this.g) {
    this.g = g; if (!this.m) return; const job = this.paintJob = (this.paintJob || 0) + 1;
    const bias = biases(g), top = Math.max(0, ...g.pieces.map(p => Math.floor((p.layer || 0) / 4)));
    for (const [i, q] of this.pieces.entries()) {
      const p = g.pieces.find(x => x.id === q.id); if (!p) continue; const f = fabricOf(g, p.fabric), m = q.mat, u = m.userData.u, w = weave(f.weave, this.aniso), tile = UNITS * f.repeat / 1000, col = new THREE.Color(f.color || '#cccccc'); void i;
      m.color.copy(col); if (!m.normalMap) m.needsUpdate = true; const near = 1 / tile; w.normal.repeat.setScalar(1); m.normalMap = w.normal.clone(); m.normalMap.repeat.setScalar(near); m.normalMap.needsUpdate = true; m.normalScale.setScalar((f.bump ?? 1) * 0.75); u.uShade.value = w.shade; { const [cr, ya] = HAND[f.weave] || HAND.plain, knit = f.group === 'knit'; u.uGrain.value = grain(f.weave, this.aniso); u.uGr.value = tile / GRAIN; u.uHand.value.set(cr * 0.075, ya, p.liningOf ? 0 : knit ? 0.05 : 0.13, f.weave === 'denim' ? 0.35 : 0); } m.roughness = f.rough; m.metalness = 0; m.sheen = f.sheen || 0; m.sheenRoughness = f.weave === 'velvet' ? 0.3 : 0.55; m.sheenColor.copy(col).lerp(new THREE.Color('#ffffff'), 0.35);
      if (f.weave === 'satin') m.specularIntensity = 1; if (f.weave === 'leather') { m.clearcoat = 0.25; m.clearcoatRoughness = 0.45; }
      m.transparent = (f.opacity ?? 1) < 1; m.opacity = f.opacity ?? 1; m.depthWrite = true; if (m.transparent) { m.forceSinglePass = false; }
      const t = Math.max(0.0005, f.thick / 1000 * 0.5); u.uTh.value = t; u.uHemT.value = t * 1.1; u.uBias.value = bias(p); const inner = u.uLine.value = p.liningOf ? 1 : 0; /* the right side of a lining faces the wearer, and the wrong side of its shell stays behind it */ u.uBack.value = g.pieces.some(x => x.liningOf === p.id && !x.hidden) ? 0.03 : 0; /* well back: where a crease rolls over, the cloth around it is seen and not its reverse */ u.uUnder.value = inner || Math.floor((p.layer || 0) / 4) < top ? 1 : 0; u.uIn.value = 0.86; u.uSel.value = this.sel === q.id ? 1 : 0; u.uHeat.value = this.map === 'off' ? 0 : 1; q.mesh.visible = !p.hidden; this.faces(q);
      { const k = g.pieces.find(x => x.backing && x.bondOf === p.id && !x.hidden), lf = k && fabricOf(g, k.fabric), c = new THREE.Color(lf?.color || '#ffffff'), pr = lf?.print; u.uBk.value.set(c.r, c.g, c.b, k ? 1 : 0); u.uBPr.value = 0; u.uBMap.value ??= blank(); if (pr && pr.type !== 'solid') { let img; try { img = pr.type === 'image' && pr.src ? await loadImage(pr.src) : null; } catch { img = null; } if (job !== this.paintJob) return; u.uBMap.value = texture(printTile(pr, lf.color, img, this.small ? 256 : 512), true, this.aniso); const s = 1 / (pr.scale || 5), a = (pr.angle || 0) * Math.PI / 180, x = Math.cos(a) * s, y = Math.sin(a) * s; u.uBPm.value.set(-x, y, 0, y, x, 0, 0, 0, 1); u.uBPr.value = 1; } }
      // print and placed graphics, measured in centimetres on the pattern
      u.uPrint.value = 0; const pr = f.print; if (pr && pr.type !== 'solid') { let img; try { img = pr.type === 'image' && pr.src ? await loadImage(pr.src) : null; } catch { img = null; } if (job !== this.paintJob) return; const tx = texture(printTile(pr, f.color, img, this.small ? 256 : 512), true, this.aniso); u.uMap.value?.dispose?.(); u.uMap.value = tx; const s = 1 / (pr.scale || 5), a = (pr.angle || 0) * Math.PI / 180, c = Math.cos(a) * s, n = Math.sin(a) * s; u.uPr.value.set(inner ? -c : c, n, 0, inner ? n : -n, c, 0, 0, 0, 1); u.uPrint.value = 1; }
      const D = (p.decals || []).slice(0, 3); let k = 0; for (const d of D) { let img; try { img = await loadImage(d.src); } catch { continue; } if (job !== this.paintJob) return; const cv = document.createElement('canvas'), z = Math.min(1024, Math.max(img.width, img.height) * 2) / Math.max(img.width, img.height); cv.width = Math.round(img.width * z); cv.height = Math.round(img.height * z); const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0, cv.width, cv.height); if (d.tint) { cx.globalCompositeOperation = 'source-in'; cx.fillStyle = d.tint; cx.fillRect(0, 0, cv.width, cv.height); } const tx = texture(cv, false, this.aniso), hgt = d.w * img.height / img.width, a = (d.rot || 0) * Math.PI / 180, c = Math.cos(a), n = Math.sin(a); u.uD.value[k] = tx; const w = inner ? -d.w : d.w; u.uDm.value[k].set(c / w, n / w, 0.5 - (c * d.x + n * d.y) / w, -n / hgt, c / hgt, 0.5 - (-n * d.x + c * d.y) / hgt, 0, 0, 1); k++; }
      for (let j = k; j < 3; j++) u.uD.value[j] ??= blank(); u.uDn.value = k; u.uMap.value ??= blank(); m.needsUpdate = m.needsUpdate || false; m.needsUpdate = true; this.dirty = true;
    }
    this.colorTrims();
  }
  select(id) { this.sel = id; for (const q of this.pieces) q.mat.userData.u.uSel.value = id && q.id === id ? 1 : 0; this.dirty = true; }
  heat(kind, values, lo, hi) { this.map = kind; for (const q of this.pieces) q.mat.userData.u.uHeat.value = kind === 'off' ? 0 : 1; if (values && this.H && values.length === this.m.src.nv) { const A = this.H.array, F = spread(this.m, values), n = F.length; for (let i = 0; i < n; i++) A[i] = A[i + n] = (F[i] - lo) / (hi - lo); this.H.needsUpdate = true; } this.showTrims(); this.dirty = true; }

  // ---- stitches, buttons, zips ----
  locate(pi, x, y) { // triangle and weights of a pattern position
    const q = this.m.parts[pi], T = this.m.tris, X = this.m.xy; const G = (this.grids ??= new Map()).get(pi) || (() => { const o = new Map(), c = this.m.h * 1.2; for (let t = q.t0; t < q.t0 + q.nt; t++) { const v = [T[3 * t], T[3 * t + 1], T[3 * t + 2]], x0 = Math.min(...v.map(i => X[2 * i])), x1 = Math.max(...v.map(i => X[2 * i])), y0 = Math.min(...v.map(i => X[2 * i + 1])), y1 = Math.max(...v.map(i => X[2 * i + 1])); for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++) for (let j = Math.floor(y0 / c); j <= Math.floor(y1 / c); j++) { const k = i + ',' + j; (o.get(k) || o.set(k, []).get(k)).push(t); } } this.grids.set(pi, o); return o; })(), c = this.m.h * 1.2;
    let b = null, bs = -0.35; for (const t of G.get(Math.floor(x / c) + ',' + Math.floor(y / c)) || []) { const i = T[3 * t], j = T[3 * t + 1], k = T[3 * t + 2], ax = X[2 * i], ay = X[2 * i + 1], bx = X[2 * j] - ax, by = X[2 * j + 1] - ay, cx = X[2 * k] - ax, cy = X[2 * k + 1] - ay, D = bx * cy - cx * by, u = ((x - ax) * cy - cx * (y - ay)) / D, w = (bx * (y - ay) - (x - ax) * by) / D, s = Math.min(u, w, 1 - u - w); if (s > bs) { bs = s; b = [i, j, k, 1 - u - w, u, w]; } }
    return b;
  }
  point(b, out, lift = 0) { const P = this.pos, N = this.N.array; for (let c = 0; c < 3; c++) out.setComponent(c, P[3 * b[0] + c] * b[3] + P[3 * b[1] + c] * b[4] + P[3 * b[2] + c] * b[5] + lift * (N[3 * b[0] + c] * b[3] + N[3 * b[1] + c] * b[4] + N[3 * b[2] + c] * b[5])); return out; }
  normal(b, out) { const N = this.N.array; for (let c = 0; c < 3; c++) out.setComponent(c, N[3 * b[0] + c] * b[3] + N[3 * b[1] + c] * b[4] + N[3 * b[2] + c] * b[5]); return out.normalize(); }
  buildTrims() {
    this.trims.clear(); this.grids = new Map(); const g = this.g, st = [], bias = biases(g), near = l => l.map(q => bias(g.pieces[q.pi]) + (q.th < 0 ? 0.008 : 0) - (q.lap || 0)), under = lapped(g); g.pieces.forEach((p, pi) => { if (p.hidden || p.liningOf) return; const f = fabricOf(g, p.fabric), th = f.thick / 1000; const R = rollLines(p); for (const s of stitchPaths(g, p)) for (const [a, b] of s.dashes) { const back = R.some(l => acrossRoll(l, a[0], a[1]).over), A = this.locate(pi, a[0], a[1]), B = this.locate(pi, b[0], b[1]); if (A && B) st.push({ a: A, b: B, pi, lap: under(p.id, a[0], a[1]), th: (th * (s.hem ? 1.05 : 0.55) + 0.00025) * (back ? -1 : 1) }); } });
    this.stitches = st; if (st.length) { const geo = new THREE.CapsuleGeometry(0.00034, 1, 2, 6); geo.rotateZ(Math.PI / 2); this.stitch = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.6 }), st.length); this.stitch.frustumCulled = false; this.stitch.receiveShadow = true; nearer(this.stitch, near(st)); this.trims.add(this.stitch); } else this.stitch = null;
    const B = []; for (const b of g.buttons || []) { const pi = g.pieces.findIndex(p => p.id === b.a.piece); if (pi < 0) continue; const l = this.locate(pi, b.a.x, b.a.y); if (l) B.push({ l, pi, size: b.size || 1.1, th: fabricOf(g, g.pieces[pi].fabric).thick / 1000 }); } for (const b of g.studs || []) { const pi = g.pieces.findIndex(p => p.id === b.piece); if (pi < 0) continue; const l = this.locate(pi, b.x, b.y); if (l) B.push({ l, pi, size: b.size || 1.1, th: fabricOf(g, g.pieces[pi].fabric).thick / 1000 }); }
    this.buttons = B; if (B.length) { this.button = new THREE.InstancedMesh(buttonGeo(), new THREE.MeshPhysicalMaterial({ roughness: 0.28, clearcoat: 0.5 }), B.length); this.button.castShadow = true; this.button.frustumCulled = false; nearer(this.button, near(B)); this.trims.add(this.button); } else this.button = null;
    const Z = []; for (const s of g.seams) if (s.kind === 'zip') for (const [side, refs] of [['a', s.a], ['b', s.b]]) for (const r of refs) { const q = parseRef(r), pi = g.pieces.findIndex(p => p.id === q.piece), p = g.pieces[pi]; if (!p) continue; const i = p.pts.findIndex(e => e.id === q.edge); let f = flattenEdge(p.pts, i, true, 8); if (q.rev) f = f.slice().reverse(); const inn = q.rev ? -1 : 1; for (const [x, y, nx, ny] of walk(f, 0.36, side === 'a' ? 0 : 0.18)) { const l = this.locate(pi, x + nx * inn * 0.02, y + ny * inn * 0.02), l2 = this.locate(pi, x + nx * inn * 0.6, y + ny * inn * 0.6); if (l && l2) Z.push({ l, l2, side, pi, th: fabricOf(g, p.fabric).thick / 2000 + 0.0009 }); } }
    this.zips = Z; if (Z.length) { this.zip = new THREE.InstancedMesh(new THREE.BoxGeometry(0.0042, 0.0013, 0.0016), new THREE.MeshStandardMaterial({ metalness: 0.9, roughness: 0.32 }), Z.length); this.zip.castShadow = true; this.zip.frustumCulled = false; nearer(this.zip, near(Z)); this.trims.add(this.zip); } else this.zip = null;
    this.colorTrims();
  }
  colorTrims() { if (!this.g) return; const c = new THREE.Color(), cs = this.g.pieces.map(p => { const f = fabricOf(this.g, p.fabric), h = {}; c.set(f.color || '#ccc').getHSL(h); const th = trimsOf(this.g, p.id).thread; return th ? new THREE.Color(th) : new THREE.Color().setHSL(h.h, h.s * 0.8, h.l > 0.5 ? h.l * 0.8 : Math.min(1, h.l * 1.25 + 0.06)); }); if (this.stitch) this.stitches.forEach((s, i) => this.stitch.setColorAt(i, cs[s.pi])); if (this.stitch?.instanceColor) this.stitch.instanceColor.needsUpdate = true; for (const [mesh, list, k, plain] of [[this.button, this.buttons, 'buttonColor', '#e9e6df'], [this.zip, this.zips, 'zipColor', '#b9bcbe']]) if (mesh) { list.forEach((q, i) => mesh.setColorAt(i, c.set(trimsOf(this.g, this.g.pieces[q.pi]?.id || '')[k] || plain))); mesh.instanceColor.needsUpdate = true; } this.dirty = true; }
  moveTrims() {
    const a = new V3(), b = new V3(), n = new V3(), x = new V3(), z = new V3(), m = new M4();
    if (this.stitch) { this.stitches.forEach((s, i) => { this.point(s.a, a, s.th); this.point(s.b, b, s.th); x.subVectors(b, a); const l = x.length() || 1e-6; x.multiplyScalar(1 / l); this.normal(s.a, n); z.crossVectors(x, n).normalize(); n.crossVectors(z, x); m.makeBasis(x.multiplyScalar(l * 0.92), n, z).setPosition(a.add(b).multiplyScalar(0.5)); this.stitch.setMatrixAt(i, m); }); this.stitch.instanceMatrix.needsUpdate = true; }
    if (this.button) { this.buttons.forEach((q, i) => { this.point(q.l, a, q.th + 0.0018); this.normal(q.l, n); x.set(1, 0, 0); if (Math.abs(n.x) > 0.8) x.set(0, 1, 0); z.crossVectors(x, n).normalize(); x.crossVectors(n, z).normalize(); const s = q.size / 100; m.makeBasis(x.multiplyScalar(s), n.multiplyScalar(s), z.multiplyScalar(s)).setPosition(a); this.button.setMatrixAt(i, m); }); this.button.instanceMatrix.needsUpdate = true; }
    if (this.zip) { this.zips.forEach((q, i) => { this.point(q.l, a, q.th); this.point(q.l2, b, q.th); this.normal(q.l, n); x.subVectors(b, a).normalize(); z.crossVectors(x, n).normalize(); n.crossVectors(z, x); m.makeBasis(x, z, n).setPosition(a.addScaledVector(x, 0.0002)); this.zip.setMatrixAt(i, m); }); this.zip.instanceMatrix.needsUpdate = true; }
  }

  // ---- picking ----
  pick(cx, cy) { if (!this.pieces.length) return null; const r = this.canvas.getBoundingClientRect(); this.ray.setFromCamera(new THREE.Vector2((cx - r.left) / r.width * 2 - 1, 1 - (cy - r.top) / r.height * 2), this.cam); let best = null; for (const q of this.pieces) { if (!q.mesh.visible) continue; q.mesh.geometry.boundingSphere = new THREE.Sphere(new V3(0, 1, 0), 3); const h = this.ray.intersectObject(q.mesh, false)[0]; if (h && (!best || h.distance < best.distance)) best = { distance: h.distance, point: h.point, piece: q.id, face: h.face }; } if (best && this.bm.visible) { this.bg.boundingSphere = new THREE.Sphere(new V3(0, 1, 0), 3); const b = this.ray.intersectObject(this.bm, false)[0]; if (b && b.distance < best.distance - 0.02) return null; } if (best) { const nv = this.m.nv, { a, b, c } = best.face, q = [a, b, c].map(i => i % nv), A = new V3().fromArray(this.pos, q[0] * 3), B = new V3().fromArray(this.pos, q[1] * 3), C = new V3().fromArray(this.pos, q[2] * 3), w = THREE.Triangle.getBarycoord(best.point, A, B, C, new V3()) || new V3(1, 0, 0), X = this.m.xy; best.xy = [0, 1].map(k => X[2 * q[0] + k] * w.x + X[2 * q[1] + k] * w.y + X[2 * q[2] + k] * w.z); } return best; }
  onPlane(cx, cy, p) { const r = this.canvas.getBoundingClientRect(); this.ray.setFromCamera(new THREE.Vector2((cx - r.left) / r.width * 2 - 1, 1 - (cy - r.top) / r.height * 2), this.cam); const n = this.cam.getWorldDirection(new V3()), o = new V3(); return this.ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, p), o); }

  // ---- pictures: many soft-light passes averaged ----
  async photo({ w = 1600, h = 2000, passes = 40, bg = null, onStep } = {}) {
    const r = this.r, tgt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType }), sum = new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType, depthBuffer: false }), sum2 = sum.clone(), cam = this.cam.clone(); cam.aspect = w / h; if (this.cam.aspect > cam.aspect) cam.fov = 2 * Math.atan(Math.tan(this.cam.fov * Math.PI / 360) * Math.min(this.cam.aspect / cam.aspect, 1.0)) * 180 / Math.PI; cam.updateProjectionMatrix();
    const mix = new THREE.ShaderMaterial(MIX()), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mix), qs = new THREE.Scene(), qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); qs.add(quad); quad.frustumCulled = false; let A = sum, B = sum2; const sel = this.sel, ground = bg || '#' + this.scene.background.getHexString(); this.select(null); this.busy = true;
    try { for (let i = 0; i < passes; i++) { const back = this.soft(i, cam, w, h); r.setRenderTarget(tgt); r.render(this.scene, cam); back(); mix.uniforms.a.value = A.texture; mix.uniforms.b.value = tgt.texture; mix.uniforms.k.value = 1 / (i + 1); r.setRenderTarget(B); r.render(qs, qc); [A, B] = [B, A]; if (i % 4 === 3) { onStep?.((i + 1) / passes); await new Promise(f => setTimeout(f)); } }
      const out = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, depthBuffer: false }), fin = new THREE.ShaderMaterial({ uniforms: { a: { value: A.texture }, e: { value: r.toneMappingExposure } }, vertexShader: FLAT, fragmentShader: `varying vec2 v; uniform sampler2D a; uniform float e; ${TONE} void main(){ vec4 t = texture2D(a, v); gl_FragColor = vec4(screen(t), t.a); }`, depthTest: false }); quad.material = fin; r.setRenderTarget(out); r.render(qs, qc); const px = new Uint8Array(w * h * 4); r.readRenderTargetPixels(out, 0, 0, w, h, px); const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'), id = x.createImageData(w, h); for (let y = 0; y < h; y++) id.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4); x.putImageData(id, 0, 0); out.dispose(); fin.dispose(); if (ground !== 'clear') { x.globalCompositeOperation = 'destination-over'; x.fillStyle = ground; x.fillRect(0, 0, w, h); } return c;
    } finally { this.busy = false; r.setRenderTarget(null); mix.dispose(); quad.geometry.dispose(); tgt.dispose(); sum.dispose(); sum2.dispose(); this.select(sel); this.dirty = true; }
  }
}

let _b; const blank = () => _b ??= (() => { const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1); t.needsUpdate = true; return t; })();
function studio(r) { // softboxes in a pale room
  const s = new THREE.Scene(), box = (c, i, w, h, p) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i), side: THREE.DoubleSide })); m.position.set(...p); m.lookAt(0, 0, 0); s.add(m); };
  s.add(new THREE.Mesh(new THREE.SphereGeometry(12, 32, 16), new THREE.MeshBasicMaterial({ color: '#8b9296', side: THREE.BackSide }))); box('#fff7ee', 9, 4, 5, [5, 5, 6]); box('#eaf2fa', 5, 3, 6, [-7, 2.5, 2]); box('#ffffff', 6, 8, 3, [0, 8.5, 0]); box('#f3f7fb', 3, 3, 5, [2, 2, -8]); box('#6d7478', 1, 20, 20, [0, -4, 0]);
  const p = new THREE.PMREMGenerator(r), t = p.fromScene(s, 0.03).texture; p.dispose(); return t;
}
function buttonGeo() { const s = new THREE.Shape(); s.absarc(0, 0, 0.5, 0, Math.PI * 2); for (const [x, y] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) { const h = new THREE.Path(); h.absarc(x * 0.11, y * 0.11, 0.055, 0, Math.PI * 2, true); s.holes.push(h); } const g = new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelOffset: -0.05, bevelSegments: 3, curveSegments: 20 }); g.translate(0, 0, -0.05); g.rotateX(-Math.PI / 2); return g; }
// How far towards the eye each piece is drawn. What is worn under something else must never show through it: each garment lies clear of the one below
function biases(g) {
  const at = p => Math.floor((p.layer || 0) / 4), worn = Math.max(0, ...g.pieces.map(at));
  return p => (worn ? at(p) * 0.007 + (p.layer || 0) % 4 * 0.001 : (p.layer || 0) * 0.0012) + (p.patchOf ? 0.005 : p.place?.over ? 0.012 : 0) * (at(p) < worn ? 0.5 : 1);
}
const hung = p => p.liningOf || p.backing;
// how far inside the edge of its quilted lining each point of a shell lies, cm; below zero there is none
function backing(m, g) {
  const o = new Float32Array(m.nv * 2).fill(-9); m.parts.forEach((q, i) => { const k = g.pieces.find(x => x.backing && x.bondOf === g.pieces[i]?.id); if (!k || !q.n) return; const poly = outline(k, 24); for (let v = q.v0; v < q.v0 + q.n; v++) { const x = m.xy[2 * v], y = m.xy[2 * v + 1]; let d = 9; for (let j = 0, l = poly.length - 1; j < poly.length; l = j++) d = Math.min(d, distSeg([x, y], poly[l], poly[j]).d); o[v] = o[v + m.nv] = inside(poly, x, y) ? d : -d; } }); return o;
}
// Where a front closes, the side underneath is drawn a little further back, from the edge of the upper side to its own: two thick cloths pressed together by a button never show through each other
function lapped(g) {
  const at = {}; for (const b of g.buttons || []) (at[b.b.piece] ??= []).push([b.b.x, b.b.y]);
  for (const id in at) { const p = g.pieces.find(q => q.id === id); if (!p) { delete at[id]; continue; } const poly = outline(p, 24), l = at[id].sort((a, b) => a[1] - b[1]), [x, y] = l[0]; let d = 9; for (let j = 0, k = poly.length - 1; j < poly.length; k = j++) for (const e of [1, -1]) if ((poly[k][1] - y) * (poly[j][1] - y) <= 0 && poly[k][1] !== poly[j][1]) { const c = poly[k][0] + (poly[j][0] - poly[k][0]) * (y - poly[k][1]) / (poly[j][1] - poly[k][1]) - x; if (c * e > 0 && c * e < Math.abs(d)) d = c; } at[id] = { l, ext: Math.min(4, Math.abs(d)), to: Math.sign(d) }; }
  return (id, x, y) => { const q = at[id]; if (!q) return 0; const { l, ext, to } = q; let i = 0; while (i < l.length - 1 && l[i + 1][1] < y) i++; const a = l[i], b = l[Math.min(i + 1, l.length - 1)], k = b[1] > a[1] ? Math.max(0, Math.min(1, (y - a[1]) / (b[1] - a[1]))) : 0, t = Math.max(0, Math.min(1, ((x - a[0] - (b[0] - a[0]) * k) * to + ext + 0.6) / 0.8)); return 0.008 * t * t * (3 - 2 * t); };
}
function laps(m, g) { const o = new Float32Array(m.nv * 2), f = lapped(g); m.parts.forEach((q, i) => { const id = g.pieces[i]?.id; if (g.buttons?.some(b => b.b.piece === id)) for (let v = q.v0; v < q.v0 + q.n; v++) o[v] = o[v + m.nv] = f(id, m.xy[2 * v], m.xy[2 * v + 1]); }); return o; }
// buttons, stitches and zip teeth are drawn as near as the cloth they sit on
function nearer(mesh, list) {
  mesh.geometry.setAttribute('aBias', new THREE.InstancedBufferAttribute(new Float32Array(list), 1));
  mesh.material.onBeforeCompile = sh => { sh.vertexShader = 'attribute float aBias;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n { vec4 bk = mvPosition; bk.z += aBias; vec4 pb = projectionMatrix * bk; gl_Position.z = pb.z / pb.w * gl_Position.w; }'); };
}
function* walk(f, step, s0 = 0) { let s = s0; for (let i = 1; i < f.length; i++) { const a = f[i - 1], b = f[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (!l) continue; const tx = (b[0] - a[0]) / l, ty = (b[1] - a[1]) / l; while (s < l) { yield [a[0] + tx * s, a[1] + ty * s, -ty, tx]; s += step; } s -= l; } }

// how deep each point lies in a fold, or how far it stands out: folds stay readable while the picture is still moving
function hollows(F, N, out) {
  const { rep, start, list, D, at, ends, src } = F, n = src.nv, c = F.cav ??= new Float32Array(n), s = F.cav2 ??= new Float32Array(n), nv = F.nv, k = 100 / src.h;
  for (let r = 0; r < n; r++) { const a = start[r], b = start[r + 1]; if (b - a < 3) { c[r] = 0; continue; } let x = 0, y = 0, z = 0; for (let q = a; q < b; q++) { const j = 3 * list[q]; x += D[j]; y += D[j + 1]; z += D[j + 2]; } const m = 1 / (b - a), o = 3 * r, f = 3 * at[r]; c[r] = ((x * m - D[o]) * N[f] + (y * m - D[o + 1]) * N[f + 1] + (z * m - D[o + 2]) * N[f + 2]) * k; }
  for (let r = 0; r < n; r++) { const a = start[r], b = start[r + 1]; let x = 0; for (let q = a; q < b; q++) x += c[list[q]]; s[r] = b > a ? 0.4 * c[r] + 0.6 * x / (b - a) : 0; }
  for (let i = 0; i < nv; i++) { const v = (s[rep[ends[2 * i]]] + s[rep[ends[2 * i + 1]]]) * 0.5 * 4; out[i] = v; out[i + nv] = -v; }
}

// topstitch rows: set by hand on an edge, or the usual finish for that kind of edge
export function edgeStitch(g, p, e) {
  if (e.stitch) return e.stitch; if (g.autoStitch === false) return null; const f = fabricOf(g, p.fabric), knit = f.group === 'knit';
  if ((e.sa ?? 1) >= 1.5) return { d: e.sa - 0.35, rows: knit ? 2 : 1, gap: 0.5, hem: true }; if (p.patchOf) return { d: 0.2, rows: 1 };
  if (/^(stand|fall|cuff|waistband|collar)/.test(p.id.split('.').pop()) && (p.stiff || 1) >= 3) return { d: 0.5, rows: 1 }; return null;
}
export function stitchPaths(g, p) {
  const out = [], poly = outline(p, 12); p.pts.forEach((e, i) => { const st = edgeStitch(g, p, e); if (!st || st.none) return; const f = flattenEdge(p.pts, i, true, 24), len = st.len || 0.3, gap = 0.1; for (let r = 0; r < (st.rows || 1); r++) { const d = st.d + r * (st.gap || 0.5), dashes = []; let prev = null, k = 0; for (const [x, y, nx, ny] of walk(f, (len + gap) / 2, d * 0.5)) { const q = [x + nx * d, y + ny * d]; if (k++ % 2 && prev) { if (inside(poly, ...q) && inside(poly, ...prev) && Math.hypot(q[0] - prev[0], q[1] - prev[1]) < len * 1.6) dashes.push([prev, [prev[0] + (q[0] - prev[0]) * 1.5, prev[1] + (q[1] - prev[1]) * 1.5]]); } prev = q; } out.push({ edge: e.id, dashes, hem: st.hem }); } });
  for (const l of p.lines || []) if (l.stitch) for (let r = 0, S = l.stitch, n = S.rows || 1; r < n; r++) l.pts.slice(0, l.closed ? undefined : -1).forEach((_, i) => { const f = flattenEdge(l.pts, i, !!l.closed, 24), dashes = [], d = (S.d || 0) + r * (S.gap || 0.5); let prev = null, k = 0; for (const [x, y, nx, ny] of walk(f, 0.2)) { const q = [x + nx * d * (l.side || 1), y + ny * d * (l.side || 1)]; if (n > 1 && !inside(poly, ...q)) { prev = null; continue; } if (k++ % 2 && prev) dashes.push([prev, [prev[0] + (q[0] - prev[0]) * 1.5, prev[1] + (q[1] - prev[1]) * 1.5]]); prev = q; } out.push({ line: l.id, dashes }); });
  return out;
}
