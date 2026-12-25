/* Everwake Atelier cloth solver.
   Extended position based dynamics with small substeps. Units: metres, kilograms, seconds.
   Fabric stiffness is given as measured on real cloth: tension and shear in N/m, bending rigidity in N·m.
   Build: engine/build.sh (clang, wasm32, SIMD). No C library needed. */
#include <wasm_simd128.h>
typedef unsigned int u32; typedef int i32; typedef float f32; typedef unsigned char u8;
#define EXPORT(n) __attribute__((export_name(#n)))
#define V v128_t
#define ld(p) wasm_v128_load(p)
#define st(p, v) wasm_v128_store(p, v)
#define ad(a, b) wasm_f32x4_add(a, b)
#define sb(a, b) wasm_f32x4_sub(a, b)
#define mu_(a, b) wasm_f32x4_mul(a, b)
#define sp(f) wasm_f32x4_splat(f)
#define sc(a, f) wasm_f32x4_mul(a, sp(f))
static inline f32 sq(f32 x) { return __builtin_sqrtf(x); }
static inline f32 dt3(V a, V b) { V m = mu_(a, b); return wasm_f32x4_extract_lane(m, 0) + wasm_f32x4_extract_lane(m, 1) + wasm_f32x4_extract_lane(m, 2); }
static inline V cr3(V a, V b) {
  V a1 = wasm_i32x4_shuffle(a, a, 1, 2, 0, 3), b1 = wasm_i32x4_shuffle(b, b, 1, 2, 0, 3);
  V c = sb(mu_(a, b1), mu_(a1, b)); return wasm_i32x4_shuffle(c, c, 1, 2, 0, 3);
}
static inline V xyz(V a) { return wasm_f32x4_replace_lane(a, 3, 0.f); }
static inline f32 mn(f32 a, f32 b) { return a < b ? a : b; }
static inline f32 mx(f32 a, f32 b) { return a > b ? a : b; }
static inline i32 fl(f32 x) { i32 i = (i32)x; return i - (x < (f32)i); }

/* ---- memory ---- */
void *memset(void *d, int c, unsigned long n);
extern u8 __heap_base; static u32 top_ = 0;
EXPORT(reset) void reset(void) { top_ = ((u32)&__heap_base + 15) & ~15u; }
EXPORT(alloc) u32 alloc(u32 bytes) {
  if (!top_) reset();
  u32 p = top_; top_ = (top_ + bytes + 31) & ~15u;
  u32 have = __builtin_wasm_memory_size(0) * 65536u;
  if (top_ > have && __builtin_wasm_memory_grow(0, (top_ - have + 65535u) / 65536u) == (unsigned long)-1) return 0;
  __builtin_memset((void *)p, 0, top_ - p); /* a new garment must not see the last one */
  return p;
}
void *memset(void *d, int c, unsigned long n) { __asm__ volatile("local.get %0\nlocal.get %1\nlocal.get %2\nmemory.fill 0" : : "r"(d), "r"(c), "r"(n) : "memory"); return d; }
void *memcpy(void *d, const void *s, unsigned long n) { u8 *a = d; const u8 *b = s; while (n--) *a++ = *b++; return d; }

/* ---- world ---- */
static struct {
  i32 nv, nt, ne, ns, nl, nd, nbv, nbt;
  f32 *P, *X, *V_;                 /* 4 per vertex; P.w = inverse mass */
  i32 *T; f32 *TB, *TK;            /* triangle: 4 ints; 8 floats du,dv; 8 floats kU kV kS limU limV sU sV area */
  i32 *E; f32 *EK;                 /* bend: 4 ints; 8 floats K0..3, stiffness, rest, 0, 0 */
  i32 *S; f32 *SR;                 /* seams: 2 ints; start distance */
  i32 *L; f32 *LK;                 /* lines (elastic, ties): 2 ints; rest, k, mode(0 pull only, 1 both), 0 */
  i32 *D; f32 *DT;                 /* drag: int; 4 floats target, strength */
  f32 *B0, *B1, *BN;               /* body: 4 per vertex, frame start, frame end, normals */
  i32 *BT, *BO, *BI, *BNO, *BNI;   /* body triangles(3), vertex->triangle, vertex->neighbour */
  f32 *TH, *FR, *PR; i32 *LY;      /* per vertex thickness, friction, contact pressure; layer */
  f32 *TP;                         /* per triangle pressure (Pa) */
  i32 *NO, *NI;                    /* cloth neighbours */
  f32 *VN;                         /* cloth vertex normals */
  f32 *PD;                         /* padding between body and cloth, metres */
  i32 nh; i32 *HI; f32 *HW;        /* linings: point and the triangle it stays behind (4 ints); weights in it, 1 or -1 for in front */
} w;
EXPORT(setup) void setup(i32 *a) { i32 *d = (i32 *)&w; for (i32 i = 0; i < (i32)(sizeof(w) / 4); i++) d[i] = a[i]; }
EXPORT(world_words) i32 world_words(void) { return sizeof(w) / 4; }

