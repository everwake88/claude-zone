// Fills the demo clinic: one account per role, two months behind it and a believable fortnight ahead.
//
//   npm run demo                 accounts (with one-time passwords) + bookings
//   npm run demo -- --bookings   bookings and conversations only, to freshen them
//
// Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Passwords are made up here,
// printed once, and never saved: this repo is public. It only ever deletes sample patients'
// bookings, visits and trial conversations (is_demo).
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });
const must = ({ data, error }) => {
  if (/one_patient_inside|appointments_no_overlap/.test(error?.message ?? "")) {
    console.error("A real booking is where a sample one goes: someone is with that doctor, or booked at that time. Finish or move it, then run this again.");
    process.exit(1);
  }
  if (error) throw new Error(error.message);
  return data;
};

const clinic = must(await db.from("clinics").select("id, slug, name").eq("slug", "alnoor").single());
const doctors = must(await db.from("doctors").select("id, name, fee, profile_id, specialties(slug), doctor_schedules(weekday, start_time, end_time, slot_minutes)").eq("clinic_id", clinic.id).order("sort"));

// ---------------------------------------------------------------- accounts
if (!process.argv.includes("--bookings")) {
  const domain = process.env.DEMO_EMAIL_DOMAIN ?? "demo.everwake.tech";
  const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
  const password = () => [0, 1, 2].map(() => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join("")).join("-");
  const doctor = (name) => doctors.find((d) => d.name === name);
  const people = [
    ["owner", "صاحب العيادة"], ["secretary", "نهى إبراهيم"], ["lab_staff", "مصطفى رجب"], ["lab_doctor", "د. رانيا لطفي"],
    ["doctor", "د. أحمد سامي", "ahmed"], ["doctor", "د. منى خليل", "mona"], ["doctor", "د. كريم فؤاد", "karim"],
  ];
  const made = [];
  for (const [role, name, alias] of people) {
    const linked = role === "doctor" ? doctor(name) : null;
    if (linked?.profile_id) continue;
    const email = `${alias ?? role.replace("_", "-")}@${domain}`;
    const secret = password();
    const { data, error } = await db.auth.admin.createUser({ email, password: secret, email_confirm: true });
    if (error?.code === "email_exists") continue;
    if (error) throw error;
    const attached = await db.rpc("attach_staff", {
      p_user: data.user.id, p_clinic: clinic.id, p_role: role, p_name: name, p_phone: null, p_doctor: linked?.id ?? null,
    });
    if (attached.error) { await db.auth.admin.deleteUser(data.user.id); throw new Error(attached.error.message); }
    made.push({ role, email, "one-time password": secret });
  }
  if (made.length) {
    console.log("\nAccounts. Each password works until its first sign-in; copy them now:");
    console.table(made);
  } else console.log("\nAll demo accounts already exist. A lost password: «نسيت كلمة السر», or a new one from الحسابات.");
}

// ---------------------------------------------------------------- bookings
const demoPatients = must(await db.from("patients").select("id").eq("clinic_id", clinic.id).eq("is_demo", true)).map((p) => p.id);
// By the hundred: the ids travel in the address of the request, which has a limit.
for (let i = 0; i < demoPatients.length; i += 100) {
  const some = demoPatients.slice(i, i + 100);
  must(await db.from("waitlist_entries").delete().in("patient_id", some));
  const files = must(await db.from("lab_results").select("file_path, lab_order_items!inner(lab_orders!inner(patient_id))").in("lab_order_items.lab_orders.patient_id", some).not("file_path", "is", null));
  if (files.length) must(await db.storage.from("lab-results").remove(files.map((f) => f.file_path)));
  for (const table of ["lab_orders", "patient_doctor_summaries", "visits", "appointments"]) must(await db.from(table).delete().in("patient_id", some));
}

const NAMES = [
  ["محمد عبد الرحمن", 52, "بنهج لما بطلع السلم من أسبوعين."], ["سعاد حسين", 61, "الضغط بيعلى بالليل."], ["مروة السيد", 34],
  ["إبراهيم الشافعي", 58, "عايز أتابع بعد الدعامة."], ["ليلى محمد", 6, "كحة بقالها أسبوع."], ["هاني جرجس", 45], ["نادية فتحي", 49, "خفقان مع القهوة."],
  ["عمرو صلاح", 29], ["فاطمة الزهراء علي", 38, "دوخة أول ما بقوم."], ["سيد عبد الله", 66], ["دينا مجدي", 31], ["يوسف طارق", 3, "سخونية بتروح وتيجي."],
  ["كمال الدين محمود", 71, "ورم بسيط في الرجلين."], ["رضوى أشرف", 27], ["ماجد نبيل", 41, "وجع في الركبة مع السلم."], ["أمينة رزق", 55],
];
const SOURCES = ["qr", "qr", "instagram", "whatsapp", "facebook", "desk", "qr", "instagram"];

