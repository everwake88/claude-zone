// Writes index.html from script/timing.json (scene slots) and refreshes each scene's beat
// table (the line starts the voice-over is timed to). Run after any retime:
//   node tools/build.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const here = new URL('..', import.meta.url).pathname;
const T = JSON.parse(readFileSync(here + 'script/timing.json', 'utf8'));
const hosts = [];
for (const s of T.scenes) {
  const file = `compositions/${s.id}.html`;
  if (!existsSync(here + file)) continue;
  hosts.push(`      <div id="${s.id}" data-composition-id="${s.id}" data-composition-src="${file}" data-start="${s.start}" data-duration="${s.duration}" data-track-index="${hosts.length % 2 + 1}" data-track-kind="graphics" data-width="1920" data-height="1080"></div>`);
  // beats: local seconds of each voice-over line inside the scene
  const beats = Object.fromEntries(s.lines.map((l) => [l.id, l.at]));
  beats.END = s.duration;
  let src = readFileSync(here + file, 'utf8');
  src = src.replace(/\/\*beats\*\/.*?\/\*end\*\//s, `/*beats*/${JSON.stringify(beats)}/*end*/`);
  writeFileSync(here + file, src);
}
const html = `<!doctype html>
<html lang="ar">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    <title>Everwake Orders — explainer</title>
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <link rel="stylesheet" href="assets/lib/kit.css" />
    <script src="assets/lib/kit.js"></script>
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
`;
writeFileSync(here + 'index.html', html);
console.log('index.html:', hosts.length, 'scenes,', T.total, 's');
