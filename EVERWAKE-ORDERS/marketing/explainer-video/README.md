# Everwake Orders explainer film

A 4-minute, 16:9 film (1920×1080, 30 fps) that sells the Everwake Orders solution with animated stick figures. The voice-over is in Egyptian Arabic.

It is built with [HyperFrames](https://hyperframes.heygen.com): HTML scenes animated with GSAP and rendered to MP4.

- `SPEC.md`: the brief, the story, the shot table and the style rules.
- `VOICEOVER.md`: the 30 voice-over lines with full Egyptian vowel marks and English words in English letters, plus how each should sound and the ElevenLabs settings.
- `voiceover-lines.txt`: the 30 lines alone, one per take, ready to paste into ElevenLabs.
- `full-script.txt`: the same lines as one paragraph per scene, for a single long take.

## Layout

| Path | What it holds |
|---|---|
| `script/timing.json` | The source of truth for timing: each scene's start and length, and when each voice line starts inside it |
| `compositions/*.html` | One file per scene. Each scene's `/*beats*/…/*end*/` table is written by `tools/build.mjs` from `timing.json` |
| `index.html` | The root timeline. It is generated, so don't edit it by hand |
| `assets/lib/kit.js`, `kit.css` | The shared rig: stick figures and their poses, the walk cycle, icons, dishes, phones, and the motion helpers (enter/exit, zooms, cascades) |
| `assets/shots/` | Screenshots of the real product, taken on a local demo restaurant ("مشويات النيل") with made-up data |
| `assets/brand/`, `assets/fonts/` | The Everwake logo files, plus Readex Pro and Lalezar (both OFL, licences included) |
| `audio/cues.json`, `audio/sfx/` | The sound-effect cues, timed to scenes and voice lines, and the nine Mixkit effects (free licence, see `audio/sfx/ATTRIBUTION.md`) |
| `ledger.json` | Every scene change and the transition it uses |

## Commands

```bash
npm run check                      # lint + runtime check of every scene
npx hyperframes snapshot --at 12,40 -o snaps   # stills at given seconds
npm run render -- --quality looks --output out/film.mp4
node tools/mix.mjs out/film.mp4 out/film-sfx.mp4            # add the sound effects
node tools/mix.mjs out/film.mp4 out/film-final.mp4 vo.wav   # effects + voice-over (effects duck under the voice)
```

## Retiming to the recorded voice

1. Transcribe the ElevenLabs take(s) to get when each line starts and how long it runs.
2. Put those into `script/timing.json`, in the line `at` / `dur` values. A scene that needs more room can be lengthened with `node tools/pad.mjs <scene> <seconds>`, which shifts every later scene.
3. Run `node tools/build.mjs`. It rewrites `index.html` and every scene's beat table, and the animation follows the new beats.
4. Render, then run `tools/mix.mjs` with the voice file.

Sound cues are tied to lines rather than absolute seconds, so they move with the retime too.