// ---------------------------------------------------------------- the line, right now
// Written straight in rather than booked: it has to be moving whatever the hour, also when the
// clinic is closed. Run again with --bookings to bring it back to now.
const MINUTE = 60_000;
const clock = Math.round(Date.now() / (5 * MINUTE)) * 5 * MINUTE;
const time = (minutes) => new Date(clock + minutes * MINUTE).toISOString();
let inLine = 0;
const inside = new Map(); // name -> the patient and today's appointment
/** @param people [name, booked at, status, arrived, went in, came out], in minutes from now */
async function line(doctor, people) {
  for (const [name, at, status, arrived = null, called = null, finished = null] of people) {
    inLine++;
    const patient = must(await db.from("patients").upsert({
      clinic_id: clinic.id, name, name_key: name, phone: `+20100000980${String(inLine).padStart(2, "0")}`, birth_year: 1950 + inLine * 3, consent_at: time(-4000), is_demo: true,
    }, { onConflict: "clinic_id,phone,name_key" }).select("id").single());
    const { id } = must(await db.from("appointments").insert({
      clinic_id: clinic.id, doctor_id: doctor.id, patient_id: patient.id, starts_at: time(at), ends_at: time(at + 15), status, fee: doctor.fee,
      source: ["qr", "desk", "whatsapp", "instagram"][inLine % 4], created_at: time(-3000), confirmed_at: status === "booked" ? null : time(-2900),
      arrived_at: arrived === null ? null : time(arrived), called_at: called === null ? null : time(called), finished_at: finished === null ? null : time(finished),
    }).select("id").single());
    must(await db.from("appointment_tokens").insert({ appointment_id: id, clinic_id: clinic.id, token: randomBytes(18).toString("base64url") }));
    inside.set(name, { doctor, patient: patient.id, appointment: id });
  }
}
const named = (name) => doctors.find((d) => d.name === name);
if (named("د. أحمد سامي")) {
  await line(named("د. أحمد سامي"), [
    ["عزت فهمي", -130, "done", -140, -128, -115], ["سامية عوض", -115, "done", -120, -115, -104], ["رمضان بدوي", -100, "done", -110, -104, -90],
    ["هدى المصري", -85, "done", -90, -90, -77], ["جورج عزيز", -70, "done", -80, -77, -64], ["نجلاء فؤاد", -55, "confirmed"],
    ["شريف حمدي", -40, "done", -50, -36, -24], ["عبد العزيز منصور", -25, "in_consultation", -45, -7], ["كوثر إبراهيم", -10, "arrived", -28],
    ["أشرف زكي", 5, "arrived", -12], ["إيمان صبري", 20, "confirmed"], ["مدحت الجندي", 35, "confirmed"], ["وفاء عبد الحليم", 50, "booked"],
  ]);
}
if (named("د. منى خليل")) {
  await line(named("د. منى خليل"), [["آدم حسام", 10, "arrived", -5], ["جنى وائل", 25, "confirmed"], ["زين الدين عمر", 40, "confirmed"]]);
}

// ---------------------------------------------------------------- what the doctors already know
const tests = new Map(must(await db.from("lab_tests").select("id, code, hours:turnaround_hours").eq("clinic_id", clinic.id)).map((t) => [t.code, t]));
const who = async (role) => must(await db.from("profiles").select("id").eq("clinic_id", clinic.id).eq("role", role).limit(1))[0]?.id ?? null;
const [approver, technician] = [await who("lab_doctor"), await who("lab_staff")];
const DAY = 24 * 60 * MINUTE;
const dateIn = (days) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
/** "*" first: important. */
const lines = (all = []) => all.map((t) => ({ text: t.replace(/^\*/, ""), turns: [], ...(t.startsWith("*") && { bold: true }) }));

const values = (rows) => ({ items: rows.map(([label, value, unit, range, flag]) => ({ label, value, unit, range, ...(flag && { flag }) })) });
/** One order as it stands. @param labs {code: "ordered" | "collected" | "processing" | {review: rows} | rows, when approved}
 *  @param told the patient is still to hear that it is ready, and the doctor to open it. */
async function ordered(visit, patient, doctor, labs, { at, drawn = null, ready = null, told = false }) {
  const all = Object.entries(labs).filter(([code]) => tests.has(code));
  const finished = all.every(([, l]) => Array.isArray(l)), waiting = all.every(([, l]) => l === "ordered");
  const iso = (t) => t && new Date(t).toISOString();
  const { id: order } = must(await db.from("lab_orders").insert({
    clinic_id: clinic.id, visit_id: visit, patient_id: patient, ordering_doctor_id: doctor, status: finished ? "ready" : waiting ? "ordered" : "in_progress", created_at: iso(at), changed_at: iso(at),
    ready_at: finished ? iso(ready) : null, ready_no: finished && told ? 1 : 0, seen_at: finished && !told ? iso(+ready + DAY) : null,
  }).select("id").single());
  for (const [code, l] of all) {
    const test = tests.get(code), rows = Array.isArray(l) ? l : l.review;
    const { id: item } = must(await db.from("lab_order_items").insert({
      clinic_id: clinic.id, order_id: order, test_id: test.id, status: Array.isArray(l) ? (told ? "ready" : "delivered") : l.review ? "review" : l,
      ...(l !== "ordered" && { collected_at: iso(drawn), expected_at: iso(+drawn + test.hours * 60 * MINUTE) }),
    }).select("id").single());
    if (rows) must(await db.from("lab_results").insert({
      item_id: item, clinic_id: clinic.id, entered_by: technician, values: values(rows), ...(Array.isArray(l) && { approved_by: approver, approved_at: iso(ready) }),
    }));
  }
}

