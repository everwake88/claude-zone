// More of the garment library: styles built on raglan, batwing, zip-neck, tiered, yoked and quilted blocks.
import { F1, GROUP as G, N, O, S, WAIST, ankleRibs, batwing, belt, both, chainLength, collarRib, cuffs, elen, flap, flapPocket, fixBand, frontYokes, girth, hemBand, hemBandOpen, hood, jeansDetail, joinTrousers, lapels, lenOpt, longSleeve, openFront, openNeck, opt, patch, patchPair, apart, piece, quarterZip, quilt, raglan, shirtCollar, side2, skirtPanel, skirtSides, dartSeams, SHOULDER_ROW, strip, tiers, top, trousers, vRib, waistband, yoke } from './blocks.js';
import { INSIDE, tailor } from './inside.js';

const fullSleeve = (d = 0) => opt('sleeve', 'Sleeve length', 'طول الكم', 0, 74, d), zipOpt = (d = 100) => opt('zip', 'Zip closed (%)', 'إغلاق السحاب (%)', 0, 100, d, 5);
const hipEase = (d, a = -4, b = 44) => opt('ease', 'Hip ease', 'راحة الأرداف', a, b, d), inside = (d = 0, a = 0) => opt('length', 'Inside leg', 'طول الرجل الداخلي', a, 95, d), legHem = (d, a = 26, b = 110) => opt('hemW', 'Hem width', 'عرض الذيل', a, b, d), rise = d => opt('rise', 'Crotch ease', 'راحة الحجر', 0, 24, d), low = d => opt('low', 'Lower waist', 'خفض الوسط', 0, 14, d);
const neckY = g => piece(g, 'front').pts.find(p => p.id === 'nkR').y, male = m => m.gender === 'male';
const elasticWaist = (g, m, o, h, k = 0.9, x = {}) => { const n = chainLength(g, WAIST); waistband(g, WAIST, h, n, { dy: -o.low + 0.4, elastic: girth(m, m.waistHeight - o.low) * k / n, force: x.force ?? 45, stiff: x.stiff ?? 1.5, fabric: x.fabric || 'main' }); };
const backPockets = (g, m, o) => { const x = -m.hips * 0.145, y = -(m.waistHeight - m.hipHeight) * 0.62 - o.low * 0.3; patchPair(g, 'back', 'pocket', 'back pocket', 'الجيب الخلفي', [['b1', x - 6.6, y - 13.5], ['r', x + 6.6, y - 13.5], ['open', x + 7, y], ['l', x - 7, y]], ['b1', 'r', 'l']); };
const ribCollar = (g, ch, h, ratio = 0.9) => { const n = chainLength(g, ch); g.pieces.push(strip('neckRib', N('Neck rib', 'ريب الرقبة'), n * ratio, h, { fabric: 'trim', stiff: 2, place: { on: 'neck', at: 0.5, x: 0, y: 0, ref: 'hps', dy: 0, width: n * 1.02, slope: -0.28, flare: -0.12 } })); g.seams.push(S('neck', ch, ['-neckRib:bot'])); };
// contrast bands down both edges of an open front
const frontBands = (g, w, fabric = 'trim') => { const f = piece(g, 'frontL'), y0 = f.pts[0].y + 1.2, y1 = f.pts.at(-1).y - 0.4, x = Math.max(f.pts[0].x, f.pts.at(-1).x) + 0.3; patchPair(g, 'front', 'band', 'front band', 'شريط الأمام', [['bot', x, y0], ['r', x + w, y0], ['top', x + w, y1], ['l', x, y1]], ['bot', 'r', 'top', 'l'], { fabric }); };
const shirtNeck = () => openNeck(1.75).map(r => r.replace('back:', 'yoke:'));

