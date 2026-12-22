# Everwake Clinic

Booking web app, unified desk, AI social agent (n8n), live consultation notes and lab tracking for
Egyptian clinics with labs. Next.js + Supabase + Vercel + n8n.

Start with `CLAUDE.md`, then `docs/SPEC.md`. Accounts and keys: `docs/SETUP.md`.

## What works now (phases 0 and 1)

| Try | Where |
|---|---|
| Book as a patient | `/c/alnoor?src=qr` on a phone: specialty, day, time, done. Search «ضغط» or «ركبه» |
| Race for a slot | Open the same time on two phones and book both. The second is offered other times, and keeps what they typed |
| Change your mind | The booking's own page: add to calendar, or cancel, which frees the slot at once |
| The desk | `/desk` as the secretary. Leave it open and book on a phone: it appears by itself. Confirm it, and the patient's page changes |
| Roles | Sign in as `ahmed@…`: only his patients, with the complaint. The secretary and the owner never see it |
| Booking cards | `/desk/qr`: one code per place, and a sheet of ten cards to print |
| Accounts | `/desk/staff` as the owner: one-time passwords, stop and start |

Mocked until the keys arrive: WhatsApp and n8n (the message is written on the appointment, marked
«تجريبي») and speech-to-text.

## On your own machine

Needs Node 22 and Docker.

```bash
npm install
npm run db:start      # prints the local keys: copy .env.example to .env.local and fill in three
npm run demo          # accounts and sample bookings; copy the passwords it prints
npm run dev
```

Checks: `npm run typecheck`, `npm run lint`, `npm test`, `npm run db:test`.