/** @param labs results by test: {code: [[label, value, unit, range, flag?], ...]} */
async function visited(name, daysAgo, { answers = [], back = null, labs = null, ...report }) {
  const who = inside.get(name);
  if (!who) return;
  const at = new Date(clock - daysAgo * DAY);
  const visit = await wentIn(who, at, { answers, back: back === null ? null : dateIn(back - daysAgo), ...report });
  if (labs && approver) await ordered(visit, who.patient, who.doctor.id, labs, { at, drawn: +at + DAY, ready: +at + 2 * DAY });
}
/** A finished, saved visit. Today's appointment if there is one, or an older one of its own. */
async function wentIn({ patient, doctor }, at, { answers = [], back = null, appointment = null, ...report }) {
  const after = (minutes) => new Date(+at + minutes * MINUTE).toISOString();
  appointment ??= must(await db.from("appointments").insert({
    clinic_id: clinic.id, doctor_id: doctor.id, patient_id: patient, starts_at: after(0), ends_at: after(15),
    status: "done", fee: doctor.fee, source: "qr", created_at: new Date(+at - 2 * DAY).toISOString(), confirmed_at: new Date(+at - DAY).toISOString(),
  }).select("id").single()).id;
  return must(await db.from("visits").insert({
    clinic_id: clinic.id, appointment_id: appointment, doctor_id: doctor.id, patient_id: patient, started_at: after(0), ended_at: after(12), saved_at: after(14), report_status: "saved", follow_up_date: back,
    report: {
      ...Object.fromEntries(["complaint", "history", "findings", "diagnosis", "plan", "tests"].map((k) => [k, lines(report[k])])),
      answers: answers.map(([question, text]) => ({ question, ...lines([text])[0] })), follow_up: null,
    },
  }).select("id").single()).id;
}
async function remembered(name, summary) {
  const who = inside.get(name);
  if (who) must(await db.from("patient_doctor_summaries").insert({ clinic_id: clinic.id, patient_id: who.patient, doctor_id: who.doctor.id, summary }));
}

// Inside with د. أحمد right now: the sample conversation picks up from these.
await visited("عبد العزيز منصور", 158, {
  complaint: ["صداع من ورا بقاله شهر"], answers: [["بتقيس الضغط في البيت؟", "*قاسه في الصيدلية طلع 160 على 100"], ["بتدخن؟", "بطّل من 3 سنين"]],
  history: ["والده عمل قسطرة وهو عنده خمسين سنة"], findings: ["*الضغط 165 على 100", "القلب منتظم، والصدر نضيف"],
  diagnosis: ["ضغط عالي، أول مرة يتشخص"], plan: ["*Concor 5 كل يوم الصبح", "يقلل الملح"], tests: ["وظايف كلى", "دهون", "رسم قلب"], back: 30,
  labs: { CREAT: [["", "0.9", "mg/dL", "0.7-1.3"]], LIPID: [["LDL", "148", "mg/dL", "<130", "high"], ["HDL", "42", "mg/dL", ">40"]] },
});
await visited("عبد العزيز منصور", 47, {
  complaint: ["متابعة ضغط"], answers: [["الصداع راح؟", "آه، من تاني أسبوع"], ["بتاخد العلاج كل يوم؟", "*أغلب الأيام، وساعات بينساه"]],
  findings: ["*الضغط 140 على 85", "النبض 68 ومنتظم"], diagnosis: ["ضغط بيتحسن على العلاج"],
  plan: ["يكمّل Concor 5 كل يوم الصبح", "مشي نص ساعة 5 أيام في الأسبوع"], tests: ["دهون", "سكر صايم"], back: 45,
  labs: { LIPID: [["LDL", "139", "mg/dL", "<130", "high"], ["HDL", "44", "mg/dL", ">40"]], FBS: [["", "104", "mg/dL", "70-99", "high"]] },
});
await remembered("عبد العزيز منصور", "كان بيتابع ضغط، ونزل من 165 على 100 لـ 140 على 85 على Concor 5 كل يوم، بس ساعات بينسى الجرعة. الصداع راح. طلبت دهون وسكر صايم. والده عمل قسطرة وهو عنده خمسين سنة.");
await visited("كوثر إبراهيم", 21, {
  complaint: ["خفقان بيجي بالليل"], answers: [["بتشربي قهوة كام مرة؟", "*أربع فناجين، آخرهم بالليل"], ["بيحصل دوخة معاه؟", "لا"]], history: ["*حساسية من السلفا"],
  findings: ["النبض 92 ومنتظم", "الضغط 125 على 80"], plan: ["فنجان واحد الصبح بس", "تكتب مواعيد الخفقان"], tests: ["TSH", "صورة دم"], back: 21,
  labs: { TSH: [["", "2.1", "mIU/L", "0.4-4.0"]], CBC: [["Hemoglobin", "12.8", "g/dL", "12-17"], ["WBC", "6.4", "×10³/µL", "4-11"], ["Platelets", "265", "×10³/µL", "150-450"]] },
});
await remembered("كوثر إبراهيم", "جت بخفقان بالليل من غير دوخة، وكانت بتشرب أربع فناجين قهوة. الضغط 125 على 80 والنبض 92 ومنتظم. قلّلنا القهوة لفنجان الصبح، وطلبت TSH وصورة دم. عندها حساسية من السلفا.");
await visited("آدم حسام", 64, {
  complaint: ["نهجان مع المجهود"], findings: ["الضغط 130 على 80"], diagnosis: ["محتاج رسم قلب بالمجهود قبل ما نحكم"], plan: ["يبعد عن المجهود لحد الرسم"], tests: ["رسم قلب بالمجهود"], back: 14,
});
await remembered("آدم حسام", "جه بنهجان مع المجهود، والضغط 130 على 80. طلبت رسم قلب بالمجهود، ويبعد عن المجهود لحد ما يتعمل.");