/* body contact state per cloth vertex */
static i32 *cN;  static f32 *cB; static i32 *cT;
/* self contact candidates */
static i32 *pA; static f32 *pS; static i32 np_, npMax;
static i32 *qA, *pO, *qO; static f32 *qS; static i32 hasOld; /* last search, so cloth remembers its side */
static i32 *hs, *hn; static u32 hM;
static i32 *bhs, *bhn; static u32 bM;
EXPORT(work) i32 work(void) {
  cN = (i32 *)alloc(w.nv * 4); cT = (i32 *)alloc(w.nv * 4); cB = (f32 *)alloc(w.nv * 16);
  for (i32 i = 0; i < w.nv; i++) { cN[i] = -1; cT[i] = -1; }
  npMax = w.nv * 10; pA = (i32 *)alloc(npMax * 8); pS = (f32 *)alloc(npMax * 4); np_ = 0;
  qA = (i32 *)alloc(npMax * 8); qS = (f32 *)alloc(npMax * 4); pO = (i32 *)alloc((w.nv + 1) * 4); qO = (i32 *)alloc((w.nv + 1) * 4); hasOld = 0;
  hM = 1; while (hM < (u32)w.nt * 2) hM <<= 1; hs = (i32 *)alloc(hM * 4); hn = (i32 *)alloc(w.nt * 4);
  bM = 1; while (bM < (u32)w.nbv * 2) bM <<= 1; bhs = (i32 *)alloc(bM * 4); return (bhn = (i32 *)alloc(w.nbv * 4)) != 0;
}
static inline u32 hk(i32 x, i32 y, i32 z) { return ((u32)x * 73856093u) ^ ((u32)y * 19349663u) ^ ((u32)z * 83492791u); }

/* closest point on triangle; returns barycentrics */
static V closest(V p, V a, V b, V c, f32 *o) {
  V ab = sb(b, a), ac = sb(c, a), ap = sb(p, a);
  f32 d1 = dt3(ab, ap), d2 = dt3(ac, ap); if (d1 <= 0 && d2 <= 0) { o[0] = 1; o[1] = o[2] = 0; return a; }
  V bp = sb(p, b); f32 d3 = dt3(ab, bp), d4 = dt3(ac, bp); if (d3 >= 0 && d4 <= d3) { o[1] = 1; o[0] = o[2] = 0; return b; }
  f32 vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) { f32 v = d1 / (d1 - d3); o[0] = 1 - v; o[1] = v; o[2] = 0; return ad(a, sc(ab, v)); }
  V cp = sb(p, c); f32 d5 = dt3(ab, cp), d6 = dt3(ac, cp); if (d6 >= 0 && d5 <= d6) { o[2] = 1; o[0] = o[1] = 0; return c; }
  f32 vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) { f32 v = d2 / (d2 - d6); o[0] = 1 - v; o[1] = 0; o[2] = v; return ad(a, sc(ac, v)); }
  f32 va = d3 * d6 - d5 * d4; if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) { f32 v = (d4 - d3) / ((d4 - d3) + (d5 - d6)); o[0] = 0; o[1] = 1 - v; o[2] = v; return ad(b, sc(sb(c, b), v)); }
  f32 k = 1.f / (va + vb + vc); o[1] = vb * k; o[2] = vc * k; o[0] = 1 - o[1] - o[2];
  return ad(a, ad(sc(ab, o[1]), sc(ac, o[2])));
}