export const STYLES = {
  longsleeve: {
    name: N('Long-sleeve T-shirt', 'تيشيرت بكم طويل'), group: G.tops, gender: 'both',
    options: [O.ease(12), lenOpt(0, 0, 100), fullSleeve(), O.sleeveW(1), O.drop(1), O.neckDrop(9), O.neckW(3)],
    fabrics: { main: F1('jersey', '#f0ede6', { print: { type: 'breton', color: '#22344f', scale: 2.6, width: 0.36 } }), trim: F1('rib', '#f0ede6') },
    draft(m, o) { const g = top(m, { ...o, sleeve: o.sleeve || longSleeve(m) }, { length: m => m.height * (male(m) ? 0.4 : 0.37), cuffW: m => m.wrist + 5 }); collarRib(g, 0.88, 2); return g; },
  },
  raglan: {
    name: N('Raglan T-shirt', 'تيشيرت راجلان'), group: G.tops, gender: 'both',
    options: [O.ease(14), lenOpt(0, 0, 100), fullSleeve(44), O.sleeveW(1), O.neckDrop(9), O.neckW(2)],
    fabrics: { main: F1('jersey', '#efede8'), sleeves: F1('jersey', '#2a3d55'), trim: F1('rib', '#2a3d55') },
    draft(m, o) { const g = raglan(m, { ...o, sleeve: o.sleeve || longSleeve(m) }, { length: m => m.height * (male(m) ? 0.4 : 0.37), sleeveFabric: 'sleeves' }); collarRib(g, 0.88, 2.2, 'trim', {}, SHOULDER_ROW); return g; },
  },
  vneck: {
    name: N('V-neck T-shirt', 'تيشيرت برقبة V'), group: G.tops, gender: 'both',
    options: [O.ease(10), lenOpt(0, 0, 100), O.sleeve(20), O.sleeveW(1), O.drop(0), O.neckDrop(17), O.neckW(2)],
    fabrics: { main: F1('jersey', '#5b6b73'), trim: F1('rib', '#5b6b73') },
    draft(m, o) { const g = top(m, o, { length: m => m.height * (male(m) ? 0.4 : 0.37), vneck: true }); vRib(g, m, o.neckDrop, 1.8); return g; },
  },
  crop: {
    name: N('Cropped T-shirt', 'تيشيرت قصير'), group: G.tops, gender: 'female',
    options: [O.ease(12), lenOpt(0, 0, 80), O.sleeve(18), O.sleeveW(3), O.drop(3), O.neckDrop(8), O.neckW(2)],
    fabrics: { main: F1('heavyJersey', '#d98b73'), trim: F1('rib', '#d98b73') },
    draft(m, o) { const g = top(m, o, { length: m => m.height * 0.275 }); collarRib(g, 0.88, 2); return g; },
  },
  highneck: {
    name: N('High-neck top', 'توب برقبة عالية'), group: G.tops, gender: 'both',
    options: [O.ease(3), lenOpt(0, 0, 100), fullSleeve(), O.sleeveW(-2), O.neckDrop(7), O.neckW(1), opt('collar', 'Neck height', 'ارتفاع الرقبة', 3, 12, 7)],
    fabrics: { main: F1('rib', '#22282c'), trim: F1('rib', '#22282c') },
    draft(m, o) { const g = top(m, { ...o, sleeve: o.sleeve || longSleeve(m) }, { length: m => m.height * (male(m) ? 0.39 : 0.36), cuffW: m => m.wrist + 2, arm: 3 }); collarRib(g, 0.86, o.collar, 'trim', { stiff: 2 }); return g; },
  },
  blouse: {
    name: N('Balloon-sleeve blouse', 'بلوزة بأكمام منفوخة'), group: G.tops, gender: 'female',
    options: [O.ease(16), lenOpt(0, 0, 100), fullSleeve(), opt('full', 'Sleeve fullness', 'اتساع الكم', 0, 40, 10), O.neckDrop(8), opt('neckW', 'Neck width', 'عرض الرقبة', -2, 6, 0.5)],
    fabrics: { main: F1('crepe', '#e6d8cd'), trim: F1('crepe', '#e6d8cd') },
    draft(m, o) {
      const g = top(m, { ...o, sleeveW: 4, sleeve: (o.sleeve || longSleeve(m) + 3) - 5 }, { length: m => m.height * 0.38, sleeveHem: B => B + o.full, sleeveSA: 1, hemSA: 1.5 }); openFront(g, 1.5, 'button', { n: 7, first: 5, size: 0.9 });
      cuffs(g, m, { h: 5, w: m => m.wrist + 5, fabric: 'main', stiff: 4 }); shirtCollar(g, openNeck(1.5), { stand: 3.2, ext: 1.5, noFall: true, stiff: 5, size: 0.9 }); return g;
    },
  },
  ziphoodie: {
    name: N('Zip hoodie', 'هودي بسحاب'), group: G.sweats, gender: 'both', rank: 2,
    options: [O.ease(28), lenOpt(0, 0, 100), fullSleeve(), O.sleeveW(5), O.drop(5), O.neckDrop(9), O.neckW(3), opt('hood', 'Hood height', 'ارتفاع الهود', 30, 42, 35), zipOpt(70)],
    fabrics: { main: F1('fleece', '#59656c'), trim: F1('rib', '#59656c') },
    draft(m, o) {
      const g = top(m, { ...o, sleeve: (o.sleeve || longSleeve(m)) - 6 }, { length: m => m.height * (male(m) ? 0.39 : 0.36) - 6, cuffW: m => m.wrist + 12, arm: 7, sleeveSA: 1, hemSA: 1, gap: 2.4 }); openFront(g, 0, 'zip', { closed: o.zip / 100 });
      const y = piece(g, 'frontL').pts[0].y + 0.6; patchPair(g, 'front', 'pocket', 'pocket', 'الجيب', [['bot', 1.4, y], ['r1', 17, y], ['r2', 17, y + 7], ['top', 11.5, y + 18], ['l', 1.4, y + 18]], ['bot', 'r1', 'top', 'l']);
      hood(g, o.hood, ['back:nkL', 'frontL:nk'], ['frontR:nk', 'back:nkR']); cuffs(g, m, { h: 6.5, w: m => m.wrist + 3 }); hemBand(g, 6.5, 0.86, 'trim', ['frontR:hem', 'back:hem', 'frontL:hem'], true); fixBand(g); return g;
    },
  },
  quarterzip: {
    name: N('Quarter-zip sweatshirt', 'سويت شيرت بنصف سحاب'), group: G.sweats, gender: 'both', rank: 2,
    options: [O.ease(22), lenOpt(0, 0, 100), fullSleeve(), O.sleeveW(4), O.drop(4), O.neckDrop(7), O.neckW(1.5), opt('depth', 'Zip length', 'طول السحاب', 10, 34, 18), zipOpt(65)],
    fabrics: { main: F1('fleece', '#d8d0c0'), trim: F1('rib', '#d8d0c0') },
    draft(m, o) { const g = top(m, { ...o, sleeve: (o.sleeve || longSleeve(m)) - 6 }, { length: m => m.height * (male(m) ? 0.385 : 0.355) - 6, cuffW: m => m.wrist + 12, arm: 7, sleeveSA: 1, hemSA: 1 }); quarterZip(g, o.depth, o.zip / 100, 7, { stiff: 2 }); cuffs(g, m, { h: 6.5, w: m => m.wrist + 3 }); hemBand(g, 6.5, 0.85); return g; },
  },
  cardigan: {
    name: N('Cardigan', 'كارديجان'), group: G.sweats, gender: 'both', rank: 2,
    options: [O.ease(24), lenOpt(0, 0, 110), fullSleeve(), O.sleeveW(4), O.drop(5), opt('neckDrop', 'Neck depth', 'عمق الرقبة', 12, 40, 26), O.neckW(2)],
    fabrics: { main: F1('knitwear', '#8a6f52'), trim: F1('rib', '#8a6f52', { props: { gsm: 420, thick: 2 } }) },
    draft(m, o) { const g = top(m, { ...o, sleeve: (o.sleeve || longSleeve(m)) - 6 }, { length: m => m.height * (male(m) ? 0.4 : 0.39) - 6, cuffW: m => m.wrist + 12, arm: 8, sleeveSA: 1, hemSA: 1, vneck: true, gap: 2.6 }); openFront(g, 1.5, 'button', { n: 5, first: 1.5, last: 4, size: 1.8 }); ribCollar(g, openNeck(1.5), 3.2, 0.95); piece(g, 'neckRib').place.slope = -Math.min(1, o.neckDrop / 24); cuffs(g, m, { h: 6.5, w: m => m.wrist + 5 }); hemBandOpen(g, 6, 0.9, { ext: 1.5, size: 1.8 }); return g; },
  },

  flared: {
    name: N('Flared jeans', 'جينز فلير'), group: G.trousers, gender: 'both', rank: 0,
    options: [hipEase(3), inside(), legHem(60, 40), opt('knee', 'Knee width', 'عرض الركبة', 30, 60, 36), rise(0.8), low(3)],
    fabrics: { main: F1('denim', '#22334a') },
    draft(m, o) { const g = trousers(m, { ...o, length: o.length || m.inseam - 4 }); waistband(g, WAIST, 4, chainLength(g, WAIST) * 0.98, { dy: -o.low + 0.4 }); backPockets(g, m, o); return jeansDetail(g); },
  },
  cargo: {
    name: N('Cargo trousers', 'بنطلون كارجو'), group: G.trousers, gender: 'both', rank: 0,
    options: [hipEase(11), inside(), legHem(44), rise(2), low(5)],
    fabrics: { main: F1('twill', '#67694f') },
    draft(m, o) {
      const g = trousers(m, { ...o, length: o.length || m.inseam - 4, taper: 0.9 }); waistband(g, WAIST, 4, chainLength(g, WAIST) * 0.985, { dy: -o.low + 0.4 });
      const f = piece(g, 'frontL'), yc = f.pts.find(p => p.id === 'in').y, x1 = f.pts.find(p => p.id === 'out2').x - 2.4;
      both((s, k) => flapPocket(g, 'front' + s, 'cargo' + s, s === 'L' ? [N('Left cargo pocket', 'جيب الكارجو الأيسر'), N('Left pocket flap', 'غطاء الجيب الأيسر')] : [N('Right cargo pocket', 'جيب الكارجو الأيمن'), N('Right pocket flap', 'غطاء الجيب الأيمن')], [...side2(k, x1 - 15.5, x1), yc - 9, 19], { flap: 6.5, stiff: 3 })); backPockets(g, m, o); return g;
    },
  },
  leggings: {
    name: N('Leggings', 'ليقنز'), group: G.trousers, gender: 'both', rank: 0,
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', -24, 6, -14), inside(), opt('hemW', 'Leg opening', 'فتحة الرجل', 14, 34, 20), opt('knee', 'Knee width', 'عرض الركبة', 22, 44, 29), low(1)],
    fabrics: { main: F1('spandex', '#1d2a33') },
    draft(m, o) { const g = trousers(m, { ...o, rise: 0, fork: 0.62, length: o.length || m.inseam - 5, waistEase: -6 }), n = chainLength(g, WAIST); waistband(g, WAIST, 6, n * 0.97, { dy: -o.low + 0.4, elastic: 0.95, force: 24, stiff: 2 }); for (const p of g.pieces) p.place.wrap = true; return g; },
  },
  sirwal: {
    name: N('Sirwal', 'سروال'), group: G.trousers, gender: 'both', rank: 0,
    options: [hipEase(34, 10, 70), inside(), legHem(52), opt('rise', 'Crotch ease', 'راحة الحجر', 4, 34, 16), low(3)],
    fabrics: { main: F1('viscose', '#3c4a44'), trim: F1('viscose', '#3c4a44') },
    draft(m, o) { const g = trousers(m, { ...o, length: (o.length || m.inseam - 6) - o.rise - 6, taper: 1, waistEase: 34 }); elasticWaist(g, m, o, 4.5); ankleRibs(g, m.calf * 0.68, 6, { fabric: 'trim', stiff: 2 }); return g; },
  },
  sweatshorts: {
    name: N('Sweat shorts', 'شورت قطني'), group: G.trousers, gender: 'both', rank: 0,
    options: [hipEase(18, 0), opt('length', 'Inside leg', 'طول الرجل الداخلي', 6, 40, 15), legHem(68, 48, 90), rise(3), low(5)],
    fabrics: { main: F1('fleece', '#b9bfc2') },
    draft(m, o) { const g = trousers(m, { ...o, taper: 1.04, waistEase: 18 }); elasticWaist(g, m, o, 4.5); const x = m.hips * 0.145, y = -(m.waistHeight - m.hipHeight) * 0.66 - o.low * 0.3; patch(g, 'backR', 'pocket', N('Back pocket', 'الجيب الخلفي'), [['b1', x - 6.5, y - 14], ['r', x + 6.5, y - 14], ['open', x + 6.5, y], ['l', x - 6.5, y]], ['b1', 'r', 'l']); return g; },
  },

  tiered: {
    name: N('Tiered maxi skirt', 'تنورة طبقات طويلة'), group: G.skirts, gender: 'female', rank: 0,
    options: [opt('length', 'Length', 'الطول', 45, 110, 88), opt('gather', 'Gathering', 'الكشكشة', 1.1, 2, 1.3, 0.05), opt('ease', 'Hip ease', 'راحة الأرداف', 6, 50, 20)],
    fabrics: { main: F1('viscose', '#b4745a') },
    draft(m, o) { const w = (m.hips + o.ease) / 2, L = o.length, g = { pieces: [], seams: [] }; tiers(g, [[w, L * 0.27], [w * o.gather, L * 0.33], [w * o.gather ** 2, L * 0.4]]); const n = w * 2; waistband(g, ['front:waist', 'back:waist'], 4, n, { dy: 0.4, elastic: m.waist * 0.95 / n, force: 40, stiff: 1.5 }); return g; },
  },
  denimskirt: {
    name: N('Denim skirt', 'تنورة جينز'), group: G.skirts, gender: 'female', rank: 0,
    options: [opt('ease', 'Hip ease', 'راحة الأرداف', 0, 20, 4), opt('length', 'Length', 'الطول', 32, 95, 44), opt('flare', 'Hem flare', 'اتساع الذيل', -8, 60, 12)],
    fabrics: { main: F1('denim', '#5d7b99') },
    draft(m, o) {
      const H = (m.hips + o.ease) / 2, W = (m.waist + 2) / 2, hy = -(m.waistHeight - m.hipHeight), a = { W, H, hemW: H + o.flare / 2, hipY: hy, L: o.length, darts: 2 }, g = { pieces: [skirtPanel('front', N('Front', 'الأمام'), { side: 'front', ...a, dartLen: 8, drop: 0.8 }), skirtPanel('back', N('Back', 'الخلف'), { side: 'back', ...a, dartLen: 11, drop: 1 })], seams: [...skirtSides(), ...dartSeams('front'), ...dartSeams('back')] };
      const ch = ['front:w1', 'front:w2', 'front:w3', 'back:w1', 'back:w2', 'back:w3']; waistband(g, ch, 4, chainLength(g, ch) * 0.99, { dy: 0.4 });
      both((s, k) => { const [x0, x1] = side2(k, H * 0.15, H * 0.15 + 13), y = -14.5; patch(g, 'back', 'pocket' + s, s === 'L' ? N('Right back pocket', 'الجيب الخلفي الأيمن') : N('Left back pocket', 'الجيب الخلفي الأيسر'), [['b1', x0, y - 11], ['b2', (x0 + x1) / 2, y - 13.5], ['r', x1, y - 11], ['open', x1, y], ['l', x0, y]], ['b1', 'b2', 'r', 'l']); }); g.thread = '#c08a4a'; return g;
    },
  },

  teedress: {
    name: N('T-shirt dress', 'فستان تيشيرت'), group: G.dresses, gender: 'female',
    options: [O.ease(24), lenOpt(0, 0, 150), O.hem(16), O.sleeve(22), O.sleeveW(4), O.drop(5), O.neckDrop(9), O.neckW(2)],
    fabrics: { main: F1('heavyJersey', '#31424c'), trim: F1('rib', '#31424c') },
    draft(m, o) { const g = top(m, o, { length: m => m.height * 0.68, hemSA: 2.5 }); collarRib(g, 0.88, 2.2); return g; },
  },
  shirtdress: {
    name: N('Belted shirt dress', 'فستان قميص بحزام'), group: G.dresses, gender: 'female',
    options: [O.ease(18), lenOpt(0, 0, 150), O.hem(40), fullSleeve(), O.sleeveW(3), O.neckDrop(8), opt('belt', 'Belt ease', 'راحة الحزام', 2, 24, 7)],
    fabrics: { main: F1('poplin', '#cfdbe2', { print: { type: 'stripe', color: '#4b6a86', scale: 0.9, width: 0.3 } }), trim: F1('poplin', '#cfdbe2') },
    draft(m, o) {
      const g = top(m, { ...o, drop: 1, sleeve: (o.sleeve || longSleeve(m)) - 6 }, { length: m => m.height * 0.72, cuffW: m => m.wrist + 12, arm: 6, sleeveSA: 1, hemSA: 2, hemDrop: o.hem * 0.03 }); openFront(g, 1.75, 'button', { n: 11, last: 20 }); yoke(g, 9);
      cuffs(g, m, { h: 6, w: m => m.wrist + 6.5, fabric: 'main', stiff: 6 }); shirtCollar(g, shirtNeck(), {}); belt(g, m.waist + o.belt, 4, 0); return g;
    },
  },
  maxidress: {
    name: N('Gathered maxi dress', 'فستان طويل بكشكشة'), group: G.dresses, gender: 'female',
    options: [O.ease(14), lenOpt(0, 0, 160), opt('gather', 'Gathering', 'الكشكشة', 1.1, 2.2, 1.6, 0.05), fullSleeve(), O.sleeveW(7), O.neckDrop(9), O.neckW(3)],
    fabrics: { main: F1('viscose', '#7d8f86', { print: { type: 'dots', color: '#eef0ea', scale: 1.8, width: 0.28 } }) },
    draft(m, o) {
      const w0 = m.backLength + 1, L = o.length || m.waistHeight + m.backLength - 9, W = (m.chest + o.ease) / 2, wW = (m.waist + 16) / 2, g = top(m, { ...o, hem: (wW - W) * 2, sleeve: o.sleeve || longSleeve(m) + 1 }, { length: () => w0, hemSA: 1, sleeveHem: B => B * 0.98, backDrop: 2.5 });
      for (const s of ['L', 'R']) piece(g, 'sleeve' + s).pts.find(p => p.id === 'hem').elastic = { ratio: 0.55, force: 16 };
      tiers(g, [[wW * o.gather, (L - w0) * 0.45], [wW * o.gather * 1.4, (L - w0) * 0.55]], ['front:hem', 'back:hem'], { y0: 0, ids: i => ['skirtF' + (i || ''), 'skirtB' + (i || '')], names: at => at ? N('Skirt back', 'خلف التنورة') : N('Skirt front', 'أمام التنورة') });
      for (const f of ['front', 'back']) piece(g, f).pts.find(p => p.id === 'hem').elastic = { ratio: (m.waist + 5) / (wW * 2), force: 24 }; return g;
    },
  },
  jumpsuit: {
    name: N('Boiler suit', 'أفرول'), group: G.dresses, gender: 'both',
    options: [O.ease(22), inside(), legHem(46), opt('hips', 'Hip ease', 'راحة الأرداف', 6, 40, 18), fullSleeve(), O.sleeveW(3), O.neckDrop(8), zipOpt(80)],
    fabrics: { main: F1('twill', '#3d5166'), trim: F1('twill', '#3d5166') },
    draft(m, o) {
      const hipW = (m.hips + 6) / 2, W = (m.chest + o.ease) / 2, g = top(m, { ...o, hem: (hipW - W) * 2, drop: 2, sleeve: (o.sleeve || longSleeve(m)) - 5 }, { length: m => m.backLength + 3.5, cuffW: m => m.wrist + 12, arm: 7, sleeveSA: 1, hemSA: 1 }); openFront(g, 0, 'zip', { closed: o.zip / 100 });
      cuffs(g, m, { h: 5, w: m => m.wrist + 8, fabric: 'main', stiff: 4 }); shirtCollar(g, openNeck(0), { ext: 0, button: false, stand: 2.8 });
      const y = -m.chest * 0.17 - 3; both((s, k) => flapPocket(g, 'front' + s, 'chest' + s, s === 'L' ? [N('Left chest pocket', 'جيب الصدر الأيسر'), N('Left pocket flap', 'غطاء الجيب الأيسر')] : [N('Right chest pocket', 'جيب الصدر الأيمن'), N('Right pocket flap', 'غطاء الجيب الأيمن')], [...side2(k, 5.5, 17), y, 13], { flap: 5 }));
      joinTrousers(g, m, { ease: o.hips, hemW: o.hemW, length: o.length || m.inseam - 4, rise: 3, taper: 0.9 }); piece(g, 'back').pts.find(p => p.id === 'hem').elastic = { ratio: 0.78, force: 24 }; return g;
    },
  },

  openabaya: {
    name: N('Open abaya', 'عباية مفتوحة'), group: G.modest, gender: 'female', rank: 3,
    options: [O.ease(36), lenOpt(0, 0, 165), O.hem(80), fullSleeve(), opt('cuff', 'Sleeve opening', 'فتحة الكم', 26, 80, 52), O.drop(6), O.neckDrop(9), O.neckW(3), opt('gap', 'Front opening', 'فتحة الأمام', 0, 10, 3.5)],
    fabrics: { main: F1('nida', '#1b1d21'), trim: F1('satin', '#8d7650') },
    draft(m, o) { const g = top(m, { ...o, sleeveW: 9, sleeve: o.sleeve || m.arm }, { length: m => m.waistHeight + m.backLength - 4, sleeveHem: () => o.cuff, arm: 8, hemDrop: o.hem * 0.045, hemSA: 2, gap: 2.6 }); openFront(g, 0, 'open'); apart(g, o.gap); frontBands(g, 4); return g; },
  },
  kaftan: {
    name: N('Kaftan', 'قفطان'), group: G.modest, gender: 'female',
    options: [O.ease(34), lenOpt(0, 0, 165), O.hem(70), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 66, 0), opt('cuff', 'Sleeve depth', 'عمق الكم', 16, 60, 34), O.neckDrop(16), O.neckW(3), opt('belt', 'Belt ease', 'راحة الحزام', 2, 30, 8)],
    fabrics: { main: F1('satin', '#28585a', { props: { gsm: 130, bendWarp: 4, bendWeft: 3 } }), trim: F1('satin', '#b8913f', { props: { gsm: 160 } }) },
    draft(m, o) {
      const g = batwing(m, o, { length: m => m.waistHeight + m.backLength - 5, sleeve: m => m.arm, vneck: true, slope: 16 }), y = neckY(g), L = -piece(g, 'front').pts[0].y;
      patch(g, 'front', 'panel', N('Front panel', 'الشريط الأمامي'), [['bot', -3, -L + 1], ['r', 3, -L + 1], ['top', 3, y - 1.2], ['l', -3, y - 1.2]], ['bot', 'r', 'top', 'l'], { fabric: 'trim' }); belt(g, m.waist + o.belt, 5, 0, { stiff: 8 }); return g;
    },
  },
  jalabiya: {
    name: N('Hooded jalabiya', 'جلابية بقلنسوة'), group: G.modest, gender: 'both', rank: 2,
    options: [O.ease(34), lenOpt(0, 0, 165), O.hem(50), fullSleeve(), opt('cuff', 'Sleeve opening', 'فتحة الكم', 26, 70, 42), O.neckDrop(9), O.neckW(3), opt('hood', 'Hood height', 'ارتفاع الهود', 30, 46, 37)],
    fabrics: { main: F1('flannel', '#8d7d68', { print: { type: 'pinstripe', color: '#4d4335', scale: 2.4 } }), trim: F1('flannel', '#5c4f3e') },
    draft(m, o) { const g = top(m, { ...o, drop: 4, sleeveW: 7, sleeve: o.sleeve || m.arm + 1 }, { length: m => m.waistHeight + m.backLength - 9, sleeveHem: () => o.cuff, arm: 8, hemDrop: o.hem * 0.04, hemSA: 3, gap: 2.4 }), y = neckY(g); patch(g, 'front', 'placket', N('Placket', 'المرد'), [['bot', -1.8, y - 30], ['r', 1.8, y - 30], ['top', 1.8, y - 0.4], ['l', -1.8, y - 0.4]], ['bot', 'r', 'top', 'l'], { fabric: 'trim' }); hood(g, o.hood, undefined, undefined, { peak: 4 }); return g; },
  },
  bisht: {
    name: N('Bisht', 'بشت'), group: G.modest, gender: 'male', rank: 4,
    options: [O.ease(56), lenOpt(0, 0, 165), O.hem(40), opt('sleeve', 'Sleeve length', 'طول الكم', 0, 70, 0), opt('cuff', 'Sleeve depth', 'عمق الكم', 20, 70, 42), O.neckDrop(9), O.neckW(4), opt('gap', 'Front opening', 'فتحة الأمام', 0, 12, 4)],
    fabrics: { main: F1('crepe', '#1d1a17', { props: { gsm: 150 } }), trim: F1('satin', '#b8913f', { props: { gsm: 220, bendWarp: 12, bendWeft: 10 } }) },
    draft(m, o) { const g = batwing(m, o, { length: m => m.waistHeight + m.backLength - 8, sleeve: m => m.arm + 8, slope: 14, gap: 3 }); openFront(g, 0, 'open'); apart(g, o.gap); frontBands(g, 5); ribCollar(g, openNeck(0), 2.4, 1); return g; },
  },

  varsity: {
    name: N('Varsity jacket', 'جاكيت جامعي'), group: G.outer, gender: 'both', rank: 3,
    options: [O.ease(28), lenOpt(0, 0, 100), fullSleeve(), O.sleeveW(6), O.drop(3), O.neckDrop(8), O.neckW(3), INSIDE.lining(2)],
    fabrics: { main: F1('melton', '#22354a'), lining: F1('cupro', '#c9bfa8'), sleeves: F1('leather', '#e6dfd0', { props: { gsm: 420, bendWarp: 90, bendWeft: 80 } }), trim: F1('rib', '#22354a', { print: { type: 'breton', color: '#e6dfd0', scale: 2.2, width: 0.26 } }) },
    draft(m, o) { const g = top(m, { ...o, sleeve: (o.sleeve || longSleeve(m) + 1) - 6 }, { length: m => m.height * (male(m) ? 0.39 : 0.36) - 6, cuffW: m => m.wrist + 13, arm: 9, sleeveSA: 1, hemSA: 1, gap: 3.2, sleeveGap: 2.4, sleeveFabric: 'sleeves' }); openFront(g, 1.5, 'button', { n: 6, first: 3, last: 3, size: 1.5 }); ribCollar(g, openNeck(1.5), 5); cuffs(g, m, { h: 6.5, w: m => m.wrist + 4 }); hemBandOpen(g, 6.5, 0.88, { ext: 1.5, size: 1.5 }); if (o.lining) tailor(g, { hem: 5.5, lining: o.lining, hemUp: 1, sleeveUp: 1, raise: 0, band: true }); return g; },
  },
  trucker: {
    name: N('Denim jacket', 'جاكيت جينز'), group: G.outer, gender: 'both', rank: 3,
    options: [O.ease(18), lenOpt(0, 0, 100), fullSleeve(), O.sleeveW(3), O.drop(1), O.neckDrop(8), opt('neckW', 'Neck width', 'عرض الرقبة', -2, 6, 1.5)],
    fabrics: { main: F1('denim', '#46678a') },
    draft(m, o) {
      const g = top(m, { ...o, sleeve: (o.sleeve || longSleeve(m) + 1) - 5 }, { length: m => m.height * (male(m) ? 0.365 : 0.34) - 4.5, cuffW: m => m.wrist + 12, arm: 8, sleeveSA: 1, hemSA: 1, gap: 2.8, sleeveGap: 2 }); openFront(g, 1.75, 'button', { n: 5, first: 5, last: 6, size: 1.6 }); yoke(g, 9);
      const d = m.chest * 0.165; shirtCollar(g, shirtNeck(), { fall: 6, point: 2.4, stiff: 5, stiffFall: 3, button: false }); frontYokes(g, d); const hem = piece(g, 'frontL').pts[0].y;
      both((s, k) => { const p = piece(g, 'front' + s), [x0, x1] = side2(k, 5, 17); flap(g, 'front' + s, 'flap' + s, s === 'L' ? N('Left pocket flap', 'غطاء الجيب الأيسر') : N('Right pocket flap', 'غطاء الجيب الأيمن'), [x0, x1, -d - 0.7, 6], { point: 1.8, stud: 1.6, stiff: 3 }); for (const [i, a, b] of [[0, x0 + 1, k > 0 ? 6.5 : -11.5], [1, x1 - 1, k > 0 ? 11.5 : -6.5]]) p.lines.push({ id: 'v' + i, kind: 'stitch', pts: [{ id: 'a', x: a, y: -d - 1.2 }, { id: 'b', x: b, y: hem + 0.6 }] }); });
      cuffs(g, m, { h: 5, w: m => m.wrist + 7, fabric: 'main', stiff: 3 }); hemBandOpen(g, 4.5, 0.97, { ext: 1.75, fabric: 'main', stiff: 3, size: 1.6 }); g.thread = '#c08a4a'; g.buttonColor = '#a9713f'; return g;
    },
  },
  overshirt: {
    name: N('Overshirt', 'قميص خارجي'), group: G.outer, gender: 'both', rank: 2,
    options: [O.ease(26), lenOpt(0, 0, 100), fullSleeve(), O.sleeveW(4), O.drop(3), O.neckDrop(8), opt('neckW', 'Neck width', 'عرض الرقبة', -2, 6, 1)],
    fabrics: { main: F1('flannel', '#8b3b34', { print: { type: 'check', color: '#1f2a33', color2: '#e9dfce', scale: 9 } }), trim: F1('flannel', '#8b3b34') },
    draft(m, o) {
      const g = top(m, { ...o, sleeve: (o.sleeve || longSleeve(m) + 1) - 6 }, { length: m => m.height * (male(m) ? 0.43 : 0.41), cuffW: m => m.wrist + 13, arm: 8, sleeveSA: 1, hemSA: 2, gap: 2.6, sleeveGap: 2 }); openFront(g, 1.75, 'button', { n: 6, size: 1.4 }); yoke(g, 9); cuffs(g, m, { h: 6, w: m => m.wrist + 8, fabric: 'main', stiff: 3 }); shirtCollar(g, shirtNeck(), { fall: 5.4, stiff: 6, stiffFall: 4, size: 1.4 });
      const y = -m.chest * 0.17 - 4; both((s, k) => flapPocket(g, 'front' + s, 'chest' + s, s === 'L' ? [N('Left chest pocket', 'جيب الصدر الأيسر'), N('Left pocket flap', 'غطاء الجيب الأيسر')] : [N('Right chest pocket', 'جيب الصدر الأيمن'), N('Right pocket flap', 'غطاء الجيب الأيمن')], [...side2(k, 6, 18.5), y, 14], { flap: 5.5 })); return g;
    },
  },
  anorak: {
    name: N('Anorak', 'أنوراك'), group: G.outer, gender: 'both', rank: 3,
    options: [O.ease(34), lenOpt(0, 0, 100), fullSleeve(), O.sleeveW(6), O.drop(5), O.neckDrop(8), O.neckW(3), opt('hood', 'Hood height', 'ارتفاع الهود', 30, 42, 36), opt('depth', 'Zip length', 'طول السحاب', 14, 40, 26), zipOpt(75)],
    fabrics: { main: F1('nylon', '#c79a3b', { props: { gsm: 120, bendWarp: 16, bendWeft: 14 } }) },
    draft(m, o) {
      const g = top(m, { ...o, sleeve: o.sleeve || longSleeve(m) + 1 }, { length: m => m.height * (male(m) ? 0.42 : 0.4), cuffW: m => m.wrist + 13, arm: 9, sleeveSA: 2, hemSA: 2, gap: 2.8, sleeveGap: 2.2 }); quarterZip(g, o.depth, o.zip / 100, 0); hood(g, o.hood);
      const y = piece(g, 'front').pts[0].y; flapPocket(g, 'front', 'pocket', [N('Front pocket', 'الجيب الأمامي'), N('Pocket flap', 'غطاء الجيب')], [-15, 15, y + 25, 19], { flap: 6.5, stud: 1.6 });
      for (const s of ['L', 'R']) piece(g, 'sleeve' + s).pts.find(p => p.id === 'hem').elastic = { ratio: 0.72, force: 20 }; for (const f of ['front', 'back']) piece(g, f).pts.find(p => p.id === 'hem').elastic = { ratio: 0.8, force: 20 }; return g;
    },
  },
  blazer: {
    name: N('Blazer', 'بليزر'), group: G.outer, gender: 'both', rank: 3,
    options: [O.ease(16), lenOpt(0, 0, 110), fullSleeve(), O.sleeveW(2), opt('waist', 'Waist shaping', 'تحديد الوسط', 0, 12, 5), opt('break', 'Lapel opening', 'فتحة الياقة', 18, 48, 34), opt('lapel', 'Lapel width', 'عرض الياقة', 5, 12, 8.6), opt('neckW', 'Neck width', 'عرض الرقبة', -2, 6, 1.5), INSIDE.pads(1), INSIDE.lining(2), INSIDE.canvas(1)],
    fabrics: { main: F1('suiting', '#8d9499', { props: { gsm: 300, bendWarp: 26, bendWeft: 20 } }), lining: F1('cupro', '#8a3b3f'), canvas: F1('hairCanvas', '#cdbfa3') },
    draft(m, o) {
      const g = top(m, { ...o, drop: 0.5, neckDrop: 9, hem: -2, sleeve: o.sleeve || longSleeve(m) }, { length: m => m.height * (male(m) ? 0.43 : 0.41), cuffW: m => m.wrist + 11, arm: 6, hemSA: 3.5, hemDrop: 1.8, sleeveSA: 3.5, gap: 2.8, sleeveGap: 2, waistW: (m.chest + o.ease) / 2 - o.waist, pads: o.pads }); openFront(g, 2, 'button', { n: 2 });
      lapels(g, { breakY: -o.break, width: o.lapel }); g.buttons = [0, 10.5].map((d, i) => ({ id: 'b' + i, a: { piece: 'frontL', x: 0, y: -o.break - 1.5 - d }, b: { piece: 'frontR', x: 0, y: -o.break - 1.5 - d }, size: 2 })); g.buttonColor = '#2f2a26'; g.thread = '#5b6166';
      tailor(g, { hem: 6.8, lining: o.lining, canvas: o.canvas, pads: o.pads });
      const y = -m.backLength - 11; both((s, k) => flap(g, 'front' + s, 'flap' + s, s === 'L' ? N('Left pocket flap', 'غطاء الجيب الأيسر') : N('Right pocket flap', 'غطاء الجيب الأيمن'), [...side2(k, 8, 22), y, 5.5], { point: 0.2, stud: false, stiff: 2 })); return g;
    },
  },
  coat: {
    name: N('Wool coat', 'معطف صوف'), group: G.outer, gender: 'both', rank: 4,
    options: [O.ease(28), lenOpt(0, 0, 140), O.hem(14), fullSleeve(), O.sleeveW(4), O.drop(2), opt('break', 'Lapel opening', 'فتحة الياقة', 16, 48, 27), opt('lapel', 'Lapel width', 'عرض الياقة', 6, 14, 9.5), opt('neckW', 'Neck width', 'عرض الرقبة', -2, 6, 2.5), INSIDE.pads(0.8), INSIDE.lining(2), INSIDE.canvas(1)],
    fabrics: { main: F1('melton', '#a98a63'), lining: F1('cupro', '#4c5a4a'), canvas: F1('hairCanvas', '#cdbfa3') },
    draft(m, o) {
      const g = top(m, { ...o, neckDrop: 9, sleeve: o.sleeve || longSleeve(m) + 2 }, { length: m => m.height * 0.6, cuffW: m => m.wrist + 14, arm: 9, hemSA: 4, hemDrop: 2.6, sleeveSA: 3.5, gap: 3.4, sleeveGap: 2.6, pads: o.pads }); openFront(g, 3, 'button', { n: 3 });
      lapels(g, { breakY: -o.break, width: o.lapel, stand: 3.4, fall: 5.8, end: 4.4, stitch: { d: 1, rows: 1 }, stiff: 1.2, stiffCollar: 5 }); g.buttons = [0, 13, 26].map((d, i) => ({ id: 'b' + i, a: { piece: 'frontL', x: 0, y: -o.break - 1.8 - d }, b: { piece: 'frontR', x: 0, y: -o.break - 1.8 - d }, size: 2.6 })); g.buttonColor = '#4a3a2a'; g.thread = '#7d6038';
      tailor(g, { hem: 7, shoulder: 4.2, lining: o.lining, canvas: o.canvas, pads: o.pads, free: true, hemUp: 2.5 });
      const y = -m.backLength - 12; both((s, k) => flapPocket(g, 'front' + s, 'pocket' + s, s === 'L' ? [N('Left pocket', 'الجيب الأيسر'), N('Left pocket flap', 'غطاء الجيب الأيسر')] : [N('Right pocket', 'الجيب الأيمن'), N('Right pocket flap', 'غطاء الجيب الأيمن')], [...side2(k, 8.5, 25), y, 20], { flap: 7, stud: false, stiff: 1.5 })); return g;
    },
  },
  pufferjacket: {
    name: N('Puffer jacket', 'جاكيت منفوخ'), group: G.outer, gender: 'both', rank: 4,
    options: [O.ease(34), lenOpt(0, 0, 110), fullSleeve(), O.sleeveW(8), O.drop(3), O.neckDrop(6), O.neckW(4), opt('step', 'Quilting distance', 'مسافة التنجيد', 6, 18, 11), opt('fill', 'Filling (Pa)', 'قوة الحشو (باسكال)', 0, 60, 24, 2), zipOpt(100)],
    fabrics: { main: F1('nylon', '#26343d'), lining: F1('nylon', '#4a565d') },
    draft(m, o) {
      const g = top(m, { ...o, sleeve: o.sleeve || longSleeve(m) + 1 }, { length: m => m.height * (male(m) ? 0.4 : 0.38), depth: 1.5, cuffW: m => m.wrist + 14, arm: 11, gap: 3.6, sleeveGap: 3, hemSA: 1, sleeveSA: 1 }); openFront(g, 0, 'zip', { closed: o.zip / 100 });
      const ch = openNeck(0), n = chainLength(g, ch), r = strip('collar', N('Collar', 'الياقة'), n * 0.98, 7, { stiff: 5, place: { on: 'neck', at: 0.5, x: 0, y: 0, ref: 'hps', dy: 0, width: n * 1.05, slope: -0.28, flare: -0.05 } }); g.pieces.push(r); g.seams.push(S('neck', ch, ['-collar:bot']));
      for (const s of ['L', 'R']) piece(g, 'sleeve' + s).pts.find(p => p.id === 'hem').elastic = { ratio: 0.7, force: 26 }; quilt(g, ['frontL', 'frontR', 'back', 'sleeveL', 'sleeveR'], o.step, o.fill); return g;
    },
  },
};
void elen;