// The lab, with something in every column: seen this morning, or in the last two days.
const heartDoctor = named("د. أحمد سامي");
if (heartDoctor && approver) {
  let more = 0;
  /** @param from minutes from now that the visit began; drawn and ready likewise */
  const sent = async (name, from, labs, { drawn = null, ready = null, ...report }) => {
    let seen = inside.get(name);
    if (!seen) {
      const patient = must(await db.from("patients").upsert({
        clinic_id: clinic.id, name, name_key: name, phone: `+20100000970${String(++more).padStart(2, "0")}`, birth_year: 1948 + more * 9, consent_at: time(-6000), is_demo: true,
      }, { onConflict: "clinic_id,phone,name_key" }).select("id").single());
      seen = { doctor: heartDoctor, patient: patient.id, appointment: null };
    }
    const at = new Date(clock + from * MINUTE), when = (minutes) => (minutes === null ? null : clock + minutes * MINUTE);
    const visit = await wentIn(seen, at, { appointment: seen.appointment, ...report });
    await ordered(visit, seen.patient, heartDoctor.id, labs, { at: +at + 10 * MINUTE, drawn: when(drawn), ready: when(ready), told: true });
  };
  await sent("عزت فهمي", -128, { FBS: "ordered", LIPID: "ordered" }, { complaint: ["متابعة ضغط"], findings: ["الضغط 135 على 85"], tests: ["سكر صايم", "دهون"] });
  await sent("سامية عوض", -115, { CBC: "collected", TSH: "collected" }, { complaint: ["تعب وخمول بقاله شهر"], tests: ["صورة دم", "TSH"], drawn: -35 });
  await sent("رمضان بدوي", -100, { CREAT: "processing", ALT: "processing" }, { complaint: ["متابعة"], tests: ["وظايف كلى", "إنزيمات كبد"], drawn: -80 });
  await sent("فوزية عطا", -2000, { HBA1C: "processing" }, { complaint: ["متابعة سكر"], tests: ["سكر تراكمي"], drawn: -1620 });
  await sent("هدى المصري", -85, {
    LIPID: { review: [["Total cholesterol", "212", "mg/dL", "<200", "high"], ["LDL", "136", "mg/dL", "<130", "high"], ["HDL", "47", "mg/dL", ">40"], ["Triglycerides", "145", "mg/dL", "<150"]] },
    FBS: { review: [["", "92", "mg/dL", "70-99"]] },
  }, { complaint: ["كشف دوري"], tests: ["دهون", "سكر صايم"], drawn: -70 });
  await sent("سمير غالي", -1500, { HCV: { review: [["", "Non-reactive", "", "Non-reactive"]] } }, { complaint: ["تحاليل قبل عملية"], tests: ["فيروس سي"], drawn: -1400 });
  await sent("تهاني رفعت", -2960, { FBS: [["", "108", "mg/dL", "70-99", "high"]], LIPID: [["Total cholesterol", "188", "mg/dL", "<200"], ["LDL", "112", "mg/dL", "<130"], ["HDL", "51", "mg/dL", ">40"], ["Triglycerides", "126", "mg/dL", "<150"]] },
    { complaint: ["متابعة بعد شهر"], tests: ["سكر صايم", "دهون"], drawn: -300, ready: -10 });
}

// Seen today, and the report still waits for its doctor.
const unread = inside.get("شريف حمدي");
if (unread) {
  const talk = [
    [1, "أهلًا يا شريف، عامل إيه؟"], [2, "الحمد لله يا دكتور، بس بقالي أسبوع بحس بنغزة في صدري."], [1, "بتيجي مع المجهود ولا وإنت قاعد؟"],
    [2, "وأنا قاعد، وبتروح لوحدها في ثواني."], [1, "الضغط 120 على 80 والقلب منتظم. دي غالبًا من العضل."], [1, "نعمل رسم قلب نطمن، وتعالى لي بعد أسبوع."],
  ];
  const row = (text, at, more = {}) => ({ text, turns: at.map((n) => `demo-${n}`), ...more });
  must(await db.from("visits").insert({
    clinic_id: clinic.id, appointment_id: unread.appointment, doctor_id: unread.doctor.id, patient_id: unread.patient, started_at: time(-36), ended_at: time(-24),
    transcript: talk.map(([v, text], i) => ({ id: `demo-${i + 1}`, voice: `demo:${v}`, text })),
    report: {
      complaint: [row("نغزة في الصدر بقالها أسبوع", [2], { bold: true })], answers: [{ question: "بتيجي مع المجهود ولا وهو قاعد؟", ...row("وهو قاعد، وبتروح لوحدها في ثواني", [3, 4], { bold: true }) }],
      history: [], findings: [row("الضغط 120 على 80 والقلب منتظم", [5])], diagnosis: [row("غالبًا من العضل", [5])], plan: [], tests: [row("رسم قلب", [6])],
      follow_up: { said: "تعالى لي بعد أسبوع", turns: ["demo-6"] }, date: dateIn(7),
    },
  }));
}

