// Renders chosen moments of the film as stills and one contact sheet, to look at before a full render.
//   node video/stills.cjs OUTDIR [t1 t2 …]      (no times: four moments in every scene)
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
(async () => {
  const out = process.argv[2] || path.join(__dirname, 'out', 'stills');
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1080, height: 1350 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto('file://' + path.join(__dirname, 'video.html'));
  await p.waitForFunction(() => window.READY === true, null, { timeout: 60000 });
  const info = await p.evaluate(() => ({ total: window.TOTAL, scenes: [...document.querySelectorAll('.scene')].length }));
  let times = process.argv.slice(3).map(Number);
  if (!times.length) {
    // per scene: a moment in, the middle, and just before it leaves
    const at = await p.evaluate(() => window.SCENES_AT);
    times = at.flatMap(([a, b]) => [a + 1.6, (a + b) / 2 + .4, b - .65]);
  }
  console.log('total', info.total.toFixed(2), 's ·', info.scenes, 'scenes');
  for (const t of times) {
    await p.evaluate((t) => window.seek(t), t);
    await p.screenshot({ path: path.join(out, `t${t.toFixed(2).padStart(6, '0')}.png`) });
  }
  console.log('errors:', errs);
  await b.close();
})();
