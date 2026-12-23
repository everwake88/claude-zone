# Everwake Travel: the design

Two surfaces, one family. The **dashboard** is a desk where people work all day. The **public
pages** (offer, trip, supplier, invoice, landing, chat) belong to the agency: its name, logo and
colour, with Everwake signed once at the very end.

Tokens live in `src/app/globals.css` (dashboard) and `src/components/public/public.css` (public,
scope `.pub`). Use them; do not add colours.

## Dashboard

**Scene.** A bright agency office, a screen beside a phone, many short tasks. A mist frame holds
the navigation and the work sits on one white sheet.

| Role | Token | Use |
|---|---|---|
| Ink | `--color-ink` `#0b222e` | text and the one main button |
| Lagoon | `--color-lagoon` `#0f7285` | data, links, focus. The only chart hue. |
| Sign yellow | `--color-sign` `#f5b800` | "this needs you", and nothing else |
| Positive, negative | `--color-pos`, `--color-neg` | states, always with a word |

Type is Rubik in both scripts. Body 14px, one `h1` per screen, and under it a sentence that says
what the screen found: "3 payments wait to be checked", not "Manage your payments".

**The trip line** (`.trip`) is the product's own mark: a route whose filled stops are confirmed
and open stops are not. Use it wherever a trip's state appears.

Rules:
- Tables with numbers at the end edge, tabular. No zebra, no icon tiles, no gradients, no shadows
  at rest, no uppercase labels.
- A count badge only on a queue somebody must act on.
- An empty screen says what will be here and gives the first step.
- Detail opens in a drawer over the list; the address changes, so it can be sent to a colleague.
- Charts: one hue, a tooltip and a table view.
- Motion is feedback only: 120 to 200 ms, `--ease-out`, none on keyboard actions, off with
  reduced motion.
- Controls are at least 40px high on touch. On a phone, a row's actions go under its text.

## Public pages

White, 16px, 48px controls. The first screen is one picture and one field of the agency's colour
(`lib/brand.ts` darkens or lightens it until text passes AA). The trip is told as a vertical
**route** (`.way`). Facts come before persuasion: total, what is in it, until when it holds.

- The total is never in small print, and what is not confirmed says so in words.
- One main action, repeated in a bar at the foot of a phone.
- It prints: an offer or invoice is often forwarded as PDF.

## Two languages

- Write both when writing either: `t('English', 'عربي')`. Arabic is Egyptian-friendly standard,
  short, and addresses the reader directly.
- Logical properties only (`margin-inline`, `text-start`). Arrows and the trip line follow `--dir`.
- Names, codes, phones and money go in `<bdi>`, or in `<Dots of={[…]} />` on one line.
- Arabic plurals through `arCount`.
- No letter-spacing on Arabic, ever.

## Words

Plain verbs on buttons (Save, Send, Take over). An error says what happened and what to do. Never
"successfully", never "please note". A disabled button says why beside it.

## Before you commit a screen

Look at it at 390 and 1440 wide, in Arabic and English, with a long name, with nothing in it and
with a hundred rows. Then as a colleague without permission for it.