// ---------------------------------------------------------------- asked to come back
// Each on the doctor's next working day, so the reminder is due now; and one for later.
const seenBefore = [
  ["نبيل حافظ", "د. منى خليل", 7, "next", { complaint: ["متابعة كوليسترول"], findings: ["الضغط 128 على 82"], plan: ["يكمّل على نفس النظام"] }],
  ["ماجدة شكري", "د. أحمد سامي", 6, "next", { complaint: ["خفقان بسيط"], findings: ["النبض 84 ومنتظم"], plan: ["تقلل القهوة"] }],
  ["حلمي رياض", "د. أحمد سامي", 3, 11, { complaint: ["ضغط عالي"], findings: ["الضغط 150 على 95"], plan: ["يقيس الضغط كل يوم الصبح ويكتبه"] }],
];
const back = [];
for (const [i, [name, doctorName, daysAgo, when, report]] of seenBefore.entries()) {
  const doctor = named(doctorName);
  if (!doctor) continue;
  const works = (days) => doctor.doctor_schedules.some((s) => s.weekday === new Date(`${dateIn(days)}T00:00:00Z`).getUTCDay());
  let days = when === "next" ? 1 : when;
  while (!works(days) && days < 30) days++;
  let since = daysAgo;
  while (!works(-since)) since++;
  const patient = must(await db.from("patients").upsert({
    clinic_id: clinic.id, name, name_key: name, phone: `+20100000950${String(i + 1).padStart(2, "0")}`, birth_year: 1955 + i * 7, consent_at: time(-6000), is_demo: true,
  }, { onConflict: "clinic_id,phone,name_key" }).select("id").single());
  back.push(await wentIn({ patient: patient.id, doctor }, new Date(clock - since * DAY), { ...report, back: dateIn(days) }));
}
// A reminder waits a quarter of an hour, in case the doctor changes their mind. These were set days ago.
if (back.length) must(await db.from("follow_ups").update({ set_at: new Date(clock - 2 * DAY).toISOString() }).in("visit_id", back));

const home = must(await db.rpc("booking_clinic", { p_slug: clinic.slug }));
let made = 0, turn = 0, full = null;
for (const specialty of home.specialties) {
  const first = must(await db.rpc("booking_day", { p_slug: clinic.slug, p_specialty: specialty.slug }));
  const days = first.days.filter((d) => d.total > 0).slice(0, 9);
  for (const [n, { date }] of days.entries()) {
    const day = must(await db.rpc("booking_day", { p_slug: clinic.slug, p_specialty: specialty.slug, p_date: date }));
    // Fuller today, thinner further out, like a real calendar.
    const share = Math.max(0.12, 0.62 - n * 0.09);
    for (const doctor of day.doctors) {
      // One doctor is fully booked on their next day, so there is something to wait for.
      const packed = !full && n > 0 && doctor.slots.length > 0;
      if (packed) full = { doctor, date };
      for (const slot of doctor.slots.filter((s) => s.free)) {
        turn++;
        if (!packed && (turn * 37) % 100 >= share * 100) continue;
        const [name, age, complaint = null] = NAMES[(turn * 7) % NAMES.length];
        // Plainly made up, and these patients are marked is_demo: never messaged, no call button.
        const phone = `+2010000${String(turn % 1000).padStart(5, "0")}`;
        const booked = must(await db.rpc("book_appointment", {
          p_slug: clinic.slug, p_doctor: doctor.id, p_at: slot.at, p_name: name, p_phone: phone, p_age: age, p_complaint: complaint,
          p_consent: true, p_source: SOURCES[turn % SOURCES.length], p_request: randomUUID(), p_ip_hash: null, p_demo: true,
        }));
        if (!booked.ok) continue;
        made++;
        // Booked days ago, as most are, so today's and tomorrow's reminders are due.
        const ago = Date.now() - (1 + (turn % 5)) * 86_400_000 - (turn % 600) * 60_000;
        must(await db.from("appointments").update({ created_at: new Date(ago).toISOString() }).eq("id", booked.id));
        const soon = n < 2;
        if (soon ? turn % 6 !== 0 : turn % 2 === 0) {
          must(await db.from("appointments").update({ status: "confirmed", confirmed_at: new Date().toISOString() }).eq("id", booked.id));
        } else if (turn % 9 === 0 && !packed) {
          must(await db.from("appointments").update({ status: "cancelled", cancelled_at: new Date().toISOString() }).eq("id", booked.id));
        }
      }
    }
  }
}
let waiting = 0;
if (full) {
  const people = [["شيماء عادل", 33, "any"], ["عبد الحميد مراد", 64, "any"], ["نرمين حسن", 42, "evening"], ["طارق السعيد", 50, "any"]];
  for (const [i, [name, age, preference]] of people.entries()) {
    const joined = must(await db.rpc("join_waitlist", {
      p_slug: clinic.slug, p_doctor: full.doctor.id, p_from: full.date, p_to: full.date, p_preference: preference,
      p_name: name, p_phone: `+2010000990${10 + i}`, p_age: age, p_consent: true, p_source: SOURCES[i], p_ip_hash: null, p_demo: true,
    }));
    if (joined.ok) waiting++;
  }
  console.log(`\n${waiting} people waiting for ${full.doctor.name} on ${full.date}. Cancel a booking that day and it is offered to them.`);
}