/* ---- body ---- */
#define BC 0.03f
EXPORT(body_moved) void body_moved(void) {
  for (i32 i = 0; i < w.nbv; i++) st(w.BN + 4 * i, sp(0));
  for (i32 t = 0; t < w.nbt; t++) {
    i32 *q = w.BT + 3 * t; V a = ld(w.B1 + 4 * q[0]), n = cr3(sb(ld(w.B1 + 4 * q[1]), a), sb(ld(w.B1 + 4 * q[2]), a));
    for (i32 k = 0; k < 3; k++) st(w.BN + 4 * q[k], ad(ld(w.BN + 4 * q[k]), n));
  }
  for (u32 i = 0; i < bM; i++) bhs[i] = -1;
  for (i32 i = 0; i < w.nbv; i++) {
    V n = xyz(ld(w.BN + 4 * i)); f32 l = sq(dt3(n, n)); st(w.BN + 4 * i, sc(n, l > 1e-12f ? 1.f / l : 0));
    if (w.BO[i] == w.BO[i + 1]) continue;
    f32 *p = w.B1 + 4 * i; u32 h = hk(fl(p[0] / BC), fl(p[1] / BC), fl(p[2] / BC)) & (bM - 1); bhn[i] = bhs[h]; bhs[h] = i;
  }
}
static inline V bAt(i32 i, f32 s) { V a = ld(w.B0 + 4 * i); return ad(a, sc(sb(ld(w.B1 + 4 * i), a), s)); }
static void bodyTri(i32 i, f32 s) {            /* best triangle around the nearest body vertex */
  i32 n = cN[i]; if (n < 0) { cT[i] = -1; return; }
  V p = xyz(ld(w.P + 4 * i)); f32 best = 1e9f, b[3];
  for (i32 k = w.BO[n]; k < w.BO[n + 1]; k++) {
    i32 t = w.BI[k], *q = w.BT + 3 * t; V c = closest(p, bAt(q[0], s), bAt(q[1], s), bAt(q[2], s), b), d = xyz(sb(p, c)); f32 l = dt3(d, d);
    if (l < best) { best = l; cT[i] = t; cB[4 * i] = b[0]; cB[4 * i + 1] = b[1]; cB[4 * i + 2] = b[2]; }
  }
}
static void bodySearch(f32 reach) {
  f32 r2 = reach * reach; i32 R = fl(reach / BC) + 1; if (R > 2) R = 2;
  for (i32 i = 0; i < w.nv; i++) {
    f32 *p = w.P + 4 * i; V P = xyz(ld(p)); i32 cx = fl(p[0] / BC), cy = fl(p[1] / BC), cz = fl(p[2] / BC), bi = -1; f32 best = r2;
    if (cN[i] >= 0) { V d = xyz(sb(P, ld(w.B1 + 4 * cN[i]))); f32 l = dt3(d, d); if (l < best) { best = l; bi = cN[i]; } }
    i32 rr = best < BC * BC ? 1 : R;
    for (i32 x = -rr; x <= rr; x++) for (i32 y = -rr; y <= rr; y++) for (i32 z = -rr; z <= rr; z++)
      for (i32 j = bhs[hk(cx + x, cy + y, cz + z) & (bM - 1)]; j >= 0; j = bhn[j]) { V d = xyz(sb(P, ld(w.B1 + 4 * j))); f32 l = dt3(d, d); if (l < best) { best = l; bi = j; } }
    cN[i] = bi; bodyTri(i, 0);
  }
}
static void bodyWalk(f32 s) {
  for (i32 i = 0; i < w.nv; i++) {
    i32 n = cN[i]; if (n < 0) continue;
    V p = xyz(ld(w.P + 4 * i)), d = xyz(sb(p, bAt(n, s))); f32 best = dt3(d, d);
    for (i32 it = 0; it < 4; it++) { i32 m = n; for (i32 k = w.BNO[n]; k < w.BNO[n + 1]; k++) { V e = xyz(sb(p, bAt(w.BNI[k], s))); f32 l = dt3(e, e); if (l < best) { best = l; m = w.BNI[k]; } } if (m == n) break; n = m; }
    cN[i] = n; bodyTri(i, s);
  }
}

