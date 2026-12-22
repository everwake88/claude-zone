# Everwake Clinic: product spec

Everwake (everwake.tech) sells this system to Egyptian clinics that also run a lab. The promo video
(`reference/video-script.md`, 4:20, Egyptian Arabic) is the contract: **every sentence in it must be
true of the product.** Each feature below quotes the line(s) it fulfils, then lists what "done" means.

## Users and roles

| Role | Arabic | Sees |
|---|---|---|
| Owner / clinic admin | صاحب العيادة | Dashboard numbers, settings, staff accounts. No medical content. |
| Secretary | السكرتارية | Unified inbox, bookings, patient contact details, queue. No medical content. |
| Clinic doctor | دكاترة العيادة | Own schedule, own patients' history, consultation, reports, lab orders and results they ordered. |
| Lab staff | موظفين المعمل | Lab orders, samples, statuses. No consultation reports. |
| Lab doctor | دكاترة المعمل | Lab board, result review and approval. |
| Patient | المريض | Booking web app, WhatsApp/Instagram/Messenger. No login. |

"وكل واحد شايف اللي يخصه بس" means access is enforced in the database (Supabase RLS), not only hidden in the UI.

## Product rules (decided with the founder, do not change without asking)

1. **Prescriptions stay handwritten.** No e-prescription feature. Egyptian doctors and patients expect paper.
2. **Consultation listening saves no audio.** No recording, no voice notes. Audio goes straight to the
   speech-to-text provider (zero-retention mode on) and is dropped. Only text exists.
