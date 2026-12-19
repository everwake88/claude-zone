// Lengthen (or shorten) one scene's slot and shift every later scene:
//   node tools/pad.mjs <scene-id> <seconds>   then   node tools/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const here = new URL('..', import.meta.url).pathname;
const [id, sec] = process.argv.slice(2);
const d = Number(sec);
const T = JSON.parse(readFileSync(here + 'script/timing.json', 'utf8'));
const i = T.scenes.findIndex((s) => s.id === id);
if (i < 0 || !Number.isFinite(d)) { console.error('usage: node tools/pad.mjs <scene-id> <seconds>'); process.exit(1); }
const r = (v) => Math.round(v * 100) / 100;
T.scenes[i].duration = r(T.scenes[i].duration + d);
for (let k = i + 1; k < T.scenes.length; k++) T.scenes[k].start = r(T.scenes[k].start + d);
T.total = r(T.total + d);
writeFileSync(here + 'script/timing.json', JSON.stringify(T, null, 1) + '\n');
console.log(id, '→', T.scenes[i].duration, 's; total', T.total, 's');