/* ---- self and layer contact candidates ---- */
#define TURN 2048 /* added to the layer of cloth that is folded back over a roll line; twice for the line itself, which never touches its own flap */
static void clothNormals(void) {
  for (i32 i = 0; i < w.nv; i++) st(w.VN + 4 * i, sp(0));
  for (i32 t = 0; t < w.nt; t++) { i32 *q = w.T + 4 * t; V a = ld(w.P + 4 * q[0]), n = xyz(cr3(sb(ld(w.P + 4 * q[1]), a), sb(ld(w.P + 4 * q[2]), a))); for (i32 k = 0; k < 3; k++) st(w.VN + 4 * q[k], ad(ld(w.VN + 4 * q[k]), n)); }
  for (i32 i = 0; i < w.nv; i++) { V n = ld(w.VN + 4 * i); f32 l = sq(dt3(n, n)); st(w.VN + 4 * i, sc(n, l > 1e-14f ? 1.f / l : 0)); }
}
static void selfSearch(f32 cell, f32 margin) {
  clothNormals();
  { i32 *a = pA; pA = qA; qA = a; a = pO; pO = qO; qO = a; f32 *f = pS; pS = qS; qS = f; }
  np_ = 0; f32 ic = 1.f / cell, third = 1.f / 3;
  for (u32 i = 0; i < hM; i++) hs[i] = -1;
  for (i32 t = 0; t < w.nt; t++) {
    i32 *q = w.T + 4 * t; V c = sc(ad(ad(ld(w.P + 4 * q[0]), ld(w.P + 4 * q[1])), ld(w.P + 4 * q[2])), third); f32 f[4]; st(f, c);
    u32 h = hk(fl(f[0] * ic), fl(f[1] * ic), fl(f[2] * ic)) & (hM - 1); hn[t] = hs[h]; hs[h] = t;
  }
  f32 rad = cell * cell;
  for (i32 i = 0; i < w.nv; i++) {
    pO[i] = np_; if (np_ >= npMax - 64) continue;
    f32 *p = w.P + 4 * i; if (w.LY[i] < -900) continue; V P = xyz(ld(p)); i32 cx = fl(p[0] * ic), cy = fl(p[1] * ic), cz = fl(p[2] * ic), got = 0;
    for (i32 x = -1; x <= 1; x++) for (i32 y = -1; y <= 1; y++) for (i32 z = -1; z <= 1; z++)
      for (i32 t = hs[hk(cx + x, cy + y, cz + z) & (hM - 1)]; t >= 0; t = hn[t]) {
        i32 *q = w.T + 4 * t; V a = ld(w.P + 4 * q[0]), b = ld(w.P + 4 * q[1]), c = ld(w.P + 4 * q[2]), d = xyz(sb(sc(ad(ad(a, b), c), third), P));
        if (dt3(d, d) > rad || q[0] == i || q[1] == i || q[2] == i) continue;
        i32 near = 0; for (i32 k = w.NO[i]; k < w.NO[i + 1]; k++) { i32 m = w.NI[k]; if (m == q[0] || m == q[1] || m == q[2]) { near = 1; break; } }
        if (near) continue;
        f32 o[3]; V e = xyz(sb(P, closest(P, a, b, c, o))); f32 l = dt3(e, e); i32 li = w.LY[i], lt = w.LY[q[0]], ti = li >= TURN, tt = lt >= TURN || w.LY[q[1]] >= TURN || w.LY[q[2]] >= TURN; if (li >= 2 * TURN) { if (tt || w.LY[q[0]] == w.LY[i]) continue; li -= 2 * TURN; ti = 0; } if (lt >= 2 * TURN) { lt -= 2 * TURN; tt = w.LY[q[1]] / TURN == 1 || w.LY[q[2]] / TURN == 1; } else if (lt < TURN) tt = w.LY[q[1]] / TURN == 1 || w.LY[q[2]] / TURN == 1; if (ti) li -= TURN; if (lt >= TURN) lt -= TURN;
        f32 reach = li != lt || ti != tt ? margin * 2.f : margin; if (l > reach * reach) continue;
        V n = xyz(cr3(sb(b, a), sb(c, a))); f32 s = dt3(e, n);
        if (ti != tt) { /* a lapel or collar turned back lies face to face with what it covers */
          if (dt3(n, ld(w.VN + 4 * i)) < -0.25f * sq(dt3(n, n))) s = (ti ? lt - li : li - lt) > 0 ? -1.f : 1.f; /* unless a higher layer closes over it */ }
        else if (li != lt) { f32 al = dt3(n, ld(w.VN + 4 * i)), nl = sq(dt3(n, n)); if (al > ((li ^ lt) == 1 ? -0.3f : 0.25f) * nl) s = (li > lt) != ti ? 1.f : -1.f; } /* a shell and its lining (2k + 1, 2k) know their order in a crease too */
        else if (hasOld) for (i32 k = qO[i]; k < qO[i + 1]; k++) if (qA[2 * k + 1] == t) { s = qS[k]; break; }
        if (np_ < npMax && got < 14) { pA[2 * np_] = i; pA[2 * np_ + 1] = t; pS[np_] = s >= 0 ? 1.f : -1.f; np_++; got++; }
      }
  }
  pO[w.nv] = np_; hasOld = 1;
}
static void selfSolve(f32 mu, f32 cap) {
  for (i32 c = 0; c < np_; c++) {
    i32 i = pA[2 * c], *q = w.T + 4 * pA[2 * c + 1]; f32 s = pS[c];
    V p = ld(w.P + 4 * i), a = ld(w.P + 4 * q[0]), b = ld(w.P + 4 * q[1]), d = ld(w.P + 4 * q[2]);
    V ab = xyz(sb(b, a)), ac = xyz(sb(d, a)), n = cr3(ab, ac), ap = xyz(sb(p, a)); f32 nn = dt3(n, n); if (nn < 1e-16f) continue;
    f32 inl = 1.f / sq(nn), th = 0.5f * (w.TH[i] + w.TH[q[0]]), dist = dt3(ap, n) * inl * s; if (dist >= th) continue;
    f32 bv = dt3(cr3(ap, ac), n) / nn, bw = dt3(cr3(ab, ap), n) / nn, bu = 1 - bv - bw; const f32 e = -0.08f;
    if (bu < e || bv < e || bw < e) continue;
    f32 wi = w.P[4 * i + 3], w0 = w.P[4 * q[0] + 3], w1 = w.P[4 * q[1] + 3], w2 = w.P[4 * q[2] + 3], sum = wi + w0 * bu * bu + w1 * bv * bv + w2 * bw * bw; if (sum <= 0) continue;
    f32 C = mn(th - dist, cap) / sum; V g = sc(n, inl * s * C);
    V dp = sc(g, wi), d0 = sc(g, -w0 * bu), d1 = sc(g, -w1 * bv), d2 = sc(g, -w2 * bw);
    /* friction on the relative slip */
    V X0 = ld(w.X + 4 * q[0]), rel = sb(sb(p, ld(w.X + 4 * i)), ad(ad(sc(sb(a, X0), bu), sc(sb(b, ld(w.X + 4 * q[1])), bv)), sc(sb(d, ld(w.X + 4 * q[2])), bw))); rel = xyz(rel);
    V un = sc(n, inl); f32 rn = dt3(rel, un); rel = sb(rel, sc(un, rn)); f32 rl = sq(dt3(rel, rel)); if (rl > 1e-9f) { f32 k = mn(mu * C * sum / rl, 1.f) / sum; V f = sc(rel, -k); dp = ad(dp, sc(f, wi)); d0 = ad(d0, sc(f, -w0 * bu)); d1 = ad(d1, sc(f, -w1 * bv)); d2 = ad(d2, sc(f, -w2 * bw)); }
    st(w.P + 4 * i, ad(p, xyz(dp))); st(w.P + 4 * q[0], ad(a, xyz(d0))); st(w.P + 4 * q[1], ad(b, xyz(d1))); st(w.P + 4 * q[2], ad(d, xyz(d2)));
    /* pushing apart must not add speed */
    f32 out = rn * s + C * sum; if (out > 0) { f32 k = mn(1.f, out / (C * sum)); st(w.X + 4 * i, ad(ld(w.X + 4 * i), xyz(sc(sc(g, wi), k)))); st(w.X + 4 * q[0], ad(ld(w.X + 4 * q[0]), xyz(sc(sc(g, -w0 * bu), k)))); st(w.X + 4 * q[1], ad(ld(w.X + 4 * q[1]), xyz(sc(sc(g, -w1 * bv), k)))); st(w.X + 4 * q[2], ad(ld(w.X + 4 * q[2]), xyz(sc(sc(g, -w2 * bw), k)))); }
  }
}

