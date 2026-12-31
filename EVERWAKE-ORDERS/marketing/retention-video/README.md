# Everwake Orders retention film

A vertical film (1080x1920, 30 fps, about 1:52) on how Everwake Orders brings a guest back: gift, code, Nour, review, birthday, reminder, loyalty card, friend. Egyptian Arabic. Built with HyperFrames, like `../explainer-video`, whose kit, brand, fonts and sound effects it copies.

| Path | What it holds |
|---|---|
| `tools/lines.py` | The voice lines and the pauses around them. Writes `script/timing.json` and `voiceover-lines.txt` |
| `scenes/*.html` | The 13 scenes. Every move is placed at a fraction of its spoken line, so a new recording retimes it |
| `tools/build.mjs` | Wraps the scenes into `compositions/` and `index.html` (generated, don't edit those) |
| `assets/lib/v.css`, `v.js` | The vertical layout over `kit.css`/`kit.js`: headlines, ticket, message, shop front, taps, dust |
| `audio/cues.json`, `tools/mix.mjs` | Sound effects, placed the same way as the picture |

```bash
python3 tools/lines.py && node tools/build.mjs
npm run check
npm run render -- --quality looks --workers 4 --output out/film.mp4
node tools/mix.mjs out/film.mp4 out/final.mp4 [voice.wav]
```

**With the recorded voice:** measure each line, write the lengths to `script/voice.json` (`{"a": 5.9, ...}`), run the commands above, and lay each take at its line's start from `timing.json`.

**Kept true to the product**
- Nour answers on WhatsApp. The QR menu itself has no chat.
- Loyalty is a stamp card, not points.
- The gift form asks name, mobile and birthday. Email is off by default.
- The code reminder goes out 7 days before the 14-day code ends. The birthday message goes out 7 days before.
- The film never says "automation" and names no price for the solution.