// ---------------------------------------------------------------- the two months behind
// What the owner's numbers are made of. Other patients than the ones above, so no doctor's file fills up with these.
const PAST = 60;
/** The same made-up clinic on every run: a number from 0 to 1 for each question asked of it. */
const chance = (...of) => {
  let h = 2166136261;
  for (const c of of.join("|")) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32;
};
const pick = (list, at) => { let left = at * list.reduce((sum, [, share]) => sum + share, 0); return (list.find(([, share]) => (left -= share) < 0) ?? list[0])[0]; };
/** The instant it is this o'clock in Cairo, summer or winter. */
const inCairo = (day, hour) => {
  const guess = Date.parse(`${day}T${hour}Z`);
  return guess - (Date.parse(`${new Date(guess).toLocaleString("sv-SE", { timeZone: "Africa/Cairo" }).replace(" ", "T")}Z`) - guess);
};
const inBatches = async (table, rows) => { for (let i = 0; i < rows.length; i += 500) must(await db.from(table).insert(rows.slice(i, i + 500))); };

const FIRST = ["أحمد", "منة", "خالد", "سارة", "مصطفى", "هدى", "وليد", "رانيا", "حسن", "إيناس", "باسم", "نورهان", "عصام", "شيرين", "رامي", "سلوى"];
const LAST = ["عبد العال", "البنا", "الصاوي", "فوزي", "الجمال", "عثمان", "مرسي", "قنديل", "الشناوي", "بشاي", "حجازي", "رمزي", "عاشور", "البدوي", "سالم"];
const regulars = must(await db.from("patients").upsert(FIRST.flatMap((f, i) => LAST.map((l, j) => ({
  clinic_id: clinic.id, name: `${f} ${l}`, name_key: `${f} ${l}`, phone: `+201000096${String(i * LAST.length + j).padStart(3, "0")}`,
  birth_year: 1945 + ((i * 17 + j * 31) % 75), consent_at: new Date(clock - PAST * DAY).toISOString(), is_demo: true,
}))), { onConflict: "clinic_id,phone,name_key" }).select("id")).map((p) => p.id);

const CAME_FROM = [["qr", 30], ["instagram", 21], ["whatsapp", 14], ["agent", 13], ["desk", 9], ["facebook", 6], ["messenger", 4], ["web", 3]];
const TESTED = [["CBC", 5], ["FBS", 5], ["LIPID", 4], ["HBA1C", 3], ["TSH", 2], ["CREAT", 2]];
const busy = Map.groupBy(must(await db.from("appointments").select("doctor_id, starts_at, ends_at").eq("clinic_id", clinic.id).neq("status", "cancelled")
  .gte("starts_at", new Date(clock - (PAST + 2) * DAY).toISOString()).lte("starts_at", time(0)).limit(1000)), (a) => a.doctor_id);
const history = { appointments: [], visits: [], lab_orders: [], lab_order_items: [], lab_results: [] };
for (const [n, doctor] of doctors.entries()) {
  for (let ago = PAST; ago >= 1; ago--) {
    const day = dateIn(-ago), weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    for (const s of doctor.doctor_schedules.filter((x) => x.weekday === weekday)) {
      const closes = inCairo(day, s.end_time);
      for (let at = inCairo(day, s.start_time); at + s.slot_minutes * MINUTE <= closes; at += s.slot_minutes * MINUTE) {
        const roll = (question) => chance(question, n, ago, at % DAY);
        // Filling up as word gets round, and fewer staying away since the reminders began.
        if (roll("booked") > 0.34 + (PAST - ago) * 0.0015 + (n % 3) * 0.05) continue;
        const ends = at + s.slot_minutes * MINUTE;
        if (busy.get(doctor.id)?.some((b) => Date.parse(b.starts_at) < ends && Date.parse(b.ends_at) > at)) continue;
        const status = roll("cancelled") < 0.05 ? "cancelled" : ago < 6 && roll("unmarked") < 0.012 ? "confirmed" : roll("missed") < (ago > 30 ? 0.13 : 0.09) ? "no_show" : "done";
        const again = roll("again") < 0.14;
        const booked = at - (0.2 + roll("early") * 6) * DAY, iso = (t) => new Date(t).toISOString();
        const patient = regulars[Math.floor(roll("who") * regulars.length)], appointment = randomUUID();
        history.appointments.push({
          id: appointment, clinic_id: clinic.id, doctor_id: doctor.id, patient_id: patient, starts_at: iso(at), ends_at: iso(ends), status, fee: again ? 0 : doctor.fee,
          type: again ? "follow_up" : "new", source: again && roll("asked") < 0.6 ? "follow_up" : pick(CAME_FROM, roll("source")), created_at: iso(booked), confirmed_at: iso(booked + 2 * 60 * MINUTE),
          cancelled_at: status === "cancelled" ? iso(at - 0.1 * DAY) : null, ...(status === "done" && { arrived_at: iso(at - 8 * MINUTE), called_at: iso(at + 4 * MINUTE), finished_at: iso(ends) }),
        });
        if (!approver || status !== "done" || roll("tested") > 0.11) continue;
        const test = tests.get(pick(TESTED, roll("test")));
        if (!test) continue;
        const [visit, order, item] = [randomUUID(), randomUUID(), randomUUID()], drawn = ends + 20 * MINUTE;
        // Mostly on time, and quicker than two months ago.
        const ready = Math.min(clock, drawn + test.hours * 60 * MINUTE * (0.45 + roll("lab") * (ago > 30 ? 0.75 : 0.6)));
        history.visits.push({
          id: visit, clinic_id: clinic.id, appointment_id: appointment, doctor_id: doctor.id, patient_id: patient, started_at: iso(at), ended_at: iso(ends), saved_at: iso(ends), report_status: "saved",
          report: { complaint: lines(["كشف دوري"]), history: [], findings: [], diagnosis: [], plan: [], tests: [], answers: [], follow_up: null },
        });
        history.lab_orders.push({ id: order, clinic_id: clinic.id, visit_id: visit, patient_id: patient, ordering_doctor_id: doctor.id, status: "ready", created_at: iso(ends), changed_at: iso(ends), ready_at: iso(ready), ready_no: 0, seen_at: iso(ready) });
        history.lab_order_items.push({ id: item, clinic_id: clinic.id, order_id: order, test_id: test.id, status: "delivered", collected_at: iso(drawn), expected_at: iso(drawn + test.hours * 60 * MINUTE) });
        history.lab_results.push({ item_id: item, clinic_id: clinic.id, entered_by: technician, approved_by: approver, approved_at: iso(ready), values: values([["", "طبيعي", "", ""]]) });
      }
    }
  }
}
for (const [table, rows] of Object.entries(history)) await inBatches(table, rows);