/* a lining may slide along its shell but never come out in front of it, not even through a crease */
static void behind(void) {
  for (i32 k = 0; k < w.nh; k++) {
    i32 *q = w.HI + 4 * k; f32 *b = w.HW + 4 * k; V p = ld(w.P + 4 * q[0]), a = ld(w.P + 4 * q[1]), c = ld(w.P + 4 * q[2]), d = ld(w.P + 4 * q[3]), n = xyz(cr3(sb(c, a), sb(d, a))); f32 l = sq(dt3(n, n)); if (l < 1e-10f) continue; n = sc(n, b[3] / l);
    V e = xyz(sb(p, ad(ad(sc(a, b[0]), sc(c, b[1])), sc(d, b[2])))); f32 h = dt3(e, n), C = h + 0.0008f; if (C <= 0 || dt3(e, e) - h * h > 0.0004f || dt3(n, ld(w.VN + 4 * q[0])) * b[3] < 0.3f) continue; /* slid too far, or round a fold: this spot says nothing any more */
    f32 wi = w.P[4 * q[0] + 3], w0 = w.P[4 * q[1] + 3], w1 = w.P[4 * q[2] + 3], w2 = w.P[4 * q[3] + 3], sum = wi + w0 * b[0] * b[0] + w1 * b[1] * b[1] + w2 * b[2] * b[2]; if (sum <= 0) continue;
    V g = sc(n, -mn(C, 0.0006f) / sum), z[4] = { sc(g, wi), sc(g, -w0 * b[0]), sc(g, -w1 * b[1]), sc(g, -w2 * b[2]) };
    for (i32 j = 0; j < 4; j++) { V m = xyz(z[j]); st(w.P + 4 * q[j], ad(ld(w.P + 4 * q[j]), m)); st(w.X + 4 * q[j], ad(ld(w.X + 4 * q[j]), m)); } /* without adding speed */
  }
}

