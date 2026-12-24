# Everwake Clinic

Booking web app, unified desk, AI social agent (n8n), live consultation notes and lab tracking for
Egyptian clinics with labs. Next.js + Supabase + Vercel + n8n.

Start with `CLAUDE.md`, then `docs/SPEC.md`. Accounts and keys: `docs/SETUP.md`.

## What works now (phases 0 to 8)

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
| The consultation | `/desk/queue` as `ahmed@…`: press «ابدأ» beside عبد العزيز منصور. His last visit in three lines, every visit and lab result under it |
| Typing while they talk | On that page, «مايك الجهاز ده»: each question and answer appears as it is said, grey and then solid. Without a key a sample patient plays a written conversation. «وصّل موبايلك» shows the code for the doctor's own phone |
| The report | «خلّص الكشف»: the talk comes back as a report. «من الكلام» beside a line shows the words it came from. Correct it, set the follow-up day, «احفظ في ملف المريض», and the lines at the top of the file are rewritten |
| A report still waiting | `/desk/appointments` as `ahmed@…`: شريف حمدي's report was never saved. It is not in the file until it is |
| Order tests | In a visit as `ahmed@…`: «اطلب تحاليل», tick two or three, «اطلب». Keep `/desk/lab` open as `lab-staff@…` beside it: the order is there within a second, under the patient's name. The patient's instructions (fasting, timing) are on `/desk/messages` |
| The lab's board | `/desk/lab` as `lab-staff@…`: drawn, being analysed, with the lab doctor, ready. One is late, in red. Open an order: «الليبلات» prints a label for each tube. Type the numbers (high and low mark themselves) or add a PDF, and send it for review |
| Approve a result | The same page as `lab-doctor@…`: correct, send back with a reason, or approve. It appears on the screen of the doctor who asked, and `/desk/appointments` lists it under «نتايج جديدة من المعمل» |
| The patient's result | Press «اكتب الرسايل اللي جه وقتها» on `/desk/messages` (after nine in the morning), open the link in تهاني رفعت's «نتيجتك جاهزة» and ask for the code. A sample patient's code is shown on the page, because nothing is really sent |
| A sensitive test | سمير غالي's, as `lab-doctor@…`: approve it. The message says to come and collect it, with no link and no name of the test |
| The secretary and results | `/desk/lab` as `secretary@…`: who is waiting, who is ready. Never which test, never a number |
| Tests and normal ranges | `/desk/tests` as `lab-doctor@…` or the owner: price, instructions, how long it takes, collect-only, and the lines of its result |
| The follow-up | `/desk/messages` as the secretary, «اكتب الرسايل اللي جه وقتها» (after nine in the morning): نبيل حافظ's day is near, and a time is being kept. Tap «تأكيد الميعاد» and it is booked, or «ميعاد تاني» for a link to د. منى's times. ماجدة شكري's day is full, so hers asks to choose |
| Where it comes from | `/desk/appointments` as `ahmed@…`, حلمي رياض's visit: the day the doctor set, and when the patient will be told. Change it with «عدّل»: a day the doctor doesn't work says so |
| The owner's numbers | Sign in as `owner@…`: bookings by day and by doctor, who didn't come, income, where bookings come from and how long results take. Today, 7 days or 30 days, the last two beside the period before |
| Prices | `/desk/settings` as the owner: the visit and the follow-up of each doctor, and how long after a visit the follow-up price holds |
| Reminders | `/desk/messages`: press «اكتب الرسايل اللي جه وقتها», then tap a reminder's own buttons as if you were the patient: confirm, cancel, change |
| A freed time | Cancel one of tomorrow's bookings with د. أحمد سامي (his day is full, and four people are waiting). The first three get an offer on `/desk/messages`. Tap «احجزهولي» on one: it is booked, and the others hear it is taken |
| The waitlist | `/desk/waitlist`: who is waiting, who has an offer, and adding someone who calls |
| Message times | `/desk/settings` as the owner: when reminders and the doctors' morning lists go out, whether patients hear about their turn, and each doctor's WhatsApp |
| Booking cards | `/desk/qr`: one code per place, and a sheet of ten cards to print |
| Accounts | `/desk/staff` as the owner: one-time passwords, stop and start |
| The clinic's own data | `/desk/settings/clinic` as the owner: «نزّل الملف», change a price or add a doctor in Excel, upload it. It lists what is going to change, and what is wrong with its line, before anything is saved. The logo and the photos are beside it |
| A day off | `/desk/appointments` → «أيام الإجازة» as the secretary: close tomorrow for one doctor. It says who is booked, the day disappears from the booking page, and their apologies are on `/desk/messages` |
| A new clinic | `npm run clinic -- --slug … --name … --owner … --email …`: its page, its owner's account, and an empty Excel file to fill in |
| Every message, on one page | `docs/MESSAGES.md` |

Mocked until the keys arrive: WhatsApp, Instagram, Messenger and n8n (every message is written on the messages page,
marked «تجربة، متبعتتش»), speech-to-text and the consultation report. The lab needs no key of its own. A written conversation is only ever shown for a sample
patient: for a real one the screen says that typing isn't connected, and the doctor writes the report. Until the keys arrive the assistant is a small script that knows certain words, enough
to see the whole path; the real one is Claude, inside n8n. The n8n workflows are ready to import: `n8n/README.md`.

Two rules worth knowing when you try it. Waitlist offers go out between 9 in the morning and 10 at night, so
nobody is woken up. «نتيجتك جاهزة» and the follow-up reminder wait for the morning too. A reminder is skipped when the booking was made too close to it.

The sample line on `/desk/queue` is built around the moment `npm run demo` runs. `npm run demo -- --bookings` brings it back to now,
and takes back whatever was done in the sample patients' visits.

## On your own machine

Needs Node 22 and Docker.

```bash
npm install
npm run db:start      # prints the local keys: copy .env.example to .env.local and fill in three
npm run demo          # accounts and sample bookings; copy the passwords it prints
npm run dev
```

Checks: `npm run typecheck`, `npm run lint`, `npm test`, `npm run db:test`, and `npm run backup:drill`, which backs up the local
database, empties it, puts it back and compares everything. A crowd: `scripts/load/`, first `fill.sql` for two years of bookings, then `npm run load`.
