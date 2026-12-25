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
| Garment | 51 ready garments drafted to the body, from T-shirts to a notched-lapel blazer, abayas, thobe and bisht, each with its own shape controls. Search by name in either language or filter by kind. Blank pattern. DXF import. Up to three garments worn together, each with its own thread, buttons and zip. |
| Body | Woman or man, XS to XXL or your own measurements. Wind, skin tone. Standing, walking, jogging, sitting on a stool and more, chosen on the 3D view; the cloth is worked out again for every move. |
| Hand | Take the cloth anywhere on the garment and pull it. It follows smoothly, slides over itself without tangling and falls back when you let go. |
| Pattern | Points, curves, edges, new pieces, darts, inside lines, splitting, mirrored pairs, seams with ease, seam allowance, grain, layers, interfacing, elastic. |
| Inside | The blazer and coat have a lining, front facings, chest canvas, shoulder pads, an under collar and its canvas. Choose no lining, an upper-part lining or a full one, no, half or full canvas, and pads from 0 to 2.5 cm. The lining is a cloth of its own that hangs inside the shell, the canvas stiffens the chest and the pads lift the shoulder. The bomber and varsity jackets have a quilted lining. When you change a shell piece by hand, its lining, facing and canvas change with it. See the inside turns the garment around to show it. |
| Fabric | 29 cloths with weight, stretch, bend and thickness. Change any property. Colours, prints, colourways, shrinkage. |
| Details | Logo, pictures and words on the cloth, topstitching, buttons, zips. |
| Check | Stretch, tension, pressure and room maps on the garment. Room around the body. Finished measurements. Seams that do not match. |
| Output | Photo, turning and walking video, DXF (AAMA/ASTM), SVG, printable pattern (A4, A3, Letter, plotter), size table, tech pack, marker with fabric use and a cost with its own price for each cloth, GLB, USDZ, OBJ, animated OBJ + MDD. |

Every size is graded from the size chart, and a change you make by hand is carried to all sizes.

## Where it is not CLO

- **A sewn sample still decides.** The cloth values are typical for each kind of fabric. They are
  not measured from your roll. For a closer match, change the values under Fabric, Physical
  properties until the cloth behaves like yours.
- Many tight layers, heavy padding and very complex tailoring are less exact than in CLO. The blazer,
  coat, bomber and varsity have an inside, other jackets are unlined. A quilted lining is drawn on the
  inside of its shell and does not hang by itself. Pads and canvas act on the shell, they are not
  shapes you can see. The under collar and collar canvas are cut and listed but not drawn in 3D.
- Sitting on a long lined coat bunches the part under the body. The hem of the padded jacket dips a
  little at the centre front.
- CLO's own project files (`.zprj`, `.zpac`) cannot be opened. Bring patterns across as DXF.
- Trims are buttons and zips. There is no library of buckles, laces or shoes.
- No shared online workspace: send the saved file to work on the same design elsewhere.

## How it is built

No build step: plain JavaScript modules, plus the cloth engine compiled from C.

| Path | What it is |
| --- | --- |
| `engine/cloth.c` | The cloth engine. `build.sh` compiles it to `web/js/cloth.wasm.js` (needs clang and wasm-ld). |
| `web/js/body.js` | The mannequin: measurements, poses, walk. |
| `web/js/pattern.js`, `drafts.js`, `spec.js` | Pattern pieces and seams, the garment library, sizes and measurements. |
| `web/js/blocks.js`, `styles.js` | The building blocks (sleeves, collars, lapels, cuffs, pockets, yokes, tiers) and the garments made from them. |
| `web/js/inside.js` | What a tailored garment has inside: lining, facings, canvas, under collar, shoulder pads. |
| `web/js/mesh.js`, `arrange.js`, `sim.js`, `dress.js` | From flat pieces to cloth on the body. |
| `web/js/fine.js` | The smooth surface the cloth is drawn on: four triangles for each one that is calculated. |
| `web/js/outfit.js` | Several garments on one body. |
| `web/js/outputs.js`, `techpack.js`, `model3d.js` | Files for the cutting room, the factory and 3D programs. |
| `web/js/app.js`, `panels.js`, `plan.js`, `view3d.js` | The screen: state, side panel, pattern table, 3D view. |
| `web/js/i18n.js` | Every word on screen, in English and Arabic. |

### Adding a garment

Write it in `styles.js` from the blocks in `blocks.js`, add its id to `ORDER` in `drafts.js`, and put a
picture of it at `web/img/garments/<id>.webp`. The tests fail if a name, picture or shelf is missing.
A fold line with `turn: 1` or `-1` is a roll line: the cloth beyond it lies back on the piece, as in a
lapel. A seam whose one side is over 15% longer is gathered. Closed zips and buttons are joined like
seams, after the fronts have been laid over each other.

## Tests

Needs Node 22 or newer. Nothing to install.

```bash
cd EVERWAKE-ATELIER && node --test --test-concurrency=2 tests/*.test.mjs
```

They check the sizes against the tape, the shape of the legs, every garment in every size, DXF
written and read back, the marker for overlaps, and then really sew the garments and some outfits and
check that they stay on, that zips and buttons close, and that lapels and collars lie where they
should, that a lining stays inside its shell and follows a change made by hand, that shoulder pads lift the
shoulder, that pulled cloth falls back without a tangle and that waistbands hold while walking. One file at a time is quicker while working: `node --test tests/sew-tailoring.test.mjs`.
`node tests/drape.mjs` prints the drape of all 29 cloths.

## Licences

The body is made from MakeHuman data, which is public domain (CC0), adult shapes only. Libraries are
listed in `web/vendor/LICENSES.md`. No code, garments, bodies or cloth data come from CLO.
