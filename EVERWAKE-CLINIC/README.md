# Everwake Clinic

Booking web app, unified desk, AI social agent (n8n), live consultation notes and lab tracking for
Egyptian clinics with labs. Next.js + Supabase + Vercel + n8n.

Start with `CLAUDE.md`, then `docs/SPEC.md`. Accounts and keys: `docs/SETUP.md`.

## What works now (phases 0 to 4)

| Try | Where |
|---|---|
| Book as a patient | `/c/alnoor?src=qr` on a phone: specialty, day, time, done. Search «ضغط» or «ركبه» |
| Race for a slot | Open the same time on two phones and book both. The second is offered other times, and keeps what they typed |
| Change your mind | The booking's own page: move it to another time, add it to the calendar, or cancel, which frees the slot at once |
| Wait for a full day | A doctor whose day is full shows «ادخل قايمة الانتظار». With a booking already: «بلّغني لو فضي ميعاد أقرب» |
| The desk | `/desk` as the secretary. Leave it open and book on a phone: it appears by itself. Confirm it, and the patient's page changes |
| Roles | Sign in as `ahmed@…`: only his patients, with the complaint. The secretary and the owner never see it |
| The assistant | `/desk/inbox` → «جرّب المساعد»: write as a patient would. Ask «بكام صورة الدم؟», then «عايز احجز كشف قلب» and go through to a booking. Then «أوقف دوا الضغط؟»: it stops, says a person will answer, and the desk shows why |
| The inbox | `/desk/inbox` as the secretary: WhatsApp, Instagram and Messenger together, longest waiting first. Answer one, give it back with «رجّعها للمساعد», close it with «خلصت». New bookings are at the top with «أكّد» |
| What the assistant knows | `/desk/settings/answers` as the owner: add «بتاخدوا تأمين؟» and its answer, then ask it. Switch the assistant off in `/desk/settings`, and every conversation goes to the secretary |
| Today's line | `/desk/queue` as the secretary, or as `ahmed@…` on a phone beside it. Press «دخّل»: both screens move. «عدّيه» passes someone who isn't in the room, «رجّع» takes back a wrong tap, «وصل» marks who came |
| Their place, live | In `/desk/queue`, tap a name → «اللي المريض شايفه»: «قدامك اتنين، حوالي ١٥ دقيقة». Leave it open and let someone in: it follows by itself. The same line shows the WhatsApp message they got |
| Reminders | `/desk/messages`: press «اكتب الرسايل اللي جه وقتها», then tap a reminder's own buttons as if you were the patient: confirm, cancel, change |
| A freed time | Cancel one of tomorrow's bookings with د. أحمد سامي (his day is full, and four people are waiting). The first three get an offer on `/desk/messages`. Tap «احجزهولي» on one: it is booked, and the others hear it is taken |
| The waitlist | `/desk/waitlist`: who is waiting, who has an offer, and adding someone who calls |
| Message times | `/desk/settings` as the owner: when reminders and the doctors' morning lists go out, whether patients hear about their turn, and each doctor's WhatsApp |
| Booking cards | `/desk/qr`: one code per place, and a sheet of ten cards to print |
| Accounts | `/desk/staff` as the owner: one-time passwords, stop and start |

Mocked until the keys arrive: WhatsApp, Instagram, Messenger and n8n (every message is written on the messages page,
marked «تجربة، متبعتتش») and speech-to-text. Until then the assistant is a small script that knows certain words, enough
to see the whole path; the real one is Claude, inside n8n. The n8n workflows are ready to import: `n8n/README.md`.

Two rules worth knowing when you try it. Waitlist offers go out between 9 in the morning and 10 at night, so
nobody is woken up. A reminder is skipped when the booking was made too close to it.

The sample line on `/desk/queue` is built around the moment `npm run demo` runs. `npm run demo -- --bookings` brings it back to now.

## On your own machine

Needs Node 22 and Docker.

```bash
npm install
npm run db:start      # prints the local keys: copy .env.example to .env.local and fill in three
npm run demo          # accounts and sample bookings; copy the passwords it prints
npm run dev
```

Checks: `npm run typecheck`, `npm run lint`, `npm test`, `npm run db:test`.
