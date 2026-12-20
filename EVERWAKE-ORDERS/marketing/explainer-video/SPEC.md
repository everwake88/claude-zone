# Everwake Orders — explainer film (Egyptian Arabic)

16:9, 1920×1080, 30 fps, 244.5 s. One worked example: two friends who skip a cashier queue,
then the restaurant side, then why guests come back. Voice-over in Egyptian Arabic (the
person records it in ElevenLabs; script in `VOICEOVER.md`, timing in `script/timing.json`).
The product is called a "حل" (solution), never "سيستم". The AI agent is **نور** (Nour).

## Look (from the brand, not a promo skin)

| Token | Value | Use |
| --- | --- | --- |
| stage | `#0B222E` navy, flat | every stage scene; no glow, no vignette, no gradient |
| floor | `#102C3A` band below y = 860, 2 px `#2B4A59` line on top | characters stand on it |
| props line | 4 px `#9FB3BC` at 55% | counters, tables, doors, shop fronts |
| crowd figure | 8 px round-capped `#F3F5F6` lines, head r = 24 | everyone who is not a hero |
| hero figure | 8 px `#D4A94B` (gold bright) lines | the two friends; later "Ahmed" |
| accent | `#B8913F` gold, `#2E7D5B` positive, `#A33B32` critical | one accent per frame |
| product UI | porcelain `#F1F2EF`, ink `#1D1C1A`, demo brand `#C2512F` | phones, dashboard, TV |
| display face | Lalezar (the product's menu-board lettering) | headlines ≥ 64 px, numbers |
| text face | Readex Pro 400–700 (the product's QR face) | UI and labels ≥ 28 px |

Medium: white-chalk line figures on a navy menu board, product screens in their real
porcelain style. The demo restaurant is the fictional "برجر هاوس" (Burger House: burgers and fried chicken, orders BH-…), branches الزمالك and المعادي.

## Motion

- Direction: the story moves **leftward** (Arabic reading order). Characters walk toward
  screen-left; the camera's current carries content **rightward** (x increases).
- Default seam: cut-the-curve rightward — exit `x 0 → +230`, `power4.in`, 0.32 s, fade done
  by 0.24 s; entry `x −230 → 0`, `power4.out`, 0.45 s, ignites at opacity 0.35.
- Spent vectors (3 types in the film): cut-the-curve (default), zoom-through into the phone
  (table → menu, scale 1 → 1.2 / 0.75 → 1, blur 18 px full-frame), inverse zoom for the two
  arrival beats (title card, end card: 1 → 0.8 / 1.25 → 1).
- Figures: anticipation before every walk/sit, contact with the floor (feet on y = 860),
  walk step 0.42 s, thigh ±24°, arm swing ±18°, bob 6 px. Mood states keyed, no idle wobble.
- Reveal each element when the voice names it (`script/timing.json` line starts).
- Text holds ≥ 0.5 s + 0.3 s per word; nothing under 28 px.
- Stillness 0.4 s before each payoff (ring, title, Google review, end logo).

## Banned here

Dark void with glow, neon, purple gradients, pill chips, everything centred and fading up,
three cards in a row, a logo docked in a corner, emoji as icons, crossfades between scenes.

## Shots (scene slots in seconds)

| # | Scene | Slot | What we see |
| --- | --- | --- | --- |
| 1 | queue | 0–8.9 | Shop interior. Five figures in a cashier queue; one taps his chin ("؟" thought), one unrolls a list to the floor. Camera trucks along the queue. |
| 2 | table | 8.9–23.5 | The two gold friends walk in, look at the queue, at each other, walk past, sit at a table, one scans the table QR. Zoom-through into the phone: the menu (photos, prices, categories) scrolls. |
| 3 | ask | 23.5–31.9 | Big phone; the friend speaks, a sound-wave bubble with the request, filter chips land, the grid reflows to 2 dishes. |
| 4 | pay | 31.9–47.7 | Pay sheet: card / wallet / cash; card chosen, total 245 ج.م, paid tick. Waiting page with order number 123 and progress. Phone locks, goes on the table; friends chat; phone rings (lock-screen notification "طلبك جاهز"), shake. |
| 5 | cash | 47.7–62.5 | Split: the friend's phone total = cashier screen total, the cashier taps "اتدفع". Then the friends eat, stand, wave, walk out past the same queue, which is still thinking. |
| 6 | title | 62.5–69.4 | Inverse zoom to the Everwake lockup and the line "Everwake Orders". |
| 7 | everywhere | 69.4–88.6 | One QR mark travels: table stand → business card → delivery bag → social post. Then the three ways to order (صالة / تيك أواي / دليفري) and two ways to pay. |
| 8 | nfc | 88.6–99 | A figure taps a phone on the table stand (NFC waves), menu opens; then a figure walks past a shop front, phone buzzes with an offer. |
| 9 | nour | 99–120.7 | Nour's mark (gold ring + wave) and "نور · صاحية 24 ساعة". WhatsApp chat: voice note, photo, order summary, pay link; then status messages with a delivery figure on a scooter. |
| 10 | ownapp | 120.7–140.2 | An owner holds his own app: download counter stuck low; order tickets keep flowing to generic delivery-app phones. Answer: a familiar menu opened by one scan, a crossed-out download bar. |
| 11 | kitchen | 140.2–156.5 | Kitchen screen with three columns; chef figure says "123 جاهز", ticket slides to Ready; cashier tablet "اتدفع"; TV in the hall with numbers. |
| 12 | dash | 156.5–189.9 | Dashboard tour, one panel per line: menu per branch (toggle per branch, price per branch, "خلص"), map with zones and live drivers, inbox + bookings + customer card, analytics + daily WhatsApp report + POS link. |
| 13 | comeback | 189.9–224.6 | Welcome gift sheet and code; birthday WhatsApp from Nour by name with his favourite dish; "Ahmed" feels at home; stars → Google review / complaint to owner. |
| 14 | friend | 224.6–235.8 | Ahmed sends an invite; friend arrives, both gifts; the chain branches into a network of figures. |
| 15 | end | 235.8–244.5 | Inverse zoom to the lockup, "سكان واحد… وزبون يرجعلك على طول", hold 3 s. |

## Sound

No music source and the voice-over comes later from the person. If the shotcraft audio
library is reachable, a soft music bed (−18 LUFS under voice) and effects on visible
actions (scan beep, pay tick, the ring, notification pings); otherwise delivered silent
and said so. No synthesised tones.
