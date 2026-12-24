# Everwake Atelier

Everwake's own 3D garment studio. Draw or change a pattern, sew it on a body that has real
measurements, watch the cloth hang and move, then send the cutting room the files. It does the job
a studio uses CLO 3D for, with our own engine, our own garments and our own name on it.

It runs in the browser (Chrome, Edge, Safari or Firefox), in English and Arabic, on a computer and
on a phone. Nothing to install, no account, and no server: designs stay in the browser that made
them until you save a file.

## Open it

It is a plain website in `web/`. Any static host works. To run it from this folder:

```bash
cd EVERWAKE-ATELIER/web && python3 -m http.server 8080
```

Then open `http://localhost:8080`. Add `?lang=ar` for Arabic, `?new=jeans` to start from a garment.

## What it does

| Step | What you can do |
| --- | --- |
| Garment | 20 ready garments drafted to the body, each with its own shape controls. Blank pattern. DXF import. Up to three garments worn together. |
| Body | Woman or man, XS to XXL or your own measurements. Poses, walking, wind, skin tone. |
| Pattern | Points, curves, edges, new pieces, darts, inside lines, splitting, mirrored pairs, seams with ease, seam allowance, grain, layers, interfacing, elastic. |
| Fabric | 22 cloths with weight, stretch, bend and thickness. Change any property. Colours, prints, colourways, shrinkage. |
| Details | Logo, pictures and words on the cloth, topstitching, buttons, zips. |
| Check | Stretch, tension, pressure and room maps on the garment. Room around the body. Finished measurements. Seams that do not match. |
| Output | Photo, turning and walking video, DXF (AAMA/ASTM), SVG, printable pattern (A4, A3, Letter, plotter), size table, tech pack, marker with fabric use and cost, GLB, USDZ, OBJ, animated OBJ + MDD. |

Every size is graded from the size chart, and a change you make by hand is carried to all sizes.

## Where it is not CLO

- **A sewn sample still decides.** The cloth values are typical for each kind of fabric. They are
  not measured from your roll. For a closer match, change the values under Fabric, Physical
  properties until the cloth behaves like yours.
- Many tight layers, heavy padding and very complex tailoring are less exact than in CLO.
- CLO's own project files (`.zprj`, `.zpac`) cannot be opened. Bring patterns across as DXF.
- Trims are buttons and zips. There is no library of buckles, laces or shoes.
- No shared online workspace: send the saved file to work on the same design elsewhere.

## How it is built

No build step: plain JavaScript modules, plus the cloth engine compiled from C.

| Path | What it is |
| --- | --- |
| `engine/cloth.c` | The cloth engine. `build.sh` compiles it to `web/js/cloth.wasm.js` (needs clang and wasm-ld). |
| `web/js/body.js` | The mannequin: measurements, poses, walk. |
| `web/js/pattern.js`, `drafts.js`, `spec.js` | Pattern pieces and seams, the 20 garments, sizes and measurements. |
| `web/js/mesh.js`, `arrange.js`, `sim.js`, `dress.js` | From flat pieces to cloth on the body. |
| `web/js/outfit.js` | Several garments on one body. |
| `web/js/outputs.js`, `techpack.js`, `model3d.js` | Files for the cutting room, the factory and 3D programs. |
| `web/js/app.js`, `panels.js`, `plan.js`, `view3d.js` | The screen: state, side panel, pattern table, 3D view. |
| `web/js/i18n.js` | Every word on screen, in English and Arabic. |

## Tests

Needs Node 22 or newer. Nothing to install.

```bash
cd EVERWAKE-ATELIER && node --test --test-concurrency=2 tests/*.test.mjs
```

They check the sizes against the tape, the shape of the legs, every garment in every size, DXF
written and read back, the marker for overlaps, and then really sew garments and outfits and check
that they stay on. `node tests/drape.mjs` prints the drape of all 22 cloths.

## Licences

The body is made from MakeHuman data, which is public domain (CC0), adult shapes only. Libraries are
listed in `web/vendor/LICENSES.md`. No code, garments, bodies or cloth data come from CLO.
