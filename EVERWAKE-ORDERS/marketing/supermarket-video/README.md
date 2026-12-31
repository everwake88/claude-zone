# Everwake for supermarkets film

A wide film (1920x1080, 30 fps, about 2:11) for a supermarket owner: QR ordering, delivery and pickup, the stock on one screen, the two ways to follow till sales, and the dashboard. Egyptian Arabic, no AI. Built with HyperFrames, like `../retention-video`, whose kit, brand, fonts and sound effects it copies.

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

**With the recorded voice:** measure each line, write the lengths to `script/voice.json` (`{"a": 5.9, ...}`), run the commands above, and lay each take at its line's start from `timing.json`.

## What the film shows that isn't built yet

Agree on scope and dates with the client before promising these:

- The stock section: quantities per product, what sold, what to reorder
- Recording a supplier delivery
- Low-stock alerts
- Scanning a barcode with the phone at the till
- Quantities from his till program. The Foodics, Odoo and Loyverse connectors only exchange whether a product is available

Not shown, but a big catalogue will need it: product search on the ordering page.

## What exists today

Online ordering by QR for delivery and pickup, delivery fee before confirming, sold-out products marked "خلص", the orders board, drivers, order steps for the customer, delivery zones, offers, customers and reports.

ماركت العيلة, its prices and its numbers are made up for the demo.