// ---------------------------------------------------------------- conversations
must(await db.from("conversations").delete().eq("clinic_id", clinic.id).eq("is_demo", true));
const secretary = must(await db.from("profiles").select("id").eq("clinic_id", clinic.id).eq("role", "secretary").limit(1))[0]?.id ?? null;
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const PATIENT = "patient", BOT = "bot", STAFF = "staff";

/** @param lines [who, minutes ago, text, kind?], oldest first */
async function chat({ channel, name, phone = null, tags = [], mode = "human", reason = null, note = null, mine = false, lines }) {
  const last = lines.at(-1), patient = lines.findLast((l) => l[0] === PATIENT);
  const answered = lines.findLastIndex((l) => l[0] === STAFF || (l[0] === BOT && mode === "bot"));
  const open = lines.slice(answered + 1).filter((l) => l[0] === PATIENT);
  const waiting = mode === "human" && open.length > 0;
  const { id } = must(await db.from("conversations").insert({
    clinic_id: clinic.id, channel, external_thread_id: `trial:${randomUUID()}`, name, phone, tags, mode, is_demo: true,
    handover_reason: reason, handover_note: note, handed_over_at: reason && ago(open[0]?.[1] ?? last[1]), assigned_to: mine ? secretary : null,
    unread_count: waiting ? open.length : 0, waiting_since: waiting ? ago(open[0][1]) : null, last_patient_at: ago(patient[1]),
    last_message_at: ago(last[1]), preview: (last[2] ?? "").slice(0, 160), preview_author: last[0],
  }).select("id").single());
  must(await db.from("messages").insert(lines.map(([who, minutes, body, kind], i) => ({
    clinic_id: clinic.id, conversation_id: id, direction: who === PATIENT ? "in" : "out", author: who, body, media: kind ? { type: kind } : null,
    staff_id: who === STAFF ? secretary : null, status: who === PATIENT ? "received" : "mock",
    created_at: new Date(Date.now() - minutes * 60_000 + i * 1000).toISOString(),
  }))));
  return id;
}

