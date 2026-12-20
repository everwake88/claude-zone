// Renders the film: every frame of video.html at 30 fps into H.264, the soundtrack from
// music.py (timed by the film's own list of sounds), then both into one MP4.
//
//   node video/render.cjs [out/everwake-salary-film.mp4] [--from S --to S] (a part, for checks)
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const FPS = 30;
const args = process.argv.slice(2);
const flag = (k, d) => { const i = args.indexOf(k); return i >= 0 ? Number(args[i + 1]) : d; };
const outFile = path.resolve(args.find((a) => a.endsWith('.mp4')) || path.join(__dirname, 'out', 'everwake-salary-film.mp4'));
const work = path.join(__dirname, 'out');
fs.mkdirSync(work, { recursive: true });

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1080, height: 1350 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('file://' + path.join(__dirname, 'video.html'));
  await p.waitForFunction(() => window.READY === true, null, { timeout: 60000 });
  const { total, sfx } = await p.evaluate(() => ({ total: window.TOTAL, sfx: window.SFX }));
  const from = flag('--from', 0), to = Math.min(flag('--to', total), total);
  const frames = Math.round((to - from) * FPS);
  console.log(`film ${total.toFixed(2)}s · rendering ${from}–${to}s · ${frames} frames`);

  const silent = path.join(work, 'video-silent.mp4');
  const ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', silent], { stdio: ['pipe', 'inherit', 'inherit'] });
  const started = Date.now();
  for (let i = 0; i < frames; i++) {
    const t = from + i / FPS;
    await p.evaluate((t) => window.seek(t), t);
    const png = await p.screenshot({ type: 'png' });
    if (!ff.stdin.write(png)) await new Promise((r) => ff.stdin.once('drain', r));
    if (i % 150 === 0) console.log(`  ${(t).toFixed(1)}s  (${Math.round((Date.now() - started) / 1000)}s elapsed)`);
  }
  ff.stdin.end();
  await new Promise((r) => ff.on('close', r));
  await b.close();
  if (errs.length) console.log('page errors:', errs);

  // the soundtrack, cut to the same span
  const sfxFile = path.join(work, 'sfx.json');
  fs.writeFileSync(sfxFile, JSON.stringify(sfx));
  const wav = path.join(work, 'audio.wav');
  execFileSync('python3', [path.join(__dirname, 'music.py'), sfxFile, String(total), wav], { stdio: 'inherit' });
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', silent, '-ss', String(from), '-t', String(to - from), '-i', wav,
    '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', outFile], { stdio: 'inherit' });
  console.log('wrote', outFile, `in ${Math.round((Date.now() - started) / 1000)}s`);
})();
