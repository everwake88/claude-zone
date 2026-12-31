// Wraps scenes/*.html into compositions and index.html from script/timing.json:
//   python3 tools/lines.py && node tools/build.mjs
// A scene file is markup, a <style> and one <script>. The script gets R (its root), $ and $$ (scoped),
// tl (its timeline), END, and T(line, f): the second at which a fraction f of a voice line has been
// said, so a new recording retimes every move.
import { readFileSync, writeFileSync } from 'node:fs';
const here = new URL('..', import.meta.url).pathname;
const T = JSON.parse(readFileSync(here + 'script/timing.json', 'utf8'));
const hosts = T.scenes.map((s, i) => {
  const src = readFileSync(here + `scenes/${s.id}.html`, 'utf8');
  const js = src.match(/<script>([\s\S]*)<\/script>/)[1];
  const beats = Object.fromEntries(s.lines.map((l) => [l.id, [l.at, l.dur, l.warp || [[0, 0], [1, 1]]]]));
  writeFileSync(here + `compositions/${s.id}.html`, `<template>
${src.replace(/<script>[\s\S]*<\/script>\s*/, '').replace('<style>', '<style>\n    #root { position: absolute; inset: 0; }').trim().replace(/(<\/style>)\s*/, `$1\n  <div id="root" data-composition-id="${s.id}" data-width="1920" data-height="1080">\n`)}
  </div>
  <script>
    (function () {
      const B = ${JSON.stringify(beats)}, END = ${s.duration};
      const T = (id, f) => {
        // f counts along the written line; the recording says where that word really falls
        const [at, dur, w] = B[id]; f = f || 0;
        if (f <= 0 || f >= 1) return at + dur * f;
        const i = w.findIndex((p) => p[0] > f), a = w[i - 1], b = w[i];
        return at + dur * (a[1] + (b[1] - a[1]) * (f - a[0]) / (b[0] - a[0]));
      };
      const R = document.querySelector('[data-composition-id="${s.id}"]');
      const $ = (q) => R.querySelector(q), $$ = (q) => Array.from(R.querySelectorAll(q));
      const tl = gsap.timeline({ paused: true });
${js.trimEnd()}
      window.__timelines["${s.id}"] = tl;
    })();
  </script>
</template>
`);
  return `      <div id="${s.id}" data-composition-id="${s.id}" data-composition-src="compositions/${s.id}.html" data-start="${s.start}" data-duration="${s.duration}" data-track-index="${i % 2 + 1}" data-track-kind="graphics" data-width="1920" data-height="1080"></div>`;
});
writeFileSync(here + 'index.html', `<!doctype html>
<html lang="ar">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    <title>Everwake for supermarkets</title>
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <link rel="stylesheet" href="assets/lib/kit.css" />
    <link rel="stylesheet" href="assets/lib/s.css" />
    <script src="assets/lib/kit.js"></script>
    <script src="assets/lib/s.js"></script>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: 1920px; height: 1080px; overflow: hidden; background: #0B222E; }
      #root { position: relative; width: 1920px; height: 1080px; background: #0B222E; overflow: hidden; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${T.total}" data-width="1920" data-height="1080">
${hosts.join('\n')}
    </div>
    <script>
      window.__timelines["main"] = gsap.timeline({ paused: true });
    </script>
  </body>
</html>
`);
console.log('index.html:', hosts.length, 'scenes,', T.total, 's');