const digits = (n) => new Intl.NumberFormat("ar-EG-u-nu-arab", { useGrouping: false }).format(n);
const heart = doctors.find((d) => d.specialties.slug === "cardiology") ?? doctors[0];
const sugar = must(await db.from("lab_tests").select("name, price, prep_instructions, turnaround_hours").eq("clinic_id", clinic.id).eq("code", "FBS").single());
const hello = `أهلًا بيك في ${clinic.name}، معاك المساعد الآلي.\n`;
await chat({
  channel: "whatsapp", name: "عادل منصور", phone: "+201000099021", tags: ["from_assistant", "complaint"], reason: "complaint",
  note: "استنى ساعة ونص امبارح عن ميعاده وعايز حد من الإدارة يكلمه.",
  lines: [
    [PATIENT, 14, "امبارح كان عندي ميعاد الساعة ٦ ودخلت ٧ ونص، ومحدش اعتذر حتى"],
    [BOT, 13, `${hello}حقك علينا. وصّلت كلامك للعيادة، وحد منهم هيرد عليك هنا بنفسه.`],
    [PATIENT, 12, "مستني حد يكلمني"],
  ],
});
await chat({
  channel: "instagram", name: "هبة سالم", tags: ["question", "from_assistant"], reason: "medical", note: "بتسأل تكمّل دوا الضغط ولا توقفه بعد ما الضغط نزل.",
  lines: [
    [PATIENT, 41, "الكشف عند دكتور القلب بكام؟"],
    [BOT, 40, `${hello}الكشف مع ${heart.name} ${digits(heart.fee)} جنيه. تحبي أشوفلك أقرب ميعاد؟`],
    [PATIENT, 33, "ماشي بس الأول، الضغط عندي نزل ١١/٧ أوقف الدوا؟"],
    [BOT, 33, "سؤالك ده لازم يرد عليه حد من العيادة مش أنا، فوصّلته لهم وهيردوا عليك هنا. لو تعبان أوي دلوقتي، كلم الإسعاف ١٢٣."],
  ],
});
await chat({
  channel: "messenger", name: "Mostafa Abd El-Rahman", tags: ["lab"], mode: "bot",
  lines: [
    [PATIENT, 95, "بكام تحليل السكر الصايم ومحتاج أصوم قد ايه"],
    [BOT, 94, `${hello}${sugar.name}: ${digits(sugar.price)} جنيه. ${sugar.prep_instructions} النتيجة بعد ${digits(sugar.turnaround_hours)} ساعات.`],
    [PATIENT, 92, "تمام شكرا"], [BOT, 92, "العفو، تحت أمرك في أي وقت."],
  ],
});
await chat({
  channel: "whatsapp", name: "سناء فهمي", phone: "+201000099022", tags: ["question", "from_assistant"], mode: "closed",
  lines: [
    [PATIENT, 1500, "بتتعاملوا مع شركات تأمين؟"],
    [BOT, 1499, `${hello}الإجابة دي مش عندي، فوصّلت سؤالك للعيادة وحد منهم هيرد عليك هنا.`],
    [STAFF, 1480, "مساء الخير، للأسف لسه مش متعاقدين مع شركات تأمين، بس بنديلك فاتورة تقدمها للشركة."], [PATIENT, 1475, "تمام متشكرة جدًا"],
  ],
});
await chat({
  channel: "whatsapp", name: null, phone: "+201000099023", tags: ["from_assistant"], reason: "asked_for_person", note: "عايز يأكد على ميعاد والدته بالتليفون.", mine: true,
  lines: [[PATIENT, 2 * 1440 + 30, "عايز اكلم حد من العيادة بخصوص ميعاد والدتي"], [BOT, 2 * 1440 + 29, `${hello}تمام، بلّغت العيادة وحد منهم هيكمّل معاك هنا.`]],
});
// One the assistant booked by itself, in the clinic's real calendar.
const booker = { channel: "whatsapp", name: "أحمد لطفي", phone: "+201000099024", mode: "bot" };
const at = must(await db.rpc("doctor_openings", { p_clinic: clinic.id, p_doctor: heart.id }))[1]?.times[0];
if (at) {
  const arabic = (o) => new Intl.DateTimeFormat("ar-EG-u-nu-arab", { timeZone: "Africa/Cairo", ...o }).format(new Date(at));
  const when = `${arabic({ weekday: "long", day: "numeric", month: "long" })} الساعة ${arabic({ hour: "numeric", minute: "2-digit" })}`;
  const id = await chat({
    ...booker, tags: ["question"], lines: [
      [PATIENT, 58, "عايز احجز لوالدي عند دكتور قلب"], [BOT, 57, `${hello}أقرب ميعاد مع ${heart.name} ${when}. يناسبكم؟`],
      [PATIENT, 55, "اه تمام"], [BOT, 55, "تمام. اسم الوالد بالكامل وسنه؟"], [PATIENT, 53, "لطفي عبد الحميد ٦٨ سنة"],
      [BOT, 52, `${heart.name}، ${when}، باسم لطفي عبد الحميد، ٦٨ سنة. الدكتور بيستخدم مساعد ذكي يكتب ملاحظات الكشف، والعيادة بتحفظ بياناتك عشان تتابع معاك. أحجز؟`],
      [PATIENT, 50, "احجز"], [BOT, 50, `تم الحجز باسم لطفي عبد الحميد، ${when}. العيادة هتأكد معاكم.`],
    ],
  });
  must(await db.rpc("agent_book", {
    p_conversation: id, p_doctor: heart.id, p_at: at, p_name: "لطفي عبد الحميد", p_phone: booker.phone, p_age: 68, p_complaint: null, p_consent: true, p_request: randomUUID(),
  }));
}
if (back.length) console.log("\nFollow-ups a doctor set are due. As owner@… or secretary@… press «اكتب الرسايل اللي جه وقتها» in «المتبعت» (nine in the morning to nine at night), then «تأكيد الميعاد» as the patient.");
console.log(`\n${history.appointments.length} past bookings and ${history.lab_results.length} lab results behind the owner's numbers: sign in as owner@….`);
if (inside.size) console.log("\nSign in as ahmed@… and press «ابدأ» beside عبد العزيز منصور: two past visits, lab results, and a sample conversation to listen to.");
if (approver) console.log("\nSign in as lab-staff@… or lab-doctor@… for the lab: samples in every column, one of them late. «تهاني رفعت» can open their result: press «اكتب الرسايل اللي جه وقتها» in «المتبعت» as owner@… or secretary@…, then the link in their message (after nine in the morning).");
if (inLine) console.log("\nA line that is moving right now in «الدور». Press «دخّل», then see what each patient was told in «المتبعت».");
console.log("\n6 sample conversations in المحادثات. Open one and write as the patient, or press «جرّب المساعد».");
console.log(`\n${made} sample bookings in ${clinic.name}. Booking page: /c/${clinic.slug}`);
