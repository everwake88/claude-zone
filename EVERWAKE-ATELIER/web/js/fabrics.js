// Fabric library. Mechanical values are typical measured ranges for each cloth:
//   gsm        weight, g/m²            thick    thickness, mm
//   warp/weft  tension stiffness, N/m  shear    shear stiffness, N/m
//   bendWarp/bendWeft  bending rigidity, µN·m (gf·cm²/cm × 98)
//   limit      stretch at which the cloth locks (0.05 = 5%)   friction  against skin and other cloth
// Look: weave (see textures.js), rough, sheen, repeat of the weave in mm.
const f = (en, ar, group, m, look) => ({ name: { en, ar }, group, ...m, ...look });
export const FABRICS = {
  jersey: f('Cotton jersey', 'جيرسيه قطن', 'knit', { gsm: 180, thick: 0.6, warp: 260, weft: 130, shear: 60, bendWarp: 3, bendWeft: 2, limit: 0.32, friction: 0.35 }, { weave: 'jersey', rough: 0.92, sheen: 0.25, repeat: 1.4 }),
  heavyJersey: f('Heavy jersey 240', 'جيرسيه ثقيل 240', 'knit', { gsm: 240, thick: 0.85, warp: 420, weft: 240, shear: 95, bendWarp: 9, bendWeft: 7, limit: 0.24, friction: 0.38 }, { weave: 'jersey', rough: 0.94, sheen: 0.25, repeat: 1.7 }),
  rib: f('Cotton rib', 'ريب قطن', 'knit', { gsm: 260, thick: 1.1, warp: 380, weft: 70, shear: 60, bendWarp: 10, bendWeft: 5, limit: 0.7, friction: 0.45 }, { weave: 'rib', rough: 0.93, sheen: 0.25, repeat: 3 }),
  pique: f('Piqué', 'بيكيه', 'knit', { gsm: 210, thick: 0.8, warp: 420, weft: 260, shear: 90, bendWarp: 8, bendWeft: 6, limit: 0.22, friction: 0.35 }, { weave: 'pique', rough: 0.9, sheen: 0.2, repeat: 2.2 }),
  fleece: f('Brushed fleece', 'فليس قطن', 'knit', { gsm: 330, thick: 1.9, warp: 620, weft: 380, shear: 150, bendWarp: 30, bendWeft: 24, limit: 0.2, friction: 0.45 }, { weave: 'fleece', rough: 0.97, sheen: 0.5, repeat: 2 }),
  spandex: f('Sports stretch', 'قماش رياضي مطاط', 'knit', { gsm: 230, thick: 0.55, warp: 130, weft: 110, shear: 55, bendWarp: 2, bendWeft: 2, limit: 0.9, friction: 0.25 }, { weave: 'jersey', rough: 0.5, sheen: 0.4, repeat: 0.9 }),
  knitwear: f('Chunky knit', 'تريكو سميك', 'knit', { gsm: 380, thick: 2.6, warp: 240, weft: 130, shear: 60, bendWarp: 26, bendWeft: 18, limit: 0.45, friction: 0.45 }, { weave: 'jersey', rough: 0.96, sheen: 0.45, repeat: 5 }),
  poplin: f('Cotton poplin', 'بوبلين قطن', 'woven', { gsm: 118, thick: 0.25, warp: 3800, weft: 2600, shear: 70, bendWarp: 9, bendWeft: 6, limit: 0.04, friction: 0.3 }, { weave: 'plain', rough: 0.78, sheen: 0.1, repeat: 0.7 }),
  oxford: f('Oxford', 'أكسفورد', 'woven', { gsm: 145, thick: 0.4, warp: 3400, weft: 2400, shear: 85, bendWarp: 14, bendWeft: 11, limit: 0.05, friction: 0.32 }, { weave: 'plain', rough: 0.85, sheen: 0.1, repeat: 1.4 }),
  linen: f('Linen', 'كتان', 'woven', { gsm: 170, thick: 0.45, warp: 4200, weft: 3600, shear: 60, bendWarp: 26, bendWeft: 20, limit: 0.03, friction: 0.3 }, { weave: 'linen', rough: 0.88, sheen: 0.08, repeat: 1.6 }),
  twill: f('Cotton twill', 'تويل قطن', 'woven', { gsm: 245, thick: 0.5, warp: 4800, weft: 3200, shear: 120, bendWarp: 32, bendWeft: 20, limit: 0.04, friction: 0.35 }, { weave: 'twill', rough: 0.82, sheen: 0.12, repeat: 1.2 }),
  corduroy: f('Corduroy', 'قطيفة مضلعة', 'woven', { gsm: 320, thick: 1.3, warp: 4200, weft: 2600, shear: 150, bendWarp: 60, bendWeft: 30, limit: 0.04, friction: 0.42 }, { weave: 'rib', rough: 0.95, sheen: 0.6, repeat: 3.2 }),
  flannel: f('Brushed flannel', 'فلانيل', 'woven', { gsm: 210, thick: 0.9, warp: 2600, weft: 2000, shear: 80, bendWarp: 20, bendWeft: 16, limit: 0.06, friction: 0.42 }, { weave: 'fleece', rough: 0.96, sheen: 0.45, repeat: 2 }),
  melton: f('Wool melton', 'صوف ملتون', 'woven', { gsm: 480, thick: 2, warp: 2200, weft: 1800, shear: 170, bendWarp: 80, bendWeft: 66, limit: 0.08, friction: 0.42 }, { weave: 'fleece', rough: 0.97, sheen: 0.55, repeat: 1.6 }),
  denim: f('Denim 12 oz', 'دنيم 12 أونصة', 'woven', { gsm: 407, thick: 0.85, warp: 6500, weft: 4200, shear: 230, bendWarp: 95, bendWeft: 55, limit: 0.035, friction: 0.42 }, { weave: 'denim', rough: 0.88, sheen: 0.08, repeat: 1.5 }),
  suiting: f('Wool suiting', 'صوف بدل', 'woven', { gsm: 250, thick: 0.5, warp: 2400, weft: 1700, shear: 60, bendWarp: 15, bendWeft: 11, limit: 0.07, friction: 0.32 }, { weave: 'twill', rough: 0.8, sheen: 0.3, repeat: 0.9 }),
  crepe: f('Crêpe', 'كريب', 'woven', { gsm: 175, thick: 0.4, warp: 1300, weft: 900, shear: 32, bendWarp: 6, bendWeft: 4.5, limit: 0.1, friction: 0.3 }, { weave: 'crepe', rough: 0.76, sheen: 0.2, repeat: 1.2 }),
  nida: f('Nida (abaya)', 'ندى (عبايات)', 'woven', { gsm: 190, thick: 0.4, warp: 1500, weft: 1100, shear: 30, bendWarp: 5, bendWeft: 4, limit: 0.08, friction: 0.26 }, { weave: 'plain', rough: 0.62, sheen: 0.25, repeat: 0.7 }),
  viscose: f('Viscose', 'فسكوز', 'woven', { gsm: 125, thick: 0.25, warp: 1800, weft: 1200, shear: 28, bendWarp: 3, bendWeft: 2.2, limit: 0.07, friction: 0.26 }, { weave: 'plain', rough: 0.66, sheen: 0.2, repeat: 0.7 }),
  satin: f('Silk satin', 'ساتان حرير', 'woven', { gsm: 95, thick: 0.2, warp: 2200, weft: 1500, shear: 20, bendWarp: 3, bendWeft: 2, limit: 0.05, friction: 0.18 }, { weave: 'satin', rough: 0.34, sheen: 0.1, repeat: 0.6 }),
  chiffon: f('Chiffon', 'شيفون', 'woven', { gsm: 45, thick: 0.15, warp: 1100, weft: 800, shear: 12, bendWarp: 1, bendWeft: 0.8, limit: 0.07, friction: 0.2 }, { weave: 'chiffon', rough: 0.6, sheen: 0.1, repeat: 0.6, opacity: 0.55 }),
  taffeta: f('Taffeta', 'تفتا', 'woven', { gsm: 110, thick: 0.2, warp: 4200, weft: 3800, shear: 190, bendWarp: 30, bendWeft: 26, limit: 0.02, friction: 0.22 }, { weave: 'plain', rough: 0.4, sheen: 0.1, repeat: 0.5 }),
  nylon: f('Nylon shell', 'نايلون', 'woven', { gsm: 70, thick: 0.15, warp: 3000, weft: 2800, shear: 160, bendWarp: 9, bendWeft: 8, limit: 0.03, friction: 0.2 }, { weave: 'ripstop', rough: 0.42, sheen: 0.05, repeat: 5 }),
  velvet: f('Velvet', 'قطيفة', 'woven', { gsm: 290, thick: 1.4, warp: 1900, weft: 1300, shear: 70, bendWarp: 20, bendWeft: 15, limit: 0.08, friction: 0.45 }, { weave: 'velvet', rough: 0.9, sheen: 1, repeat: 1 }),
  flight: f('Flight nylon', 'نايلون طيران', 'woven', { gsm: 210, thick: 0.6, warp: 3200, weft: 3000, shear: 180, bendWarp: 28, bendWeft: 24, limit: 0.03, friction: 0.24 }, { weave: 'twill', rough: 0.4, sheen: 0.35, repeat: 0.9 }),
  leather: f('Nappa leather', 'جلد نابا', 'other', { gsm: 540, thick: 0.9, warp: 5200, weft: 4600, shear: 800, bendWarp: 190, bendWeft: 170, limit: 0.12, friction: 0.45 }, { weave: 'leather', rough: 0.48, sheen: 0, repeat: 5.5 }),
  cupro: f('Cupro lining', 'بطانة كوبرو', 'woven', { gsm: 72, thick: 0.12, warp: 2300, weft: 1800, shear: 24, bendWarp: 2.2, bendWeft: 1.6, limit: 0.05, friction: 0.16 }, { weave: 'twill', rough: 0.42, sheen: 0.15, repeat: 0.6 }),
  hairCanvas: f('Hair canvas', 'كانفاس صوف وشعر', 'woven', { gsm: 190, thick: 0.5, warp: 2600, weft: 2600, shear: 170, bendWarp: 60, bendWeft: 150, limit: 0.03, friction: 0.42 }, { weave: 'canvas', rough: 0.95, sheen: 0.05, repeat: 1.6 }),
  canvas: f('Canvas', 'كانفاس', 'woven', { gsm: 400, thick: 0.8, warp: 7000, weft: 6000, shear: 260, bendWarp: 140, bendWeft: 110, limit: 0.03, friction: 0.42 }, { weave: 'canvas', rough: 0.9, sheen: 0.06, repeat: 2.2 }),
};
export const fabricOf = (g, id) => { const s = g.fabrics[id] || Object.values(g.fabrics)[0]; return { ...FABRICS[s.base], ...(s.props || {}), ...s, name: s.name || FABRICS[s.base].name }; };
