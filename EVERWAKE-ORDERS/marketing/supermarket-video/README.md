# Everwake for supermarkets film

A wide film (1920x1080, 30 fps, about 2:15) for a supermarket owner: QR ordering, delivery and pickup, the stock on one screen, the two ways to follow till sales, and the dashboard. Egyptian Arabic, no AI. Built with HyperFrames, like `../retention-video`, whose kit, brand, fonts and sound effects it copies.

The idea: every product on the shelf wears its stock number, and the dashboard shows the same number. The gold figure is the owner.

| Path | What it holds |
|---|---|
| `tools/lines.py` | The voice lines and the pauses around them. Writes `script/timing.json` and `voiceover-lines.txt` |
| `scenes/*.html` | The 10 scenes. Every move is placed at a fraction of its spoken line, so a new recording retimes it |
| `tools/build.mjs` | Wraps the scenes into `compositions/` and `index.html` (generated, don't edit those) |
| `assets/lib/s.css`, `s.js` | Products, shelf, shop front, bag and phone page over `kit.css`/`kit.js` |
| `audio/cues.json`, `tools/mix.mjs` | Sound effects, placed the same way as the picture |

```bash
python3 tools/lines.py && node tools/build.mjs
npm run check
npm run render -- --quality looks --workers 4 --output out/film.mp4
node tools/mix.mjs out/film.mp4 out/final.mp4 [voice.wav]
```

**The recorded voice** is `audio/voice.mp3`. `tools/voice.py` holds where each line starts and ends in it, writes `script/voice.json` and `script/words.json` (where each word really falls), and lays the lines at their places in `out/voice.wav`.

**With a new recording:** measure each line, write the lengths to `script/voice.json` (`{"a": 5.9, ...}`), run the commands above, and lay each take at its line's start from `timing.json`.

## What the film shows, and where it is in the product

All of it is built (migration 021, December 2026):

- Stock per product, what sold and what to reorder: **Stock**
- A supplier's delivery: **Stock → Record a delivery**
- Low-stock alerts: on the dashboard, and on WhatsApp once the shop's number is connected
- Reading a barcode with the phone: **Till**
- Quantities from his cashier program: Foodics, Odoo and Loyverse in **Settings → Cashier system**, any other over the API

Ask the client which cashier program he uses before promising a date: Foodics needs its approval of Everwake's app first.

ماركت العيلة, its prices and its numbers are made up for the demo.
