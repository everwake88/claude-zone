// Builds the effects track from audio/cues.json on the beat table in script/timing.json and
// muxes it onto a rendered film (the picture is copied, not re-encoded):
//   node tools/mix.mjs <film.mp4> <out.mp4> [voice.wav]
// With a voice track, the effects sit under it and duck while the voice speaks.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const here = new URL('..', import.meta.url).pathname;
const [film, out, voice] = process.argv.slice(2);
if (!film || !out) { console.error('usage: node tools/mix.mjs <film.mp4> <out.mp4> [voice.wav]'); process.exit(1); }
const T = JSON.parse(readFileSync(here + 'script/timing.json', 'utf8'));
const C = JSON.parse(readFileSync(here + 'audio/cues.json', 'utf8'));
const scene = Object.fromEntries(T.scenes.map((s) => [s.id, s]));
const along = (l, f) => {
  const w = l.warp || [[0, 0], [1, 1]];
  if (f <= 0 || f >= 1) return f;
  const i = w.findIndex((p) => p[0] > f), a = w[i - 1], b = w[i];
  return a[1] + (b[1] - a[1]) * (f - a[0]) / (b[0] - a[0]);
};
const hits = [];
T.scenes.forEach((s, i) => {
  if (i === 0) return;
  if (C.pull.scenes.includes(s.id)) hits.push([s.start, C.pull.sfx, C.pull.gain]);
  else if (!(C.quiet || []).includes(s.id)) hits.push([s.start - C.seam.lead, C.seam.sfx, C.seam.gain]);
});
for (const [id, line, at, sfx, gain] of C.cues) {
  const s = scene[id];
  const l = line && s.lines.find((x) => x.id === line);
  hits.push([l ? s.start + l.at + l.dur * along(l, at) : s.start + at, sfx, gain]);
}
hits.sort((a, b) => a[0] - b[0]);
const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', film];
const parts = [];
hits.forEach(([t, sfx, g], i) => {
  args.push('-i', here + 'audio/sfx/' + sfx + '.mp3');
  const ms = Math.max(0, Math.round(t * 1000));
  parts.push(`[${i + 1}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${g},adelay=${ms}|${ms}[h${i}]`);
});
const mixIn = hits.map((_, i) => `[h${i}]`).join('');
let graph = parts.join(';') + `;${mixIn}amix=inputs=${hits.length}:normalize=0:dropout_transition=0,apad,atrim=0:${T.total}[fx]`;
let map = '[fx]';
if (voice) {
  args.push('-i', voice);
  const v = hits.length + 1;
  graph += `;[${v}:a]aformat=sample_rates=48000:channel_layouts=stereo,apad,atrim=0:${T.total},asplit[vo][key];[fx][key]sidechaincompress=threshold=0.05:ratio=6:attack=20:release=300[fxd];[vo][fxd]amix=inputs=2:normalize=0,alimiter=limit=0.84:level=0:latency=1[mix]`;
  map = '[mix]';
}
args.push('-filter_complex', graph, '-map', '0:v', '-map', map, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-t', String(T.total), out);
execFileSync('ffmpeg', args, { stdio: 'inherit' });
console.log(out, '·', hits.length, 'effects');