3. **Consultation text and reports belong to the treating doctor.** Only that doctor's account can read
   a visit's transcript and report. Not shareable from the UI. Screenshots cannot be blocked in a web
   browser; deter them (no copy/export buttons, watermark with the doctor's name) and block them for real
   in the Android doctor app later (FLAG_SECURE).
4. **The AI only organizes what was said.** It turns the doctor–patient conversation into a structured
   report. It never adds a diagnosis, advice or anything not said. The doctor edits if needed and saves;
   nothing is stored as a report until the doctor saves.
5. **The follow-up date is set by the doctor only.** The system never suggests one. Once the doctor sets
   it, the AI agent reminds the patient and confirms the booking with one tap.
6. **Calm, friendly tone in patient-facing text.** Don't over-emphasize security or surveillance; it felt
   creepy in the video drafts. No "we log who opened your file" messaging anywhere patient-facing or on the
   owner dashboard. (An internal access log is still kept for compliance; see ARCHITECTURE.)
7. **Booking is a web app.** Patients scan a QR and book; nothing to install.
8. **Doctor's microphone = the doctor's own phone** on the desk, between doctor and patient. Start in the
   phone browser (pair by scanning a QR on the desk screen). Build a native doctor app only if screen-lock
   or call interruptions turn out to be common in the pilot.
9. **Lab results on WhatsApp only if the patient wants**: a secure link that expires plus a one-time code
   sent to the patient's own number. Sensitive tests are collected at the lab only, never sent on WhatsApp.
10. **Consent at booking**: one plain-language tick, e.g. "الدكتور بيستخدم مساعد ذكي يكتب ملاحظات الكشف".
11. **Language and brand**: Egyptian Arabic, right-to-left, IBM Plex Sans Arabic, Everwake navy and gold
    (see `docs/BRAND.md`). Numbers in Arabic-Indic digits in patient-facing text.

## Features (video line → what must work)

### F1. One system for booking, chat, doctors and lab
> سيستم واحد بيربط الحجز، والشات، والدكاترة، والمعمل… في مكان واحد.

- One Supabase database, one desk web app, shared patient record across booking, inbox, consultation and lab.

### F2. QR booking web app
> المريض يمسح الكيو آر كود اللي على كارت العيادة، أو على صفحتكم على السوشيال ميديا.
> يفتح له تطبيق حجز على طول، من غير ما ينزّل أي حاجة.
> يدوّر على التخصص اللي محتاجه، ويشوف كل الدكاترة، ونبذة عن كل دكتور.

- Public URL per clinic (e.g. `/c/<clinic-slug>`), mobile-first, loads fast on 4G.
- Desk generates printable QR codes (clinic card, social pages). Each QR/link carries a source tag
  (`?src=qr|instagram|facebook|whatsapp`) saved on the booking (needed for F15).
- Specialty search; doctor list per specialty with photo, title, short bio, consultation fee, rating optional.

### F3. Day view of every doctor's free and booked slots
> ويشوف مواعيد كل دكاترة التخصص ده في اليوم اللي يختاره، الفاضي والمحجوز قدامه.

- Pick a day → all doctors of that specialty, each with slots marked free / booked.
- Slots come from each doctor's weekly schedule minus exceptions (leave, holidays) minus existing bookings.

### F4. Booking form
> يختار الميعاد، ويكتب اسمه ورقم موبايله.
> ولو حب يحكي عن الشكوى أو الأعراض… براحته، ده اختياري.

- Fields: full name, mobile (WhatsApp), age, complaint/symptoms (optional), consent tick.
- Egyptian mobile validation (01xxxxxxxxx → +201xxxxxxxxx). Slot is held atomically (no double booking).
- After booking: confirmation screen + WhatsApp confirmation (F7). Booking lands in the desk as "حجز جديد".

### F5. AI social agent (n8n), 24/7
> المساعد الذكي بيرد على واتساب وإنستجرام وماسنجر، أربعة وعشرين ساعة.
> سعر الكشف، الإجراءات، تحاليل المعمل وأسعارها، والنتيجة بتطلع إمتى… وكمان بيحجز للمريض بنفسه.
> ولو فيه شكوى، أو سؤال إجابته مش عنده، بيسلّم المحادثة للسكرتارية على طول.

- Answers in Egyptian Arabic on WhatsApp, Instagram DM and Messenger, from the clinic's own data only:
  consultation prices, procedures and prices, lab tests, prices, prep and turnaround time.
- Books for the patient: finds free slots, collects name/phone/age, creates the appointment (source = agent + channel).
- Hands over to the secretary immediately on: a complaint, a question it can't answer from clinic data,
  a medical question, the patient asking for a human, or repeated confusion. On handover the bot stops
  replying in that conversation and the desk shows it with a tag.
- Never gives medical advice or diagnoses.

### F6. Unified desk inbox and role accounts
> وكل الرسايل، من كل مكان، بتوصل في ديسك واحد.
> السكرتيرة تأكد الحجز مع المريض على واتساب، وترد على أي سؤال.
> وكل واحد ليه حساب على قد دوره…

- One inbox for WhatsApp, Instagram, Messenger. Channel icon, unread count, tags
  (حجز جديد، من المساعد، استفسار، حجز، معمل، شكوى), assignee, bot/human status.
- Secretary replies from the desk; message goes out on the same channel. Can confirm a booking with one action.
- New web bookings appear as a card with a "confirm on WhatsApp" button.
- Staff accounts per role (table above), created by the owner.

### F7. Reminders with confirm / cancel / reschedule
> وقبل الميعاد بيوم، وقبله بساعتين، المريض يوصله تذكير فيه: تأكيد، أو إلغاء، أو تغيير الميعاد.

- WhatsApp template messages 24 h and 2 h before, with three quick-reply buttons.
- Confirm → status confirmed. Cancel → F8. Reschedule → link to the booking app pre-filled with the patient.
- Each reminder sent exactly once (idempotent); skipped if already cancelled.

### F8. Cancelled slot frees up immediately
> ولو مريض لَغَى، ميعاده بيفضى على طول… ومريض تاني يقدر يحجزه مكانه.
> يعني مواعيد ضايعة أقل، وشغل أقل على الاستقبال.

- Cancelling frees the slot at once in the booking app and the agent's availability.
- Waitlist (shown in the video): patients can join a doctor's waitlist with a preference ("أي ميعاد السبت");
  when a matching slot frees up, the next ones get a WhatsApp offer; first to accept gets it, others are told it's taken.

### F9. Live queue on WhatsApp
> ويوم الكشف، المريض يعرف دوره لايف على واتساب.
> قدامك اتنين، حوالي عشرين دقيقة.
> فييجي على ميعاده بالظبط… من غير ما يستنى ساعة في الاستقبال.

- On the day, the patient gets their position and an estimated wait, updated as the queue moves
  ("قدامك اتنين، حوالي عشرين دقيقة"), and a "your turn is next" message.
- ETA = patients ahead × the doctor's rolling average consultation time (fallback: slot length).
- Secretary manages the queue in the desk (arrived, next, skip, no-show).

### F10. Doctor's day schedule
> الدكتور الصبح يوصله جدول يومه على واتساب، وعلى حسابه في الديسك.

- Every morning (clinic-configurable time) each doctor gets their day's list on WhatsApp.
- Same list in the desk, live (Supabase Realtime), with status per patient.

### F11. «ابدأ» opens the full history
> ولما يدوس على زرار «ابدأ»، تاريخ المريض كله يظهر قدامه.
> الزيارات اللي فاتت، التشخيص، العلاج، والتحاليل… في دقيقة واحدة.

- Pressing «ابدأ» on an appointment opens the consultation screen with: previous visits (with this doctor),
  diagnoses, treatments, lab results, and the "since last visit" summary at the top.

### F12. Live typing during the consultation
> وأثناء الكشف، السيستم بيكتب ورا الدكتور والمريض، أوِّل بأوِّل.
> كل سؤال بيسأله الدكتور… وإجابة المريض عليه.
> والدكتور مركّز مع المريض… مش مع الورق.

- Real-time speech-to-text in Egyptian Arabic with English medical terms. Each turn labeled
  الدكتور / المريض. Interim words grey, final words solid.
- Mic = the doctor's phone (pairing by QR) or the computer's mic. No audio stored (rule 2).
- Provider chosen by a bake-off (Soniox, Speechmatics, ElevenLabs Scribe); code behind an adapter so it can be swapped.
- Clinic vocabulary (drug names, tests) passed as recognition hints.

### F13. Organized report, editable, added to the patient file, updated every visit
> وأول ما الكشف يخلص، الذكاء الاصطناعي يرتّب الكلام ده في تَقْرير منظَّم.
> والدكتور يراجعه، ويعدِّل لو احتاج.
> والتَّقْرير بيتضاف لملف المريض، وبيتحدِّث زيارة بعد زيارة.
> فالدكتور دايمًا فاكر الحالة… والمريض يِحِسّ إن دكتوره عارفه بجد.

- On "end consultation", Claude organizes the transcript into: chief complaint; doctor questions →
  patient answers (important answers bold); relevant history; findings the doctor said aloud; plan;
  tests ordered; follow-up date only if the doctor said one. Every item links to the transcript turn it came from.
- Doctor edits inline and saves (rule 4). Saved report joins the patient's file; the rolling
  "since last visit" summary is regenerated from all saved reports.
- Report and transcript readable only by the treating doctor (rule 3).

### F14. Lab order from the consultation screen + prep instructions
> ولو الدكتور محتاج تحاليل، يطلبها من شاشة الكشف نفسها.
> الطلب يروح للمعمل على اسم المريض على طول.
> والمريض يوصله على واتساب التعليمات: صايِم عشر ساعات قبل تحليل السكر مثلًا…

- Doctor picks tests from the clinic's lab catalog in the consultation screen; one order per visit.
- Order appears instantly on the lab board under the patient's name.
- Patient gets WhatsApp instructions per test (fasting hours, timing) from the catalog.

### F15. Lab board, approval, notification, optional WhatsApp delivery, result to the doctor
> وفي المعمل، كل عَيِّنة معروفة هي لِمِين، ونتيجتها هتطلع في خلال قد ايه.
> أول ما النتيجة تخلص، دكتور المعمل يراجعها ويعتمدها، والمريض يوصله إشعار: نتيجتك جاهزة.
> ولو حابب، يستلمها على واتساب بلِينك آمِن وكود بيتبعت له هو بس.
> والنتيجة تظهر على طول عند الدكتور اللي طلبها.

- Board columns: sample collected → under analysis → lab doctor review → ready. Each sample has a
  printable label (patient name, order code) and an expected-ready time from the test's turnaround.
- Lab staff enter values (or upload a PDF); lab doctor approves; then the patient gets "نتيجتك جاهزة".
- Optional delivery (rule 9): expiring link + one-time code to the patient's number. Sensitive tests: pickup only.
- Approved result appears instantly in the ordering doctor's view of the patient.

### F16. Follow-up set by the doctor, reminded by the agent
> والدكتور يحدِّد ميعاد المتابعة… والمساعد الذكي يفكّر المريض بيه، ويأكِّد الحجز بضغطة واحدة.

- Doctor sets the follow-up date in the report/consultation screen (rule 5).
- Before that date the agent sends a WhatsApp reminder with the doctor's set date/slot and a one-tap
  "confirm" button, plus "another time" (opens booking app).

### F17. Owner dashboard
> ولصاحب العيادة، داشبورد فيها كل حاجة.
> الحجوزات لكل دكتور، نسبة اللي بيحجزوا ومَبْيِجُوش، الدخل، وقت نتايج المعمل، والحجز جه منين…

- Period filter (today / week / month). Bookings per doctor; no-show rate; revenue (consultations +
  lab, from fees/prices of completed items); average lab turnaround; bookings by source
  (QR, Instagram, WhatsApp, Messenger, agent, desk). No patient medical content.

### Closing claims (should feel true once F1–F17 work)
> عيادتك: حجز أسهل، رد أسرع، دكتور فاكر كل حاجة، ومعمل منظم.
> المريض حاسس إنه في إيد أمينة… والعيادة شغالة بهدوء.

## Out of scope for v1

E-prescriptions (rule 1), payments/online deposit, insurance, pharmacy, native doctor app (until the pilot
shows it's needed), multi-branch chains (design the schema for it, don't build the UI).
