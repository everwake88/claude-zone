# Everwake Salary — product film

A 1080×1350 (4:5) film, about 2 minutes, in the Everwake look of the Everwake Desk film:
navy ground, a gold label, a white headline with its second half in gold, one grey line,
and one white card where the product works.

| Part | What it shows |
|---|---|
| Payday questions | Employees' questions floating in; "Answered on WhatsApp, in seconds." |
| Identity first | The assistant asks for name, national ID and work ID one at a time, checks, verifies |
| Checked by code | The national ID lit up digit by digit; wrong IDs caught, Arabic digits accepted |
| Voice notes | Two voice notes played, written out, checked like text |
| Photos | A sample ID card read: name and national ID boxed |
| The answer | The payslip with every figure counting up; a month-to-month comparison |
| Disputes | A disputed deduction becomes ticket #7; HR replies from the dashboard |
| Privacy | A "manager" asks for others' pay; right details from the wrong number: refused |
| Feels human | Three messages, a short wait, one reply |
| How it fits | WhatsApp → assistant → identity / payroll row / dispute → database → HR dashboard |
| The dashboard | Overview, payroll sheets, identity check, agent instructions, disputes and chats (real screenshots) |
| End card | The Everwake lockup, the line, three points, "Book a free demo · everwake.tech" |

The chats, people and figures are demo data. The ID card is a drawn sample, marked "عينة".

## Files

- `video.html` — the whole film, drawn from one clock. Open `video.html?play` in a browser to watch it live.
- `shots/` — the dashboard screenshots it uses. `capture.cjs` takes them again from a running
  dashboard with the demo company (`npm run build && npm start` in `dashboard/`, demo database).
- `music.py` — the soundtrack: an original 100 BPM track and the interface sounds, timed from the film.
- `render.cjs` — renders every frame at 30 fps and writes `out/everwake-salary-film.mp4`.
- `stills.cjs` — renders chosen moments as stills, to check a change before a full render.

## Render

```sh
node video/render.cjs                      # the whole film, about 12 minutes
node video/render.cjs out/part.mp4 --from 40 --to 52   # one part
node video/stills.cjs out/stills 20 45.5   # stills at 20s and 45.5s
```

Needs Node with Playwright and its Chromium, ffmpeg (libx264, aac), Python 3 with numpy, the
Inter typeface installed (Inter and Inter Display, the brand's type), and internet for the
Google Fonts it loads (IBM Plex Sans Arabic, JetBrains Mono, Noto Color Emoji).

To change words, timings or scenes: each scene is one `scene(seconds, …)` block in `video.html`,
with its times in seconds from the start of that scene.
