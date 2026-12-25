// The garment library. Each entry drafts its pattern from body measurements and its own options.
import { F1, GROUP, N, O, P, S, WAIST, chainLength, dartSeams, collarRib, cuffs, elen, fixBand, girth, hemBand, hood, jeansDetail, lenOpt, longSleeve, openFront, openNeck, opt, patch, piece, quilt, shirtCollar, skirtPanel, skirtSides, sleeve, strip, top, topBase, trousers, waistband, yoke } from './blocks.js';
import { INSIDE, tailor } from './inside.js';
import { STYLES } from './styles.js';

export const GROUPS = Object.values(GROUP);
const { tops: TOPS, sweats: SWEATS, trousers: TROUSERS, skirts: SKIRTS, dresses: DRESSES, modest: MODEST, outer: OUTER } = GROUP;

const FIRST = {
  tshirt: {
    name: N('T-shirt', 'تيشيرت'), group: TOPS, gender: 'both',
    options: [O.ease(12), lenOpt(0, 0, 100), O.sleeve(22), O.sleeveW(2), O.drop(1), O.neckDrop(9), O.neckW(2)],
    fabrics: { main: F1('jersey', '#f1efe9'), trim: F1('rib', '#f1efe9') },
    draft(m, o) { const g = top(m, o, { length: m => m.height * (m.gender === 'male' ? 0.4 : 0.37) }); collarRib(g, 0.88, 2.2); return g; },
  },
  oversized: {
    name: N('Oversized T-shirt', 'تيشيرت أوفر سايز'), group: TOPS, gender: 'both',
    options: [O.ease(32), lenOpt(0, 0, 100), O.sleeve(24), O.sleeveW(6), O.drop(8), O.neckDrop(9), O.neckW(2)],
    fabrics: { main: F1('heavyJersey', '#24343c'), trim: F1('rib', '#24343c') },
    draft(m, o) { const g = top(m, o, { length: m => m.height * (m.gender === 'male' ? 0.42 : 0.4) }); collarRib(g, 0.87, 2.6); return g; },
  },
  tank: {
    name: N('Tank top', 'توب بحمالات'), group: TOPS, gender: 'both',
    options: [O.ease(4), lenOpt(0, 0, 100), O.neckDrop(15), O.neckW(4)],
    fabrics: { main: F1('rib', '#c9b59b') },
    draft(m, o) { const g = top({ ...m, shoulder: m.shoulder - 7 }, { ...o, sleeve: 0 }, { length: m => m.height * 0.37, backDrop: 8, insetF: 2.4, insetB: 2, depth: -1 }); return g; },
  },
  polo: {
    name: N('Polo shirt', 'بولو'), group: TOPS, gender: 'both',
    options: [O.ease(12), lenOpt(0, 0, 100), O.sleeve(22), O.sleeveW(1), O.drop(0), O.neckDrop(8), O.neckW(0)],
    fabrics: { main: F1('pique', '#1f4e5f'), trim: F1('rib', '#1f4e5f') },
    draft(m, o) {
      const g = top(m, o, { length: m => m.height * (m.gender === 'male' ? 0.4 : 0.37) }), y = piece(g, 'front').pts.find(p => p.id === 'nkR').y;
      patch(g, 'front', 'placket', N('Placket', 'المرد'), [['bot', -1.6, y - 15], ['r', 1.6, y - 15], ['top', 1.6, y - 0.3], ['l', -1.6, y - 0.3]], ['bot', 'r', 'top', 'l'], { piece: { stiff: 3 } });
      const chain = ['front:nkR', 'back:nkR', 'back:nkL', 'front:nkL']; shirtCollar(g, chain, { stand: 2.6, fall: 5, point: 1.6, ext: 0, fabric: 'trim', stiff: 5, stiffFall: 3, button: false });
      g.studs = [3.5, 8.5].map((d, i) => ({ id: 's' + i, piece: 'placket', x: 0, y: y - d, size: 1.1 }));
      return g;
    },
  },
  shirt: {
    name: N('Button-down shirt', 'قميص'), group: TOPS, gender: 'both',
    options: [O.ease(16), lenOpt(0, 0, 100), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 72, 0), O.sleeveW(2), O.drop(1), O.neckDrop(8), opt('neckW', 'Neck width', 'عرض الرقبة', -2, 6, 0)],
    fabrics: { main: F1('poplin', '#dfe8ee'), trim: F1('poplin', '#dfe8ee') },
    draft(m, o) {
      const g = top(m, { ...o, sleeve: (o.sleeve || longSleeve(m)) - 6 }, { length: m => m.height * (m.gender === 'male' ? 0.43 : 0.4), cuffW: m => m.wrist + 12, hemDrop: 0, arm: 6, sleeveSA: 1, hemSA: 1.5 });
      openFront(g, 1.75, 'button', { n: 7 }); yoke(g, 9);
      cuffs(g, m, { h: 6, w: m => m.wrist + 6.5, fabric: 'main', stiff: 6 });
      const ch = openNeck(1.75).map(r => r.replace('back:', 'yoke:')); shirtCollar(g, ch, {});
      const y = -m.chest * 0.17 - 4; patch(g, 'frontL', 'pocket', N('Chest pocket', 'جيب الصدر'), [['b1', 5, y - 11], ['b2', 10.5, y - 12.5], ['r', 16, y - 11], ['open', 16, y], ['l', 5, y]], ['b1', 'b2', 'r', 'l']);
      return g;
    },
  },
  sweatshirt: {
    name: N('Sweatshirt', 'سويت شيرت'), group: SWEATS, gender: 'both', rank: 2,
    options: [O.ease(24), lenOpt(0, 0, 100), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 72, 0), O.sleeveW(4), O.drop(5), O.neckDrop(8), O.neckW(2)],
    fabrics: { main: F1('fleece', '#8c9a86'), trim: F1('rib', '#8c9a86') },
    draft(m, o) { const g = top(m, { ...o, sleeve: (o.sleeve || longSleeve(m)) - 6 }, { length: m => m.height * (m.gender === 'male' ? 0.38 : 0.35) - 6, cuffW: m => m.wrist + 12, arm: 7, sleeveSA: 1, hemSA: 1 }); collarRib(g, 0.86, 2.8); cuffs(g, m, { h: 6.5, w: m => m.wrist + 3 }); hemBand(g, 6.5, 0.84); return g; },
  },
  hoodie: {
    name: N('Hoodie', 'هودي'), group: SWEATS, gender: 'both', rank: 2,
    options: [O.ease(28), lenOpt(0, 0, 100), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 72, 0), O.sleeveW(5), O.drop(6), O.neckDrop(9), O.neckW(3), opt('hood', 'Hood height', 'ارتفاع الهود', 30, 42, 35)],
    fabrics: { main: F1('fleece', '#b8913f'), trim: F1('rib', '#b8913f') },
    draft(m, o) {
      const g = top(m, { ...o, sleeve: (o.sleeve || longSleeve(m)) - 6 }, { length: m => m.height * (m.gender === 'male' ? 0.39 : 0.36) - 6, cuffW: m => m.wrist + 12, arm: 7, sleeveSA: 1, hemSA: 1 });
      hood(g, o.hood);
      const y = piece(g, 'front').pts[0].y + 0.6, t = 13; patch(g, 'front', 'pocket', N('Kangaroo pocket', 'جيب الكنغر'), [['bot', -16, y], ['r1', 16, y], ['r2', 16, y + 7], ['top', t - 2, y + 19], ['l2', -t + 2, y + 19], ['l1', -16, y + 7]], ['bot', 'r1', 'top', 'l1']);
      cuffs(g, m, { h: 6.5, w: m => m.wrist + 3 }); hemBand(g, 6.5, 0.84); return g;
    },
  },
  trousers: {
    name: N('Straight trousers', 'بنطلون مستقيم'), group: TROUSERS, gender: 'both', rank: 0,
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', 0, 40, 7), opt('length', 'Inside leg', 'طول الرجل الداخلي', 0, 95, 0), opt('hemW', 'Hem width', 'عرض الذيل', 28, 90, 42), opt('rise', 'Crotch ease', 'راحة الحجر', 0, 12, 1.5), opt('low', 'Lower waist', 'خفض الوسط', 0, 14, 6)],
    fabrics: { main: F1('suiting', '#4b5057') },
    draft(m, o) { const g = trousers(m, { ...o, length: o.length || m.inseam - 5, taper: 0.86 }); waistband(g, WAIST, 3.8, chainLength(g, WAIST) * 0.985, { dy: -o.low + 0.4 }); return g; },
  },
  jeans: {
    name: N('Jeans', 'جينز'), group: TROUSERS, gender: 'both', rank: 0,
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', -2, 30, 4), opt('length', 'Inside leg', 'طول الرجل الداخلي', 0, 95, 0), opt('hemW', 'Hem width', 'عرض الذيل', 26, 70, 38), opt('rise', 'Crotch ease', 'راحة الحجر', 0, 10, 0.8), opt('low', 'Lower waist', 'خفض الوسط', 0, 14, 7)],
    fabrics: { main: F1('denim', '#33506e') },
    draft(m, o) {
      const g = trousers(m, { ...o, length: o.length || m.inseam - 4, taper: 0.76 }); waistband(g, WAIST, 4, chainLength(g, WAIST) * 0.98, { dy: -o.low + 0.4 });
      const x = -m.hips * 0.145, y = -(m.waistHeight - m.hipHeight) * 0.62 - o.low * 0.3;
      for (const s of ['L', 'R']) { const k = s === 'L' ? 1 : -1, a = [[-7, y], [7, y], [6.4, y - 12.5], [0, y - 15], [-6.4, y - 12.5]].map(q => [x * k + q[0], q[1]]); patch(g, 'back' + s, 'pocket' + s, s === 'L' ? N('Left back pocket', 'الجيب الخلفي الأيسر') : N('Right back pocket', 'الجيب الخلفي الأيمن'), [['b1', ...a[4]], ['b2', ...a[3]], ['r', ...a[2]], ['open', ...a[1]], ['l', ...a[0]]], ['b1', 'b2', 'r', 'l']); }
      return jeansDetail(g);
    },
  },
  wide: {
    name: N('Wide-leg trousers', 'بنطلون واسع'), group: TROUSERS, gender: 'both', rank: 0,
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', 0, 40, 12), opt('length', 'Inside leg', 'طول الرجل الداخلي', 0, 95, 0), opt('hemW', 'Hem width', 'عرض الذيل', 40, 110, 66), opt('rise', 'Crotch ease', 'راحة الحجر', 0, 12, 2), opt('low', 'Lower waist', 'خفض الوسط', 0, 14, 1)],
    fabrics: { main: F1('crepe', '#d8cdbd') },
    draft(m, o) { const g = trousers(m, { ...o, length: o.length || m.inseam - 4, taper: 1 }); waistband(g, WAIST, 4, chainLength(g, WAIST) * 0.985, { dy: -o.low + 0.4 }); return g; },
  },
  joggers: {
    name: N('Joggers', 'بنطلون رياضي'), group: TROUSERS, gender: 'both', rank: 0,
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', 0, 40, 14), opt('length', 'Inside leg', 'طول الرجل الداخلي', 0, 95, 0), opt('hemW', 'Leg opening', 'فتحة الرجل', 26, 60, 36), opt('rise', 'Crotch ease', 'راحة الحجر', 0, 12, 3), opt('low', 'Lower waist', 'خفض الوسط', 0, 14, 5)],
    fabrics: { main: F1('fleece', '#9aa3a8'), trim: F1('rib', '#9aa3a8') },
    draft(m, o) {
      const g = trousers(m, { ...o, length: (o.length || m.inseam - 7) - 6, taper: 0.8, waistEase: 18 }); waistband(g, WAIST, 4.5, chainLength(g, WAIST), { dy: -o.low + 0.4, elastic: girth(m, m.waistHeight - o.low) * 0.9 / chainLength(g, WAIST), force: 45, stiff: 1.5, fabric: 'main' });
      const yh = piece(g, 'frontL').pts[0].y, w = m.calf * 0.56, x = 0; for (const s of ['L', 'R']) { g.pieces.push(strip('ankle' + s, s === 'L' ? N('Left ankle rib', 'ريب الكاحل الأيسر') : N('Right ankle rib', 'ريب الكاحل الأيمن'), w, 6, { fabric: 'trim', place: { on: 'leg' + s, at: s === 'L' ? 0.25 : -0.25, x: s === 'L' ? w / 2 : -w / 2, y: 6, ref: 'waist', dy: yh, gap: 1.5 }, pair: 'ankle' + (s === 'L' ? 'R' : 'L') })); void x; }
      g.seams.push(S('ankL', ['backL:hem', 'frontL:hem'], ['-ankleL:top']), S('ankLe', ['ankleL:r'], ['-ankleL:l']), S('ankR', ['frontR:hem', 'backR:hem'], ['-ankleR:top']), S('ankRe', ['ankleR:r'], ['-ankleR:l']));
      return g;
    },
  },
  shorts: {
    name: N('Shorts', 'شورت'), group: TROUSERS, gender: 'both', rank: 0,
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', 0, 40, 12), opt('length', 'Inside leg', 'طول الرجل الداخلي', 6, 40, 18), opt('hemW', 'Leg opening', 'فتحة الرجل', 48, 90, 64), opt('rise', 'Crotch ease', 'راحة الحجر', 0, 12, 2.5), opt('low', 'Lower waist', 'خفض الوسط', 0, 14, 5)],
    fabrics: { main: F1('twill', '#a68a64') },
    draft(m, o) { const g = trousers(m, { ...o, taper: 1.04, waistEase: 14 }); waistband(g, WAIST, 4, chainLength(g, WAIST), { dy: -o.low + 0.4, elastic: girth(m, m.waistHeight - o.low) * 0.92 / chainLength(g, WAIST), force: 40, stiff: 2 }); return g; },
  },
  pencil: {
    name: N('Pencil skirt with darts', 'تنورة ضيقة ببنسات'), group: SKIRTS, gender: 'female', rank: 0,
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', 0, 20, 4), opt('length', 'Length', 'الطول', 38, 100, 60), opt('taper', 'Hem taper', 'تضييق الذيل', -6, 12, 4)],
    fabrics: { main: F1('suiting', '#6e2f3a') },
    draft(m, o) { const H = (m.hips + o.ease) / 2, W = (m.waist + 1.5) / 2, hy = -(m.waistHeight - m.hipHeight), a = { W, H, hemW: H - o.taper, hipY: hy, L: o.length, darts: 2 }; const front = skirtPanel('front', N('Front', 'الأمام'), { side: 'front', ...a, dartLen: 9, drop: 0.8 }), back = skirtPanel('back', N('Back', 'الخلف'), { side: 'back', ...a, dartLen: 12, drop: 1 }); const g = { pieces: [front, back], seams: [...skirtSides(), ...dartSeams('front'), ...dartSeams('back')] }; const ch = ['front:w1', 'front:w2', 'front:w3', 'back:w1', 'back:w2', 'back:w3']; waistband(g, ch, 3.5, chainLength(g, ch) * 0.99, { dy: 0.4 }); return g; },
  },
  aline: {
    name: N('A-line skirt', 'تنورة كلوش'), group: SKIRTS, gender: 'female', rank: 0,
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', 2, 30, 8), opt('length', 'Length', 'الطول', 35, 105, 70), opt('flare', 'Hem flare', 'اتساع الذيل', 0, 120, 60)],
    fabrics: { main: F1('viscose', '#a3b18a') },
    draft(m, o) { const H = (m.hips + o.ease) / 2, W = (m.waist + 1.5) / 2, hy = -(m.waistHeight - m.hipHeight), a = { W, H, hemW: H + o.flare / 2, hipY: hy, L: o.length, drop: 1.2 }; const g = { pieces: [skirtPanel('front', N('Front', 'الأمام'), { side: 'front', ...a }), skirtPanel('back', N('Back', 'الخلف'), { side: 'back', ...a })], seams: skirtSides() }; for (const p of g.pieces) { const h = p.pts[0]; h.c1 = [-a.hemW * 0.2, -o.length - o.flare * 0.045]; h.c2 = [a.hemW * 0.2, -o.length - o.flare * 0.045]; } waistband(g, ['front:waist', 'back:waist'], 3.5, chainLength(g, ['front:waist', 'back:waist']) * 0.99, { dy: 0.4 }); return g; },
  },
  circle: {
    name: N('Circle skirt', 'تنورة دائرية'), group: SKIRTS, gender: 'female', rank: 0,
    options: [opt('length', 'Length', 'الطول', 30, 95, 62), opt('fullness', 'Fullness (degrees)', 'الاتساع (درجة)', 150, 360, 320, 10)],
    fabrics: { main: F1('satin', '#2f5d50') },
    draft(m, o) {
      const span = o.fullness * Math.PI / 180, r = (m.waist + 1.5) / span, half = span / 4, R = r + o.length, k = (a) => 4 / 3 * Math.tan(a / 4), pt = (q, a) => [q * Math.sin(a), -q * Math.cos(a)];
      const mk = (id, name, at) => { const A = pt(R, -half), B = pt(R, half), C = pt(r, half), D = pt(r, -half), M = pt(R, 0), Q = pt(r, 0), t = k(half), T = (q, a, s) => { const p = pt(q, a); return [p[0] + s * q * t * Math.cos(a), p[1] + s * q * t * Math.sin(a)]; }; const f = id === 'front', a = f ? 'L' : 'R', b = f ? 'R' : 'L'; return { id, name, pts: [{ ...P('hem', ...A, T(R, -half, 1), T(R, 0, -1)), sa: 1 }, { ...P('hem2', ...M, T(R, 0, 1), T(R, half, -1)), sa: 1 }, P('side' + a, ...B), P('waist', ...C, T(r, half, -1), T(r, 0, 1)), P('waist2', ...Q, T(r, 0, -1), T(r, -half, 1)), P('side' + b, ...D)], lines: [], grain: 0, fabric: 'main', layer: 0, place: { on: 'cone', at, cx: 0, cy: 0, r, span, ref: 'waist', gap: 1.6 } }; };
      const g = { pieces: [mk('front', N('Front', 'الأمام'), 0), mk('back', N('Back', 'الخلف'), 0.5)], seams: [S('sideL', ['front:sideL'], ['-back:sideL']), S('sideR', ['front:sideR'], ['-back:sideR'])] };
      waistband(g, ['front:waist', 'front:waist2', 'back:waist', 'back:waist2'], 3.5, m.waist + 1.5, { dy: 0.4 }); return g;
    },
  },
  dress: {
    name: N('A-line dress', 'فستان'), group: DRESSES, gender: 'female',
    options: [O.ease(7), lenOpt(0, 0, 150), opt('waist', 'Waist shaping', 'تحديد الوسط', 0, 14, 7), O.hem(46), O.neckDrop(12), O.neckW(6), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 66, 0)],
    fabrics: { main: F1('crepe', '#7a2e3b') },
    draft(m, o) { const b = topBase(m, { ease: o.ease }), L = o.length || m.height * 0.6; const g = top({ ...m, shoulder: m.shoulder - (o.sleeve ? 0 : 2.5) }, { ...o, sleeveW: 2 }, { length: () => L, backDrop: 4, waistW: b.W + o.hem / 4 - o.waist, insetF: 2, insetB: 1.4, hemDrop: o.hem * 0.05, hemSA: 2 }); return g; },
  },
  abaya: {
    name: N('Abaya', 'عباية'), group: MODEST, gender: 'female',
    options: [O.ease(34), lenOpt(0, 0, 165), O.hem(70), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 72, 0), opt('cuff', 'Sleeve opening', 'فتحة الكم', 26, 80, 46), O.drop(6), O.neckDrop(8), O.neckW(2)],
    fabrics: { main: F1('nida', '#17191c') },
    draft(m, o) { const g = top(m, { ...o, sleeveW: 8, sleeve: o.sleeve || m.arm }, { length: m => m.height - (m.height - m.waistHeight - m.backLength) - 1 - 3, sleeveHem: () => o.cuff, arm: 8, hemDrop: o.hem * 0.045, hemSA: 2 }); return g; },
  },
  thobe: {
    name: N('Thobe', 'ثوب'), group: MODEST, gender: 'male',
    options: [O.ease(22), lenOpt(0, 0, 165), O.hem(34), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 74, 0), O.sleeveW(3), O.neckDrop(7), opt('neckW', 'Neck width', 'عرض الرقبة', -2, 6, -0.5)],
    fabrics: { main: F1('poplin', '#f3f3ef', { props: { gsm: 145, bendWarp: 11, bendWeft: 8 } }) },
    draft(m, o) {
      const g = top(m, { ...o, drop: 1, sleeve: o.sleeve || m.arm + 3 }, { length: m => m.waistHeight + m.backLength - 7, cuffW: m => m.wrist + 9, arm: 7, hemDrop: o.hem * 0.03, hemSA: 4 }), y = piece(g, 'front').pts.find(p => p.id === 'nkR').y;
      patch(g, 'front', 'placket', N('Placket', 'المرد'), [['bot', -1.7, y - 30], ['r', 1.7, y - 30], ['top', 1.7, y - 0.3], ['l', -1.7, y - 0.3]], ['bot', 'r', 'top', 'l'], { piece: { stiff: 3 } });
      shirtCollar(g, ['front:nkR', 'back:nkR', 'back:nkL', 'front:nkL'], { stand: 3.8, ext: 0, noFall: true, stiff: 14, button: false });
      g.studs = [3, 10, 17, 24].map((d, i) => ({ id: 's' + i, piece: 'placket', x: 0, y: y - d, size: 1 })); return g;
    },
  },
  bomber: {
    name: N('Bomber jacket', 'جاكيت بومبر'), group: OUTER, gender: 'both', rank: 3,
    options: [O.ease(28), lenOpt(0, 0, 100), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 74, 0), O.sleeveW(6), O.drop(3), O.neckDrop(8), O.neckW(3), opt('zip', 'Zip closed (%)', 'إغلاق السحاب (%)', 0, 100, 60, 5), INSIDE.lining(2)],
    fabrics: { main: F1('flight', '#4a5544'), trim: F1('rib', '#39432f'), lining: F1('cupro', '#b05a30') },
    draft(m, o) {
      const g = top(m, { ...o, sleeve: (o.sleeve || longSleeve(m) + 1) - 6 }, { length: m => m.height * (m.gender === 'male' ? 0.385 : 0.355) - 6, cuffW: m => m.wrist + 13, arm: 9, sleeveSA: 1, hemSA: 1, gap: 3.2, sleeveGap: 2.4 });
      openFront(g, 0, 'zip', { closed: o.zip / 100 }); const ch = openNeck(0), n = chainLength(g, ch), w = n * 0.9;
      const r = strip('neckRib', N('Neck rib', 'ريب الرقبة'), w, 6, { fabric: 'trim', stiff: 2, place: { on: 'neck', at: 0.5, x: 0, y: 0, ref: 'hps', dy: 0, width: n * 1.02, slope: -0.28, flare: -0.12 } }); g.pieces.push(r); g.seams.push(S('neck', ch, ['-neckRib:bot']));
      cuffs(g, m, { h: 6.5, w: m => m.wrist + 4 }); hemBand(g, 6.5, 0.86, 'trim', ['frontR:hem', 'back:hem', 'frontL:hem'], true); fixBand(g); if (o.lining) tailor(g, { hem: 5.5, lining: o.lining, hemUp: 1, sleeveUp: 1, raise: 0, band: true }); return g;
    },
  },
  puffer: {
    name: N('Puffer vest', 'صديري منفوخ'), group: OUTER, gender: 'both', rank: 4,
    options: [O.ease(26), lenOpt(0, 0, 100), O.neckDrop(6), O.neckW(4), opt('step', 'Quilting distance', 'مسافة التنجيد', 5, 16, 9), opt('fill', 'Filling (Pa)', 'قوة الحشو (باسكال)', 0, 60, 24, 2), opt('zip', 'Zip closed (%)', 'إغلاق السحاب (%)', 0, 100, 100, 5)],
    fabrics: { main: F1('nylon', '#c2552d'), lining: F1('nylon', '#2b2f33') },
    draft(m, o) {
      const g = top({ ...m, shoulder: m.shoulder - 3 }, { ...o, sleeve: 0 }, { length: m => m.height * (m.gender === 'male' ? 0.385 : 0.36), depth: 2.5, gap: 3.4, hemSA: 1 }); openFront(g, 0, 'zip', { closed: o.zip / 100 });
      const ch = openNeck(0), n = chainLength(g, ch), r = strip('collar', N('Collar', 'الياقة'), n * 0.98, 6.5, { stiff: 5, place: { on: 'neck', at: 0.5, x: 0, y: 0, ref: 'hps', dy: 0, width: n * 1.05, slope: -0.28, flare: -0.05 } }); g.pieces.push(r); g.seams.push(S('neck', ch, ['-collar:bot']));
      quilt(g, ['frontL', 'frontR', 'back'], o.step, o.fill); return g;
    },
  },
};
// the order they are offered in; rank says what goes over what in an outfit (0 under shirts, 4 over everything)
const ORDER = ['tshirt', 'oversized', 'longsleeve', 'raglan', 'vneck', 'crop', 'tank', 'highneck', 'polo', 'shirt', 'blouse', 'sweatshirt', 'hoodie', 'ziphoodie', 'quarterzip', 'cardigan', 'trousers', 'jeans', 'wide', 'flared', 'cargo', 'joggers', 'leggings', 'sirwal', 'shorts', 'sweatshorts', 'pencil', 'aline', 'circle', 'tiered', 'denimskirt', 'dress', 'teedress', 'shirtdress', 'maxidress', 'jumpsuit', 'abaya', 'openabaya', 'kaftan', 'jalabiya', 'thobe', 'bisht', 'bomber', 'varsity', 'trucker', 'overshirt', 'anorak', 'puffer', 'pufferjacket', 'coat', 'blazer'];
const ALL = { ...FIRST, ...STYLES };
export const GARMENTS = Object.fromEntries(ORDER.filter(k => ALL[k]).map(k => [k, ALL[k]]));

export function defaults(kind) { const o = {}; for (const x of GARMENTS[kind].options) o[x.id] = x.def; return o; }
export function draft(kind, m, opts = {}) {
  const G = GARMENTS[kind], o = { ...defaults(kind), ...opts }, g = G.draft(m, o);
  return { kind, name: G.name, options: o, buttons: [], studs: [], fabrics: structuredClone(G.fabrics), ...g };
}