/* ---- main step ---- */
/* o: dt, substeps, gravity, damping(1/s), viscosity, maxSpeed, compress, seamT, seamK, bodyOn, selfOn, selfCell, margin, windx, windy, windz, stiffen, friction scale, push, airDrag */
EXPORT(step) void step(f32 *o) {
  i32 sub = (i32)o[1], nv = w.nv; f32 h = o[0] / sub, ih = 1.f / h, ih2 = ih * ih;
  f32 keep = 1.f / (1.f + o[3] * h), vis = o[4], vmax = o[5], comp = o[6], seamT = o[7], push = o[18];
  i32 bodyOn = o[9] > 0, selfOn = o[10] > 0; V wind = wasm_f32x4_make(o[13], o[14], o[15], 0); f32 air = o[19], om = o[23] > 0 ? o[23] : 1.f;
  if (bodyOn) { bodySearch(0.055f); for (i32 i = 0; i < nv; i++) w.PR[i] *= 0.8f; }
  if (selfOn) selfSearch(o[11], o[12]);
  i32 half = sub / 2;
  for (i32 s = 0; s < sub; s++) {
    f32 tm = (f32)(s + 1) / sub, tp = (f32)s / sub; i32 rev = o[24] > 0 ? (s & 1) : 0;
    if (bodyOn && s && (s & 3) == 0) bodyWalk(tm);
    if (selfOn && s == half && sub > 8) selfSearch(o[11], o[12]);
    /* outside forces: air, wind and filling pressure act through the surface */
    for (i32 t = 0; t < w.nt; t++) {
      i32 *q = w.T + 4 * t; f32 pr = w.TP[t] * o[25]; if (air <= 0 && pr == 0) continue;
      V a = ld(w.P + 4 * q[0]), n = xyz(cr3(sb(ld(w.P + 4 * q[1]), a), sb(ld(w.P + 4 * q[2]), a))); f32 l = sq(dt3(n, n)); if (l < 1e-12f) continue;
      f32 F = pr * 0.5f;
      if (air > 0) { V rv = sb(wind, sc(ad(ad(ld(w.V_ + 4 * q[0]), ld(w.V_ + 4 * q[1])), ld(w.V_ + 4 * q[2])), 1.f / 3)); f32 vn = dt3(rv, n) / l; F += 0.6f * air * vn * (vn < 0 ? -vn : vn) + 0.35f * air * vn; }
      V dv = sc(n, F * h / 3.f);
      for (i32 k = 0; k < 3; k++) { f32 im = w.P[4 * q[k] + 3]; st(w.V_ + 4 * q[k], ad(ld(w.V_ + 4 * q[k]), sc(dv, mn(im, 4e5f)))); }
    }
    V g = wasm_f32x4_make(0, -o[2] * h, 0, 0);
    for (i32 i = 0; i < nv; i++) {
      V p = ld(w.P + 4 * i); st(w.X + 4 * i, p); if (w.P[4 * i + 3] <= 0) continue;
      V v = sc(ad(ld(w.V_ + 4 * i), g), keep); f32 l = dt3(v, v); if (l > vmax * vmax) v = sc(v, vmax / sq(l));
      st(w.P + 4 * i, ad(p, xyz(sc(v, h))));
    }
    for (i32 k = 0; k < w.nd; k++) { i32 i = w.D[k]; V p = ld(w.P + 4 * i), d = xyz(sb(ld(w.DT + 4 * k), p)); f32 l = sq(dt3(d, d)), f = w.DT[4 * k + 3]; st(w.P + 4 * i, ad(p, sc(d, mn(f, 0.004f / mx(l, 1e-6f))))); }
    /* bending */
    for (i32 e_ = 0; e_ < w.ne; e_++) {
      i32 e = rev ? w.ne - 1 - e_ : e_, *q = w.E + 4 * e; f32 *K = w.EK + 8 * e; if (K[4] <= 0) continue;
      V a = ld(w.P + 4 * q[0]), b = ld(w.P + 4 * q[1]), c = ld(w.P + 4 * q[2]), d = ld(w.P + 4 * q[3]);
      V L = xyz(ad(ad(sc(a, K[0]), sc(b, K[1])), ad(sc(c, K[2]), sc(d, K[3]))));
      if (K[5] != 0) { V ab = xyz(sb(b, a)), n = ad(cr3(ab, xyz(sb(c, a))), cr3(xyz(sb(d, a)), ab)); f32 l = sq(dt3(n, n)); if (l > 1e-12f) L = sb(L, sc(n, K[5] / l)); }
      f32 wa = w.P[4 * q[0] + 3], wb = w.P[4 * q[1] + 3], wc = w.P[4 * q[2] + 3], wd = w.P[4 * q[3] + 3];
      f32 sw = wa * K[0] * K[0] + wb * K[1] * K[1] + wc * K[2] * K[2] + wd * K[3] * K[3]; if (sw <= 0) continue;
      L = sc(L, -1.f / (sw + ih2 / K[4]));
      st(w.P + 4 * q[0], ad(a, sc(L, wa * K[0]))); st(w.P + 4 * q[1], ad(b, sc(L, wb * K[1]))); st(w.P + 4 * q[2], ad(c, sc(L, wc * K[2]))); st(w.P + 4 * q[3], ad(d, sc(L, wd * K[3])));
    }
    /* stitching pulled closed */
    for (i32 k = 0; k < w.ns; k++) {
      i32 i = w.S[2 * k], j = w.S[2 * k + 1]; V a = ld(w.P + 4 * i), b = ld(w.P + 4 * j), d = xyz(sb(b, a)); f32 l = sq(dt3(d, d)), r = w.SR[k] * (1 - seamT); if (l <= r + 1e-7f) continue;
      f32 wa = w.P[4 * i + 3], wb = w.P[4 * j + 3], sw = wa + wb; if (sw <= 0) continue;
      d = sc(d, mn((l - r) * o[8], o[22]) / (l * sw)); st(w.P + 4 * i, ad(a, sc(d, wa))); st(w.P + 4 * j, sb(b, sc(d, wb)));
    }
    /* elastic, ties and fastenings */
    for (i32 k = 0; k < w.nl; k++) {
      i32 i = w.L[2 * k], j = w.L[2 * k + 1]; f32 *K = w.LK + 4 * k; V a = ld(w.P + 4 * i), b = ld(w.P + 4 * j), d = xyz(sb(b, a)); f32 l = sq(dt3(d, d)), C = l - K[0]; if (l < 1e-8f || (C < 0 && K[2] == 0)) continue;
      f32 wa = w.P[4 * i + 3], wb = w.P[4 * j + 3], sw = wa + wb; if (sw <= 0) continue;
      d = sc(d, mn(C / (sw + ih2 / K[1]), 0.003f / sw) / l); st(w.P + 4 * i, ad(a, sc(d, wa))); st(w.P + 4 * j, sb(b, sc(d, wb)));
    }
    /* fabric tension along warp and weft, then shear */
    for (i32 t_ = 0; t_ < w.nt; t_++) {
      i32 t = rev ? w.nt - 1 - t_ : t_, *q = w.T + 4 * t; f32 *B = w.TB + 8 * t, *K = w.TK + 8 * t;
      V a = ld(w.P + 4 * q[0]), b = ld(w.P + 4 * q[1]), c = ld(w.P + 4 * q[2]);
      f32 wa = w.P[4 * q[0] + 3], wb = w.P[4 * q[1] + 3], wc = w.P[4 * q[2] + 3];
      for (i32 ax = 0; ax < 2; ax++) {
        f32 b0 = B[4 * ax], b1 = B[4 * ax + 1], b2 = B[4 * ax + 2]; V F = xyz(ad(ad(sc(a, b0), sc(b, b1)), sc(c, b2))); f32 l = sq(dt3(F, F)); if (l < 1e-6f) continue;
        f32 C = l - K[5 + ax], k = K[ax]; if (C < 0) k *= comp; else if (C > K[3 + ax]) k *= o[16];
        f32 sw = wa * b0 * b0 + wb * b1 * b1 + wc * b2 * b2, lam = -om * C / ((sw + ih2 / k) * l); F = sc(F, lam);
        a = ad(a, sc(F, wa * b0)); b = ad(b, sc(F, wb * b1)); c = ad(c, sc(F, wc * b2));
      }
      V U = xyz(ad(ad(sc(a, B[0]), sc(b, B[1])), sc(c, B[2]))), W = xyz(ad(ad(sc(a, B[4]), sc(b, B[5])), sc(c, B[6]))); f32 lu = sq(dt3(U, U)), lv = sq(dt3(W, W));
      if (lu > 1e-6f && lv > 1e-6f) {
        U = sc(U, 1 / lu); W = sc(W, 1 / lv); f32 C = dt3(U, W); V gu = sc(sb(W, sc(U, C)), 1 / lu), gv = sc(sb(U, sc(W, C)), 1 / lv);
        V g0 = ad(sc(gu, B[0]), sc(gv, B[4])), g1 = ad(sc(gu, B[1]), sc(gv, B[5])), g2 = ad(sc(gu, B[2]), sc(gv, B[6]));
        f32 sw = wa * dt3(g0, g0) + wb * dt3(g1, g1) + wc * dt3(g2, g2), lam = -C / (sw + ih2 / K[2]);
        a = ad(a, sc(g0, lam * wa)); b = ad(b, sc(g1, lam * wb)); c = ad(c, sc(g2, lam * wc));
      }
      st(w.P + 4 * q[0], a); st(w.P + 4 * q[1], b); st(w.P + 4 * q[2], c);
    }
    if (selfOn) selfSolve(o[20], 0.0012f);
    if (w.nh) behind();
    if (bodyOn) for (i32 i = 0; i < nv; i++) {
      i32 t = cT[i]; f32 im = w.P[4 * i + 3]; if (t < 0 || im <= 0) continue;
      i32 *q = w.BT + 3 * t; f32 *b = cB + 4 * i; V p = ld(w.P + 4 * i);
      V c1 = ad(ad(sc(bAt(q[0], tm), b[0]), sc(bAt(q[1], tm), b[1])), sc(bAt(q[2], tm), b[2]));
      V n = ad(ad(sc(ld(w.BN + 4 * q[0]), b[0]), sc(ld(w.BN + 4 * q[1]), b[1])), sc(ld(w.BN + 4 * q[2]), b[2])); f32 nl = sq(dt3(n, n)); if (nl < 0.2f) continue; n = sc(n, 1 / nl);
      f32 d = dt3(sb(p, c1), n), th = w.TH[i] * 0.5f + o[21] + w.PD[i]; if (d >= th) continue;
      f32 C = th - d, lim = mn(C, push); p = ad(p, xyz(sc(n, lim)));
      V c0 = ad(ad(sc(bAt(q[0], tp), b[0]), sc(bAt(q[1], tp), b[1])), sc(bAt(q[2], tp), b[2]));
      V X = ld(w.X + 4 * i), mv = xyz(sb(sb(p, X), sb(c1, c0))), tn = sb(mv, sc(n, dt3(mv, n))); f32 tl = sq(dt3(tn, tn)), mf = w.FR[i] * o[17] * C;
      if (tl > 1e-9f) p = sb(p, xyz(sc(tn, mn(1.f, mf / tl))));
      st(w.P + 4 * i, p); f32 dn = dt3(mv, n), ex = mn(lim, dn - 2e-5f); if (ex > 0) st(w.X + 4 * i, ad(X, xyz(sc(n, ex)))); /* pushing out must not add speed */
      w.PR[i] += 0.2f * mn(C, 5e-4f) * ih2 / im / sub;
    }
    if (bodyOn) for (i32 i = 0; i < nv; i++) { /* floor */
      f32 *p = w.P + 4 * i, *x = w.X + 4 * i, th = w.TH[i] * 0.5f + 0.0005f; if (p[1] >= th || p[3] <= 0) continue;
      f32 C = th - p[1], k = mn(1.f, 0.5f * C / mx(sq((p[0] - x[0]) * (p[0] - x[0]) + (p[2] - x[2]) * (p[2] - x[2])), 1e-7f)); p[1] = th; if (x[1] < th) x[1] = th; p[0] -= (p[0] - x[0]) * k; p[2] -= (p[2] - x[2]) * k;
    }
    for (i32 i = 0; i < nv; i++) st(w.V_ + 4 * i, xyz(sc(sb(ld(w.P + 4 * i), ld(w.X + 4 * i)), ih)));
    /* inner friction of the yarns: neighbours share speed */
    if (vis > 0) for (i32 e = 0; e < w.ne; e++) {
      i32 *q = w.E + 4 * e; V a = ld(w.V_ + 4 * q[0]), b = ld(w.V_ + 4 * q[1]), d = sc(sb(b, a), vis); if (w.P[4 * q[0] + 3] > 0) st(w.V_ + 4 * q[0], ad(a, d)); if (w.P[4 * q[1] + 3] > 0) st(w.V_ + 4 * q[1], sb(b, d));
    }
  }
}
EXPORT(contacts) i32 contacts(void) { return np_; }
EXPORT(normals) void normals(void) { clothNormals(); }
